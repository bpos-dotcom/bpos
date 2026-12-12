/**
 * Menú digital (Configuración → Menú digital) de ESTA sucursal: si el menú
 * está publicado, si recibe pedidos, cómo (recoger, domicilio, mesa), su
 * horario y qué productos no se muestran (ocultos o agotados).
 *
 * Se guarda en localStorage "bpos_digital_menu" y la sincronización lo sube
 * a la nube por sucursal; de ahí lo lee la página pública /m/<liga>.
 * Lo usan la página pública y B-POS, así que no depende del navegador.
 */
import { normalizePromotions, type Promotion } from "@/lib/promotions";
import { lineLabel } from "@/lib/bulk-online";
import type { ModifierGroup, Product } from "@/data/products";
import { cleanSchedule, isOnSale, scheduleLabel, type SaleSchedule } from "@/lib/sale-schedule";

export const DIGITAL_MENU_KEY = "bpos_digital_menu";
export const DIGITAL_MENU_EVENT = "bpos:digital-menu-updated";

export type SoldOut = {
  /** Fin del agotado (ISO) o null = hasta que se vuelva a activar */
  until: string | null;
  at: string;
};

/** Botón de "Pide donde quieras": prendido y a dónde lleva */
export type ChannelLink = { on: boolean; url: string };

/**
 * Diseño del menú digital (Configuración → Menú digital → Diseño): cada
 * sección se puede apagar; las imágenes son direcciones en la nube.
 */
/** De qué lado van los textos y botones encima de una imagen */
export type Align = "left" | "center" | "right";
/** Colores del menú digital (y del kiosco): claro o oscuro */
export type MenuTheme = "light" | "dark";

/** Cómo se ven los platillos: tarjetas chicas, lista con descripción o fotos grandes */
export type MenuLayout = "tarjetas" | "lista" | "fotos";
export const MENU_LAYOUTS: Record<MenuLayout, { label: string; hint: string }> = {
  tarjetas: { label: "Tarjetas", hint: "Muchos platillos a la vista, en cuadritos con foto chica." },
  lista: { label: "Lista", hint: "Un renglón por platillo con foto a un lado y su descripción." },
  fotos: { label: "Fotos grandes", hint: "La foto manda: ideal si tus fotos son buenas." },
};

export type MenuDesign = {
  theme: MenuTheme;
  layout: MenuLayout;
  topBar: { on: boolean; text: string; city: string };
  hero: { on: boolean; image: string; eyebrow: string; title: string; highlight: string; text: string; badges: string[]; button: string; align: Align };
  featured: { on: boolean; productId: number | null; image: string; eyebrow: string; text: string; badge: string };
  top: { on: boolean; title: string; count: number };
  channels: {
    on: boolean;
    image: string;
    title: string;
    highlight: string;
    text: string;
    align: Align;
    whatsapp: ChannelLink;
    didi: ChannelLink;
    uber: ChannelLink;
    rappi: ChannelLink;
  };
  banner: { on: boolean; image: string; title: string; highlight: string; side: string };
};

export const DEFAULT_DESIGN: MenuDesign = {
  theme: "light",
  layout: "tarjetas",
  topBar: { on: true, text: "", city: "" },
  hero: { on: true, image: "", eyebrow: "", title: "", highlight: "", text: "", badges: ["", "", ""], button: "Ver menú", align: "left" },
  featured: { on: true, productId: null, image: "", eyebrow: "Combo destacado", text: "", badge: "El favorito" },
  top: { on: true, title: "Los más pedidos", count: 5 },
  channels: {
    on: true,
    image: "",
    title: "Pide",
    highlight: "donde quieras",
    text: "",
    align: "left",
    whatsapp: { on: true, url: "" },
    didi: { on: false, url: "" },
    uber: { on: false, url: "" },
    rappi: { on: false, url: "" },
  },
  banner: { on: false, image: "", title: "", highlight: "", side: "" },
};

/**
 * Menú con horario ("Desayunos" de 7 a 12): sus categorías solo se venden
 * en ese horario, en el POS y en internet. Una categoría que no está en
 * ningún menú se vende siempre; si está en dos, cuando aplique cualquiera.
 */
export type TimedMenu = { id: string; name: string; categories: string[]; schedule: SaleSchedule };

/**
 * Día festivo o especial (fecha exacta): ese día no se reciben pedidos en
 * internet, o se reciben en otro horario. Solo afecta al menú en línea,
 * kiosco y meseros (el POS sigue vendiendo).
 */
export type Holiday = { date: string; name: string; closed: boolean; from: string; to: string };

/** Datos para que el cliente transfiera */
export type BankInfo = { bank: string; clabe: string; holder: string };

