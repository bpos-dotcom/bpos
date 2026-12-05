/**
 * Capel (Capacitación en línea), 5 dic 2026.
 *
 * El dueño da de alta estaciones (Plancha, Freidora, Caja…) y sube videos a
 * cada una; pega un QR por estación que lleva a bpos.com.mx/capel/<negocio>/<estación>.
 * Ahí el empleado entra con su PIN de B-POS, ve los videos y una barra con
 * su avance. Solo se puede ver desde el internet del restaurante: la misma
 * IP que la caja principal, la caja local o las pantallas de cocina (la que
 * cada equipo manda cada 2 min en bpos_device_ping), o las redes que el
 * dueño agregue.
 *
 * Los videos viven en R2 (capel/<negocio>/...). Nunca tienen una liga fija:
 * cada pase vale unas horas, solo desde esa misma red, y se sirve por pedazos
 * (Range) para que el reproductor pueda adelantar.
 *
 *  Dueño (sesión de B-POS):
 *    GET  /capel/admin?b=<negocio>                  todo lo de la pantalla Capel
 *    POST /capel/admin/settings | station | station/delete | video | video/delete | reorder
 *    POST /capel/admin/network/add | network/remove | progress/reset
 *    POST /capel/admin/upload/start → PUT /capel/admin/upload/part?b&video&n → POST /capel/admin/upload/finish
 *    GET  /capel/admin/preview?b&video              liga para verlo el dueño
 *  Empleado (sin sesión, solo desde la red del restaurante):
 *    GET  /capel/p/<negocio>/<estación>             logo, colores, estación y quiénes pueden entrar
 *    POST /capel/p/<negocio>/<estación>/login       { userId, pin } o { name, anonId } → pase
 *    GET  /capel/p/<negocio>/<estación>/videos      (x-capel-pase) videos con su avance
 *    POST /capel/p/<negocio>/progress               (x-capel-pase) { videoId, played, position }
 *    GET  /capel/v/<pase>                           el video
 */
import type { Auth } from "./access";
import type { Db } from "./db";
import type { Geo } from "./rpc-types";
import { checkPin, readPass, sameNetwork, signPass } from "./capel-crypto";
import { nowIso } from "./values";

export type CapelObject = { body: ReadableStream | null; size: number; httpMetadata?: { contentType?: string } };
export type CapelBucket = {
  head(key: string): Promise<{ size: number; httpMetadata?: { contentType?: string } } | null>;
  get(key: string, options?: { range?: { offset: number; length: number } }): Promise<CapelObject | null>;
  delete(keys: string | string[]): Promise<void>;
  createMultipartUpload(key: string, options?: { httpMetadata?: { contentType?: string } }): Promise<{ uploadId: string }>;
  resumeMultipartUpload(
    key: string,
    uploadId: string
  ): {
    uploadPart(partNumber: number, value: ArrayBuffer | Uint8Array): Promise<{ partNumber: number; etag: string }>;
    complete(parts: { partNumber: number; etag: string }[]): Promise<unknown>;
    abort(): Promise<void>;
  };
};
export type CapelDeps = { db: Db; bucket: CapelBucket; secret: string; geo: Geo; now?: () => number };

/** Un empleado entra una vez y le dura el turno */
export const SESSION_MS = 14 * 60 * 60 * 1000;
/** La liga de cada video: unas horas y solo desde la misma red */
export const VIDEO_MS = 3 * 60 * 60 * 1000;
const PREVIEW_MS = 60 * 60 * 1000;
/** Equipos que cuentan como "el restaurante" si avisaron en estos días */
const NETWORK_DAYS = 3;
/** Visto = al menos este tanto del video de verdad reproducido (no adelantado) */
export const SEEN_RATIO = 0.9;
const MAX_FAILS = 5;
const LOCK_MS = 10 * 60 * 1000;
const PART_MAX = 50 * 1024 * 1024;
const VIDEO_MAX = 4 * 1024 * 1024 * 1024;
const MAX_STATIONS = 60;
const MAX_VIDEOS = 300;

const HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: HEADERS });
class CapelError extends Error {
  constructor(
    message: string,
    public status = 400,
    public extra: Record<string, unknown> = {}
  ) {
    super(message);
  }
}

const text = (v: unknown, max = 120) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const longText = (v: unknown, max = 600) => String(v ?? "").replace(/\r/g, "").trim().slice(0, max);
const id = () => crypto.randomUUID();

export function slugify(value: string) {
  return (
    value
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "estacion"
  );
}

// ------------------------------------------------------------ colores de la página

export type CapelTheme = { background: string; card: string; text: string; accent: string; bar: string; barEmpty: string };
export const DEFAULT_THEME: CapelTheme = { background: "#0b0b0f", card: "#18181b", text: "#fafafa", accent: "#f97316", bar: "#22c55e", barEmpty: "#3f3f46" };

