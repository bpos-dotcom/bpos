"use client";
import { ask } from "@/components/layout/Dialogs";
/**
 * Clientes (Entrega 4): se arman solos con las ventas que traen nombre o
 * teléfono, con su historial, cuánto han gastado y qué piden. Pestaña de
 * Cupones: códigos de descuento para el POS y el menú digital.
 */
import { useEffect, useMemo, useState } from "react";
import { AppShell } from "@/components/layout/AppShell";
import { getBusinessSettings } from "@/lib/business-settings";
import {
  CAMPAIGNS,
  CUSTOMERS_EVENT,
  LOCAL_ORIGIN,
  SEGMENTS,
  buildCustomers,
  mergeWaContacts,
  type WaCustomer,
  campaignCustomers,
  customerWhatsapp,
  fetchAccountPhones,
  fetchClubMembers,
  type ClubMember,
  fillCampaign,
  markContacted,
  saveCustomerNote,
  type CampaignKind,
  type Customer,
  type Segment,
} from "@/lib/customers";
import { COUPONS_EVENT, couponLabel, couponState, deleteCoupon, getCoupons, newCoupon, normalizeCode, saveCoupon, type Coupon } from "@/lib/coupons";
import { getDigitalMenu } from "@/lib/digital-menu";
import { balanceLabel, clubName, getLoyalty, howItWorks, welcomeLabel } from "@/lib/loyalty";
import { PUSH_SERVER } from "@/lib/push/rules";
import { exportCustomers } from "@/lib/exports";
import { loadReportSources } from "@/lib/reports";
import { archivedNotice, useArchivedOrders } from "@/lib/use-archived-orders";
import { mergeOrders } from "@/lib/order-archive";

/** Desde cuándo se cuentan las compras de cada cliente (todo el historial) */
const HISTORY_START = new Date(2020, 0, 1);
import { whatsappTarget } from "@/lib/whatsapp";
import { getWaConnected, sendToCustomer, whatsappApi, type SendOutcome } from "@/lib/wa/client";

