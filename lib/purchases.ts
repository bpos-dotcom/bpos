"use client";

import type { Ingredient } from "@/data/inventory";
import { adjustInventory, getInventory } from "@/lib/inventory";
import { addAuditEvent } from "@/lib/audit";
import { getCurrentUser } from "@/lib/auth";
import { resolveOperationsAlert, upsertOperationsAlert } from "@/lib/notifications/operationsCenter";
import { whatsappLink } from "@/lib/whatsapp";
import { applyPurchaseToArticles } from "@/lib/retail";
import type { ProductionUse } from "@/lib/production";
import { outputUnitCost, productionReason } from "@/lib/production-math";

export type Supplier = { id:string; name:string; phone?:string; whatsapp?:string; rfc?:string; notes?:string; active:boolean; createdAt:string; };
export type PurchaseItem = { id:string; ticketName?:string; ingredientId:number; ingredientName:string; purchasedQuantity:number; inventoryQuantity:number; unit:Ingredient["unit"]; lineTotal:number; receivedQuantity?:number; /** Parte del renglón que se fue a producción (dedos de queso con el queso de este ticket) */ production?:ProductionUse; };
/** paidWeekOf: lunes (AAAA-MM-DD) de la semana de ingresos con que se pagó; sin él, la semana de la compra */
export type Purchase = { paidWeekOf?:string; id:string; folio:string; createdAt:string; supplier:string; invoice?:string; paymentMethod?:string; subtotal:number; tax:number; total:number; items:PurchaseItem[]; note?:string; source:"manual"|"ocr"|"shopping-list"; ocrText?:string; imageName?:string; status:"confirmed"|"cancelled"; cancelledAt?:string; cancelledBy?:string; cancellationReason?:string; createdBy?:string; };
/** occasional: compra de una sola vez (emergencia, otro proveedor): se pagó, pero su precio no es el costo del insumo */
export type IngredientCostRecord = { id:string; ingredientId:number; ingredientName:string; supplier:string; purchaseId:string; purchasedAt:string; inventoryQuantity:number; total:number; unitCost:number; occasional?:boolean; occasionalReason?:string; };

const PURCHASES_KEY="bpos_purchases";
const SUPPLIERS_KEY="bpos_suppliers";
const COSTS_KEY="bpos_ingredient_cost_history";
const SEQ_KEY="bpos_purchase_sequence";
const ALIASES_KEY="bpos_purchase_aliases";
const EVENT="bpos:purchases-updated";
export const PURCHASES_EVENT = EVENT;

function read<T>(key:string,fallback:T):T { if(typeof window==="undefined") return fallback; try { const raw=localStorage.getItem(key); return raw?JSON.parse(raw):fallback; } catch{return fallback;} }
function write(key:string,value:unknown){ localStorage.setItem(key,JSON.stringify(value)); window.dispatchEvent(new Event(EVENT)); }
function norm(value:string){return value.normalize("NFD").replace(/[\u0300-\u036f]/g,"").trim().toLowerCase().replace(/\s+/g," ");}
function nextFolio(){ const n=Number(localStorage.getItem(SEQ_KEY)||"0")+1; localStorage.setItem(SEQ_KEY,String(n)); return `C-${String(n).padStart(6,"0")}`; }

export function getSuppliers():Supplier[]{return read(SUPPLIERS_KEY,[]);}
export function saveSupplier(input:Omit<Supplier,"id"|"createdAt"|"active"> & Partial<Pick<Supplier,"id"|"active">>){ const items=getSuppliers(); const existing=input.id?items.find(x=>x.id===input.id):items.find(x=>norm(x.name)===norm(input.name)); const item:Supplier={id:existing?.id||`supplier-${Date.now()}`,createdAt:existing?.createdAt||new Date().toISOString(),active:input.active??existing?.active??true,...input}; const next=existing?items.map(x=>x.id===existing.id?item:x):[...items,item]; write(SUPPLIERS_KEY,next); return item; }

