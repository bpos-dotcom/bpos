import { NextResponse, type NextRequest } from "next/server";
import { clubName, howItWorks, welcomeLabel } from "@/lib/loyalty";
import { Friendly, admin, restaurant, sessionAccount } from "@/lib/customer-accounts/server";
import { ensureClubMember, loyaltyConfig, memberOf, promosConfig } from "@/lib/customer-accounts/club-join";
import { checkPromoCoupon, couponRules, couponSnapshot, daysLabel, promosActive, requirementLabel, rewardLabel, type AccountCoupon, type ClubPromos, type CouponCartLine } from "@/lib/club-promos";

/**
 * Cuponera del club, lado del cliente (bpos.com.mx/cupon/<código> y el menú en línea):
 *   POST /api/cupon/codigo      { code }  (Bearer opcional)        → qué es el código, el restaurante, la página y si ya es suyo
 *   POST /api/cupon/activar     { code }  (Bearer)                 → lo une al club y deja la cuponera en su cuenta
 *   POST /api/cupon/mis-cupones { slug }  (Bearer opcional)        → ¿hay cuponera? y sus cupones
 *   POST /api/cupon/usar        { slug, ids, lines } (Bearer)      → aparta los cupones antes de mandar el pedido en línea
 *   POST /api/cupon/confirmar   { slug, ids, orderId, orderToken } (Bearer)
 *   POST /api/cupon/liberar     { slug, ids } (Bearer)             → no se pudo mandar el pedido: se regresan
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Body = Record<string, unknown>;
const str = (v: unknown, max = 200) => String(v ?? "").trim().slice(0, max);
const ids = (v: unknown) => (Array.isArray(v) ? v.map((x) => str(x, 40)).filter(Boolean).slice(0, 10) : []);

/** Lo que el cliente ve de cada cupón */
function publicCoupons(c: ClubPromos) {
  return c.coupons.map((x) => ({ id: x.id, emoji: x.emoji, name: x.name, description: x.description, days: daysLabel(x.days), reward: rewardLabel(x.reward), requirement: requirementLabel(x), note: x.note, online: x.online }));
}

/** Cupón de la cuenta con sus reglas, para el menú en línea */
function accountCouponView(row: AccountCoupon, config: ClubPromos) {
  const rules = couponRules(row, config);
  return {
    id: row.id,
    name: rules.name || row.name,
    emoji: rules.emoji,
    description: rules.description,
    days: rules.days,
    daysLabel: daysLabel(rules.days),
    reward: rules.reward,
    requirement: rules.requirement,
    requirementLabel: requirementLabel(rules),
    note: rules.note,
    online: rules.online,
    expires_at: row.expires_at,
    used_at: row.used_at,
    used_ref: row.used_ref,
  };
}

async function slugOf(db: ReturnType<typeof admin>, businessId: string) {
  const { data } = await db.from("bpos_menu_links").select("slug").eq("business_id", businessId).order("created_at").limit(1);
  return (data?.[0]?.slug as string) || "";
}