const card = "rounded-3xl border border-zinc-800 bg-zinc-950 p-5";
const input = "w-full rounded-2xl border border-zinc-800 bg-black px-4 py-3 text-white";
const label = "block text-sm font-bold text-zinc-300";
const money = (n: number) => `$${Number(n || 0).toLocaleString("es-MX", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const date = (iso: string) => new Date(iso).toLocaleDateString("es-MX", { day: "numeric", month: "short", year: "2-digit" });
const daysAgo = (iso: string) => {
  const d = Math.floor((Date.now() - Date.parse(iso)) / 86400000);
  return d <= 0 ? "hoy" : d === 1 ? "ayer" : `hace ${d} días`;
};

// ------------------------------------------------------------ clientes

/**
 * Mensajes listos para WhatsApp (se pueden editar antes de mandarlos):
 * saludo con el menú, bienvenida al club (regalo, cómo se juntan y la
 * tarjeta de Google Wallet, según Configuración → Club), recordatorio de
 * "te extrañamos" y regalar un cupón.
 */
function customerMessage(kind: string, customer: Customer, coupon: Coupon | undefined, member: ClubMember | undefined) {
  const business = getBusinessSettings().businessName || "nosotros";
  const slug = getDigitalMenu().slug;
  const menuLink = slug ? `${PUSH_SERVER}/m/${slug}` : "";
  const clubLink = slug ? `${PUSH_SERVER}/fidelidad/${slug}` : "";
  const loyalty = getLoyalty();
  const club = clubName(loyalty, business);
  const first = customer.name === "Cliente" ? "" : customer.name.split(" ")[0];
  const hola = first ? `¡Hola ${first}!` : "¡Hola!";
  if (kind === "club") {
    const gift = welcomeLabel(loyalty);
    const unit = loyalty.kind === "sellos" ? "sellos" : loyalty.kind === "cashback" ? "saldo" : "puntos";
    return [
      `${hola} 🧡 Gracias por unirte a *${club}* de ${business}.`,
      gift ? `🎁 Por ser parte del club, tu regalo de bienvenida: ${gift}.` : "",
      `⭐ ${howItWorks(loyalty)}`,
      menuLink ? `📲 Te recomendamos pedir desde nuestro menú en línea entrando a tu cuenta, así cada pedido suma a tu tarjeta: ${menuLink}` : "",
      clubLink ? `💳 Agrega tu tarjeta a Google Wallet para ver tus ${unit} siempre a la mano: ${clubLink}` : "",
      "¡Te esperamos!",
    ]
      .filter(Boolean)
      .join("\n");
  }
  if (kind === "recordatorio") {
    return [
      `${hola} Te extrañamos en ${business} 🧡`,
      member && loyalty.enabled ? `Llevas ${balanceLabel(loyalty, member)} en ${club}, ¡ya casi!` : "",
      menuLink ? `¿Se te antoja algo? Pide aquí: ${menuLink}` : "¿Se te antoja algo? Aquí te esperamos.",
    ]
      .filter(Boolean)
      .join("\n");
  }
  if (coupon) return `${hola} 🧡 En ${business} te tenemos un regalo: usa el cupón *${coupon.code}* y obtén ${couponLabel(coupon)}.${menuLink ? `\nPide aquí: ${menuLink}` : ""}`;
  return `${hola} Te saludamos de ${business}. ${menuLink ? `Te dejamos nuestro menú: ${menuLink}` : ""}`.trim();
}

function CustomerDetail({ customer, coupons, member, onClose }: { customer: Customer; coupons: Coupon[]; member?: ClubMember; onClose: () => void }) {
  const [notes, setNotes] = useState(customer.notes);
  const usable = coupons.filter((c) => couponState(c) === "activo");
  const clubOn = getLoyalty().enabled;
  // Mensaje: "saludo", "club", "recordatorio" o "cupon:<id>"; se puede editar antes de abrir WhatsApp
  const [kind, setKind] = useState(member && clubOn ? "club" : customer.segment === "dormido" ? "recordatorio" : "saludo");
  const couponOf = (k: string) => usable.find((c) => `cupon:${c.id}` === k);
  const [message, setMessage] = useState(() => customerMessage(kind, customer, couponOf(kind), member));
  function pickKind(k: string) {
    setKind(k);
    setMessage(customerMessage(k, customer, couponOf(k), member));
  }
  const wa = customerWhatsapp(customer, message);

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur" onClick={onClose}>
      <aside className="h-full w-full max-w-lg overflow-y-auto border-l border-zinc-800 bg-zinc-950 p-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-2xl font-black">{customer.name}</h2>
            <p className="text-sm text-zinc-400">{customer.phone || "Sin teléfono"}{customer.address ? ` · ${customer.address}` : ""}</p>
            <span className={`mt-2 inline-block rounded-full px-3 py-1 text-xs font-black ${SEGMENTS[customer.segment].cls}`}>{SEGMENTS[customer.segment].label}</span>
          </div>
          <button onClick={onClose} className="rounded-xl border border-zinc-800 px-3 py-2 font-black">✕</button>
        </div>

        <div className="mt-4 grid grid-cols-3 gap-2 text-center">
          <div className="rounded-2xl bg-black p-3"><p className="text-xs text-zinc-500">Pedidos</p><p className="text-xl font-black">{customer.orders}</p></div>
          <div className="rounded-2xl bg-black p-3"><p className="text-xs text-zinc-500">Ha gastado</p><p className="text-xl font-black text-orange-400">{money(customer.spent)}</p></div>
          <div className="rounded-2xl bg-black p-3"><p className="text-xs text-zinc-500">Ticket prom.</p><p className="text-xl font-black">{money(customer.average)}</p></div>
        </div>
        <p className="mt-3 text-sm text-zinc-400">
          {customer.orders ? `Cliente desde ${date(customer.firstAt)} · último pedido ${daysAgo(customer.lastAt)}` : `Se unió ${daysAgo(customer.lastAt)} · todavía no compra`}
          {customer.channels.length ? ` · ${customer.channels.join(", ")}` : ""}
          {customer.coupons ? ` · usó ${customer.coupons} cupón(es)` : ""}
        </p>
        {customer.favorites.length > 0 && (
          <p className="mt-2 text-sm">
            <b>Lo que más pide:</b> {customer.favorites.map((f) => `${f.name} (${f.quantity})`).join(", ")}
          </p>
        )}

        {customer.phone && (
          <div className="mt-4 rounded-2xl border border-zinc-800 p-4">
            <p className="font-black">📲 Escribirle por WhatsApp</p>
            <select value={kind} onChange={(e) => pickKind(e.target.value)} className={`${input} mt-2 text-sm`} aria-label="Qué mensaje mandar">
              <option value="saludo">👋 Saludar y mandar el menú</option>
              {clubOn && <option value="club">🎟️ Bienvenida al club</option>}
              <option value="recordatorio">😴 Recordatorio: te extrañamos</option>
              {usable.map((c) => (
                <option key={c.id} value={`cupon:${c.id}`}>
                  🎁 Regalarle {c.code} · {couponLabel(c)}
                </option>
              ))}
            </select>
            <textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={7} className={`${input} mt-2 text-sm`} aria-label="Mensaje" />
            <p className="mt-1 text-[11px] text-zinc-500">Puedes cambiar el mensaje antes de abrir WhatsApp.</p>
            {wa && (
              <a href={wa} target={whatsappTarget(wa)} rel="noreferrer" className="mt-2 block rounded-2xl bg-[#25d366] py-3 text-center font-black text-white">
                Abrir WhatsApp
              </a>
            )}
          </div>
        )}

        <label className={`${label} mt-4`}>
          Notas (alergias, preferencias, cumpleaños...)
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} rows={3} className={`${input} mt-1`} />
        </label>
        <button onClick={() => saveCustomerNote(customer.key, customer.name, notes)} disabled={notes === customer.notes} className="mt-2 rounded-2xl bg-orange-500 px-4 py-2 font-black text-black disabled:opacity-40">
          Guardar nota
        </button>

        <h3 className="mt-6 font-black">Historial ({customer.visits.length})</h3>
        <div className="mt-2 space-y-2">
          {customer.visits.slice(0, 100).map((v, i) => (
            <div key={`${v.id}-${i}`} className="rounded-2xl bg-black p-3 text-sm">
              <div className="flex justify-between gap-2">
                <span className="font-black">{date(v.createdAt)} · {v.channel}</span>
                <span className="font-black text-orange-400">{money(v.total)}</span>
              </div>
              <p className="text-xs text-zinc-400">{v.items}</p>
              {v.coupon && <p className="text-xs text-emerald-400">Cupón {v.coupon}</p>}
            </div>
          ))}
        </div>
      </aside>
    </div>
  );
}

// ------------------------------------------------------------ campañas por WhatsApp

/** Mensaje inicial de cada campaña (editable). {nombre} se cambia por el nombre del cliente. */
function defaultCampaignText(kind: CampaignKind, coupon: Coupon | undefined) {
  const s = getBusinessSettings();
  const business = s.businessName || "nosotros";
  const slug = getDigitalMenu().slug;
  const menuLink = slug ? `${PUSH_SERVER}/m/${slug}` : "";
  const gift = coupon ? `Usa el cupón *${coupon.code}* y obtén ${couponLabel(coupon)}.` : "";
  if (kind === "dormidos") {
    return [`¡Hola {nombre}! Te extrañamos en ${business} 🧡`, gift || "Tenemos novedades en el menú que te van a gustar.", menuLink ? `Pide aquí: ${menuLink}` : ""].filter(Boolean).join("\n");
  }
  const loyalty = getLoyalty();
  const club = loyalty.enabled ? ` y únete a ${clubName(loyalty, business)}: ${welcomeLabel(loyalty) || howItWorks(loyalty)}` : "";
  return [
    `¡Hola {nombre}! Gracias por tu pedido en ${business} 🧡`,
    `Crea tu cuenta en nuestro menú para pedir más rápido la próxima vez${club}.`,
    gift,
    menuLink ? `Entra aquí y toca "Mi cuenta": ${menuLink}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

