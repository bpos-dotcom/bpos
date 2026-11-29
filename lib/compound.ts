/**
 * Opciones para elegir (modificadores) y combos.
 *
 * Cada producto puede tener grupos de opciones ("Salsas", "Refresco",
 * "Aderezo"). Una opción es:
 *  - solo texto ("Bañado", "No, gracias"): puede descontar un insumo;
 *  - enlazada a un producto existente ("Coca-Cola"): descuenta la receta de
 *    ese producto, sale en la comanda de SU estación y cuenta en reportes.
 * Cada grupo trae unas incluidas gratis y cobra solo las de más.
 *
 * Un combo es un producto con opciones enlazadas (Hamburguesa, Papas,
 * Refresco) que no manda comanda propia (`noOwnTicket`).
 *
 * En la venta se guarda lo elegido: las opciones enlazadas como `parts`
 * (producto, cantidad, estación) y el resto como `modifiers`. Así lo vendido
 * no cambia aunque después se edite el producto.
 */
import type { ExtraStation, KitchenStation, ModifierGroup, ModifierOption, Product } from "@/data/products";

export type SoldModifier = {
  group: string; // "Aderezo"
  name: string; // "Ranch aparte"
  price: number; // lo que se cobra por pieza (solo en el renglón de extras)
  ingredientId?: number;
  quantity?: number; // del insumo, por pieza
  /** Renglón de cobro: "Salsas extra (1)" */
  extra?: number;
  /** Opción enlazada a un producto (se guarda en la venta como parte) */
  productId?: number;
  station?: KitchenStation;
  /** Multidestino: estaciones extra que también ven esta opción (las salsas → Freidora) */
  alsoAt?: KitchenStation[];
};

export type SoldPart = {
  productId: number;
  name: string;
  quantity: number; // por cada pieza del producto vendido
  station: KitchenStation;
  label?: string; // grupo: "Refresco"
  modifiers?: SoldModifier[]; // opciones de ese producto (ej. salsas de los boneless del combo)
  comment?: string; // instrucción solo para esta parte ("sin cebolla" a la hamburguesa del combo)
};

type ItemWithParts = { id: number; quantity: number; parts?: SoldPart[]; modifiers?: SoldModifier[] };
type Picks = Record<string, string[]>; // grupo → keys elegidas (pueden repetirse)

const newKey = (prefix: string) => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

// ------------------------------------------------------------ grupos

/** Grupo que se llena solo: obligatorio con una sola opción (ej. la hamburguesa fija del combo). */
export function isAutoGroup(group: ModifierGroup) {
  return group.min > 0 && group.options.length === 1;
}

/** Elecciones que ya vienen hechas al abrir la ventana. */
export function autoPicks(groups: ModifierGroup[] | undefined): Picks {
  return Object.fromEntries((groups || []).filter(isAutoGroup).map((g) => [g.key, Array(g.min).fill(g.options[0].key)]));
}

/** ¿Al agregarlo hay que preguntar algo? */
export function needsChoices(product: Product, _products?: Product[]) {
  const groups = product.modifierGroups || [];
  if (groups.some((g) => !isAutoGroup(g))) return true;
  // Producto compuesto (lleva otros productos): se abre para poder dar instrucciones a cada uno
  return groups.some((g) => g.options.some((o) => o.productId));
}

/**
 * Cómo se reparte un producto compuesto en las estaciones, para el editor:
 * [{ station: "Parrilla", items: ["Hamburguesa (a elegir)"] }, ...]
 */
