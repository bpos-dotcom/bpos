import { ticketLineParents, trailingPrice } from "./ticket-lines";
import { fixOcrQuantity } from "./ocr-quantity";

export type AliasActionType = "product" | "ingredient" | "bundle" | "ignore";

export type AliasTarget = {
  id: string;
  name: string;
  quantity?: number;
  unit?: string;
};

export type BridgeAlias = {
  id: string;
  normalizedExternalName: string;
  externalName: string;
  platform?: string | null;
  actionType: AliasActionType;
  targets: AliasTarget[];
  /**
   * Equivalencia compuesta (solo "product"): el renglón es un combo del POS;
   * sus sub-líneas en el ticket eligen las opciones del combo y ya no
   * necesitan equivalencia propia. Sin esto, el producto se descuenta con su
   * receta tal cual y las sub-líneas van por su propia equivalencia.
   */
  compound?: boolean;
};

export type CatalogProduct = {
  id: string | number;
  name: string;
  /** Opciones del producto (si tiene, un renglón reconocido por nombre se trata como combo) */
  modifierGroups?: { options?: { name?: string; productId?: string | number }[] }[];
};

export type CatalogIngredient = {
  id: string | number;
  name: string;
  unit?: string;
};

export type QuantifiedSourceLine = {
  index: number;
  quantity: number;
  externalName: string;
  rawLine: string;
};

export type InterpretedProduct = {
  type: "product";
  aliasId: string;
  sourceIndex: number;
  externalName: string;
  sourceQuantity: number;
  productId: string;
  productName: string;
  quantity: number;
  /** Combo: leer sus sub-líneas para elegir opciones (ver BridgeAlias.compound) */
  compound?: boolean;
  /** Sin equivalencia: se reconoció porque el nombre es igual (o claramente parecido) al de un producto del POS */
  auto?: boolean;
  /** Opción sin costo del renglón de arriba (aderezo incluido): descuenta su inventario pero no suma al total */
  free?: boolean;
};

export type InterpretedIngredient = {
  type: "ingredient";
  aliasId: string;
  sourceIndex: number;
  externalName: string;
  sourceQuantity: number;
  ingredientId: string;
  ingredientName: string;
  quantityPerSelection: number;
  totalQuantity: number;
  unit?: string;
};

export type InterpretedBundleTarget = {
  ingredientId: string;
  ingredientName: string;
  quantityPerSelection: number;
  totalQuantity: number;
  unit?: string;
};

export type InterpretedBundle = {
  type: "bundle";
  aliasId: string;
  sourceIndex: number;
  externalName: string;
  sourceQuantity: number;
  targets: InterpretedBundleTarget[];
};

export type InterpretedIgnored = {
  type: "ignore";
  aliasId: string;
  sourceIndex: number;
  externalName: string;
  sourceQuantity: number;
  /**
   * compound_option: sub-línea de un combo (equivalencia compuesta), la leyó el combo.
   * free_option: sub-línea sin costo y sin equivalencia (opción gratis, "No, gracias"...): no bloquea el pedido.
   */
  reason?: "compound_option" | "free_option";
  /** Renglón del combo al que pertenece */
  parentIndex?: number;
};

export type PendingInterpretation = {
  sourceIndex: number;
  externalName: string;
  sourceQuantity: number;
  rawLine: string;
  reason: "missing_alias";
};

export type InterpretationError = {
  code:
    | "NO_QUANTIFIED_LINES"
    | "INVALID_ALIAS_TARGET"
    | "MISSING_CATALOG_PRODUCT"
    | "MISSING_CATALOG_INGREDIENT"
    | "INVALID_TARGET_QUANTITY";
  sourceIndex?: number;
  externalName?: string;
  aliasId?: string;
  message: string;
};

export type OrderInterpretation = {
  version: 1;
  platform: string;
  resolved: boolean;
  sourceLineCount: number;
  pendingCount: number;
  errorCount: number;
  products: InterpretedProduct[];
  ingredients: InterpretedIngredient[];
  bundles: InterpretedBundle[];
  ignored: InterpretedIgnored[];
  pending: PendingInterpretation[];
  errors: InterpretationError[];
  interpretedAt: string;
};

