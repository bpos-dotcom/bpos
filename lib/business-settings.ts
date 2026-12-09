"use client";

import type { KitchenStation } from "@/data/products";
import { normalizeBusinessType, type BusinessType } from "@/lib/business-type";
import { DEFAULT_TICKET_LAYOUTS, normalizeTicketLayouts, type TicketLayouts } from "@/lib/ticket-layout";

const BUSINESS_SETTINGS_KEY = "bpos_business_settings";

export type BusinessSettings = {
  businessName: string;
  /** Restaurante, tienda o ferretería (lib/business-type.ts) */
  businessType: BusinessType;
  /** Tienda: si la venta no lleva nombre de cliente, va como este (ej. "Público en general") */
  walkInName: string;
  /** Dirección y correo del negocio (se capturan al crear la cuenta) */
  address: string;
  businessEmail: string;
  ownerWhatsapp: string;
  /** Logo del negocio en el menú lateral (data URL a color, "" = logo de B-POS) */
  brandLogo: string;
  /** Color del nombre del negocio en el menú lateral (#rrggbb) */
  brandColor: string;
  /** Tickets personalizados de delivery (estaciones y bolsa) */
  ticketLogo: string; // data URL en blanco y negro, listo para térmica ("" = sin logo)
  ticketPhone: string; // teléfono para pedidos directos
  ticketNotice: string; // aclaración del ticket de bolsa; acepta {plataforma} {negocio} {telefono}
  ticketFooter: string;
  ticketQrText: string; // URL o texto del QR ("" = sin QR)
  ticketQrCaption: string; // texto debajo del QR ("Escanea para pedir directo")
  ticketCutSpace: number; // milímetros en blanco al final de cada ticket para cortarlo a mano (0-60)
  fallbackStation: KitchenStation; // a dónde va lo que no tiene estación (renglón de delivery sin equivalencia)
  bagTicketEnabled: boolean;
  /** Diseño de los tickets (térmica: todo en negro) */
  ticketFontSize: TicketSize; // tamaño de letra
  ticketLogoSize: TicketSize;
  ticketShowCustomer: boolean;
  ticketShowChoices: boolean; // elecciones ("Elige tu...: Kansas city") y notas ("Sin cebolla")
  /** Configurador de tickets: qué va arriba, en el recuadro y junto a "Delivery" según DiDi/Uber/Rappi/Local */
  ticketLayouts: TicketLayouts;
  /** Propinas al cobrar (opcional): se preguntan en el cobro con estos porcentajes sugeridos */
  tipsEnabled: boolean;
  tipSuggestions: number[];
  /** Corte de caja al cerrar turno: por correo (llega solo, desde el servidor) y/o abriendo WhatsApp con el mensaje */
  cutEmailEnabled: boolean;
  cutEmail: string; // "" = el correo del negocio
  cutWhatsappEnabled: boolean;
  /** Formato del mensaje al repartidor (lib/driver-template.ts); "" = el de B-POS */
  driverTemplate: string;
  /** Liga de Google Maps del negocio para el repartidor ("" = se busca por la dirección) */
  businessMapsUrl: string;
};

export type TicketSize = "normal" | "grande" | "extra";
const SIZES: TicketSize[] = ["normal", "grande", "extra"];

export const DEFAULT_TICKET_NOTICE =
  "Los repartidores de {plataforma} no trabajan directamente para {negocio}. Si tienes algún problema, estamos para ayudarte. Dudas y pedidos directos: {telefono}";

const DEFAULT_SETTINGS: BusinessSettings = {
  businessName: "Mi negocio",
  businessType: "restaurante",
  walkInName: "Público en general",
  address: "",
  businessEmail: "",
  ownerWhatsapp: "",
  brandLogo: "",
  brandColor: "#f97316",
  ticketLogo: "",
  ticketPhone: "",
  ticketNotice: DEFAULT_TICKET_NOTICE,
  ticketFooter: "¡Gracias por tu pedido!",
  ticketQrText: "",
  ticketQrCaption: "Escanea para pedir directo",
  ticketCutSpace: 15,
  fallbackStation: "Cocina",
  bagTicketEnabled: true,
  ticketFontSize: "grande",
  ticketLogoSize: "grande",
  ticketShowCustomer: true,
  ticketShowChoices: true,
  ticketLayouts: DEFAULT_TICKET_LAYOUTS,
  tipsEnabled: false,
  tipSuggestions: [10, 15, 20],
  cutEmailEnabled: false,
  cutEmail: "",
  cutWhatsappEnabled: true,
  driverTemplate: "",
  businessMapsUrl: "",
};

function normalizePhone(value: string) {
  const digits = String(value || "").replace(/\D/g, "");
  if (digits.length === 10) return `52${digits}`;
  return digits;
}

