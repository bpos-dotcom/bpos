"use client";
import { ask, askText } from "@/components/layout/Dialogs";
/**
 * Pedidos en línea: lo que mandan los clientes desde el menú digital de la
 * sucursal. Nuevos (aceptar con tiempo estimado o rechazar con motivo),
 * en preparación (marcar listo / entregado) y los de hoy.
 */
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { AppShell } from "@/components/layout/AppShell";
import { DispatchModal } from "@/components/delivery/DispatchModal";
import { getCurrentUser } from "@/lib/auth";
import { isPrimaryDevice } from "@/lib/cloud/sync";
import { DIGITAL_MENU_EVENT, awaitingOnlinePayment, getDigitalMenu, kioskLabel, kitchenTime, mapsLink, paidOnline, scheduledLabel, scheduledLater, whatsappNumber } from "@/lib/digital-menu";
import {
  ONLINE_ORDERS_EVENT,
  acceptOnlineOrder,
  acceptOnlineOrderLater,
  cashOpen,
  retryPendingOnlineSale,
  waitingSale,
  buildOnlineCart,
  customerNoticeText,
  customerWhatsappLink,
  listOnlineOrders,
  markOnlineOrder,
  noticeFor,
  onlineDispatchInfo,
  onlinePaymentShort,
  rejectOnlineOrder,
  checkKitchenAt,
  editBlocked,
  editNoticeText,
  editOnlineOrder,
  scheduledConfirmText,
  setOnlineKitchenAt,
  updateOnlineCustomerPhone,
  type CustomerNotice,
  type OnlineOrder,
} from "@/lib/online-orders";
import { onlineDiscount } from "@/lib/promotions";
import { qtyText } from "@/lib/bulk-online";

import { ReservationsPanel } from "@/components/menu/ReservationsPanel";
import { openWhatsapp, whatsappLink, whatsappTarget } from "@/lib/whatsapp";
import { sendToCustomer, waMethodFor } from "@/lib/wa/client";
import { getBusinessSettings } from "@/lib/business-settings";

const money = (n: number) => `$${Number(n || 0).toFixed(2)}`;
const ago = (iso: string) => {
  const min = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  return min < 1 ? "ahora" : min < 60 ? `hace ${min} min` : new Date(iso).toLocaleTimeString("es-MX", { hour: "numeric", minute: "2-digit" });
};
/** Copia al portapapeles (con respaldo para navegadores sin permiso) */
async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

/** Aviso de "se copió el mensaje": lo muestra también por si no se pudo copiar solo */
function CopiedModal({ copied, onClose }: { copied: { text: string; ok: boolean }; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" onClick={onClose}>
      <div className="w-full max-w-md rounded-3xl border border-emerald-500/60 bg-zinc-950 p-5" onClick={(e) => e.stopPropagation()}>
        <p className="text-lg font-black text-emerald-300">{copied.ok ? "✅ Se copió el mensaje de confirmación" : "Copia el mensaje de confirmación"}</p>
        <p className="mt-1 text-sm text-zinc-300">Envíalo al cliente por WhatsApp, SMS o como prefieras.{copied.ok ? "" : " (No se pudo copiar solo: selecciónalo y cópialo.)"}</p>
        <textarea readOnly value={copied.text} rows={5} onFocus={(e) => e.currentTarget.select()} className="mt-3 w-full rounded-2xl border border-zinc-700 bg-black p-3 text-sm text-white" />
        <button type="button" onClick={onClose} className="mt-3 w-full rounded-2xl bg-emerald-500 px-4 py-3 font-black text-black">
          Listo
        </button>
      </div>
    </div>
  );
}

