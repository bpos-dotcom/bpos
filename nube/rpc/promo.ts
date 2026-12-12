/**
 * Cuponera del club (Club → Promocionales).
 *
 *  - Lotes de QR únicos: stickers (se imprimen con calma) o "QR en el ticket"
 *    (la caja pide códigos de a poco y los imprime en el ticket del cliente).
 *  - Cada código se liga a UNA cuenta del club; al ligarse deja en esa cuenta
 *    la cuponera (un cupón de cada uno). Una cuenta tiene una sola cuponera.
 *  - Cada cupón se usa una vez: en la caja (con el número del club) o en el
 *    menú en línea (con su sesión).
 *
 * Las de la caja revisan que quien llama sea del negocio; las del cliente
 * (activar, usar en línea) solo las llama el servidor de B-POS (llave secreta),
 * que antes revisó la sesión del cliente (app/api/cupon).
 */
import type { Db, Row, Stmt } from "../db";
import type { RpcCtx, RpcFn } from "../rpc-types";
import { RpcError } from "../rpc-types";
import { isMember, randomFrom } from "./common";
import { nowIso } from "../values";

/** Sin letras que se confunden (0/O, 1/I/L) */
export const PROMO_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const PROMO_CODE_LENGTH = 8;
export const MAX_BATCH = 5000;
/** Lo apartado al pagar en línea que no se confirmó (se cerró la página) se regresa a los 20 minutos */
const PENDING_MS = 20 * 60 * 1000;

const n = (v: unknown) => {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
};
const str = (v: unknown, max = 200) => String(v ?? "").trim().slice(0, max);
const ids = (v: unknown) => (Array.isArray(v) ? v.map((x) => str(x, 40)).filter(Boolean).slice(0, 10) : []);

function requireService(ctx: RpcCtx) {
  if (ctx.auth.role !== "service") throw new RpcError("Sin permiso.", 403, "42501");
}

/** Negocio de quien llama: el que pide (si es suyo) o el primero de sus negocios */
async function callerBusiness(ctx: RpcCtx, wanted: unknown) {
  if (typeof wanted === "string" && wanted) {
    if (!(await isMember(ctx, wanted))) throw new RpcError("No tienes acceso a ese negocio.", 403, "42501");
    return wanted;
  }
  if (!ctx.auth.uid) throw new RpcError("Inicia sesión.", 401, "42501");
  const row = await ctx.db.first<{ business_id: string }>("SELECT business_id FROM business_members WHERE user_id = ? ORDER BY created_at LIMIT 1", [ctx.auth.uid]);
  if (!row) throw new RpcError("No tienes un negocio.", 403, "42501");
  return row.business_id;
}

async function batchOf(ctx: RpcCtx, batchId: unknown) {
  const b = await ctx.db.first<Row>("SELECT * FROM bpos_promo_batches WHERE id = ?", [str(batchId, 40)]);
  if (!b || !(await isMember(ctx, b.business_id))) throw new RpcError("No encontramos ese lote.");
  return b;
}

/** Crea `count` códigos nuevos en el lote (varios por consulta: D1 acepta 100 variables) */
export async function insertCodes(db: Db, businessId: string, batchId: string, count: number) {
  const made: string[] = [];
  const now = nowIso();
  for (let round = 0; round < 6 && made.length < count; round++) {
    const want = count - made.length;
    const fresh = Array.from({ length: want }, () => randomFrom(PROMO_CODE_ALPHABET, PROMO_CODE_LENGTH));
    const statements: Stmt[] = [];
    for (let i = 0; i < fresh.length; i += 20) {
      const part = fresh.slice(i, i + 20);
      statements.push({
        sql: `INSERT OR IGNORE INTO bpos_promo_codes (code, business_id, batch_id, scans, created_at) VALUES ${part.map(() => "(?, ?, ?, 0, ?)").join(", ")}`,
        params: part.flatMap((code) => [code, businessId, batchId, now]),
      });
    }
    for (let i = 0; i < statements.length; i += 50) await db.batch(statements.slice(i, i + 50));
    // Los que sí quedaron (casi nunca se repite uno, pero si pasa se hace otro)
    for (let i = 0; i < fresh.length; i += 90) {
      const part = fresh.slice(i, i + 90);
      const rows = await db.all<{ code: string }>(`SELECT code FROM bpos_promo_codes WHERE batch_id = ? AND code IN (${part.map(() => "?").join(", ")})`, [batchId, ...part]);
      const ok = new Set(rows.map((r) => r.code));
      for (const code of part) if (ok.has(code) && !made.includes(code)) made.push(code);
    }
  }
  return made;
}