export function compoundRouting(product: Product, products: Product[]) {
  const byId = new Map(products.map((p) => [Number(p.id), p]));
  const rows = new Map<KitchenStation, string[]>();
  const add = (station: KitchenStation, text: string) => rows.set(station, [...(rows.get(station) || []), text]);
  if (!product.noOwnTicket) add(product.station || "Cocina", `${product.name} (completo)`);
  for (const group of product.modifierGroups || []) {
    const linked = group.options.map((o) => (o.productId ? byId.get(Number(o.productId)) : undefined)).filter((p): p is Product => Boolean(p));
    if (!linked.length) continue;
    const stations = [...new Set(linked.map((p) => p.station || "Cocina"))];
    for (const station of stations) {
      const here = linked.filter((p) => (p.station || "Cocina") === station);
      add(station, here.length === 1 && linked.length === 1 ? here[0].name : `${group.name} (a elegir: ${here.map((p) => p.name).join(", ")})`);
    }
  }
  (product.extraStations || []).forEach((e) => add(e.station, e.text));
  return [...rows.entries()].map(([station, items]) => ({ station, items }));
}

/** Cuántas de más eligió en un grupo (las que pasan de las incluidas). */
export function extraCount(group: ModifierGroup, picked: number) {
  return Math.max(0, picked - (Number(group.included) || 0));
}

/** Grupo obligatorio sin elegir o pasado del tope (texto del problema o ""). */
export function modifierProblem(groups: ModifierGroup[] | undefined, chosen: Picks, owner = "") {
  for (const group of groups || []) {
    const count = (chosen[group.key] || []).length;
    const prefix = owner ? `${owner}: ` : "";
    if (count < group.min) return `${prefix}elige ${group.min > 1 ? `${group.min} opciones` : "una opción"} de ${group.name}.`;
    if (group.max > 0 && count > group.max) return `${prefix}${group.name} permite máximo ${group.max}.`;
  }
  return "";
}

/** Nombre a mostrar de una opción (la enlazada toma el nombre actual del producto). */
export function optionName(option: ModifierOption, products: Product[]) {
  if (!option.productId) return option.name;
  return products.find((p) => Number(p.id) === Number(option.productId))?.name || option.name;
}

// ------------------------------------------------------------ venta

/**
 * Opciones elegidas → lo que se guarda en la venta. Si pasa de las
 * incluidas se agrega un renglón de cobro "Salsas extra (n)".
 */
export function soldModifiers(groups: ModifierGroup[] | undefined, chosen: Picks, products: Product[] = []): SoldModifier[] {
  const byId = new Map(products.map((p) => [Number(p.id), p]));
  return (groups || []).flatMap((group) => {
    const picked: SoldModifier[] = (chosen[group.key] || []).flatMap((optionKey): SoldModifier[] => {
      const option = group.options.find((o) => o.key === optionKey);
      if (!option) return [];
      const linked = option.productId ? byId.get(Number(option.productId)) : undefined;
      // Opción con precio propio: renglón de cobro aparte (no sale en la comanda, sí en el ticket)
      const surcharge = Number(option.extraPrice) > 0 ? [{ group: group.name, name: `${linked ? linked.name : option.name} +${Number(option.extraPrice)}`, price: Number(option.extraPrice), extra: 1 }] : [];
      if (linked) return [{ group: group.name, name: linked.name, price: 0, productId: linked.id, station: linked.station || "Cocina" }, ...surcharge];
      return [
        {
          group: group.name,
          name: option.name,
          price: 0,
          ...(option.ingredientId && option.quantity ? { ingredientId: option.ingredientId, quantity: option.quantity } : {}),
          ...(group.stations?.length ? { alsoAt: group.stations } : {}),
        },
        ...surcharge,
      ];
    });
    // Los renglones de cobro por opción no cuentan como opciones elegidas
    const pickedCount = picked.filter((m) => !m.extra).length;
    const extras = extraCount(group, pickedCount);
    const charge = extras && Number(group.extraPrice) > 0 ? [{ group: group.name, name: `${group.name} extra (${extras})`, price: extras * Number(group.extraPrice), extra: extras, ...(group.stations?.length ? { alsoAt: group.stations } : {}) }] : [];
    return [...picked, ...charge];
  });
}

