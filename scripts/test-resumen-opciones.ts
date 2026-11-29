/**
 * Pedido en línea y kiosco: el resumen de lo elegido lleva la pregunta de cada
 * opción ("¿Deseas agregar algún extra? » No, Gracias"), como el ticket impreso.
 *   npx tsx scripts/test-resumen-opciones.ts
 */
import { selectionSummary, splitSummaryChoice } from "@/lib/compound";
import type { SoldModifier } from "@/lib/compound";
import { kioskTicket } from "@/lib/kiosk/ticket";
import type { OnlineOrderData } from "@/lib/digital-menu";

let ok = 0;
let bad = 0;
const check = (name: string, cond: boolean, extra?: unknown) => {
  if (cond) ok++;
  else bad++;
  console.log(`${cond ? "OK   " : "FALLA"} ${name}${!cond && extra !== undefined ? ` → ${JSON.stringify(extra)}` : ""}`);
};

const mods: SoldModifier[] = [
  { group: "¿Deseas agregar algún extra?", name: "No, Gracias", price: 0 },
  { group: "Aderezo", name: "Ranch", price: 0 },
  { group: "Salsas extra", name: "Salsas extra (1)", price: 10, extra: 1 },
];
const s = selectionSummary({ parts: [{ quantity: 2, name: "Papas" }], modifiers: mods });
check("lleva la pregunta y la respuesta", s === "2 Papas · ¿Deseas agregar algún extra? » No, Gracias · Aderezo » Ranch", s);
check("el renglón de cobro no sale", !s.includes("Salsas extra (1)"));
check("sin grupo sale solo la opción", selectionSummary({ modifiers: [{ group: "", name: "Sola", price: 0 }] }) === "Sola");

check("separa con »", JSON.stringify(splitSummaryChoice("¿Deseas agregar algún extra? » No, Gracias")) === JSON.stringify({ question: "¿Deseas agregar algún extra?", name: "No, Gracias" }));
check("lee los viejos con dos puntos", JSON.stringify(splitSummaryChoice("Aderezo: Ranch")) === JSON.stringify({ question: "Aderezo", name: "Ranch" }));
check("texto suelto sin pregunta", JSON.stringify(splitSummaryChoice("No, Gracias")) === JSON.stringify({ name: "No, Gracias" }));

const data = { customer: { name: "Diana" }, total: 60, lines: [{ productId: 1, name: "Hamburguesa Original", quantity: 1, unitPrice: 60, picks: {}, summary: s, comment: "Sin chile" }] } as unknown as OnlineOrderData;
const t = kioskTicket({ folio: "K1", created_at: new Date().toISOString(), data });
const ch = t.items[0].choices;
check("ticket del kiosco: 3 elecciones", ch.length === 3, ch);
check("ticket del kiosco: pregunta del extra", ch[1]?.question === "¿Deseas agregar algún extra?" && ch[1]?.name === "No, Gracias", ch[1]);
check("ticket del kiosco: nota", t.items[0].notes[0] === "Sin chile");

console.log(`\n${ok} OK, ${bad} fallas`);
if (bad) process.exit(1);