export type DigitalMenuSettings = {
  /** El menú se ve en la liga pública */
  enabled: boolean;
  /** Además de verse, recibe pedidos */
  acceptOrders: boolean;
  /** Liga pública (bpos.com.mx/m/<slug>); se reserva en la nube */
  slug: string;
  pickup: boolean;
  delivery: boolean;
  deliveryFee: number;
  /** Envío a cotizar: el cliente pide sin costo de envío y el negocio lo pone al aceptar (viendo el mapa) */
  deliveryQuote: boolean;
  minOrder: number;
  /** Mesas con QR (0 = sin pedidos en mesa) */
  tables: number;
  /** Minutos que se le dicen al cliente al aceptar */
  prepMinutes: number;
  /** Horario para recibir pedidos (sin horario = siempre que esté abierto) */
  hours?: SaleSchedule;
  /** Más bloques de horario (ej. fin de semana con otras horas). Abierto si cualquiera aplica. */
  moreHours?: SaleSchedule[];
  /** Aviso arriba del menú ("Hoy 2x1 en papas") */
  notice: string;
  /** Pago al recoger o al recibir (forma antigua; ahora manda paymentsByType) */
  payments: { cash: boolean; card: boolean; transfer: boolean };
  /** Formas de pago que acepta cada tipo de pedido */
  paymentsByType: Record<OnlineOrderType, OnlinePayment[]>;
  /** Aceptar solos los pedidos (si hay caja abierta) */
  autoAccept: boolean;
  /** Al cambiar un pedido de estado, abrir WhatsApp con el aviso para el cliente (gratis, wa.me) */
  whatsappNotify: boolean;
  /** Pedidos programados (solo clientes con cuenta): anticipación mínima, días máximos y minutos antes para mandarlos a cocina */
  scheduling: { enabled: boolean; minMinutes: number; maxDays: number; leadMinutes: number };
  /** Liga para dejar reseña en Google (se ofrece a quien califica con 4 o 5 estrellas) */
  googleReviewUrl: string;
  /** Reservar mesa desde el menú: hasta cuántas personas, cuántos días antes y un aviso ("Llega 10 min antes") */
  reservations: { enabled: boolean; maxPeople: number; maxDays: number; note: string };
  /**
   * Orden de las categorías en el menú digital y en el POS, como lo acomoda
   * el negocio. Las que no estén aquí van después, en el orden del catálogo.
   */
  categoryOrder: string[];
  /** Orden de los productos dentro de su categoría (ids); los que no estén, después en el orden del catálogo */
  productOrder: number[];
  /** Barra de favoritos del POS (ids, en ese orden) */
  posFavorites: number[];
  /** Menús con horario (desayunos, comida, noche) */
  menus: TimedMenu[];
  /** Días festivos o especiales */
  holidays: Holiday[];
  /** Productos que no se muestran en el menú digital (ids) */
  hidden: number[];
  /** Productos agotados (también se ocultan) */
  soldOut: Record<string, SoldOut>;
  /** WhatsApp del negocio para pedidos (transferencia y botón de WhatsApp), 10 dígitos */
  whatsapp: string;
  bank: BankInfo;
  design: MenuDesign;
  /** Promociones que se aplican solas en el carrito (2x1, % , envío gratis…) */
  promotions: Promotion[];
};

export const DEFAULT_DIGITAL_MENU: DigitalMenuSettings = {
  enabled: false,
  acceptOrders: true,
  slug: "",
  pickup: true,
  delivery: false,
  deliveryFee: 0,
  deliveryQuote: false,
  minOrder: 0,
  tables: 0,
  prepMinutes: 20,
  notice: "",
  payments: { cash: true, card: true, transfer: false },
  paymentsByType: { Recoger: ["Efectivo", "Tarjeta"], Domicilio: ["Efectivo"], Mesa: ["Efectivo", "Tarjeta"] },
  autoAccept: false,
  whatsappNotify: true,
  scheduling: { enabled: true, minMinutes: 60, maxDays: 3, leadMinutes: 30 },
  googleReviewUrl: "",
  reservations: { enabled: false, maxPeople: 12, maxDays: 30, note: "" },
  categoryOrder: [],
  productOrder: [],
  posFavorites: [],
  menus: [],
  holidays: [],
  hidden: [],
  soldOut: {},
  whatsapp: "",
  bank: { bank: "", clabe: "", holder: "" },
  design: DEFAULT_DESIGN,
  promotions: [],
};

const str = (value: unknown, fallback: string, max = 200) => (typeof value === "string" ? value.slice(0, max) : fallback);
const bool = (value: unknown, fallback: boolean) => (typeof value === "boolean" ? value : fallback);
/** Solo direcciones https (fotos en la nube, ligas de DiDi/Uber/Rappi) */
const url = (value: unknown) => (typeof value === "string" && /^https:\/\/\S+$/i.test(value.trim()) ? value.trim().slice(0, 500) : "");
const align = (value: unknown): Align => (value === "center" || value === "right" ? value : "left");
const channel = (value: unknown, fallback: ChannelLink): ChannelLink => {
  const v = (value || {}) as Partial<ChannelLink>;
  return { on: bool(v.on, fallback.on), url: url(v.url) };
};