/** Cupones usados en un pedido en línea que el negocio rechazó, o apartados que nunca se confirmaron: se regresan */
async function releaseStale(db: Db, accountId: string) {
  const pending = await db.all<{ id: string; order_id: string; used_at: string }>(
    "SELECT id, order_id, used_at FROM bpos_promo_coupons WHERE account_id = ? AND used_at IS NOT NULL AND used_channel = 'en línea'",
    [accountId]
  );
  for (const c of pending) {
    let back = false;
    if (!c.order_id) back = Date.parse(c.used_at) < Date.now() - PENDING_MS;
    else {
      const o = await db.first<{ status: string }>("SELECT status FROM bpos_online_orders WHERE id = ?", [c.order_id]);
      back = o?.status === "rechazado";
    }
    if (back) await db.run("UPDATE bpos_promo_coupons SET used_at = NULL, used_channel = '', used_ref = '', used_by = '', order_id = '' WHERE id = ?", [c.id]);
  }
}

function publicCoupon(r: Row) {
  let data: Row = {};
  try {
    data = typeof r.data === "string" ? JSON.parse(r.data) : (r.data as Row) || {};
  } catch {}
  return {
    id: r.id,
    coupon_id: r.coupon_id,
    cuponera_id: r.cuponera_id,
    name: r.name,
    data,
    created_at: r.created_at,
    expires_at: r.expires_at ?? null,
    used_at: r.used_at ?? null,
    used_channel: r.used_channel || "",
    used_ref: r.used_ref || "",
  };
}

async function accountCoupons(db: Db, accountId: string) {
  await releaseStale(db, accountId);
  const rows = await db.all<Row>("SELECT * FROM bpos_promo_coupons WHERE account_id = ? ORDER BY created_at, name", [accountId]);
  return rows.map(publicCoupon);
}

// ------------------------------------------------------------ caja (sesión del negocio)