function normalize(value: unknown) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function cleanExternalName(value: string) {
  return value
    .replace(/\s+/g, " ")
    .replace(
      /\s+(?:MX\$|\$)\s*-?\d[\d,]*(?:\.\d{1,2})?\s*(?:MXN)?\s*$/i,
      ""
    )
    // "Copiar": texto del botón de DiDi que se cuela al final del nombre
    .replace(/\s+copiar$/i, "")
    .trim();
}

export function extractQuantifiedSourceLines(rawText: string): QuantifiedSourceLine[] {
  return String(rawText || "")
    .replace(/\r/g, "")
    .split("\n")
    .map((line, index) => ({ line: line.trim(), index }))
    .filter(({ line }) => Boolean(line))
    .map(({ line, index }) => {
      const match = fixOcrQuantity(line).match(/^\s*\[?\s*(\d{1,4})\s*[xX×]\s*\]?\s*(.+?)\s*$/);
      if (!match) return null;

      const quantity = Number(match[1]);
      const externalName = cleanExternalName(match[2]);

      if (!Number.isInteger(quantity) || quantity <= 0 || !externalName) {
        return null;
      }

      return {
        index,
        quantity,
        externalName,
        rawLine: line,
      } satisfies QuantifiedSourceLine;
    })
    .filter((item): item is QuantifiedSourceLine => Boolean(item));
}

function findAlias(
  aliases: BridgeAlias[],
  externalName: string,
  platform: string
): BridgeAlias | undefined {
  const normalizedName = normalize(externalName);
  const normalizedPlatform = normalize(platform);

  return (
    aliases.find(
      (alias) =>
        normalize(alias.normalizedExternalName || alias.externalName) ===
          normalizedName && normalize(alias.platform) === normalizedPlatform
    ) ||
    aliases.find(
      (alias) =>
        normalize(alias.normalizedExternalName || alias.externalName) ===
          normalizedName && !normalize(alias.platform)
    )
  );
}

/** Precio al final del renglón ("MX$0.00", "$25"); null si no trae */
function linePrice(rawLine: string): number | null {
  return trailingPrice(rawLine);
}

/** "No, Gracias", "No", "Sin refresco", "Nada", "Ninguno": el cliente dijo que no */
export function saysNo(name: string) {
  return /^(no|sin|nada|ninguno|ninguna)( |,|$)/.test(normalize(name).replace(/[^a-z0-9ñ, ]+/g, " ").trim());
}

/**
 * Producto del POS que nombra lo que dice el ticket: el de nombre igual o,
 * si no, el ÚNICO claramente parecido ("Refresco Coca Cola ORIGINAL 600ml" →
 * "Coca-Cola 600ml"). Si dos se parecen no se adivina (undefined).
 */
export function similarProduct<T extends { id: string | number; name: string }>(said: string, products: T[]): T | undefined {
  const wanted = normalize(said);
  if (!wanted || saysNo(said)) return undefined;
  const exact = products.filter((p) => normalize(p.name) === wanted);
  if (exact.length) return exact.length === 1 ? exact[0] : undefined;
  const near = products.filter((p) => optionNameMatches(said, p.name));
  return near.length === 1 ? near[0] : undefined;
}

/** Producto del POS cuyo nombre es igual al renglón (sin acentos ni mayúsculas) */
function findProductByName(products: CatalogProduct[], externalName: string): CatalogProduct | undefined {
  const wanted = normalize(externalName);
  if (!wanted) return undefined;
  return products.find((product) => normalize(product.name) === wanted);
}

/**
 * ¿La sub-línea es opción de este producto del POS? Por nombre: "Polaca" →
 * opción "Hamburguesa Polaca".
 */
function isOptionOf(product: CatalogProduct, products: CatalogProduct[], externalName: string) {
  return (product.modifierGroups || []).some((group) =>
    (group.options || []).some((option) => {
      const linkedId = option.productId === undefined || option.productId === null ? "" : String(option.productId);
      const linked = linkedId ? products.find((p) => String(p.id) === linkedId) : undefined;
      return optionNameMatches(externalName, linked?.name || option.name || "");
    })
  );
}

