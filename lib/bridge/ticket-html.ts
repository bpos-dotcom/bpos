import type { KitchenStation } from "@/data/products";
import type { BusinessSettings, TicketSize } from "@/lib/business-settings";
import type { DeliveryTicket, TicketItem } from "@/lib/bridge/delivery-ticket";
import { stationLabel } from "@/lib/kds-config";
import { normalizeTicketLayouts, ticketLayoutKind, ticketQrFor, type TicketField } from "@/lib/ticket-layout";

/**
 * Tickets propios (HTML) que el Agent dibuja al ancho real del papel y manda
 * a la térmica: 384 puntos en 58 mm, 576 en 80 mm (203 dpi).
 *
 * Reglas de térmica: todo en negro sólido (sin grises, sin cursivas ni
 * letra delgada, que salen tenues) y sin bloques negros grandes (en 58 mm
 * salen rayados): la estación va en un recuadro con marco grueso.
 */
export type PaperWidth = 58 | 80;

const FONT_SCALE: Record<TicketSize, number> = { normal: 1, grande: 1.2, extra: 1.45 };
const LOGO_HEIGHT: Record<TicketSize, number> = { normal: 70, grande: 100, extra: 135 };

function esc(value: unknown) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function money(value: number | null) {
  if (value === null || !Number.isFinite(value)) return "";
  const sign = value < 0 ? "-" : "";
  return `${sign}$${Math.abs(value).toFixed(2)}`;
}

/** "dom 8 nov 2026 · 4:52 p.m." */
function time(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const day = d.toLocaleDateString("es-MX", { weekday: "short", day: "numeric", month: "short", year: "numeric" }).replace(/,/g, "").replace(/ de /g, " ");
  return `${day} · ${d.toLocaleTimeString("es-MX", { hour: "numeric", minute: "2-digit" })}`;
}

function style(settings: BusinessSettings, paper: PaperWidth) {
  // Tamaño base pensado para leerse a un brazo de distancia
  const b = (paper === 58 ? 21 : 27) * FONT_SCALE[settings.ticketFontSize];
  const logo = LOGO_HEIGHT[settings.ticketLogoSize] * (paper === 58 ? 1 : 1.35);
  return `
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #fff; color: #000; overflow: hidden; }
  ::-webkit-scrollbar { display: none; }
  body { width: 100%; padding: 6px 4px ${14 + settings.ticketCutSpace * 8}px; font-family: Arial, Helvetica, sans-serif; font-size: ${b}px; line-height: 1.2; font-weight: 700; }
  .center { text-align: center; }
  .logo { display: block; margin: 0 auto 6px; max-width: 100%; max-height: ${logo}px; }
  .platform { font-size: ${b * 1.25}px; font-weight: 900; }
  .order { font-size: ${b * 1.55}px; font-weight: 900; line-height: 1.1; overflow-wrap: anywhere; }
  .meta { font-size: ${b}px; }
  .folio-wrap { text-align: center; margin: 4px 0 6px; }
  .folio { display: inline-block; max-width: 100%; padding: 2px 14px; border: 3px solid #000; font-size: ${b * 2.6}px; font-weight: 900; line-height: 1.05; letter-spacing: 1px; overflow-wrap: anywhere; }
  .folio.mid { font-size: ${b * 2}px; letter-spacing: 0; }
  .folio.long { font-size: ${b * 1.6}px; letter-spacing: 0; }
  .station { margin: 8px 0; padding: 4px 0; border: 5px solid #000; font-size: ${b * 1.6}px; font-weight: 900; letter-spacing: 1px; text-align: center; }
  .rule { border-top: 3px solid #000; margin: 8px 0; }
  .notes { margin: 8px 0; border: 4px solid #000; }
  .notes-title { background: #000; color: #fff; padding: 3px 0; font-size: ${b * 1.15}px; font-weight: 900; letter-spacing: 1px; text-align: center; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .notes-text { padding: 5px 6px; font-size: ${b * 1.15}px; font-weight: 900; overflow-wrap: anywhere; }
  .item { margin: 7px 0; }
  .row { display: flex; justify-content: space-between; gap: 8px; }
  .row .name { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  .price { flex-shrink: 0; white-space: nowrap; }
  .main { font-size: ${b * 1.3}px; font-weight: 900; }
  .main.priced { font-size: ${b * 1.1}px; }
  .sub { padding-left: ${b * 0.9}px; font-size: ${b}px; }
  .item-note { margin: 3px 0 3px ${b * 0.9}px; padding: 2px 5px; border: 2px solid #000; font-size: ${b * 1.05}px; font-weight: 900; overflow-wrap: anywhere; }
  .total { font-size: ${b * 1.45}px; font-weight: 900; }
  .notice { font-size: ${b * 0.95}px; text-align: center; margin-top: 6px; }
  .qr { display: block; margin: 8px auto 2px; width: ${b * 8}px; height: ${b * 8}px; }
  .qr svg { width: 100%; height: 100%; }
  .qr-caption { font-size: ${b * 0.95}px; text-align: center; }
`;
}

