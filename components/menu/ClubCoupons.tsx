"use client";
/**
 * Cuponera del club en el menú en línea:
 *  - Sin sesión: banner arriba ("inicia sesión, te puedes estar perdiendo cupones").
 *  - Con sesión y cupones: aviso al entrar, regalito parpadeando junto al carrito
 *    y "Tus cupones" al pagar, con botón Usar (el producto entra a $0).
 *  - Al mandar el pedido los cupones se apartan; si no se pudo mandar, regresan;
 *    si el negocio rechaza el pedido, también regresan (nube/rpc/promo.ts).
 */
import { useCallback, useEffect, useState } from "react";
import type { Product } from "@/data/products";
import type { OnlineOrderLine } from "@/lib/digital-menu";
import { checkPromoCoupon, type CouponCartLine, type PromoReward } from "@/lib/club-promos";

export type ClubCouponView = {
  id: string;
  name: string;
  emoji: string;
  description: string;
  days: number[];
  daysLabel: string;
  reward: PromoReward;
  requirement: { category: string; qty: number } | null;
  requirementLabel: string;
  note: string;
  online: boolean;
  expires_at: string | null;
  used_at: string | null;
  used_ref: string;
};

type Line = OnlineOrderLine & { key: string };

async function post<T>(action: string, body: Record<string, unknown>, token: string): Promise<T> {
  const res = await fetch(`/api/cupon/${action}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error || "No se pudo revisar tus cupones.");
  return data;
}

/** ¿Hay cuponera en este restaurante? y los cupones del cliente (si entró) */
export function useClubCoupons(slug: string, token: string, enabled: boolean) {
  const [state, setState] = useState<{ active: boolean; coupons: ClubCouponView[]; at: number }>({ active: false, coupons: [], at: 0 });
  const refresh = useCallback(async () => {
    if (!enabled) return;
    try {
      const r = await post<{ active: boolean; coupons: ClubCouponView[] }>("mis-cupones", { slug }, token);
      setState({ active: Boolean(r.active), coupons: r.coupons || [], at: Date.now() });
    } catch {}
  }, [slug, token, enabled]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- se consulta al servidor al abrir y al entrar a su cuenta
    void refresh();
  }, [refresh]);
  const available = state.coupons.filter((c) => !c.used_at && (!c.expires_at || Date.parse(c.expires_at) > state.at));
  return { ...state, available, refresh };
}
export type ClubCoupons = ReturnType<typeof useClubCoupons>;

export const COUPON_KEY = "cupon:";
export const isCouponLine = (l: { key: string }) => l.key.startsWith(COUPON_KEY);

/** Renglones para revisar requisitos */
export const couponCartLines = (cart: Line[], products: Product[]): CouponCartLine[] =>
  cart.map((l) => ({ category: products.find((p) => Number(p.id) === Number(l.productId))?.category || "", quantity: l.quantity, coupon: isCouponLine(l) }));

export function couponCheck(c: ClubCouponView, cart: Line[], products: Product[]) {
  return checkPromoCoupon({ name: c.name, days: c.days, requirement: c.requirement, online: c.online }, { channel: "en línea", lines: couponCartLines(cart, products), expiresAt: c.expires_at, usedAt: c.used_at });
}

/** Aparta / confirma / regresa los cupones del pedido */
export const reserveCoupons = (slug: string, token: string, ids: string[], cart: Line[], products: Product[]) =>
  post("usar", { slug, ids, lines: couponCartLines(cart, products) }, token);
export const confirmCoupons = (slug: string, token: string, ids: string[], orderId: string, orderToken: string) => post("confirmar", { slug, ids, orderId, orderToken }, token);
export const releaseCoupons = (slug: string, token: string, ids: string[]) => post("liberar", { slug, ids }, token);

/** Banner de arriba para quien no ha entrado a su cuenta */
export function LoginCouponsBanner({ color, onLogin }: { color: string; onLogin: () => void }) {
  return (
    <button onClick={onLogin} className="mt-4 flex w-full items-center gap-3 rounded-2xl px-4 py-3 text-left font-bold text-white shadow-sm" style={{ background: color }} data-cupones-banner>
      <span className="text-2xl">🎁</span>
      <span className="min-w-0 flex-1 text-sm leading-tight">
        <b className="block text-base">¿Ya eres del club?</b>
        Inicia sesión: te puedes estar perdiendo cupones especiales para ti.
      </span>
      <span className="shrink-0 rounded-full bg-white px-3 py-1.5 text-sm font-black" style={{ color }}>
        Entrar
      </span>
    </button>
  );
}

/** Regalito que parpadea junto al carrito */
export function CouponBadge({ count }: { count: number }) {
  if (!count) return null;
  return (
    <span className="relative ml-1 inline-flex" aria-label={`Tienes ${count} cupones`}>
      <span className="absolute inset-0 animate-ping rounded-full bg-yellow-300 opacity-70" />
      <span className="relative rounded-full bg-yellow-300 px-1.5 text-xs font-black text-black">🎁 {count}</span>
    </span>
  );
}

/** Aviso al entrar (una vez por visita): los cupones que tiene */
export function CouponsPopup({ coupons, color, onClose, onOrder }: { coupons: ClubCouponView[]; color: string; onClose: () => void; onOrder?: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4" onClick={onClose}>
      <div className="w-full max-w-md rounded-t-3xl bg-white p-6 text-zinc-900 sm:rounded-3xl" onClick={(e) => e.stopPropagation()} data-cupones-aviso>
        <p className="text-center text-4xl">🎁</p>
        <h3 className="mt-1 text-center text-2xl font-black">¡Tienes {coupons.length === 1 ? "un cupón" : `${coupons.length} cupones`}!</h3>
        <p className="mt-1 text-center text-sm text-zinc-500">Agrégalo al pagar, en “Tus cupones”.</p>
        <div className="mt-4 space-y-2">
          {coupons.map((c) => (
            <div key={c.id} className="flex items-center gap-3 rounded-2xl bg-zinc-50 px-3 py-2">
              <span className="text-2xl">{c.emoji}</span>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-black uppercase" style={{ color }}>
                  {c.daysLabel}
                </p>
                <p className="font-black leading-tight">{c.name}</p>
                {(c.requirementLabel || !c.online) && <p className="text-xs text-zinc-500">{!c.online ? "Solo en el local, con tu número del club" : c.requirementLabel}</p>}
              </div>
            </div>
          ))}
        </div>
        <button onClick={onOrder || onClose} className="mt-5 w-full rounded-2xl py-3 text-lg font-black text-white" style={{ background: color }}>
          ¡Va! Ver el menú
        </button>
      </div>
    </div>
  );
}

/** "Tus cupones" en el pedido */
export function CheckoutCoupons({
  coupons,
  cart,
  setCart,
  products,
  color,
}: {
  coupons: ClubCouponView[];
  cart: Line[];
  setCart: React.Dispatch<React.SetStateAction<Line[]>>;
  products: Product[];
  color: string;
}) {
  const [picking, setPicking] = useState<ClubCouponView | null>(null);
  const [message, setMessage] = useState("");
  if (!coupons.length) return null;
  const inCart = new Set(cart.filter(isCouponLine).map((l) => l.key.slice(COUPON_KEY.length)));

  function addLine(c: ClubCouponView, product: Product) {
    setCart((current) =>
      current.some((l) => l.key === `${COUPON_KEY}${c.id}`)
        ? current
        : [
            ...current,
            {
              key: `${COUPON_KEY}${c.id}`,
              productId: Number(product.id),
              name: product.name,
              quantity: 1,
              unitPrice: 0,
              picks: {},
              summary: "",
              comment: `🎁 Cupón del club: ${c.name}`,
              clubCoupon: { id: c.id, name: c.name },
            },
          ]
    );
    setPicking(null);
    setMessage(`🎁 ${c.name} agregado a tu pedido.`);
  }

  function use(c: ClubCouponView) {
    setMessage("");
    const check = couponCheck(c, cart, products);
    if (!check.ok) return setMessage(check.reason);
    if (c.reward.kind === "category") return setPicking(c);
    const product = products.find((p) => Number(p.id) === Number(c.reward.kind === "product" ? c.reward.productId : 0));
    if (!product) return setMessage("Este cupón no está disponible en línea por ahora: úsalo en el local.");
    addLine(c, product);
  }

  return (
    <div className="mt-4 rounded-2xl border-2 p-3" style={{ borderColor: color }} data-tus-cupones>
      <p className="text-sm font-black">🎁 Tus cupones del club</p>
      <div className="mt-2 space-y-2">
        {coupons.map((c) => {
          const added = inCart.has(c.id);
          const check = couponCheck(c, cart, products);
          return (
            <div key={c.id} className="flex items-center gap-3 rounded-xl bg-zinc-50 px-3 py-2">
              <span className="text-2xl">{c.emoji}</span>
              <div className="min-w-0 flex-1">
                <p className="font-black leading-tight">{c.name}</p>
                <p className="text-xs text-zinc-500">{added ? "En tu pedido · $0" : check.ok ? [c.daysLabel, c.requirementLabel].filter(Boolean).join(" · ") : check.reason}</p>
              </div>
              {added ? (
                <button onClick={() => setCart((cur) => cur.filter((l) => l.key !== `${COUPON_KEY}${c.id}`))} className="text-xs font-bold text-zinc-500 underline">
                  Quitar
                </button>
              ) : (
                <button onClick={() => use(c)} disabled={!check.ok} className={`rounded-xl px-4 py-2 text-sm font-black text-white ${check.ok ? "animate-pulse" : "opacity-40"}`} style={{ background: color }}>
                  Usar
                </button>
              )}
            </div>
          );
        })}
      </div>
      {picking && picking.reward.kind === "category" && (
        <div className="mt-2 rounded-xl bg-zinc-50 p-3">
          <p className="text-sm font-black">Elige tu {picking.reward.category.toLocaleLowerCase("es")}:</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {products
              .filter((p) => picking.reward.kind === "category" && (p.category || "").toLocaleLowerCase("es") === picking.reward.category.toLocaleLowerCase("es") && !(p as { soldOut?: boolean }).soldOut)
              .map((p) => (
                <button key={p.id} onClick={() => addLine(picking, p)} className="rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm font-bold">
                  {p.name}
                </button>
              ))}
          </div>
          <button onClick={() => setPicking(null)} className="mt-2 text-xs font-bold text-zinc-500 underline">
            Cancelar
          </button>
        </div>
      )}
      {message && <p className="mt-2 text-xs font-bold text-zinc-700">{message}</p>}
    </div>
  );
}