/** Distancia de edición (letras que cambian, sobran o faltan) */
function editDistance(a: string, b: string) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = row;
  }
  return prev[b.length];
}

/**
 * ¿Algún tramo de palabras seguidas de "long", sin espacios, es casi igual a
 * "short" sin espacios? A lo más una letra distinta y desde 6 letras:
 * "Sriracha" ↔ "Hamburguesa Si Racha", "Kansas Cty" ↔ "Kansas City".
 */
function nearlyContains(short: string, long: string) {
  const s = short.replace(/ /g, "");
  if (s.length < 6) return false;
  const w = long.split(" ");
  for (let i = 0; i < w.length; i++) {
    for (let j = i + 1; j <= w.length; j++) {
      const piece = w.slice(i, j).join("");
      if (piece.length > s.length + 1) break;
      if (piece.length >= s.length - 1 && editDistance(s, piece) <= 1) return true;
    }
  }
  return false;
}

/**
 * ¿Lo que dice el ticket nombra esta opción? Igual, o una contiene a la otra
 * en palabras completas ("Polaca" ↔ "Hamburguesa Polaca"). Lo contenido debe
 * tener al menos 4 letras: "Si" (catsup aparte) no es la hamburguesa "Si Racha".
 * Si no, casi igual (desde 6 letras, sin espacios, una letra de diferencia):
 * la plataforma escribe "Sriracha" y en el POS se llama "Si Racha".
 * O el nombre corto completo, en orden, con palabras de relleno en medio
 * (desde 2 palabras y 6 letras): "Refresco Coca Cola ORIGINAL 600ml" es la
 * "Coca-Cola 600ml".
 */
function wordsInOrder(short: string, long: string) {
  const s = short.split(" ");
  if (s.length < 2 || short.replace(/ /g, "").length < 6) return false;
  const l = long.split(" ");
  let at = 0;
  for (const w of s) {
    const i = l.indexOf(w, at);
    if (i < 0) return false;
    at = i + 1;
  }
  return true;
}

export function optionNameMatches(said: string, option: string) {
  const words = (s: string) => normalize(s).replace(/[^a-z0-9ñ]+/g, " ").trim();
  const a = words(said);
  const b = words(option);
  if (!a || !b) return false;
  if (a === b) return true;
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  if (short.replace(/ /g, "").length >= 4 && ` ${long} `.includes(` ${short} `)) return true;
  if (wordsInOrder(short, long)) return true;
  return nearlyContains(a, b) || nearlyContains(b, a);
}

function findCatalogEntry<T extends { id: string | number }>(
  entries: T[],
  id: string
): T | undefined {
  return entries.find((entry) => String(entry.id) === String(id));
}

function positiveQuantity(value: unknown): number | null {
  const quantity = Number(value);
  return Number.isFinite(quantity) && quantity > 0 ? quantity : null;
}

