/**
 * Historias programadas (6 dic 2026): el negocio programa estados de WhatsApp
 * (foto con comentario o texto) y B-POS Agent los publica a su hora desde
 * WhatsApp para Windows de la PC elegida (lib/wa-status.js del Agent).
 * La tabla bpos_stories ya trae `channels` para sumar Facebook e Instagram.
 *
 * Aquí solo lo que comparten la pantalla y la nube: tipos y cuándo toca la
 * siguiente vez de una historia que se repite (en la zona horaria del negocio).
 */

export type StoryKind = "foto" | "texto";
export type StoryStatus = "programada" | "publicando" | "publicada" | "error" | "pausada";
export type StoryChannel = "whatsapp" | "facebook" | "instagram";

/** Repetir: días de la semana (0 = domingo) a una hora "HH:MM" en la zona `tz`. Sin días = una sola vez. */
export type StoryRepeat = { days?: number[]; time?: string; tz?: string };

export type Story = {
  id: string;
  business_id: string;
  branch_id: string;
  agent_id: string | null;
  kind: StoryKind;
  media_url: string;
  text: string;
  channels: StoryChannel[];
  run_at: string;
  repeat: StoryRepeat;
  status: StoryStatus;
  last_run_at: string | null;
  last_error: string;
  posted_count: number;
  created_at: string;
  updated_at: string;
};

/** Primera versión del Agent que sabe publicar estados */
export const STORY_AGENT_VERSION = "2.0.30";
/** Si la PC estuvo apagada y ya pasó más de esto, no se publica tarde */
export const STORY_LATE_MS = 6 * 3600_000;
export const STORY_TEXT_MAX = 700;
export const DAY_NAMES = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];

/** "2.0.30" >= "2.0.9" con números, no con letras */
export function versionAtLeast(version: string | null | undefined, min: string) {
  const a = String(version || "").split(".").map((n) => parseInt(n, 10) || 0);
  const b = min.split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  }
  return true;
}

export function cleanRepeat(raw: unknown): StoryRepeat {
  const r = (raw && typeof raw === "object" ? raw : {}) as StoryRepeat;
  const days = Array.isArray(r.days) ? [...new Set(r.days.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort() : [];
  const time = typeof r.time === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(r.time) ? r.time : "";
  if (!days.length || !time) return {};
  return { days, time, tz: typeof r.tz === "string" && r.tz ? r.tz : "America/Mexico_City" };
}

export const repeats = (r: StoryRepeat | null | undefined) => Boolean(r?.days?.length && r.time);

/** Diferencia (ms) entre la hora de `tz` y UTC en ese momento */
function tzOffset(at: number, tz: string) {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(at));
  } catch {
    return -6 * 3600_000; // zona desconocida: hora del centro de México
  }
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value || 0);
  return Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"), get("second")) - (at - (at % 1000));
}

/** Fecha y día de la semana de `at` en la zona `tz` */
function zonedDate(at: number, tz: string) {
  const local = new Date(at + tzOffset(at, tz));
  return { y: local.getUTCFullYear(), m: local.getUTCMonth(), d: local.getUTCDate(), dow: local.getUTCDay() };
}

/** Momento UTC de una fecha y hora "de pared" en la zona `tz` */
function zonedToUtc(y: number, m: number, d: number, hh: number, mm: number, tz: string) {
  const guess = Date.UTC(y, m, d, hh, mm);
  const first = guess - tzOffset(guess, tz);
  // Segunda vuelta por si el cambio de horario cae entre la suposición y el resultado
  return guess - tzOffset(first, tz);
}

/** Siguiente vez (después de `after`) de una historia que se repite; null si no se repite */
export function nextRun(repeat: StoryRepeat | null | undefined, after: number): number | null {
  const r = cleanRepeat(repeat);
  if (!r.days || !r.time) return null;
  const tz = r.tz || "America/Mexico_City";
  const [hh, mm] = r.time.split(":").map(Number);
  const today = zonedDate(after, tz);
  for (let i = 0; i <= 7; i++) {
    const day = new Date(Date.UTC(today.y, today.m, today.d + i));
    if (!r.days.includes(day.getUTCDay())) continue;
    const at = zonedToUtc(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), hh, mm, tz);
    if (at > after) return at;
  }
  return null;
}

/** "Lun, Mié y Vie a las 12:00" / "Todos los días a las 9:30" */
export function describeRepeat(r: StoryRepeat | null | undefined) {
  const c = cleanRepeat(r);
  if (!c.days || !c.time) return "Una sola vez";
  const days = c.days.length === 7 ? "Todos los días" : c.days.length === 1 ? `Cada ${DAY_NAMES[c.days[0]]}` : `${c.days.slice(0, -1).map((d) => DAY_NAMES[d]).join(", ")} y ${DAY_NAMES[c.days[c.days.length - 1]]}`;
  return `${days} a las ${c.time}`;
}

/**
 * Qué pasa con una historia después de intentar publicarla:
 * si se repite vuelve a "programada" en su siguiente horario; si no, queda publicada o con error.
 */
export function afterRun(repeat: StoryRepeat | null | undefined, ok: boolean, error: string, now: number) {
  const next = nextRun(repeat, now);
  if (next) return { status: "programada" as StoryStatus, run_at: new Date(next).toISOString(), last_error: ok ? "" : error };
  return { status: (ok ? "publicada" : "error") as StoryStatus, run_at: null, last_error: ok ? "" : error };
}