const hex = (v: unknown, fallback: string) => (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v.trim()) ? v.trim().toLowerCase() : fallback);
export function cleanTheme(raw: unknown, base: CapelTheme = DEFAULT_THEME): CapelTheme {
  const t = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    background: hex(t.background, base.background),
    card: hex(t.card, base.card),
    text: hex(t.text, base.text),
    accent: hex(t.accent, base.accent),
    bar: hex(t.bar, base.bar),
    barEmpty: hex(t.barEmpty, base.barEmpty),
  };
}
const parse = <T>(raw: unknown, fallback: T): T => {
  if (typeof raw !== "string") return (raw as T) ?? fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
};

// ------------------------------------------------------------ datos

type SettingsRow = { business_id: string; slug: string; title: string; subtitle: string; theme: string; require_pin: number; extra_ips: string; updated_at: string };
type StationRow = { id: string; business_id: string; slug: string; name: string; description: string; position: number; created_at: string };
type VideoRow = {
  id: string;
  business_id: string;
  station_id: string;
  title: string;
  description: string;
  position: number;
  r2_key: string | null;
  pending_key: string | null;
  upload_id: string | null;
  content_type: string | null;
  size: number | null;
  duration: number | null;
  created_at: string;
  updated_at: string;
};
type ProgressRow = { viewer_id: string; viewer_name: string; video_id: string; watched: number; last_pos: number; completed_at: string | null; updated_at: string };
export type ExtraNetwork = { ip: string; label: string; added_at: string };

/** Nombre, logo y color del negocio: lo de Configuración → Empresa (sincronizado) */
async function businessInfo(db: Db, businessId: string) {
  const biz = await db.first<{ name: string }>("SELECT name FROM businesses WHERE id = ?", [businessId]);
  const row = await db.first<{ data: string }>(
    "SELECT data FROM sync_records WHERE business_id = ? AND collection = 'bpos_business_settings' AND deleted = 0 ORDER BY seq DESC LIMIT 1",
    [businessId]
  );
  const s = parse<Record<string, unknown>>(row?.data, {}) || {};
  const logo = typeof s.brandLogo === "string" && /^(data:image\/|https:\/\/)/.test(s.brandLogo) ? s.brandLogo : null;
  return { name: text(s.businessName, 80) || biz?.name || "Mi negocio", logo, color: hex(s.brandColor, DEFAULT_THEME.accent) };
}

/** Usuarios de B-POS (Configuración → Usuarios) que pueden entrar con su PIN */
async function staff(db: Db, businessId: string) {
  const rows = await db.all<{ record_id: string; data: string }>(
    "SELECT record_id, data FROM sync_records WHERE business_id = ? AND collection = 'bpos_users' AND deleted = 0",
    [businessId]
  );
  return rows
    .map((r): Record<string, unknown> => ({ ...(parse<Record<string, unknown>>(r.data, {}) || {}), id: r.record_id }))
    .filter((u) => u.active !== false && text(u.name))
    .map((u) => ({ id: String(u.id), name: text(u.name, 60), role: text(u.role, 30), pin: u.pin, pinHash: u.pinHash }))
    .sort((a, b) => a.name.localeCompare(b.name, "es"));
}

async function uniqueSlug(db: Db, base: string, taken: (slug: string) => Promise<boolean>) {
  let slug = slugify(base);
  for (let n = 2; await taken(slug); n++) slug = `${slugify(base).slice(0, 44)}-${n}`;
  return slug;
}

/** Ajustes del negocio (se crean la primera vez: la dirección es la misma del menú digital si ya tiene) */
async function ensureSettings(db: Db, businessId: string): Promise<SettingsRow> {
  const row = await db.first<SettingsRow>("SELECT * FROM capel_settings WHERE business_id = ?", [businessId]);
  if (row) return row;
  const link = await db.first<{ slug: string }>("SELECT slug FROM bpos_menu_links WHERE business_id = ? ORDER BY created_at LIMIT 1", [businessId]);
  const info = await businessInfo(db, businessId);
  const slug = await uniqueSlug(db, link?.slug || info.name, async (s) => Boolean(await db.first("SELECT 1 AS x FROM capel_settings WHERE slug = ?", [s])));
  const theme = { ...DEFAULT_THEME, accent: info.color };
  await db.run(
    "INSERT INTO capel_settings (business_id, slug, title, subtitle, theme, require_pin, extra_ips, updated_at) VALUES (?, ?, ?, ?, ?, 1, '[]', ?) ON CONFLICT (business_id) DO NOTHING",
    [businessId, slug, "Capacitación en línea", "", JSON.stringify(theme), nowIso()]
  );
  return (await db.first<SettingsRow>("SELECT * FROM capel_settings WHERE business_id = ?", [businessId]))!;
}

