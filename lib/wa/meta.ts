/**
 * API oficial de WhatsApp (Meta Cloud API): mandar mensajes y plantillas,
 * dar de alta las plantillas, revisar la firma de los avisos (webhook) y
 * leer lo que llega. Solo en el servidor: el token del negocio nunca sale de aquí.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { templateValue, WA_TEMPLATES, type WaTemplate } from "@/lib/wa/plan";

export const GRAPH = "https://graph.facebook.com/v23.0";
export const TEMPLATE_LANGUAGE = "es_MX";

export class MetaError extends Error {
  constructor(
    message: string,
    public status = 502,
    public code = 0
  ) {
    super(message);
  }
}

type GraphError = { error?: { message?: string; code?: number; error_subcode?: number; error_user_msg?: string } };

function friendly(status: number, json: GraphError) {
  const e = json.error || {};
  const code = Number(e.code) || 0;
  if (status === 401 || code === 190) return new MetaError("El token de Meta no es válido o ya venció. Pega uno nuevo (permanente) en B-POS → WhatsApp.", 401, code);
  if (code === 131047 || code === 131026) return new MetaError("El cliente no te ha escrito en las últimas 24 horas: Meta solo deja mandar una plantilla aprobada.", 422, code);
  if (code === 132001) return new MetaError("La plantilla todavía no está aprobada por Meta.", 422, code);
  if (code === 131030) return new MetaError("Ese número no está en la lista de prueba de Meta.", 422, code);
  if (code === 100) return new MetaError(`Meta no aceptó los datos: ${e.error_user_msg || e.message || "revisa el identificador del número"}`, 400, code);
  return new MetaError(`Meta (${status}): ${e.error_user_msg || e.message || "error desconocido"}`, status >= 500 ? 502 : status, code);
}

type Fetcher = typeof fetch;

export async function graph<T = Record<string, unknown>>(token: string, path: string, init: { method?: string; body?: unknown } = {}, fetcher: Fetcher = fetch): Promise<T> {
  const res = await fetcher(`${GRAPH}/${path.replace(/^\//, "")}`, {
    method: init.method || (init.body ? "POST" : "GET"),
    headers: { Authorization: `Bearer ${token}`, ...(init.body ? { "Content-Type": "application/json" } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const json = (await res.json().catch(() => ({}))) as T & GraphError;
  if (!res.ok || (json as GraphError).error) throw friendly(res.status, json);
  return json;
}

export type SendResult = { id: string };

export async function sendText(token: string, phoneNumberId: string, to: string, text: string, fetcher?: Fetcher): Promise<SendResult> {
  const r = await graph<{ messages?: { id: string }[] }>(
    token,
    `${phoneNumberId}/messages`,
    { body: { messaging_product: "whatsapp", recipient_type: "individual", to, type: "text", text: { body: text.slice(0, 4096), preview_url: true } } },
    fetcher
  );
  return { id: r.messages?.[0]?.id || "" };
}

/** Una foto por su dirección pública (JPG o PNG), con texto opcional abajo */
export async function sendImage(token: string, phoneNumberId: string, to: string, link: string, caption = "", fetcher?: Fetcher): Promise<SendResult> {
  const r = await graph<{ messages?: { id: string }[] }>(
    token,
    `${phoneNumberId}/messages`,
    { body: { messaging_product: "whatsapp", recipient_type: "individual", to, type: "image", image: { link, ...(caption ? { caption: caption.slice(0, 1024) } : {}) } } },
    fetcher
  );
  return { id: r.messages?.[0]?.id || "" };
}

export async function sendTemplate(token: string, phoneNumberId: string, to: string, template: WaTemplate, values: string[], fetcher?: Fetcher): Promise<SendResult> {
  const r = await graph<{ messages?: { id: string }[] }>(
    token,
    `${phoneNumberId}/messages`,
    {
      body: {
        messaging_product: "whatsapp",
        to,
        type: "template",
        template: {
          name: template.name,
          language: { code: TEMPLATE_LANGUAGE },
          components: [{ type: "body", parameters: values.map((v) => ({ type: "text", text: templateValue(v) })) }],
        },
      },
    },
    fetcher
  );
  return { id: r.messages?.[0]?.id || "" };
}

