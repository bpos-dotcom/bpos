"use client";
/**
 * Configuración → Club → Promocionales: la cuponera del club.
 *  1. Los cupones (producto gratis, día, requisito, solo local o también en línea).
 *  2. Cómo se reparte: stickers (lotes de QR únicos) y/o QR en el ticket.
 *  3. Lotes de stickers: tamaño, nombre, cantidad; imprimir prueba o todos.
 *  4. Página de promocionales (colores y textos) y página del QR unificado.
 *  5. Métricas por lote: escaneados, se unieron al club y canjeados.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { ask, notify } from "@/components/layout/Dialogs";
import { getAdminProducts } from "@/lib/admin";
import { getBusinessSettings } from "@/lib/business-settings";
import { loadCloudAccount } from "@/lib/cloud/account";
import { getDigitalMenu } from "@/lib/digital-menu";
import { customerTicketQrs, paperWidth } from "@/lib/bridge/order-tickets";
import { bagTicketHtml } from "@/lib/bridge/ticket-html";
import { printDeliveryTickets } from "@/lib/localService";
import { getLoyalty, LOYALTY_EVENT } from "@/lib/loyalty";
import { ClubSlugPicker } from "@/components/club/ClubSlugPicker";
import { normalizeTicketLayouts } from "@/lib/ticket-layout";
import {
  CLUB_PROMOS_EVENT,
  DAY_NAMES,
  DEFAULT_COUPON,
  TICKET_KINDS,
  createPromoBatch,
  daysLabel,
  getClubPromos,
  listPromoBatches,
  newId,
  printStickers,
  promoBatchCodes,
  promoCodeUrl,
  refillTicketCodes,
  requirementLabel,
  rewardLabel,
  saveClubPromos,
  updatePromoBatch,
  type ClubPromos,
  type PromoBatch,
  type PromoCoupon,
  type TicketQrMode,
} from "@/lib/club-promos";

const card = "rounded-3xl border border-zinc-800 bg-zinc-950 p-6";
const input = "w-full rounded-2xl border border-zinc-800 bg-black px-4 py-3 text-white";
const label = "block text-sm font-bold text-zinc-300";
const small = "rounded-xl border border-zinc-800 bg-black px-3 py-2 text-sm text-white";

const MODES: { mode: TicketQrMode; title: string; text: string }[] = [
  { mode: "replace", title: "Reemplazar", text: "Sale solo el QR de la cuponera (quita el QR que ya tienes en el ticket)." },
  { mode: "both", title: "Mantener los dos", text: "El ticket sale con dos QR: el tuyo de siempre y el de la cuponera." },
  { mode: "unify", title: "Unificar", text: "Un solo QR que lleva a tu página: cuponera especial, pedir en línea y ventajas del club." },
];

/** ¿El ticket ya tiene un QR configurado? (Tickets de delivery o por tipo de ticket) */
function ticketHasQr() {
  const s = getBusinessSettings() as { ticketQrText?: string; ticketLayouts?: unknown };
  const layouts = normalizeTicketLayouts(s.ticketLayouts);
  return Object.values(layouts).some((l) => (l.qr === "general" && (s.ticketQrText || "").trim()) || (l.qr === "custom" && l.qrText.trim()));
}