/**
 * Separa lo elegido: las opciones enlazadas a productos pasan a `parts`
 * (juntas por producto; con las opciones propias de ese producto si las
 * eligió) y lo demás queda en `modifiers`.
 */
export function splitLinked(modifiers: SoldModifier[], partModifiers: Record<number, SoldModifier[]> = {}) {
  const parts: SoldPart[] = [];
  const rest: SoldModifier[] = [];
  for (const m of modifiers) {
    if (!m.productId) {
      rest.push(m);
      continue;
    }
    const existing = parts.find((p) => p.productId === m.productId && p.label === m.group);
    if (existing) existing.quantity += 1;
    else {
      const own = partModifiers[m.productId];
      parts.push({ productId: m.productId, name: m.name, quantity: 1, station: m.station || "Cocina", label: m.group, ...(own?.length ? { modifiers: own } : {}) });
    }
  }
  return { parts, modifiers: rest };
}

/** Dueño de las opciones en la ventana del POS: el producto mismo o un producto enlazado elegido. */
export const OWN_OPTIONS = "__producto";
export const linkedOwner = (productId: number) => `p:${productId}`;

/** Productos enlazados elegidos que tienen sus propias opciones (ej. los boneless del combo y sus salsas). */
export function linkedWithOptions(product: Product, products: Product[], ownPicks: Picks): Product[] {
  const byId = new Map(products.map((p) => [Number(p.id), p]));
  const ids = new Set<number>();
  for (const group of product.modifierGroups || []) {
    for (const key of ownPicks[group.key] || []) {
      const id = group.options.find((o) => o.key === key)?.productId;
      if (id && byId.get(Number(id))?.modifierGroups?.length) ids.add(Number(id));
    }
  }
  return [...ids].map((id) => byId.get(id)!);
}

/** Productos enlazados elegidos en las opciones de una parte: también son partes, por cada pieza de esa parte. */
export function nestedParts(parent: SoldPart, linked: SoldModifier[] = []): SoldPart[] {
  const out: SoldPart[] = [];
  for (const m of linked) {
    if (!m.productId) continue;
    const existing = out.find((p) => p.productId === m.productId && p.label === m.group);
    if (existing) existing.quantity += parent.quantity;
    else out.push({ productId: m.productId, name: m.name, quantity: parent.quantity, station: m.station || "Cocina", label: m.group });
  }
  return out;
}

/**
 * Lo que se vende de un producto con las elecciones hechas
 * (`picks`: dueño → grupo → opciones). Sin elección en un grupo que se
 * llena solo, se usa lo automático.
 */
export function buildSelection(product: Product, products: Product[], picks: Record<string, Picks> = {}) {
  const own = { ...autoPicks(product.modifierGroups), ...(picks[OWN_OPTIONS] || {}) };
  const partModifiers: Record<number, SoldModifier[]> = {};
  const partLinked: Record<number, SoldModifier[]> = {};
  for (const linked of linkedWithOptions(product, products, own)) {
    const chosen = { ...autoPicks(linked.modifierGroups), ...(picks[linkedOwner(linked.id)] || {}) };
    const sold = soldModifiers(linked.modifierGroups, chosen, products);
    partModifiers[linked.id] = sold.filter((m) => !m.productId);
    partLinked[linked.id] = sold.filter((m) => m.productId);
  }
  const split = splitLinked(soldModifiers(product.modifierGroups, own, products), partModifiers);
  const { modifiers } = split;
  // Producto elegido dentro de una parte (la Carne Extra de la hamburguesa del combo):
  // también es parte, para que salga en la comanda de su estación y descuente su receta
  const parts = split.parts.flatMap((p) => [p, ...nestedParts(p, partLinked[p.productId])]);
  return {
    parts: parts.length ? parts : undefined,
    modifiers: modifiers.length ? modifiers : undefined,
    ownTicket: !product.noOwnTicket,
    extraStations: product.extraStations?.length ? product.extraStations : undefined,
  };
}