/** Redes del restaurante: la caja principal, cajas locales y pantallas de cocina recientes, más las agregadas a mano */
export async function restaurantNetworks(db: Db, businessId: string, extra: ExtraNetwork[], now = Date.now()) {
  const since = new Date(now - NETWORK_DAYS * 86400000).toISOString();
  const devices = await db.all<{ device_id: string; ip: string; name: string; label: string; kind: string; last_seen_at: string; is_primary: number }>(
    `SELECT d.device_id, d.ip, d.name, d.label, d.kind, d.last_seen_at, CASE WHEN p.device_id IS NULL THEN 0 ELSE 1 END AS is_primary
       FROM nube_devices d LEFT JOIN nube_branch_primary p ON p.business_id = d.business_id AND p.device_id = d.device_id
      WHERE d.business_id = ? AND d.revoked_at IS NULL AND d.ip IS NOT NULL AND d.last_seen_at >= ?
        AND (p.device_id IS NOT NULL OR d.kind IN ('caja-local', 'cocina'))
      ORDER BY d.last_seen_at DESC`,
    [businessId, since]
  );
  return [
    ...devices.map((d) => ({ ip: d.ip, label: d.name || d.label, source: d.is_primary ? "caja principal" : d.kind === "cocina" ? "cocina" : "caja local", last_seen_at: d.last_seen_at as string | null })),
    ...extra.map((e) => ({ ip: e.ip, label: e.label, source: "agregada", last_seen_at: null as string | null })),
  ];
}

async function onRestaurantNetwork(db: Db, settings: SettingsRow, ip: string | null | undefined, now: number) {
  if (!ip) return false;
  const nets = await restaurantNetworks(db, settings.business_id, parse<ExtraNetwork[]>(settings.extra_ips, []), now);
  return nets.some((n) => sameNetwork(n.ip, ip));
}

// ------------------------------------------------------------ dueño

async function requireManager(db: Db, auth: Auth, businessId: string) {
  if (auth.role !== "authenticated" || !auth.uid) throw new CapelError("Entra con tu cuenta de B-POS.", 401);
  if (!businessId) throw new CapelError("Falta el negocio.");
  const m = await db.first<{ role: string }>("SELECT role FROM business_members WHERE business_id = ? AND user_id = ?", [businessId, auth.uid]);
  if (!m) throw new CapelError("No tienes acceso a ese negocio.", 403);
  if (m.role === "device") throw new CapelError("Solo el dueño puede cambiar Capel.", 403);
}

async function videoOf(db: Db, businessId: string, videoId: unknown) {
  const row = await db.first<VideoRow>("SELECT * FROM capel_videos WHERE id = ? AND business_id = ?", [text(videoId, 64), businessId]);
  if (!row) throw new CapelError("Ese video ya no existe.", 404);
  return row;
}

const publicVideo = (v: VideoRow) => ({
  id: v.id,
  station_id: v.station_id,
  title: v.title,
  description: v.description,
  position: v.position,
  ready: Boolean(v.r2_key),
  uploading: Boolean(v.upload_id),
  size: v.size,
  duration: v.duration,
  content_type: v.content_type,
  updated_at: v.updated_at,
});

async function adminState(deps: CapelDeps, businessId: string) {
  const { db } = deps;
  const settings = await ensureSettings(db, businessId);
  const extra = parse<ExtraNetwork[]>(settings.extra_ips, []);
  const [stations, videos, progress, info, people, networks] = await Promise.all([
    db.all<StationRow>("SELECT * FROM capel_stations WHERE business_id = ? ORDER BY position, created_at", [businessId]),
    db.all<VideoRow>("SELECT * FROM capel_videos WHERE business_id = ? ORDER BY position, created_at", [businessId]),
    db.all<ProgressRow>("SELECT viewer_id, viewer_name, video_id, watched, last_pos, completed_at, updated_at FROM capel_progress WHERE business_id = ?", [businessId]),
    businessInfo(db, businessId),
    staff(db, businessId),
    restaurantNetworks(db, businessId, extra, deps.now?.() ?? Date.now()),
  ]);
  return {
    settings: { slug: settings.slug, title: settings.title, subtitle: settings.subtitle, theme: cleanTheme(parse(settings.theme, {})), require_pin: Boolean(settings.require_pin) },
    business: info,
    stations: stations.map((s) => ({ id: s.id, slug: s.slug, name: s.name, description: s.description, position: s.position })),
    videos: videos.map(publicVideo),
    progress,
    staff: people.map((p) => ({ id: p.id, name: p.name, role: p.role })),
    networks,
    my_ip: deps.geo.ip || null,
  };
}

async function deleteVideoFiles(bucket: CapelBucket, v: VideoRow) {
  const keys = [v.r2_key, v.pending_key].filter((k): k is string => Boolean(k));
  if (v.upload_id && v.pending_key) await bucket.resumeMultipartUpload(v.pending_key, v.upload_id).abort().catch(() => undefined);
  if (keys.length) await bucket.delete(keys).catch(() => undefined);
}