function CouponEditor({ coupon, categories, onChange, onRemove }: { coupon: PromoCoupon; categories: string[]; onChange: (c: PromoCoupon) => void; onRemove: () => void }) {
  const products = useMemo(
    () =>
      getAdminProducts()
        .slice()
        .sort((a, b) => a.name.localeCompare(b.name, "es")),
    []
  );
  const set = (patch: Partial<PromoCoupon>) => onChange({ ...coupon, ...patch });
  return (
    <div className="rounded-2xl border border-zinc-800 bg-black p-4">
      <div className="flex items-start gap-2">
        <input value={coupon.emoji} maxLength={4} onChange={(e) => set({ emoji: e.target.value })} className={`${small} w-14 text-center text-xl`} aria-label="Dibujito" />
        <input value={coupon.name} maxLength={60} placeholder="Papas gratis" onChange={(e) => set({ name: e.target.value })} className={`${small} flex-1 text-base font-black`} />
        <button onClick={onRemove} className="px-2 py-2 text-red-300" aria-label="Quitar cupón">
          ✕
        </button>
      </div>
      <input value={coupon.description} maxLength={200} placeholder="Descripción corta (opcional)" onChange={(e) => set({ description: e.target.value })} className={`${small} mt-2 w-full`} />

      <p className="mt-3 text-xs font-black text-zinc-400">Días que sirve (sin marcar = todos los días)</p>
      <div className="mt-1 flex flex-wrap gap-1">
        {DAY_NAMES.map((d, i) => {
          const on = coupon.days.includes(i);
          return (
            <button key={d} onClick={() => set({ days: on ? coupon.days.filter((x) => x !== i) : [...coupon.days, i].sort() })} className={`rounded-xl px-3 py-1.5 text-xs font-black ${on ? "bg-orange-500 text-black" : "border border-zinc-800 text-zinc-400"}`}>
              {d.slice(0, 3)}
            </button>
          );
        })}
      </div>

      <div className="mt-3 grid gap-2 md:grid-cols-2">
        <label className="text-xs font-black text-zinc-400">
          Qué se lleva gratis
          <select
            value={coupon.reward.kind === "category" ? `cat:${coupon.reward.category}` : coupon.reward.productId ? `p:${coupon.reward.productId}` : ""}
            onChange={(e) => {
              const v = e.target.value;
              if (v.startsWith("cat:")) set({ reward: { kind: "category", category: v.slice(4) } });
              else {
                const p = products.find((x) => `p:${x.id}` === v);
                set({ reward: { kind: "product", productId: p ? Number(p.id) : 0, productName: p?.name || "" } });
              }
            }}
            className={`${small} mt-1 w-full`}
          >
            <option value="">Elige el producto…</option>
            <optgroup label="Uno de la categoría (el cliente elige)">
              {categories.map((c) => (
                <option key={c} value={`cat:${c}`}>
                  1 de {c}
                </option>
              ))}
            </optgroup>
            <optgroup label="Producto">
              {products.map((p) => (
                <option key={p.id} value={`p:${p.id}`}>
                  {p.name}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
        <div className="text-xs font-black text-zinc-400">
          Requisito (se revisa solo)
          <div className="mt-1 flex gap-2">
            <input
              type="number"
              min={0}
              max={20}
              value={coupon.requirement?.qty || ""}
              placeholder="0"
              onChange={(e) => {
                const qty = Math.max(0, Math.min(20, Math.trunc(Number(e.target.value) || 0)));
                set({ requirement: qty ? { category: coupon.requirement?.category || "", qty } : null });
              }}
              className={`${small} w-20`}
            />
            <select
              value={coupon.requirement?.category || ""}
              disabled={!coupon.requirement}
              onChange={(e) => set({ requirement: { qty: coupon.requirement?.qty || 1, category: e.target.value } })}
              className={`${small} min-w-0 flex-1 disabled:opacity-40`}
            >
              <option value="">productos (cualquiera)</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  de {c}
                </option>
              ))}
            </select>
          </div>
          <span className="mt-1 block font-normal text-zinc-500">{coupon.requirement ? requirementLabel(coupon) : "Sin requisito"}</span>
        </div>
      </div>
      <input value={coupon.note} maxLength={160} placeholder="Lo que revisa la cajera (ej. mesa de 3 o más, identificación del cumpleañero)" onChange={(e) => set({ note: e.target.value })} className={`${small} mt-2 w-full`} />
      <label className="mt-2 flex items-center gap-2 text-sm font-bold">
        <input type="checkbox" checked={coupon.online} onChange={(e) => set({ online: e.target.checked })} className="h-5 w-5 accent-orange-500" />
        También se puede usar en el menú en línea
      </label>
    </div>
  );
}

/** Vista previa de la página que ve el cliente al escanear */
function PagePreview({ c, business, logo }: { c: ClubPromos; business: string; logo: string }) {
  const p = c.page;
  return (
    <div className="mx-auto w-full max-w-xs rounded-[2rem] border-4 border-zinc-800 p-3" style={{ background: p.background, color: p.text }}>
      <div className="flex items-center gap-2">
        {/* eslint-disable-next-line @next/next/no-img-element -- logo del negocio */}
        <img src={logo || "/bpos-logo.png"} alt="" className="h-8 w-8 rounded-lg bg-white object-contain" />
        <p className="truncate text-sm font-black">{business}</p>
      </div>
      <div className="mt-3 rounded-3xl p-4 text-center" style={{ background: p.card }}>
        <span className="inline-block rounded-full px-3 py-0.5 text-xs font-black" style={{ background: p.accent, color: "#fff" }}>
          {p.badge || "Club"}
        </span>
        <p className="mt-2 text-2xl">🎉</p>
        <p className="text-xl font-black leading-tight">{p.title}</p>
        <p className="mt-1 text-sm">{p.subtitle}</p>
        <div className="mt-3 space-y-1 rounded-2xl p-2 text-left" style={{ background: "rgba(255,255,255,0.05)" }}>
          {(c.coupons.length ? c.coupons : [{ ...DEFAULT_COUPON, id: "x", name: "Tu cupón" }]).map((x) => (
            <div key={x.id} className="flex items-center gap-2 px-1 py-1">
              <span className="text-xl">{x.emoji}</span>
              <div className="min-w-0 flex-1">
                <p className="text-[10px] font-black uppercase" style={{ color: p.accent }}>
                  {daysLabel(x.days)}
                </p>
                <p className="truncate text-sm font-black">{x.name || "Cupón"}</p>
              </div>
              <span>🔒</span>
            </div>
          ))}
        </div>
        <div className="mt-3 rounded-xl bg-white py-2 text-sm font-black text-black">Crear mi cuenta y activar</div>
      </div>
    </div>
  );
}