/**
 * Al revés de buildSelection: lo que ya está en un renglón del carrito
 * (parts y modifiers) → las elecciones de la ventana de opciones, para
 * cambiarlas (el cliente quiso agregar las papas después). Las opciones se
 * reconocen por grupo y nombre; si el producto cambió y una ya no existe, se omite.
 */
export function picksFromLine(product: Product, products: Product[], line: { parts?: SoldPart[]; modifiers?: SoldModifier[] }): Record<string, Picks> {
  const parts = line.parts || [];
  /** Elecciones de unos grupos con lo vendido (opciones sueltas y productos enlazados con su cantidad) */
  const fromSold = (groups: ModifierGroup[] | undefined, mods: SoldModifier[], linked: { productId: number; label?: string; quantity: number }[]) => {
    const picks: Picks = {};
    for (const group of groups || []) {
      const keys: string[] = [];
      for (const option of group.options) {
        const n = option.productId
          ? linked.filter((p) => Number(p.productId) === Number(option.productId) && p.label === group.name).reduce((s, p) => s + p.quantity, 0)
          : mods.filter((m) => !m.extra && !m.productId && m.group === group.name && m.name === option.name).length;
        for (let i = 0; i < n; i++) keys.push(option.key);
      }
      if (keys.length) picks[group.key] = keys;
    }
    return picks;
  };
  const ownGroupNames = new Set((product.modifierGroups || []).map((g) => g.name));
  // Partes elegidas en las opciones propias (las anidadas llevan la etiqueta del grupo de su producto)
  const ownParts = parts.filter((p) => p.label && ownGroupNames.has(p.label));
  const own = fromSold(product.modifierGroups, line.modifiers || [], ownParts);
  const out: Record<string, Picks> = { [OWN_OPTIONS]: own };
  for (const linked of linkedWithOptions(product, products, { ...autoPicks(product.modifierGroups), ...own })) {
    const parent = parts.find((p) => Number(p.productId) === Number(linked.id) && p.label && ownGroupNames.has(p.label));
    if (!parent) continue;
    const names = new Set((linked.modifierGroups || []).map((g) => g.name));
    // Anidadas: su cantidad va por cada pieza de la parte
    const nested = parts
      .filter((p) => p !== parent && p.label && names.has(p.label) && !ownGroupNames.has(p.label))
      .map((p) => ({ ...p, quantity: Math.round(p.quantity / (parent.quantity || 1)) }));
    const picks = fromSold(linked.modifierGroups, parent.modifiers || [], nested);
    if (Object.keys(picks).length) out[linkedOwner(linked.id)] = picks;
  }
  return out;
}

/**
 * Multidestino sugerido por la receta: los insumos que prepara otra estación
 * ("Boneless" → Freidora) en un producto de Parrilla. Una sugerencia por estación.
 */
export function suggestExtraStations(
  product: Pick<Product, "name" | "station">,
  recipe: { ingredientId: number }[],
  ingredients: { id: number; name: string; station?: KitchenStation }[]
): ExtraStation[] {
  const byStation = new Map<KitchenStation, string[]>();
  for (const line of recipe) {
    const ingredient = ingredients.find((i) => Number(i.id) === Number(line.ingredientId));
    if (!ingredient?.station || ingredient.station === product.station) continue;
    byStation.set(ingredient.station, [...(byStation.get(ingredient.station) || []), ingredient.name]);
  }
  return [...byStation.entries()].map(([station, names]) => ({ station, text: `${names.join(", ")} para ${product.name}` }));
}

/** Lo que se cobra extra por pieza: opciones del producto y de sus partes. */
export function extrasPrice(modifiers?: SoldModifier[], parts?: SoldPart[]) {
  const own = (modifiers || []).reduce((s, m) => s + (Number(m.price) || 0), 0);
  const inParts = (parts || []).reduce((s, p) => s + (p.modifiers || []).reduce((n, m) => n + (Number(m.price) || 0), 0) * (Number(p.quantity) || 1), 0);
  return own + inParts;
}

