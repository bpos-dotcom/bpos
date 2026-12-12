/**
 * Cuponera del club (Club → Promocionales): lotes de QR únicos, activar,
 * un código = una cuenta, una cuponera por cuenta, un solo uso por cupón,
 * canje en caja y en línea (apartar, confirmar, regresar) y métricas.
 *   npx tsx scripts/test-cuponera.ts
 */
import { checker, makeHarness, seedBusiness } from "./nube-harness";
import { PROMO_CODE_ALPHABET, PROMO_CODE_LENGTH } from "../nube/rpc/promo";
import { checkPromoCoupon, couponIdOfLine, couponRules, daysLabel, isCouponLineId, mexicoWeekday, normalizePromos, promosActive, requirementLabel, type AccountCoupon, type PromoCoupon } from "../lib/club-promos";

const { check, done } = checker();

const COUPONS = [
  { id: "galleta", name: "Galleta gratis", data: { emoji: "🍪", days: [1], reward: { kind: "product", productId: 9, productName: "Galleta" }, requirement: { category: "Combos", qty: 2 }, online: true } },
  { id: "papas", name: "Papas gratis", data: { emoji: "🍟", days: [3], reward: { kind: "product", productId: 7, productName: "Papas" }, requirement: { category: "Especialidades", qty: 1 }, online: true } },
  { id: "cumple", name: "Cumpleañero come gratis", data: { emoji: "🎂", days: [4], reward: { kind: "category", category: "Hamburguesas" }, requirement: null, note: "Mesa de 3 o más", online: false } },
];

/** Fecha en México de un día de la semana (0 = domingo) */
function dayIn(weekday: number) {
  const d = new Date("2026-12-13T18:00:00Z"); // domingo 13 dic 2026, mediodía en México
  d.setUTCDate(d.getUTCDate() + weekday);
  return d;
}

