/**
 * Cuponera del club (Configuración → Club → Promocionales).
 *
 * El restaurante arma su cuponera (cupones de producto gratis, con día y
 * requisito) y la reparte con QR únicos: en stickers (lotes que imprime con
 * su impresora de etiquetas) o en el ticket del cliente. Quien escanea entra
 * o se registra en el club y la cuponera queda en su cuenta; cada cupón se
 * usa una vez, en la caja (con su número del club) o en el menú en línea.
 *
 * La configuración se guarda en "bpos_club_promos" (todas las sucursales);
 * los códigos y cupones viven en la nube (nube/rpc/promo.ts).
 */
import { getSupabase } from "@/lib/supabase/client";

export type PromoReward = { kind: "product"; productId: number; productName: string } | { kind: "category"; category: string };

export type PromoCoupon = {
  id: string;
  emoji: string;
  name: string;
  description: string;
  /** Días que sirve (0 = domingo … 6 = sábado); vacío = cualquier día */
  days: number[];
  reward: PromoReward;
  /** Requisito que se revisa solo: comprar al menos `qty` de la categoría ("" = cualquier producto) */
  requirement: { category: string; qty: number } | null;
  /** Lo que revisa la cajera (identificación, mesa de 3 o más…) */
  note: string;
  /** También se puede usar en el menú en línea */
  online: boolean;
};

export type PromoPage = {
  badge: string;
  title: string;
  subtitle: string;
  successTitle: string;
  successText: string;
  background: string;
  card: string;
  accent: string;
  text: string;
};

export type UnifiedPage = {
  title: string;
  subtitle: string;
  orderButton: string;
  advantagesTitle: string;
  /** Una ventaja por renglón */
  advantages: string;
  showSocials: boolean;
};

export type TicketQrMode = "replace" | "both" | "unify";
export type TicketKind = "local" | "didi" | "uber" | "rappi";

export type ClubPromos = {
  /** Cambia al reiniciar la cuponera (quien ya tenía la anterior puede activar la nueva) */
  cuponeraId: string;
  coupons: PromoCoupon[];
  /** Días de vigencia desde que la activa (0 = no vence) */
  validDays: number;
  stickers: boolean;
  ticket: { on: boolean; mode: TicketQrMode; caption: string; kinds: TicketKind[] };
  page: PromoPage;
  unified: UnifiedPage;
};

export const DAY_NAMES = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
export const TICKET_KINDS: { kind: TicketKind; label: string }[] = [
  { kind: "local", label: "Mostrador y en línea" },
  { kind: "didi", label: "DiDi Food" },
  { kind: "uber", label: "Uber Eats" },
  { kind: "rappi", label: "Rappi" },
];

export const DEFAULT_PAGE: PromoPage = {
  badge: "",
  title: "¡Felicidades!",
  subtitle: "Tienes cupones esperando por ti.",
  successTitle: "¡Listo! Tus cupones ya son tuyos",
  successText: "Úsalos en el local diciendo tu número del club, o al pedir en línea con tu cuenta.",
  background: "#111111",
  card: "#1f1f1f",
  accent: "#f97316",
  text: "#ffffff",
};

export const DEFAULT_UNIFIED: UnifiedPage = {
  title: "Accede a tu cuponera especial",
  subtitle: "Activa tus cupones, pide en línea y junta beneficios en cada compra.",
  orderButton: "Pide en línea",
  advantagesTitle: "Ventajas de ser del club",
  advantages: "Cupones y promociones exclusivas\nJuntas en cada compra\nTu tarjeta en el celular",
  showSocials: true,
};

export const DEFAULT_PROMOS: ClubPromos = {
  cuponeraId: "",
  coupons: [],
  validDays: 0,
  stickers: false,
  ticket: { on: false, mode: "replace", caption: "🎁 Escanea y activa tus cupones", kinds: ["local", "didi", "uber", "rappi"] },
  page: DEFAULT_PAGE,
  unified: DEFAULT_UNIFIED,
};

