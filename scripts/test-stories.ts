/** Historias programadas: horarios que se repiten (npx tsx scripts/test-stories.ts) */
import { afterRun, cleanRepeat, describeRepeat, nextRun, versionAtLeast } from "../lib/stories";

let good = 0;
let bad = 0;
function check(name: string, ok: boolean, info?: unknown) {
  if (ok) good++;
  else bad++;
  console.log(`${ok ? "OK  " : "MAL "}  ${name}${ok ? "" : ` → ${JSON.stringify(info)}`}`);
}

const MX = "America/Mexico_City";
// Sábado 5 dic 2026 10:00 en CDMX = 16:00 UTC
const sat10 = Date.UTC(2026, 11, 5, 16, 0);
check("mismo día más tarde (12:00 sábado)", nextRun({ days: [6], time: "12:00", tz: MX }, sat10) === Date.UTC(2026, 11, 5, 18, 0), new Date(nextRun({ days: [6], time: "12:00", tz: MX }, sat10)!));
check("ya pasó hoy → la otra semana", nextRun({ days: [6], time: "09:00", tz: MX }, sat10) === Date.UTC(2026, 11, 12, 15, 0));
check("martes siguiente", nextRun({ days: [2], time: "13:30", tz: MX }, sat10) === Date.UTC(2026, 11, 8, 19, 30));
check("a las 23:30 de México ya es otro día en UTC", nextRun({ days: [6], time: "23:30", tz: MX }, sat10) === Date.UTC(2026, 11, 6, 5, 30));
check("Tijuana (con horario de verano en julio)", nextRun({ days: [3], time: "12:00", tz: "America/Tijuana" }, Date.UTC(2026, 6, 1, 0, 0)) === Date.UTC(2026, 6, 1, 19, 0));
check("sin días no se repite", nextRun({ days: [], time: "12:00" }, sat10) === null);
check("hora inválida", cleanRepeat({ days: [1], time: "25:00" }).days === undefined);
check("descripción", describeRepeat({ days: [1, 3, 5], time: "12:00" }) === "Lun, Mié y Vie a las 12:00" && describeRepeat({ days: [0, 1, 2, 3, 4, 5, 6], time: "09:30" }) === "Todos los días a las 09:30");
check("una sola vez publicada", afterRun({}, true, "", sat10).status === "publicada");
check("una sola vez con error", afterRun({}, false, "x", sat10).last_error === "x");
check("versiones como números", versionAtLeast("2.0.30", "2.0.30") && versionAtLeast("2.1.0", "2.0.30") && !versionAtLeast("2.0.9", "2.0.30") && !versionAtLeast("", "2.0.30"));

console.log(`\n${good} bien, ${bad} mal`);
if (bad) process.exit(1);