/** Modificar el pedido antes de aceptarlo: quitar productos o piezas, con motivo */
function EditOrderModal({ order, onClose, onSaved }: { order: OnlineOrder; onClose: () => void; onSaved: (notice: string, printFailed: string[]) => void }) {
  const d = order.data;
  const [qty, setQty] = useState(() => d.lines.map((l) => l.quantity));
  const [reason, setReason] = useState<"Agotado" | "Otro">("Agotado");
  const [other, setOther] = useState("");
  const [markSoldOut, setMarkSoldOut] = useState(true);
  const [prepared, setPrepared] = useState(false);
  const accepted = order.status !== "nuevo";
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const subtotal = d.lines.reduce((a, l, i) => a + l.unitPrice * qty[i], 0);
  const discount = Math.min(onlineDiscount(d), subtotal);
  const total = Math.max(0, subtotal + (Number(d.deliveryFee) || 0) - discount);
  const changed = qty.some((q, i) => q < d.lines[i].quantity);
  const fullyRemoved = d.lines.filter((_, i) => qty[i] === 0);
  const set = (i: number, q: number) => setQty((all) => all.map((x, j) => (j === i ? Math.max(0, Math.min(d.lines[i].quantity, q)) : x)));

  async function save() {
    setSaving(true);
    setError("");
    try {
      const result = await editOnlineOrder(order, qty, reason === "Agotado" ? "Agotado" : other, { userName: getCurrentUser()?.name, markSoldOut: reason === "Agotado" && markSoldOut, prepared: accepted && prepared });
      onSaved(editNoticeText(result.order, result.edit), result.printFailed);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo guardar.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/80 p-4 pt-[6vh]" onClick={onClose}>
      <div className="w-full max-w-lg rounded-3xl border border-orange-500/60 bg-zinc-950 p-5" onClick={(e) => e.stopPropagation()}>
        <p className="text-lg font-black text-orange-300">✏️ Modificar pedido {order.folio}</p>
        <p className="mt-1 text-sm text-zinc-400">
          Quita lo que no hay. El total se actualiza y le avisas al cliente.
          {accepted ? " Ya está en cocina: se ajusta la cuenta en caja y sale un ticket de QUITAR en la estación." : ""} El dueño recibe el aviso.
        </p>
        <ul className="mt-3 space-y-2">
          {d.lines.map((l, i) => (
            <li key={i} className={`rounded-2xl border p-3 text-sm ${qty[i] === 0 ? "border-red-500/40 bg-red-500/5 opacity-60" : "border-zinc-800 bg-black"}`}>
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <p className={`font-black ${qty[i] === 0 ? "line-through" : ""}`}>{l.name}</p>
                  {l.summary && <p className="text-xs text-zinc-500">{l.summary}</p>}
                  <p className="text-xs text-zinc-400">{money(l.unitPrice)} c/u</p>
                </div>
                {l.quantity > 1 && (
                  <div className="flex items-center gap-1">
                    <button type="button" onClick={() => set(i, qty[i] - 1)} className="h-9 w-9 rounded-xl border border-zinc-700 font-black">−</button>
                    <span className="w-8 text-center font-black">{qty[i]}</span>
                    <button type="button" disabled={qty[i] >= l.quantity} onClick={() => set(i, qty[i] + 1)} className="h-9 w-9 rounded-xl border border-zinc-700 font-black disabled:opacity-30">+</button>
                  </div>
                )}
                {qty[i] > 0 ? (
                  <button type="button" onClick={() => set(i, 0)} className="rounded-xl border border-red-500/60 px-3 py-2 text-xs font-black text-red-300">🗑 Quitar</button>
                ) : (
                  <button type="button" onClick={() => set(i, l.quantity)} className="rounded-xl border border-zinc-700 px-3 py-2 text-xs font-black text-zinc-300">↩ Regresar</button>
                )}
              </div>
            </li>
          ))}
        </ul>
        {changed && (
          <div className="mt-4 rounded-2xl border border-zinc-800 p-3">
            <p className="text-sm font-black text-zinc-300">Motivo</p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {(["Agotado", "Otro"] as const).map((r) => (
                <button key={r} type="button" onClick={() => setReason(r)} className={`rounded-xl border px-3 py-2 font-black ${reason === r ? "border-orange-500 bg-orange-500 text-black" : "border-zinc-700 text-zinc-300"}`}>
                  {r === "Agotado" ? "🚫 Agotado" : "✍️ Otro"}
                </button>
              ))}
            </div>
            {reason === "Otro" && (
              <textarea value={other} onChange={(e) => setOther(e.target.value)} rows={2} autoFocus placeholder="¿Por qué se quita? (se le dice al cliente)" className="mt-2 w-full rounded-xl border border-zinc-700 bg-black p-3 text-sm text-white" />
            )}
            {accepted && (
              <div className="mt-3">
                <p className="text-xs font-black text-zinc-400">¿Ya se había preparado lo que se quita?</p>
                <div className="mt-1 grid grid-cols-2 gap-2">
                  <button type="button" onClick={() => setPrepared(false)} className={`rounded-xl border px-3 py-2 text-xs font-black ${!prepared ? "border-emerald-500 bg-emerald-500 text-black" : "border-zinc-700 text-zinc-300"}`}>
                    No · regresa al inventario
                  </button>
                  <button type="button" onClick={() => setPrepared(true)} className={`rounded-xl border px-3 py-2 text-xs font-black ${prepared ? "border-red-500 bg-red-500 text-black" : "border-zinc-700 text-zinc-300"}`}>
                    Sí · se tira (merma)
                  </button>
                </div>
              </div>
            )}
            {reason === "Agotado" && fullyRemoved.length > 0 && (
              <label className="mt-2 flex items-center gap-2 text-xs font-bold text-zinc-300">
                <input type="checkbox" checked={markSoldOut} onChange={(e) => setMarkSoldOut(e.target.checked)} />
                Marcar como agotado hoy en el menú digital ({fullyRemoved.map((l) => l.name).join(", ")})
              </label>
            )}
          </div>
        )}
        <p className="mt-4 flex justify-between text-lg font-black">
          <span>Nuevo total</span>
          <span className="text-orange-400">
            {money(total)}
            {d.total !== total && <span className="ml-2 text-sm text-zinc-500 line-through">{money(d.total)}</span>}
          </span>
        </p>
        {error && <p className="mt-2 text-sm font-bold text-yellow-200">{error}</p>}
        <div className="mt-4 grid grid-cols-2 gap-2">
          <button type="button" onClick={onClose} className="rounded-2xl border border-zinc-700 px-4 py-3 font-black text-zinc-300">Cancelar</button>
          <button type="button" disabled={!changed || saving || (reason === "Otro" && !other.trim()) || qty.every((q) => q === 0)} onClick={() => void save()} className="rounded-2xl bg-orange-500 px-4 py-3 font-black text-black disabled:opacity-40">
            {saving ? "..." : "Guardar cambios"}
          </button>
        </div>
        {qty.every((q) => q === 0) && <p className="mt-2 text-xs font-bold text-yellow-200">Si no queda nada, mejor rechaza el pedido.</p>}
      </div>
    </div>
  );
}

/** Después de modificar: avisar al cliente (WhatsApp o copiar) */
function EditNoticeModal({ text, phone, onClose }: { text: string; phone: string; onClose: () => void }) {
  const [copied, setCopiedOk] = useState<boolean | null>(null);
  const link = phone ? whatsappLink(phone, text) : "";
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" onClick={onClose}>
      <div className="w-full max-w-md rounded-3xl border border-emerald-500/60 bg-zinc-950 p-5" onClick={(e) => e.stopPropagation()}>
        <p className="text-lg font-black text-emerald-300">✅ Pedido modificado</p>
        <p className="mt-1 text-sm text-zinc-300">Avísale al cliente del cambio y de su nuevo total. En su liga del pedido ya se ve.</p>
        <textarea readOnly value={text} rows={5} onFocus={(e) => e.currentTarget.select()} className="mt-3 w-full rounded-2xl border border-zinc-700 bg-black p-3 text-sm text-white" />
        <div className="mt-3 grid gap-2">
          {link && (
            <a href={link} target={whatsappTarget(link)} rel="noreferrer" className="rounded-2xl bg-emerald-500 px-4 py-3 text-center font-black text-black">
              📲 Mandar por WhatsApp
            </a>
          )}
          <button type="button" onClick={() => void copyText(text).then(setCopiedOk)} className="rounded-2xl border border-zinc-600 px-4 py-3 font-black text-zinc-200">
            {copied === null ? "📋 Copiar mensaje" : copied ? "✅ Copiado: envíalo al cliente" : "No se pudo copiar: selecciónalo arriba"}
          </button>
          <button type="button" onClick={onClose} className="rounded-2xl border border-zinc-700 px-4 py-2 font-black text-zinc-400">Listo</button>
        </div>
      </div>
    </div>
  );
}