async function handleAdmin(request: Request, sub: string, auth: Auth, deps: CapelDeps) {
  const { db, bucket } = deps;
  const url = new URL(request.url);
  const m = request.method.toUpperCase();

  // Subir un pedazo del video (el cuerpo es el pedazo, no JSON)
  if (sub === "/upload/part" && m === "PUT") {
    const businessId = text(url.searchParams.get("b"), 64);
    await requireManager(db, auth, businessId);
    const v = await videoOf(db, businessId, url.searchParams.get("video"));
    const n = Number(url.searchParams.get("n"));
    if (!v.upload_id || !v.pending_key) throw new CapelError("Esta subida ya terminó o se canceló.", 409);
    if (!Number.isInteger(n) || n < 1 || n > 10000) throw new CapelError("Pedazo inválido.");
    const body = await request.arrayBuffer();
    if (!body.byteLength || body.byteLength > PART_MAX) throw new CapelError("Pedazo demasiado grande.");
    const part = await bucket.resumeMultipartUpload(v.pending_key, v.upload_id).uploadPart(n, body);
    return json({ partNumber: part.partNumber, etag: part.etag });
  }

  const body = (m === "GET" ? Object.fromEntries(url.searchParams) : await request.json().catch(() => ({}))) as Record<string, unknown>;
  const businessId = text(body.b, 64);
  await requireManager(db, auth, businessId);
  const now = nowIso();

  if (sub === "" && m === "GET") return json(await adminState(deps, businessId));

  if (sub === "/settings" && m === "POST") {
    const settings = await ensureSettings(db, businessId);
    let slug = settings.slug;
    if (body.slug !== undefined && slugify(text(body.slug, 60)) !== settings.slug) {
      slug = slugify(text(body.slug, 60));
      const other = await db.first<{ business_id: string }>("SELECT business_id FROM capel_settings WHERE slug = ?", [slug]);
      if (other && other.business_id !== businessId) throw new CapelError("Esa dirección ya la usa otro negocio. Prueba con otra.", 409);
    }
    await db.run("UPDATE capel_settings SET slug = ?, title = ?, subtitle = ?, theme = ?, require_pin = ?, updated_at = ? WHERE business_id = ?", [
      slug,
      body.title === undefined ? settings.title : text(body.title, 80),
      body.subtitle === undefined ? settings.subtitle : longText(body.subtitle, 300),
      JSON.stringify(cleanTheme(body.theme ?? parse(settings.theme, {}), cleanTheme(parse(settings.theme, {})))),
      body.require_pin === undefined ? settings.require_pin : body.require_pin ? 1 : 0,
      now,
      businessId,
    ]);
    return json(await adminState(deps, businessId));
  }

  if (sub === "/station" && m === "POST") {
    const name = text(body.name, 60);
    if (!name) throw new CapelError("Ponle nombre a la estación.");
    const description = longText(body.description, 400);
    if (body.id) {
      const st = await db.first<StationRow>("SELECT * FROM capel_stations WHERE id = ? AND business_id = ?", [text(body.id, 64), businessId]);
      if (!st) throw new CapelError("Esa estación ya no existe.", 404);
      const slug = name === st.name ? st.slug : await uniqueSlug(db, name, async (s) => Boolean(await db.first("SELECT 1 AS x FROM capel_stations WHERE business_id = ? AND slug = ? AND id <> ?", [businessId, s, st.id])));
      await db.run("UPDATE capel_stations SET name = ?, slug = ?, description = ? WHERE id = ?", [name, slug, description, st.id]);
    } else {
      const count = await db.first<{ n: number }>("SELECT COUNT(*) AS n, MAX(position) AS p FROM capel_stations WHERE business_id = ?", [businessId]);
      if ((count?.n || 0) >= MAX_STATIONS) throw new CapelError(`Máximo ${MAX_STATIONS} estaciones.`);
      const slug = await uniqueSlug(db, name, async (s) => Boolean(await db.first("SELECT 1 AS x FROM capel_stations WHERE business_id = ? AND slug = ?", [businessId, s])));
      await db.run("INSERT INTO capel_stations (id, business_id, slug, name, description, position, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)", [id(), businessId, slug, name, description, count?.n || 0, now]);
    }
    return json(await adminState(deps, businessId));
  }

  if (sub === "/station/delete" && m === "POST") {
    const stationId = text(body.id, 64);
    const videos = await db.all<VideoRow>("SELECT * FROM capel_videos WHERE business_id = ? AND station_id = ?", [businessId, stationId]);
    for (const v of videos) await deleteVideoFiles(bucket, v);
    await db.batch([
      { sql: "DELETE FROM capel_progress WHERE business_id = ? AND video_id IN (SELECT id FROM capel_videos WHERE business_id = ? AND station_id = ?)", params: [businessId, businessId, stationId] },
      { sql: "DELETE FROM capel_videos WHERE business_id = ? AND station_id = ?", params: [businessId, stationId] },
      { sql: "DELETE FROM capel_stations WHERE business_id = ? AND id = ?", params: [businessId, stationId] },
    ]);
    return json(await adminState(deps, businessId));
  }

  if (sub === "/video" && m === "POST") {
    const title = text(body.title, 100);
    if (!title) throw new CapelError("Ponle título al video.");
    const description = longText(body.description, 600);
    if (body.id) {
      const v = await videoOf(db, businessId, body.id);
      await db.run("UPDATE capel_videos SET title = ?, description = ?, updated_at = ? WHERE id = ?", [title, description, now, v.id]);
      return json({ ...(await adminState(deps, businessId)), video_id: v.id });
    }
    const station = await db.first<StationRow>("SELECT * FROM capel_stations WHERE id = ? AND business_id = ?", [text(body.station_id, 64), businessId]);
    if (!station) throw new CapelError("Esa estación ya no existe.", 404);
    const count = await db.first<{ n: number; total: number }>(
      "SELECT (SELECT COUNT(*) FROM capel_videos WHERE business_id = ? AND station_id = ?) AS n, (SELECT COUNT(*) FROM capel_videos WHERE business_id = ?) AS total",
      [businessId, station.id, businessId]
    );
    if ((count?.total || 0) >= MAX_VIDEOS) throw new CapelError(`Máximo ${MAX_VIDEOS} videos.`);
    const videoId = id();
    await db.run("INSERT INTO capel_videos (id, business_id, station_id, title, description, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", [
      videoId,
      businessId,
      station.id,
      title,
      description,
      count?.n || 0,
      now,
      now,
    ]);
    return json({ ...(await adminState(deps, businessId)), video_id: videoId });
  }

  if (sub === "/video/delete" && m === "POST") {
    const v = await videoOf(db, businessId, body.id);
    await deleteVideoFiles(bucket, v);
    await db.batch([
      { sql: "DELETE FROM capel_progress WHERE business_id = ? AND video_id = ?", params: [businessId, v.id] },
      { sql: "DELETE FROM capel_videos WHERE id = ?", params: [v.id] },
    ]);
    return json(await adminState(deps, businessId));
  }

  if (sub === "/reorder" && m === "POST") {
    const table = body.kind === "station" ? "capel_stations" : body.kind === "video" ? "capel_videos" : null;
    const ids = Array.isArray(body.ids) ? body.ids.map((x) => text(x, 64)).slice(0, MAX_VIDEOS) : [];
    if (!table || !ids.length) throw new CapelError("Nada que ordenar.");
    await db.batch(ids.map((x, i) => ({ sql: `UPDATE ${table} SET position = ? WHERE id = ? AND business_id = ?`, params: [i, x, businessId] })));
    return json(await adminState(deps, businessId));
  }

  if (sub === "/network/add" && m === "POST") {
    const ip = text(body.ip, 64) || deps.geo.ip || "";
    if (!ip || !/^[0-9a-f:.]+$/i.test(ip)) throw new CapelError("No se pudo saber la red de este equipo.");
    const settings = await ensureSettings(db, businessId);
    const extra = parse<ExtraNetwork[]>(settings.extra_ips, []).filter((e) => !sameNetwork(e.ip, ip) && e.ip !== ip);
    extra.unshift({ ip, label: text(body.label, 60) || "Red agregada", added_at: now });
    await db.run("UPDATE capel_settings SET extra_ips = ?, updated_at = ? WHERE business_id = ?", [JSON.stringify(extra.slice(0, 20)), now, businessId]);
    return json(await adminState(deps, businessId));
  }

  if (sub === "/network/remove" && m === "POST") {
    const settings = await ensureSettings(db, businessId);
    const extra = parse<ExtraNetwork[]>(settings.extra_ips, []).filter((e) => e.ip !== text(body.ip, 64));
    await db.run("UPDATE capel_settings SET extra_ips = ?, updated_at = ? WHERE business_id = ?", [JSON.stringify(extra), now, businessId]);
    return json(await adminState(deps, businessId));
  }

  if (sub === "/progress/reset" && m === "POST") {
    await db.run("DELETE FROM capel_progress WHERE business_id = ? AND viewer_id = ?", [businessId, text(body.viewer_id, 80)]);
    return json(await adminState(deps, businessId));
  }

  if (sub === "/upload/start" && m === "POST") {
    const v = await videoOf(db, businessId, body.video);
    const type = text(body.content_type, 60).toLowerCase() || "video/mp4";
    const size = Number(body.size);
    if (!/^video\/[a-z0-9.+-]+$/.test(type)) throw new CapelError("Ese archivo no es un video.");
    if (!Number.isFinite(size) || size <= 0 || size > VIDEO_MAX) throw new CapelError("El video pesa demasiado (máximo 4 GB).");
    if (v.upload_id && v.pending_key) await bucket.resumeMultipartUpload(v.pending_key, v.upload_id).abort().catch(() => undefined);
    const key = `capel/${businessId}/${v.id}-${Date.now().toString(36)}`;
    const upload = await bucket.createMultipartUpload(key, { httpMetadata: { contentType: type } });
    await db.run("UPDATE capel_videos SET pending_key = ?, upload_id = ?, updated_at = ? WHERE id = ?", [key, upload.uploadId, now, v.id]);
    return json({ ok: true, part_size: 10 * 1024 * 1024 });
  }

  if (sub === "/upload/finish" && m === "POST") {
    const v = await videoOf(db, businessId, body.video);
    if (!v.upload_id || !v.pending_key) throw new CapelError("Esta subida ya terminó o se canceló.", 409);
    const parts = (Array.isArray(body.parts) ? body.parts : [])
      .map((p) => ({ partNumber: Number((p as Record<string, unknown>).partNumber), etag: String((p as Record<string, unknown>).etag || "") }))
      .filter((p) => Number.isInteger(p.partNumber) && p.partNumber > 0 && p.etag)
      .sort((a, b) => a.partNumber - b.partNumber);
    if (!parts.length) throw new CapelError("No llegó ningún pedazo del video.");
    await bucket.resumeMultipartUpload(v.pending_key, v.upload_id).complete(parts);
    const head = await bucket.head(v.pending_key);
    if (v.r2_key) await bucket.delete(v.r2_key).catch(() => undefined);
    const duration = Number(body.duration);
    await db.run("UPDATE capel_videos SET r2_key = ?, pending_key = NULL, upload_id = NULL, content_type = ?, size = ?, duration = ?, updated_at = ? WHERE id = ?", [
      v.pending_key,
      head?.httpMetadata?.contentType || "video/mp4",
      head?.size ?? null,
      Number.isFinite(duration) && duration > 0 ? Math.round(duration * 10) / 10 : v.duration,
      now,
      v.id,
    ]);
    return json(await adminState(deps, businessId));
  }

  if (sub === "/upload/abort" && m === "POST") {
    const v = await videoOf(db, businessId, body.video);
    if (v.upload_id && v.pending_key) await bucket.resumeMultipartUpload(v.pending_key, v.upload_id).abort().catch(() => undefined);
    await db.run("UPDATE capel_videos SET pending_key = NULL, upload_id = NULL, updated_at = ? WHERE id = ?", [now, v.id]);
    return json(await adminState(deps, businessId));
  }

  if (sub === "/preview" && m === "GET") {
    const v = await videoOf(db, businessId, body.video);
    if (!v.r2_key) throw new CapelError("Ese video todavía no se sube.", 404);
    const pass = await signPass(deps.secret, { t: "v", b: businessId, k: v.r2_key, exp: (deps.now?.() ?? Date.now()) + PREVIEW_MS });
    return json({ src: `/capel/v/${pass}` });
  }

  throw new CapelError("No existe.", 404);
}