/** Palomitas azules al mensaje del cliente (no importa si falla) */
export async function markRead(token: string, phoneNumberId: string, messageId: string, fetcher?: Fetcher) {
  try {
    await graph(token, `${phoneNumberId}/messages`, { body: { messaging_product: "whatsapp", status: "read", message_id: messageId } }, fetcher);
  } catch {
    // solo es la palomita
  }
}

/** Número que se ve y nombre verificado (para revisar que los datos están bien) */
export async function phoneInfo(token: string, phoneNumberId: string, fetcher?: Fetcher) {
  const r = await graph<{ display_phone_number?: string; verified_name?: string }>(token, `${phoneNumberId}?fields=display_phone_number,verified_name`, {}, fetcher);
  return { display: r.display_phone_number || "", name: r.verified_name || "" };
}

/** Que la app de Meta reciba los avisos de esta cuenta (si no, no llega nada al webhook) */
export async function subscribeApp(token: string, wabaId: string, fetcher?: Fetcher) {
  await graph(token, `${wabaId}/subscribed_apps`, { method: "POST", body: {} }, fetcher);
}

// ------------------------------------------------------------ "Conectar con Facebook" (coexistencia)

/**
 * El código que regresa la ventanita de Facebook (dura 5 minutos) se cambia
 * por el token del negocio. Se hace solo en el servidor: lleva la clave
 * secreta de la app.
 */
export async function exchangeCode(appId: string, appSecret: string, code: string, fetcher: Fetcher = fetch) {
  const q = new URLSearchParams({ client_id: appId, client_secret: appSecret, code });
  const res = await fetcher(`${GRAPH}/oauth/access_token?${q}`);
  const json = (await res.json().catch(() => ({}))) as { access_token?: string } & GraphError;
  if (!res.ok || json.error || !json.access_token) {
    const e = json.error || {};
    throw new MetaError(`Meta no aceptó la conexión: ${String(e.error_user_msg || e.message || "vuelve a intentarlo").replace(/\.+$/, "")}. Revisa el identificador de la app y la clave secreta.`, 400, Number(e.code) || 0);
  }
  return json.access_token;
}

/** El número de la cuenta de WhatsApp Business (si la ventanita no lo mandó) */
export async function firstPhoneNumber(token: string, wabaId: string, fetcher?: Fetcher) {
  const r = await graph<{ data?: { id: string; display_phone_number?: string }[] }>(token, `${wabaId}/phone_numbers?fields=id,display_phone_number`, {}, fetcher);
  return r.data?.[0]?.id || "";
}

/** Coexistencia: pide a Meta los contactos y la plática de la app (una sola vez, dentro de 24 horas) */
export async function syncBusinessApp(token: string, phoneNumberId: string, kind: "smb_app_state_sync" | "history", fetcher?: Fetcher) {
  await graph(token, `${phoneNumberId}/smb_app_data`, { method: "POST", body: { messaging_product: "whatsapp", sync_type: kind } }, fetcher);
}

/** Da de alta las plantillas que falten; regresa el estado de cada una */
export async function ensureTemplates(token: string, wabaId: string, fetcher?: Fetcher) {
  const existing = await listTemplates(token, wabaId, fetcher);
  const states: Record<string, { status: string; at: string; reason?: string }> = {};
  const now = new Date().toISOString();
  for (const t of WA_TEMPLATES) {
    const found = existing[t.name];
    if (found) {
      states[t.name] = { status: found.status, at: now, ...(found.reason ? { reason: found.reason } : {}) };
      continue;
    }
    try {
      const r = await graph<{ status?: string }>(
        token,
        `${wabaId}/message_templates`,
        {
          body: {
            name: t.name,
            language: TEMPLATE_LANGUAGE,
            category: t.category,
            components: [{ type: "BODY", text: t.body, example: { body_text: [t.example] } }],
          },
        },
        fetcher
      );
      states[t.name] = { status: r.status || "PENDING", at: now };
    } catch (e) {
      states[t.name] = { status: "ERROR", at: now, reason: e instanceof Error ? e.message : "No se pudo" };
    }
  }
  return states;
}