const KEY = "bpos_club_promos";
export const CLUB_PROMOS_EVENT = "bpos:club-promos-updated";

const str = (v: unknown, max: number, fallback = "") => (typeof v === "string" ? v.slice(0, max) : fallback);
const color = (v: unknown, fallback: string) => (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v : fallback);
export const newId = () => Math.random().toString(36).slice(2, 10);

function normalizeCoupon(raw: unknown): PromoCoupon | null {
  if (!raw || typeof raw !== "object") return null;
  const c = raw as Record<string, unknown>;
  const r = (c.reward || {}) as Record<string, unknown>;
  const reward: PromoReward =
    r.kind === "category" ? { kind: "category", category: str(r.category, 60) } : { kind: "product", productId: Number(r.productId) || 0, productName: str(r.productName, 80) };
  const req = c.requirement as Record<string, unknown> | null | undefined;
  const qty = Math.max(0, Math.min(20, Math.trunc(Number(req?.qty) || 0)));
  return {
    id: str(c.id, 20) || newId(),
    emoji: str(c.emoji, 8, "🎁") || "🎁",
    name: str(c.name, 60),
    description: str(c.description, 200),
    days: Array.isArray(c.days) ? [...new Set(c.days.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort() : [],
    reward,
    requirement: qty > 0 ? { category: str(req?.category, 60), qty } : null,
    note: str(c.note, 160),
    online: c.online !== false,
  };
}

export function normalizePromos(raw: unknown): ClubPromos {
  const v = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const t = (v.ticket || {}) as Record<string, unknown>;
  const p = (v.page || {}) as Record<string, unknown>;
  const u = (v.unified || {}) as Record<string, unknown>;
  const kinds = Array.isArray(t.kinds) ? (t.kinds.filter((k) => TICKET_KINDS.some((x) => x.kind === k)) as TicketKind[]) : DEFAULT_PROMOS.ticket.kinds;
  return {
    cuponeraId: str(v.cuponeraId, 20),
    coupons: (Array.isArray(v.coupons) ? v.coupons : []).map(normalizeCoupon).filter((c): c is PromoCoupon => Boolean(c)).slice(0, 12),
    validDays: Math.max(0, Math.min(730, Math.trunc(Number(v.validDays) || 0))),
    stickers: v.stickers === true,
    ticket: {
      on: t.on === true,
      mode: t.mode === "both" || t.mode === "unify" ? t.mode : "replace",
      caption: str(t.caption, 80, DEFAULT_PROMOS.ticket.caption),
      kinds,
    },
    page: {
      badge: str(p.badge, 30),
      title: str(p.title, 60, DEFAULT_PAGE.title),
      subtitle: str(p.subtitle, 120, DEFAULT_PAGE.subtitle),
      successTitle: str(p.successTitle, 60, DEFAULT_PAGE.successTitle),
      successText: str(p.successText, 200, DEFAULT_PAGE.successText),
      background: color(p.background, DEFAULT_PAGE.background),
      card: color(p.card, DEFAULT_PAGE.card),
      accent: color(p.accent, DEFAULT_PAGE.accent),
      text: color(p.text, DEFAULT_PAGE.text),
    },
    unified: {
      title: str(u.title, 60, DEFAULT_UNIFIED.title),
      subtitle: str(u.subtitle, 160, DEFAULT_UNIFIED.subtitle),
      orderButton: str(u.orderButton, 30, DEFAULT_UNIFIED.orderButton) || DEFAULT_UNIFIED.orderButton,
      advantagesTitle: str(u.advantagesTitle, 60, DEFAULT_UNIFIED.advantagesTitle),
      advantages: str(u.advantages, 600, DEFAULT_UNIFIED.advantages),
      showSocials: u.showSocials !== false,
    },
  };
}

export function getClubPromos(): ClubPromos {
  if (typeof window === "undefined") return DEFAULT_PROMOS;
  try {
    return normalizePromos(JSON.parse(localStorage.getItem(KEY) || "null"));
  } catch {
    return DEFAULT_PROMOS;
  }
}

export function saveClubPromos(patch: Partial<ClubPromos>) {
  const current = getClubPromos();
  const next = normalizePromos({ ...current, ...patch });
  // La primera vez que hay cupones nace la cuponera
  if (!next.cuponeraId && next.coupons.length) next.cuponeraId = newId();
  localStorage.setItem(KEY, JSON.stringify(next));
  window.dispatchEvent(new Event(CLUB_PROMOS_EVENT));
  return next;
}

/** ¿Se reparte la cuponera? (tiene cupones y al menos una forma de repartir) */
export const promosActive = (c: ClubPromos) => c.coupons.length > 0 && Boolean(c.cuponeraId) && (c.stickers || c.ticket.on);

// ------------------------------------------------------------ reglas de cada cupón (caja, menú en línea y servidor)

/** Día de la semana en México (0 = domingo) */
export function mexicoWeekday(now = new Date()) {
  const name = new Intl.DateTimeFormat("en-US", { timeZone: "America/Mexico_City", weekday: "short" }).format(now);
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(name);
}

/** "Lunes", "Lunes y miércoles", "Todos los días" */
export function daysLabel(days: number[]) {
  if (!days.length || days.length === 7) return "Todos los días";
  const names = days.map((d) => DAY_NAMES[d]);
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} y ${names[names.length - 1].toLowerCase()}`;
}

export function rewardLabel(r: PromoReward) {
  return r.kind === "category" ? `1 de ${r.category || "la categoría"} gratis` : `${r.productName || "Producto"} gratis`;
}

export function requirementLabel(c: Pick<PromoCoupon, "requirement">) {
  const q = c.requirement;
  if (!q) return "";
  return q.category ? `En la compra de ${q.qty} ${q.category}` : `En la compra de ${q.qty} producto${q.qty === 1 ? "" : "s"}`;
}

export type CouponCartLine = { category?: string; quantity: number; coupon?: boolean };
export type CouponCheck = { ok: true } | { ok: false; reason: string; canOverride: boolean };

const sameText = (a: string, b: string) => a.trim().toLocaleLowerCase("es") === b.trim().toLocaleLowerCase("es");

/**
 * ¿Se puede usar hoy este cupón con este pedido?
 * canOverride: en la caja la cajera puede usarlo aunque falte el requisito (no el día ni la vigencia).
 */
export function checkPromoCoupon(
  coupon: Pick<PromoCoupon, "name" | "days" | "requirement" | "online">,
  opts: { channel: "caja" | "en línea"; lines: CouponCartLine[]; now?: Date; expiresAt?: string | null; usedAt?: string | null }
): CouponCheck {
  const now = opts.now || new Date();
  if (opts.usedAt) return { ok: false, reason: "Ya se usó.", canOverride: false };
  if (opts.expiresAt && Date.parse(opts.expiresAt) < now.getTime()) return { ok: false, reason: "Ya venció.", canOverride: false };
  if (opts.channel === "en línea" && !coupon.online) return { ok: false, reason: "Este cupón es solo en el local: di tu número del club en caja.", canOverride: false };
  if (coupon.days.length && coupon.days.length < 7 && !coupon.days.includes(mexicoWeekday(now))) {
    return { ok: false, reason: `Este cupón es para: ${daysLabel(coupon.days).toLowerCase()}.`, canOverride: false };
  }
  const req = coupon.requirement;
  if (req && req.qty > 0) {
    const have = opts.lines.filter((l) => !l.coupon && (!req.category || sameText(l.category || "", req.category))).reduce((a, l) => a + Math.max(0, Math.ceil(l.quantity)), 0);
    if (have < req.qty) {
      const missing = req.qty - have;
      return { ok: false, reason: `Te falta${missing === 1 ? "" : "n"} ${missing} ${req.category || `producto${missing === 1 ? "" : "s"}`} para usarlo (${requirementLabel(coupon).toLowerCase()}).`, canOverride: true };
    }
  }
  return { ok: true };
}

/** Lo que se guarda en la cuenta del cliente al activar (por si después cambian la cuponera) */
export function couponSnapshot(c: PromoCoupon) {
  return { emoji: c.emoji, name: c.name, description: c.description, days: c.days, reward: c.reward, requirement: c.requirement, note: c.note, online: c.online };
}

/** Cupón de una cuenta, con sus reglas: las de hoy en la configuración o, si ya no existe, las que tenía al activarlo */
export type AccountCoupon = {
  id: string;
  coupon_id: string;
  name: string;
  data: Partial<ReturnType<typeof couponSnapshot>>;
  expires_at: string | null;
  used_at: string | null;
  used_channel: string;
  used_ref: string;
};

export function couponRules(row: AccountCoupon, config?: ClubPromos): PromoCoupon {
  const live = config?.coupons.find((c) => c.id === row.coupon_id);
  if (live) return live;
  return normalizeCoupon({ id: row.coupon_id, ...row.data, name: row.data?.name || row.name }) || { ...DEFAULT_COUPON, id: row.coupon_id, name: row.name };
}

export const DEFAULT_COUPON: PromoCoupon = {
  id: "",
  emoji: "🎁",
  name: "",
  description: "",
  days: [],
  reward: { kind: "product", productId: 0, productName: "" },
  requirement: null,
  note: "",
  online: true,
};

// ------------------------------------------------------------ direcciones

export const PROMO_SITE = process.env.NEXT_PUBLIC_BPOS_SERVER || "https://www.bpos.com.mx";
export const promoCodeUrl = (code: string) => `${PROMO_SITE}/cupon/${code}`;

// ------------------------------------------------------------ caja: lotes, métricas y canje

export type PromoBatch = {
  id: string;
  name: string;
  kind: "stickers" | "ticket";
  quantity: number;
  codes: number;
  width: number;
  height: number;
  round: boolean;
  archived: boolean;
  created_at: string;
  scanned: number;
  scans: number;
  activated: number;
  coupons: number;
  redeemed: number;
  redeemed_in_store: number;
  redeemed_online: number;
  customers_redeemed: number;
};

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await getSupabase().rpc(fn, args);
  if (error) throw new Error(error.message || "No se pudo. Revisa tu internet.");
  return data as T;
}

export const listPromoBatches = (businessId?: string) => rpc<{ business_id: string; batches: PromoBatch[] }>("bpos_promo_batches", businessId ? { p_business_id: businessId } : {});
export const createPromoBatch = (b: { name: string; quantity: number; width: number; height: number; round: boolean; businessId?: string }) =>
  rpc<{ id: string; quantity: number }>("bpos_promo_batch_create", { p_name: b.name, p_quantity: b.quantity, p_width: b.width, p_height: b.height, p_round: b.round, ...(b.businessId ? { p_business_id: b.businessId } : {}) });
export const updatePromoBatch = (id: string, patch: { name?: string; archived?: boolean; width?: number; height?: number; round?: boolean }) =>
  rpc<{ ok: boolean }>("bpos_promo_batch_update", {
    p_batch_id: id,
    ...(patch.name !== undefined ? { p_name: patch.name } : {}),
    ...(patch.archived !== undefined ? { p_archived: patch.archived } : {}),
    ...(patch.width !== undefined ? { p_width: patch.width } : {}),
    ...(patch.height !== undefined ? { p_height: patch.height } : {}),
    ...(patch.round !== undefined ? { p_round: patch.round } : {}),
  });
export const promoBatchCodes = (id: string, limit?: number) => rpc<string[]>("bpos_promo_batch_codes", { p_batch_id: id, ...(limit ? { p_limit: limit } : {}) });
export const memberPromoCoupons = (accountId: string) => rpc<AccountCoupon[]>("bpos_promo_member_coupons", { p_account: accountId });
export const redeemPromoCoupon = (couponId: string, ref: string, by: string) => rpc<{ ok: boolean }>("bpos_promo_redeem", { p_coupon_id: couponId, p_ref: ref, p_by: by });

/** Renglón de la caja que es un cupón del club: "…|cupon:<id>" */
export const COUPON_LINE = "|cupon:";
/** Cupón que el cliente ya canjeó en el menú en línea (la caja no lo vuelve a canjear) */
export const ONLINE_COUPON_LINE = "|cupon-linea:";
export const isCouponLineId = (lineId: string) => lineId.includes(COUPON_LINE) || lineId.includes(ONLINE_COUPON_LINE);
export const couponIdOfLine = (lineId: string) => (lineId.includes(COUPON_LINE) ? lineId.slice(lineId.indexOf(COUPON_LINE) + COUPON_LINE.length) : "");

// ------------------------------------------------------------ QR en el ticket: códigos guardados en esta caja

// Sin "bpos_" para que la sincronización no los suba (cada caja tiene los suyos)
const poolKey = (businessId: string) => `cuponera-ticket:${businessId}`;
let refilling: Promise<void> | null = null;

function readPool(businessId: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(poolKey(businessId)) || "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** Pide más códigos a la nube cuando quedan pocos (sin internet no pasa nada: sale el QR de siempre) */
export function refillTicketCodes(businessId: string, min = 15) {
  if (typeof window === "undefined" || !businessId) return Promise.resolve();
  if (readPool(businessId).length >= min) return Promise.resolve();
  if (!refilling) {
    refilling = rpc<string[]>("bpos_promo_ticket_codes", { p_business_id: businessId, p_count: 40 })
      .then((codes) => {
        const pool = [...new Set([...readPool(businessId), ...(codes || [])])];
        localStorage.setItem(poolKey(businessId), JSON.stringify(pool));
      })
      .catch(() => undefined)
      .finally(() => {
        refilling = null;
      });
  }
  return refilling;
}

/** Saca un código para el ticket (y pide más si quedan pocos). "" si no hay. */
export async function takeTicketCode(businessId: string, waitMs = 2500) {
  if (typeof window === "undefined" || !businessId) return "";
  if (!readPool(businessId).length) await Promise.race([refillTicketCodes(businessId), new Promise((r) => setTimeout(r, waitMs))]);
  const pool = readPool(businessId);
  const code = pool.shift() || "";
  localStorage.setItem(poolKey(businessId), JSON.stringify(pool));
  void refillTicketCodes(businessId);
  return code;
}

/** Ticket ya impreso → su código (la reimpresión sale con el mismo QR, no gasta otro) */
const usedKey = (businessId: string) => `cuponera-ticket-usados:${businessId}`;
const printedKey = (businessId: string) => `cuponera-ticket-impresos:${businessId}`;
function readJson<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(localStorage.getItem(key) || "null") as T) ?? fallback;
  } catch {
    return fallback;
  }
}

/** Avisa a la nube qué códigos salieron impresos (si no hay internet, se manda después) */
export function flushPrintedTicketCodes(businessId: string) {
  if (typeof window === "undefined" || !businessId) return Promise.resolve();
  const pending = readJson<string[]>(printedKey(businessId), []);
  if (!pending.length) return Promise.resolve();
  const batch = pending.slice(0, 90);
  return rpc<number>("bpos_promo_ticket_printed", { p_business_id: businessId, p_codes: batch })
    .then(() => {
      const left = readJson<string[]>(printedKey(businessId), []).filter((c) => !batch.includes(c));
      localStorage.setItem(printedKey(businessId), JSON.stringify(left));
    })
    .catch(() => undefined);
}

/**
 * Código para el ticket de un pedido: si ese pedido ya se imprimió, el mismo
 * (reimpresión); si no, uno nuevo de la reserva, que se cuenta como repartido.
 */
export async function ticketCodeFor(businessId: string, ticketKey: string) {
  if (typeof window === "undefined" || !businessId) return "";
  const used = readJson<Record<string, string>>(usedKey(businessId), {});
  if (ticketKey && used[ticketKey]) return used[ticketKey];
  const code = await takeTicketCode(businessId);
  if (!code) return "";
  if (ticketKey) {
    used[ticketKey] = code;
    const keys = Object.keys(used);
    for (const k of keys.slice(0, Math.max(0, keys.length - 400))) delete used[k];
    localStorage.setItem(usedKey(businessId), JSON.stringify(used));
  }
  const pending = readJson<string[]>(printedKey(businessId), []);
  localStorage.setItem(printedKey(businessId), JSON.stringify([...pending, code].slice(-500)));
  void flushPrintedTicketCodes(businessId);
  return code;
}

// ------------------------------------------------------------ stickers

const escHtml = (s: string) => s.replace(/[<>&"]/g, (ch) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[ch]!);

/**
 * Hoja para la impresora de stickers: una página por sticker, del tamaño exacto
 * (cm). QR negro sobre fondo blanco o del color del sticker.
 */
export async function stickerSheetHtml(codes: string[], size: { width: number; height: number; round: boolean }, caption = "Escanea y activa tus cupones") {
  const QRCode = (await import("qrcode")).default;
  const w = Math.max(1, size.width) * 10;
  const h = Math.max(1, size.height) * 10;
  const qrMm = Math.max(8, Math.min(w, h) * (size.round ? 0.62 : 0.78) - (caption && h > 22 ? 4 : 0));
  const showCaption = Boolean(caption) && (h >= 22 || w >= 40);
  const pages = await Promise.all(
    codes.map(async (code) => {
      const svg = await QRCode.toString(promoCodeUrl(code), { type: "svg", margin: 0, errorCorrectionLevel: "M", color: { dark: "#000000", light: "#0000" } });
      return `<div class="s"><div class="q">${svg}</div>${showCaption ? `<div class="c">${escHtml(caption)}</div>` : ""}<div class="k">${code}</div></div>`;
    })
  );
  return `<!doctype html><html><head><meta charset="utf-8"><title>Stickers</title><style>
    @page { size: ${w}mm ${h}mm; margin: 0; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { width: ${w}mm; }
    body { font-family: Arial, Helvetica, sans-serif; color: #000; }
    .s { width: ${w}mm; height: ${h}mm; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 0.6mm; overflow: hidden; page-break-after: always; break-after: page; ${size.round ? "border-radius: 50%;" : ""} }
    .s:last-child { page-break-after: auto; break-after: auto; }
    .q { width: ${qrMm}mm; height: ${qrMm}mm; }
    .q svg { width: 100%; height: 100%; display: block; }
    .c { font-size: ${Math.max(1.8, Math.min(3, h / 12))}mm; font-weight: 900; text-align: center; line-height: 1.05; max-width: 92%; }
    .k { font-size: 1.7mm; letter-spacing: 0.3mm; }
  </style></head><body>${pages.join("")}<script>window.onload=()=>setTimeout(()=>print(),400)</script></body></html>`;
}

export async function printStickers(codes: string[], size: { width: number; height: number; round: boolean }, caption?: string) {
  const w = window.open("", "_blank");
  if (!w) throw new Error("Tu navegador bloqueó la ventana de impresión: permite ventanas emergentes para B-POS.");
  w.document.write("<p style='font-family:Arial;padding:20px'>Preparando stickers…</p>");
  const html = await stickerSheetHtml(codes, size, caption);
  w.document.open();
  w.document.write(html);
  w.document.close();
}
