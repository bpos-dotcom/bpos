/**
 * El bot de WhatsApp: lo que pasa cuando Meta avisa de un mensaje.
 *
 *  1. Guarda al cliente (nombre del perfil, su ubicación o liga de Maps) y
 *     la hora de su último mensaje: con eso B-POS sabe si está dentro de las
 *     24 horas (gratis) antes de mandarle un aviso.
 *  2. Si el bot está prendido, nadie del negocio está contestando a mano y
 *     el plan incluye IA, contesta con el menú, precios y horario del día.
 *  3. De la plática saca a nombre de quién va el pedido, si es para recoger
 *     o a domicilio y la dirección, y los guarda en el cliente.
 *  4. Si no sabe algo o el cliente pide a una persona, avisa a la caja y se
 *     calla con ese cliente hasta que el negocio lo regrese al bot.
 *
 * Lo que el negocio contesta desde su app (coexistencia) también llega: el
 * bot se calla 30 minutos con ese cliente para no hablar encima de él.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { coordsFromMaps, downloadMedia, findMapsLink, mapsUrl, markRead, sendImage, sendText, type Incoming } from "@/lib/wa/meta";
import { menuPhotos, serviceCost, waPhone } from "@/lib/wa/plan";
import { accountToken, addMessage, addUsage, getContact, getUsage, messagesOf, saveContact, updateMessage, withinCap, type WaAccount, type WaContact, type WaMessage } from "@/lib/wa/store";
import { normalizeLoyalty, welcomeLabel } from "@/lib/loyalty";
import { scheduleLabel } from "@/lib/sale-schedule";

export const HUMAN_QUIET_MS = 30 * 60 * 1000;
const SITE = "https://www.bpos.com.mx";

export const BotAnswer = z.object({
  reply: z.string().describe("Lo que el bot le contesta al cliente, en español de México, corto y amable. Vacío si no debe contestar."),
  handoff: z.boolean().describe("true si hay que pasarle la plática a una persona del negocio"),
  handoffReason: z.string().describe("Por qué se pasa a una persona (vacío si no)"),
  customer: z.object({
    name: z.string().nullable().describe("Nombre a quien va el pedido, si el cliente lo dijo (\"a nombre de Martín\")"),
    orderType: z.enum(["domicilio", "recoger"]).nullable().describe("Si dijo que es para recoger o a domicilio"),
    address: z.string().nullable().describe("Dirección escrita por el cliente (calle, número, colonia, referencias)"),
  }),
  orderConfirmed: z.boolean().describe("true solo si en este mensaje el cliente confirmó un pedido completo"),
  needsReview: z.boolean().describe("true si el nombre o la dirección no quedaron claros y alguien debe revisarlos"),
  reviewNote: z.string().describe("Qué hay que revisar (vacío si nada)"),
  sendMenuPhotos: z.boolean().describe("true si hay que mandarle las fotos del menú (pidió el menú, la carta, qué venden o los precios en general). Solo si el restaurante tiene fotos del menú y no se las mandaste ya en esta plática."),
});
export type BotAnswerT = z.infer<typeof BotAnswer>;

/** image: la foto que mandó el cliente en este mensaje (una captura de "quiero esto"), para que la IA la vea */
export type BotThink = (input: { system: string; history: { role: "user" | "assistant"; text: string }[]; image?: { mediaType: string; data: string } | null }) => Promise<BotAnswerT | null>;

export type BotDeps = {
  db: SupabaseClient;
  /** null = sin IA (plan sin IA o sin clave): solo se guardan los mensajes */
  think: BotThink | null;
  fetcher?: typeof fetch;
  /** Aviso a las cajas del negocio (realtime) */
  notify?: (businessId: string, event: string, payload: Record<string, unknown>) => Promise<void>;
  now?: () => number;
};

// ------------------------------------------------------------ lo que el bot sabe del negocio

type Obj = Record<string, unknown>;
const parse = (v: unknown): Obj => {
  if (v && typeof v === "object") return v as Obj;
  try {
    return JSON.parse(String(v || "null")) || {};
  } catch {
    return {};
  }
};

export type BotContext = { businessName: string; menuText: string; menuUrl: string; clubText: string };

