import { after, NextResponse, type NextRequest } from "next/server";
import { adminDb } from "@/lib/ai/settings";
import { handleIncoming } from "@/lib/wa/bot";
import { parseWebhook, validSignature } from "@/lib/wa/meta";
import { aiAllowed, botAiConfig, makeThink, notifyCajas } from "@/lib/wa/server";
import { accountByPhoneId, accountByVerifyToken, accountSecret, updateAccount } from "@/lib/wa/store";

/**
 * Webhook de la API oficial de WhatsApp (Meta). Una sola dirección para
 * todos los negocios: https://www.bpos.com.mx/api/whatsapp/webhook
 *  GET  → Meta revisa la dirección con el "token de verificación" que B-POS
 *         le da a cada negocio (B-POS → WhatsApp).
 *  POST → mensajes, respuestas desde la app y estados. Se revisa la firma con
 *         el secreto de la app de cada negocio, se contesta 200 enseguida y
 *         el bot trabaja después (Meta reintenta si se tarda).
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: NextRequest) {
  const p = request.nextUrl.searchParams;
  if (p.get("hub.mode") !== "subscribe") return new NextResponse("B-POS · WhatsApp", { status: 200 });
  const found = await accountByVerifyToken(adminDb(), p.get("hub.verify_token") || "").catch(() => null);
  if (!found) return new NextResponse("Token de verificación incorrecto", { status: 403 });
  return new NextResponse(p.get("hub.challenge") || "", { status: 200, headers: { "content-type": "text/plain" } });
}

export async function POST(request: NextRequest) {
  const raw = await request.text();
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
  const db = adminDb();
  const signature = request.headers.get("x-hub-signature-256");
  const jobs: (() => Promise<void>)[] = [];
  let valid = 0;
  for (const incoming of parseWebhook(body)) {
    const account = await accountByPhoneId(db, incoming.phoneNumberId).catch(() => null);
    if (!account) continue;
    if (!validSignature(accountSecret(account), raw, signature)) {
      console.error("[B-POS] WhatsApp: firma inválida para", incoming.phoneNumberId);
      continue;
    }
    valid++;
    jobs.push(async () => {
      await updateAccount(db, account.business_id, { last_webhook_at: new Date().toISOString() }).catch(() => undefined);
      const wantsAi = account.bot_enabled && incoming.messages.length > 0;
      const cfg = wantsAi && (await aiAllowed(db, account.business_id)) ? await botAiConfig() : null;
      const result = await handleIncoming(account, incoming, {
        db,
        think: cfg ? makeThink(db, account.business_id, cfg) : null,
        notify: notifyCajas,
      });
      // Mensaje nuevo: tono y parpadeo en las cajas (más suave si el bot ya contestó)
      if (incoming.messages.length) await notifyCajas(account.business_id, "mensaje", { count: incoming.messages.length, botReplied: result.replies.length > 0 });
    });
  }
  // Sin cuenta conocida o con firma mala no se hace nada, pero se contesta 200 para que Meta no insista
  if (!valid) return NextResponse.json({ ok: true, ignored: true });
  after(async () => {
    for (const job of jobs) {
      try {
        await job();
      } catch (e) {
        console.error("[B-POS] WhatsApp webhook:", e instanceof Error ? e.message : e);
      }
    }
  });
  return NextResponse.json({ ok: true });
}
