/**
 * Entrada de la nube: recibe la petición de supabase-js (o del Agent) bajo
 * /sb/... y la manda a REST, RPC, Auth, Storage o Realtime. No depende de
 * Cloudflare: el Worker (nube/worker.ts) y las pruebas le pasan la base de
 * datos y las llaves.
 */
import type { Db, Row } from "./db";
import { authFromRequest, handleAuth, type AuthEnv } from "./auth";
import { errorReply, handleRest, type NubeCtx, type Reply } from "./rest";
import { RestError } from "./postgrest";
import { handleRpc } from "./rpc";
import { handleCapel, type CapelBucket } from "./capel";
import type { Geo } from "./rpc-types";
import { copyBackPage, copyFilesFolder, copyTablePage, copyUsersPage, counts, fixSequences, rewriteFileUrls, type Source } from "./migrate";
import type { BucketLike } from "./storage";

export type NubeDeps = {
  db: Db;
  auth: AuthEnv;
  /** Prefijo de la nube en la dirección ("/sb") */
  base: string;
  onSyncHead?: NubeCtx["onSyncHead"];
  /** Aviso de broadcast al Agent (realtime) */
  broadcast?: (messages: { topic: string; event: string; payload: unknown }[]) => Promise<void>;
  /** Archivos (R2) */
  storage?: (request: Request, path: string, auth: Awaited<ReturnType<typeof authFromRequest>>) => Promise<Response>;
  /** Mudanza desde Supabase (solo con la llave de la mudanza) */
  migrate?: { key: string; source: Source; bucket?: BucketLike };
  /** R2 para columnas grandes (respaldos diarios) */
  blobs?: BucketLike;
  /** Capel (capacitación en línea): videos en R2 y la llave para firmar sus pases */
  capel?: { bucket: CapelBucket; secret: string; now?: () => number };
};

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, PATCH, PUT, DELETE, HEAD, OPTIONS",
  "access-control-allow-headers": "authorization, apikey, content-type, prefer, accept, accept-profile, content-profile, range, x-client-info, x-supabase-api-version, x-region, x-capel-pase",
  "access-control-expose-headers": "content-range, x-supabase-api-version",
  "access-control-max-age": "86400",
};

const toResponse = (r: Reply) => new Response(r.body, { status: r.status, headers: { ...CORS, ...r.headers } });

async function readBody(request: Request): Promise<unknown> {
  if (request.method === "GET" || request.method === "HEAD") return null;
  const text = await request.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    throw new RestError(400, "PGRST102", "Empty or invalid json");
  }
}

/** IP y ubicación aproximada que pone Cloudflare en cada petición (request.cf) */
export function geoOf(request: Request): Geo {
  const cf = (request as unknown as { cf?: { city?: unknown; region?: unknown; country?: unknown } }).cf;
  const str = (v: unknown) => (typeof v === "string" && v ? v : null);
  return { ip: request.headers.get("cf-connecting-ip"), city: str(cf?.city), region: str(cf?.region), country: str(cf?.country) || request.headers.get("cf-ipcountry") };
}

export async function handleNubeRequest(request: Request, deps: NubeDeps): Promise<Response> {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  const url = new URL(request.url);
  const path = url.pathname.startsWith(deps.base) ? url.pathname.slice(deps.base.length) : url.pathname;
  try {
    const auth = await authFromRequest(request.headers, deps.auth);

    // Mudanza: copiar de Supabase (por pedazos). Solo con la llave de la mudanza.
    if (path.startsWith("/_mudanza/")) {
      const m = deps.migrate;
      if (!m || !m.key || request.headers.get("x-mudanza") !== m.key) return toResponse({ status: 403, headers: {}, body: null });
      const body = ((await readBody(request)) || {}) as Row;
      const step = path.slice("/_mudanza/".length);
      let out: unknown;
      if (step === "tabla") out = await copyTablePage(deps.db, m.source, String(body.table), Number(body.offset) || 0, Number(body.pageSize) || 500, deps.blobs);
      else if (step === "usuarios") out = await copyUsersPage(deps.db, m.source, Number(body.offset) || 0);
      else if (step === "fotos" && m.bucket) out = await copyFilesFolder(m.source, m.bucket, String(body.bucket || "bpos-media"), String(body.prefix || ""));
      else if (step === "secuencias") out = { seq: await fixSequences(deps.db) };
      else if (step === "direcciones") out = await rewriteFileUrls(deps.db, String(body.oldBase), String(body.newBase));
      else if (step === "conteo") out = await counts(deps.db);
      else if (step === "regresar") out = await copyBackPage(deps.db, m.source, String(body.table), Number(body.offset) || 0, Number(body.pageSize) || 200, Number(body.sinceSeq) || 0, deps.blobs);
      else return toResponse({ status: 404, headers: {}, body: null });
      return toResponse({ status: 200, headers: { "content-type": "application/json" }, body: JSON.stringify(out) });
    }

    if (path.startsWith("/auth/v1")) {
      const body = ((await readBody(request)) || {}) as Row;
      return toResponse(await handleAuth(deps.db, deps.auth, auth, request.method, path.slice("/auth/v1".length) || "/", url.searchParams, body));
    }

    if (path.startsWith("/rest/v1/rpc/")) {
      const fn = decodeURIComponent(path.slice("/rest/v1/rpc/".length));
      const body = request.method === "GET" ? Object.fromEntries(url.searchParams) : ((await readBody(request)) || {});
      return toResponse(await handleRpc({ db: deps.db, auth, onSyncHead: deps.onSyncHead, broadcast: deps.broadcast, authEnv: deps.auth, geo: geoOf(request) }, fn, body as Row, request.headers));
    }

    if (path.startsWith("/rest/v1/")) {
      const table = decodeURIComponent(path.slice("/rest/v1/".length).split("/")[0]);
      return toResponse(await handleRest({ db: deps.db, auth, onSyncHead: deps.onSyncHead, blobs: deps.blobs }, { method: request.method, table, params: url.searchParams, headers: request.headers, body: await readBody(request) }));
    }

    if (path === "/realtime/v1/api/broadcast" && request.method === "POST") {
      if (auth.role === "anon" && request.headers.get("apikey") !== deps.auth.anonKey) return toResponse({ status: 401, headers: {}, body: null });
      const body = (await readBody(request)) as { messages?: { topic: string; event: string; payload: unknown }[] } | null;
      await deps.broadcast?.(Array.isArray(body?.messages) ? body!.messages.slice(0, 100) : []);
      return new Response(null, { status: 202, headers: CORS });
    }

    if (path.startsWith("/capel/") && deps.capel) {
      const res = await handleCapel(request, path.slice("/capel".length), auth, { db: deps.db, ...deps.capel, geo: geoOf(request) });
      const headers = new Headers(res.headers);
      for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
      return new Response(res.body, { status: res.status, headers });
    }

    if (path.startsWith("/storage/v1/") && deps.storage) {
      const res = await deps.storage(request, path.slice("/storage/v1".length), auth);
      const headers = new Headers(res.headers);
      for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
      return new Response(res.body, { status: res.status, headers });
    }

    return toResponse({ status: 404, headers: { "content-type": "application/json" }, body: JSON.stringify({ message: `No existe ${path} en la nube` }) });
  } catch (e) {
    return toResponse(errorReply(e));
  }
}