export function getPurchases():Purchase[]{return read(PURCHASES_KEY,[]);}
export function getIngredientCostHistory():IngredientCostRecord[]{return read(COSTS_KEY,[]);}
/** Agrega un costo al historial (producción: costo por pieza de lo que se preparó) */
export function addIngredientCostRecord(record:IngredientCostRecord){write(COSTS_KEY,[...getIngredientCostHistory(),record]);}
/** Costo vigente del insumo: la compra más reciente que no fue ocasional */
export function getLatestIngredientCost(ingredientId:number){return getIngredientCostHistory().filter(x=>x.ingredientId===ingredientId&&!x.occasional).sort((a,b)=>+new Date(b.purchasedAt)-+new Date(a.purchasedAt))[0];}

export function registerPurchase(input:Omit<Purchase,"id"|"folio"|"createdAt"|"status"|"createdBy">):Purchase {
 if(typeof window==="undefined") throw new Error("Compras solo está disponible en navegador.");
 if(!input.supplier.trim()) throw new Error("Captura el proveedor.");
 if(!input.items.length) throw new Error("Agrega al menos un producto.");
 const user=getCurrentUser(); const now=new Date().toISOString();
 const purchase:Purchase={...input,id:`purchase-${Date.now()}-${Math.random().toString(36).slice(2,7)}`,folio:nextFolio(),createdAt:now,status:"confirmed",createdBy:user.name};
 // Lo que va a producción se revisa antes de mover nada
 for(const item of purchase.items){
   const p=item.production; if(!p) continue;
   if(!(p.inputQuantity>0)||p.inputQuantity>item.inventoryQuantity+1e-9) throw new Error(`Lo que va a producción de ${item.ingredientName} debe ser más de 0 y no más de lo que entró (${item.inventoryQuantity} ${item.unit}).`);
   if(!(p.outputQuantity>0)) throw new Error(`Escribe cuánto sale de ${p.outputName}.`);
 }
 const costHistory=getIngredientCostHistory();
 for(const item of purchase.items){
   if(!Number.isFinite(item.inventoryQuantity)||item.inventoryQuantity<=0) throw new Error(`Cantidad inválida: ${item.ingredientName}`);
   adjustInventory({ingredientId:item.ingredientId,quantity:item.inventoryQuantity,adjustmentType:"Ajuste positivo",reason:`${purchase.folio} · ${purchase.supplier}${purchase.invoice?` · Ticket ${purchase.invoice}`:""}`});
   if(item.lineTotal>0){
     const previous=getLatestIngredientCost(item.ingredientId); const unitCost=item.lineTotal/item.inventoryQuantity;
     costHistory.push({id:`cost-${Date.now()}-${item.id}`,ingredientId:item.ingredientId,ingredientName:item.ingredientName,supplier:purchase.supplier,purchaseId:purchase.id,purchasedAt:now,inventoryQuantity:item.inventoryQuantity,total:item.lineTotal,unitCost});
     if(previous?.unitCost && unitCost>previous.unitCost*1.1){ const pct=((unitCost/previous.unitCost)-1)*100; upsertOperationsAlert({id:`purchase-cost:${purchase.id}:${item.ingredientId}`,priority:"warning",title:"Aumento de costo",message:`${item.ingredientName} aumentó ${pct.toFixed(1)}% (${previous.unitCost.toFixed(2)} → ${unitCost.toFixed(2)} por ${item.unit}).`,source:"Compras",moduleHref:"/compras",metadata:{purchaseId:purchase.id,ingredientId:item.ingredientId,previousUnitCost:previous.unitCost,unitCost}}); }
   }
   // Va para producción: sale esa parte del insumo y entran las piezas, con su costo por pieza
   if(item.production){
     const p=item.production;
     const reason=productionReason({inputName:item.ingredientName,inputQuantity:p.inputQuantity,inputUnit:item.unit,outputName:p.outputName,outputQuantity:p.outputQuantity,outputUnit:p.outputUnit,origin:`compra ${purchase.folio}`});
     adjustInventory({ingredientId:item.ingredientId,quantity:p.inputQuantity,adjustmentType:"Ajuste negativo",reason});
     adjustInventory({ingredientId:p.outputIngredientId,quantity:p.outputQuantity,adjustmentType:"Ajuste positivo",reason});
     const outCost=item.lineTotal>0?outputUnitCost(item.lineTotal/item.inventoryQuantity,p.inputQuantity,p.outputQuantity):0;
     if(outCost>0) costHistory.push({id:`cost-prod-${Date.now()}-${item.id}`,ingredientId:p.outputIngredientId,ingredientName:p.outputName,supplier:"Producción",purchaseId:purchase.id,purchasedAt:now,inventoryQuantity:p.outputQuantity,total:Math.round(outCost*p.outputQuantity*100)/100,unitCost:outCost});
   }
 }
 write(COSTS_KEY,costHistory); write(PURCHASES_KEY,[...getPurchases(),purchase]);
 // Tienda: el artículo toma el costo de esta compra (y el proveedor si no tenía)
 applyPurchaseToArticles(purchase.items,purchase.supplier);
 addAuditEvent({category:"Compras",action:"purchase.created",description:`${purchase.folio} registrada con ${purchase.supplier} por $${purchase.total.toFixed(2)}`,userId:String(user.id),userName:user.name,entityId:purchase.id,metadata:{folio:purchase.folio,total:purchase.total,source:purchase.source,items:purchase.items.length}});
 return purchase;
}