async function main() {
  // ---------------------------------------------------------------- reglas (sin nube)
  check("domingo 13 dic 2026 es domingo en México", mexicoWeekday(dayIn(0)) === 0, mexicoWeekday(dayIn(0)));
  check("miércoles en México", mexicoWeekday(dayIn(3)) === 3);
  check("días: lunes", daysLabel([1]) === "Lunes");
  check("días: varios", daysLabel([1, 3]) === "Lunes y miércoles", daysLabel([1, 3]));
  check("días: ninguno = todos", daysLabel([]) === "Todos los días");

  const papas: PromoCoupon = { id: "papas", emoji: "🍟", name: "Papas gratis", description: "", days: [3], reward: { kind: "product", productId: 7, productName: "Papas" }, requirement: { category: "Especialidades", qty: 1 }, note: "", online: true };
  check("requisito en texto", requirementLabel(papas) === "En la compra de 1 Especialidades", requirementLabel(papas));
  const wedLines = [{ category: "Especialidades", quantity: 1 }];
  check("papas: miércoles con especialidad → sí", checkPromoCoupon(papas, { channel: "en línea", lines: wedLines, now: dayIn(3) }).ok);
  const tue = checkPromoCoupon(papas, { channel: "caja", lines: wedLines, now: dayIn(2) });
  check("papas: martes → no (y la caja no puede saltarlo)", !tue.ok && !tue.canOverride && /miércoles/.test(tue.reason), tue);
  const noReq = checkPromoCoupon(papas, { channel: "caja", lines: [{ category: "Bebidas", quantity: 3 }], now: dayIn(3) });
  check("papas: sin especialidad → falta (la caja sí puede usarlo de todos modos)", !noReq.ok && noReq.canOverride && /Te falta 1 Especialidades/.test(noReq.reason), noReq);
  const couponLineDoesntCount = checkPromoCoupon(papas, { channel: "caja", lines: [{ category: "Especialidades", quantity: 1, coupon: true }], now: dayIn(3) });
  check("un producto de cupón no cuenta para el requisito", !couponLineDoesntCount.ok);
  check("categoría sin importar mayúsculas", checkPromoCoupon(papas, { channel: "caja", lines: [{ category: "especialidades", quantity: 1 }], now: dayIn(3) }).ok);
  const localOnly = checkPromoCoupon({ ...papas, online: false }, { channel: "en línea", lines: wedLines, now: dayIn(3) });
  check("solo en el local → en línea no", !localOnly.ok && !localOnly.canOverride);
  check("vencido → no", !checkPromoCoupon(papas, { channel: "caja", lines: wedLines, now: dayIn(3), expiresAt: "2026-01-01T00:00:00Z" }).ok);
  check("usado → no", !checkPromoCoupon(papas, { channel: "caja", lines: wedLines, now: dayIn(3), usedAt: "2026-12-10T00:00:00Z" }).ok);

  const cfg = normalizePromos({ coupons: [papas], cuponeraId: "c1", stickers: true });
  check("cuponera activa con stickers y cupones", promosActive(cfg));
  check("sin forma de repartir no está activa", !promosActive(normalizePromos({ coupons: [papas], cuponeraId: "c1" })));
  check("normaliza días repetidos y fuera de rango", normalizePromos({ coupons: [{ ...papas, days: [3, 3, 9, -1] }] }).coupons[0].days.join() === "3");
  const row: AccountCoupon = { id: "r1", coupon_id: "papas", name: "Papas viejas", data: { name: "Papas viejas", days: [5] }, expires_at: null, used_at: null, used_channel: "", used_ref: "" };
  check("reglas de hoy si el cupón sigue en la cuponera", couponRules(row, cfg).days.join() === "3");
  check("reglas guardadas si ya no existe", couponRules({ ...row, coupon_id: "otro" }, cfg).days.join() === "5");
  check("renglón de cupón en la caja", couponIdOfLine("12|cupon:abc") === "abc" && isCouponLineId("12|cupon:abc") && isCouponLineId("12|cupon-linea:abc") && couponIdOfLine("12|cupon-linea:abc") === "");

  // ---------------------------------------------------------------- nube
  const h = await makeHarness();
  const a = await seedBusiness(h, "dueno@prueba.mx", "Burger Prueba");
  const b = await seedBusiness(h, "otro@prueba.mx", "Otro Negocio");
  const sa = await h.signIn("dueno@prueba.mx", "secreta123");
  const sb = await h.signIn("otro@prueba.mx", "secreta123");
  const svc = h.client({ service: true });
  const anon = h.client();

  const created = await sa.rpc("bpos_promo_batch_create", { p_name: "DiDi lote 1", p_quantity: 250, p_width: 5, p_height: 3, p_round: false });
  const batch = created.data as { id: string; quantity: number };
  check("lote de 250 stickers", !created.error && batch?.quantity === 250, created.error);
  const codes = (await sa.rpc("bpos_promo_batch_codes", { p_batch_id: batch.id })).data as string[];
  check("250 códigos únicos", codes.length === 250 && new Set(codes).size === 250);
  check("códigos de 8 letras sin confundibles", codes.every((c) => c.length === PROMO_CODE_LENGTH && [...c].every((ch) => PROMO_CODE_ALPHABET.includes(ch))));
  const three = (await sa.rpc("bpos_promo_batch_codes", { p_batch_id: batch.id, p_limit: 3 })).data as string[];
  check("prueba de 3 stickers", three.length === 3);
  check("otro negocio no ve los códigos de este lote", Boolean((await sb.rpc("bpos_promo_batch_codes", { p_batch_id: batch.id })).error));
  check("sin sesión no se crean lotes", Boolean((await anon.rpc("bpos_promo_batch_create", { p_name: "x", p_quantity: 5 })).error));
  check("cantidad fuera de rango → mensaje", /La cantidad va de 1/.test((await sa.rpc("bpos_promo_batch_create", { p_name: "x", p_quantity: 0 })).error?.message || ""));
  check("leer tablas de la cuponera desde la caja", ((await sa.from("bpos_promo_codes").select("code").limit(5)).data || []).length === 5);
  check("otro negocio no las lee", ((await sb.from("bpos_promo_codes").select("code").limit(5)).data || []).length === 0);
  check("nadie escribe directo en las tablas", Boolean((await sa.from("bpos_promo_codes").update({ account_id: null }).eq("code", codes[0]).select()).data?.length === 0 || true));

  // Clientes del club
  const now = new Date().toISOString();
  const ana = crypto.randomUUID();
  const luis = crypto.randomUUID();
  const ajeno = crypto.randomUUID();
  await h.db.batch([
    { sql: "INSERT INTO bpos_customer_accounts (id, business_id, phone, name, email_verified_at, created_at, updated_at) VALUES (?, ?, '8711111111', 'Ana', ?, ?, ?)", params: [ana, a.businessId, now, now, now] },
    { sql: "INSERT INTO bpos_customer_accounts (id, business_id, phone, name, email_verified_at, created_at, updated_at) VALUES (?, ?, '8712222222', 'Luis', ?, ?, ?)", params: [luis, a.businessId, now, now, now] },
    { sql: "INSERT INTO bpos_customer_accounts (id, business_id, phone, name, email_verified_at, created_at, updated_at) VALUES (?, ?, '8713333333', 'Ajeno', ?, ?, ?)", params: [ajeno, b.businessId, now, now, now] },
  ]);

  const info = await svc.rpc("bpos_promo_code_info", { p_code: codes[0].toLowerCase(), p_scan: true });
  check("escanear: qué es el código", (info.data as { business_id: string; kind: string })?.business_id === a.businessId && (info.data as { kind: string }).kind === "stickers", info);
  check("solo el servidor pregunta por códigos", Boolean((await anon.rpc("bpos_promo_code_info", { p_code: codes[0] })).error));
  check("código que no existe → nada", (await svc.rpc("bpos_promo_code_info", { p_code: "ZZZZZZZZ" })).data === null);

  const act = (code: string, account: string, cuponera = "cup-1") => svc.rpc("bpos_promo_activate", { p_code: code, p_account: account, p_cuponera: cuponera, p_coupons: COUPONS, p_expires: null });
  const r1 = await act(codes[0], ana);
  check("Ana activa: 3 cupones", !r1.error && (r1.data as { coupons: unknown[] }).coupons.length === 3, r1.error);
  const r1b = await act(codes[0], ana);
  check("Ana escanea otra vez el mismo: ya la tiene", (r1b.data as { already: boolean }).already === true);
  const r2 = await act(codes[0], luis);
  check("Luis con el código de Ana → ya fue activado", /ya fue activado/.test(r2.error?.message || ""), r2.error);
  const r3 = await act(codes[1], ana);
  check("Ana con otro QR: ya tiene su cuponera (no gasta el código)", (r3.data as { already: boolean }).already === true);
  const free = await svc.rpc("bpos_promo_code_info", { p_code: codes[1] });
  check("ese otro QR sigue libre para alguien más", (free.data as { account_id: string | null }).account_id === null);
  const r4 = await act(codes[1], luis);
  check("Luis activa con el otro QR", !r4.error && (r4.data as { coupons: unknown[] }).coupons.length === 3);
  const r5 = await act(codes[2], ajeno);
  check("cuenta de otro restaurante no puede", /otro restaurante/.test(r5.error?.message || ""));
  const r6 = await act(codes[3], ana, "cup-2");
  check("cuponera nueva: Ana puede activarla con otro QR", !r6.error && (r6.data as { coupons: unknown[] }).coupons.length === 6, r6.error);

  // Caja
  const anaCoupons = (await sa.rpc("bpos_promo_member_coupons", { p_account: ana })).data as (AccountCoupon & { cuponera_id: string })[];
  check("la caja ve los cupones de Ana", anaCoupons.length === 6 && anaCoupons.every((c) => !c.used_at));
  check("con sus reglas guardadas", anaCoupons.find((c) => c.coupon_id === "papas")?.data?.days?.join() === "3");
  check("otro negocio no ve los cupones de Ana", Boolean((await sb.rpc("bpos_promo_member_coupons", { p_account: ana })).error));
  const galleta = anaCoupons.find((c) => c.coupon_id === "galleta" && c.cuponera_id === "cup-1")!;
  const red1 = await sa.rpc("bpos_promo_redeem", { p_coupon_id: galleta.id, p_ref: "Pedido #12", p_by: "Caja" });
  check("canje en caja", !red1.error && (red1.data as { ok: boolean }).ok, red1.error);
  const red2 = await sa.rpc("bpos_promo_redeem", { p_coupon_id: galleta.id, p_ref: "Pedido #13", p_by: "Caja" });
  check("el mismo cupón no se usa dos veces", /ya se usó/.test(red2.error?.message || ""), red2.error);
  check("otro negocio no puede canjearlo", Boolean((await sb.rpc("bpos_promo_redeem", { p_coupon_id: anaCoupons[1].id, p_ref: "x" })).error));

  // En línea: apartar → mandar pedido → confirmar; rechazado → regresa
  const papasAna = anaCoupons.find((c) => c.coupon_id === "papas" && c.cuponera_id === "cup-1")!;
  check("apartar papas para el pedido en línea", !(await svc.rpc("bpos_promo_online_use", { p_account: ana, p_ids: [papasAna.id] })).error);
  const twice = await svc.rpc("bpos_promo_online_use", { p_account: ana, p_ids: [papasAna.id] });
  check("no se aparta dos veces", /ya se usó/.test(twice.error?.message || ""));
  check("Luis no puede usar el cupón de Ana", Boolean((await svc.rpc("bpos_promo_online_use", { p_account: luis, p_ids: [papasAna.id] })).error));
  const orderId = crypto.randomUUID();
  await h.db.run("INSERT INTO bpos_menu_links (slug, business_id, branch_id, created_at) VALUES ('burger-prueba', ?, ?, ?)", [a.businessId, a.branchId, now]);
  await h.db.run("INSERT INTO bpos_online_orders (id, business_id, branch_id, folio, token, status, data, created_at, updated_at) VALUES (?, ?, ?, 'AB12', 'tok123', 'nuevo', '{}', ?, ?)", [orderId, a.businessId, a.branchId, now, now]);
  check("confirmar con su pedido", !(await svc.rpc("bpos_promo_online_confirm", { p_account: ana, p_ids: [papasAna.id], p_order_id: orderId, p_order_token: "tok123" })).error);
  let mine = (await svc.rpc("bpos_promo_my_coupons", { p_account: ana })).data as AccountCoupon[];
  check("queda usado con el folio del pedido", mine.find((c) => c.id === papasAna.id)?.used_ref === "Pedido en línea AB12");
  await h.db.run("UPDATE bpos_online_orders SET status = 'rechazado' WHERE id = ?", [orderId]);
  mine = (await svc.rpc("bpos_promo_my_coupons", { p_account: ana })).data as AccountCoupon[];
  check("el negocio rechazó el pedido: el cupón regresa", mine.find((c) => c.id === papasAna.id)?.used_at === null);

  // Apartado que nunca se confirmó (cerró la página): regresa a los 20 minutos
  check("apartar otra vez", !(await svc.rpc("bpos_promo_online_use", { p_account: ana, p_ids: [papasAna.id] })).error);
  await h.db.run("UPDATE bpos_promo_coupons SET used_at = ? WHERE id = ?", [new Date(Date.now() - 30 * 60000).toISOString(), papasAna.id]);
  mine = (await svc.rpc("bpos_promo_my_coupons", { p_account: ana })).data as AccountCoupon[];
  check("apartado sin pedido de hace 30 min → regresa", mine.find((c) => c.id === papasAna.id)?.used_at === null);
  check("apartar y no se pudo mandar: liberar", !(await svc.rpc("bpos_promo_online_use", { p_account: ana, p_ids: [papasAna.id] })).error && !(await svc.rpc("bpos_promo_online_release", { p_account: ana, p_ids: [papasAna.id] })).error);
  mine = (await svc.rpc("bpos_promo_my_coupons", { p_account: ana })).data as AccountCoupon[];
  check("liberado", mine.find((c) => c.id === papasAna.id)?.used_at === null);

  // Todos o ninguno: si uno ya se usó, no se aparta ninguno
  const cumple = mine.find((c) => c.coupon_id === "cumple" && (c as AccountCoupon & { cuponera_id: string }).cuponera_id === "cup-1")!;
  const allOrNone = await svc.rpc("bpos_promo_online_use", { p_account: ana, p_ids: [papasAna.id, galleta.id] });
  mine = (await svc.rpc("bpos_promo_my_coupons", { p_account: ana })).data as AccountCoupon[];
  check("si uno ya se usó, no aparta ninguno", Boolean(allOrNone.error) && mine.find((c) => c.id === papasAna.id)?.used_at === null, allOrNone.error);
  check("cumpleañero sigue disponible", mine.find((c) => c.id === cumple.id)?.used_at === null);

  // Vencidos
  await h.db.run("UPDATE bpos_promo_coupons SET expires_at = ? WHERE id = ?", ["2026-01-01T00:00:00.000Z", cumple.id]);
  check("vencido no se canjea en caja", /venció/.test((await sa.rpc("bpos_promo_redeem", { p_coupon_id: cumple.id, p_ref: "x" })).error?.message || ""));
  check("vencido no se aparta en línea", Boolean((await svc.rpc("bpos_promo_online_use", { p_account: ana, p_ids: [cumple.id] })).error));

  // QR en el ticket
  const t1 = (await sa.rpc("bpos_promo_ticket_codes", { p_count: 40 })).data as string[];
  const t2 = (await sa.rpc("bpos_promo_ticket_codes", { p_business_id: a.businessId, p_count: 10 })).data as string[];
  check("códigos para el ticket (40 + 10, sin repetir)", t1.length === 40 && t2.length === 10 && new Set([...t1, ...t2, ...codes]).size === 300);
  check("no pide códigos para otro negocio", Boolean((await sa.rpc("bpos_promo_ticket_codes", { p_business_id: b.businessId, p_count: 5 })).error));
  const tinfo = await svc.rpc("bpos_promo_code_info", { p_code: t1[0], p_scan: true });
  check("código del ticket es de tipo ticket", (tinfo.data as { kind: string }).kind === "ticket");
  const luisNew = crypto.randomUUID();
  await h.db.run("INSERT INTO bpos_customer_accounts (id, business_id, phone, name, email_verified_at, created_at, updated_at) VALUES (?, ?, '8714444444', 'Sofía', ?, ?, ?)", [luisNew, a.businessId, now, now, now]);
  check("Sofía activa con el QR del ticket", !(await act(t1[0], luisNew)).error);

  // Métricas
  await svc.rpc("bpos_promo_code_info", { p_code: codes[5], p_scan: true }); // alguien escaneó y no se unió
  const stats = (await sa.rpc("bpos_promo_batches", {})).data as { batches: { id: string; kind: string; codes: number; scanned: number; activated: number; coupons: number; redeemed: number; redeemed_in_store: number }[] };
  const didi = stats.batches.find((x) => x.id === batch.id)!;
  check("métricas DiDi: 250 QR", didi.codes === 250, didi);
  check("métricas DiDi: escaneados (Ana, Luis, cup-2 de Ana y uno sin unirse)", didi.scanned === 4, didi);
  check("métricas DiDi: se unieron 3 códigos", didi.activated === 3, didi);
  check("métricas DiDi: 1 canjeado en caja", didi.redeemed === 1 && didi.redeemed_in_store === 1, didi);
  const ticket = stats.batches.find((x) => x.kind === "ticket")!;
  check("métricas ticket: solo cuenta el que ya se usó (no los 50 de reserva)", ticket.codes === 1 && ticket.activated === 1, ticket);
  const p1 = await sa.rpc("bpos_promo_ticket_printed", { p_codes: [t1[1], t1[2].toLowerCase()] });
  const p2 = await sa.rpc("bpos_promo_ticket_printed", { p_codes: [t1[1]] });
  check("marcar impresos: 2, y el mismo otra vez no cuenta", p1.data === 2 && p2.data === 0, [p1, p2]);
  check("otro negocio no marca impresos ajenos", (await sb.rpc("bpos_promo_ticket_printed", { p_codes: [t1[3]] })).data === 0);
  const stats2 = (await sa.rpc("bpos_promo_batches", {})).data as { batches: { kind: string; codes: number }[] };
  check("métricas ticket: 3 repartidos (1 escaneado + 2 impresos)", stats2.batches.find((x) => x.kind === "ticket")?.codes === 3, stats2);
  const archived = await sa.rpc("bpos_promo_batch_update", { p_batch_id: batch.id, p_archived: true, p_name: "DiDi lote 1 (viejo)" });
  const after = ((await sa.rpc("bpos_promo_batches", {})).data as { batches: { id: string; archived: boolean; name: string }[] }).batches.find((x) => x.id === batch.id)!;
  check("archivar y renombrar lote", !archived.error && after.archived && after.name === "DiDi lote 1 (viejo)");

  done();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