/** Menú, precios, horario y club del negocio (lo mismo que ve el menú digital) */
export async function businessContext(db: SupabaseClient, businessId: string, phone: string): Promise<BotContext> {
  const { data: link } = await db.from("bpos_menu_links").select("slug").eq("business_id", businessId).limit(1).maybeSingle();
  const slug = (link as { slug?: string } | null)?.slug || "";
  const { data: biz } = await db.from("businesses").select("name").eq("id", businessId).maybeSingle();
  let businessName = (biz as { name?: string } | null)?.name || "el restaurante";
  let menuText = "No hay menú publicado: si preguntan precios, pásale la plática a una persona.";
  let menuUrl = "";
  if (slug) {
    const { data } = await db.rpc("bpos_menu_public", { p_slug: slug });
    const m = parse(data);
    const settings = parse(m.menu);
    businessName = String(parse(m.business).name || businessName);
    const hidden = new Set((Array.isArray(settings.hidden) ? settings.hidden : []).map(Number));
    const products = (Array.isArray(m.products) ? m.products : []).map(parse).filter((p) => p.name && !p.notSoldAlone && !hidden.has(Number(p.id)));
    const byCat = new Map<string, string[]>();
    for (const p of products) {
      const cat = String(p.category || "Otros");
      const line = `- ${p.name}: $${Number(p.price || 0).toFixed(0)}${p.soldOut ? " (AGOTADO hoy)" : ""}${p.description ? ` · ${String(p.description).slice(0, 90)}` : ""}`;
      byCat.set(cat, [...(byCat.get(cat) || []), line]);
    }
    const hours = [settings.hours, ...(Array.isArray(settings.moreHours) ? settings.moreHours : [])]
      .map((h) => scheduleLabel(h as never))
      .filter(Boolean)
      .join(" y ");
    const kinds = [settings.pickup !== false ? "para recoger" : "", settings.delivery ? `a domicilio${Number(settings.deliveryFee) ? ` (envío $${Number(settings.deliveryFee)})` : settings.deliveryQuote ? " (el envío se cotiza)" : ""}` : ""].filter(Boolean).join(" y ");
    menuUrl = settings.enabled ? `${SITE}/m/${slug}` : "";
    menuText = [
      `Horario para pedidos: ${hours || "el horario normal del restaurante (si preguntan la hora exacta y no está aquí, pásalo a una persona)"}.`,
      kinds ? `Pedidos: ${kinds}.` : "",
      Number(settings.minOrder) ? `Pedido mínimo: $${Number(settings.minOrder)}.` : "",
      settings.notice ? `Aviso de hoy: ${settings.notice}` : "",
      menuUrl ? `Menú en línea para pedir: ${menuUrl}` : "",
      "",
      "MENÚ Y PRECIOS:",
      ...[...byCat].flatMap(([cat, lines]) => [`${cat}:`, ...lines.slice(0, 60)]),
    ]
      .join("\n")
      .slice(0, 14_000);
  }

  // Club: ¿está activo? ¿este cliente ya es socio?
  let clubText = "";
  const { data: club } = await db.from("sync_records").select("data").eq("business_id", businessId).eq("scope", "business").eq("collection", "bpos_loyalty").eq("deleted", false).limit(1).maybeSingle();
  const loyalty = normalizeLoyalty(parse((club as { data?: unknown } | null)?.data));
  if (loyalty.enabled && slug) {
    const member = await isClubMember(db, businessId, phone);
    const name = loyalty.name || `el club de ${businessName}`;
    clubText = member
      ? `El cliente YA es socio de ${name}.`
      : `El cliente NO es socio de ${name}. Si viene al caso (al terminar su pedido), invítalo una sola vez a unirse gratis${welcomeLabel(loyalty) ? ` (le regalan ${welcomeLabel(loyalty)})` : ""}: ${SITE}/fidelidad/${slug}`;
  }
  return { businessName, menuText, menuUrl, clubText };
}

/** ¿El teléfono es socio del club? (cuenta de cliente con membresía) */
export async function isClubMember(db: SupabaseClient, businessId: string, phone: string) {
  const ten = phone.replace(/\D/g, "").slice(-10);
  if (ten.length !== 10) return false;
  const { data: accounts } = await db.from("bpos_customer_accounts").select("id, phone").eq("business_id", businessId).like("phone", `*${ten}`);
  const ids = ((accounts as { id: string }[] | null) || []).map((a) => a.id);
  if (!ids.length) return false;
  const { data: members } = await db.from("bpos_loyalty_members").select("account_id").eq("business_id", businessId).in("account_id", ids.slice(0, 20));
  return Boolean(members?.length);
}

