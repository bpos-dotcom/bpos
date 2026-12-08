"use client";
/**
 * "Avisar entregado": cada pedido que se manda al repartidor lleva al final
 * una liga única (bpos.com.mx/entregado/<negocio>/<código>). El repartidor
 * le pica al entregar y se abre una página negra con el logo que dice
 * "¡Gracias por avisar!"; la caja recibe el aviso y, si el pedido se cobra
 * al entregar (efectivo, en espera), dice cuánto tiene que traer.
 *
 * El código se arma aquí (para que el mensaje salga en el mismo clic) y se
 * registra en la nube después; si no hay internet se reintenta luego.
 */
import { aiFetch } from "@/lib/ai/client";
import { getDigitalMenu } from "@/lib/digital-menu";
import { PUSH_SERVER } from "@/lib/push/rules";
import { deliveryMapsUrl, type DispatchInfo, type Driver } from "@/lib/drivers";

const QUEUE_KEY = "bpos_delivered_queue";
const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
export const DELIVERED_EVENT = "bpos:delivered";

export type DeliveredLink = {
  code: string;
  slug: string;
  title: string;
  saleId: string;
  customer: string;
  driver: string;
  amount: number;
  collect: boolean;
  method: string;
  /** Google Maps de la entrega (botón "Ver ubicación de entrega" de la página) */
  dest?: string;
};

export type DeliveredNotice = DeliveredLink & { deliveredAt: string };

/** Nombre del negocio para la liga: el del menú digital o "negocio" */
export function deliveredSlug() {
  return getDigitalMenu().slug || "negocio";
}

/** "1234-k7x9q2": el folio y 6 letras al azar (nadie puede adivinar la de otro pedido) */
export function deliveredCode(folio: string, random: (n: number) => number = (n) => crypto.getRandomValues(new Uint32Array(1))[0] % n) {
  const clean = String(folio || "").replace(/[^0-9a-z]/gi, "").slice(-8).toLowerCase() || "p";
  let tail = "";
  for (let i = 0; i < 6; i++) tail += ALPHABET[random(ALPHABET.length)];
  return `${clean}-${tail}`;
}

export const deliveredUrl = (slug: string, code: string) => `${PUSH_SERVER}/entregado/${encodeURIComponent(slug)}/${code}`;

function queue(): DeliveredLink[] {
  try {
    const q = JSON.parse(localStorage.getItem(QUEUE_KEY) || "[]");
    return Array.isArray(q) ? q.slice(-50) : [];
  } catch {
    return [];
  }
}

async function register(link: DeliveredLink) {
  const r = await aiFetch(`${PUSH_SERVER}/api/entregado`, { method: "POST", body: JSON.stringify({ action: "crear", ...link }) });
  if (!r.ok) throw new Error(String(r.status));
}

/** Manda a la nube las ligas que no se pudieron registrar */
export async function flushDelivered() {
  const pending = queue();
  if (!pending.length) return;
  const left: DeliveredLink[] = [];
  for (const link of pending) {
    try {
      await register(link);
    } catch {
      left.push(link);
    }
  }
  localStorage.setItem(QUEUE_KEY, JSON.stringify(left));
}

/**
 * Agrega la liga "Avisar entregado" al pedido del repartidor y la registra.
 * Regresa el pedido con `deliveredUrl` (el mensaje la pone al final).
 */
export function withDeliveredLink(info: DispatchInfo, opts: { saleId?: number | string; driver?: Driver | null }): DispatchInfo {
  try {
    const folio = info.title.replace(/^.*?#\s*/, "").replace(/^Folio\s*/i, "");
    const code = deliveredCode(folio);
    const slug = deliveredSlug();
    const p = info.payment;
    const link: DeliveredLink = {
      code,
      slug,
      title: info.title,
      saleId: opts.saleId === undefined ? "" : String(opts.saleId),
      customer: info.customer.name || "",
      driver: opts.driver?.name || "",
      amount: p.paid ? 0 : Number(p.amount) || 0,
      collect: !p.paid,
      method: p.method || "",
      dest: deliveryMapsUrl(info.customer),
    };
    localStorage.setItem(QUEUE_KEY, JSON.stringify([...queue(), link]));
    void flushDelivered().catch(() => undefined);
    return { ...info, deliveredUrl: deliveredUrl(slug, code) };
  } catch {
    return info;
  }
}

// ------------------------------------------------------------ avisos que ya llegaron

const SEEN_KEY = "bpos_delivered_seen";

export function seenDelivered(): string[] {
  try {
    const s = JSON.parse(localStorage.getItem(SEEN_KEY) || "[]");
    return Array.isArray(s) ? s : [];
  } catch {
    return [];
  }
}

export function markDeliveredSeen(code: string) {
  localStorage.setItem(SEEN_KEY, JSON.stringify([...seenDelivered().filter((c) => c !== code), code].slice(-200)));
}

/** Entregas de las últimas 12 horas (por si la caja estaba apagada cuando llegó el aviso) */
export async function recentDelivered(): Promise<DeliveredNotice[]> {
  const r = await aiFetch(`${PUSH_SERVER}/api/entregado`, { method: "POST", body: JSON.stringify({ action: "pendientes" }) });
  const b = await r.json().catch(() => ({}));
  return r.ok && Array.isArray(b.items) ? (b.items as DeliveredNotice[]) : [];
}

/** Anota en la venta que ya se entregó (Historial de pedidos) */
export function markSaleDelivered(saleId: string, at: string) {
  if (!saleId) return;
  try {
    const orders = JSON.parse(localStorage.getItem("bpos_orders") || "[]") as { id: number; deliveredAt?: string }[];
    let changed = false;
    const next = orders.map((o) => {
      if (String(o.id) !== saleId || o.deliveredAt) return o;
      changed = true;
      return { ...o, deliveredAt: at };
    });
    if (!changed) return;
    localStorage.setItem("bpos_orders", JSON.stringify(next));
    window.dispatchEvent(new Event("bpos:orders-updated"));
  } catch {}
}
