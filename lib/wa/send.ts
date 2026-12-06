/**
 * Mandar un aviso al cliente con el bot (método "bot" de B-POS → WhatsApp).
 *
 *  - Dentro de las 24 horas desde el último mensaje del cliente: se manda el
 *    texto tal cual; cuenta como respuesta (gratis las primeras 1,000 del mes).
 *  - Fuera de las 24 horas: Meta solo deja mandar una plantilla aprobada y la
 *    cobra. Sin `confirm` no se manda: se regresa cuánto costaría para que la
 *    caja pregunte "¿Con bot ($0.15) o con link (gratis)?".
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { markRead, sendTemplate, sendText } from "@/lib/wa/meta";
import { inWindow, serviceCost, templateApproved, templateFor, waPhone, WA_PRICES, type WaCategory, type WaKind } from "@/lib/wa/plan";
import { accountToken, addMessage, addUsage, CAP_REASON, getContact, getUsage, saveContact, withinCap, type WaAccount } from "@/lib/wa/store";

export type NoticeInput = {
  phone: string;
  kind: WaKind;
  /** El mensaje completo (el mismo que iría por link) */
  text: string;
  /** Para la plantilla si está fuera de las 24 horas */
  vars?: { name?: string; folio?: string; business?: string; text?: string };
  /** Ya aceptó el costo */
  confirm?: boolean;
};

export type NoticeResult =
  | { status: "sent"; cost: number; category: WaCategory; free: boolean }
  | { status: "confirm"; cost: number; category: WaCategory; reason: string }
  | { status: "link"; reason: string };

/** La plantilla ya dice "Hola {nombre}": se quita el saludo del texto para no repetirlo */
export function stripGreeting(text: string) {
  return text.replace(/^\s*[¡!]?\s*(hola|buen[oa]s(\s+(días|tardes|noches))?|qué tal)\b[^,!.\n]{0,40}[,!.]\s*/i, "").trim() || text.trim();
}

export async function sendNotice(db: SupabaseClient, account: WaAccount, input: NoticeInput, opts: { fetcher?: typeof fetch; now?: number } = {}): Promise<NoticeResult> {
  const phone = waPhone(input.phone);
  if (!phone) return { status: "link", reason: "El número del cliente no es válido." };
  const token = accountToken(account);
  if (!token) return { status: "link", reason: "WhatsApp no está conectado." };
  const b = account.business_id;
  const contact = await getContact(db, b, phone);
  const now = opts.now ?? Date.now();
  const at = new Date(now).toISOString();
  const text = input.text.trim().slice(0, 4000);

  if (inWindow(contact?.last_inbound_at, now)) {
    const cost = serviceCost((await getUsage(db, b)).service);
    if (!(await withinCap(db, account, cost))) return { status: "link", reason: CAP_REASON };
    const sent = await sendText(token, account.phone_number_id, phone, text, opts.fetcher);
    await addMessage(db, { id: sent.id, business_id: b, phone, direction: "out", sender: "bpos", kind: input.kind, text, category: "service", cost, created_at: at });
    await addUsage(db, b, "service", cost);
    await saveContact(db, b, phone, { last_outbound_at: at, last_text: text.slice(0, 200) });
    return { status: "sent", cost, category: "service", free: cost === 0 };
  }

  const template = templateFor(input.kind);
  if (!templateApproved(account.templates, template.name)) {
    return { status: "link", reason: "El cliente no te ha escrito en las últimas 24 horas y la plantilla de Meta para este aviso todavía no está aprobada. Mándalo por link (gratis)." };
  }
  const category: WaCategory = template.category === "UTILITY" ? "utility" : "marketing";
  const cost = WA_PRICES[category];
  if (!(await withinCap(db, account, cost))) return { status: "link", reason: CAP_REASON };
  if (!input.confirm) {
    return { status: "confirm", cost, category, reason: "Este cliente no te ha escrito en las últimas 24 horas." };
  }
  const v = input.vars || {};
  const name = (v.name || contact?.name || contact?.profile_name || "").trim().split(/\s+/)[0] || "cliente";
  const business = v.business || "nuestro restaurante";
  const middle = template.kind === "general" || template.kind === "ticket" ? stripGreeting(v.text || text) : v.folio ? `#${v.folio.replace(/^#/, "")}` : "";
  const sent = await sendTemplate(token, account.phone_number_id, phone, template, [name, middle || "-", business], opts.fetcher);
  await addMessage(db, { id: sent.id, business_id: b, phone, direction: "out", sender: "bpos", kind: input.kind, text, category, cost, created_at: at });
  await addUsage(db, b, category, cost);
  await saveContact(db, b, phone, { last_outbound_at: at, last_text: text.slice(0, 200) });
  return { status: "sent", cost, category, free: false };
}

/**
 * Contestar desde la bandeja de B-POS (sale por la API). Solo si el dueño lo
 * permitió, dentro de las 24 horas (Meta no deja texto libre fuera) y sin
 * pasar el tope de gasto. Cuenta como "ya lo atendí".
 */
export async function replyFromInbox(db: SupabaseClient, account: WaAccount, phoneRaw: string, body: string, opts: { fetcher?: typeof fetch; now?: number } = {}): Promise<NoticeResult> {
  if (!account.allow_reply) return { status: "link", reason: "Contestar desde B-POS está apagado (B-POS → WhatsApp → Bot). Contesta desde tu WhatsApp." };
  const phone = waPhone(phoneRaw);
  const text = body.trim().slice(0, 4000);
  if (!phone || !text) return { status: "link", reason: "Escribe el mensaje." };
  const token = accountToken(account);
  if (!token) return { status: "link", reason: "WhatsApp no está conectado." };
  const b = account.business_id;
  const contact = await getContact(db, b, phone);
  const now = opts.now ?? Date.now();
  if (!inWindow(contact?.last_inbound_at, now)) return { status: "link", reason: "Este cliente no te ha escrito en las últimas 24 horas: Meta no deja mandarle texto libre desde B-POS. Contéstale desde tu WhatsApp (gratis)." };
  const cost = serviceCost((await getUsage(db, b)).service);
  if (!(await withinCap(db, account, cost))) return { status: "link", reason: CAP_REASON };
  const sent = await sendText(token, account.phone_number_id, phone, text, opts.fetcher);
  const at = new Date(now).toISOString();
  await addMessage(db, { id: sent.id, business_id: b, phone, direction: "out", sender: "bpos", kind: "text", text, category: "service", cost, created_at: at });
  await addUsage(db, b, "service", cost);
  // Una persona lo está atendiendo: el bot se calla un rato y queda como leído
  await saveContact(db, b, phone, { last_outbound_at: at, last_text: text.slice(0, 200), unread: 0, human_until: new Date(now + 30 * 60 * 1000).toISOString() });
  if (contact?.last_inbound_id) await markRead(token, account.phone_number_id, contact.last_inbound_id, opts.fetcher);
  return { status: "sent", cost, category: "service", free: cost === 0 };
}
