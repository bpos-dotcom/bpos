"use client";
/**
 * Producción: lo que se prepara en el negocio a partir de un insumo
 * (dedos de queso y bombers con queso, aros de cebolla con cebolla...).
 * Cada producto de producción dice con qué insumo se hace y cuánto rinde
 * (1 kg de queso → 40 dedos). Al producir, el insumo sale del inventario y
 * entran las piezas del producto, con su costo por pieza.
 *
 * Se produce de dos formas:
 *  - Desde Compras: "Va para producción" en el renglón del ticket (lo hace
 *    registerPurchase, con el costo de esa compra).
 *  - Desde Inventario → Producción: con el insumo que ya se tenía (costo de
 *    la última compra del insumo).
 */
import type { Ingredient } from "@/data/inventory";
import { adjustInventory, getInventory } from "@/lib/inventory";
import { addAuditEvent } from "@/lib/audit";
import { getCurrentUser } from "@/lib/auth";
import { addIngredientCostRecord, getLatestIngredientCost } from "@/lib/purchases";
import { expectedOutput, fmt, outputUnitCost, productionReason } from "@/lib/production-math";

export { expectedOutput, outputUnitCost, productionReason } from "@/lib/production-math";

export const PRODUCTION_KEY = "bpos_production";
export const PRODUCTION_EVENT = "bpos:production-updated";

/** yieldPerUnit: cuánto sale del producto (en su unidad) por 1 unidad del insumo */
export type ProductionItem = {
  id: string;
  outputIngredientId: number;
  inputIngredientId: number;
  yieldPerUnit: number;
  createdAt: string;
  updatedAt?: string;
};

/** Lo que va de un renglón de compra a producción (se guarda en el renglón) */
export type ProductionUse = {
  productionId: string;
  outputIngredientId: number;
  outputName: string;
  outputUnit: Ingredient["unit"];
  /** Cuánto del insumo comprado se usó (en la unidad del insumo) */
  inputQuantity: number;
  /** Cuánto salió del producto (en su unidad) */
  outputQuantity: number;
};