export function normalizeDesign(raw: unknown): MenuDesign {
  const r = (raw || {}) as Partial<{ [K in keyof MenuDesign]: Partial<MenuDesign[K]> }>;
  const d = DEFAULT_DESIGN;
  const badges = Array.isArray(r.hero?.badges) ? r.hero.badges : d.hero.badges;
  return {
    theme: r.theme === "dark" ? "dark" : "light",
    layout: r.layout === "lista" || r.layout === "fotos" ? r.layout : "tarjetas",
    topBar: { on: bool(r.topBar?.on, d.topBar.on), text: str(r.topBar?.text, "", 90), city: str(r.topBar?.city, "", 60) },
    hero: {
      on: bool(r.hero?.on, d.hero.on),
      image: url(r.hero?.image),
      eyebrow: str(r.hero?.eyebrow, "", 50),
      title: str(r.hero?.title, "", 40),
      highlight: str(r.hero?.highlight, "", 40),
      text: str(r.hero?.text, "", 200),
      badges: [0, 1, 2].map((i) => str(badges[i], "", 30)),
      button: str(r.hero?.button, d.hero.button, 30) || d.hero.button,
      align: align(r.hero?.align),
    },
    featured: {
      on: bool(r.featured?.on, d.featured.on),
      productId: Number.isFinite(Number(r.featured?.productId)) && r.featured?.productId !== null ? Number(r.featured?.productId) : null,
      image: url(r.featured?.image),
      eyebrow: str(r.featured?.eyebrow, d.featured.eyebrow, 40),
      text: str(r.featured?.text, "", 200),
      badge: str(r.featured?.badge, d.featured.badge, 30),
    },
    top: {
      on: bool(r.top?.on, d.top.on),
      title: str(r.top?.title, d.top.title, 40) || d.top.title,
      count: Math.round(num(r.top?.count, d.top.count, 3, 10)),
    },
    channels: {
      on: bool(r.channels?.on, d.channels.on),
      image: url(r.channels?.image),
      title: str(r.channels?.title, d.channels.title, 30),
      highlight: str(r.channels?.highlight, d.channels.highlight, 30),
      text: str(r.channels?.text, "", 120),
      align: align(r.channels?.align),
      whatsapp: channel(r.channels?.whatsapp, d.channels.whatsapp),
      didi: channel(r.channels?.didi, d.channels.didi),
      uber: channel(r.channels?.uber, d.channels.uber),
      rappi: channel(r.channels?.rappi, d.channels.rappi),
    },
    banner: {
      on: bool(r.banner?.on, d.banner.on),
      image: url(r.banner?.image),
      title: str(r.banner?.title, "", 40),
      highlight: str(r.banner?.highlight, "", 40),
      side: str(r.banner?.side, "", 60),
    },
  };
}

/** "Mercado Pago": el cliente paga en línea al pedir, con la cuenta que vinculó el negocio */
export const ONLINE_PAYMENTS = ["Efectivo", "Tarjeta", "Transferencia", "Mercado Pago"] as const;
export type OnlinePayment = (typeof ONLINE_PAYMENTS)[number];
const ORDER_TYPES = ["Recoger", "Domicilio", "Mesa"] as const;

/** Formas de pago por tipo de pedido; sin configurar, las de antes para todos. */
function normalizePaymentsByType(raw: unknown, old?: Partial<DigitalMenuSettings["payments"]>): Record<OnlineOrderType, OnlinePayment[]> {
  const legacy: OnlinePayment[] = [
    ...(old?.cash !== false ? (["Efectivo"] as const) : []),
    ...(old?.card !== false ? (["Tarjeta"] as const) : []),
    ...(old?.transfer === true ? (["Transferencia"] as const) : []),
  ];
  const r = (raw || {}) as Partial<Record<OnlineOrderType, unknown>>;
  return Object.fromEntries(
    ORDER_TYPES.map((t) => {
      const list = Array.isArray(r[t]) ? (r[t] as unknown[]).filter((p): p is OnlinePayment => (ONLINE_PAYMENTS as readonly unknown[]).includes(p)) : null;
      return [t, list ?? (raw ? [] : legacy.length ? legacy : ["Efectivo"])];
    })
  ) as Record<OnlineOrderType, OnlinePayment[]>;
}

/** "8711234567" → "528711234567" para wa.me ("" si no es un número válido) */
export function whatsappNumber(value: string) {
  const digits = String(value || "").replace(/\D/g, "");
  if (digits.length === 10) return `52${digits}`;
  if (digits.length === 12 && digits.startsWith("52")) return digits;
  if (digits.length === 13 && digits.startsWith("521")) return `52${digits.slice(3)}`;
  return "";
}

const num = (value: unknown, fallback: number, min = 0, max = 100000) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

/** Lista de ids sin repetir */
const ids = (value: unknown, max: number) =>
  Array.isArray(value) ? Array.from(new Set(value.map(Number).filter(Number.isFinite))).slice(0, max) : [];

const HHMM = /^\d{2}:\d{2}$/;