const hhmm = (ms: number) => new Date(ms).toLocaleTimeString("es-MX", { hour: "numeric", minute: "2-digit" });
const timeValue = (ms: number) => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

/** Programado antes de tiempo: ¿cuándo mandarlo a cocina? Ahora, 15 min antes o a una hora */
function KitchenWhenModal({ order, onNow, onClose, onSaved }: { order: OnlineOrder; onNow: () => void; onClose: () => void; onSaved: () => void }) {
  const due = Date.parse(order.data.scheduledFor || "");
  const [time, setTime] = useState(() => timeValue(due - 30 * 60000));
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const before15 = due - 15 * 60000;
  const [openedAt] = useState(() => Date.now());

  async function save(at: Date) {
    const problem = checkKitchenAt(order, at);
    if (problem) return setError(problem);
    setSaving(true);
    try {
      await setOnlineKitchenAt(order, at);
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo guardar.");
    } finally {
      setSaving(false);
    }
  }

  /** La hora elegida, el mismo día que pidió el cliente (o el anterior si queda después) */
  function custom() {
    const [h, m] = time.split(":").map(Number);
    if (!Number.isFinite(h) || !Number.isFinite(m)) return setError("Elige una hora.");
    const at = new Date(due);
    at.setHours(h, m, 0, 0);
    if (at.getTime() > due) at.setDate(at.getDate() - 1);
    void save(at);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" onClick={onClose}>
      <div className="w-full max-w-md rounded-3xl border border-sky-500/60 bg-zinc-950 p-5" onClick={(e) => e.stopPropagation()}>
        <p className="text-lg font-black text-sky-300">¿Cuándo lo quieres mandar a cocina?</p>
        <p className="mt-1 text-sm text-zinc-400">El cliente lo pidió para {scheduledLabel(order.data.scheduledFor!)}.</p>
        <div className="mt-4 space-y-2">
          <button type="button" disabled={saving} onClick={onNow} className="w-full rounded-2xl bg-emerald-500 px-4 py-3 font-black text-black disabled:opacity-50">
            👨‍🍳 Ahora
          </button>
          {before15 > openedAt && (
            <button type="button" disabled={saving} onClick={() => void save(new Date(before15))} className="w-full rounded-2xl border border-sky-500/60 px-4 py-3 font-black text-sky-200 disabled:opacity-50">
              ⏰ 15 min antes ({hhmm(before15)})
            </button>
          )}
          <div className="rounded-2xl border border-zinc-700 p-3">
            <p className="text-sm font-black text-zinc-300">Personalizado</p>
            <div className="mt-2 flex gap-2">
              <input type="time" value={time} onChange={(e) => { setTime(e.target.value); setError(""); }} className="min-w-0 flex-1 rounded-xl border border-zinc-700 bg-black px-3 py-2 text-lg text-white" />
              <button type="button" disabled={saving} onClick={custom} className="rounded-xl bg-sky-500 px-4 py-2 font-black text-black disabled:opacity-50">
                Guardar
              </button>
            </div>
          </div>
        </div>
        {error && <p className="mt-3 text-sm font-bold text-yellow-200">{error}</p>}
        <button type="button" onClick={onClose} className="mt-3 w-full rounded-2xl border border-zinc-700 px-4 py-2 font-black text-zinc-300">
          Cancelar
        </button>
      </div>
    </div>
  );
}

