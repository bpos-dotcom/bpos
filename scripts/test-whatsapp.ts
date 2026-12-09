/**
 * Bot de WhatsApp (5 dic 2026): lo que llega de Meta, clientes que se guardan
 * solos (nombre, ubicación, pedidos), el bot que contesta o pasa a una
 * persona, avisos dentro/fuera de las 24 horas con su costo, los candados
 * para contestar desde B-POS, el tope de gasto y la liga "Avisar entregado".
 *   npx tsx scripts/test-whatsapp.ts
 */
import { createHmac } from "node:crypto";
import { checker, makeHarness, seedBusiness } from "./nube-harness";

const { check, done } = checker();

async function main() {
  process.env.BPOS_SECRETS_KEY = "llave-de-prueba-whatsapp";
  const { encryptKey } = await import("../lib/ai/settings");
  const plan = await import("../lib/wa/plan");
  const meta = await import("../lib/wa/meta");
  const store = await import("../lib/wa/store");
  const bot = await import("../lib/wa/bot");
  const send = await import("../lib/wa/send");
  const { deliveredCode } = await import("../lib/delivered");
  const { driverMessage, deliveryMapsUrl, savedOrderDispatchInfo } = await import("../lib/drivers");
  const { mergeWaContacts } = await import("../lib/customers");
  const { renderDriverTemplate } = await import("../lib/driver-template");

  // ---------------------------------------------------------------- reglas sin nube
  check("10 dígitos → 52 + número", plan.waPhone("(55) 1234-5678") === "525512345678");
  check("521 viejo → 52", plan.waPhone("5215512345678") === "525512345678");
  check("número corto no sirve", plan.waPhone("12345") === "");
  const now = Date.parse("2026-12-05T20:00:00Z");
  check("escribió hace 23 h: dentro de las 24 h", plan.inWindow(new Date(now - 23 * 3600e3).toISOString(), now));
  check("escribió hace 25 h: fuera", !plan.inWindow(new Date(now - 25 * 3600e3).toISOString(), now));
  check("nunca escribió: fuera", !plan.inWindow(null, now));
  check("las primeras 1,000 respuestas son gratis", plan.serviceCost(999) === 0 && plan.serviceCost(1000) === 0.15);
  check("de fábrica todo por link", Object.values(plan.waMethods(null)).every((m) => m === "link"));
  check("se respeta lo que eligió el dueño", plan.waMethods({ camino: "bot", listo: "raro" }).camino === "bot" && plan.waMethods({ listo: "raro" }).listo === "link");
  check("aviso de campaña usa la plantilla de marketing", plan.templateFor("campana").name === "bpos_mensaje" && plan.templateFor("camino").category === "UTILITY");
  check("valor de plantilla sin saltos ni asteriscos", plan.templateValue("*Hola*\n\n2 x Taco") === "Hola · 2 x Taco");
  check("se quita el saludo repetido", send.stripGreeting("¡Hola Martín! hoy hay 2x1") === "hoy hay 2x1" && send.stripGreeting("Hoy hay 2x1") === "Hoy hay 2x1");
  check("turnos alternados que empiezan con el cliente", JSON.stringify(bot.mergeTurns([{ role: "assistant", text: "a" }, { role: "user", text: "b" }, { role: "user", text: "c" }, { role: "assistant", text: "d" }])) === JSON.stringify([{ role: "user", text: "b\nc" }, { role: "assistant", text: "d" }]));
  check("coordenadas de una liga de Maps", JSON.stringify(meta.coordsFromMaps("https://www.google.com/maps?q=19.4326,-99.1332")) === JSON.stringify({ lat: 19.4326, lng: -99.1332 }));
  check("encuentra la liga de Maps en el texto", meta.findMapsLink("aquí estoy https://maps.app.goo.gl/abc123 gracias")?.startsWith("https://maps.app.goo.gl/abc123") === true);

  // Firma de Meta
  const raw = JSON.stringify({ a: 1 });
  const sig = `sha256=${createHmac("sha256", "secreto-app").update(raw).digest("hex")}`;
  check("firma de Meta correcta", meta.validSignature("secreto-app", raw, sig));
  check("firma con otro secreto no", !meta.validSignature("otro", raw, sig));
  check("sin firma no", !meta.validSignature("secreto-app", raw, null));

  // Aviso de Meta: mensaje con ubicación, foto, estado y eco del celular
  const ts = String(Math.floor(now / 1000));
  const hook = {
    entry: [
      {
        changes: [
          {
            field: "messages",
            value: {
              metadata: { phone_number_id: "PN1" },
              contacts: [{ wa_id: "525512345678", profile: { name: "Martín P" } }],
              messages: [
                { id: "m1", from: "525512345678", timestamp: ts, type: "text", text: { body: "Hola, ¿qué tienen?" } },
                { id: "m2", from: "525512345678", timestamp: ts, type: "location", location: { latitude: 19.4, longitude: -99.1, name: "Casa", address: "Calle 5 #10" } },
                { id: "m3", from: "525512345678", timestamp: ts, type: "image", image: { id: "MEDIA1", mime_type: "image/jpeg", caption: "así" } },
              ],
              statuses: [{ id: "out1", recipient_id: "525512345678", status: "read", pricing: { billable: false, category: "service" } }],
            },
          },
          { field: "smb_message_echoes", value: { metadata: { phone_number_id: "PN1" }, message_echoes: [{ id: "e1", to: "525512345678", timestamp: ts, type: "text", text: { body: "Ya va, joven" } }] } },
        ],
      },
    ],
  };
  const parsed = meta.parseWebhook(hook);
  const p = parsed[0];
  check("se junta por número del negocio", parsed.length === 1 && p.phoneNumberId === "PN1");
  check("3 mensajes con el nombre del perfil", p.messages.length === 3 && p.messages[0].name === "Martín P");
  check("la ubicación trae coordenadas y dirección", p.messages[1].location?.lat === 19.4 && p.messages[1].location?.label === "Casa, Calle 5 #10");
  check("la foto trae su archivo", p.messages[2].media?.id === "MEDIA1" && p.messages[2].text === "[Foto] así");
  check("estado leído", p.statuses[0].status === "read" && p.statuses[0].category === "service");
  check("eco de lo que contestó el negocio", p.echoes[0].text === "Ya va, joven");


  // ---------------------------------------------------------------- Conectar con Facebook (coexistencia)
  const calls: { url: string; body: string }[] = [];
  const fbFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), body: String(init?.body || "") });
    const u = String(url);
    if (u.includes("oauth/access_token")) return new Response(JSON.stringify(u.includes("code=bueno") ? { access_token: "EAAB-negocio" } : { error: { message: "code expired" } }), { status: u.includes("code=bueno") ? 200 : 400 });
    if (u.includes("/phone_numbers")) return new Response(JSON.stringify({ data: [{ id: "PN9", display_phone_number: "+52 56 3182 0373" }] }), { status: 200 });
    return new Response(JSON.stringify({ success: true }), { status: 200 });
  }) as typeof fetch;
  const biz = await meta.exchangeCode("123456", "secreto", "bueno", fbFetch);
  check("el código de Facebook se cambia por el token del negocio", biz === "EAAB-negocio" && calls[0].url.includes("client_id=123456") && calls[0].url.includes("client_secret=secreto"));
  let expired = "";
  await meta.exchangeCode("123456", "secreto", "viejo", fbFetch).catch((e: Error) => (expired = e.message));
  check("código vencido da un error claro", expired.includes("Meta no aceptó la conexión"), expired);
  check("si Facebook no manda el número se busca en la cuenta", (await meta.firstPhoneNumber("EAAB-negocio", "W9", fbFetch)) === "PN9");
  await meta.syncBusinessApp("EAAB-negocio", "PN9", "history", fbFetch);
  const sync = calls[calls.length - 1];
  check("se pide la plática de la app de WhatsApp Business", sync.url.endsWith("/PN9/smb_app_data") && JSON.parse(sync.body).sync_type === "history");
  // ---------------------------------------------------------------- la nube
  const h = await makeHarness();
  const a = await seedBusiness(h, "dueno@wa.mx", "Burger Prueba");
  const db = h.client({ service: true });
  await db.from("wa_accounts").insert({
    business_id: a.businessId,
    phone_number_id: "PN1",
    waba_id: "W1",
    display_phone: "+52 55 0000 0000",
    verify_token: "vt-prueba",
    token_cipher: encryptKey("EAAG-token-prueba"),
    token_hint: "…ueba",
    secret_cipher: encryptKey("secreto-app"),
    bot_enabled: true,
    instructions: "",
    methods: { camino: "bot" },
    templates: { bpos_pedido_en_camino: { status: "APPROVED" } },
    allow_reply: false,
    spend_cap: 100,
  });
  let account = (await store.accountByPhoneId(db, "PN1"))!;
  check("se encuentra la cuenta por número de Meta", account?.business_id === a.businessId);
  check("y por el token de verificación", (await store.accountByVerifyToken(db, "vt-prueba"))?.business_id === a.businessId);
  check("el token se descifra", store.accountToken(account) === "EAAG-token-prueba");

  // Meta de mentiras: guarda lo que se le mandó
  const sent: { url: string; body: Record<string, unknown> }[] = [];
  let n = 0;
  const fakeGraph = (async (url: string | URL | Request, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    sent.push({ url: String(url), body });
    return new Response(JSON.stringify({ messages: [{ id: `wamid.${++n}` }], success: true }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;

  // Bot que pide a una persona en el 3er mensaje y aprende nombre y dirección
  const notices: { event: string; payload: Record<string, unknown> }[] = [];
  let thinkCalls = 0;
  const think: import("../lib/wa/bot").BotThink = async ({ system }) => {
    thinkCalls++;
    check(`el bot sabe del negocio (llamada ${thinkCalls})`, system.includes("Burger Prueba"));
    return {
      reply: thinkCalls === 1 ? "¡Hola! Tenemos hamburguesas." : thinkCalls === 2 ? "Perfecto, a nombre de Martín." : "",
      handoff: thinkCalls === 3,
      handoffReason: thinkCalls === 3 ? "Pide factura" : "",
      customer: { name: thinkCalls >= 2 ? "Martín" : null, orderType: thinkCalls >= 2 ? "domicilio" : null, address: thinkCalls === 2 ? "Otra calle 1" : null },
      orderConfirmed: thinkCalls === 2,
      needsReview: false,
      reviewNote: "",
      sendMenuPhotos: false,
    };
  };
  const deps = { db, think, fetcher: fakeGraph, notify: async (_b: string, event: string, payload: Record<string, unknown>) => void notices.push({ event, payload }), now: () => now };
  const onlyMessages = { ...p, echoes: [], statuses: [] };
  const r1 = await bot.handleIncoming(account, onlyMessages, deps);
  let contact = (await store.getContact(db, a.businessId, "525512345678"))!;
  check("el cliente se guarda solo con su perfil", contact.profile_name === "Martín P");
  check("con su ubicación de WhatsApp", contact.lat === 19.4 && contact.maps_url.includes("19.400000,-99.100000"));
  check("la dirección de la ubicación no se pisa con la escrita", contact.address === "Casa, Calle 5 #10");
  check("nombre y tipo de pedido aprendidos", contact.name === "Martín" && contact.order_type === "domicilio");
  check("pedido confirmado suma 1", contact.orders === 1);
  check("3 sin leer", contact.unread === 3, contact.unread);
  check("al pedir persona el bot se calla", contact.bot_paused === true && contact.needs_review === true && contact.review_note === "Pide factura");
  check("el bot contestó 2 veces", r1.replies.length === 2 && sent.filter((s) => s.body.type === "text").length === 2);
  check("y marcó como leído", sent.some((s) => s.body.status === "read"));
  check("avisó a la caja: pedido y asistencia", notices.length === 2 && notices.every((x) => x.event === "atencion") && notices[1].payload.reason === "Pide factura");
  const msgs = await store.messagesOf(db, a.businessId, "525512345678");
  check("se guardan entrantes y respuestas del bot", msgs.filter((m) => m.direction === "in").length === 3 && msgs.filter((m) => m.sender === "bot").length === 2);
  check("la foto guarda su archivo para verla", msgs.some((m) => m.media_id === "MEDIA1" && m.media_type === "image/jpeg"));

  // El mismo aviso otra vez (Meta reintenta): no se duplica
  const r2 = await bot.handleIncoming(account, onlyMessages, deps);
  check("aviso repetido no se procesa dos veces", r2.replies.length === 0 && thinkCalls === 3);

  // Bot en pausa: el siguiente mensaje no lo contesta
  await bot.handleIncoming(account, { ...onlyMessages, messages: [{ ...p.messages[0], id: "m4", text: "¿Hola?" }] }, deps);
  check("en pausa el bot no contesta", thinkCalls === 3);

  // Eco del celular: queda atendido y el bot se calla 30 min
  await store.saveContact(db, a.businessId, "525512345678", { bot_paused: false });
  await bot.handleIncoming(account, { ...p, messages: [], statuses: [] }, deps);
  contact = (await store.getContact(db, a.businessId, "525512345678"))!;
  check("lo que contestó el negocio deja en 0 sin leer", contact.unread === 0);
  check("y el bot se calla 30 minutos", contact.human_until !== null && Date.parse(contact.human_until) === now + 30 * 60e3);
  await bot.handleIncoming(account, { ...onlyMessages, messages: [{ ...p.messages[0], id: "m5", text: "oye" }] }, deps);
  check("con una persona hablando el bot no contesta", thinkCalls === 3);
  // Estado de un mensaje ya guardado
  await bot.handleIncoming(account, { ...p, messages: [], echoes: [], statuses: [{ id: "e1", to: "525512345678", status: "read", billable: null, category: "", error: "" }] }, deps);
  check("el estado se anota en el mensaje", (await store.messagesOf(db, a.businessId, "525512345678")).find((m) => m.id === "e1")?.status === "read");

  // ---------------------------------------------------------------- fotos del menú
  check("sin fotos del menú el bot no las ofrece", bot.systemPrompt({ businessName: "X", menuText: "", menuUrl: "", clubText: "" }, { instructions: "" }, null, new Date(now).toISOString()).includes("sendMenuPhotos siempre false"));
  check("las fotos guardadas se limpian", plan.menuPhotos(["https://x.mx/a.jpg", "http://x.mx/b.jpg", "https://x.mx/a.jpg", 5]).length === 1);
  check("una foto del cliente se ve como foto", bot.messageText({ kind: "image", text: "" }) === "(mandó una foto)" && bot.messageText({ kind: "image", text: "quiero esta" }) === "(mandó una foto) quiero esta");
  await db.from("wa_accounts").update({ menu_photos: ["https://www.bpos.com.mx/m1.jpg", "https://www.bpos.com.mx/m2.jpg"] }).eq("business_id", a.businessId);
  account = (await store.accountByPhoneId(db, "PN1"))!;
  await store.saveContact(db, a.businessId, "525500000001", { bot_paused: false });
  let photoPrompt = "";
  const photoThink: import("../lib/wa/bot").BotThink = async ({ system }) => {
    photoPrompt = system;
    return { reply: "¡Claro! Aquí está nuestro menú 👇", handoff: false, handoffReason: "", customer: { name: null, orderType: null, address: null }, orderConfirmed: false, needsReview: false, reviewNote: "", sendMenuPhotos: true };
  };
  sent.length = 0;
  await bot.handleIncoming(account, { ...onlyMessages, messages: [{ ...p.messages[0], id: "menu1", from: "5215500000001", type: "text", text: "¿me pasas el menú?", location: undefined, media: undefined }] }, { ...deps, think: photoThink });
  check("el bot sabe que hay 2 fotos del menú", photoPrompt.includes("2 fotos de su menú"));
  check("número de México con 521: se le contesta al 52 (Meta no deja al 521)", sent.filter((x) => x.body.to).every((x) => x.body.to === "525500000001") && sent.some((x) => x.body.to === "525500000001"));
  const imgs = sent.filter((x) => x.body.type === "image");
  check("manda el texto y luego las 2 fotos del menú", sent.findIndex((x) => x.body.type === "text") < sent.findIndex((x) => x.body.type === "image") && imgs.length === 2 && (imgs[1].body.image as { link: string }).link === "https://www.bpos.com.mx/m2.jpg");
  const photoMsgs = (await store.messagesOf(db, a.businessId, "525500000001")).filter((m) => m.kind === "image" && m.sender === "bot");
  check("las fotos quedan en la plática", photoMsgs.length === 2 && photoMsgs[0].text.startsWith("(foto del menú"));

  // ---------------------------------------------------------------- avisos con bot
  sent.length = 0;
  const inside = await send.sendNotice(db, account, { phone: "5512345678", kind: "camino", text: "Tu pedido va en camino" }, { fetcher: fakeGraph, now });
  check("dentro de las 24 h se manda gratis", inside.status === "sent" && inside.cost === 0 && sent[0]?.body.type === "text");
  // Cliente que no ha escrito
  const later = now + 30 * 3600e3;
  const ask = await send.sendNotice(db, account, { phone: "5512345678", kind: "camino", text: "Hola Martín, va en camino" }, { fetcher: fakeGraph, now: later });
  check("fuera de las 24 h primero pregunta el costo", ask.status === "confirm" && ask.cost === 0.15);
  const paid = await send.sendNotice(db, account, { phone: "5512345678", kind: "camino", text: "Hola Martín, va en camino", confirm: true, vars: { folio: "26", business: "Burger Prueba" } }, { fetcher: fakeGraph, now: later });
  const tpl = sent[sent.length - 1].body as { type: string; template: { name: string; components: { parameters: { text: string }[] }[] } };
  check("con permiso manda la plantilla", paid.status === "sent" && tpl.type === "template" && tpl.template.name === "bpos_pedido_en_camino");
  check("la plantilla lleva nombre, folio y negocio", JSON.stringify(tpl.template.components[0].parameters.map((x) => x.text)) === JSON.stringify(["Martín", "#26", "Burger Prueba"]));
  const noTpl = await send.sendNotice(db, account, { phone: "5512345678", kind: "listo", text: "Ya está listo" }, { fetcher: fakeGraph, now: later });
  check("sin plantilla aprobada: por link", noTpl.status === "link");
  const usage = await store.getUsage(db, a.businessId);
  check("se cuenta el gasto del mes", usage.utility === 1 && Math.abs(usage.cost - 0.15) < 1e-9, usage);

  // Tope de gasto
  await store.updateAccount(db, a.businessId, { spend_cap: 0.1 });
  account = (await store.accountByBusiness(db, a.businessId))!;
  const capped = await send.sendNotice(db, account, { phone: "5512345678", kind: "camino", text: "x", confirm: true }, { fetcher: fakeGraph, now: later });
  check("pasando el tope se manda por link", capped.status === "link" && capped.reason === store.CAP_REASON);
  await store.updateAccount(db, a.businessId, { spend_cap: 100 });
  account = (await store.accountByBusiness(db, a.businessId))!;

  // ---------------------------------------------------------------- contestar desde B-POS
  const off = await send.replyFromInbox(db, account, "5512345678", "hola", { fetcher: fakeGraph, now });
  check("apagado de fábrica: no se puede contestar desde B-POS", off.status === "link" && off.reason.includes("apagado"));
  await store.updateAccount(db, a.businessId, { allow_reply: true });
  account = (await store.accountByBusiness(db, a.businessId))!;
  await store.saveContact(db, a.businessId, "525512345678", { unread: 2 });
  sent.length = 0;
  const ok = await send.replyFromInbox(db, account, "5512345678", "Claro, ¿algo más?", { fetcher: fakeGraph, now });
  contact = (await store.getContact(db, a.businessId, "525512345678"))!;
  check("prendido y dentro de 24 h: sale por la API", ok.status === "sent" && sent.some((s) => s.body.type === "text"));
  check("queda leído y atendido", contact.unread === 0 && sent.some((s) => s.body.status === "read"));
  const late = await send.replyFromInbox(db, account, "5512345678", "hola", { fetcher: fakeGraph, now: later });
  check("fuera de 24 h no deja texto libre", late.status === "link");

  // Otro negocio no ve estos clientes
  const b = await seedBusiness(h, "otro@wa.mx", "Otro");
  check("cada negocio ve solo sus clientes", (await store.listContacts(db, b.businessId)).length === 0 && (await store.listContacts(db, a.businessId)).length === 2);

  // ---------------------------------------------------------------- avisar entregado
  const code = deliveredCode("#000026", () => 0);
  check("código de entregado: folio + 6 letras", /^[0-9a-z]{1,8}-[a-z0-9]{6}$/.test(code) && code.startsWith("000026-"), code);
  check("dos códigos del mismo folio no se repiten", deliveredCode("26") !== deliveredCode("26"));
  const msg = driverMessage({ title: "Pedido #26", businessName: "Burger", customer: { name: "Martín", phone: "5512345678", address: "Calle 5" }, lines: [{ quantity: 1, name: "Hamburguesa" }], total: 100, payment: { paid: false, method: "Efectivo", amount: 100 }, deliveredUrl: "https://www.bpos.com.mx/entregado/burger/26-abcdef" });
  check("el mensaje al repartidor termina con la liga", msg.endsWith("✅ *Avisar entregado* (solo al entregar):\nhttps://www.bpos.com.mx/entregado/burger/26-abcdef"));
  const withShop = driverMessage({ title: "Pedido #26", businessName: "Burger Planet", businessAddress: "Madero 364, Lerdo", customer: { name: "Martín", phone: "", address: "https://maps.app.goo.gl/abc" }, lines: [], total: 0, payment: { paid: true, method: "Tarjeta" } });
  check("lleva la ubicación del negocio al final (la vista previa de WhatsApp es la del cliente)", withShop.includes("🏪 *Ubicación del negocio (Burger Planet):*\nhttps://www.google.com/maps/search/?api=1&query=Burger%20Planet%2C%20Madero%20364%2C%20Lerdo") && withShop.indexOf("🏪") > withShop.indexOf("👤"));
  check("sin dirección del negocio no la pone", !msg.includes("Ubicación del negocio"));
  const withLink = driverMessage({ title: "P", businessName: "Burger Planet", businessAddress: "Madero 364", businessMapsUrl: "https://maps.app.goo.gl/bp", customer: { name: "", phone: "", address: "" }, lines: [], total: 0, payment: { paid: true, method: "Tarjeta" } });
  check("la liga de Maps que pegó el dueño gana a la búsqueda", withLink.includes("(Burger Planet):*\nhttps://maps.app.goo.gl/bp") && !withLink.includes("google.com/maps/search"), withLink);
  check("la casita dice que es la ubicación del cliente", msg.includes("🏠 *(Ubicación del cliente):* Calle 5"));
  const fromHistory = driverMessage(savedOrderDispatchInfo({ items: [{ quantity: 1, name: "Combon", modifiers: [{ name: "Mango" }, { name: "Queso", extra: 15 }], comment: "bañado" }], total: 350, pendingPayment: true, details: { customerName: "Jorge", customerPhone: "6181544610", customerAddress: "Calle 5", paymentMethod: "Efectivo" } }, { folio: "000003", businessName: "Burger Planet", businessAddress: "Madero 364" }));
  check("reenviar desde historial: mismo formato y cobra lo pendiente", fromHistory.startsWith("🛵 *Pedido #000003 · Burger Planet*") && fromHistory.includes("• 1 × Combon (Mango · bañado)") && fromHistory.includes("COBRAR $350.00* en efectivo") && fromHistory.includes("Ubicación del negocio") && fromHistory.includes("(Ubicación del cliente)"), fromHistory);

  // ---------------------------------------------------------------- formato del dueño
  const own = driverMessage({ template: "Hola repa 👋\n{pedido}\n⚠️ Ojo: entra por {direccion}[ · ref: {referencia}]\n📝 {nota}\n\n\n[Al entregar: {liga_entregado}]", title: "Pedido #9", businessName: "B", customer: { name: "", phone: "", address: "Calle 5" }, lines: [], total: 0, payment: { paid: true, method: "Tarjeta" } });
  check("formato propio: texto libre y variables", own === "Hola repa 👋\nPedido #9\n⚠️ Ojo: entra por Calle 5", own);
  check("formato: [ ] sale cuando hay datos", renderDriverTemplate("A[ · {telefono}]", { telefono: "55" }) === "A · 55");
  check("formato: renglón con variables vacías no va, texto fijo sí", renderDriverTemplate("Fijo\n📝 {nota}\nFin", { nota: "" }) === "Fijo\nFin");
  check("formato: variable que no existe se queda igual", renderDriverTemplate("{otra} {nota}", { nota: "x" }) === "{otra} x");
  check("formato vacío = el de B-POS", renderDriverTemplate("", { pedido: "P", negocio: "N" }).startsWith("🛵 *P · N*"));
  check("formato: el título con dos puntos se va si su dato no viene", renderDriverTemplate("Hola\n*Ubicación del negocio ({negocio}):*\n{ubicacion_negocio}\nAdiós", { negocio: "N", ubicacion_negocio: "" }) === "Hola\nAdiós");
  check("formato: el título se queda si su dato viene", renderDriverTemplate("Liga:\n{liga_entregado}", { liga_entregado: "https://x" }) === "Liga:\nhttps://x");
  check("formato: cliente sin teléfono no deja el renglón del teléfono", !driverMessage({ title: "P", businessName: "B", customer: { name: "Ana", phone: "", address: "Calle 1" }, lines: [], total: 0, payment: { paid: true, method: "Tarjeta" } }).includes("📱"));
  check("ubicación de entrega: la liga que mandó el cliente", deliveryMapsUrl({ name: "", phone: "", address: "https://maps.app.goo.gl/abc" }) === "https://maps.app.goo.gl/abc");
  check("ubicación de entrega: búsqueda de la dirección", deliveryMapsUrl({ name: "", phone: "", address: "Calle 5, Lerdo" }).startsWith("https://www.google.com/maps/search/?api=1&query=Calle%205"));
  check("sin liga no cambia", !driverMessage({ title: "P", businessName: "B", customer: { name: "", phone: "", address: "" }, lines: [], total: 0, payment: { paid: true, method: "Tarjeta" } }).includes("Avisar entregado"));

  // ---------------------------------------------------------------- Clientes
  const merged = mergeWaContacts([], [{ phone: "525512345678", name: "Martín", profile_name: "Martín P", address: "Calle 5", orders: 2, created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-05T00:00:00Z" }]);
  check("el cliente del bot aparece en Clientes", merged.length === 1 && merged[0].name === "Martín" && merged[0].phone.endsWith("5512345678") && merged[0].channels.includes("WhatsApp"));
  const again = mergeWaContacts(merged.map((c) => ({ ...c, name: "Cliente", address: "" })), [{ phone: "5512345678", name: "", profile_name: "Martín P", address: "Calle 9", orders: 0, created_at: "", updated_at: "" }]);
  check("al que ya existe se le completa nombre y dirección", again.length === 1 && again[0].name === "Martín P" && again[0].address === "Calle 9");
}

main()
  .then(done)
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