/** Motivos al resolver un "Aumento de costo" (los ocasionales no cambian el costo del insumo) */
export const COST_RAISE_REASONS=[
 {key:"emergencia",label:"Compra de emergencia",occasional:true},
 {key:"ocasional",label:"Compra ocasional",occasional:true},
 {key:"otro-proveedor",label:"Otro proveedor (solo esta vez)",occasional:true},
 {key:"subio",label:"Sí subió de precio",occasional:false},
] as const;
export type CostRaiseReason=(typeof COST_RAISE_REASONS)[number]["key"];

/** Registro de costo de una alerta "Aumento de costo" (de compra o puesto a mano) */
export function costRecordForAlert(alertId:string){
 const history=getIngredientCostHistory();
 if(alertId.startsWith("manual-cost:")) return history.find(c=>c.id===alertId.slice("manual-cost:".length));
 const m=/^purchase-cost:(.+):(-?\d+)$/.exec(alertId);
 return m?history.find(c=>c.purchaseId===m[1]&&String(c.ingredientId)===m[2]):undefined;
}

/**
 * Resuelve el aviso de aumento de costo con su motivo. Si fue de una sola vez
 * (emergencia, ocasional, otro proveedor) esa compra queda marcada: el gasto
 * sí cuenta en Compras y Finanzas, pero el costo del insumo (recetas, food
 * cost, mermas) sigue siendo el de antes y la próxima compra se compara con él.
 */
export function resolveCostRaise(alertId:string,reason:CostRaiseReason,note="",by?:string){
 const option=COST_RAISE_REASONS.find(r=>r.key===reason); if(!option) throw new Error("Elige el motivo.");
 const record=costRecordForAlert(alertId);
 const user=getCurrentUser(); const who=by||user.name;
 if(record){
  write(COSTS_KEY,getIngredientCostHistory().map(c=>c.id===record.id?{...c,occasional:option.occasional||undefined,occasionalReason:option.occasional?option.label:undefined}:c));
 }
 const current=record?getLatestIngredientCost(record.ingredientId):undefined;
 const detail=option.occasional?(current?` · el costo se queda en $${current.unitCost.toFixed(2)}`:" · no cambia el costo"):" · el costo nuevo se queda";
 resolveOperationsAlert(alertId,who,`${option.label}${detail}${note.trim()?` · ${note.trim()}`:""}`);
 addAuditEvent({category:"Compras",action:"cost.raise_resolved",description:`${record?.ingredientName||"Insumo"}: aumento de costo resuelto (${option.label})${detail}`,userId:String(user.id),userName:who,entityId:record?.id,metadata:{alertId,reason,occasional:option.occasional}});
 return {record,occasional:option.occasional};
}

