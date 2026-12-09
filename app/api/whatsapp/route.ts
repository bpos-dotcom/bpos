import type { NextRequest } from "next/server";
import { randomBytes } from "node:crypto";
import { aiPreflight, aiReply, aiSession } from "@/lib/ai/cloud";
import { adminDb, encryptKey, keyHint } from "@/lib/ai/settings";
import { downloadMedia, ensureTemplates, exchangeCode, firstPhoneNumber, MetaError, phoneInfo, subscribeApp, syncBusinessApp } from "@/lib/wa/meta";
import { menuPhotos, waMethods, waPhone, WA_KIND_IDS, WEBHOOK_URL, type WaKind } from "@/lib/wa/plan";
import { replyFromInbox, sendNotice } from "@/lib/wa/send";
import { aiAllowed } from "@/lib/wa/server";
import { isClubMember } from "@/lib/wa/bot";
import { accountByBusiness, accountSecret, accountToken, getContact, getUsage, listContacts, messagesOf, saveContact, updateAccount, type WaAccount } from "@/lib/wa/store";

/**
 * B-POS → WhatsApp (con la sesión del negocio):
 *   estado                         → conexión, ajustes, plantillas y gasto del mes
 *   conectar { phoneNumberId, wabaId, token, appSecret }
 *   coexistencia { appId, code, wabaId, phoneNumberId?, appSecret? } → "Conectar con Facebook"
 *   guardar { botEnabled, instructions, menuPhotos, methods }
 *   plantillas                     → da de alta las que falten y trae su estado
 *   desconectar
 *   contactos / mensajes { phone } / contacto { phone, ... }
 *   enviar { phone, kind, text, vars, confirm } → aviso al cliente con el bot
 *   responder { phone, text }      → contestar desde la bandeja (si el dueño lo permitió)
 *   leido { phone } / noleidos / media { id }
 * El token y el secreto de Meta solo se guardan cifrados; nunca se regresan.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export function OPTIONS(request: NextRequest) {
  return aiPreflight(request);
}

const pendingId = (businessId: string) => `pendiente-${businessId}`;
const isConnected = (a: WaAccount | null) => Boolean(a && a.token_cipher && !a.phone_number_id.startsWith("pendiente-"));

function publicAccount(a: WaAccount) {
  return {
    connected: isConnected(a),
    phoneNumberId: isConnected(a) ? a.phone_number_id : "",
    wabaId: a.waba_id,
    displayPhone: a.display_phone,
    tokenHint: a.token_hint,
    hasSecret: Boolean(a.secret_cipher),
    verifyToken: a.verify_token,
    botEnabled: Boolean(a.bot_enabled),
    allowReply: Boolean(a.allow_reply),
    spendCap: Number.isFinite(Number(a.spend_cap)) ? Number(a.spend_cap) : 100,
    instructions: a.instructions || "",
    menuPhotos: menuPhotos(a.menu_photos),
    methods: waMethods(a.methods),
    templates: a.templates || {},
    lastWebhookAt: a.last_webhook_at,
  };
}

/** La cuenta del negocio; si no existe se crea con su token de verificación (para el webhook) */
async function ensureAccount(businessId: string) {
  const db = adminDb();
  const found = await accountByBusiness(db, businessId);
  if (found) return found;
  const now = new Date().toISOString();
  const { data, error } = await db
    .from("wa_accounts")
    .insert({ business_id: businessId, phone_number_id: pendingId(businessId), verify_token: `bpos-${randomBytes(12).toString("hex")}`, methods: {}, templates: {}, created_at: now, updated_at: now })
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return data as WaAccount;
}

const text = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);