function normalizeTimedMenu(raw: unknown): TimedMenu | null {
  const m = (raw || {}) as Partial<TimedMenu>;
  const name = str(m.name, "", 40);
  if (!m.id && !name.trim()) return null;
  const s = (m.schedule || {}) as Partial<SaleSchedule>;
  return {
    id: str(m.id, "", 40) || `menu-${Date.now().toString(36)}`,
    name,
    categories: Array.isArray(m.categories) ? Array.from(new Set(m.categories.filter((c): c is string => typeof c === "string").map((c) => c.trim()).filter(Boolean))).slice(0, 60) : [],
    schedule: {
      days: Array.isArray(s.days) ? Array.from(new Set(s.days.map(Number).filter((d) => d >= 0 && d <= 6))) : [],
      from: HHMM.test(String(s.from || "")) ? String(s.from) : "",
      to: HHMM.test(String(s.to || "")) ? String(s.to) : "",
    },
  };
}

function normalizeHoliday(raw: unknown): Holiday | null {
  const h = (raw || {}) as Partial<Holiday>;
  const date = String(h.date || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  return {
    date,
    name: str(h.name, "", 40),
    closed: h.closed !== false,
    from: HHMM.test(String(h.from || "")) ? String(h.from) : "",
    to: HHMM.test(String(h.to || "")) ? String(h.to) : "",
  };
}

export function normalizeDigitalMenu(raw: Partial<DigitalMenuSettings> | null | undefined): DigitalMenuSettings {
  const r = raw || {};
  const soldOut: Record<string, SoldOut> = {};
  Object.entries(r.soldOut || {}).forEach(([id, s]) => {
    if (s && typeof s === "object") soldOut[id] = { until: typeof s.until === "string" ? s.until : null, at: String(s.at || "") };
  });
  return {
    enabled: r.enabled === true,
    acceptOrders: r.acceptOrders !== false,
    slug: typeof r.slug === "string" ? r.slug : "",
    pickup: r.pickup !== false,
    delivery: r.delivery === true,
    deliveryFee: num(r.deliveryFee, 0),
    deliveryQuote: r.deliveryQuote === true,
    minOrder: num(r.minOrder, 0),
    tables: Math.round(num(r.tables, 0, 0, 200)),
    prepMinutes: Math.round(num(r.prepMinutes, 20, 5, 240)),
    hours: r.hours,
    moreHours: Array.isArray(r.moreHours) ? r.moreHours.filter((h) => h && typeof h === "object" && Array.isArray(h.days)).slice(0, 6) : [],
    notice: typeof r.notice === "string" ? r.notice.slice(0, 200) : "",
    payments: {
      cash: r.payments?.cash !== false,
      card: r.payments?.card !== false,
      transfer: r.payments?.transfer === true,
    },
    paymentsByType: normalizePaymentsByType(r.paymentsByType, r.payments),
    autoAccept: r.autoAccept === true,
    whatsappNotify: r.whatsappNotify !== false,
    scheduling: {
      enabled: r.scheduling?.enabled !== false,
      minMinutes: Math.round(num(r.scheduling?.minMinutes, 60, 15, 24 * 60)),
      maxDays: Math.round(num(r.scheduling?.maxDays, 3, 0, 14)),
      leadMinutes: Math.round(num(r.scheduling?.leadMinutes, 30, 5, 180)),
    },
    googleReviewUrl: /^https:\/\/\S+$/i.test(String(r.googleReviewUrl || "").trim()) ? String(r.googleReviewUrl).trim().slice(0, 300) : "",
    reservations: {
      enabled: r.reservations?.enabled === true,
      maxPeople: Math.round(num(r.reservations?.maxPeople, 12, 1, 100)),
      maxDays: Math.round(num(r.reservations?.maxDays, 30, 1, 180)),
      note: str(r.reservations?.note, "", 200),
    },
    categoryOrder: Array.isArray(r.categoryOrder)
      ? Array.from(new Set(r.categoryOrder.filter((c): c is string => typeof c === "string").map((c) => c.trim().slice(0, 60)).filter(Boolean))).slice(0, 100)
      : [],
    productOrder: ids(r.productOrder, 2000),
    posFavorites: ids(r.posFavorites, 40),
    menus: Array.isArray(r.menus) ? r.menus.map(normalizeTimedMenu).filter((m): m is TimedMenu => Boolean(m)).slice(0, 12) : [],
    holidays: Array.isArray(r.holidays) ? r.holidays.map(normalizeHoliday).filter((h): h is Holiday => Boolean(h)).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 60) : [],
    hidden: Array.isArray(r.hidden) ? r.hidden.map(Number).filter(Number.isFinite) : [],
    soldOut,
    whatsapp: String(r.whatsapp || "").replace(/\D/g, "").slice(0, 13),
    bank: {
      bank: str(r.bank?.bank, "", 40),
      clabe: String(r.bank?.clabe || "").replace(/\D/g, "").slice(0, 18),
      holder: str(r.bank?.holder, "", 80),
    },
    design: normalizeDesign(r.design),
    promotions: normalizePromotions(r.promotions),
  };
}

/**
 * Acomoda las categorías según el orden del negocio: primero las del orden
 * guardado (en ese orden), después las demás como vienen del catálogo.
 */
