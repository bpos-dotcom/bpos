import type { KitchenStation } from "@/data/products";
import type { LineRouting } from "@/lib/bridge/station-routing";
import { getBusinessSettings } from "@/lib/business-settings";
import { fixOcrQuantity } from "@/lib/bridge/ocr-quantity";
// Uber escribe el producto "2 x Hamburguesa" (con espacios) y la opción "1x Tocino" (pegado)
import { UBER_OPTION, UBER_PRODUCT } from "@/lib/bridge/ticket-lines";

/**
 * Pedido de delivery ya leído, listo para los tickets propios de Burger
 * Planet (uno por estación con solo lo suyo, y el de la bolsa con precios).
 *
 * Se arma del texto del ticket original (renglones "1x Producto MX$129.99")
 * y de las equivalencias del Bridge (qué estación lleva cada renglón).
 */
/** charge: solo el cobro de una opción (la Carne Extra de una parte del combo): sale en el ticket del cliente, no en la comanda */
export type TicketChoice = { qty: number; name: string; price: number | null; question?: string; alsoAt?: KitchenStation[]; charge?: boolean };

export type TicketItem = {
  index: number; // renglón en el texto del ticket (el mismo sourceIndex del Bridge)
  qty: number;
  name: string;
  price: number | null;
  choices: TicketChoice[];
  notes: string[];
  stations: KitchenStation[];
  pending: boolean; // algún renglón sin equivalencia
  /** Partes de un combo: cada estación recibe solo las suyas */
  parts?: { qty: number; name: string; station: KitchenStation; extras?: string[] }[];
  /** Multidestino: otra estación prepara una parte, con su indicación */
  extra?: { station: KitchenStation; text: string }[];
};

export type DeliveryTicket = {
  /** delivery: pedido de plataforma; mostrador: venta del POS (sin aclaración de repartidores) */
  kind?: "delivery" | "mostrador";
  platform: string; // "DiDi Food", "Uber Eats", "Rappi" o el tipo de venta del POS ("Mostrador"...)
  orderId: string;
  /** Delivery: nuestro número de pedido (el de la plataforma va en orderId) */
  localNumber?: string;
  customer: string | null;
  receivedAt: string;
  items: TicketItem[];
  /** Notas del pedido completo ("bbq aparte, sin aderezos"): salen en todas las comandas */
  orderNotes?: string[];
  charges: { label: string; amount: number }[];
  total: number | null;
  payment?: string; // método de pago (ventas del POS)
  /** Mesero que atiende la mesa (app de meseros) */
  waiter?: string;
  /** Renglones informativos al pie del ticket del cliente (precuenta: propina sugerida, por persona) */
  footerRows?: { label: string; value: string }[];
  /** Multimarca: el pedido es de otra marca (no la principal); va su nombre en lugar del logo */
  brand?: string;
};