export function interpretOrder(input: {
  platform?: string;
  rawText?: string;
  aliases: BridgeAlias[];
  products: CatalogProduct[];
  ingredients: CatalogIngredient[];
}): OrderInterpretation {
  const platform = normalize(input.platform);
  const lines = extractQuantifiedSourceLines(input.rawText || "");
  const parents = ticketLineParents(input.rawText || "", input.platform);

  const products: InterpretedProduct[] = [];
  const ingredients: InterpretedIngredient[] = [];
  const bundles: InterpretedBundle[] = [];
  const ignored: InterpretedIgnored[] = [];
  const pending: PendingInterpretation[] = [];
  const errors: InterpretationError[] = [];

  if (lines.length === 0) {
    errors.push({
      code: "NO_QUANTIFIED_LINES",
      message: "El ticket llegó sin productos: la lectura de la impresión no encontró ningún renglón \"1x …\". Vuelve a imprimir el pedido desde la app de la plataforma para que se lea otra vez.",
    });
  }

  // Productos que se volvieron combo por sus sub-líneas (la equivalencia no estaba marcada 🧩)
  const autoCombos = new Set<number>();

  for (const line of lines) {
    const parentIndex = parents.get(line.index);
    const parent = parentIndex === undefined ? undefined : products.find((p) => p.sourceIndex === parentIndex);
    const alias = findAlias(input.aliases, line.externalName, platform);

    // Sub-línea de un combo con equivalencia compuesta: la elige el combo
    // (hamburguesa, refresco...), así que no se interpreta ni se cobra aparte.
    // Si la equivalencia no se marcó combo pero el producto tiene opciones, una
    // sub-línea sin costo ("1x Polaca MX$0.00") o que es opción del producto
    // también la elige el producto: si no, salía la hamburguesa dos veces (la
    // del combo y otra aparte). Lo que descuenta un insumo y un extra con costo
    // que no es opción siguen por su propia equivalencia.
    let comboOption = Boolean(parent?.compound && !autoCombos.has(parent.sourceIndex));
    if (parent && !comboOption) {
      const catalogParent = findCatalogEntry(input.products, parent.productId);
      const price = linePrice(line.rawLine);
      // El mismo producto otra vez ("1x Boneless" debajo de "1x Boneless") nunca es su opción
      const sameProduct =
        normalize(line.externalName) === normalize(parent.externalName) ||
        (alias?.actionType === "product" && String(alias.targets?.[0]?.id) === parent.productId);
      comboOption =
        !sameProduct &&
        Boolean(catalogParent?.modifierGroups?.length) &&
        alias?.actionType !== "ingredient" &&
        alias?.actionType !== "bundle" &&
        (price === null || price === 0 || isOptionOf(catalogParent!, input.products, line.externalName));
      if (comboOption) {
        parent.compound = true;
        autoCombos.add(parent.sourceIndex);
      }
    }
    if (parent && comboOption) {
      ignored.push({
        type: "ignore",
        aliasId: parent.aliasId,
        sourceIndex: line.index,
        externalName: line.externalName,
        sourceQuantity: line.quantity,
        reason: "compound_option",
        parentIndex,
      });
      continue;
    }

    if (!alias) {
      const price = linePrice(line.rawLine);
      const subLine = parentIndex !== undefined;
      const freeSub = subLine && (price === null || price === 0);
      // "No, Gracias" debajo de un producto: el cliente no quiso, no hay nada que descontar ni avisar
      if (subLine && saysNo(line.externalName)) {
        ignored.push({ type: "ignore", aliasId: "auto:no-gracias", sourceIndex: line.index, externalName: line.externalName, sourceQuantity: line.quantity, reason: "free_option", parentIndex });
        continue;
      }
      // Sin equivalencia, pero el nombre es el de un producto del POS (igual; en una
      // sub-línea también el único claramente parecido): se vende y descuenta lo que dice
      const byName = findProductByName(input.products, line.externalName) || (subLine ? similarProduct(line.externalName, input.products) : undefined);
      if (byName) {
        const hasOptions = !subLine && Array.isArray(byName.modifierGroups) && byName.modifierGroups.length > 0;
        products.push({
          type: "product",
          aliasId: normalize(byName.name) === normalize(line.externalName) ? "auto:nombre" : "auto:parecido",
          sourceIndex: line.index,
          externalName: line.externalName,
          sourceQuantity: line.quantity,
          productId: String(byName.id),
          productName: byName.name,
          quantity: line.quantity,
          auto: true,
          ...(hasOptions ? { compound: true } : {}),
          ...(freeSub ? { free: true } : {}),
        });
        continue;
      }

      // Sub-línea sin costo que no es ningún producto (instrucción, "Si"...): no bloquea el pedido
      if (freeSub) {
        ignored.push({
          type: "ignore",
          aliasId: "auto:sin-costo",
          sourceIndex: line.index,
          externalName: line.externalName,
          sourceQuantity: line.quantity,
          reason: "free_option",
          parentIndex,
        });
        continue;
      }

      pending.push({
        sourceIndex: line.index,
        externalName: line.externalName,
        sourceQuantity: line.quantity,
        rawLine: line.rawLine,
        reason: "missing_alias",
      });
      continue;
    }

    if (alias.actionType === "ignore") {
      ignored.push({
        type: "ignore",
        aliasId: alias.id,
        sourceIndex: line.index,
        externalName: line.externalName,
        sourceQuantity: line.quantity,
      });
      continue;
    }

    if (!Array.isArray(alias.targets) || alias.targets.length === 0) {
      errors.push({
        code: "INVALID_ALIAS_TARGET",
        sourceIndex: line.index,
        externalName: line.externalName,
        aliasId: alias.id,
        message: "La equivalencia no tiene destinos configurados.",
      });
      continue;
    }

    if (alias.actionType === "product") {
      const target = alias.targets[0];
      const product = findCatalogEntry(input.products, target.id);

      if (!product) {
        errors.push({
          code: "MISSING_CATALOG_PRODUCT",
          sourceIndex: line.index,
          externalName: line.externalName,
          aliasId: alias.id,
          message: `El producto ${target.name || target.id} ya no existe en el catálogo.`,
        });
        continue;
      }

      products.push({
        type: "product",
        aliasId: alias.id,
        sourceIndex: line.index,
        externalName: line.externalName,
        sourceQuantity: line.quantity,
        productId: String(product.id),
        productName: product.name,
        quantity: line.quantity,
        ...(alias.compound ? { compound: true } : {}),
      });
      continue;
    }

    if (alias.actionType === "ingredient") {
      const target = alias.targets[0];
      const ingredient = findCatalogEntry(input.ingredients, target.id);
      const quantityPerSelection = positiveQuantity(target.quantity);

      if (!ingredient) {
        errors.push({
          code: "MISSING_CATALOG_INGREDIENT",
          sourceIndex: line.index,
          externalName: line.externalName,
          aliasId: alias.id,
          message: `El ingrediente ${target.name || target.id} ya no existe en el catálogo.`,
        });
        continue;
      }

      if (quantityPerSelection === null) {
        errors.push({
          code: "INVALID_TARGET_QUANTITY",
          sourceIndex: line.index,
          externalName: line.externalName,
          aliasId: alias.id,
          message: "La equivalencia de ingrediente necesita una cantidad mayor a cero.",
        });
        continue;
      }

      ingredients.push({
        type: "ingredient",
        aliasId: alias.id,
        sourceIndex: line.index,
        externalName: line.externalName,
        sourceQuantity: line.quantity,
        ingredientId: String(ingredient.id),
        ingredientName: ingredient.name,
        quantityPerSelection,
        totalQuantity: quantityPerSelection * line.quantity,
        unit: ingredient.unit || target.unit,
      });
      continue;
    }

    const bundleTargets: InterpretedBundleTarget[] = [];
    let bundleHasError = false;

    for (const target of alias.targets) {
      const ingredient = findCatalogEntry(input.ingredients, target.id);
      const quantityPerSelection = positiveQuantity(target.quantity);

      if (!ingredient) {
        bundleHasError = true;
        errors.push({
          code: "MISSING_CATALOG_INGREDIENT",
          sourceIndex: line.index,
          externalName: line.externalName,
          aliasId: alias.id,
          message: `El ingrediente ${target.name || target.id} ya no existe en el catálogo.`,
        });
        continue;
      }

      if (quantityPerSelection === null) {
        bundleHasError = true;
        errors.push({
          code: "INVALID_TARGET_QUANTITY",
          sourceIndex: line.index,
          externalName: line.externalName,
          aliasId: alias.id,
          message: `El ingrediente ${ingredient.name} necesita una cantidad mayor a cero.`,
        });
        continue;
      }

      bundleTargets.push({
        ingredientId: String(ingredient.id),
        ingredientName: ingredient.name,
        quantityPerSelection,
        totalQuantity: quantityPerSelection * line.quantity,
        unit: ingredient.unit || target.unit,
      });
    }

    if (!bundleHasError && bundleTargets.length > 0) {
      bundles.push({
        type: "bundle",
        aliasId: alias.id,
        sourceIndex: line.index,
        externalName: line.externalName,
        sourceQuantity: line.quantity,
        targets: bundleTargets,
      });
    }
  }

  return {
    version: 1,
    platform,
    resolved: lines.length > 0 && pending.length === 0 && errors.length === 0,
    sourceLineCount: lines.length,
    pendingCount: pending.length,
    errorCount: errors.length,
    products,
    ingredients,
    bundles,
    ignored,
    pending,
    errors,
    interpretedAt: new Date().toISOString(),
  };
}
