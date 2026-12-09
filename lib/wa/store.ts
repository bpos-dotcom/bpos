/**
 * Datos del bot de WhatsApp en la nube (tablas wa_* de nube/tables.ts),
 * siempre con la llave del servidor. El token y el secreto de Meta se
 * guardan cifrados (la misma llave que las claves de IA).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { decryptKey } from "@/lib/ai/settings";
import { monthKey, type WaCategory } from "@/lib/wa/plan";

export type WaAccount = {
  business_id: string;
  phone_number_id: string;
  waba_id: string;
  display_phone: string;
  verify_token: string;
  token_cipher: string;
  token_hint: string;
  secret_cipher: string;
  bot_enabled: boolean;
  instructions: string;
  methods: Record<string, unknown> | null;
  templates: Record<string, unknown> | null;
  /** Se puede contestar desde la bandeja de B-POS (sale por la API) */
  allow_reply: boolean;
  /** Tope de gasto con Meta al mes, en pesos (0 = no gastar nada) */
  spend_cap: number;
  /** Fotos del menú físico (JPG públicos) que el bot manda cuando piden el menú */
  menu_photos: string[] | null;
  last_webhook_at: string | null;
  created_at: string;
  updated_at: string;
};

export type WaContact = {
  business_id: string;
  phone: string;
  profile_name: string;
  name: string;
  order_type: string;
  address: string;
  maps_url: string;
  lat: number | null;
  lng: number | null;
  orders: number;
  needs_review: boolean;
  review_note: string;
  bot_paused: boolean;
  human_until: string | null;
  last_text: string;
  unread: number;
  last_inbound_id: string;
  last_inbound_at: string | null;
  last_outbound_at: string | null;
  created_at: string;
  updated_at: string;
};

export type WaMessage = {
  id: string;
  business_id: string;
  phone: string;
  direction: "in" | "out";
  /** cliente · bot · tu (desde la app del celular) · bpos (aviso desde la caja) */
  sender: "cliente" | "bot" | "tu" | "bpos";
  kind: string;
  text: string;
  media_id: string;
  media_type: string;
  status: string;
  category: string;
  cost: number;
  created_at: string;
};

const fail = (what: string, e: { message?: string } | null) => {
  if (e) throw new Error(`${what}: ${e.message || "error de la nube"}`);
};

export async function accountByBusiness(db: SupabaseClient, businessId: string) {
  const { data, error } = await db.from("wa_accounts").select("*").eq("business_id", businessId).maybeSingle();
  fail("Cuenta de WhatsApp", error);
  return (data as WaAccount | null) ?? null;
}

export async function accountByPhoneId(db: SupabaseClient, phoneNumberId: string) {
  const { data, error } = await db.from("wa_accounts").select("*").eq("phone_number_id", phoneNumberId).maybeSingle();
  fail("Cuenta de WhatsApp", error);
  return (data as WaAccount | null) ?? null;
}

export async function accountByVerifyToken(db: SupabaseClient, token: string) {
  if (!token) return null;
  const { data } = await db.from("wa_accounts").select("business_id, verify_token").eq("verify_token", token).maybeSingle();
  return (data as Pick<WaAccount, "business_id" | "verify_token"> | null) ?? null;
}

export const accountToken = (a: Pick<WaAccount, "token_cipher">) => (a.token_cipher ? decryptKey(a.token_cipher) : "");
export const accountSecret = (a: Pick<WaAccount, "secret_cipher">) => (a.secret_cipher ? decryptKey(a.secret_cipher) : "");

export async function updateAccount(db: SupabaseClient, businessId: string, patch: Partial<WaAccount>) {
  const { error } = await db
    .from("wa_accounts")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("business_id", businessId);
  fail("Guardar WhatsApp", error);
}

// ------------------------------------------------------------ contactos