/** Costo puesto a mano en la ficha del insumo (sin compra): no toca la existencia ni el Kardex y no cuenta como compra; la siguiente compra real, al ser más nueva, lo reemplaza */
export const isManualCost=(c:Pick<IngredientCostRecord,"purchaseId">)=>String(c.purchaseId||"").startsWith("manual-");
export function setManualCost(input:{ingredientId:number;ingredientName:string;unit:Ingredient["unit"];packages:number;perPackage:number;total:number}):IngredientCostRecord{
 const quantity=Math.round(input.packages*input.perPackage*1e6)/1e6;
 if(!(quantity>0)) throw new Error("Escribe cuántos paquetes y cuánto trae cada uno.");
 if(!(input.total>0)) throw new Error("Escribe cuánto costó.");
 const user=getCurrentUser(); const now=new Date().toISOString(); const unitCost=input.total/quantity;
 const previous=getLatestIngredientCost(input.ingredientId);
 const record:IngredientCostRecord={id:`cost-manual-${Date.now()}-${Math.random().toString(36).slice(2,6)}`,ingredientId:input.ingredientId,ingredientName:input.ingredientName,supplier:"Puesto a mano",purchaseId:`manual-${Date.now()}`,purchasedAt:now,inventoryQuantity:quantity,total:input.total,unitCost};
 write(COSTS_KEY,[...getIngredientCostHistory(),record]);
 if(previous?.unitCost && unitCost>previous.unitCost*1.1){ const pct=((unitCost/previous.unitCost)-1)*100; upsertOperationsAlert({id:`manual-cost:${record.id}`,priority:"warning",title:"Aumento de costo",message:`${input.ingredientName} aumentó ${pct.toFixed(1)}% (${previous.unitCost.toFixed(2)} → ${unitCost.toFixed(2)} por ${input.unit}).`,source:"Inventario",moduleHref:"/inventario",metadata:{ingredientId:input.ingredientId,previousUnitCost:previous.unitCost,unitCost}}); }
 addAuditEvent({category:"Inventario",action:"ingredient.cost",description:`${input.ingredientName}: costo puesto a mano $${unitCost.toFixed(4)} por ${input.unit} (${input.packages} × ${input.perPackage} ${input.unit} = $${input.total.toFixed(2)})`,userId:String(user.id),userName:user.name,metadata:{ingredientId:input.ingredientId,unitCost,packages:input.packages,perPackage:input.perPackage,total:input.total}});
 return record;
}

export function cancelPurchase(id:string,reason:string){ if(!reason.trim()) throw new Error("El motivo de cancelación es obligatorio."); const purchases=getPurchases(); const purchase=purchases.find(x=>x.id===id); if(!purchase||purchase.status==="cancelled") throw new Error("Compra no disponible para cancelar."); const user=getCurrentUser(); purchase.items.forEach(item=>{ const p=item.production; if(p&&p.outputQuantity>0){ adjustInventory({ingredientId:p.outputIngredientId,quantity:p.outputQuantity,adjustmentType:"Ajuste negativo",reason:`Cancelación ${purchase.folio} (producción de ${p.outputName}) · ${reason}`}); adjustInventory({ingredientId:item.ingredientId,quantity:p.inputQuantity,adjustmentType:"Ajuste positivo",reason:`Cancelación ${purchase.folio} (regresa lo de producción) · ${reason}`}); } adjustInventory({ingredientId:item.ingredientId,quantity:item.inventoryQuantity,adjustmentType:"Ajuste negativo",reason:`Cancelación ${purchase.folio} · ${reason}`}); }); const next=purchases.map(x=>x.id===id?{...x,status:"cancelled" as const,cancelledAt:new Date().toISOString(),cancelledBy:user.name,cancellationReason:reason}:x); write(PURCHASES_KEY,next); write(COSTS_KEY,getIngredientCostHistory().filter(c=>c.purchaseId!==id)); addAuditEvent({category:"Compras",action:"purchase.cancelled",description:`${purchase.folio} cancelada: ${reason}`,userId:String(user.id),userName:user.name,entityId:id}); }

/** Cambia con qué semana de ingresos se pagó una compra (Finanzas la cuenta en esa semana) */
export function setPurchaseWeek(id:string,weekOf:string){
 const purchases=getPurchases(); const p=purchases.find(x=>x.id===id); if(!p) return;
 write(PURCHASES_KEY,purchases.map(x=>x.id===id?{...x,paidWeekOf:weekOf||undefined}:x));
 addAuditEvent({category:"Compras",action:"purchase.week",description:`${p.folio}: pagada con ingresos de la semana del ${weekOf}`,entityId:id});
}

// ------------------------------------------------------------------
// Equivalencias: cómo viene escrito un artículo en el ticket del
// proveedor y cuánto agrega al inventario una presentación.
// Ej.: "PAPA 7X7 CAJA" (Costco) → Papas → 16320 g
// ------------------------------------------------------------------
/** byWeight: a granel (carne, verdura): se sabe a qué insumo va, pero la cantidad es lo que pesó en cada ticket */
export type PurchaseAlias = { id:string; ticketName:string; supplier?:string; ingredientId:number; ingredientName:string; quantity:number; unit:Ingredient["unit"]; byWeight?:boolean; createdAt:string; };