export async function POST(request: NextRequest, ctx: { params: Promise<{ accion: string }> }) {
  const { accion } = await ctx.params;
  let body: Body = {};
  try {
    body = (await request.json()) as Body;
  } catch {
    return NextResponse.json({ error: "Petición inválida." }, { status: 400 });
  }
  const auth = request.headers.get("authorization");
  try {
    const db = admin();
    const rpc = async <T,>(fn: string, args: Body) => {
      const { data, error } = await db.rpc(fn, args);
      if (error) throw new Friendly(error.message, 409);
      return data as T;
    };

    switch (accion) {
      case "codigo":
      case "activar": {
        const code = str(body.code, 20).toUpperCase().replace(/[^A-Z0-9]/g, "");
        const info = await rpc<{ code: string; business_id: string; batch_id: string; kind: "stickers" | "ticket"; account_id: string | null } | null>("bpos_promo_code_info", { p_code: code, p_scan: accion === "codigo" && body.scan !== false });
        if (!info) throw new Friendly("Este código no existe. Revisa que hayas escaneado bien el QR.", 404);
        const slug = await slugOf(db, info.business_id);
        if (!slug) throw new Friendly("Este restaurante todavía no tiene su página.", 404);
        const shop = await restaurant(db, slug);
        const [config, club] = await Promise.all([promosConfig(db, info.business_id), loyaltyConfig(db, info.business_id)]);
        const session = auth ? await sessionAccount(db, auth, info.business_id).catch(() => null) : null;

        if (accion === "activar") {
          if (!session) throw new Friendly("Entra a tu cuenta para activar tus cupones.", 401);
          if (!config.cuponeraId || !config.coupons.length) throw new Friendly("Este restaurante todavía no tiene cuponera.");
          if (info.account_id && info.account_id !== session.account.id) throw new Friendly("Este código ya fue activado por otra persona.", 409);
          await ensureClubMember(db, info.business_id, session.account.id, club);
          const expires = config.validDays ? new Date(Date.now() + config.validDays * 86400000).toISOString() : null;
          const r = await rpc<{ already: boolean; mine?: boolean; coupons: AccountCoupon[] }>("bpos_promo_activate", {
            p_code: code,
            p_account: session.account.id,
            p_cuponera: config.cuponeraId,
            p_coupons: config.coupons.map((c) => ({ id: c.id, name: c.name, data: couponSnapshot(c) })),
            p_expires: expires,
          });
          return NextResponse.json({ already: r.already, coupons: (r.coupons || []).map((c) => accountCouponView(c, config)) });
        }

        // Si ya entró y es suyo (o ya tiene la cuponera), se le enseñan sus cupones
        let mine: ReturnType<typeof accountCouponView>[] = [];
        let member = false;
        if (session) {
          const rows = await rpc<AccountCoupon[]>("bpos_promo_my_coupons", { p_account: session.account.id });
          mine = rows.filter((r) => (r as AccountCoupon & { cuponera_id?: string }).cuponera_id === config.cuponeraId).map((r) => accountCouponView(r, config));
          member = Boolean((await memberOf(db, session.account.id)).data);
        }
        const state = info.account_id ? (session && info.account_id === session.account.id ? "tuyo" : "usado") : mine.length ? "ya-tienes" : "libre";
        const links = Object.fromEntries(Object.entries(club.links).filter(([, l]) => l.on && l.url).map(([k, l]) => [k, l.url]));
        return NextResponse.json({
          code,
          slug,
          kind: info.kind,
          unified: info.kind === "ticket" && config.ticket.mode === "unify",
          business: { name: shop.name, color: shop.color, logo: shop.logo, slug },
          page: config.page,
          unifiedPage: config.unified,
          coupons: publicCoupons(config),
          active: Boolean(config.cuponeraId && config.coupons.length),
          club: { enabled: club.enabled, name: clubName(club, shop.name), how: howItWorks(club), welcome: welcomeLabel(club) },
          links,
          state,
          member,
          mine,
        });
      }

      case "mis-cupones": {
        const shop = await restaurant(db, str(body.slug, 60));
        const config = await promosConfig(db, shop.businessId);
        const active = promosActive(config);
        // Sin cuponera nunca configurada no hay nada que buscar (el menú lo pregunta en cada visita)
        if (!auth || !config.cuponeraId) return NextResponse.json({ active, coupons: [] });
        const session = await sessionAccount(db, auth, shop.businessId).catch(() => null);
        if (!session) return NextResponse.json({ active, coupons: [] });
        const rows = await rpc<AccountCoupon[]>("bpos_promo_my_coupons", { p_account: session.account.id });
        return NextResponse.json({ active, coupons: rows.map((r) => accountCouponView(r, config)) });
      }

      case "usar": {
        const shop = await restaurant(db, str(body.slug, 60));
        const { account } = await sessionAccount(db, auth, shop.businessId);
        const list = ids(body.ids);
        const config = await promosConfig(db, shop.businessId);
        const rows = await rpc<AccountCoupon[]>("bpos_promo_my_coupons", { p_account: account.id });
        const lines = (Array.isArray(body.lines) ? body.lines : []).slice(0, 80).map((l) => ({
          category: str((l as Body)?.category, 60),
          quantity: Math.max(0, Number((l as Body)?.quantity) || 0),
          coupon: Boolean((l as Body)?.coupon),
        })) as CouponCartLine[];
        for (const id of list) {
          const row = rows.find((r) => r.id === id);
          if (!row) throw new Friendly("Ese cupón no es tuyo.", 404);
          const check = checkPromoCoupon(couponRules(row, config), { channel: "en línea", lines, expiresAt: row.expires_at, usedAt: row.used_at });
          if (!check.ok) throw new Friendly(`${row.name}: ${check.reason}`, 409);
        }
        await rpc("bpos_promo_online_use", { p_account: account.id, p_ids: list });
        return NextResponse.json({ ok: true });
      }

      case "confirmar":
      case "liberar": {
        const shop = await restaurant(db, str(body.slug, 60));
        const { account } = await sessionAccount(db, auth, shop.businessId);
        if (accion === "confirmar") await rpc("bpos_promo_online_confirm", { p_account: account.id, p_ids: ids(body.ids), p_order_id: str(body.orderId, 40), p_order_token: str(body.orderToken, 40) });
        else await rpc("bpos_promo_online_release", { p_account: account.id, p_ids: ids(body.ids) });
        return NextResponse.json({ ok: true });
      }

      default:
        return NextResponse.json({ error: "No existe." }, { status: 404 });
    }
  } catch (e) {
    if (e instanceof Friendly) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error("[B-POS] cuponera:", e);
    return NextResponse.json({ error: "Algo falló. Intenta otra vez." }, { status: 500 });
  }
}