/** Lotes con sus números: escaneados, se unieron al club y cupones canjeados */
const batches: RpcFn = async (ctx, args) => {
  const business = await callerBusiness(ctx, args.p_business_id);
  const rows = await ctx.db.all<Row>("SELECT * FROM bpos_promo_batches WHERE business_id = ? ORDER BY created_at DESC", [business]);
  const codes = await ctx.db.all<Row>(
    `SELECT batch_id, COUNT(*) AS total, SUM(CASE WHEN scans > 0 OR account_id IS NOT NULL THEN 1 ELSE 0 END) AS scanned,
            SUM(CASE WHEN account_id IS NOT NULL THEN 1 ELSE 0 END) AS activated, SUM(scans) AS scans,
            SUM(CASE WHEN printed_at IS NOT NULL OR scans > 0 OR account_id IS NOT NULL THEN 1 ELSE 0 END) AS printed
       FROM bpos_promo_codes WHERE business_id = ? GROUP BY batch_id`,
    [business]
  );
  const coupons = await ctx.db.all<Row>(
    `SELECT batch_id, COUNT(*) AS total, SUM(CASE WHEN used_at IS NOT NULL THEN 1 ELSE 0 END) AS redeemed,
            SUM(CASE WHEN used_at IS NOT NULL AND used_channel = 'caja' THEN 1 ELSE 0 END) AS in_store,
            SUM(CASE WHEN used_at IS NOT NULL AND used_channel = 'en línea' THEN 1 ELSE 0 END) AS online,
            COUNT(DISTINCT CASE WHEN used_at IS NOT NULL THEN account_id END) AS customers_redeemed
       FROM bpos_promo_coupons WHERE business_id = ? GROUP BY batch_id`,
    [business]
  );
  const byCode = new Map(codes.map((r) => [r.batch_id, r]));
  const byCoupon = new Map(coupons.map((r) => [r.batch_id, r]));
  return {
    business_id: business,
    batches: rows.map((b) => {
      const c = byCode.get(b.id) || {};
      const k = byCoupon.get(b.id) || {};
      return {
        id: b.id,
        name: b.name,
        kind: b.kind,
        quantity: n(b.quantity),
        // En el ticket solo cuentan los que ya salieron impresos (la caja guarda códigos de reserva)
        codes: b.kind === "ticket" ? n(c.printed) : n(c.total),
        width: n(b.width),
        height: n(b.height),
        round: Boolean(n(b.round)),
        archived: Boolean(n(b.archived)),
        created_at: b.created_at,
        scanned: n(c.scanned),
        scans: n(c.scans),
        activated: n(c.activated),
        coupons: n(k.total),
        redeemed: n(k.redeemed),
        redeemed_in_store: n(k.in_store),
        redeemed_online: n(k.online),
        customers_redeemed: n(k.customers_redeemed),
      };
    }),
  };
};

const batchCreate: RpcFn = async (ctx, args) => {
  const business = await callerBusiness(ctx, args.p_business_id);
  const name = str(args.p_name, 60);
  if (!name) throw new RpcError("Ponle nombre al lote.");
  const quantity = Math.trunc(n(args.p_quantity));
  if (quantity < 1 || quantity > MAX_BATCH) throw new RpcError(`La cantidad va de 1 a ${MAX_BATCH} stickers.`);
  const width = Math.min(30, Math.max(1, n(args.p_width) || 5));
  const height = Math.min(30, Math.max(1, n(args.p_height) || 3));
  const id = crypto.randomUUID();
  await ctx.db.run("INSERT INTO bpos_promo_batches (id, business_id, name, kind, quantity, width, height, round, archived, created_at) VALUES (?, ?, ?, 'stickers', ?, ?, ?, ?, 0, ?)", [
    id,
    business,
    name,
    quantity,
    width,
    height,
    args.p_round ? 1 : 0,
    nowIso(),
  ]);
  const made = await insertCodes(ctx.db, business, id, quantity);
  if (made.length < quantity) await ctx.db.run("UPDATE bpos_promo_batches SET quantity = ? WHERE id = ?", [made.length, id]);
  return { id, quantity: made.length };
};

const batchUpdate: RpcFn = async (ctx, args) => {
  const b = await batchOf(ctx, args.p_batch_id);
  const name = args.p_name === undefined ? b.name : str(args.p_name, 60) || b.name;
  const archived = args.p_archived === undefined ? n(b.archived) : args.p_archived ? 1 : 0;
  const width = args.p_width === undefined ? n(b.width) : Math.min(30, Math.max(1, n(args.p_width) || n(b.width)));
  const height = args.p_height === undefined ? n(b.height) : Math.min(30, Math.max(1, n(args.p_height) || n(b.height)));
  const round = args.p_round === undefined ? n(b.round) : args.p_round ? 1 : 0;
  await ctx.db.run("UPDATE bpos_promo_batches SET name = ?, archived = ?, width = ?, height = ?, round = ? WHERE id = ?", [name, archived, width, height, round, b.id]);
  return { ok: true };
};