export function sortCategories(categories: string[], order: string[]): string[] {
  const rank = new Map(order.map((c, i) => [c, i]));
  return [...categories].sort((a, b) => {
    const ra = rank.get(a);
    const rb = rank.get(b);
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return 0; // sort es estable: conservan el orden del catálogo
  });
}

/**
 * Productos en el orden del negocio: por categoría (su orden) y dentro de
 * cada una como se acomodaron. Lo que no está acomodado va después, como
 * viene del catálogo.
 */
export function sortProducts<T extends Pick<Product, "id" | "category">>(list: T[], categoryOrder: string[], productOrder: number[]): T[] {
  const cats = sortCategories(Array.from(new Set(list.map((p) => p.category || "Otros"))), categoryOrder);
  const catRank = new Map(cats.map((c, i) => [c, i]));
  const rank = new Map(productOrder.map((id, i) => [id, i]));
  return list
    .map((p, i) => ({ p, i }))
    .sort((a, b) => {
      const ca = (catRank.get(a.p.category || "Otros") ?? 0) - (catRank.get(b.p.category || "Otros") ?? 0);
      if (ca) return ca;
      const ra = rank.get(Number(a.p.id)) ?? Infinity;
      const rb = rank.get(Number(b.p.id)) ?? Infinity;
      return ra === rb ? a.i - b.i : ra - rb;
    })
    .map((x) => x.p);
}

/**
 * Menús con horario: "" si la categoría se vende ahora; si no, cuándo
 * ("Desayunos · Todos los días · 07:00 a 12:00").
 */
export function categoryOffMenu(menu: Partial<Pick<DigitalMenuSettings, "menus">>, category: string, now = new Date()) {
  const own = (menu.menus || []).filter((m) => m.categories.includes(category || "Otros"));
  if (own.length === 0 || own.some((m) => isOnSale(m.schedule, now))) return "";
  return own.map((m) => [m.name.trim(), scheduleLabel(m.schedule)].filter(Boolean).join(" · ")).join(" o ");
}

/** "2026-12-25" de una fecha, con la hora local */
export function localDate(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Día festivo de esa fecha (o undefined) */
export function holidayOn(menu: Partial<Pick<DigitalMenuSettings, "holidays">>, d: Date) {
  const key = localDate(d);
  return (menu.holidays || []).find((h) => h.date === key);
}

/** "25 dic" */
export function shortDate(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("es-MX", { day: "numeric", month: "short" }).replace(".", "");
}

/** Lo que dice un día festivo: "cerrado" o "4:00 pm a 10:00 pm" */
export function holidayHoursText(h: Holiday) {
  return h.closed ? "cerrado" : h.from || h.to ? `${hour12(h.from || "00:00")} a ${hour12(h.to || "00:00")}` : "abierto todo el día";
}

/** Aviso de los días festivos de los próximos 7 días: "25 dic (Navidad): cerrado · 1 ene: 4:00 pm a 10:00 pm" */
export function upcomingHolidaysLabel(menu: Partial<Pick<DigitalMenuSettings, "holidays">>, now = new Date()) {
  const from = localDate(now);
  const until = new Date(now);
  until.setDate(until.getDate() + 7);
  const to = localDate(until);
  return (menu.holidays || [])
    .filter((h) => h.date >= from && h.date <= to)
    .map((h) => `${shortDate(h.date)}${h.name.trim() ? ` (${h.name.trim()})` : ""}: ${holidayHoursText(h)}`)
    .join(" · ");
}

export function getDigitalMenu(): DigitalMenuSettings {
  if (typeof window === "undefined") return DEFAULT_DIGITAL_MENU;
  try {
    return normalizeDigitalMenu(JSON.parse(localStorage.getItem(DIGITAL_MENU_KEY) || "null"));
  } catch {
    return DEFAULT_DIGITAL_MENU;
  }
}

export function saveDigitalMenu(patch: Partial<DigitalMenuSettings>) {
  const next = normalizeDigitalMenu({ ...getDigitalMenu(), ...patch });
  localStorage.setItem(DIGITAL_MENU_KEY, JSON.stringify(next));
  window.dispatchEvent(new CustomEvent(DIGITAL_MENU_EVENT, { detail: next }));
  return next;
}

/** Fin del día de hoy (para "Agotado solo hoy"). */
export function endOfToday(now = new Date()) {
  const end = new Date(now);
  end.setHours(23, 59, 59, 999);
  return end.toISOString();
}

export function isSoldOut(menu: Pick<DigitalMenuSettings, "soldOut">, productId: number, now = new Date()) {
  const s = menu.soldOut[String(productId)];
  if (!s) return false;
  return s.until === null || Date.parse(s.until) > now.getTime();
}

/** ¿El cliente puede ver y pedir este producto? */
export function isAvailableOnline(menu: Pick<DigitalMenuSettings, "soldOut" | "hidden"> & Partial<Pick<DigitalMenuSettings, "menus">>, product: Product, now = new Date()) {
  return !menu.hidden.includes(Number(product.id)) && !isSoldOut(menu, product.id, now) && isOnSale(product.saleSchedule, now) && !categoryOffMenu(menu, product.category, now);
}

/**
 * Opciones de un producto sin las que enlazan a un producto agotado u
 * oculto ("Coca-Cola" agotada dentro del combo). Un grupo obligatorio que
 * se queda sin opciones deja al producto sin poder pedirse.
 */
export function onlineGroups(product: Product, catalog: Product[], menu: Pick<DigitalMenuSettings, "soldOut" | "hidden">, now = new Date()) {
  const byId = new Map(catalog.map((p) => [Number(p.id), p]));
  const groups: ModifierGroup[] = (product.modifierGroups || []).map((g) => ({
    ...g,
    options: g.options.filter((o) => {
      if (!o.productId) return true;
      const linked = byId.get(Number(o.productId));
      return Boolean(linked) && !isSoldOut(menu, Number(o.productId), now);
    }),
  }));
  const blocked = groups.some((g) => g.min > 0 && g.options.length === 0);
  return { groups, blocked };
}

type HoursMenu = Pick<DigitalMenuSettings, "hours" | "moreHours"> & Partial<Pick<DigitalMenuSettings, "holidays">>;

/** ¿Recibe pedidos en este momento? (horario; un día festivo manda sobre el horario normal) */
export function isOpenNow(menu: HoursMenu, now = new Date()) {
  const holiday = holidayOn(menu, now);
  if (holiday) return !holiday.closed && (holiday.from || holiday.to ? isOnSale({ days: [], from: holiday.from, to: holiday.to }, now) : true);
  const blocks = openHoursBlocks(menu);
  return blocks.length === 0 || blocks.some((b) => isOnSale(b, now));
}

/** Bloques de horario con contenido (el principal más los extra). Vacío = siempre abierto. */
export function openHoursBlocks(menu: Pick<DigitalMenuSettings, "hours" | "moreHours">): SaleSchedule[] {
  return [menu.hours, ...(menu.moreHours || [])].map((h) => cleanSchedule(h)).filter((h): h is SaleSchedule => Boolean(h));
}

/** Etiqueta interna (POS): "Solo Lun, Mar · 13:30 a 23:30 · Solo Sáb · 12:00 a 00:00" */
export function openHoursLabel(menu: Pick<DigitalMenuSettings, "hours" | "moreHours">) {
  return openHoursBlocks(menu).map((b) => scheduleLabel(b)).join(" · ");
}

const DAY_SHORT = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
const DAY_LONG = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

/** "13:30" → "1:30 pm" */
export function hour12(hhmm: string) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm || "");
  if (!m) return hhmm;
  const h = Number(m[1]) % 24;
  return `${h % 12 || 12}:${m[2]} ${h < 12 ? "am" : "pm"}`;
}