// ------------------------------------------------------------ empleado

type SessionPass = { t: "s"; b: string; v: string; n: string; ip: string };

async function settingsBySlug(db: Db, slug: string) {
  const row = await db.first<SettingsRow>("SELECT * FROM capel_settings WHERE slug = ?", [slugify(slug)]);
  if (!row) throw new CapelError("Esta página de capacitación no existe.", 404);
  return row;
}

async function stationBySlug(db: Db, businessId: string, slug: string) {
  const row = await db.first<StationRow>("SELECT * FROM capel_stations WHERE business_id = ? AND slug = ?", [businessId, slugify(slug)]);
  if (!row) throw new CapelError("Esta estación ya no existe. Pide el QR nuevo.", 404);
  return row;
}

async function sessionFrom(request: Request, deps: CapelDeps, settings: SettingsRow) {
  const pass = await readPass<SessionPass>(deps.secret, request.headers.get("x-capel-pase"), deps.now?.() ?? Date.now());
  if (!pass || pass.t !== "s" || pass.b !== settings.business_id) throw new CapelError("Vuelve a entrar con tu PIN.", 401, { login: true });
  if (!sameNetwork(pass.ip, deps.geo.ip)) throw new CapelError("Cambiaste de red: vuelve a entrar desde el Wi-Fi del restaurante.", 401, { login: true });
  return pass;
}

