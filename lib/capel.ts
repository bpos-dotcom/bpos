"use client";
/**
 * Capel (Capacitación en línea): lo que usan la pantalla del dueño
 * (/capacitacion) y la página del empleado (/capel/<negocio>/<estación>).
 * Todo vive en la nube (nube/capel.ts); los videos en R2.
 */
import { SUPABASE_KEY, SUPABASE_URL, getSupabase } from "@/lib/supabase/client";

export const CAPEL_BASE = `${SUPABASE_URL}/capel`;
/** La liga del video que regresa la nube empieza con /capel/v/... */
export const capelSrc = (src: string) => `${SUPABASE_URL}${src}`;

export type CapelTheme = { background: string; card: string; text: string; accent: string; bar: string; barEmpty: string };
export const DEFAULT_CAPEL_THEME: CapelTheme = { background: "#0b0b0f", card: "#18181b", text: "#fafafa", accent: "#f97316", bar: "#22c55e", barEmpty: "#3f3f46" };

export type CapelStation = { id: string; slug: string; name: string; description: string; position: number };
export type CapelVideo = {
  id: string;
  station_id: string;
  title: string;
  description: string;
  position: number;
  ready: boolean;
  uploading: boolean;
  size: number | null;
  duration: number | null;
  content_type: string | null;
  updated_at: string;
};
export type CapelProgress = { viewer_id: string; viewer_name: string; video_id: string; watched: number; last_pos: number; completed_at: string | null; updated_at: string };
export type CapelNetwork = { ip: string; label: string; source: string; last_seen_at: string | null };
export type CapelAdmin = {
  settings: { slug: string; title: string; subtitle: string; theme: CapelTheme; require_pin: boolean };
  business: { name: string; logo: string | null; color: string };
  stations: CapelStation[];
  videos: CapelVideo[];
  progress: CapelProgress[];
  staff: { id: string; name: string; role: string }[];
  networks: CapelNetwork[];
  my_ip: string | null;
  video_id?: string;
};

export class CapelError extends Error {
  constructor(
    message: string,
    public status: number,
    public data: Record<string, unknown> = {}
  ) {
    super(message);
  }
}

async function reply<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new CapelError(typeof data.error === "string" ? data.error : "No se pudo hablar con la nube.", res.status, data);
  return data as T;
}

// ------------------------------------------------------------ dueño

async function ownerHeaders() {
  const { data } = await getSupabase().auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new CapelError("Entra con tu cuenta de B-POS (la sesión de la nube no está abierta).", 401);
  return { apikey: SUPABASE_KEY, authorization: `Bearer ${token}` };
}

export async function capelAdmin<T = CapelAdmin>(path: string, body?: Record<string, unknown>, businessId?: string): Promise<T> {
  const headers = await ownerHeaders();
  if (!body) return reply<T>(await fetch(`${CAPEL_BASE}/admin${path}?b=${encodeURIComponent(businessId || "")}`, { headers, cache: "no-store" }));
  return reply<T>(await fetch(`${CAPEL_BASE}/admin${path}`, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(body) }));
}

export async function capelPreview(businessId: string, videoId: string) {
  const headers = await ownerHeaders();
  const res = await reply<{ src: string }>(await fetch(`${CAPEL_BASE}/admin/preview?b=${encodeURIComponent(businessId)}&video=${encodeURIComponent(videoId)}`, { headers, cache: "no-store" }));
  return capelSrc(res.src);
}

/** Duración del video (para saber cuándo cuenta como visto) y si este navegador lo puede reproducir */
export function videoInfo(file: File): Promise<{ duration: number | null; playable: boolean }> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    let settled = false;
    const finish = (duration: number | null, playable: boolean) => {
      if (settled) return;
      settled = true;
      URL.revokeObjectURL(url);
      resolve({ duration, playable });
    };
    video.preload = "metadata";
    video.muted = true;
    video.onloadedmetadata = () => finish(Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null, video.videoWidth > 0);
    video.onerror = () => finish(null, false);
    setTimeout(() => finish(null, false), 15000);
    video.src = url;
  });
}

/**
 * Sube el video por pedazos de 10 MB (así no importa que pese 1 GB): cada
 * pedazo se reintenta 3 veces si se cae el internet.
 */
export async function uploadCapelVideo(businessId: string, videoId: string, file: File, onProgress: (ratio: number) => void, signal?: { cancelled: boolean }) {
  const info = await videoInfo(file);
  const type = file.type && file.type.startsWith("video/") ? file.type : /\.mov$/i.test(file.name) ? "video/quicktime" : "video/mp4";
  const start = await capelAdmin<{ part_size: number }>("/upload/start", { b: businessId, video: videoId, content_type: type, size: file.size });
  const size = start.part_size || 10 * 1024 * 1024;
  const total = Math.max(1, Math.ceil(file.size / size));
  const parts: { partNumber: number; etag: string }[] = [];
  for (let i = 0; i < total; i++) {
    if (signal?.cancelled) {
      await capelAdmin("/upload/abort", { b: businessId, video: videoId }).catch(() => undefined);
      throw new CapelError("Subida cancelada.", 499);
    }
    const chunk = file.slice(i * size, Math.min(file.size, (i + 1) * size));
    let last: unknown = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const headers = await ownerHeaders();
        const res = await fetch(`${CAPEL_BASE}/admin/upload/part?b=${encodeURIComponent(businessId)}&video=${encodeURIComponent(videoId)}&n=${i + 1}`, {
          method: "PUT",
          headers: { ...headers, "content-type": "application/octet-stream" },
          body: chunk,
        });
        parts.push(await reply<{ partNumber: number; etag: string }>(res));
        last = null;
        break;
      } catch (e) {
        last = e;
        await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      }
    }
    if (last) throw last instanceof Error ? last : new CapelError("Se cortó la subida.", 0);
    onProgress((i + 1) / total);
  }
  const state = await capelAdmin<CapelAdmin>("/upload/finish", { b: businessId, video: videoId, parts, duration: info.duration });
  return { state, playable: info.playable };
}

