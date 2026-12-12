"use client";
import { ask } from "@/components/layout/Dialogs";
/**
 * POS · Club de clientes: el cajero busca al socio por teléfono o escanea
 * el QR de su tarjeta (el lector escribe el código). Con el socio elegido
 * la venta le suma al cobrar; aquí mismo canjea premios o sellos, y el
 * saldo de cashback se usa al cobrar.
 */
import { useEffect, useState } from "react";
import { getCurrentUser } from "@/lib/auth";
import { LOYALTY_EVENT, balanceLabel, clubName, getLoyalty, type LoyaltyConfig } from "@/lib/loyalty";
import { findMembers, redeemLoyalty, welcomeGiftClaimed, type ClubMember } from "@/lib/loyalty-pos";
import { CameraScanButton } from "@/components/retail/CameraScanner";
import { getBusinessSettings } from "@/lib/business-settings";
import { getAdminProducts } from "@/lib/admin";
import { CLUB_PROMOS_EVENT, checkPromoCoupon, couponRules, getClubPromos, memberPromoCoupons, rewardLabel, type AccountCoupon, type ClubPromos, type CouponCartLine, type PromoCoupon } from "@/lib/club-promos";

/**
 * welcomeInCart: el regalo de bienvenida ya está en el pedido; onWelcomeGift lo agrega a $0
 * (se registra como recibido al cobrar). Cupones de la cuponera: onUseCoupon agrega el producto a $0
 * (se canjea al cobrar); couponsInCart son los que ya están en el pedido.
 */