async function handlePublic(request: Request, parts: string[], deps: CapelDeps) {
  const { db } = deps;
  const m = request.method.toUpperCase();
  const now = deps.now?.() ?? Date.now();
  const settings = await settingsBySlug(db, parts[0] || "");
  const ip = deps.geo.ip || null;
  if (!(await onRestaurantNetwork(db, settings, ip, now))) {
    const info = await businessInfo(db, settings.business_id);
    throw new CapelError("Solo se puede ver desde el Wi-Fi del restaurante.", 403, {
      blocked: true,
      ip,
      business: { name: info.name, logo: info.logo },
      theme: cleanTheme(parse(settings.theme, {})),
    });
  }

  // Avance: reportes cada pocos segundos mientras el video se reproduce de verdad
  if (parts[1] === "progress" && m === "POST") {
    const pass = await sessionFrom(request, deps, settings);
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const v = await db.first<VideoRow>("SELECT * FROM capel_videos WHERE id = ? AND business_id = ?", [text(body.videoId, 64), settings.business_id]);
    if (!v) throw new CapelError("Ese video ya no existe.", 404);
    const old = await db.first<ProgressRow>("SELECT * FROM capel_progress WHERE business_id = ? AND viewer_id = ? AND video_id = ?", [settings.business_id, pass.v, v.id]);
    const duration = v.duration && v.duration > 0 ? v.duration : Math.max(0, Number(body.duration) || 0);
    // No se puede contar más de lo que pasó de verdad desde el último reporte (adelantar no cuenta)
    const elapsed = old ? Math.max(0, (now - Date.parse(old.updated_at)) / 1000) + 2 : 30;
    const played = Math.max(0, Math.min(Number(body.played) || 0, 30, elapsed));
    const watched = Math.min(duration || Infinity, (old?.watched || 0) + played);
    const position = Math.max(0, Math.min(Number(body.position) || 0, duration || Infinity));
    const completed = old?.completed_at || (duration > 0 && watched >= duration * SEEN_RATIO ? new Date(now).toISOString() : null);
    await db.run(
      `INSERT INTO capel_progress (business_id, viewer_id, video_id, viewer_name, watched, last_pos, completed_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (business_id, viewer_id, video_id) DO UPDATE SET viewer_name = excluded.viewer_name, watched = excluded.watched, last_pos = excluded.last_pos,
         completed_at = excluded.completed_at, updated_at = excluded.updated_at`,
      [settings.business_id, pass.v, v.id, pass.n, watched, position, completed, new Date(now).toISOString()]
    );
    return json({ watched, position, completed: Boolean(completed) });
  }

  const station = await stationBySlug(db, settings.business_id, parts[1] || "");

  if (parts.length === 2 && m === "GET") {
    const [info, people] = await Promise.all([businessInfo(db, settings.business_id), settings.require_pin ? staff(db, settings.business_id) : Promise.resolve([])]);
    return json({
      business: info,
      title: settings.title,
      subtitle: settings.subtitle,
      theme: cleanTheme(parse(settings.theme, {})),
      require_pin: Boolean(settings.require_pin),
      station: { name: station.name, description: station.description, slug: station.slug },
      staff: people.map((p) => ({ id: p.id, name: p.name })),
    });
  }

  if (parts[2] === "login" && m === "POST") {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    let viewer: { v: string; n: string };
    if (settings.require_pin) {
      const user = (await staff(db, settings.business_id)).find((u) => u.id === text(body.userId, 40));
      if (!user) throw new CapelError("Elige tu nombre.");
      const viewerId = `u:${user.id}`;
      const fails = await db.first<{ fails: number; locked_until: string | null }>("SELECT fails, locked_until FROM capel_pin_fails WHERE business_id = ? AND viewer_id = ?", [settings.business_id, viewerId]);
      if (fails?.locked_until && Date.parse(fails.locked_until) > now) throw new CapelError("Muchos intentos. Espera 10 minutos.", 429);
      if (!(await checkPin(text(body.pin, 12), user))) {
        const count = (fails?.locked_until && Date.parse(fails.locked_until) <= now ? 0 : fails?.fails || 0) + 1;
        await db.run(
          "INSERT INTO capel_pin_fails (business_id, viewer_id, fails, locked_until) VALUES (?, ?, ?, ?) ON CONFLICT (business_id, viewer_id) DO UPDATE SET fails = excluded.fails, locked_until = excluded.locked_until",
          [settings.business_id, viewerId, count >= MAX_FAILS ? 0 : count, count >= MAX_FAILS ? new Date(now + LOCK_MS).toISOString() : null]
        );
        throw new CapelError(count >= MAX_FAILS ? "Muchos intentos. Espera 10 minutos." : "PIN incorrecto.", count >= MAX_FAILS ? 429 : 401);
      }
      if (fails) await db.run("DELETE FROM capel_pin_fails WHERE business_id = ? AND viewer_id = ?", [settings.business_id, viewerId]);
      viewer = { v: viewerId, n: user.name };
    } else {
      const name = text(body.name, 40);
      const anon = text(body.anonId, 40).replace(/[^a-z0-9-]/gi, "");
      if (!name) throw new CapelError("Escribe tu nombre.");
      if (anon.length < 8) throw new CapelError("Vuelve a cargar la página.");
      viewer = { v: `a:${anon}`, n: name };
    }
    const pass = await signPass(deps.secret, { t: "s", b: settings.business_id, v: viewer.v, n: viewer.n, ip: ip || "", exp: now + SESSION_MS });
    return json({ pass, name: viewer.n });
  }

  if (parts[2] === "videos" && m === "GET") {
    const pass = await sessionFrom(request, deps, settings);
    const videos = await db.all<VideoRow>("SELECT * FROM capel_videos WHERE business_id = ? AND station_id = ? AND r2_key IS NOT NULL ORDER BY position, created_at", [
      settings.business_id,
      station.id,
    ]);
    const progress = await db.all<ProgressRow>(
      "SELECT video_id, watched, last_pos, completed_at FROM capel_progress WHERE business_id = ? AND viewer_id = ?",
      [settings.business_id, pass.v]
    );
    const mine = new Map(progress.map((p) => [p.video_id, p]));
    const exp = now + VIDEO_MS;
    const list = await Promise.all(
      videos.map(async (v) => {
        const p = mine.get(v.id);
        return {
          id: v.id,
          title: v.title,
          description: v.description,
          duration: v.duration,
          watched: p?.watched || 0,
          position: p?.last_pos || 0,
          completed: Boolean(p?.completed_at),
          src: `/capel/v/${await signPass(deps.secret, { t: "v", b: settings.business_id, k: v.r2_key, v: pass.v, ip: ip || "", exp })}`,
        };
      })
    );
    return json({ name: pass.n, videos: list, expires_at: exp });
  }

  throw new CapelError("No existe.", 404);
}