function CampaignPanel({ kind, customers, coupons, accountPhones, onClose }: { kind: CampaignKind; customers: Customer[]; coupons: Coupon[]; accountPhones: Set<string> | null; onClose: () => void }) {
  const [couponId, setCouponId] = useState("");
  const usable = coupons.filter((c) => couponState(c) === "activo");
  const coupon = usable.find((c) => c.id === couponId);
  const [text, setText] = useState(() => defaultCampaignText(kind, undefined));
  const [hideContacted, setHideContacted] = useState(true);
  const list = campaignCustomers(kind, customers, accountPhones || new Set()).filter((c) => !hideContacted || !c.contactedAt);
  const recentlyContacted = (c: Customer) => Boolean(c.contactedAt);

  function pickCoupon(id: string) {
    setCouponId(id);
    setText(defaultCampaignText(kind, usable.find((c) => c.id === id)));
  }

  function write(c: Customer) {
    const message = fillCampaign(text, c);
    if (!customerWhatsapp(c, message)) return;
    // Link (de fábrica) o bot, como se eligió en B-POS → WhatsApp → "Te extrañamos y promociones"
    const out = sendToCustomer({ kind: "campana", phone: c.phone, text: message, vars: { name: c.name, text: message, business: getBusinessSettings().businessName } });
    const done = (o: SendOutcome) => (o === "link" || o === "bot") && markContacted(c.key);
    if (out instanceof Promise) void out.then(done);
    else done(out);
  }

  return (
    <div className={`${card} border-[#25d366]/50`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-lg font-black">📣 {CAMPAIGNS[kind].label}</h3>
          <p className="text-sm text-zinc-400">{CAMPAIGNS[kind].hint}</p>
        </div>
        <button onClick={onClose} className="rounded-xl border border-zinc-800 px-3 py-2 font-black">✕</button>
      </div>
      {kind === "sin-cuenta" && accountPhones === null && <p className="mt-2 text-sm text-yellow-200">Revisando en la nube quién ya tiene cuenta…</p>}

      <div className="mt-4 grid gap-3 md:grid-cols-2">
        <label className={label}>
          Regalo (opcional)
          <select value={couponId} onChange={(e) => pickCoupon(e.target.value)} className={`${input} mt-1 text-sm`}>
            <option value="">Sin cupón</option>
            {usable.map((c) => (
              <option key={c.id} value={c.id}>
                {c.code} · {couponLabel(c)}
              </option>
            ))}
          </select>
          {usable.length === 0 && <span className="mt-1 block text-xs text-zinc-500">Crea cupones en la pestaña Cupones para regalar un descuento.</span>}
        </label>
        <label className={label}>
          Mensaje ({"{nombre}"} se cambia por el nombre de cada cliente)
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={5} maxLength={1000} className={`${input} mt-1 text-sm`} />
        </label>
      </div>
      <p className="mt-2 text-xs text-zinc-500">
        WhatsApp no permite mandar en bloque desde una liga: se abre un chat por cliente con el mensaje listo y tú solo tocas enviar. Cada uno queda marcado como &quot;ya le escribí&quot;.
      </p>
      <label className="mt-3 flex items-center gap-2 text-sm font-bold">
        <input type="checkbox" checked={hideContacted} onChange={(e) => setHideContacted(e.target.checked)} className="h-5 w-5 accent-orange-500" /> Ocultar a los que ya les escribí
      </label>

      <div className="mt-3 divide-y divide-zinc-900 rounded-2xl border border-zinc-800">
        {list.slice(0, 300).map((c) => (
          <div key={c.key} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
            <div>
              <p className="font-black">{c.name}</p>
              <p className="text-xs text-zinc-500">
                {c.phone} · {c.orders} pedido{c.orders === 1 ? "" : "s"} · {c.channels.join(", ")} · último {daysAgo(c.lastAt)}
                {c.contactedAt ? ` · le escribiste ${daysAgo(c.contactedAt)}` : ""}
              </p>
            </div>
            <button onClick={() => write(c)} className={`rounded-xl px-4 py-2 font-black ${recentlyContacted(c) ? "border border-zinc-700 text-zinc-300" : "bg-[#25d366] text-white"}`}>
              {recentlyContacted(c) ? "Escribir otra vez" : "Abrir WhatsApp"}
            </button>
          </div>
        ))}
        {list.length === 0 && <p className="p-6 text-center text-sm text-zinc-500">{hideContacted ? "Nadie pendiente: ya les escribiste a todos (o no hay clientes así)." : "No hay clientes en esta campaña."}</p>}
      </div>
    </div>
  );
}

function CustomersTab({ coupons }: { coupons: Coupon[] }) {
  const [allCustomers, setCustomers] = useState<Customer[]>([]);
  // De dónde compran: todos, Locales (clientes directos) o una app de delivery
  const [origin, setOrigin] = useState("todos");
  const [query, setQuery] = useState("");
  const [segment, setSegment] = useState<Segment | "todos" | "club">("todos");
  /** Miembros del club (null = todavía no se consulta) */
  const [club, setClub] = useState<ClubMember[] | null>(null);
  const loyalty = getLoyalty();
  const clubLabel = clubName(loyalty, getBusinessSettings().businessName || "");
  const [sort, setSort] = useState<"reciente" | "gasto" | "pedidos">("reciente");
  const [open, setOpen] = useState<Customer | null>(null);
  const [campaign, setCampaign] = useState<CampaignKind | null>(null);
  /** Teléfonos con cuenta en el menú digital (null = todavía no se consulta) */
  const [accountPhones, setAccountPhones] = useState<Set<string> | null>(null);

  // Las compras de antes del mes pasado ya no están en la caja: se traen de la nube
  const archived = useArchivedOrders(HISTORY_START, null);
  const cloudNotice = archivedNotice(archived);
  useEffect(() => {
    // Más los que guardó el bot de WhatsApp (si hay número conectado)
    let wa: WaCustomer[] = [];
    const load = () => setCustomers(mergeWaContacts(buildCustomers(mergeOrders(loadReportSources().orders, archived.orders)), wa));
    load();
    if (getWaConnected())
      void whatsappApi({ action: "contactos" })
        .then((b) => {
          if (!b.success || !Array.isArray(b.contacts)) return;
          wa = b.contacts as WaCustomer[];
          load();
        })
        .catch(() => undefined);
    fetchAccountPhones()
      .then(setAccountPhones)
      .catch(() => setAccountPhones(new Set()));
    fetchClubMembers()
      .then(setClub)
      .catch(() => setClub([]));
    window.addEventListener("bpos:orders-updated", load);
    window.addEventListener(CUSTOMERS_EVENT, load);
    return () => {
      window.removeEventListener("bpos:orders-updated", load);
      window.removeEventListener(CUSTOMERS_EVENT, load);
    };
  }, [archived.orders]);

  const origins = useMemo(() => {
    const c = new Map<string, number>();
    allCustomers.forEach((x) => x.origins.forEach((o) => c.set(o, (c.get(o) || 0) + 1)));
    // Locales primero; luego las apps de más a menos clientes
    return [...c.entries()].sort((a, b) => (a[0] === LOCAL_ORIGIN ? -1 : b[0] === LOCAL_ORIGIN ? 1 : b[1] - a[1]));
  }, [allCustomers]);
  const customers = useMemo(() => (origin === "todos" ? allCustomers : allCustomers.filter((c) => c.origins.includes(origin))), [allCustomers, origin]);

  const counts = useMemo(() => {
    const c: Record<string, number> = { todos: customers.length };
    customers.forEach((x) => (c[x.segment] = (c[x.segment] || 0) + 1));
    return c;
  }, [customers]);

  // Club: los miembros que ya compraron (por teléfono) y los registrados que todavía no compran
  const members = useMemo(() => new Map((club || []).map((m) => [m.phone, m])), [club]);
  const clubList = useMemo(() => {
    if (!club) return [] as Customer[];
    const buyers = customers.filter((c) => c.phone && members.has(c.phone));
    if (origin !== "todos" && origin !== LOCAL_ORIGIN) return buyers;
    const known = new Set(buyers.map((c) => c.phone));
    const noOrders: Customer[] = club
      .filter((m) => !known.has(m.phone))
      .map((m) => ({ key: `club:${m.phone}`, name: m.name || "Cliente", phone: m.phone, address: "", orders: 0, spent: 0, average: 0, firstAt: m.joinedAt, lastAt: m.joinedAt, favorites: [], channels: [], coupons: 0, notes: "", segment: "nuevo", visits: [], onlineOrders: 0, contactedAt: "", origins: [LOCAL_ORIGIN] }));
    return [...buyers, ...noOrders];
  }, [club, customers, members, origin]);
  const clubBalance = (m: ClubMember) => (loyalty.kind === "sellos" ? `${m.stamps} sello${m.stamps === 1 ? "" : "s"}` : loyalty.kind === "cashback" ? `${money(m.cashback)} de saldo` : `${m.points} pts`);

  const q = query.trim().toLowerCase();
  const shown = (segment === "club" ? clubList : customers)
    .filter((c) => (segment === "todos" || segment === "club" || c.segment === segment) && (!q || c.name.toLowerCase().includes(q) || c.phone.includes(q.replace(/\D/g, "") || "~")))
    .sort((a, b) => (sort === "gasto" ? b.spent - a.spent : sort === "pedidos" ? b.orders - a.orders : b.lastAt.localeCompare(a.lastAt)));
  const total = customers.reduce((s, c) => s + c.spent, 0);
  const repeat = customers.filter((c) => c.orders >= 2).length;

  return (
    <div className="space-y-5">
      {cloudNotice && <p className={`text-sm font-bold ${archived.error ? "text-red-300" : "text-sky-300"}`}>{cloudNotice}</p>}
      {origins.length > 1 && (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="De dónde compran">
          {[["todos", allCustomers.length] as [string, number], ...origins].map(([o, n]) => (
            <button
              key={o}
              onClick={() => setOrigin(o)}
              aria-pressed={origin === o}
              className={`rounded-2xl border px-4 py-2 text-sm font-black ${origin === o ? "border-white bg-white text-black" : "border-zinc-800 text-zinc-300 hover:border-zinc-600"}`}
            >
              {o === "todos" ? "🌐 Todos los clientes" : o === LOCAL_ORIGIN ? "🏠 Locales" : `🛵 ${o}`} ({n})
            </button>
          ))}
        </div>
      )}
      {origin === LOCAL_ORIGIN && <p className="-mt-2 text-xs text-zinc-500">Tus clientes directos: mostrador, domicilio, mesas, kiosco y menú digital.</p>}

      <div className="grid gap-4 md:grid-cols-4">
        <div className={card}><p className="text-sm text-zinc-400">Clientes</p><p className="text-4xl font-black">{customers.length}</p></div>
        <div className={card}><p className="text-sm text-zinc-400">Regresan (2+ pedidos)</p><p className="text-4xl font-black">{customers.length ? Math.round((repeat / customers.length) * 100) : 0}%</p></div>
        <div className={card}><p className="text-sm text-zinc-400">Gasto promedio por cliente</p><p className="text-4xl font-black">{money(customers.length ? total / customers.length : 0)}</p></div>
        <div className={card}><p className="text-sm text-zinc-400">Dormidos para recuperar</p><p className="text-4xl font-black text-red-400">{counts.dormido || 0}</p></div>
      </div>

      <div className="flex flex-wrap gap-2">
        {(["todos", "vip", "club", "frecuente", "nuevo", "dormido", "ocasional"] as const).map((s) =>
          s === "club" ? (
            loyalty.enabled && (
              <button
                key={s}
                onClick={() => setSegment("club")}
                title="Los que se registraron en tu club"
                className={`rounded-2xl border px-4 py-2 text-sm font-black ${segment === "club" ? "border-orange-500 bg-orange-500 text-black" : "border-zinc-800 text-zinc-300"}`}
              >
                🎟️ {clubLabel} ({club === null ? "…" : clubList.length})
              </button>
            )
          ) : (
            <button
              key={s}
              onClick={() => setSegment(s)}
              title={s === "todos" ? "" : SEGMENTS[s].hint}
              className={`rounded-2xl border px-4 py-2 text-sm font-black ${segment === s ? "border-orange-500 bg-orange-500 text-black" : "border-zinc-800 text-zinc-300"}`}
            >
              {s === "todos" ? "Todos" : SEGMENTS[s].label} ({counts[s] || 0})
            </button>
          )
        )}
      </div>
      {segment === "club" ? (
        <p className="text-sm text-zinc-400">Registrados en {clubLabel}. Los que todavía no compran salen con 0 pedidos.</p>
      ) : (
        segment !== "todos" && <p className="text-sm text-zinc-400">{SEGMENTS[segment].hint}</p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {shown.length > 0 && (
          <button onClick={() => exportCustomers(shown)} className="rounded-2xl border border-zinc-700 px-4 py-2 text-sm font-black">
            📥 Excel ({shown.length})
          </button>
        )}
        <span className="text-sm font-bold text-zinc-400">📣 Campañas por WhatsApp:</span>
        {(Object.keys(CAMPAIGNS) as CampaignKind[]).map((k) => {
          const n = campaignCustomers(k, customers, accountPhones || new Set()).length;
          return (
            <button
              key={k}
              onClick={() => setCampaign(campaign === k ? null : k)}
              className={`rounded-2xl border px-4 py-2 text-sm font-black ${campaign === k ? "border-[#25d366] bg-[#25d366] text-black" : "border-zinc-800 text-zinc-300"}`}
            >
              {CAMPAIGNS[k].label} ({k === "sin-cuenta" && accountPhones === null ? "…" : n})
            </button>
          );
        })}
      </div>
      {campaign && <CampaignPanel key={campaign} kind={campaign} customers={customers} coupons={coupons} accountPhones={accountPhones} onClose={() => setCampaign(null)} />}

      <div className="flex flex-wrap gap-2">
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="🔎 Buscar por nombre o teléfono" className={`${input} min-w-0 flex-1`} />
        <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} className="rounded-2xl border border-zinc-800 bg-black px-4 py-3">
          <option value="reciente">Más recientes</option>
          <option value="gasto">Los que más gastan</option>
          <option value="pedidos">Más pedidos</option>
        </select>
      </div>

      <div className="overflow-x-auto rounded-3xl border border-zinc-800">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="bg-zinc-950 text-left text-xs text-zinc-500">
            <tr>
              <th className="px-4 py-3">Cliente</th>
              <th className="px-4 py-3">Tipo</th>
              <th className="px-4 py-3 text-right">Pedidos</th>
              <th className="px-4 py-3 text-right">Ha gastado</th>
              <th className="px-4 py-3">Último pedido</th>
            </tr>
          </thead>
          <tbody>
            {shown.slice(0, 500).map((c) => (
              <tr key={c.key} onClick={() => setOpen(c)} className="cursor-pointer border-t border-zinc-900 hover:bg-zinc-900">
                <td className="px-4 py-3">
                  <p className="font-black">{c.name}</p>
                  <p className="text-xs text-zinc-500">{c.phone || "sin teléfono"}</p>
                  {c.phone && members.has(c.phone) && (
                    <p className="mt-0.5 text-[11px] font-black text-orange-400">
                      🎟️ {clubLabel} · {clubBalance(members.get(c.phone)!)}
                    </p>
                  )}
                </td>
                <td className="px-4 py-3"><span className={`rounded-full px-2 py-1 text-xs font-black ${SEGMENTS[c.segment].cls}`}>{SEGMENTS[c.segment].label}</span></td>
                <td className="px-4 py-3 text-right font-black">{c.orders}</td>
                <td className="px-4 py-3 text-right font-black text-orange-400">{money(c.spent)}</td>
                <td className="px-4 py-3 text-zinc-400">{c.orders ? daysAgo(c.lastAt) : `sin pedidos · se unió ${daysAgo(c.lastAt)}`}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {shown.length === 0 && (
          <p className="p-8 text-center text-sm text-zinc-500">
            {segment === "club" && !q ? `Todavía nadie se ha unido a ${clubLabel}.` : customers.length ? "Nadie coincide con la búsqueda." : "Aún no hay clientes. Se agregan solos con cada venta que lleve nombre o teléfono (domicilio, menú digital o mostrador)."}
          </p>
        )}
      </div>
      {open && <CustomerDetail customer={open} coupons={coupons} member={open.phone ? members.get(open.phone) : undefined} onClose={() => setOpen(null)} />}
    </div>
  );
}

// ------------------------------------------------------------ cupones

const STATE_CLS: Record<ReturnType<typeof couponState>, string> = {
  activo: "bg-emerald-500/20 text-emerald-300",
  pausado: "bg-zinc-800 text-zinc-400",
  "por empezar": "bg-sky-500/20 text-sky-300",
  vencido: "bg-red-500/20 text-red-300",
  agotado: "bg-amber-500/20 text-amber-300",
};

function CouponForm({ initial, onDone }: { initial: Coupon; onDone: () => void }) {
  const [c, setC] = useState(initial);
  const [error, setError] = useState("");
  const set = (patch: Partial<Coupon>) => setC((x) => ({ ...x, ...patch }));
  const num = (v: string) => Math.max(0, Number(v) || 0);

  function save() {
    try {
      saveCoupon(c);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo guardar.");
    }
  }

  return (
    <div className={`${card} border-orange-500/60`}>
      <h3 className="text-lg font-black">{initial.code ? `Editar ${initial.code}` : "Nuevo cupón"}</h3>
      <div className="mt-4 grid gap-3 md:grid-cols-3">
        <label className={label}>
          Código
          <input value={c.code} onChange={(e) => set({ code: normalizeCode(e.target.value) })} placeholder="BURGER10" className={`${input} mt-1 font-mono uppercase`} />
        </label>
        <label className={label}>
          Tipo
          <select value={c.kind} onChange={(e) => set({ kind: e.target.value as Coupon["kind"] })} className={`${input} mt-1`}>
            <option value="percent">% de descuento</option>
            <option value="amount">$ pesos de descuento</option>
          </select>
        </label>
        <label className={label}>
          {c.kind === "percent" ? "Porcentaje %" : "Pesos $"}
          <input type="number" min={0} value={c.value || ""} onChange={(e) => set({ value: num(e.target.value) })} className={`${input} mt-1`} />
        </label>
        <label className={label}>
          Compra mínima $ (0 = cualquiera)
          <input type="number" min={0} value={c.minPurchase || ""} onChange={(e) => set({ minPurchase: num(e.target.value) })} className={`${input} mt-1`} />
        </label>
        {c.kind === "percent" && (
          <label className={label}>
            Descuento máximo $ (0 = sin tope)
            <input type="number" min={0} value={c.maxDiscount || ""} onChange={(e) => set({ maxDiscount: num(e.target.value) })} className={`${input} mt-1`} />
          </label>
        )}
        <label className={label}>
          Usos en total (0 = sin límite)
          <input type="number" min={0} value={c.maxUses || ""} onChange={(e) => set({ maxUses: Math.round(num(e.target.value)) })} className={`${input} mt-1`} />
        </label>
        <label className={label}>
          Desde (opcional)
          <input type="date" value={c.from} onChange={(e) => set({ from: e.target.value })} className={`${input} mt-1`} />
        </label>
        <label className={label}>
          Hasta (opcional)
          <input type="date" value={c.until} onChange={(e) => set({ until: e.target.value })} className={`${input} mt-1`} />
        </label>
        <label className={label}>
          Nota interna
          <input value={c.note} onChange={(e) => set({ note: e.target.value.slice(0, 80) })} placeholder="Campaña de Facebook" className={`${input} mt-1`} />
        </label>
      </div>
      <div className="mt-3 flex flex-wrap gap-4 text-sm font-bold">
        <label className="flex items-center gap-2"><input type="checkbox" checked={c.pos} onChange={(e) => set({ pos: e.target.checked })} className="h-5 w-5 accent-orange-500" /> Sirve en el POS (mostrador)</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={c.online} onChange={(e) => set({ online: e.target.checked })} className="h-5 w-5 accent-orange-500" /> Sirve en el menú digital</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={c.active} onChange={(e) => set({ active: e.target.checked })} className="h-5 w-5 accent-orange-500" /> Activo</label>
      </div>
      {c.value > 0 && <p className="mt-3 text-sm text-zinc-400">El cliente verá: <b className="text-white">{couponLabel(c)}</b></p>}
      {error && <p className="mt-2 text-sm font-bold text-red-300">{error}</p>}
      <div className="mt-4 flex gap-2">
        <button onClick={save} className="rounded-2xl bg-orange-500 px-5 py-3 font-black text-black">Guardar cupón</button>
        <button onClick={onDone} className="rounded-2xl border border-zinc-700 px-5 py-3 font-black">Cancelar</button>
      </div>
    </div>
  );
}

function CouponsTab({ coupons }: { coupons: Coupon[] }) {
  const [editing, setEditing] = useState<Coupon | null>(null);
  const sorted = [...coupons].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return (
    <div className="space-y-5">
      <div className={card}>
        <p className="text-sm text-zinc-400">
          Crea un código (ej. <b>BURGER10</b>) y compártelo. El cliente lo escribe al pedir en tu menú digital, o el cajero lo aplica al cobrar en el POS. Cada venta
          con cupón cuenta un uso; puedes ver quién lo usó en Clientes.
        </p>
        {!editing && (
          <button onClick={() => setEditing(newCoupon())} className="mt-3 rounded-2xl bg-orange-500 px-5 py-3 font-black text-black">
            + Nuevo cupón
          </button>
        )}
      </div>
      {editing && <CouponForm key={editing.id} initial={editing} onDone={() => setEditing(null)} />}
      <div className="grid gap-4 lg:grid-cols-2">
        {sorted.map((c) => {
          const state = couponState(c);
          return (
            <div key={c.id} className={card}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-mono text-2xl font-black tracking-wider">{c.code}</p>
                  <p className="text-sm text-zinc-300">{couponLabel(c)}</p>
                </div>
                <span className={`rounded-full px-3 py-1 text-xs font-black ${STATE_CLS[state]}`}>{state}</span>
              </div>
              <p className="mt-2 text-xs text-zinc-400">
                Usado {c.uses} {c.maxUses ? `de ${c.maxUses}` : ""} vez(es) · {[c.pos ? "POS" : "", c.online ? "Menú digital" : ""].filter(Boolean).join(" y ") || "ningún lado"}
                {c.from || c.until ? ` · ${c.from ? `desde ${c.from}` : ""} ${c.until ? `hasta ${c.until}` : ""}` : ""}
                {c.note ? ` · ${c.note}` : ""}
              </p>
              {c.maxUses > 0 && (
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-zinc-800">
                  <div className="h-full rounded-full bg-orange-500" style={{ width: `${Math.min(100, (c.uses / c.maxUses) * 100)}%` }} />
                </div>
              )}
              <div className="mt-3 flex flex-wrap gap-2">
                <button onClick={() => setEditing(c)} className="rounded-xl border border-zinc-700 px-3 py-1.5 text-xs font-black">Editar</button>
                <button onClick={() => saveCoupon({ ...c, active: !c.active })} className="rounded-xl border border-zinc-700 px-3 py-1.5 text-xs font-black">
                  {c.active ? "Pausar" : "Activar"}
                </button>
                <button
                  onClick={async () => {
                    if (await ask(`¿Borrar el cupón ${c.code}? Las ventas que lo usaron no cambian.`, { ok: "Borrar" })) deleteCoupon(c.id);
                  }}
                  className="rounded-xl border border-red-500/50 px-3 py-1.5 text-xs font-black text-red-300"
                >
                  Borrar
                </button>
              </div>
            </div>
          );
        })}
      </div>
      {coupons.length === 0 && !editing && <p className="rounded-3xl border border-dashed border-zinc-800 p-8 text-center text-sm text-zinc-500">Todavía no tienes cupones.</p>}
    </div>
  );
}

export default function ClientesPage() {
  const [tab, setTab] = useState<"clientes" | "cupones">("clientes");
  const [coupons, setCoupons] = useState<Coupon[]>([]);

  useEffect(() => {
    const load = () => setCoupons(getCoupons());
    load();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- pestaña pedida en la liga (?tab=cupones)
    if (new URLSearchParams(window.location.search).get("tab") === "cupones") setTab("cupones");
    window.addEventListener(COUPONS_EVENT, load);
    return () => window.removeEventListener(COUPONS_EVENT, load);
  }, []);

  return (
    <AppShell title="Clientes" subtitle="Tus clientes se agregan solos con cada venta que trae nombre o teléfono. Y tus cupones de descuento.">
      <div className="mb-5 flex gap-2">
        {(
          [
            ["clientes", "👥 Clientes"],
            ["cupones", `🎟️ Cupones (${coupons.length})`],
          ] as const
        ).map(([key, text]) => (
          <button key={key} onClick={() => setTab(key)} className={`rounded-2xl border px-5 py-3 font-black ${tab === key ? "border-orange-500 bg-orange-500 text-black" : "border-zinc-800 text-zinc-300"}`}>
            {text}
          </button>
        ))}
      </div>
      {tab === "clientes" ? <CustomersTab coupons={coupons} /> : <CouponsTab coupons={coupons} />}
    </AppShell>
  );
}