/** Renglón del carrito: el mismo producto con otras elecciones es otro renglón. */
export function lineIdFor(productId: number, parts?: SoldPart[], modifiers?: SoldModifier[]) {
  const mods = (list?: SoldModifier[]) => (list || []).map((m) => `${m.group}:${m.name}`).join("+");
  const partKey = (parts || []).map((p) => `${p.productId}x${p.quantity}${p.modifiers?.length ? `(${mods(p.modifiers)})` : ""}${p.comment ? `[${p.comment}]` : ""}`).join(",");
  return [String(productId), partKey, mods(modifiers)].filter(Boolean).join("|");
}

/** Las opciones elegidas juntando repetidas: [{ name: "BBQ", qty: 2 }, ...] (sin el renglón de cobro). */
export function groupedPicks(modifiers?: SoldModifier[]) {
  const rows: { group: string; name: string; qty: number }[] = [];
  (modifiers || [])
    .filter((m) => !m.extra)
    .forEach((m) => {
      const row = rows.find((r) => r.group === m.group && r.name === m.name);
      if (row) row.qty += 1;
      else rows.push({ group: m.group, name: m.name, qty: 1 });
    });
  return rows;
}

/** "Aderezo: Ranch aparte · Salsas: 2x BBQ, Búfalo" */
export function modifiersText(modifiers?: SoldModifier[]) {
  const byGroup = new Map<string, string[]>();
  groupedPicks(modifiers).forEach((r) => byGroup.set(r.group, [...(byGroup.get(r.group) || []), `${r.qty > 1 ? `${r.qty}x ` : ""}${r.name}`]));
  return [...byGroup.entries()].map(([group, names]) => `${group}: ${names.join(", ")}`).join(" · ");
}

/**
 * Insumos que consume una partida: su receta propia (por pieza), la receta
 * de cada producto enlazado y el insumo de cada opción de texto.
 */
export function itemConsumption(
  item: ItemWithParts,
  recipeOf: (productId: number) => { ingredientId: number; quantity: number }[]
): Map<number, number> {
  const total = new Map<number, number>();
  const addIngredient = (ingredientId: number, amount: number) => total.set(Number(ingredientId), (total.get(Number(ingredientId)) || 0) + amount);
  const add = (productId: number, times: number) => {
    for (const r of recipeOf(Number(productId))) addIngredient(r.ingredientId, Number(r.quantity) * times);
  };
  const addModifiers = (modifiers: SoldModifier[] | undefined, times: number) =>
    (modifiers || []).forEach((m) => m.ingredientId && m.quantity && addIngredient(m.ingredientId, Number(m.quantity) * times));

  const qty = Number(item.quantity) || 0;
  add(item.id, qty);
  addModifiers(item.modifiers, qty);
  (item.parts || []).forEach((part) => {
    const times = (Number(part.quantity) || 1) * qty;
    add(part.productId, times);
    addModifiers(part.modifiers, times);
  });
  return total;
}

/**
 * Productos que ve la cocina: cada producto enlazado sale aparte en su
 * estación; el producto mismo también sale en la suya salvo que sea un combo
 * sin comanda propia (`ownTicket` falso).
 */
export function kitchenItems<
  T extends { id: number; name: string; quantity: number; station?: string; parts?: SoldPart[]; modifiers?: SoldModifier[]; ownTicket?: boolean; extraStations?: ExtraStation[] },