function page(settings: BusinessSettings, paper: PaperWidth, body: string) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>${style(settings, paper)}</style></head><body>${body}</body></html>`;
}

/** Tamaño del recuadro según lo largo del texto (un número corto se ve enorme; un nombre, más chico) */
function folioSize(text: string) {
  return text.length <= 5 ? "" : text.length <= 9 ? " mid" : " long";
}

function header(ticket: DeliveryTicket, settings: BusinessSettings) {
  // Configurador de tickets: cada tipo (DiDi, Uber, Rappi, Local) elige qué va arriba,
  // en el recuadro grande y junto a "Delivery"
  const layout = normalizeTicketLayouts(settings.ticketLayouts)[ticketLayoutKind(ticket)];
  const brandName = ticket.brand || settings.businessName;
  // Pedido de otra marca (multimarca): su nombre en lugar del logo del negocio, para empacarlo con su marca
  const top =
    layout.top === "none"
      ? ""
      : layout.top === "text"
        ? layout.topText.trim()
          ? `<div class="center platform">${esc(layout.topText.trim())}</div>`
          : ""
        : ticket.brand
          ? `<div class="center order">${esc(ticket.brand.toUpperCase())}</div>`
          : layout.top === "logo" && settings.ticketLogo
            ? `<img class="logo" src="${settings.ticketLogo}">`
            : `<div class="center platform">${esc(brandName)}</div>`;
  const customer = settings.ticketShowCustomer && ticket.customer ? ticket.customer : "";
  const number = String(ticket.orderId || "").trim();
  const value = (field: TicketField) => (field === "number" ? number : field === "customer" ? customer : "");
  // El recuadro nunca queda vacío si se eligió algo: sin nombre del cliente va el número (y al revés)
  let boxText = value(layout.box);
  if (!boxText && layout.box !== "none") boxText = value(layout.box === "number" ? "customer" : "number");
  const besideText = value(layout.beside) === boxText ? "" : value(layout.beside);
  const delivery = ticket.kind !== "mostrador";
  // Delivery: "DiDi Food" arriba y "Delivery · …"; local: de dónde vino (Mostrador, Mesa 3, Kiosco)
  const title = ticket.platform;
  const line = delivery ? ["Delivery", besideText].filter(Boolean).join(" · ") : besideText;
  // Nuestro número: en delivery siempre; en el local, si no salió ya en el recuadro o en el renglón
  const shown = boxText === number || besideText === number;
  const ours = delivery ? ticket.localNumber : shown ? "" : number;
  return `${top}
    <div class="center order">${esc(title)}</div>
    ${boxText ? `<div class="folio-wrap"><span class="folio${folioSize(boxText)}">${esc(boxText)}</span></div>` : ""}
    ${line ? `<div class="center platform">${esc(line)}</div>` : ""}
    ${ours ? `<div class="center meta">Pedido #${esc(ours)}</div>` : ""}
    <div class="center meta">${esc(time(ticket.receivedAt))}</div>
    ${ticket.waiter ? `<div class="center meta">Mesero: ${esc(ticket.waiter)}</div>` : ""}`;
}

/** Notas del pedido completo: solo la franja del título va en negro (bloques grandes salen rayados en 58 mm) */
function orderNotesBlock(ticket: DeliveryTicket) {
  if (!ticket.orderNotes?.length) return "";
  return `<div class="notes"><div class="notes-title">NOTAS DEL PEDIDO</div>${ticket.orderNotes.map((n) => `<div class="notes-text">${esc(n)}</div>`).join("")}</div>`;
}

/** Nota de ese artículo ("Sin chile y sin cebolla"): en un recuadro debajo de su nombre; las del pedido completo van arriba */
function itemNotesBox(notes: string[]) {
  return notes.length ? `<div class="item-note">${notes.map(esc).join("<br>")}</div>` : "";
}

function itemBlock(item: TicketItem, settings: BusinessSettings, withPrices: boolean, station?: KitchenStation) {
  // Combo: en la comanda solo las partes de esa estación; en el del cliente, todas
  const parts = (item.parts || [])
    .filter((p) => !station || p.station === station)
    .map((p) => `<div class="sub">» ${p.qty}x ${esc(p.name)}</div>${(p.extras || []).map((x) => `<div class="sub">&nbsp;&nbsp;* ${esc(x)}</div>`).join("")}`)
    .join("");
  // Lo que se cobró aparte siempre sale en el del cliente (cuadra con el total) y nunca en la comanda
  const details = item.choices
    .filter((c) => (c.charge ? withPrices : settings.ticketShowChoices))
    .map(
      (c) =>
        `<div class="sub row"><span class="name">${c.question ? `${esc(c.question)} ` : ""}» ${c.qty > 1 ? `${c.qty}x ` : ""}${esc(c.name)}</span>${
          withPrices && c.price ? `<span class="price">${money(c.price)}</span>` : ""
        }</div>`
    )
    .join("");
  // Notas y comentarios ("sin cebolla") siempre salen, aunque las opciones estén ocultas
  const notes = itemNotesBox(item.notes);
  const warn = !withPrices && item.pending ? `<div class="sub">!! SIN EQUIVALENCIA: revisar en el Bridge</div>` : "";
  return `<div class="item">
    <div class="row main${withPrices ? " priced" : ""}"><span class="name">${item.qty}x&nbsp;${esc(item.name)}</span>${withPrices ? `<span class="price">${money(item.price)}</span>` : ""}</div>${notes}${parts}${details}${warn}</div>`;
}

/**
 * Multidestino: lo que ve una estación extra (Freidora en un Boneless Burger
 * de Parrilla): su indicación, las opciones que le tocan y las notas.
 */
function extraBlock(item: TicketItem, station: KitchenStation, text: string, delivery: boolean) {
  // En delivery las opciones vienen como texto de la plataforma: se muestran todas
  const choices = item.choices.filter((c) => !c.price && (c.alsoAt ? c.alsoAt.includes(station) : delivery));
  return `<div class="item">
    <div class="row main"><span class="name">${item.qty}x&nbsp;${esc(text)}</span></div>${itemNotesBox(item.notes)}${choices
      .map((c) => `<div class="sub">${c.question ? `${esc(c.question)} ` : ""}» ${c.qty > 1 ? `${c.qty}x ` : ""}${esc(c.name)}</div>`)
      .join("")}<div class="sub">(para ${esc(item.name)})</div></div>`;
}

/** ¿Esta estación ve el producto completo, o solo su parte de multidestino? */
function mainHere(item: TicketItem, station: KitchenStation) {
  if (!item.extra?.some((e) => e.station === station)) return true;
  // Le toca además una parte del combo: ve el producto completo
  return Boolean(item.parts?.some((p) => p.station === station));
}

/** Ticket de una estación: encabezado + solo los productos que le tocan. */
export function stationTicketHtml(ticket: DeliveryTicket, station: KitchenStation, settings: BusinessSettings, paper: PaperWidth = 80) {
  const items = ticket.items.filter((i) => i.stations.includes(station));
  return page(
    settings,
    paper,
    `${header(ticket, settings)}
    <div class="station">${esc(stationLabel(station).toUpperCase())}</div>
    ${orderNotesBlock(ticket)}
    ${items
      .map((i) => {
        const extraHere = i.extra?.find((e) => e.station === station);
        return extraHere && !mainHere(i, station) ? extraBlock(i, station, extraHere.text, ticket.kind !== "mostrador") : itemBlock(i, settings, false, station);
      })
      .join("")}
    <div class="rule"></div>
    <div class="center meta">${items.reduce((s, i) => s + (i.parts?.some((p) => p.station === station) ? i.parts.filter((p) => p.station === station).reduce((n, p) => n + p.qty, 0) : i.qty), 0)} producto(s) · ${esc(stationLabel(station))}</div>`
  );
}

/** Aclaración con {plataforma} {negocio} {telefono} reemplazados. */
export function noticeText(ticket: DeliveryTicket, settings: BusinessSettings) {
  return settings.ticketNotice
    .replace(/\{plataforma\}/gi, ticket.platform)
    .replace(/\{negocio\}/gi, ticket.brand || settings.businessName)
    .replace(/\{telefono\}/gi, settings.ticketPhone || "");
}

/** Ticket del cliente: en delivery el de la bolsa (precios de la plataforma + aclaración); en mostrador, el de la venta. */
/** QR del ticket del cliente ya dibujado (el de siempre y/o el de la cuponera del club) */
export type TicketQr = { svg: string; caption: string };

export function bagTicketHtml(ticket: DeliveryTicket, settings: BusinessSettings, qrSvg: string | TicketQr[] = "", paper: PaperWidth = 80) {
  const qrs: TicketQr[] = Array.isArray(qrSvg) ? qrSvg.filter((q) => q.svg) : qrSvg ? [{ svg: qrSvg, caption: ticketQrFor(ticket, settings).caption }] : [];
  const charges = ticket.charges.map((c) => `<div class="row"><span class="name">${esc(c.label)}</span><span class="price">${money(c.amount)}</span></div>`).join("");
  return page(
    settings,
    paper,
    `${header(ticket, settings)}
    ${orderNotesBlock(ticket) || `<div class="rule"></div>`}
    ${ticket.items.map((i) => itemBlock(i, settings, true)).join("")}
    <div class="rule"></div>
    ${charges}
    ${ticket.total !== null ? `<div class="row total"><span class="name">TOTAL</span><span class="price">${money(ticket.total)}</span></div>` : ""}
    ${ticket.payment ? `<div class="row"><span class="name">Pago</span><span class="price">${esc(ticket.payment)}</span></div>` : ""}
    ${(ticket.footerRows || []).map((r) => `<div class="row"><span class="name">${esc(r.label)}</span><span class="price">${esc(r.value)}</span></div>`).join("")}
    <div class="rule"></div>
    ${settings.ticketNotice && ticket.kind !== "mostrador" ? `<div class="notice">${esc(noticeText(ticket, settings))}</div>` : ""}
    ${qrs.map((q) => `<div class="qr">${q.svg}</div>${q.caption ? `<div class="qr-caption">${esc(q.caption)}</div>` : ""}`).join("")}
    ${settings.ticketFooter ? `<div class="center platform" style="margin-top:6px">${esc(settings.ticketFooter)}</div>` : ""}`
  );
}

/**
 * Comprobante corto de la cena del personal: sin logo, sin precios, sin QR.
 * Solo negocio, quién, cuándo y qué pidió.
 */
export function staffMealTicketHtml(ticket: DeliveryTicket, staffName: string, settings: BusinessSettings, paper: PaperWidth = 80, by = "") {
  return page(
    settings,
    paper,
    `<div class="center platform">${esc(settings.businessName)}</div>
    <div class="station">CENA DEL PERSONAL</div>
    <div class="center order">${esc(staffName)}</div>
    <div class="center meta">${esc(time(ticket.receivedAt))}</div>
    <div class="center meta">Pedido #${esc(ticket.orderId)}</div>
    <div class="rule"></div>
    ${ticket.items.map((i) => itemBlock(i, settings, false)).join("")}
    <div class="rule"></div>
    <div class="center meta">Comprobante · sin costo${by && by !== staffName ? ` · marcó ${esc(by)}` : ""}</div>`
  );
}