export function systemPrompt(ctx: BotContext, account: Pick<WaAccount, "instructions"> & Partial<Pick<WaAccount, "menu_photos">>, contact: WaContact | null, nowIso: string) {
  const known = contact
    ? [
        contact.name ? `Nombre: ${contact.name}` : contact.profile_name ? `Nombre en su perfil de WhatsApp: ${contact.profile_name} (no es seguro que sea su nombre real)` : "",
        contact.order_type ? `Último tipo de pedido: ${contact.order_type}` : "",
        contact.address ? `Dirección guardada: ${contact.address}` : "",
        contact.maps_url ? `Ubicación guardada: ${contact.maps_url}` : "",
        contact.orders ? `Pedidos anteriores por WhatsApp: ${contact.orders}` : "",
      ]
        .filter(Boolean)
        .join("\n")
    : "";
  const photos = menuPhotos(account.menu_photos);
  const hora = new Date(nowIso).toLocaleString("es-MX", { timeZone: "America/Mexico_City", weekday: "long", hour: "numeric", minute: "2-digit" });
  return `Eres el asistente de WhatsApp de ${ctx.businessName}, un restaurante en México. Contestas a los clientes en nombre del restaurante.

Reglas:
- Español de México, amable y CORTO (como un mensaje de WhatsApp: 1 a 4 renglones). Puedes usar *negritas* de WhatsApp y algún emoji.
- Solo usa precios, productos y horarios que estén abajo. Nunca inventes precios, promociones, tiempos de entrega ni costos de envío.
- Para pedir, lo más fácil es el menú en línea${ctx.menuUrl ? ` (${ctx.menuUrl})` : ""}. Si el cliente prefiere pedir por aquí, toma el pedido: pregunta qué quiere, a nombre de quién, si es para recoger o a domicilio y, si es a domicilio, su dirección o que mande su ubicación por WhatsApp. Al final repite el pedido con el total y dile que el restaurante se lo confirma enseguida; ahí marca handoff = true para que una persona lo capture.
- Si el cliente está molesto, tiene una queja, pregunta algo que no sabes, o pide hablar con una persona: contesta que en un momento lo atiende alguien del restaurante y marca handoff = true.
- No hables de que eres una IA a menos que te pregunten; si preguntan, di que eres el asistente automático del restaurante.
- Si el mensaje no necesita respuesta (un "ok", un "gracias" al final, un sticker), contesta algo muy corto o deja reply vacío.
- Nunca escribas la lista completa de productos: contesta solo lo que preguntó.
${photos.length ? `- El restaurante tiene ${photos.length === 1 ? "una foto" : `${photos.length} fotos`} de su menú. Si piden el menú, la carta, qué venden o los precios en general, marca sendMenuPhotos = true y en reply pon solo un mensaje corto que acompañe las fotos (ej. «¡Claro! Aquí está nuestro menú 👇»${ctx.menuUrl ? " y la liga para pedir" : ""}). Si ya se las mandaste en esta plática, no las repitas.` : "- sendMenuPhotos siempre false (el restaurante no tiene fotos del menú)."}
- Si el cliente manda una foto (una captura de un producto, de un pedido o del menú), viene adjunta: identifica qué productos del menú quiere y sigue con el pedido. Si no se distingue bien, pregúntale.
- Ahora es ${hora} (hora de México).
${account.instructions?.trim() ? `\nInstrucciones del restaurante (síguelas):\n${account.instructions.trim().slice(0, 2000)}\n` : ""}
${ctx.clubText ? `\nClub: ${ctx.clubText}\n` : ""}
${known ? `\nLo que ya sabemos de este cliente:\n${known}\n` : ""}
${ctx.menuText}`;
}

// ------------------------------------------------------------ lo que llega de Meta

