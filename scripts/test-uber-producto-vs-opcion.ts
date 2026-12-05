/**
 * Uber Eats 4F598 (5 dic): el OCR leyó los íconos como "Y PA" y el lector lo
 * tomó como encabezado de grupo, así que "2 x Hamburguesa Kansas City $284"
 * quedó como opción de La Mexicana (en chiquito, sin venta propia).
 * Uber escribe el producto "2 x ..." (con espacios) y la opción "1x ..." (pegado).
 *   npx tsx scripts/test-uber-producto-vs-opcion.ts
 */
import { buildDeliveryTicket } from "@/lib/bridge/delivery-ticket";
import { ticketLineParents } from "@/lib/bridge/ticket-lines";

let ok = 0;
let bad = 0;
const check = (name: string, cond: boolean, extra?: unknown) => {
  if (cond) ok++;
  else bad++;
  console.log(`${cond ? "OK   " : "FALLA"} ${name}${!cond && extra !== undefined ? ` → ${JSON.stringify(extra)}` : ""}`);
};

const RAW = `#598
Uber Eats ENTREGA A DOMICILIO

4F598
Rosaura A.

Artículos desechables: No

1 x La Mexicana mx € $140.00
UT M
i © Nota del cliente:
1 “Sin chile y sin cebolla ” !
Y PA
2 x Hamburguesa Kansas City $284.00
1 x CornRibs N' Fries $190.00
ELIGE TU ADEREZO
1x Buffalo Ranch $0.00
DESEAS RANCH APARTE?
1x Si $0.00
Subtotal MXN 614.00
Oferta especial (MXN 184.20)
Monto pagado MXN 429.80
Pedido realizado el December 5, 12:12 AM Listo para el December 5, 12:26 AM

Gracias por hacer tu pedido de Burger Planet (Gomez Palacio)`;

const t = buildDeliveryTicket({ platform: "uber", orderId: "4F598", rawText: RAW }, new Map());
const names = t.items.map((i) => i.name);
check("sin el € del fueguito", t.items[0]?.name === "La Mexicana mx", t.items[0]?.name);
check("3 productos", t.items.length === 3, names);
check("Kansas City es producto, 2 piezas, $284", t.items[1]?.name === "Hamburguesa Kansas City" && t.items[1]?.qty === 2 && t.items[1]?.price === 284, t.items[1]);
check("La Mexicana sin opciones falsas", t.items[0]?.choices.length === 0, t.items[0]?.choices);
check("La Mexicana: solo la nota limpia", JSON.stringify(t.items[0]?.notes) === JSON.stringify(["Sin chile y sin cebolla"]), t.items[0]?.notes);
const corn = t.items[2];
check("CornRibs con sus 2 opciones y su pregunta", corn?.choices.length === 2 && corn.choices[0].question === "ELIGE TU ADEREZO" && corn.choices[1].question === "DESEAS RANCH APARTE?", corn?.choices);
check("total pagado", t.total === 429.8, t.total);

// Lo que cuenta para la venta y el inventario
const lines = RAW.split("\n");
const at = (s: string) => lines.findIndex((l) => l.startsWith(s));
const parents = ticketLineParents(RAW, "uber");
check("venta: Kansas City no cuelga de La Mexicana", !parents.has(at("2 x Hamburguesa")), [...parents]);
check("venta: Buffalo Ranch cuelga de CornRibs", parents.get(at("1x Buffalo")) === at("1 x CornRibs"));
check("venta: Si cuelga de CornRibs", parents.get(at("1x Si")) === at("1 x CornRibs"));

// Uber: extra pagado sin encabezado sigue siendo opción ("1x Triple tocino $25.00")
const RAW2 = `1 x Hamburguesa Original $60.00\n1x Triple tocino $25.00\n1 x Papas $50.00\nSubtotal MXN 135.00`;
const t2 = buildDeliveryTicket({ platform: "uber", rawText: RAW2 }, new Map());
check("Uber: extra pagado pegado es opción", t2.items.length === 2 && t2.items[0].choices[0]?.name === "Triple tocino", t2.items);
check("Uber: venta igual", ticketLineParents(RAW2, "uber").get(1) === 0 && !ticketLineParents(RAW2, "uber").has(2));

// Uber 6EB89: la nota del cliente va con su producto (no como nota de todo el pedido) y sin basura
const RAW4 = `1 x La Mexicana mx € MXN 140.00
DESEAS AGREGAR ALGÚN EXTRA A TU HAMBURGUESA?

1x No, Gracias MXN 0.00

1x Carne de res extra MXN 25.00

UT y

| Nota del cliente:

| “Sin verduras ni aderezos porfavor” '

Y LA

1 x Papas fritas MXN 70.00

Subtotal MXN 235.00`;
const t4 = buildDeliveryTicket({ platform: "uber", rawText: RAW4 }, new Map());
check("Uber: carne extra es opción, papas es producto", t4.items.length === 2 && t4.items[0].choices.length === 2 && t4.items[1].name === "Papas fritas", t4.items);
check("Uber: nota en La Mexicana, limpia", JSON.stringify(t4.items[0].notes) === JSON.stringify(["Sin verduras ni aderezos porfavor"]), t4.items[0].notes);
check("Uber: sin nota de pedido con basura", !t4.orderNotes, t4.orderNotes);
check("Uber: etiqueta con letra suelta no sale", !buildDeliveryTicket({ platform: "uber", rawText: `1 x Combo $290.00\ni © Nota del cliente: H\ni “sin verdura la hamburguesa ” 1` }, new Map()).items[0].notes.some((n) => /nota del cliente/i.test(n)));

// DiDi no cambia: todo viene pegado ("1x"), manda el precio y el encabezado
const RAW3 = `1x Boneless Dobles MX$245.72\nElige tu salsa:\n1x BBQ MX$0.00\n1x Chimichanga MX$55.72\nTotal MX$301.44`;
const t3 = buildDeliveryTicket({ platform: "didi", rawText: RAW3 }, new Map());
check("DiDi: 2 productos y la salsa como opción", t3.items.length === 2 && t3.items[0].choices[0]?.name === "BBQ", t3.items);

console.log(`\n${ok} OK, ${bad} fallas`);
if (bad) process.exit(1);
