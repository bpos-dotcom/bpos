/**
 * Capel (capacitación en línea, 5 dic 2026): estaciones, videos por pedazos,
 * candado de red del restaurante, PIN del empleado, avance que no se puede
 * adelantar y la liga del video que solo sirve desde la misma red.
 *   npx tsx scripts/test-capel.ts
 */
import { checker, makeHarness, seedBusiness, BASE_URL, ANON } from "./nube-harness";
import { checkPin, pbkdf2Sha256, readPass, sameNetwork, signPass } from "../nube/capel-crypto";
import { parseRange, slugify } from "../nube/capel";
import { memoryBucket } from "./capel-memory-bucket";
import { hashPin } from "../lib/pin-hash";
import { pbkdf2Sync } from "node:crypto";

const { check, done } = checker();

async function main() {
  // ---------------------------------------------------------------- PIN, pases y redes (sin nube)
  const salt = new Uint8Array(16).map((_, i) => i * 13);
  check("PBKDF2 en JavaScript da lo mismo que Node", Buffer.from(pbkdf2Sha256(new TextEncoder().encode("4321"), salt, 1000)).toString("hex") === pbkdf2Sync("4321", salt, 1000, 32, "sha256").toString("hex"));
  const hash = await hashPin("2468");
  check("el PIN cifrado de B-POS se revisa en el servidor", await checkPin("2468", { pinHash: hash }));
  check("un PIN equivocado no pasa", !(await checkPin("2469", { pinHash: hash })));
  check("PIN viejo en texto también", await checkPin("1111", { pin: "1111" }));
  check("sin PIN no pasa", !(await checkPin("", { pin: "" })));
  const pass = await signPass("llave", { a: 1, exp: Date.now() + 1000 });
  check("un pase firmado se lee", (await readPass<{ a: number }>("llave", pass))?.a === 1);
  check("con otra llave no", (await readPass("otra", pass)) === null);
  check("vencido no", (await readPass("llave", pass, Date.now() + 5000)) === null);
  check("cambiado no", (await readPass("llave", pass.replace(/^./, (c) => (c === "e" ? "f" : "e")))) === null);
  check("IPv4: la misma IP es la misma red", sameNetwork("200.1.1.1", "200.1.1.1") && !sameNetwork("200.1.1.1", "200.1.1.2"));
  check("IPv6: mismos 4 primeros grupos = misma casa", sameNetwork("2806:2f0:9000:aa01:1::5", "2806:02f0:9000:aa01:abcd::1") && !sameNetwork("2806:2f0:9000:aa01::1", "2806:2f0:9000:aa02::1"));
  check("IPv4 dentro de IPv6", sameNetwork("::ffff:200.1.1.1", "200.1.1.1"));
  check("sin IP no", !sameNetwork(null, "200.1.1.1"));
  check("dirección amigable de la estación", slugify("Plancha y Freidora ñ") === "plancha-y-freidora-n");
  check("rango de bytes", JSON.stringify(parseRange("bytes=0-3", 10)) === JSON.stringify({ offset: 0, length: 4 }) && JSON.stringify(parseRange("bytes=-2", 10)) === JSON.stringify({ offset: 8, length: 2 }));
  check("rango abierto y fuera de lugar", JSON.stringify(parseRange("bytes=5-", 10)) === JSON.stringify({ offset: 5, length: 5 }) && parseRange("bytes=20-", 10) === "invalid" && parseRange(null, 10) === null);

  // ---------------------------------------------------------------- la nube
  const h = await makeHarness();
  const mem = memoryBucket();
  let clock = Date.parse("2026-12-05T18:00:00Z");
  h.deps.capel = { bucket: mem.bucket, secret: "secreto-capel", now: () => clock };
  const a = await seedBusiness(h, "dueno@capel.mx", "Burger Prueba");
  await seedBusiness(h, "otro@capel.mx", "Otro");
  const owner = await h.signIn("dueno@capel.mx", "secreta123");
  const other = await h.signIn("otro@capel.mx", "secreta123");
  const tokenOf = async (c: typeof owner) => (await c.auth.getSession()).data.session!.access_token;
  const ownerToken = await tokenOf(owner);
  const otherToken = await tokenOf(other);
  const RESTAURANTE = "200.1.1.1";
  const CASA = "189.5.5.5";

  const call = async (path: string, opts: { method?: string; body?: unknown; token?: string; ip?: string; pase?: string; raw?: BodyInit; headers?: Record<string, string> } = {}) => {
    const headers: Record<string, string> = { apikey: ANON, ...(opts.headers || {}) };
    if (opts.token) headers.authorization = `Bearer ${opts.token}`;
    if (opts.ip) headers["cf-connecting-ip"] = opts.ip;
    if (opts.pase) headers["x-capel-pase"] = opts.pase;
    if (opts.body !== undefined) headers["content-type"] = "application/json";
    const res = await fetch(`${BASE_URL}/capel${path}`, { method: opts.method || (opts.body !== undefined || opts.raw ? "POST" : "GET"), headers, body: opts.raw ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined) });
    return res;
  };
  const jcall = async (path: string, opts: Parameters<typeof call>[1] = {}) => {
    const res = await call(path, opts);
    return { status: res.status, data: (await res.json().catch(() => ({}))) as Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
  };
  // supabase-js usa fetch global: aquí se manda directo al router de prueba
  const realFetch = globalThis.fetch;
  const { handleNubeRequest } = await import("../nube/router");
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith(BASE_URL)) return handleNubeRequest(new Request(url, init), h.deps);
    return realFetch(input as RequestInfo, init);
  }) as typeof fetch;

  // ---------------------------------------------------------------- dueño
  const s0 = await jcall(`/admin?b=${a.businessId}`, { token: ownerToken, ip: RESTAURANTE });
  check("el dueño abre Capel y se crea su dirección", s0.status === 200 && s0.data.settings?.slug === "burger-prueba", s0);
  check("sin estaciones al principio", s0.data.stations?.length === 0);
  check("pide PIN de entrada por omisión", s0.data.settings?.require_pin === true);
  check("otro negocio no entra al Capel ajeno", (await jcall(`/admin?b=${a.businessId}`, { token: otherToken })).status === 403);
  check("sin sesión tampoco", (await jcall(`/admin?b=${a.businessId}`)).status === 401);

  const st1 = await jcall("/admin/station", { token: ownerToken, body: { b: a.businessId, name: "Plancha", description: "Cómo cocinar la carne" } });
  check("se da de alta la estación Plancha", st1.data.stations?.[0]?.slug === "plancha", st1);
  const st2 = await jcall("/admin/station", { token: ownerToken, body: { b: a.businessId, name: "Plancha" } });
  check("otra con el mismo nombre lleva otra dirección", st2.data.stations?.[1]?.slug === "plancha-2", st2.data.stations);
  const plancha = st1.data.stations[0];
  const segunda = st2.data.stations[1];
  const ren = await jcall("/admin/station", { token: ownerToken, body: { b: a.businessId, id: segunda.id, name: "Freidora" } });
  check("al cambiarle el nombre cambia su dirección", ren.data.stations?.find((s: { id: string }) => s.id === segunda.id)?.slug === "freidora");
  const reo = await jcall("/admin/reorder", { token: ownerToken, body: { b: a.businessId, kind: "station", ids: [segunda.id, plancha.id] } });
  check("se cambia el orden de las estaciones", reo.data.stations?.[0]?.id === segunda.id);

  const th = await jcall("/admin/settings", { token: ownerToken, body: { b: a.businessId, title: "Escuela Burger", theme: { background: "#ffffff", text: "#111111", bar: "zzz" } } });
  check("colores de la página", th.data.settings?.theme?.background === "#ffffff" && th.data.settings?.theme?.text === "#111111" && th.data.title !== "x", th.data.settings);
  check("un color inválido se queda como estaba", th.data.settings?.theme?.bar === "#22c55e");

  // video por pedazos
  const v1 = await jcall("/admin/video", { token: ownerToken, body: { b: a.businessId, station_id: plancha.id, title: "1. Prender la plancha" } });
  const videoId = v1.data.video_id as string;
  check("se crea el video", Boolean(videoId) && v1.data.videos?.[0]?.ready === false, v1);
  const up = await jcall("/admin/upload/start", { token: ownerToken, body: { b: a.businessId, video: videoId, content_type: "video/mp4", size: 10 } });
  check("empieza la subida", up.status === 200 && up.data.part_size > 0, up);
  check("un archivo que no es video no", (await jcall("/admin/upload/start", { token: ownerToken, body: { b: a.businessId, video: videoId, content_type: "text/html", size: 10 } })).status === 400);
  const p1 = await jcall(`/admin/upload/part?b=${a.businessId}&video=${videoId}&n=1`, { method: "PUT", token: ownerToken, raw: new Uint8Array([0, 1, 2, 3, 4, 5]) });
  const p2 = await jcall(`/admin/upload/part?b=${a.businessId}&video=${videoId}&n=2`, { method: "PUT", token: ownerToken, raw: new Uint8Array([6, 7, 8, 9]) });
  check("suben los pedazos", p1.data.etag === "etag-1" && p2.data.etag === "etag-2", [p1, p2]);
  check("otro negocio no puede subir pedazos", (await call(`/admin/upload/part?b=${a.businessId}&video=${videoId}&n=3`, { method: "PUT", token: otherToken, raw: new Uint8Array([1]) })).status === 403);
  const fin = await jcall("/admin/upload/finish", { token: ownerToken, body: { b: a.businessId, video: videoId, parts: [p2.data, p1.data], duration: 100 } });
  const ready = fin.data.videos?.find((v: { id: string }) => v.id === videoId);
  check("termina la subida: listo con tamaño y duración", ready?.ready === true && ready?.size === 10 && ready?.duration === 100 && ready?.uploading === false, ready);
  check("el video se guardó en R2 en la carpeta del negocio", [...mem.files.keys()].some((k) => k.startsWith(`capel/${a.businessId}/${videoId}`)));
  const prev = await jcall(`/admin/preview?b=${a.businessId}&video=${videoId}`, { token: ownerToken });
  check("el dueño tiene liga para verlo", typeof prev.data.src === "string" && prev.data.src.startsWith("/capel/v/"));
  const prevRes = await call(prev.data.src.slice("/capel".length), { ip: CASA });
  check("la vista previa del dueño sirve desde cualquier lado", prevRes.status === 200 && (await prevRes.arrayBuffer()).byteLength === 10);

  // ---------------------------------------------------------------- empleado: candado de red
  const page = `/p/burger-prueba/${plancha.slug}`;
  const blocked = await jcall(page, { ip: RESTAURANTE });
  check("sin caja conectada, nadie puede ver la página", blocked.status === 403 && blocked.data.blocked === true && blocked.data.ip === RESTAURANTE, blocked);
  check("la página bloqueada lleva nombre y colores del negocio", blocked.data.business?.name === "Burger Prueba" && blocked.data.theme?.background === "#ffffff");
  const now = new Date(clock).toISOString();
  await h.db.batch([
    {
      sql: "INSERT INTO nube_devices (business_id, device_id, branch_id, user_id, label, kind, first_seen_at, last_seen_at, ip) VALUES (?, 'dev-caja', ?, ?, 'Chrome en Windows', 'navegador', ?, ?, ?)",
      params: [a.businessId, a.branchId, a.uid, now, now, RESTAURANTE],
    },
    { sql: "INSERT INTO nube_branch_primary (business_id, branch_id, device_id, set_at) VALUES (?, ?, 'dev-caja', ?)", params: [a.businessId, a.branchId, now] },
    {
      sql: "INSERT INTO nube_devices (business_id, device_id, branch_id, user_id, label, kind, first_seen_at, last_seen_at, ip) VALUES (?, 'dev-laptop', ?, ?, 'Chrome en Mac', 'navegador', ?, ?, ?)",
      params: [a.businessId, a.branchId, a.uid, now, now, CASA],
    },
    {
      sql: "INSERT INTO sync_records (business_id, scope, collection, record_id, data, deleted, seq, updated_at) VALUES (?, 'business', 'bpos_users', '7', ?, 0, 1, ?)",
      params: [a.businessId, JSON.stringify({ id: 7, name: "Juan", role: "Cajero", active: true, pinHash: await hashPin("2468") }), now],
    },
    {
      sql: "INSERT INTO sync_records (business_id, scope, collection, record_id, data, deleted, seq, updated_at) VALUES (?, 'business', 'bpos_users', '8', ?, 0, 2, ?)",
      params: [a.businessId, JSON.stringify({ id: 8, name: "Baja", role: "Cajero", active: false, pin: "0000" }), now],
    },
    {
      sql: "INSERT INTO sync_records (business_id, scope, collection, record_id, data, deleted, seq, updated_at) VALUES (?, 'business', 'bpos_business_settings', '__doc__', ?, 0, 3, ?)",
      params: [a.businessId, JSON.stringify({ businessName: "Burger Planet Prueba", brandLogo: "data:image/png;base64,AAAA" }), now],
    },
  ]);
  const ok = await jcall(page, { ip: RESTAURANTE });
  check("desde el internet de la caja principal sí abre", ok.status === 200 && ok.data.station?.name === "Plancha", ok);
  check("trae el logo y el nombre del negocio de B-POS", ok.data.business?.logo === "data:image/png;base64,AAAA" && ok.data.business?.name === "Burger Planet Prueba");
  check("lista a los empleados activos (sin PIN ni hash)", ok.data.staff?.length === 1 && ok.data.staff[0].name === "Juan" && !("pinHash" in ok.data.staff[0]) && !("pin" in ok.data.staff[0]), ok.data.staff);
  check("desde la casa del dueño (equipo que no es caja) no abre", (await jcall(page, { ip: CASA })).status === 403);
  check("desde datos del celular no abre", (await jcall(page, { ip: "10.20.30.40" })).status === 403);
  check("sin IP no abre", (await jcall(page)).status === 403);
  check("una estación que no existe", (await jcall("/p/burger-prueba/no-existe", { ip: RESTAURANTE })).status === 404);
  check("un negocio que no existe", (await jcall("/p/nadie/plancha", { ip: RESTAURANTE })).status === 404);

  // ---------------------------------------------------------------- PIN
  const bad = await jcall(`${page}/login`, { ip: RESTAURANTE, body: { userId: "7", pin: "1111" } });
  check("PIN incorrecto", bad.status === 401 && /PIN/.test(bad.data.error), bad);
  check("un usuario dado de baja no entra", (await jcall(`${page}/login`, { ip: RESTAURANTE, body: { userId: "8", pin: "0000" } })).status === 400);
  const login = await jcall(`${page}/login`, { ip: RESTAURANTE, body: { userId: "7", pin: "2468" } });
  check("con su PIN entra Juan", login.status === 200 && typeof login.data.pass === "string" && login.data.name === "Juan", login);
  const pase = login.data.pass as string;
  check("tras entrar se borran los intentos fallidos", !(await h.db.first("SELECT 1 AS x FROM capel_pin_fails WHERE business_id = ?", [a.businessId])));

  const pre = await fetch(`${BASE_URL}/capel${page}/videos`, { method: "OPTIONS", headers: { "access-control-request-headers": "x-capel-pase" } });
  check("el navegador puede mandar el pase (CORS)", /x-capel-pase/.test(pre.headers.get("access-control-allow-headers") || ""));
  const vids = await jcall(`${page}/videos`, { ip: RESTAURANTE, pase });
  check("ve los videos de su estación", vids.status === 200 && vids.data.videos?.length === 1 && vids.data.videos[0].title === "1. Prender la plancha", vids);
  check("sin pase no", (await jcall(`${page}/videos`, { ip: RESTAURANTE })).status === 401);
  check("el pase no sirve desde otra red", (await jcall(`${page}/videos`, { ip: CASA, pase })).status === 403);
  const src = (vids.data.videos[0].src as string).slice("/capel".length);
  const part = await call(src, { ip: RESTAURANTE, headers: { range: "bytes=2-5" } });
  const bytes = new Uint8Array(await part.arrayBuffer());
  check("el video se sirve por pedazos (para adelantar)", part.status === 206 && part.headers.get("content-range") === "bytes 2-5/10" && bytes.join(",") === "2,3,4,5", [part.status, part.headers.get("content-range"), bytes]);
  check("no se guarda en caché ni se ofrece descargar", part.headers.get("cache-control") === "private, no-store" && part.headers.get("content-disposition") === "inline");
  check("la liga del video no sirve desde otra red", (await call(src, { ip: CASA })).status === 403);
  check("una liga inventada no sirve", (await call("/v/abc.def", { ip: RESTAURANTE })).status === 403);
  check("la liga del video no sirve para otro negocio", (await call(`/v/${await signPass("secreto-capel", { t: "v", b: "otro", k: `capel/${a.businessId}/x`, exp: clock + 1000 })}`, { ip: RESTAURANTE })).status === 403);

  // ---------------------------------------------------------------- avance
  const progress = (played: number, position: number) => jcall("/p/burger-prueba/progress", { ip: RESTAURANTE, pase, body: { videoId, played, position } });
  const r1 = await progress(10, 10);
  check("se guarda lo que va viendo", r1.data.watched === 10 && r1.data.completed === false, r1);
  clock += 1000;
  const r2 = await progress(30, 95);
  check("adelantar no cuenta: solo lo que pasó de verdad (1 s + margen)", r2.data.watched === 13 && r2.data.completed === false, r2);
  for (let i = 0; i < 3; i++) {
    clock += 30000;
    await progress(30, 40 + i * 30);
  }
  clock += 30000;
  const r3 = await progress(30, 100);
  check("al ver el 90 % queda como visto", r3.data.completed === true && r3.data.watched === 100, r3);
  const vids2 = await jcall(`${page}/videos`, { ip: RESTAURANTE, pase });
  check("al volver a abrir sale con palomita y donde se quedó", vids2.data.videos?.[0]?.completed === true && vids2.data.videos[0].position === 100);
  const st = await jcall(`/admin?b=${a.businessId}`, { token: ownerToken });
  check("el dueño ve el avance de Juan", st.data.progress?.length === 1 && st.data.progress[0].viewer_name === "Juan" && Boolean(st.data.progress[0].completed_at), st.data.progress);
  check("el dueño ve las redes permitidas", st.data.networks?.length === 1 && st.data.networks[0].ip === RESTAURANTE && st.data.networks[0].source === "caja principal", st.data.networks);
  const reset = await jcall("/admin/progress/reset", { token: ownerToken, body: { b: a.businessId, viewer_id: "u:7" } });
  check("el dueño puede reiniciar el avance de un empleado", reset.data.progress?.length === 0);

  // ---------------------------------------------------------------- intentos de PIN
  for (let i = 0; i < 5; i++) await jcall(`${page}/login`, { ip: RESTAURANTE, body: { userId: "7", pin: "0000" } });
  const locked = await jcall(`${page}/login`, { ip: RESTAURANTE, body: { userId: "7", pin: "2468" } });
  check("5 PIN incorrectos bloquean 10 minutos (aunque luego ponga el bueno)", locked.status === 429, locked);
  clock += 11 * 60 * 1000;
  check("después de 10 minutos ya puede", (await jcall(`${page}/login`, { ip: RESTAURANTE, body: { userId: "7", pin: "2468" } })).status === 200);

  // ---------------------------------------------------------------- redes agregadas y sin PIN
  const added = await jcall("/admin/network/add", { token: ownerToken, ip: "2806:2f0:9000:aa01::10", body: { b: a.businessId, label: "Wi-Fi cocina" } });
  check("el dueño agrega la red de este equipo", added.data.networks?.some((n: { ip: string; source: string }) => n.ip === "2806:2f0:9000:aa01::10" && n.source === "agregada"), added.data.networks);
  check("cualquier celular de esa red (IPv6 de la misma casa) abre", (await jcall(page, { ip: "2806:2f0:9000:aa01:5555::1" })).status === 200);
  const removed = await jcall("/admin/network/remove", { token: ownerToken, body: { b: a.businessId, ip: "2806:2f0:9000:aa01::10" } });
  check("y la puede quitar", !removed.data.networks?.some((n: { source: string }) => n.source === "agregada"));
  await jcall("/admin/settings", { token: ownerToken, body: { b: a.businessId, require_pin: false } });
  const open = await jcall(page, { ip: RESTAURANTE });
  check("sin PIN: no manda la lista de empleados", open.data.require_pin === false && open.data.staff?.length === 0);
  check("sin PIN pide su nombre", (await jcall(`${page}/login`, { ip: RESTAURANTE, body: { name: "", anonId: "abcdefgh12" } })).status === 400);
  const anon = await jcall(`${page}/login`, { ip: RESTAURANTE, body: { name: "Pedro", anonId: "abcdefgh12" } });
  check("sin PIN entra con su nombre", anon.status === 200 && anon.data.name === "Pedro");

  // la caja vieja deja de contar después de 3 días sin conectarse
  clock += 4 * 86400000;
  check("si la caja no se conecta en 3 días, se cierra la página", (await jcall(page, { ip: RESTAURANTE })).status === 403);
  clock -= 4 * 86400000;

  // ---------------------------------------------------------------- borrar
  const dv = await jcall("/admin/video/delete", { token: ownerToken, body: { b: a.businessId, id: videoId } });
  check("al borrar el video se borra de R2", dv.data.videos?.length === 0 && ![...mem.files.keys()].some((k) => k.includes(videoId)));
  const v2 = await jcall("/admin/video", { token: ownerToken, body: { b: a.businessId, station_id: plancha.id, title: "2" } });
  await jcall("/admin/upload/start", { token: ownerToken, body: { b: a.businessId, video: v2.data.video_id, content_type: "video/mp4", size: 3 } });
  const ds = await jcall("/admin/station/delete", { token: ownerToken, body: { b: a.businessId, id: plancha.id } });
  check("al borrar la estación se van sus videos y subidas a medias", ds.data.stations?.length === 1 && ds.data.videos?.length === 0 && mem.uploads.size === 0, [ds.data.stations?.length, ds.data.videos?.length, mem.uploads.size]);
  const taken = await jcall("/admin/settings", { token: otherToken, body: { b: (await h.db.first<{ business_id: string }>("SELECT business_id FROM business_members WHERE business_id <> ?", [a.businessId]))!.business_id, slug: "burger-prueba" } });
  check("otro negocio no puede usar la misma dirección", taken.status === 409, taken);

  globalThis.fetch = realFetch;
  done();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