/** Días seguidos en rangos: [0,1,2,3,4] → "Dom a Jue" · [5,6] → "Vie y Sáb" · [1,3] → "Lun y Mié" */
function dayRanges(days: number[]) {
  if (days.length === 0 || days.length === 7) return "todos los días";
  // Se prueba empezando la semana en domingo y en lunes; gana la que haga menos grupos
  const grouped = (order: number[]) => {
    const groups: number[][] = [];
    for (const d of order) {
      if (!days.includes(d)) continue;
      const last = groups[groups.length - 1];
      if (last && order.indexOf(d) === order.indexOf(last[last.length - 1]) + 1) last.push(d);
      else groups.push([d]);
    }
    return groups;
  };
  const a = grouped([0, 1, 2, 3, 4, 5, 6]);
  const b = grouped([1, 2, 3, 4, 5, 6, 0]);
  const groups = b.length < a.length ? b : a;
  const parts = groups.map((g) => (g.length >= 3 ? `${DAY_SHORT[g[0]]} a ${DAY_SHORT[g[g.length - 1]]}` : g.map((d) => DAY_SHORT[d]).join(" y ")));
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} y ${parts[parts.length - 1]}` : parts[0];
}

/** Para el cliente: "Dom a Jue 1:30 pm a 11:30 pm · Vie y Sáb 1:30 pm a 12:30 am" / "Todos los días 1:30 pm a 11:30 pm" */
export function publicHoursLabel(menu: Pick<DigitalMenuSettings, "hours" | "moreHours">) {
  const text = openHoursBlocks(menu)
    .map((b) => {
      const hours = b.from || b.to ? `${hour12(b.from || "00:00")} a ${hour12(b.to || "00:00")}` : "";
      return [dayRanges(b.days), hours].filter(Boolean).join(" ");
    })
    .join(" · ");
  return text ? text[0].toUpperCase() + text.slice(1) : "";
}

/** ¿Hay servicio los 7 días (sumando todos los bloques, aunque cambien las horas)? */
export function opensEveryDay(menu: Pick<DigitalMenuSettings, "hours" | "moreHours">) {
  const blocks = openHoursBlocks(menu);
  if (blocks.length === 0) return true;
  const days = new Set(blocks.flatMap((b) => (b.days.length ? b.days : [0, 1, 2, 3, 4, 5, 6])));
  return days.size === 7;
}

/** Próximo momento en que se reciben pedidos (null si ya está abierto o no hay horario) */
export function nextOpening(menu: HoursMenu, now = new Date()): Date | null {
  if (isOpenNow(menu, now)) return null;
  // Se revisa minuto a minuto hasta 8 días (los horarios son a minutos)
  const t = new Date(now);
  t.setSeconds(0, 0);
  for (let i = 0; i < 8 * 24 * 60; i++) {
    t.setMinutes(t.getMinutes() + 1);
    if (isOpenNow(menu, t)) return new Date(t);
  }
  return null;
}

/** "en 2 h 35 min" · "mañana a la 1:30 pm" · "el viernes a la 1:30 pm" */
export function opensInLabel(menu: HoursMenu, now = new Date()) {
  const next = nextOpening(menu, now);
  if (!next) return "";
  const mins = Math.round((next.getTime() - now.getTime()) / 60000);
  const at = next.toLocaleTimeString("es-MX", { hour: "numeric", minute: "2-digit" });
  const sameDay = next.toDateString() === now.toDateString();
  if (mins < 60) return `en ${mins} min`;
  if (sameDay || mins < 12 * 60) return `en ${Math.floor(mins / 60)} h${mins % 60 ? ` ${mins % 60} min` : ""}`;
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const day = next.toDateString() === tomorrow.toDateString() ? "mañana" : `el ${DAY_LONG[next.getDay()]}`;
  return `${day} a la${/^1:/.test(at) ? "" : "s"} ${at}`;
}

/** Liga sugerida a partir del nombre del negocio: "Burger Planet" → "burger-planet" */
export function suggestSlug(name: string) {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

export const SLUG_RE = /^[a-z0-9]([a-z0-9-]{1,38}[a-z0-9])?$/;

// ------------------------------------------------------------ pedido del cliente

/** Lo que el cliente eligió de un producto (mismas elecciones que en el POS). */
export type OnlineOrderLine = {
  productId: number;
  name: string;
  quantity: number;
  /** Precio por pieza que vio el cliente (producto + extras) */
  unitPrice: number;
  /** dueño → grupo → opciones (como en el POS: "__producto" y "p:<id>") */
  picks: Record<string, Record<string, string[]>>;
  /** Texto de lo elegido para mostrar ("Aderezo: Ranch · Refresco: Coca") */
  summary: string;
  comment?: string;
  /** A granel: la unidad de la cantidad (kg, g, L, m); quantity lleva decimales (0.25 = ¼ kg) */
  unit?: string;
  /** Cupón de la cuponera del club: el producto va a $0 (lib/club-promos.ts) */
  clubCoupon?: { id: string; name: string };
};

export type OnlineOrderType = "Recoger" | "Domicilio" | "Mesa";

export type OnlineOrderData = {
  type: OnlineOrderType;
  table?: string;
  customer: { name: string; phone: string; address: string; reference: string; location?: { lat: number; lng: number } };
  payment: OnlinePayment;
  /** Pago en línea con Mercado Pago (lo escribe solo el servidor de B-POS al confirmar el pago) */
  mp?: OnlineMpPayment;
  /** Con cuánto paga (efectivo, para llevar cambio) */
  cashWith?: number;
  note: string;
  lines: OnlineOrderLine[];
  subtotal: number;
  deliveryFee: number;
  /** El envío se cotiza al aceptar: deliveryFee y total se actualizan cuando el negocio lo pone */
  deliveryQuote?: boolean;
  /** Pedido programado: cuándo lo quiere (ISO). Sin esto, lo antes posible */
  scheduledFor?: string;
  /** Programado: a qué hora lo eligió mandar a cocina el negocio (ISO). Sin esto, X min antes según el menú */
  kitchenAt?: string;
  /**
   * Pedido hecho en el kiosco del local (pantalla táctil): para comer aquí o
   * para llevar, qué pantalla, y la orden de cobro en la terminal Point.
   */
  kiosk?: { eat: KioskEat; screen: string; chargeId?: string };
  /** Cupón que escribió el cliente y el descuento que vio */
  coupon?: { code: string; discount: number };
  /** Promoción que se aplicó sola (descuento en productos y/o envío gratis) */
  promo?: { id: string; name: string; discount: number; freeShipping?: boolean };
  total: number;
  /** Cambios que hizo el negocio antes de aceptarlo (ej. quitar algo agotado) */
  edits?: OnlineOrderEdit[];
  /**
   * Aceptado con la caja cerrada: la venta se crea sola al abrir la caja.
   * deliveryFee = envío cotizado al aceptar; saleAt = cuándo se creó la venta;
   * error = por qué no se pudo crear (se muestra en Pedidos en línea).
   */
  saleLater?: { at: string; by: string; deliveryFee?: number; saleAt?: string; error?: string };
};

export type OnlineOrderEdit = {
  at: string;
  by?: string;
  /** Lo que se quitó (piezas) */
  removed: { name: string; quantity: number }[];
  /** "Agotado" o lo que escribió el negocio */
  reason: string;
  totalBefore: number;
  totalAfter: number;
};

export type OnlineMpPayment = {
  status: "approved" | "refunded";
  paymentId: string;
  amount: number;
  paidAt: string;
  refundedAt?: string;
};

/** Eligió pagar con Mercado Pago y todavía no paga: el negocio no lo ve como pedido nuevo */
export function awaitingOnlinePayment(d: Pick<OnlineOrderData, "payment" | "mp">) {
  return d.payment === "Mercado Pago" && !d.mp;
}

/** Ya pagado en línea (Mercado Pago aprobado, sin devolver) */
export function paidOnline(d: Pick<OnlineOrderData, "payment" | "mp">) {
  return d.payment === "Mercado Pago" && d.mp?.status === "approved";
}

export type KioskEat = "aqui" | "llevar";

/** "Kiosco · Para comer aquí" / "Kiosco · Para llevar" ("" si no es del kiosco) */
export function kioskLabel(d: Pick<OnlineOrderData, "kiosk">) {
  if (!d.kiosk) return "";
  return `Kiosco · ${d.kiosk.eat === "aqui" ? "Para comer aquí" : "Para llevar"}`;
}

/** "vie 31 oct, 8:00 p.m." */
export function scheduledLabel(iso: string) {
  const d = new Date(iso);
  return `${d.toLocaleDateString("es-MX", { weekday: "short", day: "numeric", month: "short" })}, ${d.toLocaleTimeString("es-MX", { hour: "numeric", minute: "2-digit" })}`;
}

/** Pedido programado que todavía no toca mandar a cocina */
export function scheduledLater(d: Pick<OnlineOrderData, "scheduledFor" | "kitchenAt">, leadMinutes: number, now = Date.now()) {
  if (!d.scheduledFor) return false;
  return kitchenTime(d, leadMinutes) > now;
}

/** Cuándo se manda solo a cocina un programado (ms): la hora que eligió el negocio o X min antes */
export function kitchenTime(d: Pick<OnlineOrderData, "scheduledFor" | "kitchenAt">, leadMinutes: number) {
  const chosen = d.kitchenAt ? Date.parse(d.kitchenAt) : NaN;
  return Number.isFinite(chosen) ? chosen : Date.parse(d.scheduledFor || "") - leadMinutes * 60000;
}

/** Liga de Google Maps de la ubicación que compartió el cliente */
export function mapsLink(location?: { lat: number; lng: number }) {
  if (!location || !Number.isFinite(location.lat) || !Number.isFinite(location.lng)) return "";
  return `https://maps.google.com/?q=${location.lat.toFixed(6)},${location.lng.toFixed(6)}`;
}

