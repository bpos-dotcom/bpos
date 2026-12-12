"use client";
import QRCode from "qrcode";
import type { KitchenStation } from "@/data/products";
import type { BusinessSettings } from "@/lib/business-settings";
import type { OrderInterpretation } from "@/lib/bridge/interpret-order";
import { buildDeliveryTicket, ticketStations, type DeliveryTicket } from "@/lib/bridge/delivery-ticket";
import { stationsByLine } from "@/lib/bridge/station-routing";
import { bagTicketHtml, stationTicketHtml, type PaperWidth, type TicketQr } from "@/lib/bridge/ticket-html";
import { ticketBrandName } from "@/lib/brands";
import { ticketLayoutKind, ticketQrFor } from "@/lib/ticket-layout";
import { getClubPromos, promoCodeUrl, promosActive, ticketCodeFor } from "@/lib/club-promos";
import { deviceAccount } from "@/lib/cloud/devices";
import { loadCloudAccount } from "@/lib/cloud/account";

export type OrderTicket = { target: KitchenStation | "Caja"; html: string; /** Cobro en efectivo: el Agent abre el cajón de dinero de la impresora de Caja */ drawer?: boolean };

/** Ancho del papel configurado en Configuración → Impresoras (58 u 80 mm). */
export function paperWidth(): PaperWidth {
  try {
    return Number(JSON.parse(localStorage.getItem("bpos_station_printers") || "{}")?.paperWidthMm) === 58 ? 58 : 80;
  } catch {
    return 80;
  }
}

/** SVG del QR del ticket de bolsa ("" si no hay texto configurado). */
export async function qrSvg(text: string) {
  if (!text.trim()) return "";
  return QRCode.toString(text.trim(), { type: "svg", margin: 0, errorCorrectionLevel: "M" });
}

/**
 * QR del ticket del cliente: el de siempre y, si la cuponera del club va en el
 * ticket, un QR único (reemplaza al de siempre, van los dos o uno solo que
 * lleva a la página unificada). Sin códigos guardados ni internet: el de siempre.
 */
export async function customerTicketQrs(ticket: { kind?: string; platform: string; orderId?: string }, settings: BusinessSettings, test = false): Promise<TicketQr[]> {
  const base = ticketQrFor(ticket, settings);
  const baseList: TicketQr[] = base.text ? [{ svg: await qrSvg(base.text), caption: base.caption }] : [];
  const promos = getClubPromos();
  // Prueba desde Promocionales: sale aunque falte un cupón o ese tipo de ticket no esté marcado
  if (!test && (!promos.ticket.on || !promosActive(promos) || !promos.ticket.kinds.includes(ticketLayoutKind(ticket)))) return baseList;
  let businessId = deviceAccount()?.businessId || "";
  if (!businessId) {
    const acc = await loadCloudAccount().catch(() => null);
    businessId = acc?.status === "ready" ? acc.businessId : "";
  }
  const code = businessId ? await ticketCodeFor(businessId, ticket.orderId ? `${ticket.platform}|${ticket.orderId}` : "") : "";
  if (!code) return baseList;
  const promo: TicketQr = { svg: await qrSvg(promoCodeUrl(code)), caption: promos.ticket.caption };
  return promos.ticket.mode === "both" ? [...baseList, promo] : [promo];
}

/**
 * Tickets propios de un pedido de delivery: uno por estación con solo lo
 * suyo y, si está activado, el de la bolsa con precios (va a Caja).
 */
export async function buildOrderTickets(
  order: {
    platform?: string;
    orderId?: string | null;
    rawText?: string;
    receivedAt?: string;
    bridgeReceivedAt?: string;
    total?: number;
    customer?: { name?: string | null };
    interpretation?: OrderInterpretation;
  },
  catalog: { products: { id: number | string; station?: string }[]; recipes: { productId: number; ingredientId: number }[] },
  settings: BusinessSettings,
  /** Lo que no tiene equivalencia va a esta estación ("Mandar de todos modos") */
  fallback?: KitchenStation
): Promise<{ ticket: DeliveryTicket; tickets: OrderTicket[] }> {
  const routing = stationsByLine(order.interpretation, catalog.products as { id: number | string; station?: KitchenStation }[], catalog.recipes, fallback);
  const ticket = buildDeliveryTicket(order, routing);
  const brand = ticketBrandName((order.interpretation?.products || []).map((p) => ({ id: p.productId, quantity: p.quantity })));
  if (brand) ticket.brand = brand;
  const paper = paperWidth();
  const tickets: OrderTicket[] = ticketStations(ticket).map((station) => ({
    target: station,
    html: stationTicketHtml(ticket, station, settings, paper),
  }));
  if (settings.bagTicketEnabled) {
    tickets.push({ target: "Caja", html: bagTicketHtml(ticket, settings, await customerTicketQrs(ticket, settings), paper) });
  }
  return { ticket, tickets };
}