/** Procesa un aviso de Meta para un número ya conectado */
export async function handleIncoming(account: WaAccount, incoming: Incoming, deps: BotDeps) {
  const { db } = deps;
  const now = deps.now || Date.now;
  const token = accountToken(account);
  const b = account.business_id;

  // Lo que el negocio contestó desde su celular: se guarda y el bot se calla un rato
  for (const e of incoming.echoes) {
    const to = waPhone(e.to) || e.to;
    const isNew = await addMessage(db, { id: e.id, business_id: b, phone: to, direction: "out", sender: "tu", text: e.text, created_at: e.at });
    if (!isNew) continue;
    // Contestó una persona desde su celular: ya está atendido
    await saveContact(db, b, to, { last_outbound_at: e.at, human_until: new Date(now() + HUMAN_QUIET_MS).toISOString(), last_text: e.text.slice(0, 200), unread: 0 });
  }

  // Entregado / leído / falló, y si Meta lo cobró
  for (const s of incoming.statuses) {
    if (!s.id) continue;
    await updateMessage(db, s.id, { status: s.error ? `failed: ${s.error}`.slice(0, 200) : s.status, ...(s.category ? { category: s.category } : {}) });
  }

  const replies: string[] = [];
  const handoffs: string[] = [];
  for (const m of incoming.messages) {
    // México llega como 521 + 10 dígitos, pero Meta solo deja escribirle al 52 + 10 (y así se guarda el cliente)
    const from = waPhone(m.from) || m.from;
    const isNew = await addMessage(db, { id: m.id, business_id: b, phone: from, direction: "in", sender: "cliente", kind: m.type, text: m.text, created_at: m.at, media_id: m.media?.id || "", media_type: m.media?.mime || "" });
    if (!isNew) continue;

    // Datos que se guardan solos: perfil, ubicación de WhatsApp o liga de Maps
    const before = await getContact(db, b, from);
    // Sin leer hasta que alguien abre el chat en B-POS o contesta (parpadea en el menú)
    const patch: Partial<WaContact> = { last_inbound_at: m.at, last_inbound_id: m.id, last_text: m.text.slice(0, 200), unread: (before?.unread || 0) + 1 };
    if (m.name) patch.profile_name = m.name.slice(0, 80);
    if (m.location) {
      patch.lat = m.location.lat;
      patch.lng = m.location.lng;
      patch.maps_url = mapsUrl(m.location.lat, m.location.lng);
      if (m.location.label) patch.address = m.location.label.slice(0, 300);
    } else {
      const link = findMapsLink(m.text);
      if (link) {
        patch.maps_url = link;
        const point = coordsFromMaps(link);
        if (point) Object.assign(patch, { lat: point.lat, lng: point.lng });
      }
    }
    let contact = await saveContact(db, b, from, patch);

    // ¿Contesta el bot?
    const humanTalking = contact.human_until ? Date.parse(contact.human_until) > now() : false;
    if (!account.bot_enabled || contact.bot_paused || humanTalking || !deps.think || !token) continue;

    const history = (await messagesOf(db, b, from, 16)).map((x: WaMessage) => ({ role: (x.direction === "in" ? "user" : "assistant") as "user" | "assistant", text: messageText(x) }));
    const ctx = await businessContext(db, b, from);
    let answer: BotAnswerT | null = null;
    try {
      const image = m.type === "image" && m.media?.id ? await customerImage(token, m.media.id, deps.fetcher) : null;
      answer = await deps.think({ system: systemPrompt(ctx, account, contact, new Date(now()).toISOString()), history: mergeTurns(history), image });
    } catch (e) {
      console.error("[B-POS] Bot de WhatsApp:", e instanceof Error ? e.message : e);
    }
    if (!answer) continue;

    // Lo que se aprendió del cliente
    const learned: Partial<WaContact> = {};
    const c = answer.customer;
    if (c.name?.trim()) learned.name = c.name.trim().slice(0, 60);
    if (c.orderType) learned.order_type = c.orderType;
    if (c.address?.trim() && !m.location) learned.address = c.address.trim().slice(0, 300);
    if (answer.orderConfirmed) learned.orders = (contact.orders || 0) + 1;
    if (answer.needsReview) Object.assign(learned, { needs_review: true, review_note: answer.reviewNote.slice(0, 200) });
    if (answer.handoff) Object.assign(learned, { bot_paused: true, needs_review: true, review_note: (answer.handoffReason || answer.reviewNote || "El cliente necesita a una persona").slice(0, 200) });
    if (Object.keys(learned).length) contact = await saveContact(db, b, from, learned);

    const reply = answer.reply.trim();
    if (reply) {
      try {
        const used = (await getUsage(db, b)).service;
        const cost = serviceCost(used);
        if (!(await withinCap(db, account, cost))) {
          contact = await saveContact(db, b, from, { needs_review: true, review_note: "El bot no contestó: se llegó al tope de gasto del mes" });
          answer.handoff = true;
          throw new Error("tope de gasto");
        }
        const sent = await sendText(token, account.phone_number_id, from, reply, deps.fetcher);
        const at = new Date(now()).toISOString();
        await addMessage(db, { id: sent.id || "", business_id: b, phone: from, direction: "out", sender: "bot", text: reply, category: "service", cost, created_at: at });
        await addUsage(db, b, "service", cost);
        await saveContact(db, b, from, { last_outbound_at: at, last_text: reply.slice(0, 200) });
        replies.push(reply);
        // El bot ya lo atendió: palomitas azules
        await markRead(token, account.phone_number_id, m.id, deps.fetcher);
      } catch (e) {
        console.error("[B-POS] No se pudo mandar la respuesta del bot:", e instanceof Error ? e.message : e);
      }
    }
    // Fotos del menú físico (después del mensaje corto que las acompaña)
    const photos = answer.sendMenuPhotos ? menuPhotos(account.menu_photos) : [];
    for (const [i, link] of photos.entries()) {
      try {
        const cost = serviceCost((await getUsage(db, b)).service);
        if (!(await withinCap(db, account, cost))) break;
        const sent = await sendImage(token, account.phone_number_id, from, link, "", deps.fetcher);
        const at = new Date(now()).toISOString();
        await addMessage(db, { id: sent.id || "", business_id: b, phone: from, direction: "out", sender: "bot", kind: "image", text: `(foto del menú ${i + 1} de ${photos.length})`, category: "service", cost, created_at: at });
        await addUsage(db, b, "service", cost);
        await saveContact(db, b, from, { last_outbound_at: at, last_text: "📷 Fotos del menú" });
      } catch (e) {
        console.error("[B-POS] No se pudo mandar una foto del menú:", e instanceof Error ? e.message : e);
        break;
      }
    }
    if (photos.length && !reply) await markRead(token, account.phone_number_id, m.id, deps.fetcher).catch(() => undefined);
    if (answer.handoff || answer.orderConfirmed) {
      handoffs.push(from);
      await deps.notify?.(b, "atencion", {
        phone: from,
        name: contact.name || contact.profile_name || "",
        reason: answer.handoff ? contact.review_note : "Pedido por WhatsApp",
      });
    }
  }
  return { replies, handoffs };
}