/** Mensaje de WhatsApp con el desglose del pedido (pago por transferencia o para avisar al negocio). */
export function orderWhatsappText(businessName: string, folio: string, d: OnlineOrderData) {
  const money = (n: number) => `$${Number(n || 0).toFixed(2)}`;
  const lines = d.lines.map((l) => {
    const extra = [l.summary, l.comment ? `"${l.comment}"` : ""].filter(Boolean).join(" · ");
    return `• ${lineLabel(l)}${extra ? ` (${extra})` : ""} ${money(l.unitPrice * l.quantity)}`;
  });
  const where =
    d.type === "Domicilio"
      ? [`🛵 A domicilio: ${d.customer.address}${d.customer.reference ? ` (${d.customer.reference})` : ""}`, mapsLink(d.customer.location) ? `📍 Ubicación: ${mapsLink(d.customer.location)}` : ""]
      : d.type === "Mesa"
        ? [`🍽️ Mesa ${d.table}`]
        : ["🛍️ Paso a recoger"];
  return [
    `🧾 *Pedido ${folio} · ${businessName}*`,
    `Cliente: ${d.customer.name}${d.customer.phone ? ` · ${d.customer.phone}` : ""}`,
    "",
    ...lines,
    d.deliveryFee ? `Envío ${money(d.deliveryFee)}${paidOnline(d) ? " (se paga al repartidor)" : ""}` : d.deliveryQuote ? "Envío: por cotizar" : "",
    d.coupon ? `Cupón ${d.coupon.code} -${money(d.coupon.discount)}` : "",
    d.promo ? `Promoción: ${d.promo.name}${d.promo.discount ? ` -${money(d.promo.discount)}` : ""}` : "",
    `*Total ${money(d.total)}${d.deliveryQuote && !d.deliveryFee ? " + envío" : ""}*`,
    "",
    ...where,
    d.scheduledFor ? `📅 Programado para ${scheduledLabel(d.scheduledFor)}` : "",
    `💳 Pago: ${d.payment}${d.payment === "Transferencia" ? " · te envío el comprobante" : paidOnline(d) ? " · ya pagado en línea" : ""}`,
    d.note ? `📝 ${d.note}` : "",
  ]
    .filter((l, i, all) => l !== "" || (all[i - 1] !== "" && i > 0))
    .join("\n");
}