export async function getContact(db: SupabaseClient, businessId: string, phone: string) {
  const { data } = await db.from("wa_contacts").select("*").eq("business_id", businessId).eq("phone", phone).maybeSingle();
  return (data as WaContact | null) ?? null;
}

export async function saveContact(db: SupabaseClient, businessId: string, phone: string, patch: Partial<WaContact>) {
  const now = new Date().toISOString();
  const current = await getContact(db, businessId, phone);
  const row = { ...(current || { created_at: now }), ...patch, business_id: businessId, phone, updated_at: now };
  const { data, error } = await db.from("wa_contacts").upsert(row, { onConflict: "business_id,phone" }).select("*").single();
  fail("Guardar contacto", error);
  return data as WaContact;
}

export async function listContacts(db: SupabaseClient, businessId: string, limit = 300) {
  const { data, error } = await db.from("wa_contacts").select("*").eq("business_id", businessId).order("updated_at", { ascending: false }).limit(limit);
  fail("Contactos", error);
  return (data as WaContact[]) || [];
}

// ------------------------------------------------------------ mensajes

/** false si ya estaba (Meta repite el aviso cuando tarda la respuesta) */
export async function addMessage(db: SupabaseClient, m: Omit<WaMessage, "created_at" | "status" | "category" | "cost" | "kind" | "media_id" | "media_type"> & Partial<WaMessage>) {
  const id = m.id || `bpos-${crypto.randomUUID()}`;
  const { data: found } = await db.from("wa_messages").select("id").eq("id", id).maybeSingle();
  if (found) return false;
  const { error } = await db.from("wa_messages").insert({ kind: "text", status: "", category: "", cost: 0, created_at: new Date().toISOString(), ...m, id });
  fail("Guardar mensaje", error);
  return true;
}

export async function messagesOf(db: SupabaseClient, businessId: string, phone: string, limit = 40) {
  const { data, error } = await db.from("wa_messages").select("*").eq("business_id", businessId).eq("phone", phone).order("created_at", { ascending: false }).limit(limit);
  fail("Mensajes", error);
  return ((data as WaMessage[]) || []).reverse();
}

export async function updateMessage(db: SupabaseClient, id: string, patch: Partial<WaMessage>) {
  await db.from("wa_messages").update(patch).eq("id", id);
}

// ------------------------------------------------------------ gasto del mes

export type WaUsage = { service: number; utility: number; marketing: number; cost: number };

export async function getUsage(db: SupabaseClient, businessId: string, month = monthKey()): Promise<WaUsage> {
  const { data } = await db.from("wa_usage").select("service, utility, marketing, cost").eq("business_id", businessId).eq("month", month).maybeSingle();
  const d = (data || {}) as Partial<WaUsage>;
  return { service: Number(d.service) || 0, utility: Number(d.utility) || 0, marketing: Number(d.marketing) || 0, cost: Number(d.cost) || 0 };
}

export async function addUsage(db: SupabaseClient, businessId: string, category: WaCategory, cost: number, month = monthKey()) {
  const u = await getUsage(db, businessId, month);
  u[category] += 1;
  u.cost = Math.round((u.cost + cost) * 100) / 100;
  const { error } = await db.from("wa_usage").upsert({ business_id: businessId, month, ...u, updated_at: new Date().toISOString() }, { onConflict: "business_id,month" });
  fail("Gasto de WhatsApp", error);
  return u;
}

/** ¿Cabe este gasto en el tope del mes? (respuestas gratis siempre caben) */
export async function withinCap(db: SupabaseClient, account: Pick<WaAccount, "business_id" | "spend_cap">, cost: number) {
  if (!(cost > 0)) return true;
  const cap = Number(account.spend_cap);
  const limit = Number.isFinite(cap) ? cap : 100;
  return (await getUsage(db, account.business_id)).cost + cost <= limit + 1e-9;
}

export const CAP_REASON = "Ya llegaste al tope de gasto con Meta de este mes (B-POS → WhatsApp → Avisos). Mándalo por link: es gratis.";