function pct(part: number, total: number) {
  return total ? `${Math.round((part / total) * 100)}%` : "—";
}

export default function PromosPanel() {
  const [c, setC] = useState<ClubPromos | null>(null);
  const [businessId, setBusinessId] = useState("");
  const [cloudError, setCloudError] = useState("");
  const [batches, setBatches] = useState<PromoBatch[] | null>(null);
  const [modePicker, setModePicker] = useState(false);
  const [form, setForm] = useState({ width: "5", height: "3", round: false, name: "", quantity: "100" });
  const [busy, setBusy] = useState("");
  const [tests, setTests] = useState<Record<string, string>>({});
  const [showArchived, setShowArchived] = useState(false);
  /** Sin liga del restaurante los QR no abren su página: se pide aquí mismo */
  const [slug, setSlug] = useState(() => getDigitalMenu().slug);
  /** Los cupones quedan en la cuenta del club: con el club apagado no se pueden activar */
  const [clubOn, setClubOn] = useState(() => getLoyalty().enabled);
  useEffect(() => {
    const sync = () => setClubOn(getLoyalty().enabled);
    window.addEventListener(LOYALTY_EVENT, sync);
    return () => window.removeEventListener(LOYALTY_EVENT, sync);
  }, []);
  const settings = getBusinessSettings();

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const p of getAdminProducts()) if (p.category) set.add(p.category);
    return [...set].sort((a, b) => a.localeCompare(b, "es"));
  }, []);

  useEffect(() => {
    const load = () => setC(getClubPromos());
    load();
    window.addEventListener(CLUB_PROMOS_EVENT, load);
    return () => window.removeEventListener(CLUB_PROMOS_EVENT, load);
  }, []);

  const loadBatches = useCallback(async (id: string) => {
    try {
      const r = await listPromoBatches(id || undefined);
      setBatches(r.batches);
      setCloudError("");
    } catch (e) {
      setCloudError(e instanceof Error ? e.message : "No se pudieron cargar los lotes.");
    }
  }, []);

  useEffect(() => {
    let alive = true;
    void loadCloudAccount().then((acc) => {
      if (!alive) return;
      if (acc.status !== "ready") {
        setCloudError("Los QR únicos necesitan B-POS en la nube: entra con tu cuenta.");
        return;
      }
      setBusinessId(acc.businessId);
      void loadBatches(acc.businessId);
    });
    return () => {
      alive = false;
    };
  }, [loadBatches]);

  if (!c) return null;
  const update = (patch: Partial<ClubPromos>) => setC(saveClubPromos(patch));
  const setCoupon = (id: string, next: PromoCoupon) => update({ coupons: c.coupons.map((x) => (x.id === id ? next : x)) });
  const business = settings.businessName || "tu restaurante";

  function toggleTicket(on: boolean) {
    if (!c) return;
    if (!on) return update({ ticket: { ...c.ticket, on: false } });
    // Ya hay un QR en el ticket: ¿reemplazar, los dos o unificar?
    if (ticketHasQr()) setModePicker(true);
    else update({ ticket: { ...c.ticket, on: true, mode: "replace" } });
  }

  function pickMode(mode: TicketQrMode) {
    if (!c) return;
    setModePicker(false);
    update({ ticket: { ...c.ticket, on: true, mode } });
    if (businessId) void refillTicketCodes(businessId);
  }

  async function createBatch() {
    const quantity = Math.trunc(Number(form.quantity) || 0);
    const width = Number(form.width) || 0;
    const height = form.round ? width : Number(form.height) || 0;
    if (!form.name.trim()) return notify("Ponle nombre al lote (ej. DiDi lote 1).", "error");
    if (width < 1 || height < 1) return notify("Escribe el tamaño del sticker en centímetros.", "error");
    if (quantity < 1 || quantity > 5000) return notify("La cantidad va de 1 a 5000 stickers.", "error");
    setBusy("crear");
    try {
      const r = await createPromoBatch({ name: form.name.trim(), quantity, width, height, round: form.round, businessId: businessId || undefined });
      notify(`Lote guardado: ${r.quantity} QR únicos listos para imprimir.`);
      setForm((f) => ({ ...f, name: "" }));
      await loadBatches(businessId);
    } catch (e) {
      notify(e instanceof Error ? e.message : "No se pudo guardar el lote.", "error");
    } finally {
      setBusy("");
    }
  }

  async function print(b: PromoBatch, limit?: number) {
    setBusy(`print:${b.id}`);
    try {
      const codes = await promoBatchCodes(b.id, limit);
      if (!codes.length) throw new Error("Este lote no tiene códigos.");
      await printStickers(codes, { width: b.width, height: b.height, round: b.round });
    } catch (e) {
      notify(e instanceof Error ? e.message : "No se pudo preparar la impresión.", "error");
    } finally {
      setBusy("");
    }
  }

  /** Ticket de prueba en la impresora de Caja (B-POS Agent), con el QR de la cuponera como saldría de verdad */
  async function printTicketTest() {
    setBusy("ticket-test");
    try {
      const orderId = `PRUEBA-${Date.now().toString().slice(-6)}`;
      const ticket = {
        kind: "mostrador" as const,
        platform: "Mostrador",
        orderId,
        customer: "Prueba de cuponera",
        receivedAt: new Date().toISOString(),
        items: [{ index: 0, qty: 1, name: "Ticket de prueba", price: 0, choices: [], notes: [], stations: [], pending: false }],
        charges: [],
        total: 0,
        payment: "Prueba (no es venta)",
      };
      const qrs = await customerTicketQrs(ticket, settings, true);
      if (!qrs.some((q) => q.caption === c?.ticket.caption)) throw new Error("No se pudo sacar un código de la cuponera: revisa tu internet e intenta otra vez.");
      const r = await printDeliveryTickets({ platform: "Prueba de cuponera", orderId, tickets: [{ target: "Caja", html: bagTicketHtml(ticket, settings, qrs, paperWidth()) }], force: true });
      if (r && r.success === false) throw new Error(r.error || "El Agent no pudo imprimir.");
      notify("Ticket de prueba enviado a la impresora de Caja. Escanéalo con tu celular.", "ok");
    } catch (e) {
      notify(e instanceof Error ? e.message : "No se pudo imprimir la prueba.", "error");
    } finally {
      setBusy("");
    }
  }

  async function archive(b: PromoBatch, archived: boolean) {
    try {
      await updatePromoBatch(b.id, { archived });
      await loadBatches(businessId);
    } catch (e) {
      notify(e instanceof Error ? e.message : "No se pudo.", "error");
    }
  }

  async function restartCuponera() {
    if (!(await ask("¿Empezar una cuponera nueva? Quien ya activó la anterior podrá activar esta con otro QR. Los cupones que ya tienen tus clientes no se borran.", { ok: "Empezar nueva" }))) return;
    update({ cuponeraId: newId() });
    notify("Listo: los QR nuevos ya entregan la cuponera nueva.");
  }

  const visible = (batches || []).filter((b) => showArchived || !b.archived);
  const stickerBatches = visible.filter((b) => b.kind === "stickers");
  const ticketBatch = (batches || []).find((b) => b.kind === "ticket");
  const metricRows = (batches || []).filter((b) => b.codes > 0 || b.kind === "stickers");
  const best = metricRows.filter((b) => b.scanned >= 3).sort((a, b) => b.activated / Math.max(1, b.scanned) - a.activated / Math.max(1, a.scanned))[0];
  const totals = metricRows.reduce((a, b) => ({ codes: a.codes + b.codes, scanned: a.scanned + b.scanned, activated: a.activated + b.activated, redeemed: a.redeemed + b.redeemed }), { codes: 0, scanned: 0, activated: 0, redeemed: 0 });

  return (
    <div className="space-y-6">
      {!slug && (
        <section className="rounded-3xl border border-orange-500 bg-orange-500/10 p-6">
          <h2 className="text-lg font-black">⚠️ Primero elige la liga de tu restaurante</h2>
          <p className="mt-1 text-sm text-zinc-400">Los QR abren la página de tu restaurante: sin liga no funcionan.</p>
          <ClubSlugPicker onSaved={setSlug} />
        </section>
      )}
      {!clubOn && (
        <section className="rounded-3xl border border-orange-500 bg-orange-500/10 p-6">
          <h2 className="text-lg font-black">⚠️ Tu club está apagado</h2>
          <p className="mt-1 text-sm text-zinc-400">Los cupones se guardan en la cuenta del club del cliente. Enciéndelo en la pestaña ⭐ Club para que puedan activarlos.</p>
        </section>
      )}
      <section className={card}>
        <h2 className="text-lg font-black">🎟️ Configura tus promocionales: tu cuponera</h2>
        <p className="mt-1 text-sm text-zinc-500">
          Tus clientes escanean un QR único, entran o se registran en el club y estos cupones quedan en su cuenta. Cada QR sirve para una sola cuenta, cada cuenta tiene una sola cuponera y cada cupón se usa una vez: en el local
          diciendo su número del club, o en el menú en línea con su cuenta.
        </p>
        <div className="mt-4 space-y-3">
          {c.coupons.map((x) => (
            <CouponEditor key={x.id} coupon={x} categories={categories} onChange={(next) => setCoupon(x.id, next)} onRemove={() => update({ coupons: c.coupons.filter((y) => y.id !== x.id) })} />
          ))}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button onClick={() => update({ coupons: [...c.coupons, { ...DEFAULT_COUPON, id: newId(), name: "" }] })} disabled={c.coupons.length >= 12} className="rounded-2xl bg-orange-500 px-4 py-3 font-black text-black disabled:opacity-40">
            + Agregar cupón
          </button>
          <label className="flex items-center gap-2 text-sm font-bold text-zinc-300">
            Vence a los
            <input type="number" min={0} max={730} value={c.validDays || ""} placeholder="0" onChange={(e) => update({ validDays: Number(e.target.value) || 0 })} className={`${small} w-20`} />
            días de activarla (0 = no vence)
          </label>
          {c.cuponeraId && (
            <button onClick={() => void restartCuponera()} className="ml-auto text-xs font-black text-zinc-500 underline">
              Empezar cuponera nueva
            </button>
          )}
        </div>
        {c.coupons.some((x) => !x.name.trim() || (x.reward.kind === "product" ? !x.reward.productId : !x.reward.category)) && (
          <p className="mt-3 text-sm font-bold text-yellow-300">A algún cupón le falta nombre o qué se lleva gratis.</p>
        )}
      </section>

      <section className={card}>
        <h2 className="text-lg font-black">📦 ¿Cómo la repartes?</h2>
        <div className="mt-4 grid gap-3 md:grid-cols-2">
          <label className={`flex cursor-pointer items-start gap-3 rounded-2xl border p-4 ${c.stickers ? "border-orange-500 bg-orange-500/10" : "border-zinc-800 bg-black"}`}>
            <input type="checkbox" checked={c.stickers} onChange={(e) => update({ stickers: e.target.checked })} className="mt-1 h-6 w-6 accent-orange-500" />
            <span>
              <span className="font-black">🏷️ Stickers</span>
              <span className="block text-sm text-zinc-400">Creas lotes de QR únicos y los imprimes en tu impresora de etiquetas. Los pegas en flyers o bolsas.</span>
            </span>
          </label>
          <label className={`flex cursor-pointer items-start gap-3 rounded-2xl border p-4 ${c.ticket.on ? "border-orange-500 bg-orange-500/10" : "border-zinc-800 bg-black"}`}>
            <input type="checkbox" checked={c.ticket.on} onChange={(e) => toggleTicket(e.target.checked)} className="mt-1 h-6 w-6 accent-orange-500" />
            <span>
              <span className="font-black">🧾 QR en el ticket</span>
              <span className="block text-sm text-zinc-400">Sin lotes: cada ticket del cliente sale con su propio QR único.</span>
            </span>
          </label>
        </div>

        {c.ticket.on && (
          <div className="mt-4 space-y-3 rounded-2xl bg-black p-4">
            <p className="text-sm">
              Modo: <b>{MODES.find((m) => m.mode === c.ticket.mode)?.title}</b> · <span className="text-zinc-400">{MODES.find((m) => m.mode === c.ticket.mode)?.text}</span>{" "}
              <button onClick={() => setModePicker(true)} className="font-black text-orange-300 underline">
                Cambiar
              </button>
            </p>
            <label className={label}>
              Texto debajo del QR
              <input value={c.ticket.caption} maxLength={80} onChange={(e) => update({ ticket: { ...c.ticket, caption: e.target.value } })} className={`${input} mt-1`} />
            </label>
            <div>
              <p className={label}>¿En qué tickets?</p>
              <div className="mt-1 flex flex-wrap gap-2">
                {TICKET_KINDS.map((k) => {
                  const on = c.ticket.kinds.includes(k.kind);
                  return (
                    <button key={k.kind} onClick={() => update({ ticket: { ...c.ticket, kinds: on ? c.ticket.kinds.filter((x) => x !== k.kind) : [...c.ticket.kinds, k.kind] } })} className={`rounded-xl px-3 py-1.5 text-sm font-black ${on ? "bg-orange-500 text-black" : "border border-zinc-800 text-zinc-400"}`}>
                      {k.label}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <button disabled={busy === "ticket-test"} onClick={() => void printTicketTest()} className="rounded-xl border border-orange-500 px-4 py-2 text-sm font-black text-orange-300 disabled:opacity-50">
                {busy === "ticket-test" ? "Imprimiendo..." : "🖨️ Imprimir ticket de prueba"}
              </button>
              <span className="text-xs text-zinc-500">Sale en la impresora de Caja con un QR real: escanéalo para ver lo que verá tu cliente.</span>
            </div>
            <p className="text-xs text-zinc-500">La caja guarda códigos para seguir imprimiendo aunque se vaya el internet un rato. Si se le acaban sin internet, el ticket sale con tu QR de siempre. Si reimprimes un ticket, sale con el mismo QR.</p>
          </div>
        )}
        {!c.coupons.length && (c.stickers || c.ticket.on) && <p className="mt-3 text-sm font-bold text-yellow-300">Agrega al menos un cupón para que los QR entreguen algo.</p>}
      </section>

      {c.stickers && (
        <section className={card}>
          <h2 className="text-lg font-black">🏷️ Lotes de stickers</h2>
          {cloudError ? (
            <p className="mt-3 rounded-2xl bg-black p-4 text-sm text-yellow-200">{cloudError}</p>
          ) : (
            <>
              <div className="mt-4 grid gap-3 rounded-2xl bg-black p-4 md:grid-cols-[auto_1fr_8rem_auto] md:items-end">
                <div>
                  <p className={label}>Tamaño del sticker (cm)</p>
                  <div className="mt-1 flex items-center gap-2">
                    <input type="number" min={1} max={30} step={0.1} value={form.width} onChange={(e) => setForm({ ...form, width: e.target.value })} className={`${small} w-20`} aria-label="Ancho" />
                    {!form.round && (
                      <>
                        <span>×</span>
                        <input type="number" min={1} max={30} step={0.1} value={form.height} onChange={(e) => setForm({ ...form, height: e.target.value })} className={`${small} w-20`} aria-label="Alto" />
                      </>
                    )}
                    <label className="flex items-center gap-1 text-xs font-bold">
                      <input type="checkbox" checked={form.round} onChange={(e) => setForm({ ...form, round: e.target.checked })} className="h-4 w-4 accent-orange-500" />
                      Redondo
                    </label>
                  </div>
                </div>
                <label className={label}>
                  Nombre del lote
                  <input value={form.name} maxLength={60} placeholder="DiDi lote 1" onChange={(e) => setForm({ ...form, name: e.target.value })} className={`${input} mt-1`} />
                </label>
                <label className={label}>
                  ¿Cuántos?
                  <input type="number" min={1} max={5000} value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} className={`${input} mt-1`} />
                </label>
                <button disabled={busy === "crear"} onClick={() => void createBatch()} className="rounded-2xl bg-orange-500 px-5 py-3 font-black text-black disabled:opacity-50">
                  {busy === "crear" ? "Guardando..." : "Guardar"}
                </button>
              </div>
              <p className="mt-2 text-xs text-zinc-500">El QR sale en negro: funciona en stickers blancos o de color claro (naranja, amarillo). Haz primero una prueba y escanéala con tu celular.</p>

              <div className="mt-4 space-y-3">
                {batches === null && <p className="text-sm text-zinc-500">Cargando lotes...</p>}
                {batches !== null && !stickerBatches.length && <p className="text-sm text-zinc-500">Todavía no tienes lotes.</p>}
                {stickerBatches.map((b) => (
                  <div key={b.id} className={`rounded-2xl border border-zinc-800 bg-black p-4 ${b.archived ? "opacity-60" : ""}`}>
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="font-black">{b.name}</p>
                        <p className="text-xs text-zinc-500">
                          {b.codes} stickers · {b.round ? `redondo de ${b.width} cm` : `${b.width} × ${b.height} cm`} · {new Date(b.created_at).toLocaleDateString("es-MX", { day: "numeric", month: "short", year: "numeric" })}
                        </p>
                      </div>
                      <p className="text-xs text-zinc-400">
                        {b.scanned} escaneados · {b.activated} se unieron · {b.redeemed} canjeados
                      </p>
                    </div>
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <input
                        type="number"
                        min={1}
                        max={b.codes}
                        value={tests[b.id] ?? "3"}
                        onChange={(e) => setTests({ ...tests, [b.id]: e.target.value })}
                        className={`${small} w-20`}
                        aria-label="Cuántos de prueba"
                      />
                      <button disabled={busy === `print:${b.id}`} onClick={() => void print(b, Math.max(1, Math.trunc(Number(tests[b.id] ?? 3) || 1)))} className="rounded-xl border border-orange-500 px-3 py-2 text-sm font-black text-orange-300 disabled:opacity-50">
                        🖨️ Imprimir de prueba
                      </button>
                      <button
                        disabled={busy === `print:${b.id}`}
                        onClick={async () => {
                          if (await ask(`¿Imprimir los ${b.codes} stickers de "${b.name}"?`, { ok: "Imprimir todos" })) void print(b);
                        }}
                        className="rounded-xl bg-orange-500 px-3 py-2 text-sm font-black text-black disabled:opacity-50"
                      >
                        🖨️ Imprimir todos
                      </button>
                      <button onClick={() => void archive(b, !b.archived)} className="ml-auto text-xs font-black text-zinc-500 underline">
                        {b.archived ? "Sacar del archivo" : "Archivar"}
                      </button>
                    </div>
                    <p className="mt-2 text-xs text-zinc-600">Los QR llevan a {promoCodeUrl("XXXXXXXX").replace("XXXXXXXX", "…")}</p>
                  </div>
                ))}
                {(batches || []).some((b) => b.archived) && (
                  <button onClick={() => setShowArchived(!showArchived)} className="text-xs font-black text-zinc-500 underline">
                    {showArchived ? "Ocultar archivados" : "Ver archivados"}
                  </button>
                )}
              </div>
            </>
          )}
        </section>
      )}

      <section className={card}>
        <h2 className="text-lg font-black">🎨 Página de promocionales</h2>
        <p className="mt-1 text-sm text-zinc-500">Lo que ve tu cliente al escanear el QR. Los cupones salen con candado hasta que entra o se registra.</p>
        <div className="mt-4 grid gap-6 md:grid-cols-[1fr_20rem]">
          <div className="grid gap-3">
            <label className={label}>
              Etiqueta de arriba
              <input value={c.page.badge} maxLength={30} placeholder="CLUB BP" onChange={(e) => update({ page: { ...c.page, badge: e.target.value } })} className={`${input} mt-1`} />
            </label>
            <label className={label}>
              Título
              <input value={c.page.title} maxLength={60} onChange={(e) => update({ page: { ...c.page, title: e.target.value } })} className={`${input} mt-1`} />
            </label>
            <label className={label}>
              Texto
              <input value={c.page.subtitle} maxLength={120} onChange={(e) => update({ page: { ...c.page, subtitle: e.target.value } })} className={`${input} mt-1`} />
            </label>
            <label className={label}>
              Título al activarlos
              <input value={c.page.successTitle} maxLength={60} onChange={(e) => update({ page: { ...c.page, successTitle: e.target.value } })} className={`${input} mt-1`} />
            </label>
            <label className={label}>
              Texto al activarlos
              <textarea value={c.page.successText} maxLength={200} rows={2} onChange={(e) => update({ page: { ...c.page, successText: e.target.value } })} className={`${input} mt-1`} />
            </label>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {(
                [
                  ["background", "Fondo"],
                  ["card", "Tarjeta"],
                  ["accent", "Color principal"],
                  ["text", "Letras"],
                ] as const
              ).map(([k, name]) => (
                <label key={k} className="text-xs font-black text-zinc-400">
                  {name}
                  <input type="color" value={c.page[k]} onChange={(e) => update({ page: { ...c.page, [k]: e.target.value } })} className="mt-1 h-11 w-full cursor-pointer rounded-xl border border-zinc-800 bg-black" />
                </label>
              ))}
            </div>
            <button onClick={() => update({ page: { ...c.page, accent: settings.brandColor || c.page.accent } })} className="justify-self-start text-xs font-black text-orange-300 underline">
              Usar el color de mi negocio
            </button>
          </div>
          <PagePreview c={c} business={business} logo={settings.brandLogo || ""} />
        </div>
      </section>

      {c.ticket.on && c.ticket.mode === "unify" && (
        <section className={card}>
          <h2 className="text-lg font-black">🔗 Página del QR unificado</h2>
          <p className="mt-1 text-sm text-zinc-500">El QR del ticket lleva a esta página: arriba pedir en línea, en medio la cuponera especial y abajo las ventajas del club. Usa los mismos colores de arriba.</p>
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            <label className={label}>
              Título
              <input value={c.unified.title} maxLength={60} onChange={(e) => update({ unified: { ...c.unified, title: e.target.value } })} className={`${input} mt-1`} />
            </label>
            <label className={label}>
              Botón de pedir
              <input value={c.unified.orderButton} maxLength={30} onChange={(e) => update({ unified: { ...c.unified, orderButton: e.target.value } })} className={`${input} mt-1`} />
            </label>
            <label className={`${label} md:col-span-2`}>
              Texto
              <input value={c.unified.subtitle} maxLength={160} onChange={(e) => update({ unified: { ...c.unified, subtitle: e.target.value } })} className={`${input} mt-1`} />
            </label>
            <label className={label}>
              Título de las ventajas
              <input value={c.unified.advantagesTitle} maxLength={60} onChange={(e) => update({ unified: { ...c.unified, advantagesTitle: e.target.value } })} className={`${input} mt-1`} />
            </label>
            <label className="flex items-center gap-2 self-end text-sm font-bold">
              <input type="checkbox" checked={c.unified.showSocials} onChange={(e) => update({ unified: { ...c.unified, showSocials: e.target.checked } })} className="h-5 w-5 accent-orange-500" />
              Mostrar mis redes (las de Club → Comunidad y redes)
            </label>
            <label className={`${label} md:col-span-2`}>
              Ventajas (una por renglón)
              <textarea value={c.unified.advantages} maxLength={600} rows={4} onChange={(e) => update({ unified: { ...c.unified, advantages: e.target.value } })} className={`${input} mt-1`} />
            </label>
          </div>
        </section>
      )}

      <section className={card}>
        <h2 className="text-lg font-black">📊 Métricas</h2>
        {cloudError ? (
          <p className="mt-3 text-sm text-zinc-500">{cloudError}</p>
        ) : !metricRows.length ? (
          <p className="mt-3 text-sm text-zinc-500">Aquí verás cuántos QR se escanean, cuántos se unen al club y cuántos cupones se canjean, por lote.</p>
        ) : (
          <>
            <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
              {[
                ["QR repartidos", totals.codes],
                ["Escaneados", totals.scanned],
                ["Se unieron al club", totals.activated],
                ["Cupones canjeados", totals.redeemed],
              ].map(([name, value]) => (
                <div key={name} className="rounded-2xl bg-black p-4">
                  <p className="text-xs font-bold text-zinc-500">{name}</p>
                  <p className="text-2xl font-black">{value}</p>
                </div>
              ))}
            </div>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[40rem] text-left text-sm">
                <thead className="text-xs text-zinc-500">
                  <tr>
                    <th className="py-2">Lote</th>
                    <th>QR</th>
                    <th>Escaneados</th>
                    <th>Se unieron</th>
                    <th>Canjeados (local · en línea)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-900">
                  {metricRows.map((b) => (
                    <tr key={b.id}>
                      <td className="py-2 font-black">
                        {b.kind === "ticket" ? "🧾 " : "🏷️ "}
                        {b.name}
                        {best?.id === b.id && <span className="ml-2 rounded-full bg-emerald-500/20 px-2 py-0.5 text-xs text-emerald-300">El que mejor funciona</span>}
                      </td>
                      <td>{b.codes}</td>
                      <td>
                        {b.scanned} <span className="text-xs text-zinc-500">({pct(b.scanned, b.codes)})</span>
                      </td>
                      <td>
                        {b.activated} <span className="text-xs text-zinc-500">({pct(b.activated, b.scanned)} de los escaneados)</span>
                      </td>
                      <td>
                        {b.redeemed} <span className="text-xs text-zinc-500">({b.redeemed_in_store} · {b.redeemed_online})</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {ticketBatch && <p className="mt-2 text-xs text-zinc-500">“QR en el ticket” cuenta los tickets que ya salieron impresos con su QR (las reimpresiones no cuentan doble).</p>}
            <button onClick={() => void loadBatches(businessId)} className="mt-3 text-xs font-black text-orange-300 underline">
              Actualizar
            </button>
          </>
        )}
      </section>

      {modePicker && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={() => setModePicker(false)}>
          <div className="w-full max-w-lg rounded-3xl border border-zinc-800 bg-zinc-950 p-6" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-xl font-black">Ya tienes un QR en tus tickets</h3>
            <p className="mt-1 text-sm text-zinc-400">¿Qué hacemos con él?</p>
            <div className="mt-4 space-y-2">
              {MODES.map((m) => (
                <button key={m.mode} onClick={() => pickMode(m.mode)} className={`block w-full rounded-2xl border p-4 text-left ${c.ticket.on && c.ticket.mode === m.mode ? "border-orange-500 bg-orange-500/10" : "border-zinc-800 bg-black hover:border-orange-500"}`}>
                  <p className="font-black">{m.title}</p>
                  <p className="text-sm text-zinc-400">{m.text}</p>
                </button>
              ))}
            </div>
            <button onClick={() => setModePicker(false)} className="mt-4 w-full rounded-2xl border border-zinc-800 py-3 font-black">
              Cancelar
            </button>
          </div>
        </div>
      )}
      <p className="text-center text-xs text-zinc-600">
        Cupones: {c.coupons.map((x) => `${x.emoji} ${x.name || "sin nombre"} (${rewardLabel(x.reward)})`).join(" · ") || "ninguno"}
      </p>
    </div>
  );
}
