"use client";
/**
 * B-POS → WhatsApp (bot): la API oficial de Meta conectada a B-POS.
 *  - Clientes: lo que el bot guardó de cada quien (nombre, domicilio o
 *    recoger, dirección, pedidos) y sus pláticas; tomar o regresar al bot.
 *  - Avisos: link (gratis) o bot por cada tipo de aviso, con lo que cuesta.
 *  - Bot: prenderlo e instrucciones del restaurante.
 *  - Conexión: los datos de Meta, la dirección del webhook y las plantillas.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppShell } from "@/components/layout/AppShell";
import { ask, notify } from "@/components/layout/Dialogs";
import { saveWaCache, whatsappApi, WA_REFRESH_EVENT } from "@/lib/wa/client";
import { getCurrentUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { inWindow, MENU_PHOTOS_MAX, money, WA_FREE_SERVICE, WA_KINDS, WA_PRICES, WA_TEMPLATES, type WaMethods } from "@/lib/wa/plan";
import { uploadBusinessJpeg } from "@/lib/media";
import { openWhatsapp, whatsappLink } from "@/lib/whatsapp";

type Account = {
  connected: boolean;
  phoneNumberId: string;
  wabaId: string;
  displayPhone: string;
  tokenHint: string;
  hasSecret: boolean;
  verifyToken: string;
  botEnabled: boolean;
  allowReply: boolean;
  spendCap: number;
  instructions: string;
  menuPhotos: string[];
  methods: WaMethods;
  templates: Record<string, { status: string; reason?: string }>;
  lastWebhookAt: string | null;
};
type Usage = { service: number; utility: number; marketing: number; cost: number };
type Contact = {
  phone: string;
  profile_name: string;
  name: string;
  order_type: string;
  address: string;
  maps_url: string;
  orders: number;
  needs_review: boolean;
  review_note: string;
  bot_paused: boolean;
  human_until: string | null;
  last_text: string;
  unread: number;
  last_inbound_at: string | null;
  updated_at: string;
};
type Message = { id: string; direction: "in" | "out"; sender: string; kind: string; text: string; media_id: string; media_type: string; status: string; category: string; cost: number; created_at: string };

type Tab = "clientes" | "avisos" | "bot" | "conexion";

const card = "rounded-3xl border border-zinc-800 bg-zinc-950 p-5";
const input = "w-full rounded-2xl border border-zinc-800 bg-black px-4 py-3 text-white";
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("es-MX", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "—");
const phoneLabel = (p: string) => (p.startsWith("52") && p.length === 12 ? `${p.slice(2, 5)} ${p.slice(5, 8)} ${p.slice(8)}` : `+${p}`);
const SENDER: Record<string, string> = { cliente: "Cliente", bot: "🤖 Bot", tu: "📱 Tú (celular)", bpos: "B-POS" };
const STATUS_LABEL: Record<string, string> = { APPROVED: "✅ Aprobada", PENDING: "⏳ En revisión", REJECTED: "❌ Rechazada", PAUSED: "⏸️ Pausada", DISABLED: "⛔ Desactivada", ERROR: "⚠️ Error" };

export default function WhatsappPage() {
  const [tab, setTab] = useState<Tab>("clientes");
  const [account, setAccount] = useState<Account | null>(null);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [ai, setAi] = useState(false);
  const [webhookUrl, setWebhookUrl] = useState("");
  const [error, setError] = useState("");
  const canManage = hasPermission(getCurrentUser(), "whatsapp.manage");

  const load = useCallback(async () => {
    const b = await whatsappApi({ action: "estado" }).catch(() => ({ success: false, error: "Sin conexión con B-POS." }) as Record<string, unknown>);
    if (!b.success) return setError(String(b.error || "No se pudo abrir WhatsApp."));
    const acc = b.account as Account;
    setAccount(acc);
    setUsage(b.usage as Usage);
    setAi(Boolean(b.ai));
    setWebhookUrl(String(b.webhookUrl || ""));
    saveWaCache(acc.connected, acc.methods);
    setError("");
    if (!acc.connected && hasPermission(getCurrentUser(), "whatsapp.manage")) setTab((t) => (t === "clientes" ? "conexion" : t));
  }, []);

  useEffect(() => {
    // Primera carga al abrir la pantalla
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial desde la nube
    void load();
  }, [load]);

  const save = async (patch: Record<string, unknown>) => {
    const b = await whatsappApi({ action: "guardar", ...patch });
    if (!b.success) return notify(String(b.error || "No se pudo guardar."), "error");
    const acc = b.account as Account;
    setAccount(acc);
    saveWaCache(acc.connected, acc.methods);
    notify("Guardado.");
  };

  const tabs: { id: Tab; label: string }[] = [
    { id: "clientes", label: "💬 Chats" },
    // Configurar: solo con el permiso «Configurar WhatsApp»
    ...(canManage
      ? ([
          { id: "avisos", label: "🔔 Avisos y tope de gasto" },
          { id: "bot", label: "🤖 Bot" },
          { id: "conexion", label: account?.connected ? "🔌 Conexión ✓" : "🔌 Conectar número" },
        ] as { id: Tab; label: string }[])
      : []),
  ];

  return (
    <AppShell title="WhatsApp (bot)" subtitle="Tu número de WhatsApp conectado a B-POS con la API oficial de Meta: el bot contesta con tu menú, guarda a tus clientes y manda los avisos.">
      {error && <p className="mb-4 rounded-2xl border border-red-500/50 bg-red-500/10 p-4 text-red-200">{error}</p>}
      {!account && !error && <p className="text-zinc-400">Cargando…</p>}
      {account && (
        <>
          <div className="mb-4 flex flex-wrap gap-2">
            {tabs.map((t) => (
              <button key={t.id} onClick={() => setTab(t.id)} className={`rounded-2xl border px-4 py-2 text-sm font-black ${tab === t.id ? "border-[#25d366] bg-[#25d366]/15 text-[#25d366]" : "border-zinc-700 text-zinc-300"}`}>
                {t.label}
              </button>
            ))}
          </div>
          <UsageBar usage={usage} connected={account.connected} displayPhone={account.displayPhone} />
          {tab === "clientes" && <ContactsTab account={account} />}
          {tab === "avisos" && <NoticesTab account={account} onSave={save} />}
          {tab === "bot" && <BotTab account={account} ai={ai} onSave={save} />}
          {tab === "conexion" && <ConnectTab account={account} webhookUrl={webhookUrl} onChange={(a) => (setAccount(a), saveWaCache(a.connected, a.methods), void load())} />}
        </>
      )}
    </AppShell>
  );
}

function UsageBar({ usage, connected, displayPhone }: { usage: Usage | null; connected: boolean; displayPhone: string }) {
  if (!connected || !usage) return null;
  const freeLeft = Math.max(0, WA_FREE_SERVICE - usage.service);
  return (
    <div className="mb-4 grid gap-2 sm:grid-cols-4">
      <Stat label="Número" value={displayPhone || "Conectado"} />
      <Stat label="Respuestas este mes" value={`${usage.service}`} hint={freeLeft ? `Te quedan ${freeLeft} gratis` : "Ya pasaste las 1,000 gratis"} />
      <Stat label="Avisos y promociones (cobrados)" value={`${usage.utility + usage.marketing}`} hint={`${usage.utility} avisos · ${usage.marketing} promociones`} />
      <Stat label="Gasto aprox. con Meta" value={money(usage.cost)} hint="Este mes · Meta lo cobra a tu tarjeta" />
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-2xl border border-zinc-800 bg-zinc-950 p-3">
      <p className="text-xs text-zinc-500">{label}</p>
      <p className="text-xl font-black">{value}</p>
      {hint && <p className="text-xs text-zinc-500">{hint}</p>}
    </div>
  );
}

// ------------------------------------------------------------ clientes y pláticas

function ContactsTab({ account }: { account: Account }) {
  const connected = account.connected;
  const [contacts, setContacts] = useState<Contact[] | null>(null);
  const [open, setOpen] = useState<string>("");
  const [query, setQuery] = useState("");

  const load = useCallback(async () => {
    const b = await whatsappApi({ action: "contactos" }).catch(() => ({ success: false }) as Record<string, unknown>);
    setContacts(b.success ? (b.contacts as Contact[]) : []);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial desde la nube
    void load();
    const t = window.setInterval(() => void load(), 30_000);
    return () => window.clearInterval(t);
  }, [load]);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    const all = contacts || [];
    const filtered = q ? all.filter((c) => `${c.name} ${c.profile_name} ${c.phone} ${c.address}`.toLowerCase().includes(q)) : all;
    // Los que necesitan a alguien primero, luego los no leídos
    return [...filtered].sort((a, b) => Number(b.needs_review) - Number(a.needs_review) || Number(b.unread > 0) - Number(a.unread > 0));
  }, [contacts, query]);

  if (!connected) return <p className={card}>Conecta tu número en la pestaña «Conectar número» para que aquí aparezcan tus clientes y sus pláticas.</p>;
  if (!contacts) return <p className="text-zinc-400">Cargando clientes…</p>;
  const current = list.find((c) => c.phone === open) || null;

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
      <div className={card}>
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar por nombre, teléfono o dirección" className={input} />
        <p className="mt-2 text-xs text-zinc-500">{contacts.length} clientes guardados por el bot</p>
        <div className="mt-3 space-y-2">
          {list.map((c) => (
            <button key={c.phone} onClick={() => setOpen(c.phone)} className={`w-full rounded-2xl border p-3 text-left ${open === c.phone ? "border-[#25d366]" : c.needs_review ? "border-yellow-500/60" : "border-zinc-800"} bg-black`}>
              <div className="flex items-center justify-between gap-2">
                <span className={c.unread ? "font-black text-white" : "font-bold text-zinc-300"}>{c.name || c.profile_name || phoneLabel(c.phone)}</span>
                <span className="flex items-center gap-2 text-xs text-zinc-500">
                  {when(c.updated_at)}
                  {c.unread > 0 && <span className="rounded-full bg-[#25d366] px-1.5 font-black text-black">{c.unread}</span>}
                </span>
              </div>
              <p className="text-xs text-zinc-400">
                {phoneLabel(c.phone)}
                {c.order_type ? ` · ${c.order_type === "domicilio" ? "🛵 Domicilio" : "🏃 Recoger"}` : ""}
                {c.orders ? ` · ${c.orders} pedido${c.orders === 1 ? "" : "s"}` : ""}
              </p>
              {c.needs_review && <p className="mt-1 text-xs font-bold text-yellow-300">⚠️ {c.review_note || "Revisar"}</p>}
              {c.bot_paused && <p className="mt-1 text-xs text-zinc-500">Bot en pausa con este cliente</p>}
              {!c.needs_review && c.last_text && <p className="mt-1 truncate text-xs text-zinc-500">{c.last_text}</p>}
            </button>
          ))}
          {!list.length && <p className="text-sm text-zinc-500">Todavía nadie ha escrito. Cuando un cliente te mande mensaje, aparece aquí.</p>}
        </div>
      </div>
      {current ? <Conversation key={current.phone} contact={current} account={account} onChange={load} /> : <p className={`${card} text-zinc-500`}>Elige un cliente para ver sus datos y su plática.</p>}
    </div>
  );
}

function Conversation({ contact, account, onChange }: { contact: Contact; account: Account; onChange: () => void }) {
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [name, setName] = useState(contact.name);
  const [address, setAddress] = useState(contact.address);
  const [orderType, setOrderType] = useState(contact.order_type);
  const [draft, setDraft] = useState("");
  const [club, setClub] = useState<boolean | null>(null);
  const [sending, setSending] = useState(false);
  const canReply = account.allowReply && hasPermission(getCurrentUser(), "whatsapp.reply");
  // La hora se refresca con cada vuelta de la plática (no en cada render)
  const [now, setNow] = useState(() => Date.now());
  const inWindowNow = inWindow(contact.last_inbound_at, now);

  const load = useCallback(async () => {
    const b = await whatsappApi({ action: "mensajes", phone: contact.phone }).catch(() => ({ success: false }) as Record<string, unknown>);
    setMessages(b.success ? (b.messages as Message[]) : []);
    if (b.success) setClub(typeof b.club === "boolean" ? b.club : null);
    setNow(Date.now());
  }, [contact.phone]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial desde la nube
    void load();
    const t = window.setInterval(() => void load(), 10_000);
    return () => window.clearInterval(t);
  }, [load]);

  // Abrir el chat = leído: se quita el parpadeo en todas las cajas
  useEffect(() => {
    if (!contact.unread) return;
    void whatsappApi({ action: "leido", phone: contact.phone }).then(() => {
      window.dispatchEvent(new Event(WA_REFRESH_EVENT));
      onChange();
    });
  }, [contact.phone, contact.unread, onChange]);

  const update = async (patch: Record<string, unknown>, done = "Guardado.") => {
    const b = await whatsappApi({ action: "contacto", phone: contact.phone, ...patch });
    if (!b.success) return notify(String(b.error || "No se pudo."), "error");
    notify(done);
    onChange();
  };

  const reply = async () => {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    try {
      const b = await whatsappApi({ action: "responder", phone: contact.phone, text });
      const r = b.result as { status: string; reason?: string; cost?: number; free?: boolean } | undefined;
      if (!b.success || !r) return notify(String(b.error || "No se pudo mandar."), "error");
      if (r.status !== "sent") {
        if (await ask(`${r.reason}\n\n¿Lo abres en tu WhatsApp con el mensaje escrito?`, { ok: "Abrir WhatsApp" })) openWhatsapp(whatsappLink(contact.phone, text));
        return;
      }
      setDraft("");
      notify(r.free ? "Enviado (gratis)." : `Enviado (aprox. ${money(r.cost || 0)}).`);
      window.dispatchEvent(new Event(WA_REFRESH_EVENT));
      void load();
      onChange();
    } finally {
      setSending(false);
    }
  };

  const humanTalking = contact.human_until ? Date.parse(contact.human_until) > now : false;

  return (
    <div className={`${card} flex flex-col gap-4`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-xl font-black">{contact.name || contact.profile_name || phoneLabel(contact.phone)}</p>
          <p className="text-sm text-zinc-400">
            {phoneLabel(contact.phone)}
            {contact.profile_name && contact.profile_name !== contact.name ? ` · perfil: ${contact.profile_name}` : ""}
          </p>
          <p className="mt-1 text-xs text-zinc-400">
            {contact.order_type ? (contact.order_type === "domicilio" ? "🛵 A domicilio · " : "🏃 Para recoger · ") : ""}
            {contact.orders ? `${contact.orders} pedido${contact.orders === 1 ? "" : "s"} por WhatsApp · ` : ""}
            {club === null ? "Club: …" : club ? "⭐ Club: sí" : "Club: no"}
          </p>
        </div>
        <button onClick={() => openWhatsapp(whatsappLink(contact.phone))} className="rounded-2xl bg-[#25d366] px-4 py-2 text-sm font-black text-black" title="Se abre en tu app de WhatsApp: gratis">
          Abrir en mi WhatsApp
        </button>
      </div>

      <div className="max-h-[55vh] min-h-[200px] space-y-2 overflow-y-auto rounded-2xl border border-zinc-800 bg-[#0b141a] p-3">
        {!messages && <p className="text-sm text-zinc-500">Cargando plática…</p>}
        {messages?.map((m) => (
          <div key={m.id} className={`flex ${m.direction === "in" ? "justify-start" : "justify-end"}`}>
            <div className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm ${m.direction === "in" ? "bg-[#202c33]" : m.sender === "bot" ? "bg-[#005c4b]" : "bg-[#0a4a6e]"}`}>
              <p className="text-[11px] font-bold text-zinc-400">
                {SENDER[m.sender] || m.sender} · {when(m.created_at)}
                {m.cost ? ` · ${money(m.cost)}` : ""}
              </p>
              {m.media_id ? <MediaView id={m.media_id} type={m.media_type} kind={m.kind} /> : null}
              {m.text && !(m.media_id && /^\[(Foto|Video|Archivo|Sticker|Nota de voz)\]$/.test(m.text)) && <p className="whitespace-pre-wrap">{m.text}</p>}
              {m.status.startsWith("failed") && <p className="text-[11px] text-red-300">No llegó: {m.status.slice(8)}</p>}
            </div>
          </div>
        ))}
        {messages && !messages.length && <p className="text-sm text-zinc-500">Sin mensajes.</p>}
      </div>

      {canReply ? (
        <div className="space-y-1">
          <div className="flex gap-2">
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value.slice(0, 4000))}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void reply();
                }
              }}
              rows={2}
              placeholder={inWindowNow ? "Escribe un mensaje" : "Pasaron más de 24 horas: contesta desde tu WhatsApp"}
              className={`${input} resize-none`}
            />
            <button disabled={!draft.trim() || sending} onClick={() => void reply()} className="rounded-2xl bg-[#25d366] px-4 font-black text-black disabled:opacity-40">
              {sending ? "…" : "Enviar"}
            </button>
          </div>
          <p className="text-xs text-zinc-500">Sale por la API de Meta: {inWindowNow ? "gratis (te escribió en las últimas 24 horas, hasta 1,000 al mes)." : "Meta no deja texto libre después de 24 horas; usa «Abrir en mi WhatsApp»."}</p>
        </div>
      ) : (
        <p className="rounded-2xl border border-zinc-800 p-3 text-xs text-zinc-500">
          {account.allowReply ? "Tu usuario no tiene permiso de contestar desde B-POS." : "Contestar desde B-POS está apagado."} Contesta con «Abrir en mi WhatsApp» (gratis).
        </p>
      )}

      <div className="grid gap-2 sm:grid-cols-2">
        <label className="text-sm text-zinc-400">
          A nombre de
          <input value={name} onChange={(e) => setName(e.target.value)} className={input} placeholder="Nombre" />
        </label>
        <label className="text-sm text-zinc-400">
          Tipo de pedido
          <select value={orderType} onChange={(e) => setOrderType(e.target.value)} className={input}>
            <option value="">—</option>
            <option value="domicilio">🛵 A domicilio</option>
            <option value="recoger">🏃 Para recoger</option>
          </select>
        </label>
        <label className="text-sm text-zinc-400 sm:col-span-2">
          Dirección
          <input value={address} onChange={(e) => setAddress(e.target.value)} className={input} placeholder="Calle, número, colonia, referencias" />
        </label>
      </div>
      <div className="flex flex-wrap gap-2 text-sm">
        {contact.maps_url && (
          <a href={contact.maps_url} target="_blank" rel="noreferrer" className="rounded-xl border border-zinc-700 px-3 py-2 font-bold text-sky-300">
            📍 Ver ubicación
          </a>
        )}
        <button onClick={() => void update({ name, address, order_type: orderType })} className="rounded-xl bg-white px-3 py-2 font-black text-black">
          Guardar datos
        </button>
        {contact.needs_review && (
          <button onClick={() => void update({ needs_review: false }, "Listo, marcado como revisado.")} className="rounded-xl border border-yellow-500/60 px-3 py-2 font-bold text-yellow-200">
            ✓ Ya lo revisé
          </button>
        )}
        {contact.bot_paused || humanTalking ? (
          <button onClick={() => void update({ bot_paused: false }, "El bot vuelve a contestarle.")} className="rounded-xl border border-[#25d366]/60 px-3 py-2 font-bold text-[#25d366]">
            🤖 Regresar al bot
          </button>
        ) : (
          <button onClick={() => void update({ bot_paused: true }, "Listo: el bot ya no le contesta; atiéndelo tú.")} className="rounded-xl border border-zinc-600 px-3 py-2 font-bold">
            🙋 Lo atiendo yo
          </button>
        )}
      </div>
      {contact.needs_review && <p className="rounded-2xl border border-yellow-500/50 bg-yellow-500/10 p-3 text-sm text-yellow-100">⚠️ {contact.review_note || "Revisa esta plática."}</p>}
      {humanTalking && !contact.bot_paused && <p className="text-xs text-zinc-500">Una persona le contestó: el bot se calla con este cliente hasta las {new Date(contact.human_until!).toLocaleTimeString("es-MX", { hour: "numeric", minute: "2-digit" })}.</p>}
    </div>
  );
}

/** Foto, nota de voz, video o archivo del cliente: se baja de Meta al tocarlo */
function MediaView({ id, type, kind }: { id: string; type: string; kind: string }) {
  const [src, setSrc] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const label = kind === "image" ? "📷 Ver foto" : kind === "audio" ? "🎤 Escuchar nota de voz" : kind === "video" ? "🎬 Ver video" : kind === "sticker" ? "Ver sticker" : "📎 Abrir archivo";
  const open = async () => {
    setBusy(true);
    setErr("");
    try {
      const b = await whatsappApi({ action: "media", id });
      if (!b.success) return setErr(String(b.error || "No se pudo."));
      const bytes = Uint8Array.from(atob(String(b.data)), (c) => c.charCodeAt(0));
      setSrc(URL.createObjectURL(new Blob([bytes], { type: String(b.mime || type) })));
    } catch {
      setErr("Sin conexión.");
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => () => (src ? URL.revokeObjectURL(src) : undefined), [src]);
  if (!src)
    return (
      <div className="my-1">
        <button onClick={() => void open()} disabled={busy} className="rounded-xl border border-zinc-600 px-3 py-1.5 text-xs font-bold">
          {busy ? "Bajando…" : label}
        </button>
        {err && <p className="text-[11px] text-red-300">{err}</p>}
      </div>
    );
  if (kind === "image" || kind === "sticker")
    // eslint-disable-next-line @next/next/no-img-element -- foto del cliente bajada de Meta (blob)
    return <img src={src} alt="Foto del cliente" className="my-1 max-h-72 rounded-xl" />;
  if (kind === "audio") return <audio src={src} controls className="my-1 w-64" />;
  if (kind === "video") return <video src={src} controls className="my-1 max-h-72 rounded-xl" />;
  return (
    <a href={src} download className="my-1 block text-xs font-bold text-sky-300 underline">
      Descargar archivo
    </a>
  );
}

// ------------------------------------------------------------ avisos: link o bot

function NoticesTab({ account, onSave }: { account: Account; onSave: (patch: Record<string, unknown>) => Promise<void> }) {
  const [methods, setMethods] = useState<WaMethods>(account.methods);
  const [cap, setCap] = useState(String(account.spendCap));
  const changed = WA_KINDS.some((k) => methods[k.id] !== account.methods[k.id]) || Number(cap) !== account.spendCap;
  return (
    <div className="space-y-4">
      <div className={card}>
        <p className="text-lg font-black">¿Cómo se manda cada aviso?</p>
        <div className="mt-2 grid gap-2 text-sm text-zinc-300 sm:grid-cols-2">
          <p className="rounded-2xl border border-zinc-800 bg-black p-3">
            <b>🔗 Link (gratis siempre).</b> Se abre WhatsApp con el mensaje escrito y alguien le da enviar. Lo manda una persona desde tu app: Meta no lo cobra, aunque el cliente no te haya escrito.
          </p>
          <p className="rounded-2xl border border-zinc-800 bg-black p-3">
            <b>🤖 Bot (automático).</b> Se manda solo, sin abrir WhatsApp. Es gratis si el cliente te escribió en las últimas 24 horas (hasta {WA_FREE_SERVICE.toLocaleString("es-MX")} al mes; después aprox. {money(WA_PRICES.service)} c/u). Si no te ha escrito, Meta cobra aprox. {money(WA_PRICES.utility)} por aviso y {money(WA_PRICES.marketing)} por promoción: B-POS te pregunta antes de mandarlo.
          </p>
        </div>
        <p className="mt-2 text-xs text-zinc-500">Precios aproximados de Meta para México; Meta cobra en dólares a la tarjeta que registraste con ellos y los cambia de vez en cuando.</p>
        {!account.connected && <p className="mt-3 rounded-2xl border border-yellow-500/50 bg-yellow-500/10 p-3 text-sm text-yellow-100">Mientras no conectes tu número, todo se manda por link.</p>}
      </div>
      <div className={`${card} space-y-2`}>
        {WA_KINDS.map((k) => (
          <div key={k.id} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-zinc-800 bg-black p-3">
            <div>
              <p className="font-black">{k.label}</p>
              <p className="text-xs text-zinc-500">
                {k.hint} · fuera de 24 h con bot: aprox. {money(WA_PRICES[k.category])}
              </p>
            </div>
            <div className="flex gap-1">
              {(["link", "bot"] as const).map((m) => (
                <button
                  key={m}
                  disabled={!account.connected && m === "bot"}
                  onClick={() => setMethods({ ...methods, [k.id]: m })}
                  className={`rounded-xl border px-3 py-2 text-sm font-black disabled:opacity-30 ${methods[k.id] === m ? "border-[#25d366] bg-[#25d366]/15 text-[#25d366]" : "border-zinc-700 text-zinc-400"}`}
                >
                  {m === "link" ? "🔗 Link" : "🤖 Bot"}
                </button>
              ))}
            </div>
          </div>
        ))}
        {k_bulkHint(methods)}
        <label className="block rounded-2xl border border-zinc-800 bg-black p-3 text-sm">
          <span className="font-black">Tope de gasto con Meta al mes (pesos)</span>
          <span className="block text-xs text-zinc-500">Al llegar, nada que cueste sale por el bot ni desde B-POS: todo se ofrece por link (gratis). Con 0 nunca se gasta nada.</span>
          <input value={cap} onChange={(e) => setCap(e.target.value.replace(/[^0-9]/g, "").slice(0, 6))} inputMode="numeric" className={`${input} mt-2 max-w-40`} />
        </label>
        <button disabled={!changed} onClick={() => void onSave({ methods, spendCap: Number(cap) || 0 })} className="w-full rounded-2xl bg-[#25d366] py-3 font-black text-black disabled:opacity-40">
          Guardar
        </button>
      </div>
    </div>
  );
}

function k_bulkHint(methods: WaMethods) {
  if (methods.campana !== "link") return null;
  return (
    <p className="rounded-2xl border border-zinc-800 p-3 text-xs text-zinc-400">
      💡 Promociones por link: van bien para pocos clientes. Si mandas el mismo mensaje a muchos desde tu app, WhatsApp puede marcarte como spam; para muchas, mejor con bot.
    </p>
  );
}

// ------------------------------------------------------------ bot

function BotTab({ account, ai, onSave }: { account: Account; ai: boolean; onSave: (patch: Record<string, unknown>) => Promise<void> }) {
  const [instructions, setInstructions] = useState(account.instructions);
  return (
    <div className="space-y-4">
      <div className={card}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-lg font-black">🤖 El bot contesta solo</p>
            <p className="text-sm text-zinc-400">Con tu menú, precios y horario de hoy. Guarda a cada cliente (a nombre de quién, domicilio o recoger, dirección o ubicación) y te pasa la plática cuando no sabe algo o toma un pedido.</p>
          </div>
          <button
            disabled={!account.connected || (!ai && !account.botEnabled)}
            onClick={() => void onSave({ botEnabled: !account.botEnabled })}
            className={`rounded-2xl px-5 py-3 font-black disabled:opacity-40 ${account.botEnabled ? "bg-[#25d366] text-black" : "border border-zinc-600"}`}
          >
            {account.botEnabled ? "Prendido ✓" : "Apagado"}
          </button>
        </div>
        {!account.connected && <p className="mt-3 text-sm text-yellow-200">Primero conecta tu número.</p>}
        {account.connected && !ai && <p className="mt-3 text-sm text-yellow-200">El bot que contesta con IA viene en el plan Max. Sin él, B-POS de todos modos guarda las pláticas y los avisos por link o bot funcionan.</p>}
        <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-zinc-400">
          <li>Si contestas tú desde tu celular, el bot se calla 30 minutos con ese cliente.</li>
          <li>Cuando un cliente pide a una persona o deja un pedido por chat, sale un aviso en la caja.</li>
          <li>Responder a quien te escribe es gratis hasta {WA_FREE_SERVICE.toLocaleString("es-MX")} mensajes al mes.</li>
        </ul>
      </div>
      <div className={card}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-lg font-black">✍️ Permitir contestar desde B-POS</p>
            <p className="text-sm text-zinc-400">Si lo prendes, en Chats aparece la cajita para escribir. Lo que se escribe ahí sale por la API de Meta (gratis dentro de las 24 horas, hasta {WA_FREE_SERVICE.toLocaleString("es-MX")} al mes). Además, cada usuario necesita el permiso «Contestar WhatsApp desde B-POS» (Configuración → Usuarios).</p>
          </div>
          <button disabled={!account.connected} onClick={() => void onSave({ allowReply: !account.allowReply })} className={`rounded-2xl px-5 py-3 font-black disabled:opacity-40 ${account.allowReply ? "bg-[#25d366] text-black" : "border border-zinc-600"}`}>
            {account.allowReply ? "Prendido ✓" : "Apagado"}
          </button>
        </div>
      </div>
      <MenuPhotos account={account} onSave={onSave} />
      <div className={card}>
        <p className="font-black">Instrucciones para el bot (opcional)</p>
        <p className="text-sm text-zinc-400">Lo que debe saber o cómo debe contestar. Ej.: «Los martes 2x1 en hamburguesas. El envío es gratis en la colonia Centro. Trata de usted.»</p>
        <textarea value={instructions} onChange={(e) => setInstructions(e.target.value.slice(0, 2000))} rows={6} className={`${input} mt-2`} />
        <button disabled={instructions === account.instructions} onClick={() => void onSave({ instructions })} className="mt-2 w-full rounded-2xl bg-white py-3 font-black text-black disabled:opacity-40">
          Guardar instrucciones
        </button>
      </div>
    </div>
  );
}

/** Fotos del menú físico: el bot las manda cuando le piden el menú, en vez de escribir la lista */
function MenuPhotos({ account, onSave }: { account: Account; onSave: (patch: Record<string, unknown>) => Promise<void> }) {
  const photos = account.menuPhotos || [];
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  async function add(files: FileList | null) {
    const list = [...(files || [])].slice(0, MENU_PHOTOS_MAX - photos.length);
    if (!list.length) return;
    setError("");
    try {
      const urls: string[] = [];
      for (const [i, file] of list.entries()) {
        setBusy(list.length > 1 ? `Subiendo ${i + 1} de ${list.length}...` : "Subiendo...");
        urls.push(await uploadBusinessJpeg(file, "whatsapp-menu"));
      }
      await onSave({ menuPhotos: [...photos, ...urls] });
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo subir la foto.");
    } finally {
      setBusy("");
    }
  }
  function move(i: number, d: -1 | 1) {
    const next = [...photos];
    const j = i + d;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    void onSave({ menuPhotos: next });
  }
  return (
    <div className={card}>
      <p className="text-lg font-black">📷 Fotos de tu menú</p>
      <p className="text-sm text-zinc-400">
        Sube las fotos de tu menú impreso (hasta {MENU_PHOTOS_MAX}). Cuando un cliente pida el menú, el bot le manda estas fotos con un mensaje corto y la liga para pedir, en vez de escribir toda la lista.
      </p>
      {photos.length > 0 && (
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
          {photos.map((url, i) => (
            <div key={url} className="overflow-hidden rounded-2xl border border-zinc-800">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={url} alt={`Menú ${i + 1}`} className="aspect-[3/4] w-full bg-zinc-900 object-cover" />
              <div className="flex items-center justify-between gap-1 p-2 text-sm">
                <span className="font-black text-zinc-400">{i + 1}</span>
                <div className="flex gap-1">
                  <button disabled={i === 0} onClick={() => move(i, -1)} className="rounded-lg border border-zinc-700 px-2 py-1 disabled:opacity-30" aria-label="Antes">←</button>
                  <button disabled={i === photos.length - 1} onClick={() => move(i, 1)} className="rounded-lg border border-zinc-700 px-2 py-1 disabled:opacity-30" aria-label="Después">→</button>
                  <button onClick={() => void onSave({ menuPhotos: photos.filter((p) => p !== url) })} className="rounded-lg border border-red-900 px-2 py-1 text-red-300">Quitar</button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
      {photos.length < MENU_PHOTOS_MAX && (
        <label className={`mt-3 block w-full cursor-pointer rounded-2xl border border-dashed border-zinc-600 py-4 text-center font-black ${busy ? "opacity-50" : "hover:bg-zinc-900"}`}>
          {busy || (photos.length ? "+ Agregar otra foto" : "+ Subir fotos del menú")}
          <input type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={Boolean(busy)} className="hidden" onChange={(e) => { void add(e.target.files); e.target.value = ""; }} />
        </label>
      )}
      {error && <p className="mt-2 text-sm text-red-300">{error}</p>}
      {!photos.length && <p className="mt-2 text-xs text-zinc-500">Sin fotos, el bot contesta con la liga de tu menú digital.</p>}
    </div>
  );
}

// ------------------------------------------------------------ conexión con Meta

function ConnectTab({ account, webhookUrl, onChange }: { account: Account; webhookUrl: string; onChange: (a: Account) => void }) {
  const [phoneNumberId, setPhoneNumberId] = useState(account.phoneNumberId);
  const [wabaId, setWabaId] = useState(account.wabaId);
  const [token, setToken] = useState("");
  const [appSecret, setAppSecret] = useState("");
  const [busy, setBusy] = useState(false);

  const copy = (text: string) => {
    void navigator.clipboard?.writeText(text).then(
      () => notify("Copiado."),
      () => notify("No se pudo copiar; selecciónalo y cópialo.", "error")
    );
  };

  const run = async (body: Record<string, unknown>, done: string) => {
    setBusy(true);
    try {
      const b = await whatsappApi(body);
      if (!b.success) return notify(String(b.error || "No se pudo."), "error");
      setToken("");
      setAppSecret("");
      onChange(b.account as Account);
      notify(done);
    } finally {
      setBusy(false);
    }
  };

  const templates = WA_TEMPLATES.map((t) => ({ t, s: account.templates[t.name] }));

  return (
    <div className="space-y-4">
      {account.connected && (
        <div className={`${card} border-[#25d366]/50`}>
          <p className="text-lg font-black text-[#25d366]">✅ Conectado: {account.displayPhone || account.phoneNumberId}</p>
          <p className="text-sm text-zinc-400">Token {account.tokenHint} · último aviso de Meta: {when(account.lastWebhookAt)}</p>
          {!account.lastWebhookAt && <p className="mt-2 text-sm text-yellow-200">Todavía no llega ningún mensaje. Revisa el paso 4 (webhook) y mándate un WhatsApp de prueba desde otro número.</p>}
        </div>
      )}

      <div className={`${card} space-y-3 text-sm text-zinc-300`}>
        <p className="text-lg font-black text-white">Cómo conectar tu número (una sola vez)</p>
        <p>
          <b>1.</b> Entra a <b>developers.facebook.com</b> con la cuenta de Facebook del negocio → «Mis apps» → «Crear app» → tipo «Empresa» → agrega el producto <b>WhatsApp</b>.
        </p>
        <p>
          <b>2.</b> En WhatsApp → «Configuración de la API» agrega tu número. Para seguir usando tu app de WhatsApp Business en el celular con el mismo número, elige <b>conectar tu número de WhatsApp Business existente</b> (coexistencia) y escanea el código desde tu app.
        </p>
        <p>
          <b>3.</b> Copia el <b>identificador del número de teléfono</b> y el <b>identificador de la cuenta de WhatsApp Business</b>. Crea un token <b>permanente</b> (Configuración del negocio → Usuarios del sistema → Generar token, con permisos whatsapp_business_messaging y whatsapp_business_management). La <b>clave secreta de la app</b> está en Configuración de la app → Básica. Pégalos abajo tú mismo.
        </p>
        <div>
          <p>
            <b>4.</b> En WhatsApp → Configuración → <b>Webhook</b>, pega esta dirección y este token de verificación, y suscríbete a <b>messages</b> y <b>smb_message_echoes</b>:
          </p>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <button onClick={() => copy(webhookUrl)} className="rounded-2xl border border-zinc-700 bg-black p-3 text-left font-mono text-xs break-all">
              {webhookUrl}
              <span className="mt-1 block font-sans text-[11px] text-zinc-500">Toca para copiar la dirección</span>
            </button>
            <button onClick={() => copy(account.verifyToken)} className="rounded-2xl border border-zinc-700 bg-black p-3 text-left font-mono text-xs break-all">
              {account.verifyToken}
              <span className="mt-1 block font-sans text-[11px] text-zinc-500">Toca para copiar el token de verificación</span>
            </button>
          </div>
        </div>
        <p>
          <b>5.</b> Agrega una tarjeta en Meta (Configuración del negocio → Pagos de WhatsApp). Responder a quien te escribe es gratis hasta {WA_FREE_SERVICE.toLocaleString("es-MX")} al mes; solo se cobra lo que tú decidas mandar con el bot.
        </p>
      </div>

      <FacebookConnect account={account} busy={busy} onConnect={(body) => run({ action: "coexistencia", ...body }, "¡Listo! Tu número quedó conectado y tu app de WhatsApp Business sigue funcionando.")} />

      <div className={`${card} space-y-3`}>
        <p className="text-lg font-black">Datos de Meta (a mano)</p>
        <p className="text-xs text-zinc-500">Solo si conectaste el número en Meta con código por SMS (sin la app de WhatsApp Business). Si usas la app en tu celular, usa «Conectar con Facebook» de arriba.</p>
        <label className="block text-sm text-zinc-400">
          Identificador del número de teléfono
          <input value={phoneNumberId} onChange={(e) => setPhoneNumberId(e.target.value.replace(/\D/g, ""))} className={input} inputMode="numeric" placeholder="Ej. 123456789012345" />
        </label>
        <label className="block text-sm text-zinc-400">
          Identificador de la cuenta de WhatsApp Business
          <input value={wabaId} onChange={(e) => setWabaId(e.target.value.replace(/\D/g, ""))} className={input} inputMode="numeric" placeholder="Ej. 109876543210987" />
        </label>
        <label className="block text-sm text-zinc-400">
          Token de acceso permanente {account.tokenHint && <span className="text-zinc-600">(guardado {account.tokenHint}; déjalo vacío para no cambiarlo)</span>}
          <input value={token} onChange={(e) => setToken(e.target.value.trim())} className={input} type="password" autoComplete="off" placeholder="EAAG…" />
        </label>
        <label className="block text-sm text-zinc-400">
          Clave secreta de la app {account.hasSecret && <span className="text-zinc-600">(guardada; déjala vacía para no cambiarla)</span>}
          <input value={appSecret} onChange={(e) => setAppSecret(e.target.value.trim())} className={input} type="password" autoComplete="off" />
        </label>
        <p className="text-xs text-zinc-500">El token y la clave se guardan cifrados en el servidor de B-POS y nunca se muestran otra vez.</p>
        <button
          disabled={busy || !phoneNumberId || !wabaId || (!token && !account.tokenHint) || (!appSecret && !account.hasSecret)}
          onClick={() => void run({ action: "conectar", phoneNumberId, wabaId, token, appSecret }, "¡Listo! Tu número quedó conectado.")}
          className="w-full rounded-2xl bg-[#25d366] py-3 font-black text-black disabled:opacity-40"
        >
          {busy ? "Revisando con Meta…" : account.connected ? "Guardar cambios" : "Conectar"}
        </button>
      </div>

      {account.connected && (
        <div className={`${card} space-y-2`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-lg font-black">Plantillas de Meta</p>
              <p className="text-sm text-zinc-400">Meta solo deja mandar estos mensajes a quien no te ha escrito en 24 horas. B-POS las da de alta solas; Meta las revisa (minutos u horas).</p>
            </div>
            <button disabled={busy} onClick={() => void run({ action: "plantillas" }, "Plantillas actualizadas.")} className="rounded-xl border border-zinc-600 px-3 py-2 text-sm font-bold">
              Revisar estado
            </button>
          </div>
          {templates.map(({ t, s }) => (
            <div key={t.name} className="rounded-2xl border border-zinc-800 bg-black p-3 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs text-zinc-400">{t.name}</span>
                <span className="font-bold">{s ? STATUS_LABEL[String(s.status).toUpperCase()] || s.status : "—"}</span>
              </div>
              <p className="mt-1 text-zinc-300">{t.body}</p>
              {s?.reason && <p className="mt-1 text-xs text-red-300">{s.reason}</p>}
            </div>
          ))}
        </div>
      )}

      {account.connected && (
        <button
          disabled={busy}
          onClick={async () => {
            if (await ask("¿Desconectar tu número de B-POS? El bot deja de contestar y todos los avisos se mandan por link. Tus clientes guardados se quedan.", { ok: "Desconectar" }))
              void run({ action: "desconectar" }, "Número desconectado.");
          }}
          className="w-full rounded-2xl border border-red-500/50 py-3 font-bold text-red-300"
        >
          Desconectar número
        </button>
      )}
    </div>
  );
}

// ------------------------------------------------------------ Conectar con Facebook (coexistencia)

type FbLoginResponse = { authResponse?: { code?: string } | null };
type FbSdk = { init: (o: Record<string, unknown>) => void; login: (cb: (r: FbLoginResponse) => void, o: Record<string, unknown>) => void };
const FB_KEY = "bpos_wa_fb";

/** Carga el SDK de Facebook una sola vez */
function loadFacebook(appId: string): Promise<FbSdk> {
  const w = window as unknown as { FB?: FbSdk; fbAsyncInit?: () => void; __bposFbApp?: string };
  if (w.FB && w.__bposFbApp === appId) return Promise.resolve(w.FB);
  return new Promise((resolve, reject) => {
    const init = () => {
      w.FB!.init({ appId, autoLogAppEvents: true, xfbml: false, version: "v23.0" });
      w.__bposFbApp = appId;
      resolve(w.FB!);
    };
    if (w.FB) return init();
    w.fbAsyncInit = init;
    const s = document.createElement("script");
    s.src = "https://connect.facebook.net/es_LA/sdk.js";
    s.async = true;
    s.defer = true;
    s.crossOrigin = "anonymous";
    s.onerror = () => reject(new Error("No se pudo cargar Facebook. Revisa tu internet o el bloqueador de anuncios."));
    document.body.appendChild(s);
  });
}

/**
 * La ventanita oficial de Meta: entras con el Facebook del negocio, eliges tu
 * número de WhatsApp Business y escaneas un QR con la app del celular. No
 * pide código por SMS y la app sigue funcionando (coexistencia).
 */
function FacebookConnect({ account, busy, onConnect }: { account: Account; busy: boolean; onConnect: (body: Record<string, unknown>) => Promise<void> }) {
  const saved = (() => {
    try {
      return JSON.parse(localStorage.getItem(FB_KEY) || "{}") as { appId?: string; configId?: string };
    } catch {
      return {};
    }
  })();
  const [appId, setAppId] = useState(saved.appId || "");
  const [configId, setConfigId] = useState(saved.configId || "");
  const [appSecret, setAppSecret] = useState("");
  const [sdk, setSdk] = useState<FbSdk | null>(null);
  const [status, setStatus] = useState("");
  const resultRef = useRef<{ wabaId: string; phoneNumberId: string } | null>(null);

  // El SDK se carga antes del clic: así la ventanita no la bloquea el navegador
  useEffect(() => {
    if (!/^\d{6,}$/.test(appId)) return;
    let alive = true;
    loadFacebook(appId)
      .then((fb) => alive && setSdk(fb))
      .catch((e: Error) => alive && setStatus(e.message));
    return () => {
      alive = false;
    };
  }, [appId]);

  // Lo que avisa la ventanita al terminar: la cuenta y el número
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!/(^|\.)facebook\.com$/.test(new URL(event.origin).hostname)) return;
      let data: { type?: string; event?: string; data?: { waba_id?: string; phone_number_id?: string; current_step?: string; error_message?: string } };
      try {
        data = typeof event.data === "string" ? JSON.parse(event.data) : event.data;
      } catch {
        return;
      }
      if (data?.type !== "WA_EMBEDDED_SIGNUP") return;
      if (String(data.event).startsWith("FINISH")) resultRef.current = { wabaId: data.data?.waba_id || "", phoneNumberId: data.data?.phone_number_id || "" };
      else if (data.event === "CANCEL") setStatus("Cerraste la ventanita antes de terminar. Vuelve a intentarlo.");
      else if (data.event === "ERROR") setStatus(`Meta: ${data.data?.error_message || "no se pudo conectar"}`);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  const start = () => {
    if (!sdk) return;
    localStorage.setItem(FB_KEY, JSON.stringify({ appId, configId }));
    setStatus("Sigue los pasos en la ventanita de Facebook…");
    resultRef.current = null;
    sdk.login(
      (r) => {
        const code = r.authResponse?.code;
        if (!code) return setStatus("No se terminó la conexión con Facebook.");
        setStatus("Conectando con B-POS…");
        // La cuenta llega por otro aviso: se espera un momento por ella
        let tries = 0;
        const wait = () => {
          const got = resultRef.current;
          if (got?.wabaId || tries++ > 20) {
            void onConnect({ appId, code, wabaId: got?.wabaId || "", phoneNumberId: got?.phoneNumberId || "", appSecret }).then(() => setStatus(""));
            setAppSecret("");
            return;
          }
          setTimeout(wait, 250);
        };
        wait();
      },
      {
        config_id: configId,
        response_type: "code",
        override_default_response_type: true,
        extras: { setup: {}, featureType: "whatsapp_business_app_onboarding", sessionInfoVersion: "3" },
      }
    );
  };

  const ready = /^\d{6,}$/.test(appId) && /^\d{6,}$/.test(configId) && (account.hasSecret || appSecret.length >= 16);
  return (
    <div className={`${card} space-y-3 border-[#25d366]/40`}>
      <p className="text-lg font-black text-[#25d366]">Conectar con Facebook (usas la app de WhatsApp Business)</p>
      <p className="text-sm text-zinc-300">
        Tu número sigue funcionando en la app del celular. No pide código por SMS: escaneas un QR con la app de WhatsApp Business.
      </p>
      <details className="rounded-2xl border border-zinc-800 bg-black p-3 text-sm text-zinc-400">
        <summary className="cursor-pointer font-bold text-zinc-200">Antes de usarlo (una vez, en developers.facebook.com)</summary>
        <ol className="mt-2 list-decimal space-y-1 pl-5">
          <li>En tu app: agrega el producto <b>Inicio de sesión con Facebook para empresas</b>.</li>
          <li>En su Configuración: deja en «Sí» el inicio con el SDK de JavaScript y agrega <b>www.bpos.com.mx</b> en dominios permitidos y <b>https://www.bpos.com.mx/</b> en URI de redireccionamiento.</li>
          <li>En Configuraciones → «Crear a partir de plantilla» → <b>WhatsApp Embedded Signup</b>. Copia el <b>identificador de la configuración</b>.</li>
          <li>El <b>identificador de la app</b> y la <b>clave secreta</b> están en Configuración de la app → Básica.</li>
          <li>En tu app de WhatsApp Business del celular: actualízala a la última versión.</li>
        </ol>
      </details>
      <label className="block text-sm text-zinc-400">
        Identificador de la app
        <input value={appId} onChange={(e) => setAppId(e.target.value.replace(/\D/g, ""))} className={input} inputMode="numeric" placeholder="Ej. 1163650756022897" />
      </label>
      <label className="block text-sm text-zinc-400">
        Identificador de la configuración (Embedded Signup)
        <input value={configId} onChange={(e) => setConfigId(e.target.value.replace(/\D/g, ""))} className={input} inputMode="numeric" />
      </label>
      <label className="block text-sm text-zinc-400">
        Clave secreta de la app {account.hasSecret && <span className="text-zinc-600">(guardada; déjala vacía para no cambiarla)</span>}
        <input value={appSecret} onChange={(e) => setAppSecret(e.target.value.trim())} className={input} type="password" autoComplete="off" />
      </label>
      <button disabled={busy || !ready || !sdk} onClick={start} className="w-full rounded-2xl bg-[#1877f2] py-3 font-black text-white disabled:opacity-40">
        {busy ? "Conectando…" : !sdk && /^\d{6,}$/.test(appId) ? "Cargando Facebook…" : "Conectar con Facebook"}
      </button>
      {status && <p className="text-sm font-bold text-yellow-200">{status}</p>}
    </div>
  );
}
