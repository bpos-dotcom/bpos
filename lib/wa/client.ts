"use client";
/**
 * Mandar un aviso al cliente desde la caja respetando lo que el dueño eligió
 * en B-POS → WhatsApp para cada tipo de aviso:
 *  - link (de fábrica): se abre WhatsApp con el mensaje escrito, gratis.
 *  - bot: lo manda el bot. Si el cliente no escribió en las últimas 24 horas,
 *    antes pregunta "Este mensaje cuesta aprox. $0.15. ¿Con bot o con link?".
 *
 * Con link la ventana de WhatsApp se abre en el mismo clic (si no, el
 * navegador la bloquea): por eso la decisión se toma con lo guardado aquí y
 * se actualiza en segundo plano.
 */
import { aiFetch } from "@/lib/ai/client";
import { ask, askText, notify } from "@/components/layout/Dialogs";
import { PUSH_SERVER } from "@/lib/push/rules";
import { openWhatsapp, whatsappLink } from "@/lib/whatsapp";
import { money, waMethods, waPhone, type WaKind, type WaMethods } from "@/lib/wa/plan";

const CACHE_KEY = "bpos_wa_methods";
const REFRESH_MS = 5 * 60 * 1000;

type Cache = { connected: boolean; methods: WaMethods; at: number };

function readCache(): Cache {
  try {
    const c = JSON.parse(localStorage.getItem(CACHE_KEY) || "null");
    if (c && typeof c === "object") return { connected: Boolean(c.connected), methods: waMethods(c.methods), at: Number(c.at) || 0 };
  } catch {}
  return { connected: false, methods: waMethods({}), at: 0 };
}

export function saveWaCache(connected: boolean, methods: unknown) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ connected, methods: waMethods(methods), at: Date.now() }));
  } catch {}
}

let refreshing: Promise<void> | null = null;
export function refreshWaMethods(force = false) {
  if (typeof window === "undefined") return Promise.resolve();
  if (!force && Date.now() - readCache().at < REFRESH_MS) return Promise.resolve();
  if (!refreshing)
    refreshing = (async () => {
      try {
        const r = await whatsappApi({ action: "metodos" });
        if (r.success) saveWaCache(Boolean(r.connected), r.methods);
      } catch {
        // sin internet: se queda lo guardado
      }
    })().finally(() => (refreshing = null));
  return refreshing;
}

/** La bandeja avisa a las cajas que ya se leyó algo (para quitar el parpadeo) */
export const WA_REFRESH_EVENT = "bpos:wa-refresh";

/** ¿Hay un número conectado? (lo guardado en este equipo; se actualiza solo) */
export function getWaConnected() {
  void refreshWaMethods();
  return readCache().connected;
}

/** Cómo se manda este tipo de aviso en este equipo */
export function waMethodFor(kind: WaKind): "link" | "bot" {
  const c = readCache();
  void refreshWaMethods();
  return c.connected && c.methods[kind] === "bot" ? "bot" : "link";
}

export async function whatsappApi(body: Record<string, unknown>) {
  const r = await aiFetch(`${PUSH_SERVER}/api/whatsapp`, { method: "POST", body: JSON.stringify(body) });
  const b = (await r.json().catch(() => ({}))) as Record<string, unknown> & { success?: boolean; error?: string };
  if (!r.ok && !b.error) b.error = `Error ${r.status}`;
  return b;
}

export type SendInput = { kind: WaKind; phone: string; text: string; vars?: { name?: string; folio?: string; business?: string; text?: string } };
export type SendOutcome = "link" | "bot" | "cancel" | "blocked";

type NoticeResult = { status: "sent"; cost: number; free: boolean } | { status: "confirm"; cost: number; reason: string } | { status: "link"; reason: string };

/** Abre WhatsApp con el mensaje (en el clic); "blocked" si el navegador no dejó */
function viaLink(phone: string, text: string): SendOutcome {
  return openWhatsapp(whatsappLink(phone, text)) ? "link" : "blocked";
}

/**
 * Manda el aviso como lo eligió el dueño. Con link regresa enseguida (y
 * síncrono para no perder el clic); con bot puede preguntar por el costo.
 */
export function sendToCustomer(input: SendInput): SendOutcome | Promise<SendOutcome> {
  const phone = waPhone(input.phone);
  if (!phone) return "cancel";
  if (waMethodFor(input.kind) === "link") return viaLink(phone, input.text);
  return sendWithBot({ ...input, phone });
}

async function sendWithBot(input: SendInput): Promise<SendOutcome> {
  // Si algo falla, se ofrece mandarlo por link (con un botón: un clic nuevo para que no lo bloquee el navegador)
  const fallback = async (reason: string): Promise<SendOutcome> => {
    const ok = await ask(`${reason}\n\n¿Lo mandas por link? (gratis: se abre WhatsApp y le das enviar)`, { ok: "Abrir WhatsApp", cancel: "No mandar" });
    return ok ? viaLink(input.phone, input.text) : "cancel";
  };
  try {
    let b = await whatsappApi({ action: "enviar", ...input });
    if (!b.success) return fallback(b.error || "El bot no pudo mandarlo.");
    let result = b.result as NoticeResult;
    if (result.status === "confirm") {
      const choice = await askText(`💬 ${result.reason}\n\nCon el bot, Meta cobra aprox. ${money(result.cost)} por este mensaje (a tu tarjeta en Meta). Por link es gratis: se abre WhatsApp y alguien le da enviar.`, {
        choices: [
          { value: "bot", label: `🤖 Con bot (${money(result.cost)})`, hint: "Se manda solo" },
          { value: "link", label: "🔗 Con link (gratis)", hint: "Se abre WhatsApp" },
        ],
        defaultValue: "link",
        ok: "Mandar",
      });
      if (choice === "link") return viaLink(input.phone, input.text);
      if (choice !== "bot") return "cancel";
      b = await whatsappApi({ action: "enviar", ...input, confirm: true });
      if (!b.success) return fallback(b.error || "El bot no pudo mandarlo.");
      result = b.result as NoticeResult;
    }
    if (result.status === "link") return fallback(result.reason);
    if (result.status === "sent") {
      notify(result.free ? "✅ El bot ya le mandó el mensaje (gratis)." : `✅ El bot ya le mandó el mensaje (aprox. ${money(result.cost)}).`);
      return "bot";
    }
    return "cancel";
  } catch {
    return fallback("Sin conexión con el bot.");
  }
}