// ------------------------------------------------------------ empleado

export type CapelPage = {
  business: { name: string; logo: string | null; color: string };
  title: string;
  subtitle: string;
  theme: CapelTheme;
  require_pin: boolean;
  station: { name: string; description: string; slug: string };
  staff: { id: string; name: string }[];
};
export type CapelWatch = { id: string; title: string; description: string; duration: number | null; watched: number; position: number; completed: boolean; src: string };

const pageUrl = (negocio: string, estacion: string) => `${CAPEL_BASE}/p/${encodeURIComponent(negocio)}/${encodeURIComponent(estacion)}`;
const anonHeaders = (pase?: string): Record<string, string> => ({ apikey: SUPABASE_KEY, ...(pase ? { "x-capel-pase": pase } : {}) });

export async function capelPage(negocio: string, estacion: string) {
  return reply<CapelPage>(await fetch(pageUrl(negocio, estacion), { headers: anonHeaders(), cache: "no-store" }));
}

export async function capelLogin(negocio: string, estacion: string, body: { userId: string; pin: string } | { name: string; anonId: string }) {
  return reply<{ pass: string; name: string }>(
    await fetch(`${pageUrl(negocio, estacion)}/login`, { method: "POST", headers: { ...anonHeaders(), "content-type": "application/json" }, body: JSON.stringify(body) })
  );
}

export async function capelVideos(negocio: string, estacion: string, pase: string) {
  return reply<{ name: string; videos: CapelWatch[]; expires_at: number }>(await fetch(`${pageUrl(negocio, estacion)}/videos`, { headers: anonHeaders(pase), cache: "no-store" }));
}

export async function capelProgress(negocio: string, pase: string, body: { videoId: string; played: number; position: number; duration?: number }) {
  return reply<{ watched: number; position: number; completed: boolean }>(
    await fetch(`${CAPEL_BASE}/p/${encodeURIComponent(negocio)}/progress`, {
      method: "POST",
      headers: { ...anonHeaders(pase), "content-type": "application/json" },
      body: JSON.stringify(body),
      keepalive: true,
    })
  );
}

// ------------------------------------------------------------ cálculos que comparten las dos pantallas

export const SEEN_RATIO = 0.9;

export function stationUrl(origin: string, slug: string, station: string) {
  return `${origin.replace(/\/$/, "")}/capel/${slug}/${station}`;
}

export function fmtDuration(seconds: number | null | undefined) {
  if (!seconds || !Number.isFinite(seconds)) return "";
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function fmtSize(bytes: number | null | undefined) {
  if (!bytes) return "";
  return bytes >= 1024 * 1024 * 1024 ? `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1024 / 1024))} MB`;
}

/** Avance de cada empleado: por estación y en total (solo cuentan los videos ya subidos) */
export function progressTable(state: Pick<CapelAdmin, "stations" | "videos" | "progress">) {
  const ready = state.videos.filter((v) => v.ready);
  const byStation = new Map(state.stations.map((s) => [s.id, ready.filter((v) => v.station_id === s.id).map((v) => v.id)]));
  const people = new Map<string, { id: string; name: string; seen: Set<string>; last: string }>();
  for (const p of state.progress) {
    const row = people.get(p.viewer_id) || { id: p.viewer_id, name: p.viewer_name, seen: new Set<string>(), last: p.updated_at };
    if (p.completed_at) row.seen.add(p.video_id);
    if (p.updated_at > row.last) {
      row.last = p.updated_at;
      row.name = p.viewer_name || row.name;
    }
    people.set(p.viewer_id, row);
  }
  return [...people.values()]
    .map((p) => {
      const stations = state.stations.map((s) => {
        const ids = byStation.get(s.id) || [];
        const seen = ids.filter((id) => p.seen.has(id)).length;
        return { id: s.id, seen, total: ids.length };
      });
      const seen = ready.filter((v) => p.seen.has(v.id)).length;
      return { id: p.id, name: p.name, last: p.last, stations, seen, total: ready.length };
    })
    .sort((a, b) => b.seen / Math.max(1, b.total) - a.seen / Math.max(1, a.total) || a.name.localeCompare(b.name, "es"));
}

/** Id del celular para entrar sin PIN (se queda en este navegador) */
export function anonViewerId() {
  const key = "bpos_capel_anon";
  try {
    let value = localStorage.getItem(key);
    if (!value) {
      value = crypto.randomUUID().replace(/-/g, "").slice(0, 20);
      localStorage.setItem(key, value);
    }
    return value;
  } catch {
    return crypto.randomUUID().replace(/-/g, "").slice(0, 20);
  }
}