const QUANTIFIED = /^\s*\[?\s*(\d{1,4})\s*[xX×]\s*\]?\s*(.+?)\s*$/;
// "MX$135.00", "$135", "MXN 160.00" (Uber), "135,00 MXN" (Uber, sin signo) y "(40,50 MXN)" (descuento entre paréntesis)
const TRAILING_MONEY = /\s*(-?)\s*\(?\s*(?:(?:MX\$|\$|MXN)\s*(\d[\d,]*(?:[.,]\d{1,2})?)\s*(?:MXN)?|(\d[\d,]*(?:[.,]\d{2}))\s*MXN)\s*\)?\s*$/i;
// Cargos con signo ("Total MX$367.00") o, como Uber, sin signo ("Total pagado por el usuario 367,00 MXN")
const CHARGE = /^(sub\s*total|total(?:\s+a\s+pagar|\s+pagado(?:\s+por\s+el\s+usuario)?)?|dto\.?\s+de\s+producto|descuento[^$]*|promoci[oó]n[^$]*|tarifa\s+de\s+(?:entrega|servicio)|costo\s+de\s+env[ií]o|env[ií]o|propina|cargo[^$]*|oferta[^$]*|importe\s+pagado|monto\s+pagado)\s*[:\-]?\s*-?\s*\(?\s*(?:MX\$|\$|MXN\s*\d|\d[\d,]*[.,]\d{2}\s*MXN\s*\)?\s*$)/i;
const NOTE = /^(sin|con|extra|poco|mucho|bien|t[eé]rmino|nota|notas|por favor|aparte)\b/i;
// Encabezado de las notas del pedido ("66 Notas del pedido": el 66 es la comilla que lee el OCR)
// Con "del pedido" vale en cualquier parte; "Notas:" a secas solo antes del primer producto (después es nota del producto)
const ORDER_NOTES = /^[^a-z0-9áéíóúñ]*(?:\d{1,3}[^a-z0-9áéíóúñ]*)?(?:notas?|notes?|comentarios?|instrucciones)\s+del?\s+(?:pedido|cliente|orden)\s*[:\-]?\s*(.*)$/i;
const HEADER_NOTES = /^[^a-z0-9áéíóúñ]*(?:\d{1,3}[^a-z0-9áéíóúñ]*)?(?:notas?|notes?|comentarios?|instrucciones(?:\s+especiales)?)\s*(?:[:\-]\s*(.*))?$/i;
// Texto fijo de la plataforma (qué hacer si algo se agota): no es indicación para la cocina
const PLATFORM_BOILERPLATE = /[.\s]*\b(?:cancelar\s+s[oó]lo\s+los\s+productos\s+agotados|cancelar\s+(?:todo\s+)?el\s+pedido\s+si\s+[^.]*agotad[^.]*|reembolsar\s+[^.]*agotad[^.]*)[.\s]*/gi;

