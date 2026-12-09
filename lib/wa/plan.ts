/**
 * Bot de WhatsApp (API oficial de Meta): reglas que usan la caja y el
 * servidor por igual.
 *
 * Cada aviso al cliente se manda de una de dos formas (el dueño elige por
 * tipo de aviso en B-POS → WhatsApp):
 *  - "link": se abre WhatsApp con el mensaje escrito y alguien le da enviar.
 *    Lo manda una persona desde su app: Meta no lo cobra nunca.
 *  - "bot": lo manda el bot solo por la API. Si el cliente escribió en las
 *    últimas 24 horas es una respuesta (gratis las primeras 1,000 del mes);
 *    si no, Meta exige una plantilla aprobada y la cobra.
 *
 * Precios aproximados de Meta para México (oct 2026, en pesos); Meta cobra
 * en dólares y los cambia seguido: son para avisar, no para facturar.
 */

/** Dirección del webhook para Meta (la misma para todos los negocios) */
export const WEBHOOK_URL = "https://www.bpos.com.mx/api/whatsapp/webhook";

export type WaKind = "listo" | "camino" | "entregado" | "ticket" | "club" | "menu" | "campana";
export type WaMethod = "link" | "bot";
export type WaCategory = "service" | "utility" | "marketing";

export const WA_KINDS: { id: WaKind; label: string; hint: string; category: Exclude<WaCategory, "service"> }[] = [
  { id: "listo", label: "✅ Ya está listo", hint: "Pedidos para recoger", category: "utility" },
  { id: "camino", label: "🛵 Ya va en camino", hint: "Pedidos a domicilio", category: "utility" },
  { id: "entregado", label: "📦 Entregado · ¿cómo te fue?", hint: "Gracias por tu pedido", category: "utility" },
  { id: "ticket", label: "🧾 Su ticket", hint: "El detalle del pedido", category: "utility" },
  { id: "club", label: "⭐ Invitación al club", hint: "Para que se una al club", category: "marketing" },
  { id: "menu", label: "📲 Menú en línea", hint: "Para que pida directo", category: "marketing" },
  { id: "campana", label: "📣 Te extrañamos y promociones", hint: "Desde Clientes", category: "marketing" },
];

export const WA_KIND_IDS = WA_KINDS.map((k) => k.id);

/** Pesos por mensaje (aprox.) */
export const WA_PRICES: Record<WaCategory, number> = { service: 0.15, utility: 0.15, marketing: 0.73 };
/** Respuestas gratis al mes por número (desde el 1 de octubre de 2026) */
export const WA_FREE_SERVICE = 1000;
export const WA_WINDOW_MS = 24 * 60 * 60 * 1000;

export type WaMethods = Record<WaKind, WaMethod>;

/** De fábrica todo por link: gratis siempre */
export function waMethods(raw: unknown): WaMethods {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return Object.fromEntries(WA_KIND_IDS.map((k) => [k, o[k] === "bot" ? "bot" : "link"])) as WaMethods;
}

/** ¿El cliente escribió en las últimas 24 horas? (la "ventana" de Meta) */
export function inWindow(lastInbound: string | null | undefined, now = Date.now()) {
  const t = lastInbound ? Date.parse(lastInbound) : NaN;
  return Number.isFinite(t) && now - t < WA_WINDOW_MS && t <= now + 60_000;
}

/** Cuánto cuesta una respuesta dentro de la ventana según las que van en el mes */
export function serviceCost(usedThisMonth: number) {
  return usedThisMonth >= WA_FREE_SERVICE ? WA_PRICES.service : 0;
}

export const kindCategory = (kind: WaKind) => WA_KINDS.find((k) => k.id === kind)?.category || "marketing";

export const money = (n: number) => `$${(Number(n) || 0).toFixed(2)}`;

/** "2026-12" en hora de México */
export function monthKey(now = new Date()) {
  const mx = new Date(now.toLocaleString("en-US", { timeZone: "America/Mexico_City" }));
  return `${mx.getFullYear()}-${String(mx.getMonth() + 1).padStart(2, "0")}`;
}