export function ClubPanel({
  member,
  onChange,
  welcomeInCart = false,
  onWelcomeGift,
  cartLines = [],
  couponsInCart = [],
  onUseCoupon,
}: {
  member: ClubMember | null;
  onChange: (m: ClubMember | null) => void;
  welcomeInCart?: boolean;
  onWelcomeGift?: (productId: number) => void;
  cartLines?: CouponCartLine[];
  couponsInCart?: string[];
  onUseCoupon?: (coupon: { id: string; name: string }, productId: number) => void;
}) {
  const [promos, setPromos] = useState<ClubPromos | null>(null);
  /** Cupones de la cuponera del socio elegido (null = consultando) */
  const [coupons, setCoupons] = useState<{ id: string; list: AccountCoupon[] | null; error?: string } | null>(null);
  /** Cupón de "1 de la categoría": la cajera elige cuál */
  const [picking, setPicking] = useState<{ coupon: AccountCoupon; rules: PromoCoupon } | null>(null);
  const [config, setConfig] = useState<LoyaltyConfig | null>(null);
  /** ¿Ya recibió su regalo de bienvenida? (null = consultando) */
  const [claimed, setClaimed] = useState<{ id: string; value: boolean | null } | null>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ClubMember[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    const load = () => setConfig(getLoyalty());
    load();
    window.addEventListener(LOYALTY_EVENT, load);
    return () => window.removeEventListener(LOYALTY_EVENT, load);
  }, []);

  useEffect(() => {
    const load = () => setPromos(getClubPromos());
    load();
    window.addEventListener(CLUB_PROMOS_EVENT, load);
    return () => window.removeEventListener(CLUB_PROMOS_EVENT, load);
  }, []);

  const giftId = config?.welcomeProductId || 0;
  const accountId = member?.member ? member.account_id : "";
  useEffect(() => {
    if (!accountId || !giftId) return;
    let alive = true;
    welcomeGiftClaimed(accountId)
      .then((v) => alive && setClaimed({ id: accountId, value: v }))
      .catch(() => alive && setClaimed({ id: accountId, value: null }));
    return () => {
      alive = false;
    };
  }, [accountId, giftId]);
  const giftClaimed = claimed?.id === accountId ? claimed.value : null;

  // Cupones del socio (los tiene si activó un QR de la cuponera)
  const couponAccount = member?.account_id || "";
  // Solo si el negocio ya tuvo cuponera (si nunca la configuró, no se pregunta a la nube)
  const withCoupons = Boolean(onUseCoupon) && Boolean(promos?.cuponeraId);
  useEffect(() => {
    if (!couponAccount || !withCoupons) return;
    let alive = true;
    memberPromoCoupons(couponAccount)
      .then((list) => alive && setCoupons({ id: couponAccount, list }))
      .catch((e) => alive && setCoupons({ id: couponAccount, list: [], error: e instanceof Error ? e.message : "Sin internet" }));
    return () => {
      alive = false;
    };
  }, [couponAccount, withCoupons]);
  const myCoupons = coupons?.id === couponAccount ? coupons : null;

  async function applyCoupon(row: AccountCoupon) {
    if (!onUseCoupon || !promos) return;
    const rules = couponRules(row, promos);
    const check = checkPromoCoupon(rules, { channel: "caja", lines: cartLines, expiresAt: row.expires_at, usedAt: row.used_at });
    if (!check.ok) {
      if (!check.canOverride) return setMessage(`${rules.name}: ${check.reason}`);
      if (!(await ask(`${rules.name}: ${check.reason} ¿Usarlo de todos modos?`, { ok: "Usarlo" }))) return;
    }
    if (rules.note && !(await ask(`${rules.name}: ${rules.note}. ¿Se cumple?`, { ok: "Sí, usarlo" }))) return;
    if (rules.reward.kind === "category") return setPicking({ coupon: row, rules });
    if (!rules.reward.productId) return setMessage(`El cupón ${rules.name} no tiene producto: revisa Club → Promocionales.`);
    onUseCoupon({ id: row.id, name: rules.name }, rules.reward.productId);
    setMessage(`🎟️ ${rules.name} en el pedido a $0. Se canjea al cobrar.`);
  }

  if (!config?.enabled) return null;
  const name = clubName(config, getBusinessSettings().businessName || "");

  async function search(q = query) {
    setBusy(true);
    setMessage("");
    try {
      const found = await findMembers(q);
      setResults(found);
      if (found.length === 1) pick(found[0]);
      if (!found.length) setMessage("No hay un cliente con ese teléfono o código.");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "No se pudo buscar.");
    } finally {
      setBusy(false);
    }
  }

  function pick(m: ClubMember) {
    onChange(m);
    setResults(null);
    setQuery("");
    setMessage(m.member ? "" : `${m.name} tiene cuenta pero no se ha unido al club: que entre a su tarjeta para unirse.`);
  }

  async function redeem(use: { points?: number; stamps?: number }, note: string) {
    if (!member || !(await ask(`¿Canjear "${note}" para ${member.name}?`, { ok: "Canjear" }))) return;
    setBusy(true);
    try {
      const b = await redeemLoyalty(member.account_id, use, note, `pos:${Date.now()}`, getCurrentUser()?.name || "");
      onChange({ ...member, points: Number(b.points), stamps: Number(b.stamps), cashback: Number(b.cashback) });
      setMessage(`✅ Canjeado: ${note}. Entrégalo al cliente.`);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "No se pudo canjear.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-3xl border border-zinc-800 bg-zinc-950 p-4">
      <p className="text-sm font-black text-orange-400">⭐ {name}</p>
      {member ? (
        <div className="mt-2">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="font-black">{member.name}</p>
              <p className="text-xs text-zinc-500">
                {member.phone}
                {member.code ? ` · ${member.code}` : ""}
              </p>
            </div>
            <button onClick={() => onChange(null)} className="text-xs font-black text-zinc-400 underline">
              Quitar
            </button>
          </div>
          {member.member && <p className="mt-2 text-lg font-black text-orange-300">{balanceLabel(config, member)}</p>}
          {member.member && <p className="text-xs text-zinc-500">Al cobrar se le suma esta venta.</p>}
          {member.member && giftId > 0 && onWelcomeGift && (
            welcomeInCart ? (
              <p className="mt-2 rounded-xl bg-emerald-500/15 px-3 py-2 text-xs font-black text-emerald-300">🎁 Regalo de bienvenida en el pedido ({config.welcomeProductName}, $0). Se registra al cobrar.</p>
            ) : giftClaimed === false ? (
              <button onClick={() => onWelcomeGift(giftId)} className="mt-2 w-full rounded-xl bg-emerald-500 py-2 text-sm font-black text-black">
                🎁 Cobrar regalo de bienvenida: {config.welcomeProductName}
              </button>
            ) : giftClaimed === true ? (
              <p className="mt-2 text-xs text-zinc-500">Ya recibió su regalo de bienvenida.</p>
            ) : null
          )}
          {onUseCoupon && myCoupons && (myCoupons.list === null || myCoupons.list.length > 0 || myCoupons.error) && (
            <div className="mt-3 rounded-2xl border border-orange-500/40 bg-orange-500/5 p-3">
              <p className="text-xs font-black text-orange-300">🎟️ Cuponera</p>
              {myCoupons.error && <p className="mt-1 text-xs text-yellow-200">No se pudieron ver sus cupones: {myCoupons.error}</p>}
              <div className="mt-2 space-y-1.5">
                {(myCoupons.list || []).map((row) => {
                  const rules = couponRules(row, promos || undefined);
                  const inCart = couponsInCart.includes(row.id);
                  const check = checkPromoCoupon(rules, { channel: "caja", lines: cartLines, expiresAt: row.expires_at, usedAt: row.used_at });
                  const blocked = !check.ok && !check.canOverride;
                  return (
                    <div key={row.id} className={`flex items-center gap-2 rounded-xl bg-black px-3 py-2 ${row.used_at ? "opacity-50" : ""}`}>
                      <span className="text-lg">{rules.emoji}</span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-black">{rules.name}</p>
                        <p className="truncate text-[11px] text-zinc-500">
                          {row.used_at ? `Usado · ${row.used_ref || ""}` : !check.ok ? check.reason : rewardLabel(rules.reward)}
                        </p>
                      </div>
                      {!row.used_at &&
                        (inCart ? (
                          <span className="text-[11px] font-black text-emerald-300">En el pedido</span>
                        ) : (
                          <button disabled={blocked} onClick={() => void applyCoupon(row)} className="rounded-lg bg-orange-500 px-3 py-1.5 text-xs font-black text-black disabled:opacity-30">
                            Usar
                          </button>
                        ))}
                    </div>
                  );
                })}
                {myCoupons.list === null && <p className="text-xs text-zinc-500">Buscando cupones...</p>}
              </div>
              {picking && (
                <div className="mt-2 rounded-xl bg-black p-2">
                  <p className="text-xs font-black">¿Cuál de {picking.rules.reward.kind === "category" ? picking.rules.reward.category : ""} se lleva?</p>
                  <div className="mt-1 flex max-h-40 flex-wrap gap-1 overflow-y-auto">
                    {getAdminProducts()
                      .filter((p) => picking.rules.reward.kind === "category" && (p.category || "").toLocaleLowerCase("es") === picking.rules.reward.category.toLocaleLowerCase("es"))
                      .map((p) => (
                        <button
                          key={p.id}
                          onClick={() => {
                            onUseCoupon({ id: picking.coupon.id, name: picking.rules.name }, Number(p.id));
                            setMessage(`🎟️ ${picking.rules.name}: ${p.name} a $0. Se canjea al cobrar.`);
                            setPicking(null);
                          }}
                          className="rounded-lg border border-zinc-700 px-2 py-1 text-xs font-bold hover:border-orange-500"
                        >
                          {p.name}
                        </button>
                      ))}
                  </div>
                  <button onClick={() => setPicking(null)} className="mt-1 text-[11px] text-zinc-500 underline">Cancelar</button>
                </div>
              )}
            </div>
          )}
          {member.member && config.kind === "puntos" && config.rewards.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-2">
              {config.rewards.map((r) => (
                <button
                  key={r.id}
                  disabled={busy || member.points < r.points}
                  onClick={() => void redeem({ points: r.points }, r.name)}
                  className="rounded-xl border border-orange-500/60 px-3 py-1.5 text-xs font-black text-orange-300 disabled:opacity-30"
                >
                  🎁 {r.name} · {r.points} pts
                </button>
              ))}
            </div>
          )}
          {member.member && config.kind === "sellos" && member.stamps >= config.stampsGoal && (
            <button
              disabled={busy}
              onClick={() => void redeem({ stamps: config.stampsGoal }, config.stampReward || "Premio de sellos")}
              className="mt-2 w-full rounded-xl bg-emerald-500 py-2 text-sm font-black text-black"
            >
              🎉 Canjear premio: {config.stampReward || "premio"}
            </button>
          )}
          {member.member && config.kind === "cashback" && member.cashback > 0 && <p className="mt-1 text-xs text-emerald-400">Puede usar su saldo al cobrar.</p>}
        </div>
      ) : (
        <>
          <div className="mt-2 flex gap-2">
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value.toUpperCase())}
              onKeyDown={(e) => e.key === "Enter" && void search()}
              placeholder="Teléfono o código de tarjeta"
              className="min-w-0 flex-1 rounded-2xl border border-zinc-800 bg-black px-3 py-2.5 text-sm text-white"
            />
            {/* Sin lector: el QR de la tarjeta del socio con la cámara del equipo */}
            <CameraScanButton
              title="Escanear la tarjeta del club con la cámara"
              prompt="📷 Apunta al QR de la tarjeta del club"
              checkDigit={false}
              className="shrink-0 rounded-2xl border border-zinc-700 px-3 text-sm font-black text-zinc-200 hover:border-orange-500"
              onCode={(code) => {
                const q = code.toUpperCase();
                setQuery(q);
                void search(q);
              }}
            />
            <button disabled={busy || !query.trim()} onClick={() => void search()} className="rounded-2xl border border-orange-500 px-3 text-sm font-black text-orange-300 disabled:opacity-40">
              {busy ? "..." : "Buscar"}
            </button>
          </div>
          {results && results.length > 1 && (
            <div className="mt-2 space-y-1">
              {results.map((r) => (
                <button key={r.account_id} onClick={() => pick(r)} className="block w-full rounded-xl bg-black px-3 py-2 text-left text-sm">
                  {r.name} · {r.phone}
                </button>
              ))}
            </div>
          )}
        </>
      )}
      {message && <p className="mt-2 text-xs font-bold text-yellow-200">{message}</p>}
    </section>
  );
}