export async function listTemplates(token: string, wabaId: string, fetcher?: Fetcher) {
  const r = await graph<{ data?: { name: string; status: string; language?: string; rejected_reason?: string }[] }>(token, `${wabaId}/message_templates?fields=name,status,language,rejected_reason&limit=200`, {}, fetcher);
  const out: Record<string, { status: string; reason?: string }> = {};
  for (const t of r.data || []) {
    if (t.language && t.language !== TEMPLATE_LANGUAGE) continue;
    out[t.name] = { status: t.status, ...(t.rejected_reason && t.rejected_reason !== "NONE" ? { reason: t.rejected_reason } : {}) };
  }
  return out;
}

// ------------------------------------------------------------ avisos que manda Meta (webhook)

/** X-Hub-Signature-256 = "sha256=" + HMAC del cuerpo con el secreto de la app */
export function validSignature(appSecret: string, rawBody: string, header: string | null) {
  if (!appSecret || !header?.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody, "utf8").digest();
  const given = Buffer.from(header.slice(7), "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export type Incoming = {
  phoneNumberId: string;
  /** Mensajes del cliente */
  messages: { id: string; from: string; name: string; at: string; type: string; text: string; location?: { lat: number; lng: number; label: string }; media?: { id: string; mime: string } }[];
  /** Lo que el negocio contestó desde su app (coexistencia) */
  echoes: { id: string; to: string; at: string; text: string }[];
  /** Entregado / leído / falló, con lo que Meta cobró */
  statuses: { id: string; to: string; status: string; billable: boolean | null; category: string; error: string }[];
};

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
const iso = (ts: unknown) => {
  const n = Number(ts);
  return Number.isFinite(n) && n > 0 ? new Date(n * 1000).toISOString() : new Date().toISOString();
};

const MEDIA = ["image", "audio", "video", "document", "sticker"];

/** Texto que se puede leer de cada tipo de mensaje */
function messageText(m: Obj): string {
  const type = str(m.type);
  if (type === "text") return str(obj(m.text).body);
  if (type === "button") return str(obj(m.button).text);
  if (type === "interactive") {
    const i = obj(m.interactive);
    return str(obj(i.button_reply).title) || str(obj(i.list_reply).title);
  }
  if (type === "location") {
    const l = obj(m.location);
    return ["📍 Ubicación", str(l.name), str(l.address)].filter(Boolean).join(" · ");
  }
  if (["image", "video", "document", "sticker"].includes(type)) return `[${type === "image" ? "Foto" : type === "video" ? "Video" : type === "document" ? "Archivo" : "Sticker"}] ${str(obj(m[type]).caption)}`.trim();
  if (type === "audio") return "[Nota de voz]";
  if (type === "reaction") return `[Reacción ${str(obj(m.reaction).emoji)}]`;
  if (type === "contacts") return "[Contacto]";
  return `[${type || "mensaje"}]`;
}

/** Junta lo que trae un aviso de Meta, por número del negocio */
export function parseWebhook(body: unknown): Incoming[] {
  const out = new Map<string, Incoming>();
  for (const entry of arr(obj(body).entry)) {
    for (const change of arr(obj(entry).changes)) {
      const c = obj(change);
      const value = obj(c.value);
      const id = str(obj(value.metadata).phone_number_id);
      if (!id) continue;
      if (!out.has(id)) out.set(id, { phoneNumberId: id, messages: [], echoes: [], statuses: [] });
      const bucket = out.get(id)!;
      const names = new Map(arr(value.contacts).map((x) => [str(obj(x).wa_id), str(obj(obj(x).profile).name)]));
      if (c.field === "messages" || !c.field) {
        for (const raw of arr(value.messages)) {
          const m = obj(raw);
          const from = str(m.from);
          if (!from || !str(m.id)) continue;
          const l = obj(m.location);
          bucket.messages.push({
            id: str(m.id),
            from,
            name: names.get(from) || "",
            at: iso(m.timestamp),
            type: str(m.type),
            text: messageText(m).slice(0, 4000),
            ...(MEDIA.includes(str(m.type)) && str(obj(m[str(m.type)]).id) ? { media: { id: str(obj(m[str(m.type)]).id), mime: str(obj(m[str(m.type)]).mime_type) } } : {}),
            ...(str(m.type) === "location" && Number.isFinite(Number(l.latitude)) ? { location: { lat: Number(l.latitude), lng: Number(l.longitude), label: [str(l.name), str(l.address)].filter(Boolean).join(", ") } } : {}),
          });
        }
        for (const raw of arr(value.statuses)) {
          const s = obj(raw);
          const pricing = obj(s.pricing);
          bucket.statuses.push({
            id: str(s.id),
            to: str(s.recipient_id),
            status: str(s.status),
            billable: typeof pricing.billable === "boolean" ? pricing.billable : null,
            category: str(pricing.category),
            error: str(obj(arr(s.errors)[0]).title) || str(obj(arr(s.errors)[0]).message),
          });
        }
      }
      if (c.field === "smb_message_echoes") {
        for (const raw of arr(value.message_echoes)) {
          const m = obj(raw);
          if (!str(m.to)) continue;
          bucket.echoes.push({ id: str(m.id), to: str(m.to), at: iso(m.timestamp), text: messageText(m).slice(0, 4000) });
        }
      }
    }
  }
  return [...out.values()];
}

/** Liga de Google Maps de un punto */
export const mapsUrl = (lat: number, lng: number) => `https://www.google.com/maps?q=${lat.toFixed(6)},${lng.toFixed(6)}`;

/** Una liga de Google Maps escrita en el mensaje (la de compartir ubicación) */
export function findMapsLink(text: string) {
  const m = String(text || "").match(/https?:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps|(?:www\.)?google\.[a-z.]+\/maps|maps\.google\.[a-z.]+)\S*/i);
  return m ? m[0].replace(/[).,]+$/, "") : "";
}