function normalize(parsed: Partial<BusinessSettings>): BusinessSettings {
  const text = (value: unknown, fallback: string) => (typeof value === "string" ? value : fallback);
  return {
    businessName: String(parsed.businessName || DEFAULT_SETTINGS.businessName).trim(),
    businessType: normalizeBusinessType(parsed.businessType),
    walkInName: text(parsed.walkInName, DEFAULT_SETTINGS.walkInName).trim().slice(0, 60) || DEFAULT_SETTINGS.walkInName,
    address: text(parsed.address, "").trim().slice(0, 200),
    businessEmail: text(parsed.businessEmail, "").trim().toLowerCase().slice(0, 120),
    ownerWhatsapp: normalizePhone(String(parsed.ownerWhatsapp || "")),
    brandLogo: text(parsed.brandLogo, "").startsWith("data:image/") ? text(parsed.brandLogo, "") : "",
    brandColor: /^#[0-9a-f]{6}$/i.test(text(parsed.brandColor, "")) ? text(parsed.brandColor, "") : DEFAULT_SETTINGS.brandColor,
    ticketLogo: text(parsed.ticketLogo, "").startsWith("data:image/") ? text(parsed.ticketLogo, "") : "",
    ticketPhone: text(parsed.ticketPhone, "").trim(),
    ticketNotice: text(parsed.ticketNotice, DEFAULT_SETTINGS.ticketNotice).trim(),
    ticketFooter: text(parsed.ticketFooter, DEFAULT_SETTINGS.ticketFooter).trim(),
    ticketQrText: text(parsed.ticketQrText, "").trim(),
    ticketQrCaption: text(parsed.ticketQrCaption, DEFAULT_SETTINGS.ticketQrCaption).trim(),
    fallbackStation: (["Parrilla", "Freidora", "Barra", "Cocina"] as const).includes(parsed.fallbackStation as KitchenStation) ? (parsed.fallbackStation as KitchenStation) : DEFAULT_SETTINGS.fallbackStation,
    ticketCutSpace: Number.isFinite(Number(parsed.ticketCutSpace)) ? Math.min(60, Math.max(0, Math.round(Number(parsed.ticketCutSpace)))) : DEFAULT_SETTINGS.ticketCutSpace,
    bagTicketEnabled: parsed.bagTicketEnabled !== false,
    ticketFontSize: SIZES.includes(parsed.ticketFontSize as TicketSize) ? (parsed.ticketFontSize as TicketSize) : DEFAULT_SETTINGS.ticketFontSize,
    ticketLogoSize: SIZES.includes(parsed.ticketLogoSize as TicketSize) ? (parsed.ticketLogoSize as TicketSize) : DEFAULT_SETTINGS.ticketLogoSize,
    ticketShowCustomer: parsed.ticketShowCustomer !== false,
    ticketShowChoices: parsed.ticketShowChoices !== false,
    ticketLayouts: normalizeTicketLayouts(parsed.ticketLayouts),
    tipsEnabled: parsed.tipsEnabled === true,
    tipSuggestions: Array.isArray(parsed.tipSuggestions)
      ? Array.from(new Set(parsed.tipSuggestions.map((n) => Math.round(Number(n))).filter((n) => n > 0 && n <= 100))).sort((a, b) => a - b).slice(0, 4)
      : DEFAULT_SETTINGS.tipSuggestions,
    cutEmailEnabled: parsed.cutEmailEnabled === true,
    cutEmail: text(parsed.cutEmail, "").trim().toLowerCase().slice(0, 120),
    cutWhatsappEnabled: parsed.cutWhatsappEnabled !== false,
    driverTemplate: text(parsed.driverTemplate, "").slice(0, 3000),
    businessMapsUrl: /^https:\/\/\S+$/i.test(text(parsed.businessMapsUrl, "").trim()) ? text(parsed.businessMapsUrl, "").trim().slice(0, 500) : "",
  };
}

/** Correo al que llega el corte de caja automático ("" si no está activado o no hay correo). */
export function getCutEmail() {
  const s = getBusinessSettings();
  if (!s.cutEmailEnabled) return "";
  const email = s.cutEmail || s.businessEmail;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : "";
}

export function getBusinessSettings(): BusinessSettings {
  if (typeof window === "undefined") return DEFAULT_SETTINGS;

  try {
    const raw = localStorage.getItem(BUSINESS_SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    return normalize(JSON.parse(raw) as Partial<BusinessSettings>);
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveBusinessSettings(settings: Partial<BusinessSettings>) {
  const normalized = normalize({ ...getBusinessSettings(), ...settings });

  localStorage.setItem(BUSINESS_SETTINGS_KEY, JSON.stringify(normalized));
  window.dispatchEvent(new CustomEvent("bpos:business-settings-updated", { detail: normalized }));
  return normalized;
}

export function getOwnerWhatsapp() {
  return getBusinessSettings().ownerWhatsapp;
}

export function formatWhatsappForDisplay(value: string) {
  const phone = normalizePhone(value);
  if (phone.startsWith("52") && phone.length === 12) {
    return `+52 ${phone.slice(2, 5)} ${phone.slice(5, 8)} ${phone.slice(8)}`;
  }
  return phone ? `+${phone}` : "Sin configurar";
}
