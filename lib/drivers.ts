"use client";
/**
 * Reparto: repartidores del negocio (Configuración → Reparto) y el mensaje
 * de WhatsApp que se les manda con cada pedido a domicilio: qué lleva, el
 * total, si ya está pagado o cuánto cobrar, y la dirección con su liga de
 * Google Maps. Se manda gratis abriendo WhatsApp con el mensaje listo.
 */
import { getBusinessSettings } from "@/lib/business-settings";
import { whatsappNumber } from "@/lib/digital-menu";
import { renderDriverTemplate } from "@/lib/driver-template";
import { whatsappLink } from "@/lib/whatsapp";

export type Driver = { id: string; name: string; phone: string; active: boolean };

export const DRIVERS_KEY = "bpos_drivers";
export const DRIVERS_EVENT = "bpos:drivers-updated";

export function getDrivers(): Driver[] {
  try {
    const list = JSON.parse(localStorage.getItem(DRIVERS_KEY) || "[]");
    return Array.isArray(list)
      ? list
          .filter((d) => d && typeof d.id === "string")
          .map((d) => ({ id: d.id, name: String(d.name || "").slice(0, 40), phone: String(d.phone || "").replace(/\D/g, "").slice(0, 13), active: d.active !== false }))
      : [];
  } catch {
    return [];
  }
}

export function saveDrivers(list: Driver[]) {
  localStorage.setItem(DRIVERS_KEY, JSON.stringify(list));
  window.dispatchEvent(new Event(DRIVERS_EVENT));
}

export type DispatchInfo = {
  /** "Pedido #12" o "Folio 73A8" */
  title: string;
  businessName: string;
  /** Dirección del negocio (Configuración): el repartidor ve dónde recoger */
  businessAddress?: string;
  /** Liga de Google Maps del negocio; sin ella, la de Configuración → Reparto o la búsqueda por dirección */
  businessMapsUrl?: string;
  customer: { name: string; phone: string; address: string; reference?: string; mapsUrl?: string };
  lines: { quantity: number; name: string; detail?: string }[];
  total: number;
  /** Cómo quedó el pago */
  payment: { paid: true; method: string } | { paid: false; method: string; amount: number; cashWith?: number };
  note?: string;
  /** Liga "Avisar entregado" de este pedido (lib/delivered.ts) */
  deliveredUrl?: string;
  /** Formato del mensaje (lib/driver-template.ts); sin él, el de Configuración → Reparto */
  template?: string;
};

const money = (n: number) => `$${Number(n || 0).toFixed(2)}`;

/** Búsqueda de Google Maps de una dirección (con el nombre del negocio, para que caiga en su pin) */
export const mapsSearch = (...parts: string[]) => {
  const q = parts.map((p) => p.trim()).filter(Boolean).join(", ");
  return q ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}` : "";
};

/** Dónde se entrega: la ubicación que mandó el cliente o la búsqueda de su dirección */
export const deliveryMapsUrl = (c: DispatchInfo["customer"]) => {
  const address = (c.address || "").trim();
  if (c.mapsUrl) return c.mapsUrl;
  // A veces la dirección ya es la liga de Google Maps que mandó el cliente
  if (/^https?:\/\/\S+$/i.test(address)) return address;
  return address ? mapsSearch(address) : "";
};

export function driverMessage(info: DispatchInfo) {
  const p = info.payment;
  const pay = p.paid
    ? `✅ *YA PAGADO* (${p.method}). No cobres nada.`
    : `💵 *COBRAR ${money(p.amount)}* en ${p.method.toLowerCase()}${p.cashWith && p.cashWith > p.amount ? ` · paga con ${money(p.cashWith)}, lleva *${money(p.cashWith - p.amount)} de cambio*` : ""}`;
  const address = info.businessAddress?.trim() || "";
  // Formato del dueño (Configuración → Reparto) o el de B-POS
  const template = info.template ?? getBusinessSettings().driverTemplate;
  // La liga que el dueño pegó (Configuración → Reparto) o la búsqueda por la dirección
  const shopMaps = (info.businessMapsUrl ?? getBusinessSettings().businessMapsUrl) || (address ? mapsSearch(info.businessName, address) : "");
  return renderDriverTemplate(template, {
    pedido: info.title,
    negocio: info.businessName,
    productos: info.lines.map((l) => `• ${l.quantity} × ${l.name}${l.detail ? ` (${l.detail})` : ""}`).join("\n"),
    total: money(info.total),
    cobro: pay,
    // Algunos repartidores no saben dónde recoger
    ubicacion_negocio: shopMaps,
    direccion_negocio: address,
    cliente: info.customer.name || "",
    telefono: info.customer.phone || "",
    direccion: info.customer.address || "Sin dirección",
    referencia: info.customer.reference || "",
    mapa_cliente: info.customer.mapsUrl || "",
    nota: info.note || "",
    // WhatsApp pinta las ligas de azul: el repartidor solo le pica al entregar
    liga_entregado: info.deliveredUrl || "",
  });
}

type DispatchItem = { quantity: number; name: string; comment?: string; parts?: { name: string }[]; modifiers?: { name: string; extra?: unknown }[] };

/** Renglones del pedido para el repartidor (con sus partes, opciones y comentario) */
export const dispatchLines = (items: DispatchItem[]) =>
  items.map((i) => ({
    quantity: i.quantity,
    name: i.name,
    detail: [...(i.parts || []).map((p) => p.name), ...(i.modifiers || []).filter((m) => !m.extra).map((m) => m.name), i.comment].filter(Boolean).join(" · ") || undefined,
  }));

/** Pedido ya guardado (Historial) → datos para reenviarlo al repartidor */
export function savedOrderDispatchInfo(
  order: { items: DispatchItem[]; total: number; pendingPayment?: boolean; details: { customerName?: string; customerPhone?: string; customerAddress?: string; paymentMethod?: string } },
  opts: { folio: string; businessName: string; businessAddress: string },
): DispatchInfo {
  const d = order.details;
  const method = d.paymentMethod || "Efectivo";
  return {
    title: `Pedido #${opts.folio}`,
    businessName: opts.businessName,
    businessAddress: opts.businessAddress,
    customer: { name: d.customerName || "", phone: d.customerPhone || "", address: d.customerAddress || "" },
    lines: dispatchLines(order.items || []),
    total: order.total,
    payment: order.pendingPayment ? { paid: false, method, amount: order.total } : { paid: true, method },
  };
}

/** Liga de WhatsApp al repartidor con el mensaje listo ("" si su número no es válido). */
export function driverWhatsappLink(driver: Driver, info: DispatchInfo) {
  const number = whatsappNumber(driver.phone);
  return number ? whatsappLink(number, driverMessage(info)) : "";
}

/** Anota en la venta quién la llevó (para saber cuánto repartió cada uno). */
export function assignDriverToSale(saleId: number, driver: Driver) {
  try {
    const orders = JSON.parse(localStorage.getItem("bpos_orders") || "[]") as { id: number }[];
    const next = orders.map((o) => (Number(o.id) === Number(saleId) ? { ...o, driver: { id: driver.id, name: driver.name, at: new Date().toISOString() } } : o));
    localStorage.setItem("bpos_orders", JSON.stringify(next));
    window.dispatchEvent(new Event("bpos:orders-updated"));
  } catch {}
}