/** Coordenadas dentro de una liga larga de Maps (?q=lat,lng o @lat,lng) */
export function coordsFromMaps(url: string): { lat: number; lng: number } | null {
  const m = url.match(/[?&](?:q|query|ll)=(-?\d{1,2}\.\d+),\s*(-?\d{1,3}\.\d+)/) || url.match(/@(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)/);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}

/** Baja una foto, nota de voz o archivo que mandó el cliente (Meta la guarda unos días) */
export async function downloadMedia(token: string, mediaId: string, fetcher: Fetcher = fetch, maxBytes = 8 * 1024 * 1024) {
  const info = await graph<{ url?: string; mime_type?: string; file_size?: number }>(token, mediaId, {}, fetcher);
  if (!info.url) throw new MetaError("Meta ya no tiene este archivo.", 404);
  if (Number(info.file_size) > maxBytes) throw new MetaError("El archivo es muy grande para verlo aquí; ábrelo en tu WhatsApp.", 413);
  const res = await fetcher(info.url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new MetaError("No se pudo bajar el archivo de Meta.", 502);
  const data = new Uint8Array(await res.arrayBuffer());
  if (data.byteLength > maxBytes) throw new MetaError("El archivo es muy grande para verlo aquí; ábrelo en tu WhatsApp.", 413);
  return { mime: info.mime_type || res.headers.get("content-type") || "application/octet-stream", data };
}
