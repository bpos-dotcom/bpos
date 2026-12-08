import type { NextRequest } from "next/server";
import { aiPreflight, aiReply, aiSession } from "@/lib/ai/cloud";
import { adminDb } from "@/lib/ai/settings";
import { notifyCajas } from "@/lib/wa/server";

/**
 * "Avisar entregado" (lib/delivered.ts):
 *   crear { code, slug, title, saleId, customer, driver, amount, collect, method }  (sesión del negocio)
 *   marcar { code }      → lo usa la página del repartidor (sin sesión): marca y avisa a la caja
 *   ver { code }         → logo, nombre y ubicación de entrega para la página (sin marcar)
 *   pendientes           → entregas de las últimas 12 horas (sesión del negocio)
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function OPTIONS(request: NextRequest) {
  return aiPreflight(request);
}

type Link = {
  code: string;
  business_id: string;
  slug: string;
  title: string;
  sale_id: string;
  customer: string;
  driver: string;
  amount: number;
  collect: boolean;
  method: string;
  created_at: string;
  delivered_at: string | null;
  dest?: string;
};

/** Solo ligas https (Google Maps de la entrega) */
const mapsUrl = (v: unknown) => {
  const s = text(v, 500);
  return /^https:\/\/\S+$/i.test(s) ? s : "";
};

const CODE = /^[0-9a-z]{1,8}-[a-z0-9]{6}$/;
const text = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);

const toNotice = (l: Link) => ({
  code: l.code,
  slug: l.slug,
  title: l.title,
  saleId: l.sale_id,
  customer: l.customer,
  driver: l.driver,
  amount: Number(l.amount) || 0,
  collect: Boolean(l.collect),
  method: l.method,
  deliveredAt: l.delivered_at,
});

/** Nombre y logo del negocio para la página negra */
async function brand(businessId: string) {
  const db = adminDb();
  const { data: s } = await db.from("sync_records").select("data").eq("business_id", businessId).eq("scope", "business").eq("collection", "bpos_business_settings").eq("deleted", false).limit(1).maybeSingle();
  const d = ((s as { data?: Record<string, unknown> } | null)?.data || {}) as Record<string, unknown>;
  const { data: b } = await db.from("businesses").select("name").eq("id", businessId).maybeSingle();
  return { name: String(d.businessName || b?.name || ""), logo: typeof d.brandLogo === "string" ? d.brandLogo : "" };
}

export async function POST(request: NextRequest) {
  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return aiReply(request, { success: false, error: "Petición inválida." }, 400);
  }
  const action = String(body.action || "");
  const db = adminDb();

  try {
    if (action === "marcar" || action === "ver") {
      const code = text(body.code, 20).toLowerCase();
      if (!CODE.test(code)) return aiReply(request, { success: false, error: "Liga inválida." }, 404);
      const { data } = await db.from("bpos_delivery_links").select("*").eq("code", code).maybeSingle();
      const link = data as Link | null;
      if (!link) return aiReply(request, { success: false, error: "No encontramos este pedido. Avísale al restaurante por WhatsApp." }, 404);
      const already = Boolean(link.delivered_at);
      if (action === "marcar" && !already) {
        const at = new Date().toISOString();
        await db.from("bpos_delivery_links").update({ delivered_at: at }).eq("code", code).is("delivered_at", null);
        link.delivered_at = at;
        await notifyCajas(link.business_id, "entregado", toNotice(link));
      }
      return aiReply(request, { success: true, already, title: link.title, deliveredAt: link.delivered_at, dest: link.dest || "", business: await brand(link.business_id) });
    }

    const session = await aiSession(request, false);
    if ("error" in session) return session.error;

    if (action === "crear") {
      const code = text(body.code, 20).toLowerCase();
      if (!CODE.test(code)) return aiReply(request, { success: false, error: "Código inválido." }, 400);
      const row = {
        code,
        business_id: session.businessId,
        slug: text(body.slug, 60),
        title: text(body.title, 60),
        sale_id: text(body.saleId, 40),
        customer: text(body.customer, 80),
        driver: text(body.driver, 40),
        amount: Math.max(0, Math.min(1_000_000, Number(body.amount) || 0)),
        collect: body.collect === true,
        method: text(body.method, 40),
        dest: mapsUrl(body.dest),
        created_at: new Date().toISOString(),
      };
      const { data: found } = await db.from("bpos_delivery_links").select("business_id").eq("code", code).maybeSingle();
      if (found && found.business_id !== session.businessId) return aiReply(request, { success: false, error: "Código repetido." }, 409);
      if (!found) {
        const { error } = await db.from("bpos_delivery_links").insert(row);
        if (error) throw new Error(error.message);
      }
      return aiReply(request, { success: true });
    }

    if (action === "pendientes") {
      const since = new Date(Date.now() - 12 * 60 * 60 * 1000).toISOString();
      const { data, error } = await db.from("bpos_delivery_links").select("*").eq("business_id", session.businessId).gt("delivered_at", since).order("delivered_at", { ascending: false }).limit(50);
      if (error) throw new Error(error.message);
      return aiReply(request, { success: true, items: ((data as Link[]) || []).map(toNotice) });
    }

    return aiReply(request, { success: false, error: "Acción desconocida." }, 400);
  } catch (e) {
    return aiReply(request, { success: false, error: e instanceof Error ? e.message : "No se pudo." }, 500);
  }
}