/** Cómo ve la IA cada mensaje de la plática (las fotos no traen texto) */
export function messageText(x: Pick<WaMessage, "text" | "kind">) {
  const text = (x.text || "").trim();
  if (x.kind === "image") return text.startsWith("(") ? text : text ? `(mandó una foto) ${text}` : "(mandó una foto)";
  return text || "(sin texto)";
}

/** La foto que mandó el cliente, para que la IA la vea (JPG, PNG o WEBP de hasta 4 MB) */
async function customerImage(token: string, mediaId: string, fetcher?: typeof fetch) {
  try {
    const file = await downloadMedia(token, mediaId, fetcher, 4 * 1024 * 1024);
    const mediaType = file.mime.split(";")[0].trim().toLowerCase();
    if (!/^image\/(jpeg|png|webp)$/.test(mediaType)) return null;
    return { mediaType, data: Buffer.from(file.data).toString("base64") };
  } catch (e) {
    console.error("[B-POS] No se pudo ver la foto del cliente:", e instanceof Error ? e.message : e);
    return null;
  }
}

/** Claude pide turnos alternados que empiecen con el cliente */
export function mergeTurns(turns: { role: "user" | "assistant"; text: string }[]) {
  const out: { role: "user" | "assistant"; text: string }[] = [];
  for (const t of turns) {
    if (!out.length && t.role === "assistant") continue;
    const last = out[out.length - 1];
    if (last && last.role === t.role) last.text += `\n${t.text}`;
    else out.push({ ...t });
  }
  return out;
}

