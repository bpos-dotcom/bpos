/** Cuentas de Producción sin navegador (las usan Compras, Producción y las pruebas) */

export const round = (n: number) => Math.round(n * 1000) / 1000;
export const fmt = (n: number) => String(round(n));

/** Lo que debe salir según el rendimiento (piezas enteras si el producto va por pieza) */
export function expectedOutput(yieldPerUnit: number, inputQuantity: number, outputUnit?: string) {
  const raw = Number(yieldPerUnit) * Number(inputQuantity);
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  return outputUnit === "pza" ? Math.round(raw) : round(raw);
}

/** Texto del Kardex: "Producción: 2 kg de Queso → 80 pza de Dedos de queso" */
export function productionReason(p: { inputName: string; inputQuantity: number; inputUnit: string; outputName: string; outputQuantity: number; outputUnit: string; origin?: string }) {
  return `Producción: ${fmt(p.inputQuantity)} ${p.inputUnit} de ${p.inputName} → ${fmt(p.outputQuantity)} ${p.outputUnit} de ${p.outputName}${p.origin ? ` · ${p.origin}` : ""}`;
}

/** Costo por unidad del producto: lo que costó el insumo usado entre lo que salió */
export function outputUnitCost(inputUnitCost: number, inputQuantity: number, outputQuantity: number) {
  if (!(inputUnitCost > 0) || !(inputQuantity > 0) || !(outputQuantity > 0)) return 0;
  return (inputUnitCost * inputQuantity) / outputQuantity;
}
