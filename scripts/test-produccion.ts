/**
 * Producción: el queso de una compra que "va para producción" sale del
 * insumo y entra como dedos de queso (con su costo por pieza); cancelar la
 * compra lo regresa todo; producir con lo que ya había usa el último costo.
 *   npx tsx scripts/test-produccion.ts
 */

export {};

const store = new Map<string, string>();
const g = globalThis as unknown as { window: unknown; localStorage: unknown; CustomEvent: unknown; Event: unknown };
g.localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
};
g.window = { dispatchEvent: () => true, addEventListener: () => undefined, removeEventListener: () => undefined, setInterval: () => 0, clearInterval: () => undefined };
g.CustomEvent = class {
  constructor(public type: string, public init?: unknown) {}
};
g.Event = class {
  constructor(public type: string) {}
};

let ok = 0;
let bad = 0;
const check = (name: string, cond: boolean, extra?: unknown) => {
  if (cond) ok++;
  else bad++;
  console.log(`${cond ? "OK   " : "FALLA"} ${name}${!cond && extra !== undefined ? ` → ${JSON.stringify(extra)}` : ""}`);
};
const throws = (fn: () => unknown) => {
  try {
    fn();
    return false;
  } catch {
    return true;
  }
};

async function main() {
  const math = await import("../lib/production-math");
  const prod = await import("../lib/production");
  const purchases = await import("../lib/purchases");
  const inv = await import("../lib/inventory");
  const set = (k: string, v: unknown) => localStorage.setItem(k, JSON.stringify(v));
  const stock = (id: number) => (JSON.parse(localStorage.getItem("bpos_inventory") || "[]") as { id: number; stock: number }[]).find((i) => i.id === id)?.stock;

  // Cuentas
  check("1 kg rinde 40: 2.5 kg → 100 pza", math.expectedOutput(40, 2.5, "pza") === 100);
  check("por pieza se redondea: 0.33 kg × 40 = 13 pza", math.expectedOutput(40, 0.33, "pza") === 13);
  check("en kg no se redondea a entero: 1.5 × 0.9 = 1.35", math.expectedOutput(0.9, 1.5, "kg") === 1.35);
  check("costo por pieza: $100/kg, 4 kg → 160 pza = $2.50", math.outputUnitCost(100, 4, 160) === 2.5);
  check("sin costo no hay costo por pieza", math.outputUnitCost(0, 4, 160) === 0);

  const QUESO = 10;
  const DEDOS = 20;
  const BOMBERS = 30;
  set("bpos_inventory", [
    { id: QUESO, name: "Queso Sotavento", unit: "kg", stock: 2, minimum: 0 },
    { id: DEDOS, name: "Dedos de queso", unit: "pza", stock: 5, minimum: 0, category: "Producción" },
    { id: BOMBERS, name: "Bombers Jalapeño", unit: "pza", stock: 0, minimum: 0, category: "Producción" },
  ]);

  // Alta
  check("no se puede: producto = insumo", throws(() => prod.saveProductionItem({ outputIngredientId: QUESO, inputIngredientId: QUESO, yieldPerUnit: 1 })));
  check("no se puede: rendimiento 0", throws(() => prod.saveProductionItem({ outputIngredientId: DEDOS, inputIngredientId: QUESO, yieldPerUnit: 0 })));
  const dedos = prod.saveProductionItem({ outputIngredientId: DEDOS, inputIngredientId: QUESO, yieldPerUnit: 40 });
  const bombers = prod.saveProductionItem({ outputIngredientId: BOMBERS, inputIngredientId: QUESO, yieldPerUnit: 25 });
  check("no se repite el mismo producto con el mismo insumo", throws(() => prod.saveProductionItem({ outputIngredientId: DEDOS, inputIngredientId: QUESO, yieldPerUnit: 30 })));
  check("el queso sale en dos productos de producción", prod.productionForInput(QUESO).length === 2);
  const editado = prod.saveProductionItem({ id: bombers.id, outputIngredientId: BOMBERS, inputIngredientId: QUESO, yieldPerUnit: 24 });
  check("cambiar rendimiento no duplica", prod.getProductionItems().length === 2 && editado.yieldPerUnit === 24);

  // Compra: 10 kg de queso por $1,000; 4 kg van a dedos (160 pza)
  const line = (production?: import("../lib/production").ProductionUse) => ({ id: "i1", ticketName: "QUESO SOTAVENTO", ingredientId: QUESO, ingredientName: "Queso Sotavento", purchasedQuantity: 1, inventoryQuantity: 10, unit: "kg" as const, lineTotal: 1000, ...(production ? { production } : {}) });
  const use = { productionId: dedos.id, outputIngredientId: DEDOS, outputName: "Dedos de queso", outputUnit: "pza" as const, inputQuantity: 4, outputQuantity: 160 };

  const kardexAntes = inv.getKardex().length;
  check(
    "no se puede mandar a producción más de lo que entró",
    throws(() => purchases.registerPurchase({ supplier: "Sotavento", subtotal: 1000, tax: 0, total: 1000, source: "manual", items: [line({ ...use, inputQuantity: 11 })] }))
  );
  check("…y no se movió nada", stock(QUESO) === 2 && stock(DEDOS) === 5 && inv.getKardex().length === kardexAntes);

  const compra = purchases.registerPurchase({ supplier: "Sotavento", subtotal: 1000, tax: 0, total: 1000, source: "manual", items: [line(use)] });
  check("queso: 2 + 10 − 4 = 8 kg", stock(QUESO) === 8, stock(QUESO));
  check("dedos: 5 + 160 = 165 pza", stock(DEDOS) === 165, stock(DEDOS));
  const moves = inv.getKardex().slice(kardexAntes);
  check("kardex: entrada de compra, salida y entrada de producción", moves.length === 3 && moves.filter(prod.isProductionMove).length === 2, moves.map((m) => m.reason));
  check("el motivo dice de qué compra vino", moves.some((m) => m.reason === `Producción: 4 kg de Queso Sotavento → 160 pza de Dedos de queso · compra ${compra.folio}`), moves.map((m) => m.reason));
  check("costo del queso: $100 por kg", purchases.getLatestIngredientCost(QUESO)?.unitCost === 100);
  check("costo de los dedos: $2.50 por pieza", purchases.getLatestIngredientCost(DEDOS)?.unitCost === 2.5, purchases.getLatestIngredientCost(DEDOS));
  check("la compra guarda lo que fue a producción", purchases.getPurchases()[0].items[0].production?.outputQuantity === 160);

  // Cancelar la compra lo regresa todo
  purchases.cancelPurchase(compra.id, "prueba");
  check("al cancelar, el queso regresa a 2 kg", stock(QUESO) === 2, stock(QUESO));
  check("al cancelar, los dedos regresan a 5", stock(DEDOS) === 5, stock(DEDOS));
  check("al cancelar, se van los costos de esa compra", !purchases.getLatestIngredientCost(DEDOS) && !purchases.getLatestIngredientCost(QUESO));

  // Compra normal (sin el botón): todo al queso
  purchases.registerPurchase({ supplier: "Sotavento", subtotal: 900, tax: 0, total: 900, source: "manual", items: [line()].map((x) => ({ ...x, lineTotal: 900 })) });
  check("sin producción, entran los 10 kg al queso", stock(QUESO) === 12 && stock(DEDOS) === 5);

  // Producir con lo que ya había: 1 kg → 22 bombers (esperado 24)
  const r = prod.produce({ productionId: bombers.id, inputQuantity: 1, outputQuantity: 22 });
  check("producir: queso 12 − 1 = 11", stock(QUESO) === 11);
  check("producir: bombers 0 + 22", stock(BOMBERS) === 22);
  check("se anota lo que debía salir", r.expected === 24 && r.reason.includes("esperado 24 pza"), r);
  check("costo por bomber: $90 / 22", Math.abs((purchases.getLatestIngredientCost(BOMBERS)?.unitCost || 0) - 90 / 22) < 1e-9);
  check("no se puede producir 0", throws(() => prod.produce({ productionId: bombers.id, inputQuantity: 0, outputQuantity: 5 })));

  prod.deleteProductionItem(bombers.id);
  check("quitar de producción no toca el inventario", prod.getProductionItems().length === 1 && stock(BOMBERS) === 22);

  console.log(`\n${ok} bien, ${bad} mal`);
  if (bad) process.exit(1);
}

void main();
