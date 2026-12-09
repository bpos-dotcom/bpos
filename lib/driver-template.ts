/**
 * Formato del mensaje de WhatsApp al repartidor (Configuración → Reparto).
 * El dueño lo arma en un editor con botoncitos (components/delivery/
 * DriverTemplateEditor.tsx); aquí se guarda como texto con los datos entre
 * llaves, ej. {cliente}, y las negritas de WhatsApp con *asteriscos*.
 *
 * Reglas para que nadie tenga que pensar en datos vacíos:
 *  - Un renglón cuyos datos vienen todos vacíos no se manda ("📝 {nota}" sin nota).
 *  - Un renglón de título (termina en ":" y no lleva datos opcionales) se va
 *    junto con el renglón de abajo si ese no se mandó ("Ubicación del negocio:"
 *    sin dirección del negocio).
 *  - Compatibilidad: lo que esté entre [ corchetes ] solo sale si sus datos tienen algo.
 * Sin imports: lo usan lib/drivers.ts y lib/business-settings.ts.
 */

/** Datos que se pueden poner en el mensaje: botón del editor y lo que significan */
export const DRIVER_VARIABLES: { key: string; label: string; hint: string }[] = [
  { key: "pedido", label: "Pedido", hint: "Número de pedido (Pedido #12)" },
  { key: "negocio", label: "Negocio", hint: "Nombre del negocio" },
  { key: "productos", label: "Productos", hint: "Lo que lleva, un renglón por producto" },
  { key: "total", label: "Total", hint: "Total del pedido" },
  { key: "cobro", label: "Cobro", hint: "YA PAGADO o cuánto COBRAR (con cambio)" },
  { key: "ubicacion_negocio", label: "Ubicación del negocio", hint: "Liga de Google Maps del negocio" },
  { key: "direccion_negocio", label: "Dirección del negocio", hint: "Dirección del negocio en texto" },
  { key: "cliente", label: "Cliente", hint: "Nombre del cliente" },
  { key: "telefono", label: "Teléfono", hint: "Teléfono del cliente" },
  { key: "direccion", label: "Dirección del cliente", hint: "Dirección del cliente (o su liga)" },
  { key: "referencia", label: "Referencias", hint: "Referencias de la dirección" },
  { key: "mapa_cliente", label: "Ubicación del cliente", hint: "Ubicación que mandó el cliente (Google Maps)" },
  { key: "nota", label: "Nota", hint: "Nota del pedido" },
  { key: "liga_entregado", label: "Liga de entregado", hint: "Liga para avisar que ya se entregó" },
];

/** Datos que siempre traen algo: no hacen que un renglón se quite */
const ALWAYS = new Set(["pedido", "negocio", "productos", "total", "cobro", "direccion"]);

/** La ubicación del negocio va al final: WhatsApp hace la vista previa (mapa) de la primera liga, y así enseña la del cliente */
export const DEFAULT_DRIVER_TEMPLATE = `🛵 *{pedido} · {negocio}*

{productos}

Total: *{total}*
{cobro}

👤 {cliente}
📱 {telefono}
🏠 *(Ubicación del cliente):* {direccion}
📌 Referencias: {referencia}
📍 {mapa_cliente}
📝 {nota}

✅ *Avisar entregado* (solo al entregar):
{liga_entregado}

🏪 *Ubicación del negocio ({negocio}):*
{ubicacion_negocio}`;

const VAR = /\{([a-z_]+)\}/g;

/** Arma el mensaje con el formato y los valores (lo que no es un dato conocido se deja tal cual) */
export function renderDriverTemplate(template: string, values: Record<string, string>) {
  const known = (key: string) => Object.prototype.hasOwnProperty.call(values, key);
  const has = (key: string) => Boolean(values[key]?.trim());
  const vars = (text: string) => Array.from(text.matchAll(VAR), (m) => m[1]).filter(known);
  const filled = (text: string) => text.replace(VAR, (all, key: string) => (known(key) ? values[key] : all));

  const source = (template.trim() ? template : DEFAULT_DRIVER_TEMPLATE)
    .replace(/\r\n/g, "\n")
    // Formatos viejos con [ … ]: solo si todos sus datos tienen algo
    .replace(/\[([^[\]]*)\]/g, (all, inner: string) => {
      const used = vars(inner);
      if (used.length === 0) return all;
      return used.every(has) ? inner : "";
    });

  const raw = source.split("\n");
  const keep = raw.map((line) => {
    const used = vars(line);
    if (used.length === 0) return true;
    if (used.every((k) => !has(k))) return false;
    const optional = used.filter((k) => !ALWAYS.has(k));
    return optional.length === 0 || optional.some(has);
  });
  // Título ("…:") sin datos opcionales: se va si el renglón de abajo no se mandó
  raw.forEach((line, i) => {
    const title = line.replace(/[\s*_~]+$/g, "").endsWith(":");
    const optional = vars(line).filter((k) => !ALWAYS.has(k));
    if (keep[i] && title && optional.length === 0 && raw[i + 1]?.trim() && !keep[i + 1]) keep[i] = false;
  });

  return raw
    .filter((_, i) => keep[i])
    .flatMap((line) => filled(line).replace(/[ \t]+$/g, "").split("\n"))
    .filter((l, i, all) => l.trim() !== "" || (i > 0 && all[i - 1].trim() !== ""))
    .join("\n")
    .trim();
}