/** Códigos de un lote para imprimir (los que nadie ha usado primero) */
const batchCodes: RpcFn = async (ctx, args) => {
  const b = await batchOf(ctx, args.p_batch_id);
  const limit = Math.min(MAX_BATCH, Math.max(1, Math.trunc(n(args.p_limit)) || MAX_BATCH));
  const rows = await ctx.db.all<{ code: string }>("SELECT code FROM bpos_promo_codes WHERE batch_id = ? ORDER BY (account_id IS NOT NULL), created_at, code LIMIT ?", [b.id, limit]);
  return rows.map((r) => r.code);
};

/** QR en el ticket: códigos nuevos para la caja (los guarda y los va imprimiendo) */
const ticketCodes: RpcFn = async (ctx, args) => {
  const business = await callerBusiness(ctx, args.p_business_id);
  const count = Math.min(100, Math.max(1, Math.trunc(n(args.p_count)) || 30));
  let batch = await ctx.db.first<{ id: string }>("SELECT id FROM bpos_promo_batches WHERE business_id = ? AND kind = 'ticket' ORDER BY created_at LIMIT 1", [business]);
  if (!batch) {
    batch = { id: crypto.randomUUID() };
    await ctx.db.run("INSERT INTO bpos_promo_batches (id, business_id, name, kind, quantity, width, height, round, archived, created_at) VALUES (?, ?, 'QR en el ticket', 'ticket', 0, 5, 5, 0, 0, ?)", [batch.id, business, nowIso()]);
  }
  const made = await insertCodes(ctx.db, business, batch.id, count);
  await ctx.db.run("UPDATE bpos_promo_batches SET quantity = quantity + ? WHERE id = ?", [made.length, batch.id]);
  return made;
};

/** La caja avisa qué códigos del ticket ya salieron impresos (para las métricas) */
const ticketPrinted: RpcFn = async (ctx, args) => {
  const business = await callerBusiness(ctx, args.p_business_id);
  const list = (Array.isArray(args.p_codes) ? args.p_codes : []).map((x) => str(x, 12).toUpperCase()).filter(Boolean).slice(0, 90);
  if (!list.length) return 0;
  const r = await ctx.db.run(
    `UPDATE bpos_promo_codes SET printed_at = ? WHERE business_id = ? AND printed_at IS NULL AND code IN (${list.map(() => "?").join(",")})`,
    [nowIso(), business, ...list]
  );
  return r.changes;
};

/** Cupones del socio (la caja lo eligió por teléfono o número del club) */
const memberCoupons: RpcFn = async (ctx, args) => {
  const account = str(args.p_account, 40);
  const a = await ctx.db.first<{ business_id: string }>("SELECT business_id FROM bpos_customer_accounts WHERE id = ?", [account]);
  if (!a || !(await isMember(ctx, a.business_id))) throw new RpcError("Cliente no encontrado.");
  return accountCoupons(ctx.db, account);
};

/** Canje en la caja: un solo uso (si otro equipo lo canjeó en ese instante, avisa) */
const redeem: RpcFn = async (ctx, args) => {
  const id = str(args.p_coupon_id, 40);
  const c = await ctx.db.first<Row>("SELECT * FROM bpos_promo_coupons WHERE id = ?", [id]);
  if (!c || !(await isMember(ctx, c.business_id))) throw new RpcError("Cupón no encontrado.");
  if (c.used_at) throw new RpcError(`El cupón "${c.name}" ya se usó${c.used_ref ? ` (${c.used_ref})` : ""}.`);
  if (c.expires_at && Date.parse(String(c.expires_at)) < Date.now()) throw new RpcError(`El cupón "${c.name}" ya venció.`);
  const r = await ctx.db.first(
    "UPDATE bpos_promo_coupons SET used_at = ?, used_channel = 'caja', used_ref = ?, used_by = ? WHERE id = ? AND used_at IS NULL RETURNING id",
    [nowIso(), str(args.p_ref, 80), str(args.p_by, 60), id]
  );
  if (!r) throw new RpcError(`El cupón "${c.name}" ya se usó.`);
  return { ok: true };
};