>(items: T[]): (T & { fromCombo?: string; forProduct?: string; lineKey: string })[] {
  return items.flatMap((item, index) => {
    // Multidestino: cada estación extra ve su indicación y las opciones que le tocan
    const extra = (item.extraStations || []).map((es, j) => {
      const modifiers = (item.modifiers || []).filter((m) => m.alsoAt?.includes(es.station) && !m.extra);
      return { ...item, name: es.text, station: es.station, modifiers: modifiers.length ? modifiers : undefined, forProduct: item.name, lineKey: `${index}-x${j}` };
    });
    if (!item.parts?.length) return [{ ...item, lineKey: String(index) }, ...extra];
    const own = item.ownTicket ? [{ ...item, lineKey: `${index}` }] : [];
    return [
      ...own,
      ...item.parts.map((part, j) => {
        // En un combo sin comanda propia, las notas del combo viajan con cada parte
        const modifiers = [...(part.modifiers || []), ...(item.ownTicket ? [] : (item.modifiers || []).filter((m) => !m.extra))];
        // Comentario del combo + instrucción de esta parte
        const comment = [(item as { comment?: string }).comment, part.comment].filter(Boolean).join(" · ") || undefined;
        return {
          ...item,
          name: part.name,
          quantity: (Number(part.quantity) || 1) * (Number(item.quantity) || 1),
          station: part.station,
          modifiers: modifiers.length ? modifiers : undefined,
          comment,
          fromCombo: item.name,
          lineKey: `${index}-${j}`,
        };
      }),
      ...extra,
    ];
  });
}

// ------------------------------------------------------------ editor

/** Copia independiente de grupos de otro producto (claves nuevas). */
export function copyGroups(groups: ModifierGroup[], fromProductName: string): ModifierGroup[] {
  return groups.map((g) => ({
    ...g,
    key: newKey("g"),
    options: g.options.map((o) => ({ ...o, key: newKey("o") })),
    copiedFrom: { productName: fromProductName, edited: false },
  }));
}

/**
 * 1.10 → 1.12: las partes de un combo (`components`) pasan a ser grupos de
 * opciones enlazadas (obligatorios, con su cantidad incluida) y el combo
 * deja de mandar comanda propia. Regresa null si no había nada que convertir.
 */
export function migrateComponents(products: Product[]): Product[] | null {
  if (!products.some((p) => p.components?.length)) return null;
  const byId = new Map(products.map((p) => [Number(p.id), p]));
  return products.map((product) => {
    if (!product.components?.length) return product;
    const groups: ModifierGroup[] = product.components.map((c, i) => {
      const qty = Math.max(1, Number(c.quantity) || 1);
      return {
        key: newKey("g"),
        name: c.label?.trim() || byId.get(Number(c.options[0]))?.name || `Parte ${i + 1}`,
        min: qty,
        included: qty,
        extraPrice: 0,
        max: qty,
        options: c.options.map((id) => ({ key: newKey("o"), name: byId.get(Number(id))?.name || `Producto ${id}`, productId: Number(id) })),
      };
    });
    const next: Product = { ...product, modifierGroups: [...groups, ...(product.modifierGroups || [])], noOwnTicket: true };
    delete next.components;
    return next;
  });
}

/**
 * Texto de lo elegido para el pedido en línea y el kiosco, con la pregunta de
 * cada opción ("¿Deseas agregar algún extra? » No, Gracias"), igual que en el
 * ticket impreso: un "No, gracias" suelto no dice a qué se le contestó.
 */
export function selectionSummary(selection: { parts?: { quantity: number; name: string }[]; modifiers?: SoldModifier[] }) {
  return [
    ...(selection.parts || []).map((p) => `${p.quantity > 1 ? `${p.quantity} ` : ""}${p.name}`),
    ...(selection.modifiers || []).filter((m) => !m.extra).map((m) => (m.group ? `${m.group} » ${m.name}` : m.name)),
  ].join(" · ");
}

/** Separa un renglón del resumen en pregunta y respuesta ("Aderezo » Ranch"; los viejos decían "Aderezo: Ranch") */
export function splitSummaryChoice(text: string): { question?: string; name: string } {
  const s = text.trim();
  for (const sep of [" » ", ": "]) {
    const i = s.indexOf(sep);
    if (i > 0) return { question: s.slice(0, i), name: s.slice(i + sep.length) };
  }
  return { name: s };
}
