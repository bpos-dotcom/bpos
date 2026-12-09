/**
 * Piezas del servidor para el bot de WhatsApp: si el negocio puede usar IA
 * (plan Max y presupuesto del mes), la IA que contesta, cobrarla y avisar a
 * las cajas por tiempo real.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { SUPABASE_URL } from "@/lib/supabase/client";
import { aiCost, generateJson, type AiUsage } from "@/lib/ai/engine";
import { getAiConfig, type AiConfig } from "@/lib/ai/settings";
import { BotAnswer, type BotThink } from "@/lib/wa/bot";

const monthStart = () => new Date().toISOString().slice(0, 7) + "-01";

/** ¿El negocio tiene plan Max activo y le queda presupuesto de IA este mes? */
export async function aiAllowed(db: SupabaseClient, businessId: string) {
  const { data: b } = await db.from("businesses").select("plan, plan_status, trial_ends_at, ai_budget_usd").eq("id", businessId).maybeSingle();
  if (!b) return false;
  const active = b.plan_status === "active" || (b.plan_status === "trial" && Date.parse(String(b.trial_ends_at)) > Date.now());
  if (!active || b.plan !== "max") return false;
  const budget = b.ai_budget_usd === null || b.ai_budget_usd === undefined ? 5 : Number(b.ai_budget_usd);
  const { data: u } = await db.from("ai_usage").select("cost_usd").eq("business_id", businessId).eq("month", monthStart()).maybeSingle();
  return Number(u?.cost_usd || 0) < budget;
}

export async function chargeAiUsd(db: SupabaseClient, businessId: string, cost: number) {
  if (!(cost > 0)) return;
  const month = monthStart();
  const { data: u } = await db.from("ai_usage").select("cost_usd, requests").eq("business_id", businessId).eq("month", month).maybeSingle();
  await db.from("ai_usage").upsert(
    { business_id: businessId, month, cost_usd: Number(u?.cost_usd || 0) + cost, requests: Number(u?.requests || 0) + 1, updated_at: new Date().toISOString() },
    { onConflict: "business_id,month" }
  );
}

/**
 * Configuración de IA del bot: la del Asesor (clave del administrador). Con
 * Claude se usa Haiku: rápido y económico para platicar.
 */
export async function botAiConfig(): Promise<AiConfig | null> {
  const cfg = await getAiConfig("asesor");
  if (!cfg) return null;
  return cfg.provider === "anthropic" ? { ...cfg, model: "claude-haiku-5-5", priceIn: 1, priceOut: 5 } : cfg;
}

/** La IA que contesta (y suma lo que costó al presupuesto del negocio) */
export function makeThink(db: SupabaseClient, businessId: string, cfg: AiConfig): BotThink {
  return async ({ system, history, image }) => {
    const transcript = history.map((t) => `${t.role === "user" ? "Cliente" : "Restaurante"}: ${t.text}`).join("\n");
    const r = await generateJson(cfg, {
      system,
      parts: [
        { type: "text", text: `Conversación de WhatsApp hasta ahora:\n${transcript}\n\nContesta al último mensaje del cliente.${image ? " En su último mensaje mandó la foto que va adjunta." : ""}` },
        ...(image ? [{ type: "image" as const, mediaType: image.mediaType, data: image.data }] : []),
      ],
      schema: BotAnswer,
      maxTokens: 1200,
      effort: "low",
    });
    await chargeAiUsd(db, businessId, aiCost(cfg, r.usage as AiUsage));
    return r.data;
  };
}

/** Aviso a las cajas del negocio: canal "wa-<negocio>" */
export async function notifyCajas(businessId: string, event: string, payload: Record<string, unknown>) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) return;
  try {
    await fetch(`${SUPABASE_URL}/realtime/v1/api/broadcast`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: key, Authorization: `Bearer ${key}` },
      body: JSON.stringify({ messages: [{ topic: `wa-${businessId}`, event, payload }] }),
    });
  } catch {
    // la caja también revisa cada rato
  }
}