// ------------------------------------------------------------ cliente (las llama el servidor de B-POS)

/** Qué es este código (y cuenta el escaneo si `p_scan`) */
const codeInfo: RpcFn = async (ctx, args) => {
  requireService(ctx);
  const code = str(args.p_code, 20).toUpperCase();
  const row = await ctx.db.first<Row>(
    "SELECT c.code, c.business_id, c.batch_id, c.account_id, c.activated_at, c.scans, b.kind FROM bpos_promo_codes c JOIN bpos_promo_batches b ON b.id = c.batch_id WHERE c.code = ?",
    [code]
  );
  if (!row) return null;
  if (args.p_scan) {
    const now = nowIso();
    await ctx.db.run("UPDATE bpos_promo_codes SET scans = scans + 1, first_scan_at = COALESCE(first_scan_at, ?) WHERE code = ?", [now, code]);
  }
  return { code: row.code, business_id: row.business_id, batch_id: row.batch_id, kind: row.kind, account_id: row.account_id ?? null, activated_at: row.activated_at ?? null };
};

/**
 * Liga el código a la cuenta y le deja la cuponera.
 * - Si la cuenta ya tiene esta cuponera: no gasta el código ({ already: true }).
 * - Si el código ya es de otra cuenta: error.
 */
const activate: RpcFn = async (ctx, args) => {
  requireService(ctx);
  const code = str(args.p_code, 20).toUpperCase();
  const account = str(args.p_account, 40);
  const cuponera = str(args.p_cuponera, 40);
  const list = Array.isArray(args.p_coupons) ? (args.p_coupons as Row[]).slice(0, 20) : [];
  if (!cuponera || !list.length) throw new RpcError("Este restaurante todavía no tiene cuponera.");
  const info = await ctx.db.first<Row>("SELECT code, business_id, batch_id, account_id FROM bpos_promo_codes WHERE code = ?", [code]);
  if (!info) throw new RpcError("Ese código no existe.");
  const acc = await ctx.db.first<{ business_id: string }>("SELECT business_id FROM bpos_customer_accounts WHERE id = ?", [account]);
  if (!acc || acc.business_id !== info.business_id) throw new RpcError("Tu cuenta es de otro restaurante.");
  if (info.account_id && info.account_id !== account) throw new RpcError("Este código ya fue activado por otra persona.", 409);
  const existing = await ctx.db.first("SELECT 1 AS ok FROM bpos_promo_coupons WHERE account_id = ? AND cuponera_id = ? LIMIT 1", [account, cuponera]);
  if (existing) return { already: true, mine: info.account_id === account, coupons: await accountCoupons(ctx.db, account) };

  const now = nowIso();
  const expires = typeof args.p_expires === "string" && args.p_expires ? args.p_expires : null;
  const statements: Stmt[] = [
    { sql: "UPDATE bpos_promo_codes SET account_id = ?, activated_at = ?, scans = MAX(scans, 1), first_scan_at = COALESCE(first_scan_at, ?) WHERE code = ? AND (account_id IS NULL OR account_id = ?)", params: [account, now, now, code, account] },
  ];
  for (const c of list) {
    statements.push({
      sql: `INSERT OR IGNORE INTO bpos_promo_coupons (id, business_id, account_id, cuponera_id, coupon_id, code, batch_id, name, data, created_at, expires_at, used_at, used_channel, used_ref, used_by, order_id)
            SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, '', '', '', '' WHERE EXISTS (SELECT 1 FROM bpos_promo_codes WHERE code = ? AND account_id = ?)`,
      params: [crypto.randomUUID(), info.business_id, account, cuponera, str(c.id, 40), code, info.batch_id, str(c.name, 80), JSON.stringify(c.data ?? {}), now, expires, code, account],
    });
  }
  await ctx.db.batch(statements);
  const claimed = await ctx.db.first<{ account_id: string }>("SELECT account_id FROM bpos_promo_codes WHERE code = ?", [code]);
  if (claimed?.account_id !== account) throw new RpcError("Este código ya fue activado por otra persona.", 409);
  return { already: false, coupons: await accountCoupons(ctx.db, account) };
};