export async function POST(request: NextRequest) {
  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return aiReply(request, { success: false, error: "Petición inválida." }, 400);
  }
  const session = await aiSession(request, false);
  if ("error" in session) return session.error;
  const businessId = session.businessId;
  const db = adminDb();
  const action = String(body.action || "");

  try {
    let account = await ensureAccount(businessId);

    if (action === "estado" || action === "metodos") {
      const base = { success: true, account: publicAccount(account), webhookUrl: WEBHOOK_URL };
      if (action === "metodos") return aiReply(request, { success: true, connected: isConnected(account), methods: waMethods(account.methods) });
      return aiReply(request, { ...base, usage: await getUsage(db, businessId), ai: await aiAllowed(db, businessId) });
    }

    // Guarda la conexión (token pegado a mano o el que regresa "Conectar con Facebook")
    const connect = async (phoneNumberId: string, wabaId: string, token: string, appSecret: string) => {
      const { data: taken } = await db.from("wa_accounts").select("business_id").eq("phone_number_id", phoneNumberId).maybeSingle();
      if (taken && taken.business_id !== businessId) return { error: "Ese número ya está conectado a otro negocio de B-POS." };
      const info = await phoneInfo(token, phoneNumberId);
      await subscribeApp(token, wabaId);
      const templates = await ensureTemplates(token, wabaId).catch(() => ({}));
      await updateAccount(db, businessId, {
        phone_number_id: phoneNumberId,
        waba_id: wabaId,
        display_phone: info.display,
        token_cipher: encryptKey(token),
        token_hint: keyHint(token),
        ...(appSecret ? { secret_cipher: encryptKey(appSecret) } : {}),
        templates,
      });
      account = (await accountByBusiness(db, businessId))!;
      return { info };
    };

    if (action === "conectar") {
      const phoneNumberId = text(body.phoneNumberId, 40).replace(/\D/g, "");
      const wabaId = text(body.wabaId, 40).replace(/\D/g, "");
      const token = text(body.token, 1000) || accountToken(account);
      const appSecret = text(body.appSecret, 200);
      if (!phoneNumberId || !wabaId) return aiReply(request, { success: false, error: "Falta el identificador del número o el de la cuenta de WhatsApp Business." }, 400);
      if (!token) return aiReply(request, { success: false, error: "Falta el token de acceso de Meta." }, 400);
      if (!appSecret && !account.secret_cipher) return aiReply(request, { success: false, error: "Falta la clave secreta de la app de Meta." }, 400);
      const r = await connect(phoneNumberId, wabaId, token, appSecret);
      if (r.error) return aiReply(request, { success: false, error: r.error }, 409);
      return aiReply(request, { success: true, account: publicAccount(account), verifiedName: r.info?.name || "" });
    }

    // "Conectar con Facebook": la ventanita regresa un código y la cuenta; tu app de WhatsApp Business sigue funcionando
    if (action === "coexistencia") {
      const appId = text(body.appId, 40).replace(/\D/g, "");
      const code = text(body.code, 2000);
      const wabaId = text(body.wabaId, 40).replace(/\D/g, "");
      const appSecret = text(body.appSecret, 200) || accountSecret(account);
      if (!appId || !code) return aiReply(request, { success: false, error: "Falta el identificador de la app o Facebook no regresó la conexión. Vuelve a intentarlo." }, 400);
      if (!appSecret) return aiReply(request, { success: false, error: "Falta la clave secreta de la app de Meta." }, 400);
      if (!wabaId) return aiReply(request, { success: false, error: "Facebook no regresó tu cuenta de WhatsApp Business. Vuelve a intentarlo hasta el final (botón Finalizar)." }, 400);
      const token = await exchangeCode(appId, appSecret, code);
      const phoneNumberId = text(body.phoneNumberId, 40).replace(/\D/g, "") || (await firstPhoneNumber(token, wabaId));
      if (!phoneNumberId) return aiReply(request, { success: false, error: "No se encontró el número en tu cuenta de WhatsApp Business." }, 400);
      const r = await connect(phoneNumberId, wabaId, token, text(body.appSecret, 200));
      if (r.error) return aiReply(request, { success: false, error: r.error }, 409);
      // Contactos y plática de la app (Meta solo deja pedirlos una vez); si falla no importa
      await syncBusinessApp(token, phoneNumberId, "smb_app_state_sync").catch(() => undefined);
      await syncBusinessApp(token, phoneNumberId, "history").catch(() => undefined);
      return aiReply(request, { success: true, account: publicAccount(account), verifiedName: r.info?.name || "" });
    }

    if (action === "guardar") {
      const patch: Partial<WaAccount> = {};
      if (typeof body.botEnabled === "boolean") {
        if (body.botEnabled && !(await aiAllowed(db, businessId))) return aiReply(request, { success: false, error: "El bot que contesta solo con IA viene en el plan Max. Los avisos por link o por bot sí funcionan en tu plan." }, 402);
        patch.bot_enabled = body.botEnabled;
      }
      if (typeof body.instructions === "string") patch.instructions = text(body.instructions, 2000);
      if (Array.isArray(body.menuPhotos)) patch.menu_photos = menuPhotos(body.menuPhotos);
      if (body.methods && typeof body.methods === "object") patch.methods = waMethods(body.methods);
      if (typeof body.allowReply === "boolean") patch.allow_reply = body.allowReply;
      if (body.spendCap !== undefined) patch.spend_cap = Math.max(0, Math.min(100_000, Math.round(Number(body.spendCap) || 0)));
      await updateAccount(db, businessId, patch);
      account = (await accountByBusiness(db, businessId))!;
      return aiReply(request, { success: true, account: publicAccount(account) });
    }

    if (action === "plantillas") {
      const token = accountToken(account);
      if (!isConnected(account) || !token) return aiReply(request, { success: false, error: "Primero conecta tu número." }, 400);
      await updateAccount(db, businessId, { templates: await ensureTemplates(token, account.waba_id) });
      account = (await accountByBusiness(db, businessId))!;
      return aiReply(request, { success: true, account: publicAccount(account) });
    }

    if (action === "desconectar") {
      await updateAccount(db, businessId, { phone_number_id: pendingId(businessId), token_cipher: "", token_hint: "", secret_cipher: "", display_phone: "", bot_enabled: false, templates: {} });
      account = (await accountByBusiness(db, businessId))!;
      return aiReply(request, { success: true, account: publicAccount(account) });
    }

    if (action === "contactos") {
      return aiReply(request, { success: true, contacts: await listContacts(db, businessId) });
    }

    if (action === "mensajes") {
      const phone = waPhone(text(body.phone, 20));
      // ¿Es del club? (para verlo en la plática)
      const club = phone ? await isClubMember(db, businessId, phone).catch(() => null) : null;
      return aiReply(request, { success: true, messages: phone ? await messagesOf(db, businessId, phone, 80) : [], club });
    }

    if (action === "contacto") {
      const phone = waPhone(text(body.phone, 20));
      if (!phone) return aiReply(request, { success: false, error: "Número inválido." }, 400);
      const patch: Record<string, unknown> = {};
      for (const k of ["name", "address", "order_type"] as const) if (typeof body[k] === "string") patch[k] = text(body[k], 300);
      if (typeof body.bot_paused === "boolean") patch.bot_paused = body.bot_paused;
      if (typeof body.needs_review === "boolean") patch.needs_review = body.needs_review;
      if (body.bot_paused === false) patch.human_until = null;
      if (body.needs_review === false) patch.review_note = "";
      return aiReply(request, { success: true, contact: await saveContact(db, businessId, phone, patch) });
    }

    if (action === "responder") {
      if (!isConnected(account)) return aiReply(request, { success: true, result: { status: "link", reason: "WhatsApp no está conectado." } });
      return aiReply(request, { success: true, result: await replyFromInbox(db, account, text(body.phone, 20), text(body.text, 4000)) });
    }

    if (action === "leido") {
      const phone = waPhone(text(body.phone, 20));
      if (!phone) return aiReply(request, { success: false, error: "Número inválido." }, 400);
      const contact = await getContact(db, businessId, phone);
      if (contact?.unread) await saveContact(db, businessId, phone, { unread: 0 });
      return aiReply(request, { success: true });
    }

    if (action === "noleidos") {
      const { data } = await db.from("wa_contacts").select("phone, unread, name, profile_name, needs_review").eq("business_id", businessId).gt("unread", 0).limit(200);
      const rows = (data as { phone: string; unread: number; name: string; profile_name: string; needs_review: boolean }[]) || [];
      return aiReply(request, { success: true, chats: rows.length, messages: rows.reduce((n, r) => n + Number(r.unread || 0), 0), attention: rows.filter((r) => r.needs_review).map((r) => ({ phone: r.phone, name: r.name || r.profile_name })) });
    }

    if (action === "media") {
      const id = text(body.id, 80);
      const { data: msg } = await db.from("wa_messages").select("media_id").eq("business_id", businessId).eq("media_id", id).limit(1).maybeSingle();
      const token = accountToken(account);
      if (!id || !msg || !token) return aiReply(request, { success: false, error: "Archivo no encontrado." }, 404);
      const file = await downloadMedia(token, id);
      return aiReply(request, { success: true, mime: file.mime, data: Buffer.from(file.data).toString("base64") });
    }

    if (action === "enviar") {
      if (!isConnected(account)) return aiReply(request, { success: true, result: { status: "link", reason: "WhatsApp no está conectado." } });
      const kind = String(body.kind || "") as WaKind;
      if (!WA_KIND_IDS.includes(kind)) return aiReply(request, { success: false, error: "Tipo de aviso desconocido." }, 400);
      const vars = (body.vars && typeof body.vars === "object" ? body.vars : {}) as Record<string, unknown>;
      const result = await sendNotice(db, account, {
        phone: text(body.phone, 20),
        kind,
        text: text(body.text, 4000),
        vars: { name: text(vars.name, 60), folio: text(vars.folio, 30), business: text(vars.business, 60), text: text(vars.text, 900) },
        confirm: body.confirm === true,
      });
      return aiReply(request, { success: true, result });
    }

    return aiReply(request, { success: false, error: "Acción desconocida." }, 400);
  } catch (e) {
    const status = e instanceof MetaError ? e.status : 500;
    return aiReply(request, { success: false, error: e instanceof Error ? e.message : "No se pudo." }, status);
  }
}
