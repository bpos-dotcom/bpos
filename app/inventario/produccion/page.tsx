"use client";
/**
 * Tu negocio → Producción: lo que se prepara en el negocio con un insumo
 * (dedos de queso, bombers, aros de cebolla...). Aquí se da de alta cuánto
 * rinde cada insumo y se registra lo que se produjo con lo que ya había.
 * Desde Compras, el botón "Va para producción" hace lo mismo con el ticket.
 */
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import RequirePermission from "@/components/auth/RequirePermission";
import { AppShell } from "@/components/layout/AppShell";
import type { Ingredient } from "@/data/inventory";
import { canViewCosts, getCurrentUser } from "@/lib/auth";
import { requirePermissionOrAdmin } from "@/lib/permissions";
import { getInventory, getKardex, type InventoryMovement } from "@/lib/inventory";
import { getLatestIngredientCost } from "@/lib/purchases";
import {
  PRODUCTION_EVENT,
  deleteProductionItem,
  expectedOutput,
  getProductionItems,
  isProductionMove,
  outputUnitCost,
  produce,
  saveProductionItem,
  type ProductionItem,
} from "@/lib/production";

const qty = (n: number) => String(Math.round(n * 1000) / 1000);
const money = (n: number) => `$${n.toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function ProduccionPage() {
  return (
    <RequirePermission permission="inventory.view">
      <AppShell title="Producción" subtitle="Lo que preparas en tu negocio: cuánto rinde cada insumo y cuánto produjiste.">
        <Produccion />
      </AppShell>
    </RequirePermission>
  );
}

function Produccion() {
  const [items, setItems] = useState<ProductionItem[]>([]);
  const [inventory, setInventory] = useState<Ingredient[]>([]);
  const [kardex, setKardex] = useState<InventoryMovement[]>([]);
  const [editing, setEditing] = useState<{ id?: string; output: string; input: string; yieldPerUnit: string } | null>(null);
  const [making, setMaking] = useState<{ id: string; input: string; output: string; touched: boolean } | null>(null);
  const [showCosts, setShowCosts] = useState(false);

  useEffect(() => {
    const load = () => {
      setItems(getProductionItems());
      setInventory(getInventory());
      setKardex(getKardex());
      setShowCosts(canViewCosts(getCurrentUser().role));
    };
    load();
    window.addEventListener(PRODUCTION_EVENT, load);
    window.addEventListener("bpos:inventory-updated", load);
    window.addEventListener("bpos:purchases-updated", load);
    return () => {
      window.removeEventListener(PRODUCTION_EVENT, load);
      window.removeEventListener("bpos:inventory-updated", load);
      window.removeEventListener("bpos:purchases-updated", load);
    };
  }, []);

  const byId = useMemo(() => new Map(inventory.map((i) => [Number(i.id), i])), [inventory]);
  const sorted = useMemo(() => [...inventory].sort((a, b) => a.name.localeCompare(b.name, "es")), [inventory]);
  // Primero lo que ya está en la categoría "Producción"
  const outputOptions = useMemo(() => [...sorted].sort((a, b) => Number(/producci/i.test(b.category || "")) - Number(/producci/i.test(a.category || ""))), [sorted]);
  const history = useMemo(() => kardex.filter((m) => isProductionMove(m) && m.type === "Ajuste positivo").sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, 15), [kardex]);

  async function canAdjust(action: string) {
    return requirePermissionOrAdmin(getCurrentUser(), "inventory.adjust", action);
  }

  async function saveItem() {
    if (!editing) return;
    try {
      if (!(await canAdjust("dar de alta producción"))) return;
      saveProductionItem({ id: editing.id, outputIngredientId: Number(editing.output), inputIngredientId: Number(editing.input), yieldPerUnit: Number(editing.yieldPerUnit) });
      setEditing(null);
    } catch (e) {
      alert(e instanceof Error ? e.message : "No se pudo guardar.");
    }
  }

  async function remove(item: ProductionItem) {
    const name = byId.get(Number(item.outputIngredientId))?.name || "este producto";
    if (!confirm(`¿Quitar ${name} de Producción? Su inventario no cambia.`)) return;
    if (!(await canAdjust("quitar producción"))) return;
    deleteProductionItem(item.id);
  }

  async function make() {
    if (!making) return;
    try {
      if (!(await canAdjust("registrar producción"))) return;
      const r = produce({ productionId: making.id, inputQuantity: Number(making.input), outputQuantity: Number(making.output) });
      setMaking(null);
      alert(`Listo. ${r.reason.replace("Producción: ", "")}`);
    } catch (e) {
      alert(e instanceof Error ? e.message : "No se pudo registrar.");
    }
  }

  const editInput = editing ? byId.get(Number(editing.input)) : undefined;
  const editOutput = editing ? byId.get(Number(editing.output)) : undefined;

  return (
    <div className="space-y-6">
      <section className="rounded-3xl border border-zinc-800 bg-zinc-950 p-5 text-sm text-zinc-400">
        <p>
          <b className="text-white">¿Cómo funciona?</b> Da de alta lo que preparas (por ejemplo <b>Dedos de queso</b>) con el insumo que lleva y cuánto rinde. Al
          registrar una compra de ese insumo te sale el botón <b className="text-orange-400">🏭 Va para producción</b>: lo que mandes sale del insumo y entra como piezas
          del producto, con su costo por pieza. Si preparas con lo que ya tenías, usa <b>Producir</b> aquí.
        </p>
        <p className="mt-2">
          El producto que preparas debe existir como insumo en <Link href="/configuracion/ingredientes" className="font-black text-orange-400 underline">Ingredientes</Link> (por pieza), y la receta del platillo debe descontar ese insumo.
        </p>
      </section>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-black">Lo que preparas</h2>
        <button onClick={() => setEditing({ output: "", input: "", yieldPerUnit: "" })} className="rounded-2xl bg-orange-500 px-5 py-3 font-black text-black">
          + Agregar producto de producción
        </button>
      </div>

      {editing && (
        <section className="rounded-3xl border border-orange-500/60 bg-zinc-950 p-5">
          <h3 className="font-black text-orange-400">{editing.id ? "Cambiar producción" : "Nuevo producto de producción"}</h3>
          <div className="mt-4 grid gap-3 md:grid-cols-3">
            <label className="text-xs font-black text-zinc-400">
              ¿Qué preparas?
              <select value={editing.output} onChange={(e) => setEditing({ ...editing, output: e.target.value })} className="mt-1 w-full rounded-xl border border-zinc-800 bg-black px-3 py-3 text-sm text-white">
                <option value="">Elige el producto…</option>
                {outputOptions.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name} ({i.unit}){/producci/i.test(i.category || "") ? " · Producción" : ""}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs font-black text-zinc-400">
              ¿Con qué insumo se hace?
              <select value={editing.input} onChange={(e) => setEditing({ ...editing, input: e.target.value })} className="mt-1 w-full rounded-xl border border-zinc-800 bg-black px-3 py-3 text-sm text-white">
                <option value="">Elige el insumo…</option>
                {sorted.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name} ({i.unit})
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs font-black text-zinc-400">
              ¿Cuánto rinde?
              <div className="mt-1 flex items-center gap-2 text-sm text-white">
                <span className="whitespace-nowrap">1 {editInput?.unit || "unidad"} =</span>
                <input type="number" min="0" step="any" value={editing.yieldPerUnit} onChange={(e) => setEditing({ ...editing, yieldPerUnit: e.target.value })} placeholder="40" className="w-24 rounded-xl border border-zinc-800 bg-black px-3 py-3" />
                <span>{editOutput?.unit || ""}</span>
              </div>
            </label>
          </div>
          {editInput && editOutput && Number(editing.yieldPerUnit) > 0 && (
            <p className="mt-3 text-sm text-zinc-300">
              1 {editInput.unit} de {editInput.name} rinde {qty(Number(editing.yieldPerUnit))} {editOutput.unit} de {editOutput.name}.
            </p>
          )}
          <div className="mt-4 flex gap-3">
            <button onClick={saveItem} className="rounded-2xl bg-orange-500 px-5 py-3 font-black text-black">
              Guardar
            </button>
            <button onClick={() => setEditing(null)} className="rounded-2xl border border-zinc-700 px-5 py-3 font-black text-zinc-300">
              Cancelar
            </button>
          </div>
        </section>
      )}

      {!items.length && !editing && (
        <p className="rounded-3xl border border-dashed border-zinc-800 p-8 text-center text-zinc-500">Aún no tienes productos de producción. Agrega el primero (por ejemplo, Dedos de queso).</p>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        {items.map((item) => {
          const out = byId.get(Number(item.outputIngredientId));
          const inp = byId.get(Number(item.inputIngredientId));
          const inCost = inp ? getLatestIngredientCost(inp.id)?.unitCost || 0 : 0;
          const perPiece = outputUnitCost(inCost, 1, item.yieldPerUnit);
          const open = making?.id === item.id;
          const expected = open && out ? expectedOutput(item.yieldPerUnit, Number(making.input), out.unit) : 0;
          return (
            <section key={item.id} className="rounded-3xl border border-zinc-800 bg-zinc-950 p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-lg font-black">🏭 {out?.name || "Producto eliminado"}</p>
                  <p className="mt-1 text-sm text-zinc-400">
                    1 {inp?.unit} de <b className="text-zinc-200">{inp?.name || "insumo eliminado"}</b> rinde <b className="text-zinc-200">{qty(item.yieldPerUnit)} {out?.unit}</b>
                  </p>
                  {showCosts && perPiece > 0 && (
                    <p className="mt-1 text-xs text-zinc-500">
                      ≈ {money(perPiece)} por {out?.unit} (con el último costo del insumo)
                    </p>
                  )}
                </div>
                <div className="text-right">
                  <p className="text-xs text-zinc-500">Tienes</p>
                  <p className={`text-2xl font-black ${out && out.stock <= 0 ? "text-red-400" : "text-green-400"}`}>
                    {out ? qty(out.stock) : "—"} <span className="text-sm">{out?.unit}</span>
                  </p>
                  {inp && <p className="text-xs text-zinc-500">{inp.name}: {qty(inp.stock)} {inp.unit}</p>}
                </div>
              </div>

              {open && out && inp && (
                <div className="mt-4 rounded-2xl border border-orange-500/50 bg-black p-4">
                  <div className="flex flex-wrap items-end gap-3 text-sm">
                    <label className="text-xs font-black text-zinc-400">
                      Usaste de {inp.name}
                      <div className="mt-1 flex items-center gap-2">
                        <input
                          type="number"
                          min="0"
                          step="any"
                          autoFocus
                          value={making.input}
                          onChange={(e) => {
                            const input = e.target.value;
                            setMaking({ ...making, input, output: making.touched ? making.output : String(expectedOutput(item.yieldPerUnit, Number(input), out.unit) || "") });
                          }}
                          className="w-28 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-white"
                        />
                        <span className="text-white">{inp.unit}</span>
                      </div>
                    </label>
                    <label className="text-xs font-black text-zinc-400">
                      Salieron de {out.name}
                      <div className="mt-1 flex items-center gap-2">
                        <input type="number" min="0" step="any" value={making.output} onChange={(e) => setMaking({ ...making, output: e.target.value, touched: true })} className="w-28 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-white" />
                        <span className="text-white">{out.unit}</span>
                      </div>
                    </label>
                  </div>
                  {expected > 0 && Number(making.output) > 0 && Math.abs(expected - Number(making.output)) > 0.0005 && (
                    <p className={`mt-2 text-xs font-black ${Number(making.output) < expected ? "text-yellow-300" : "text-green-400"}`}>
                      Según el rendimiento debían salir {qty(expected)} {out.unit}: {Number(making.output) < expected ? `${qty(expected - Number(making.output))} menos` : `${qty(Number(making.output) - expected)} más`}.
                    </p>
                  )}
                  {Number(making.input) > inp.stock && <p className="mt-2 text-xs font-black text-red-300">⚠️ Solo tienes {qty(inp.stock)} {inp.unit} de {inp.name}; el inventario quedará en negativo.</p>}
                  <div className="mt-3 flex gap-2">
                    <button onClick={make} className="rounded-xl bg-orange-500 px-4 py-2 font-black text-black">
                      Registrar producción
                    </button>
                    <button onClick={() => setMaking(null)} className="rounded-xl border border-zinc-700 px-4 py-2 font-black text-zinc-300">
                      Cancelar
                    </button>
                  </div>
                </div>
              )}

              {!open && (
                <div className="mt-4 flex flex-wrap gap-2">
                  <button onClick={() => setMaking({ id: item.id, input: "", output: "", touched: false })} disabled={!out || !inp} className="rounded-xl bg-orange-500 px-4 py-2 text-sm font-black text-black disabled:opacity-40">
                    Producir
                  </button>
                  <button onClick={() => setEditing({ id: item.id, output: String(item.outputIngredientId), input: String(item.inputIngredientId), yieldPerUnit: String(item.yieldPerUnit) })} className="rounded-xl border border-zinc-700 px-4 py-2 text-sm font-black text-zinc-300">
                    Cambiar rendimiento
                  </button>
                  <button onClick={() => remove(item)} className="rounded-xl border border-red-500/50 px-4 py-2 text-sm font-black text-red-400">
                    Quitar
                  </button>
                </div>
              )}
            </section>
          );
        })}
      </div>

      {history.length > 0 && (
        <section className="rounded-3xl border border-zinc-800 bg-zinc-950 p-5">
          <h2 className="font-black">Últimas producciones</h2>
          <ul className="mt-3 space-y-2 text-sm">
            {history.map((m) => (
              <li key={m.id} className="flex flex-wrap justify-between gap-2 border-b border-zinc-900 pb-2">
                <span className="text-zinc-300">{String(m.reason).replace("Producción: ", "")}</span>
                <span className="text-xs text-zinc-500">
                  {new Date(m.createdAt).toLocaleString("es-MX", { dateStyle: "short", timeStyle: "short" })}
                  {m.userName ? ` · ${m.userName}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