const myCoupons: RpcFn = async (ctx, args) => {
  requireService(ctx);
  return accountCoupons(ctx.db, str(args.p_account, 40));
};

/** Pagar en línea: aparta los cupones (todos o ninguno) antes de mandar el pedido */
const onlineUse: RpcFn = async (ctx, args) => {
  requireService(ctx);
  const account = str(args.p_account, 40);
  const list = ids(args.p_ids);
  if (!list.length) return { ok: true };
  await releaseStale(ctx.db, account);
  const now = nowIso();
  const done: string[] = [];
  for (const id of list) {
    const r = await ctx.db.first(
      "UPDATE bpos_promo_coupons SET used_at = ?, used_channel = 'en línea', used_ref = 'Pedido en línea', used_by = '', order_id = '' WHERE id = ? AND account_id = ? AND used_at IS NULL AND (expires_at IS NULL OR expires_at > ?) RETURNING id",
      [now, id, account, now]
    );
    if (!r) {
      for (const back of done) await ctx.db.run("UPDATE bpos_promo_coupons SET used_at = NULL, used_channel = '', used_ref = '' WHERE id = ? AND account_id = ? AND order_id = ''", [back, account]);
      const c = await ctx.db.first<{ name: string }>("SELECT name FROM bpos_promo_coupons WHERE id = ?", [id]);
      throw new RpcError(`El cupón "${c?.name || ""}" ya se usó o venció. Quítalo de tu pedido.`, 409);
    }
    done.push(id);
  }
  return { ok: true };
};

/** El pedido ya se mandó: los cupones quedan con su pedido (si el negocio lo rechaza, regresan) */
const onlineConfirm: RpcFn = async (ctx, args) => {
  requireService(ctx);
  const account = str(args.p_account, 40);
  const order = await ctx.db.first<{ id: string; folio: string; business_id: string }>("SELECT id, folio, business_id FROM bpos_online_orders WHERE id = ? AND token = ?", [str(args.p_order_id, 40), str(args.p_order_token, 40)]);
  if (!order) throw new RpcError("No encontramos el pedido.");
  for (const id of ids(args.p_ids)) {
    await ctx.db.run("UPDATE bpos_promo_coupons SET order_id = ?, used_ref = ? WHERE id = ? AND account_id = ? AND business_id = ? AND used_channel = 'en línea'", [order.id, `Pedido en línea ${order.folio}`, id, account, order.business_id]);
  }
  return { ok: true };
};

/** No se pudo mandar el pedido: se regresan */
const onlineRelease: RpcFn = async (ctx, args) => {
  requireService(ctx);
  const account = str(args.p_account, 40);
  for (const id of ids(args.p_ids)) {
    await ctx.db.run("UPDATE bpos_promo_coupons SET used_at = NULL, used_channel = '', used_ref = '' WHERE id = ? AND account_id = ? AND used_channel = 'en línea' AND order_id = ''", [id, account]);
  }
  return { ok: true };
};

export const PROMO_RPC: Record<string, RpcFn> = {
  bpos_promo_batches: batches,
  bpos_promo_batch_create: batchCreate,
  bpos_promo_batch_update: batchUpdate,
  bpos_promo_batch_codes: batchCodes,
  bpos_promo_ticket_codes: ticketCodes,
  bpos_promo_ticket_printed: ticketPrinted,
  bpos_promo_member_coupons: memberCoupons,
  bpos_promo_redeem: redeem,
  bpos_promo_code_info: codeInfo,
  bpos_promo_activate: activate,
  bpos_promo_my_coupons: myCoupons,
  bpos_promo_online_use: onlineUse,
  bpos_promo_online_confirm: onlineConfirm,
  bpos_promo_online_release: onlineRelease,
};
