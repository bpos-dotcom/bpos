/**
 * Formato del mensaje de WhatsApp al repartidor (Configuración → Reparto).
 * El dueño lo escribe con variables entre llaves, ej. {cliente}, y lo que
 * va entre corchetes [ … ] solo sale si todas sus variables tienen algo
 * (ej. "[ · 📱 {telefono}]" o el bloque de la ubicación del negocio).
 * Además, un renglón cuyas variables salen todas vacías no se pone.
 * Sin imports: lo usan lib/drivers.ts y lib/business-settings.ts.
 */

/** Variables que se pueden usar, con lo que significan (se muestran en Configuración) */
export const DRIVER_VARIABLES: { key: string; label: string }[] = [
  { key: "pedido", label: "Número de pedido (Pedido #12)" },
  { key: "negocio", label: "Nombre del negocio" },
  { key: "productos", label: "Lo que lleva (un renglón por producto)" },
  { key: "total", label: "Total del pedido" },
  { key: "cobro", label: "YA PAGADO o cuánto COBRAR (con cambio)" },
  { key: "ubicacion_negocio", label: "Liga de Google Maps del negocio" },
  { key: "direccion_negocio", label: "Dirección del negocio (texto)" },
  { key: "cliente", label: "Nombre del cliente" },
  { key: "telefono", label: "Teléfono del cliente" },
  { key: "direccion", label: "Dirección del cliente (o su liga)" },
  { key: "referencia", label: "Referencias de la dirección" },
  { key: "mapa_cliente", label: "Ubicación que mandó el cliente (Google Maps)" },
  { key: "nota", label: "Nota del pedido" },
  { key: "liga_entregado", label: "Liga para avisar entregado" },
];

export const DEFAULT_DRIVER_TEMPLATE = `🛵 *{pedido} · {negocio}*

{productos}

Total: *{total}*
{cobro}

[🏪 *Ubicación del negocio ({negocio}):*
{ubicacion_negocio}]

👤 {cliente}[ · 📱 {telefono}]
🏠 *(Ubicación del cliente):* {direccion}[ ({referencia})]
📍 {mapa_cliente}
📝 {nota}

[✅ *Avisar entregado* (solo al entregar):
{liga_entregado}]`;

const VAR = /\{([a-z_]+)\}/g;

/** Arma el mensaje con el formato y los valores (las variables que no existen se dejan tal cual) */
export function renderDriverTemplate(template: string, values: Record<string, string>) {
  const known = (key: string) => Object.prototype.hasOwnProperty.call(values, key);
  const filled = (text: string) => text.replace(VAR, (all, key: string) => (known(key) ? values[key] : all));
  const vars = (text: string) => Array.from(text.matchAll(VAR), (m) => m[1]).filter(known);

  // [ … ]: solo si todas sus variables tienen algo
  const withOptional = (template || DEFAULT_DRIVER_TEMPLATE).replace(/\r\n/g, "\n").replace(/\[([^[\]]*)\]/g, (all, inner: string) => {
    const used = vars(inner);
    if (used.length === 0) return all;
    return used.every((k) => values[k]?.trim()) ? inner : "";
  });

  const lines = withOptional.split("\n").flatMap((line) => {
    const used = vars(line);
    // Renglón con variables y todas vacías ("📝 {nota}" sin nota): no va
    if (used.length > 0 && used.every((k) => !values[k]?.trim())) return [];
    return filled(line).replace(/[ \t]+$/g, "").split("\n");
  });

  return lines
    .filter((l, i, all) => l.trim() !== "" || (i > 0 && all[i - 1].trim() !== ""))
    .join("\n")
    .trim();
}