export function getPurchaseAliases():PurchaseAlias[]{return read(ALIASES_KEY,[]);}

export function addPurchaseAlias(input:Omit<PurchaseAlias,"id"|"createdAt">):PurchaseAlias{
 if(!input.ticketName.trim()) throw new Error("Escribe el nombre como aparece en el ticket.");
 if(!(input.quantity>0)) throw new Error("La cantidad por presentación debe ser mayor a cero.");
 const all=getPurchaseAliases();
 const existing=all.find(a=>norm(a.ticketName)===norm(input.ticketName)&&norm(a.supplier||"")===norm(input.supplier||""));
 const item:PurchaseAlias={...input,ticketName:input.ticketName.trim(),supplier:input.supplier?.trim()||undefined,id:existing?.id||`palias-${Date.now()}-${Math.random().toString(36).slice(2,6)}`,createdAt:existing?.createdAt||new Date().toISOString()};
 write(ALIASES_KEY,existing?all.map(a=>a.id===existing.id?item:a):[...all,item]);
 return item;
}

export function deletePurchaseAlias(id:string){write(ALIASES_KEY,getPurchaseAliases().filter(a=>a.id!==id));}

/** Busca la equivalencia de una línea del ticket (prioriza la del mismo proveedor) */
export function findPurchaseAlias(ticketText:string,supplier?:string):PurchaseAlias|undefined{
 const text=norm(ticketText); if(!text) return undefined;
 const all=getPurchaseAliases();
 const matches=all.filter(a=>{const name=norm(a.ticketName);return name===text||text.includes(name);});
 if(!matches.length) return undefined;
 const sameSupplier=matches.filter(a=>a.supplier&&supplier&&norm(a.supplier)===norm(supplier));
 const pool=sameSupplier.length?sameSupplier:matches.filter(a=>!a.supplier||!supplier||norm(a.supplier)===norm(supplier));
 return (pool.length?pool:matches).sort((a,b)=>b.ticketName.length-a.ticketName.length)[0];
}

// ------------------------------------------------------------------
// Sugerencias de compra: lo que está en o debajo del mínimo
// ------------------------------------------------------------------
export type PurchaseSuggestion = { ingredientId:number; ingredientName:string; unit:Ingredient["unit"]; stock:number; minimum:number; suggestedQuantity:number; lastUnitCost?:number; estimatedCost?:number; lastSupplier?:string; };

export function getPurchaseSuggestions():PurchaseSuggestion[]{
 return getInventory()
  .filter(i=>Number(i.minimum)>0&&Number(i.stock)<=Number(i.minimum))
  .map(i=>{
   const last=getLatestIngredientCost(i.id);
   // Reponer hasta el doble del mínimo
   const raw=Math.max(Number(i.minimum)*2-Number(i.stock),Number(i.minimum));
   const suggestedQuantity=i.unit==="pza"?Math.ceil(raw):Math.ceil(raw/10)*10;
   return {ingredientId:i.id,ingredientName:i.name,unit:i.unit,stock:Number(i.stock),minimum:Number(i.minimum),suggestedQuantity,lastUnitCost:last?.unitCost,estimatedCost:last?.unitCost?last.unitCost*suggestedQuantity:undefined,lastSupplier:last?.supplier};
  })
  .sort((a,b)=>(a.stock/a.minimum)-(b.stock/b.minimum));
}

export function buildSupplierOrderMessage(supplierName:string,lines:{name:string;quantity:number;unit:string}[],businessName="B-POS"){
 const items=lines.map(l=>`• ${l.name}: ${Number(l.quantity.toFixed(2))} ${l.unit}`).join("\n");
 return `Hola${supplierName?` ${supplierName}`:""}, soy de ${businessName}. Quisiera hacer el siguiente pedido:\n\n${items}\n\n¿Me confirma disponibilidad y total? Gracias.`;
}

export function whatsappUrl(phone:string,message:string){
 let digits=phone.replace(/\D/g,""); if(digits.length===10) digits=`52${digits}`;
 return whatsappLink(digits, message);
}