// ------------------------------------------------------------ el video

type VideoPass = { t: "v"; b: string; k: string; v?: string; ip?: string };

export function parseRange(header: string | null, size: number): { offset: number; length: number } | null | "invalid" {
  if (!header) return null;
  const m = header.match(/^bytes=(\d*)-(\d*)$/);
  if (!m || (!m[1] && !m[2])) return "invalid";
  let start: number;
  let end: number;
  if (!m[1]) {
    const suffix = Number(m[2]);
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  }
  if (start >= size || end < start) return "invalid";
  return { offset: start, length: end - start + 1 };
}

async function serveVideo(request: Request, token: string, deps: CapelDeps) {
  const pass = await readPass<VideoPass>(deps.secret, token, deps.now?.() ?? Date.now());
  if (!pass || pass.t !== "v" || !pass.k?.startsWith(`capel/${pass.b}/`)) return new Response("Esta liga ya venció. Vuelve a abrir la página.", { status: 403 });
  if (pass.ip !== undefined && !sameNetwork(pass.ip, deps.geo.ip)) return new Response("Solo desde el Wi-Fi del restaurante.", { status: 403 });
  const head = await deps.bucket.head(pass.k);
  if (!head) return new Response("Este video ya no existe.", { status: 404 });
  const size = head.size;
  const range = parseRange(request.headers.get("range"), size);
  const headers: Record<string, string> = {
    "content-type": head.httpMetadata?.contentType || "video/mp4",
    "accept-ranges": "bytes",
    "cache-control": "private, no-store",
    "content-disposition": "inline",
    "x-content-type-options": "nosniff",
    "cross-origin-resource-policy": "same-site",
  };
  if (range === "invalid") return new Response(null, { status: 416, headers: { ...headers, "content-range": `bytes */${size}` } });
  if (request.method.toUpperCase() === "HEAD") return new Response(null, { status: 200, headers: { ...headers, "content-length": String(size) } });
  if (!range) {
    const obj = await deps.bucket.get(pass.k);
    if (!obj) return new Response("Este video ya no existe.", { status: 404 });
    return new Response(obj.body, { status: 200, headers: { ...headers, "content-length": String(size) } });
  }
  const obj = await deps.bucket.get(pass.k, { range });
  if (!obj) return new Response("Este video ya no existe.", { status: 404 });
  return new Response(obj.body, {
    status: 206,
    headers: { ...headers, "content-length": String(range.length), "content-range": `bytes ${range.offset}-${range.offset + range.length - 1}/${size}` },
  });
}

// ------------------------------------------------------------ entrada

/** `path` es lo que sigue de /capel (ej. "/admin/station") */
export async function handleCapel(request: Request, path: string, auth: Auth, deps: CapelDeps): Promise<Response> {
  try {
    if (path.startsWith("/v/")) return await serveVideo(request, decodeURIComponent(path.slice(3)), deps);
    if (path === "/admin" || path.startsWith("/admin/")) return await handleAdmin(request, path.slice("/admin".length), auth, deps);
    if (path.startsWith("/p/")) {
      const parts = path.slice(3).split("/").filter(Boolean).map(decodeURIComponent);
      return await handlePublic(request, parts, deps);
    }
    return json({ error: "No existe." }, 404);
  } catch (e) {
    if (e instanceof CapelError) return json({ error: e.message, ...e.extra }, e.status);
    console.error("[capel]", e);
    return json({ error: "Algo falló en el servidor. Intenta otra vez." }, 500);
  }
}
