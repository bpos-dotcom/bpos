/** Prueba de "Powered by B-POS": qué páginas llevan la leyenda y cómo se nombra el origen */
import { poweredHref, poweredSource, sourceLabel } from "../lib/growth-sources";
import { cleanSource } from "../lib/growth";

let bien = 0;
let mal = 0;
function check(name: string, ok: boolean) {
  if (ok) bien++;
  else {
    mal++;
    console.log("MAL:", name);
  }
}

const www = "www.bpos.com.mx";
check("menú", poweredSource("/m/burger-planet", www) === "menu:burger-planet");
check("menú con mesa", poweredSource("/m/burger-planet/x", www) === "menu:burger-planet");
check("sitio", poweredSource("/sitio/burger-planet", www) === "sitio:burger-planet");
check("club", poweredSource("/fidelidad/burger", www) === "club:burger");
check("entregado", poweredSource("/entregado/burger-planet/000010-abc", www) === "entregado:burger-planet");
check("cupón", poweredSource("/cupon/ABC123", www) === "cupon");
check("dominio propio raíz", poweredSource("/", "burgerplanet.com.mx") === "sitio:burgerplanet.com.mx");
check("dominio propio con www", poweredSource("/nosotros", "www.burgerplanet.com.mx") === "sitio:burgerplanet.com.mx");
for (const p of ["/", "/pos", "/kiosco", "/demo", "/configuracion/admin", "/terminos", "/m", "/historial"]) check(`sin leyenda ${p}`, poweredSource(p, www) === null);
check("sin leyenda local", poweredSource("/pos", "localhost") === null);
check("local menú", poweredSource("/m/x", "localhost") === "menu:x");
check("liga", poweredHref("menu:a b") === "https://www.bpos.com.mx/api/bpos-prueba?from=menu%3Aa%20b");
check("etiqueta", sourceLabel("menu:burger-planet") === "Menú digital · burger-planet");
check("etiqueta vacía", sourceLabel("") === "Sin origen");
check("limpia origen", cleanSource("Menu:Burger <script>") === "menu:burgerscript");
check("limpia largo", cleanSource("x".repeat(200)).length === 80);

console.log(`${bien} bien, ${mal} mal`);
if (mal) process.exit(1);