function read(): ProductionItem[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(PRODUCTION_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function write(items: ProductionItem[]) {
  localStorage.setItem(PRODUCTION_KEY, JSON.stringify(items));
  window.dispatchEvent(new Event(PRODUCTION_EVENT));
}

export function getProductionItems(): ProductionItem[] {
  return read();
}

/** Productos de producción que se hacen con ese insumo (para el botón de Compras) */
export function productionForInput(ingredientId: number): ProductionItem[] {
  return read().filter((p) => Number(p.inputIngredientId) === Number(ingredientId));
}

export function saveProductionItem(input: { id?: string; outputIngredientId: number; inputIngredientId: number; yieldPerUnit: number }): ProductionItem {
  const out = Number(input.outputIngredientId);
  const inp = Number(input.inputIngredientId);
  const yieldPerUnit = Number(input.yieldPerUnit);
  if (!out) throw new Error("Elige qué producto preparas.");
  if (!inp) throw new Error("Elige con qué insumo se hace.");
  if (out === inp) throw new Error("El producto y el insumo no pueden ser el mismo.");
  if (!Number.isFinite(yieldPerUnit) || yieldPerUnit <= 0) throw new Error("Escribe cuánto rinde (mayor a cero).");
  const inventory = getInventory();
  const outIng = inventory.find((i) => Number(i.id) === out);
  const inIng = inventory.find((i) => Number(i.id) === inp);
  if (!outIng || !inIng) throw new Error("Ese insumo ya no existe en el inventario.");
  const all = read();
  const same = all.find((p) => Number(p.outputIngredientId) === out && Number(p.inputIngredientId) === inp && p.id !== input.id);
  if (same) throw new Error(`${outIng.name} con ${inIng.name} ya está dado de alta.`);
  const existing = input.id ? all.find((p) => p.id === input.id) : undefined;
  const now = new Date().toISOString();
  const item: ProductionItem = {
    id: existing?.id || `prod-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    outputIngredientId: out,
    inputIngredientId: inp,
    yieldPerUnit,
    createdAt: existing?.createdAt || now,
    ...(existing ? { updatedAt: now } : {}),
  };
  write(existing ? all.map((p) => (p.id === existing.id ? item : p)) : [...all, item]);
  const user = getCurrentUser();
  addAuditEvent({
    category: "Inventario",
    action: existing ? "production.updated" : "production.created",
    description: `Producción: 1 ${inIng.unit} de ${inIng.name} rinde ${fmt(yieldPerUnit)} ${outIng.unit} de ${outIng.name}`,
    userId: String(user.id),
    userName: user.name,
    entityId: item.id,
  });
  return item;
}

export function deleteProductionItem(id: string) {
  const all = read();
  const item = all.find((p) => p.id === id);
  if (!item) return;
  write(all.filter((p) => p.id !== id));
  const inventory = getInventory();
  const name = inventory.find((i) => Number(i.id) === Number(item.outputIngredientId))?.name || "Producto";
  const user = getCurrentUser();
  addAuditEvent({ category: "Inventario", action: "production.deleted", description: `Producción: se quitó ${name}`, userId: String(user.id), userName: user.name, entityId: id });
}

/**
 * Producir con el insumo que ya se tiene: sale el insumo, entran las piezas
 * y queda el costo por pieza (costo de la última compra del insumo).
 */
export function produce(input: { productionId: string; inputQuantity: number; outputQuantity: number; note?: string }) {
  const item = read().find((p) => p.id === input.productionId);
  if (!item) throw new Error("Ese producto de producción ya no existe.");
  const inputQuantity = Number(input.inputQuantity);
  const outputQuantity = Number(input.outputQuantity);
  if (!Number.isFinite(inputQuantity) || inputQuantity <= 0) throw new Error("Escribe cuánto insumo usaste.");
  if (!Number.isFinite(outputQuantity) || outputQuantity <= 0) throw new Error("Escribe cuánto salió.");
  const inventory = getInventory();
  const inIng = inventory.find((i) => Number(i.id) === Number(item.inputIngredientId));
  const outIng = inventory.find((i) => Number(i.id) === Number(item.outputIngredientId));
  if (!inIng || !outIng) throw new Error("El insumo o el producto ya no existen en el inventario.");
  const expected = expectedOutput(item.yieldPerUnit, inputQuantity, outIng.unit);
  const origin = [input.note?.trim(), expected && Math.abs(expected - outputQuantity) > 0.0005 ? `esperado ${fmt(expected)} ${outIng.unit}` : ""].filter(Boolean).join(" · ");
  const reason = productionReason({ inputName: inIng.name, inputQuantity, inputUnit: inIng.unit, outputName: outIng.name, outputQuantity, outputUnit: outIng.unit, origin });
  adjustInventory({ ingredientId: inIng.id, quantity: inputQuantity, adjustmentType: "Ajuste negativo", reason });
  adjustInventory({ ingredientId: outIng.id, quantity: outputQuantity, adjustmentType: "Ajuste positivo", reason });
  const unitCost = outputUnitCost(getLatestIngredientCost(inIng.id)?.unitCost || 0, inputQuantity, outputQuantity);
  const now = new Date().toISOString();
  if (unitCost > 0) {
    addIngredientCostRecord({
      id: `cost-prod-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      ingredientId: outIng.id,
      ingredientName: outIng.name,
      supplier: "Producción",
      purchaseId: `production-${item.id}-${Date.now()}`,
      purchasedAt: now,
      inventoryQuantity: outputQuantity,
      total: Math.round(unitCost * outputQuantity * 100) / 100,
      unitCost,
    });
  }
  const user = getCurrentUser();
  addAuditEvent({ category: "Inventario", action: "production.made", description: reason, userId: String(user.id), userName: user.name, entityId: item.id, metadata: { inputQuantity, outputQuantity, expected, unitCost } });
  return { reason, expected, unitCost };
}

/** ¿El movimiento del Kardex es de producción? */
export const isProductionMove = (m: { reason?: string }) => String(m.reason || "").startsWith("Producción:");