const TYPE_ICON = { Recoger: "🛍️ Recoger", Domicilio: "🛵 Domicilio", Mesa: "🍽️ Mesa" } as const;

function OrderCard({ order, onChanged }: { order: OnlineOrder; onChanged: () => void }) {
  const menu = getDigitalMenu();
  const [eta, setEta] = useState(menu.prepMinutes);
  const [dispatching, setDispatching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  /** Envío a cotizar: lo que cobrará el negocio por llevarlo (se captura antes de aceptar) */
  const [shipFee, setShipFee] = useState("");
  const [copied, setCopied] = useState<{ text: string; ok: boolean } | null>(null);
  const [choosingWhen, setChoosingWhen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editNotice, setEditNotice] = useState("");
  const d = order.data;

  async function copyMessage(text: string) {
    setCopied({ text, ok: await copyText(text) });
  }

  async function editPhone() {
    const value = await askText("Número del cliente (10 dígitos)", { defaultValue: (d.customer.phone || "").replace(/\D/g, "").slice(-10), numeric: true, ok: "Guardar", cancel: "Cancelar" });
    if (value === null) return;
    await run(() => updateOnlineCustomerPhone(order, value));
  }
  const short = order.status === "nuevo" ? onlinePaymentShort(d) : "";
  const problems = order.status === "nuevo" ? [...buildOnlineCart(d).problems, ...(short ? [short] : [])] : [];

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setMessage("");
    try {
      await action();
      onChanged();
      return true;
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "No se pudo.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  /**
   * Cambia el estado y abre WhatsApp con el aviso para el cliente. La ventana
   * se abre en el mismo clic (si no, el navegador la bloquea) y se llena al
   * terminar; si algo falla, se cierra.
   */
  async function step(notice: CustomerNotice, action: () => Promise<unknown>, opts: { eta?: number; reason?: string } = {}, orderForNotice: OnlineOrder = order) {
    // Listo / en camino / entregado con el bot (B-POS → WhatsApp): sin abrir ventana
    const kind = notice === "entregado" ? "entregado" : notice === "listo" ? (orderForNotice.data.type === "Domicilio" ? "camino" : "listo") : null;
    if (menu.whatsappNotify && kind && orderForNotice.data.customer.phone && waMethodFor(kind) === "bot") {
      if (await run(action))
        void sendToCustomer({
          kind,
          phone: orderForNotice.data.customer.phone,
          text: customerNoticeText(orderForNotice, notice, opts),
          vars: { name: orderForNotice.data.customer.name, folio: orderForNotice.folio, business: getBusinessSettings().businessName },
        });
      return;
    }
    const link = menu.whatsappNotify ? customerWhatsappLink(orderForNotice, notice, opts) : "";
    // Navegador: la pestaña se abre en el clic y recibe la liga al terminar; la app se abre al terminar
    const app = Boolean(link) && !whatsappTarget(link);
    const w = link && !app ? window.open("", "_blank") : null;
    const ok = await run(action);
    if (ok && app) openWhatsapp(link);
    else if (ok && w) w.location.href = link;
    else w?.close();
  }

  const quoting = d.type === "Domicilio" && Boolean(d.deliveryQuote);

  async function accept() {
    // Programado: el tiempo estimado es lo que falta para su hora
    const etaUse = d.scheduledFor ? Math.max(5, Math.round((Date.parse(d.scheduledFor) - Date.now()) / 60000)) : eta;
    let fee = 0;
    let noticeOrder = order;
    if (quoting) {
      fee = Number(shipFee.replace(",", "."));
      if (!shipFee.trim() || !Number.isFinite(fee) || fee < 0) {
        alert("Pon el costo de envío (puede ser 0). Mira su ubicación en el mapa para cotizarlo.");
        return;
      }
      noticeOrder = { ...order, data: { ...d, deliveryFee: fee, total: Math.max(0, Number(d.subtotal) + fee - onlineDiscount(d)) } };
    }
    // Desde un celular o tablet (no la caja principal): se acepta y la venta la crea la caja,
    // que tiene el turno y el inventario al día (un celular atrasado regresaba la caja de ayer)
    if (cashOpen() && !isPrimaryDevice()) {
      await step(
        "aceptado",
        async () => {
          await acceptOnlineOrderLater(order, etaUse, getCurrentUser()?.name, quoting ? { deliveryFee: fee } : {});
          setMessage("Aceptado. La caja crea la venta, la manda a cocina e imprime en unos segundos.");
        },
        { eta: etaUse },
        noticeOrder
      );
      return;
    }
    // Caja cerrada (por ejemplo desde el celular): se acepta y la venta se crea al abrir la caja
    if (!cashOpen()) {
      const ok = await ask(
        "La caja está cerrada. ¿Aceptar el pedido de todos modos?\n\nSe le avisa al cliente y queda en preparación. La venta (cocina, comandas, inventario y caja) se crea sola en cuanto abran la caja.",
        { ok: "Sí, aceptar", cancel: "Volver" }
      );
      if (!ok) return;
      await step(
        "aceptado",
        async () => {
          await acceptOnlineOrderLater(order, etaUse, getCurrentUser()?.name, quoting ? { deliveryFee: fee } : {});
        },
        { eta: etaUse },
        noticeOrder
      );
      return;
    }
    await step(
      "aceptado",
      async () => {
        const result = await acceptOnlineOrder(order, etaUse, getCurrentUser()?.name, quoting ? { deliveryFee: fee } : {});
        if (result.printFailed.length) setMessage(`Aceptado. No se imprimió en: ${result.printFailed.join(", ")}. Reimprime desde Historial de pedidos.`);
        if (result.promoProblem) alert(`Se cobró sin la promoción "${d.promo?.name || ""}": ${result.promoProblem}. Avísale al cliente.`);
        // A domicilio: de una vez elegir quién lo lleva
        if (order.data.type === "Domicilio") setDispatching(true);
      },
      { eta: etaUse },
      noticeOrder
    );
  }

  /** Programado que todavía no toca: confirmar y elegir cuándo (ahora, 15 min antes o a una hora) */
  async function sendEarly() {
    const ok = await ask(`Todavía no es hora: este pedido es para ${scheduledLabel(d.scheduledFor!)}. ¿Seguro que quieres mandarlo a cocina?`, { ok: "Sí", cancel: "No" });
    if (ok) setChoosingWhen(true);
  }

  async function reject() {
    const reason = await askText("¿Por qué no puedes tomar el pedido? (se le muestra al cliente)", { defaultValue: "Por ahora no podemos tomar tu pedido. ¡Disculpa!", ok: "Rechazar pedido", cancel: "Volver" });
    if (reason === null) return;
    await step(
      "rechazado",
      async () => {
        const { refundError } = await rejectOnlineOrder(order, reason, getCurrentUser()?.name);
        if (refundError) alert(refundError);
      },
      { reason }
    );
  }

  // Para volver a mandar el aviso del estado actual
  const notice = noticeFor(order.status);
  const resend = notice ? customerWhatsappLink(order, notice) : "";
  const noticeText = notice ? customerNoticeText(order, notice) : "";

  const isNew = order.status === "nuevo" || order.status === "aceptando";
  const later = isNew && scheduledLater(d, menu.scheduling.leadMinutes);
  const phone = whatsappNumber(d.customer.phone);
  const confirmText = later ? scheduledConfirmText(order) : "";
  const confirmLink = confirmText && phone ? whatsappLink(phone, confirmText) : "";
  const chatLink = d.customer.phone ? whatsappLink(`52${d.customer.phone.slice(-10)}`) : "";
  return (
    <div className={`rounded-3xl border p-5 ${isNew ? "border-emerald-400 bg-emerald-500/5" : "border-zinc-800 bg-zinc-950"}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-2xl font-black tracking-widest">{order.folio}</p>
          <p className="text-sm text-zinc-400">
            {d.kiosk ? `🖥️ ${kioskLabel(d)}` : TYPE_ICON[d.type]}
            {d.type === "Mesa" && d.table ? ` ${d.table}` : ""} · {ago(order.created_at)}
          </p>
        </div>
        <p className="text-2xl font-black text-orange-400">{money(d.total)}</p>
      </div>

      {d.scheduledFor && (
        <p className="mt-3 rounded-2xl border border-sky-500/50 bg-sky-500/10 px-3 py-2 text-sm font-black text-sky-300">
          📅 Programado para {scheduledLabel(d.scheduledFor)}
          {later && (
            <span className="block text-xs font-bold text-sky-200/80">
              {d.kitchenAt ? `Se manda solo a cocina a las ${hhmm(kitchenTime(d, menu.scheduling.leadMinutes))}` : `Se manda solo a cocina ${menu.scheduling.leadMinutes} min antes (${hhmm(kitchenTime(d, menu.scheduling.leadMinutes))})`} (con caja abierta).
              <button type="button" onClick={() => setChoosingWhen(true)} className="ml-2 underline">
                Cambiar hora
              </button>
            </span>
          )}
          {!order.account_id && <span className="block text-xs font-bold text-yellow-300">⚠️ Sin cuenta del cliente</span>}
        </p>
      )}
      <div className="mt-3 rounded-2xl bg-black p-3 text-sm">
        <p className="font-black">
          {d.customer.name}
          {d.kiosk ? <span className="ml-2 text-xs font-bold text-zinc-500">🖥️ {d.kiosk.screen}</span> : null}
          {d.kiosk && order.account_id ? <span className="ml-2 text-xs font-bold text-amber-300">⭐ Socio del club</span> : null}
        </p>
        {!d.kiosk && (
          <p className="flex flex-wrap items-center gap-2">
            {d.customer.phone ? (
              <a href={chatLink} target={whatsappTarget(chatLink)} rel="noreferrer" className="text-emerald-400 underline">
                📱 {d.customer.phone}
              </a>
            ) : (
              <span className="text-zinc-500">📱 Sin número</span>
            )}
            <button type="button" disabled={busy} onClick={() => void editPhone()} className="rounded-lg border border-zinc-700 px-2 py-0.5 text-xs font-black text-zinc-300 disabled:opacity-50">
              ✏️ {d.customer.phone ? "Editar" : "Agregar"}
            </button>
            {d.customer.phone && !phone && <span className="text-xs font-bold text-yellow-300">⚠️ No parece un número válido</span>}
          </p>
        )}
        {d.customer.address && <p className="text-zinc-300">📍 {d.customer.address}{d.customer.reference ? ` · ${d.customer.reference}` : ""}</p>}
        {mapsLink(d.customer.location) && (
          <a href={mapsLink(d.customer.location)} target="_blank" rel="noreferrer" className="text-sky-400 underline">
            🗺️ Ver ubicación en el mapa
          </a>
        )}
        {quoting && isNew && (
          <label className="mt-2 block rounded-2xl border border-orange-500/50 bg-orange-500/10 p-3 font-black text-orange-300">
            🚚 Costo de envío $
            <input
              type="number"
              min={0}
              inputMode="decimal"
              value={shipFee}
              onChange={(e) => setShipFee(e.target.value)}
              placeholder="0"
              className="mt-1 w-full rounded-xl border border-zinc-700 bg-black px-3 py-2 text-lg text-white"
            />
            <span className="mt-1 block text-xs font-bold text-orange-200/80">
              El cliente pidió con envío por cotizar: mira el mapa, pon lo que cobrarás y acepta. Se le avisa y su total se actualiza.{paidOnline(d) ? " Ya pagó los productos: el envío se cobra al entregar." : ""}
            </span>
          </label>
        )}
        {quoting && !isNew && <p className="text-zinc-300">🚚 Envío cotizado: {money(d.deliveryFee || 0)}{paidOnline(d) && d.deliveryFee ? " (cobrar al entregar)" : ""}</p>}
        {paidOnline(d) ? (
          <p className="font-black text-emerald-400">✅ Pagado {d.kiosk ? "en la terminal del kiosco" : "con Mercado Pago"} · {money(d.mp?.amount || 0)}</p>
        ) : d.mp?.status === "refunded" ? (
          <p className="font-black text-sky-300">↩️ Pago de Mercado Pago devuelto</p>
        ) : (
          <p className="text-zinc-400">
            Paga con {d.payment}
            {d.cashWith ? ` (trae ${money(d.cashWith)})` : ""}
          </p>
        )}
        {d.note && <p className="mt-1 italic text-yellow-200">“{d.note}”</p>}
      </div>

      <ul className="mt-3 space-y-1 text-sm">
        {d.lines.map((l, i) => (
          <li key={i}>
            <b>{l.unit ? `${qtyText(l.quantity, l.unit)} de` : `${l.quantity} ×`}</b> {l.name} <span className="text-zinc-500">{money(l.unitPrice * l.quantity)}</span>
            {l.summary && <p className="pl-5 text-xs text-zinc-400">{l.summary}</p>}
            {l.comment && <p className="pl-5 text-xs italic text-yellow-200">“{l.comment}”</p>}
          </li>
        ))}
        {d.deliveryFee > 0 && <li className="text-zinc-400">Envío {money(d.deliveryFee)}</li>}
        {d.coupon && <li className="text-emerald-400">🎟️ Cupón {d.coupon.code} -{money(d.coupon.discount)}</li>}
        {d.promo && <li className="text-emerald-400">🎉 {d.promo.name}{d.promo.discount ? ` -${money(d.promo.discount)}` : ""}{d.promo.freeShipping ? " · envío gratis" : ""}</li>}
      </ul>

      {d.edits && d.edits.length > 0 && (
        <ul className="mt-3 space-y-1 rounded-2xl border border-orange-500/40 bg-orange-500/10 p-3 text-xs text-orange-100">
          {d.edits.map((e, i) => (
            <li key={i}>
              ✏️ Se quitó {e.removed.map((x) => `${x.quantity} × ${x.name}`).join(", ")} ({e.reason}){e.by ? ` · ${e.by}` : ""} · total {money(e.totalBefore)} → {money(e.totalAfter)}
            </li>
          ))}
        </ul>
      )}
      {(order.status === "nuevo" || order.status === "aceptado" || order.status === "listo") && (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            const blocked = editBlocked(order);
            if (blocked) setMessage(blocked);
            else setEditing(true);
          }}
          className="mt-3 rounded-xl border border-orange-500/60 px-3 py-1.5 text-xs font-black text-orange-300 disabled:opacity-50"
        >
          ✏️ Modificar pedido
        </button>
      )}
      {problems.length > 0 && (
        <ul className="mt-3 list-disc rounded-2xl border border-yellow-500/40 bg-yellow-500/10 p-3 pl-7 text-xs text-yellow-100">
          {problems.map((p) => <li key={p}>{p}</li>)}
        </ul>
      )}

      {confirmText && (
        <div className="mt-3 flex flex-wrap gap-2">
          {confirmLink && (
            <a href={confirmLink} target={whatsappTarget(confirmLink)} rel="noreferrer" className="inline-block rounded-xl border border-emerald-500/50 px-3 py-1.5 text-xs font-black text-emerald-300">
              📲 Confirmar al cliente por WhatsApp
            </a>
          )}
          <button type="button" onClick={() => void copyMessage(confirmText)} className="rounded-xl border border-zinc-600 px-3 py-1.5 text-xs font-black text-zinc-200">
            📋 Confirmar manual
          </button>
        </div>
      )}
      {isNew && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {!d.scheduledFor && (
          <label className="flex items-center gap-2 text-sm font-bold text-zinc-300">
            Listo en
            <select value={eta} onChange={(e) => setEta(Number(e.target.value))} className="rounded-xl border border-zinc-700 bg-black px-2 py-2">
              {[10, 15, 20, 25, 30, 40, 50, 60, 90].map((m) => <option key={m} value={m}>{m} min</option>)}
            </select>
          </label>
          )}
          <button disabled={busy} onClick={() => void (later ? sendEarly() : accept())} className="flex-1 rounded-2xl bg-emerald-500 px-5 py-3 font-black text-black disabled:opacity-50">
            {busy ? "..." : later ? "👨‍🍳 Mandar a cocina ya" : "✅ Aceptar y mandar a cocina"}
          </button>
          <button disabled={busy} onClick={() => void reject()} className="rounded-2xl border border-red-500/60 px-4 py-3 font-black text-red-300 disabled:opacity-50">
            Rechazar
          </button>
        </div>
      )}
      {order.status === "aceptado" && (
        <div className="mt-4 flex flex-wrap gap-2">
          <span className="rounded-xl bg-zinc-800 px-3 py-2 text-sm font-bold">👨‍🍳 En preparación{order.sale_order_id ? ` · Pedido #${order.sale_order_id}` : ""}</span>
          {d.type === "Domicilio" && (
            <button onClick={() => setDispatching(true)} className="rounded-2xl border border-orange-500 px-4 py-2 font-black text-orange-300">
              🛵 Mandar a repartidor
            </button>
          )}
          <button disabled={busy} onClick={() => void step("listo", () => markOnlineOrder(order, "listo"))} className="rounded-2xl bg-orange-500 px-4 py-2 font-black text-black">
            {d.type === "Domicilio" ? "Salió a entregar" : "Ya está listo"}
          </button>
        </div>
      )}
      {order.status === "listo" && (
        <button disabled={busy} onClick={() => void step("entregado", () => markOnlineOrder(order, "entregado"))} className="mt-4 rounded-2xl border border-zinc-700 px-4 py-2 font-black">
          Marcar entregado
        </button>
      )}
      {waitingSale(order) && (
        <div className="mt-3 rounded-2xl border border-sky-500/50 bg-sky-500/10 p-3 text-sm" data-sale-later>
          <p className="font-black text-sky-200">⏳ Aceptado con la caja cerrada{d.saleLater?.by ? ` por ${d.saleLater.by}` : ""}</p>
          {d.saleLater?.error ? (
            <>
              <p className="mt-1 text-xs font-bold text-red-300">No se pudo crear la venta: {d.saleLater.error}</p>
              <button type="button" disabled={busy} onClick={() => void run(() => retryPendingOnlineSale(order))} className="mt-2 rounded-xl border border-sky-400 px-3 py-1.5 text-xs font-black text-sky-200 disabled:opacity-50">
                🔁 Volver a intentar
              </button>
            </>
          ) : (
            <p className="mt-1 text-xs text-sky-100/80">La venta (comandas, inventario y caja) se crea sola en cuanto abran la caja.</p>
          )}
        </div>
      )}
      {order.status === "rechazado" && <p className="mt-3 text-sm text-red-300">Rechazado: {order.reason}</p>}
      {order.status === "entregado" && <p className="mt-3 text-sm text-zinc-500">Entregado ✅</p>}
      {noticeText && !d.kiosk && (
        <div className="mt-3 flex flex-wrap gap-2">
          {resend && (
            <a href={resend} target={whatsappTarget(resend)} rel="noreferrer" className="inline-block rounded-xl border border-emerald-500/50 px-3 py-1.5 text-xs font-black text-emerald-300 hover:bg-emerald-500/10">
              📲 Avisar al cliente por WhatsApp
            </a>
          )}
          <button type="button" onClick={() => void copyMessage(noticeText)} className="rounded-xl border border-zinc-600 px-3 py-1.5 text-xs font-black text-zinc-200">
            📋 Avisar manual
          </button>
        </div>
      )}
      {copied && <CopiedModal copied={copied} onClose={() => setCopied(null)} />}
      {editing && (
        <EditOrderModal
          order={order}
          onClose={() => setEditing(false)}
          onSaved={(text, printFailed) => {
            setEditing(false);
            setEditNotice(text);
            if (printFailed.length) setMessage(`Modificado. No se imprimió en: ${printFailed.join(", ")}`);
            onChanged();
          }}
        />
      )}
      {editNotice && <EditNoticeModal text={editNotice} phone={phone} onClose={() => setEditNotice("")} />}
      {choosingWhen && d.scheduledFor && (
        <KitchenWhenModal
          order={order}
          onClose={() => setChoosingWhen(false)}
          onNow={() => {
            setChoosingWhen(false);
            void accept();
          }}
          onSaved={() => {
            setChoosingWhen(false);
            onChanged();
          }}
        />
      )}
      {message && <p className="mt-3 text-sm font-bold text-yellow-200">{message}</p>}
      {dispatching && <DispatchModal info={onlineDispatchInfo(order)} saleId={order.sale_order_id || undefined} onClose={() => setDispatching(false)} />}
    </div>
  );
}

export default function PedidosEnLineaPage() {
  const [orders, setOrders] = useState<OnlineOrder[] | null>(null);
  const [error, setError] = useState("");
  const [menuOn, setMenuOn] = useState(true);
  const [open, setOpen] = useState(true);

  const load = useCallback(async () => {
    try {
      setOrders(await listOnlineOrders());
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudieron cargar los pedidos.");
    }
  }, []);

  useEffect(() => {
    const m = getDigitalMenu();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- ajuste del navegador: solo después de montar
    setMenuOn(m.enabled && Boolean(m.slug));
    setOpen(cashOpen());
    void load();
    const timer = setInterval(() => void load(), 10_000);
    const refresh = () => {
      const menu = getDigitalMenu();
      setMenuOn(menu.enabled && Boolean(menu.slug));
      setOpen(cashOpen());
      void load();
    };
    const shift = () => setOpen(cashOpen());
    window.addEventListener(ONLINE_ORDERS_EVENT, refresh);
    window.addEventListener(DIGITAL_MENU_EVENT, refresh);
    window.addEventListener("bpos:shift-updated", shift);
    window.addEventListener("storage", shift);
    return () => {
      clearInterval(timer);
      window.removeEventListener(ONLINE_ORDERS_EVENT, refresh);
      window.removeEventListener(DIGITAL_MENU_EVENT, refresh);
      window.removeEventListener("bpos:shift-updated", shift);
      window.removeEventListener("storage", shift);
    };
  }, [load]);

  const leadMinutes = getDigitalMenu().scheduling.leadMinutes;
  const unpaid = (orders || []).filter((o) => o.status === "nuevo" && awaitingOnlinePayment(o.data));
  const isPending = (o: OnlineOrder) => (o.status === "nuevo" || o.status === "aceptando") && !awaitingOnlinePayment(o.data);
  const programmed = (orders || []).filter((o) => isPending(o) && scheduledLater(o.data, leadMinutes)).sort((a, b) => (a.data.scheduledFor || "").localeCompare(b.data.scheduledFor || ""));
  const fresh = (orders || []).filter((o) => isPending(o) && !scheduledLater(o.data, leadMinutes));
  const preparing = (orders || []).filter((o) => o.status === "aceptado" || o.status === "listo");
  const done = (orders || []).filter((o) => o.status === "entregado" || o.status === "rechazado");

  return (
    <AppShell title="Pedidos en línea" subtitle="Lo que te piden desde tu menú digital, sin comisiones.">
      <div className="space-y-6">
        {!menuOn && (
          <div className="rounded-3xl border border-orange-500/40 bg-orange-500/10 p-5">
            <p className="font-black text-orange-200">Tu menú digital no está publicado.</p>
            <Link href="/configuracion/menu-digital" className="mt-2 inline-block rounded-2xl bg-orange-500 px-4 py-2 font-black text-black">
              Configurar menú digital
            </Link>
          </div>
        )}
        {!open && menuOn && (
          <p className="rounded-3xl border border-sky-500/40 bg-sky-500/10 p-4 text-sm text-sky-100" data-caja-cerrada>
            🔒 <b>La caja está cerrada.</b> Puedes aceptar o rechazar pedidos desde aquí (también desde el celular). La venta de los que aceptes se crea sola al abrir la caja.
          </p>
        )}
        {error && <p className="text-sm text-red-300">{error}</p>}
        {orders === null && !error && <p className="text-zinc-500">Cargando...</p>}

        <ReservationsPanel />

        <div className="grid gap-6 xl:grid-cols-3">
          <section>
            <h2 className="mb-3 text-lg font-black">🔔 Nuevos ({fresh.length})</h2>
            <div className="space-y-4">
              {fresh.map((o) => <OrderCard key={o.id} order={o} onChanged={() => void load()} />)}
              {orders && fresh.length === 0 && <p className="rounded-3xl border border-dashed border-zinc-800 p-6 text-center text-sm text-zinc-500">Sin pedidos nuevos.</p>}
            </div>
            {unpaid.length > 0 && (
              <p className="mt-4 rounded-2xl border border-sky-500/40 bg-sky-500/10 p-3 text-sm text-sky-200">
                ⏳ Pagando con Mercado Pago: {unpaid.map((o) => `${o.folio} (${money(o.data.total)})`).join(", ")}. Aparecen aquí en cuanto se aprueba el pago.
              </p>
            )}
            {programmed.length > 0 && (
              <>
                <h2 className="mb-3 mt-6 text-lg font-black">📅 Programados ({programmed.length})</h2>
                <div className="space-y-4">{programmed.map((o) => <OrderCard key={o.id} order={o} onChanged={() => void load()} />)}</div>
              </>
            )}
          </section>
          <section>
            <h2 className="mb-3 text-lg font-black">👨‍🍳 En preparación ({preparing.length})</h2>
            <div className="space-y-4">{preparing.map((o) => <OrderCard key={o.id} order={o} onChanged={() => void load()} />)}</div>
          </section>
          <section>
            <h2 className="mb-3 text-lg font-black">📋 Terminados hoy ({done.length})</h2>
            <div className="space-y-4">{done.map((o) => <OrderCard key={o.id} order={o} onChanged={() => void load()} />)}</div>
          </section>
        </div>
      </div>
    </AppShell>
  );
}