/** "Notes: \"bbq aparte . Cancelar sólo los productos agotados\"" → "bbq aparte" */
function cleanOrderNote(text: string) {
  return text
    .replace(PLATFORM_BOILERPLATE, " ")
    .replace(/^\s*notes?\s*:\s*/i, "")
    .replace(/^[\s"“”'«»]+|[\s"“”'«»]+$/g, "")
    .replace(/\s+/g, " ")
    .replace(/^[.,;\s]+|[,;\s]+$/g, "")
    .trim();
}
// Etiqueta de la nota de un producto en Uber ("i © Nota del cliente:"): la nota viene en el renglón siguiente
// (el OCR a veces agrega una letra o comilla suelta al final: "Nota del cliente: I")
const ITEM_NOTE_LABEL = /\bnota\s+del\s+cliente\s*:?\s*\S?\s*$/i;

/** "1 “Sin chile y sin cebolla ” !" → "Sin chile y sin cebolla" (comillas y adornos que lee el OCR) */
function cleanItemNote(text: string) {
  const quoted = text.match(/[“"«]\s*(.+?)\s*[”"»]/);
  return (quoted ? quoted[1] : text)
    .replace(/\s+/g, " ")
    .replace(/^[\s"“”'«»]+|[\s"“”'«»!¡]+$/g, "")
    .trim();
}

function pushNote(item: TicketItem, text: string) {
  const clean = cleanItemNote(text);
  if (clean) item.notes.push(clean);
}

const END_OF_ITEMS = /^(pago\s+(?:de|en|con)\b|hora\s+de|m[eé]todo\s+de\s+pago|forma\s+de\s+pago|importe\s+pagado|fecha\s+de\s+la\s+transacci[oó]n|previsto\s+a\s+las|gracias\s+por)/i;

function splitPrice(text: string): { text: string; price: number | null } {
  const match = text.match(TRAILING_MONEY);
  if (!match) return { text: text.trim(), price: null };
  // "1,234.50" (coma de miles); "135,00" y "MXN 160,00" (coma decimal)
  const digits = match[2] ?? match[3];
  const amount = /,\d{2}$/.test(digits) ? Number(digits.replace(/\./g, "").replace(",", ".")) : Number(digits.replace(/,/g, ""));
  // Entre paréntesis ("Oferta especial (110,10 MXN)") también es descuento
  const negative = Boolean(match[1]) || match[0].includes("(");
  return { text: text.slice(0, match.index).trim().replace(/[.\s]+$/, ""), price: negative ? -amount : amount };
}

// Nombres que las plataformas ponen cuando no hay nombre real (no se imprimen)
const GENERIC_NAMES = /^(usuario|user|cliente|customer|invitado|guest|sin nombre|n\/?a|-+|\.+|didi|didi food|rappi|uber|uber eats|cliente de plataforma|mostrador)$/i;

/** Nombre del cliente para el ticket, o null si es genérico ("Usuario"). */
export function realCustomerName(name: string | null | undefined) {
  const clean = String(name || "").replace(/\s+/g, " ").trim();
  return clean && !GENERIC_NAMES.test(clean) ? clean : null;
}

export function platformLabel(platform: string | undefined) {
  const p = String(platform || "").toLowerCase();
  if (p.includes("didi")) return "DiDi Food";
  if (p.includes("uber")) return "Uber Eats";
  if (p.includes("rappi")) return "Rappi";
  return "Delivery";
}

export function buildDeliveryTicket(
  order: { platform?: string; orderId?: string | null; rawText?: string; receivedAt?: string; bridgeReceivedAt?: string; total?: number; customer?: { name?: string | null } },
  routing: Map<number, LineRouting>
): DeliveryTicket {
  const items: TicketItem[] = [];
  const charges: { label: string; amount: number }[] = [];
  let current: TicketItem | null = null;
  let question: string | null = null; // texto suelto pendiente: encabezado de grupo o nota
  let lastQuestion: string | null = null; // último encabezado (para opciones seguidas)
  let inCharges = false;
  const noteLines: string[] = []; // el OCR parte la nota en renglones: se juntan al final
  let inOrderNotes = false; // renglones después de "Notas del pedido"
  const uber = platformLabel(order.platform) === "Uber Eats";

  const lines = String(order.rawText || "").replace(/\r/g, "").split("\n");
  lines.forEach((raw, index) => {
    const line = raw.trim();
    if (!line) return;

    // Uber: "Nota del cliente:" debajo de un producto es la nota de ese producto
    // (viene en el renglón siguiente), no del pedido completo
    if (uber && current && !inCharges && ITEM_NOTE_LABEL.test(line)) return;

    // Notas del pedido completo: van en todas las comandas, no en un producto
    const notesHeader = inCharges ? null : line.match(ORDER_NOTES) || (items.length ? null : line.match(HEADER_NOTES));
    if (notesHeader) {
      inOrderNotes = true;
      if (notesHeader[1]) noteLines.push(notesHeader[1]);
      return;
    }
    if (inOrderNotes) {
      const ends = QUANTIFIED.test(fixOcrQuantity(line)) || CHARGE.test(line) || END_OF_ITEMS.test(line);
      if (!ends) {
        noteLines.push(line);
        return;
      }
      inOrderNotes = false;
    }

    // Cargos y cierre solo cuentan después del primer producto: DiDi a veces pone
    // "Hora de Aceptación de Pedido" arriba y cortaba la lectura antes de los productos
    if (items.length && CHARGE.test(line)) {
      inCharges = true;
      const { text, price } = splitPrice(line);
      if (price !== null) charges.push({ label: text.replace(/\s*[:\-]$/, ""), amount: price });
      return;
    }
    if (inCharges || (items.length && END_OF_ITEMS.test(line))) {
      inCharges = true;
      return;
    }

    const quantified = fixOcrQuantity(line).match(QUANTIFIED);
    if (quantified) {
      const { text, price } = splitPrice(quantified[2]);
      const route = routing.get(index);
      // Opción del producto anterior: viene después de un encabezado de grupo
      // ("Elige el aderezo:" → "1x BBQ"), o cuesta $0 aunque no tenga encabezado
      // ("1x Bluecheese No, Gracias MX$0.00"). Una línea con precio y sin
      // encabezado es un producto nuevo.
      // En Uber el espacio lo dice: "2 x Hamburguesa $284" (con precio) es otro producto,
      // aunque arriba haya basura del OCR que parezca encabezado ("Y PA"), y
      // "1x Tocino $25" siempre es opción del producto de arriba
      const fixed = fixOcrQuantity(line);
      const uberProduct = uber && Boolean(price) && UBER_PRODUCT.test(fixed);
      const uberOption = uber && UBER_OPTION.test(fixed);
      if (current && !uberProduct && (uberOption || question !== null || !price)) {
        current.choices.push({ qty: Number(quantified[1]), name: text, price, question: question || lastQuestion || undefined });
        // La opción va con su producto: solo suma estación si es otro producto
        // (el refresco del combo a Barra); un aderezo o insumo no manda comanda aparte
        route?.productStations.forEach((s) => current!.stations.includes(s) || current!.stations.push(s));
        if (route?.pending) current.pending = true;
        if (question !== null) lastQuestion = question;
        question = null;
        return;
      }
      if (current && question) pushNote(current, question); // texto suelto antes de un producto nuevo: nota
      current = {
        index,
        qty: Number(quantified[1]),
        name: text.replace(/[\s€©|]+$/, ""), // el fueguito de Uber lo lee el OCR como "€"
        price,
        choices: [],
        notes: [],
        stations: route ? [...route.stations] : [],
        pending: Boolean(route?.pending),
        ...(route?.parts?.length ? { parts: route.parts.map((p) => ({ qty: p.quantity * Number(quantified[1]), name: p.name, station: p.station })) } : {}),
        ...(route?.extra?.length ? { extra: route.extra } : {}),
      };
      items.push(current);
      question = null;
      lastQuestion = null;
      return;
    }

    if (!current) return; // encabezado: plataforma, dirección, notas generales
    if (!/[a-záéíóúñ]/i.test(line) || TRAILING_MONEY.test(line)) return;
    if (ITEM_NOTE_LABEL.test(line)) return;
    // Basura del OCR de los íconos ("UT M", "Y PA"): ninguna palabra de 3 letras
    if (!/[a-záéíóúñ]{3,}/i.test(line)) return;
    const text = line.replace(/\s+/g, " ");
    // Indicación de cocina ("Sin cebolla", "Extra queso"): siempre es nota
    if (NOTE.test(cleanItemNote(text))) {
      pushNote(current, text);
      return;
    }
    // Texto suelto: encabezado de grupo si le sigue una opción; si no, nota
    if (question) pushNote(current, question);
    question = text;
  });
  if (current && question) pushNote(current as TicketItem, question);

  // Renglón que el Bridge no conoce y nadie ignoró: a la estación de respaldo
  // (Configuración → Punto de venta), para que se prepare
  const fallback = getBusinessSettings().fallbackStation;
  items.forEach((item) => {
    const allIgnored = [item.index].every((i) => routing.get(i)?.ignored);
    if (!item.stations.length && !allIgnored) item.stations.push(fallback);
  });

  const note = cleanOrderNote(noteLines.join(" "));
  const orderNotes = /[a-záéíóúñ]/i.test(note) ? [note] : [];

  const totalCharge = [...charges].reverse().find((c) => /^(total|importe\s+pagado|monto\s+pagado)/i.test(c.label));
  return {
    kind: "delivery",
    platform: platformLabel(order.platform),
    orderId: String(order.orderId || ""),
    customer: realCustomerName(order.customer?.name),
    receivedAt: order.bridgeReceivedAt || order.receivedAt || new Date().toISOString(),
    items,
    ...(orderNotes.length ? { orderNotes } : {}),
    charges: charges.filter((c) => c !== totalCharge),
    total: totalCharge ? totalCharge.amount : typeof order.total === "number" && order.total > 0 ? order.total : null,
  };
}

/** Estaciones que reciben ticket (en el orden de la cocina). */
export function ticketStations(ticket: DeliveryTicket): KitchenStation[] {
  const order: KitchenStation[] = ["Parrilla", "Freidora", "Barra", "Cocina"];
  const used = new Set(ticket.items.flatMap((i) => i.stations));
  return order.filter((s) => used.has(s));
}