/** Solo dígitos con lada de país (52 + 10 para México); "" si no sirve */
export function waPhone(raw: string) {
  const d = String(raw || "").replace(/\D/g, "");
  if (d.length === 10) return `52${d}`;
  if (d.length === 13 && d.startsWith("521")) return `52${d.slice(3)}`;
  if (d.length >= 11 && d.length <= 15) return d;
  return "";
}

// ------------------------------------------------------------ plantillas de Meta (fuera de las 24 horas)

export type WaTemplate = { name: string; kind: WaKind | "general"; category: "UTILITY" | "MARKETING"; body: string; example: string[] };

/**
 * Las plantillas que B-POS da de alta en Meta al conectar el número. Meta no
 * deja mandar texto libre fuera de las 24 horas: solo estas, ya aprobadas.
 * {{1}} nombre, {{2}} folio o texto, {{3}} negocio.
 */
export const WA_TEMPLATES: WaTemplate[] = [
  { name: "bpos_pedido_listo", kind: "listo", category: "UTILITY", body: "Hola {{1}}, tu pedido {{2}} de {{3}} ya está listo. ¡Te esperamos!", example: ["Martín", "#000026", "Burger Planet"] },
  { name: "bpos_pedido_en_camino", kind: "camino", category: "UTILITY", body: "Hola {{1}}, tu pedido {{2}} de {{3}} ya va en camino. ¡Gracias por tu compra!", example: ["Martín", "#000026", "Burger Planet"] },
  { name: "bpos_pedido_entregado", kind: "entregado", category: "UTILITY", body: "Hola {{1}}, tu pedido {{2}} de {{3}} fue entregado. ¡Esperamos que lo disfrutes!", example: ["Martín", "#000026", "Burger Planet"] },
  { name: "bpos_ticket", kind: "ticket", category: "UTILITY", body: "Hola {{1}}, este es el detalle de tu pedido: {{2}}. Gracias por comprar en {{3}}, ¡te esperamos pronto!", example: ["Martín", "2 x Hamburguesa clásica - $258.00 · Total $258.00", "Burger Planet"] },
  { name: "bpos_mensaje", kind: "general", category: "MARKETING", body: "Hola {{1}}, te compartimos este aviso: {{2}} Saludos de parte de todo el equipo de {{3}}. Si tienes alguna duda, responde a este mensaje y con gusto te ayudamos.", example: ["Martín", "hoy tenemos 2x1 en hamburguesas de 6 a 9 pm.", "Burger Planet"] },
];

export function templateFor(kind: WaKind) {
  return WA_TEMPLATES.find((t) => t.kind === kind) || WA_TEMPLATES.find((t) => t.kind === "general")!;
}

/** Meta no acepta saltos de línea, tabuladores ni más de 4 espacios en un valor */
export function templateValue(text: string, max = 900) {
  return String(text || "")
    .replace(/\*/g, "")
    .replace(/[\r\n\t]+/g, " · ")
    .replace(/ {2,}/g, " ")
    .replace(/( · )+/g, " · ")
    .trim()
    .slice(0, max) || "-";
}

export type WaTemplateState = Record<string, { status: string; at?: string; reason?: string }>;

export function templateApproved(states: unknown, name: string) {
  const s = states && typeof states === "object" ? (states as WaTemplateState)[name] : null;
  return String(s?.status || "").toUpperCase() === "APPROVED";
}

/** Máximo de fotos del menú que manda el bot (WhatsApp las junta en un álbum) */
export const MENU_PHOTOS_MAX = 6;

/** Las fotos del menú guardadas: solo direcciones https, sin repetir, máximo MENU_PHOTOS_MAX */
export function menuPhotos(value: unknown): string[] {
  const list = Array.isArray(value) ? value : typeof value === "string" ? (() => { try { return JSON.parse(value); } catch { return []; } })() : [];
  if (!Array.isArray(list)) return [];
  return [...new Set(list.filter((u): u is string => typeof u === "string" && /^https:\/\/\S{8,500}$/.test(u)))].slice(0, MENU_PHOTOS_MAX);
}
