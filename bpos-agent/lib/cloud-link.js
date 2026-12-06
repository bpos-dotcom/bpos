const crypto = require("crypto");
// B-POS 2.0 · Conexión de B-POS Agent con la nube.
// B-POS se usa en la web; este Agent se vincula a una sucursal con un código
// de 8 letras (Configuración → Sistema) y desde entonces, cada 2 segundos:
//   - avisa que sigue conectado (y qué impresoras tiene la PC),
//   - recoge lo que las pantallas mandaron a imprimir y deja el resultado,
//   - recibe qué impresora tiene cada estación.
// Los pedidos leídos de Rappi/Uber/DiDi se suben a la nube; si no hay
// internet o no está vinculado, esperan en una bandeja de salida en disco.
// Todo pasa por funciones bpos_agent_* de Supabase con la llave del Agent.
const fs = require("fs");
const path = require("path");
const os = require("os");
const { startWake, stopWake } = require("./agent-wake");
const license = require("./license");

// Nube de B-POS: Supabase o la de Cloudflare (mudanza 2026). B-POS en la web
// dice a cuál hablar en /api/nube; si no contesta, se usa la última que dijo
// (guardada en disco) o Supabase. Así el cambio y el regreso no necesitan un
// Agent nuevo. La llave es pública por diseño (la seguridad la dan las
// funciones, que revisan la llave del Agent).
const DEFAULT_NUBE = { url: "https://fhsqwbtkxpzvmqplwqul.supabase.co", key: "sb_publishable_noKOXLF2fFBR2TCbgkxGRg__GlHxzbS" };
/** B-POS en la web (botón "Abrir B-POS"); para probar la versión aparte se cambia con BPOS_WEB_URL */
const WEB_URL = process.env.BPOS_WEB_URL || "https://www.bpos.com.mx";
/**
 * Versión Cloudflare (mudanza 2026): el Agent se puede pasar a ella para
 * probarla con pedidos de verdad y regresar con un botón. Cada versión
 * guarda su propia vinculación, así regresar no pide código nuevo.
 */
const PRUEBA_URL = process.env.BPOS_PRUEBA_URL || "https://bpos-nube.maderorecords.workers.dev";
let prueba = false;
/** A qué B-POS habla ahora: el de siempre o la versión Cloudflare */
function getWebUrl() {
  return prueba ? PRUEBA_URL : WEB_URL;
}
const NUBE_EVERY_MS = 10 * 60_000;
let nube = { ...DEFAULT_NUBE };
let nubeTimer = null;

const POLL_MS = 2000;
const POLL_OFFLINE_MS = 6000;
const PRINTERS_EVERY_MS = 60_000;
const OUTBOX_EVERY_MS = 15_000;

let dataDir = "";
let link = null; // { token, agentId, businessName, branchName, pairedAt, imported }
let handlers = {};
let listPrinters = async () => [];
let applyStationPrinters = () => {};
let version = "";
let status = { state: "unlinked", message: "Sin vincular", lastPollAt: null };
const listeners = new Set();
let pollTimer = null;
let lastPrintersAt = 0;
let lastStationConfig = "";
let outboxTimer = null;
let polling = false; // hay una vuelta en curso
let wakePending = false; // llegó un aviso durante la vuelta: revisar otra vez al terminar
let wakeTopic = ""; // canal del despertador ya abierto (agent-<id>)

function nubeFile() {
  return path.join(dataDir, prueba ? "nube-prueba.json" : "nube.json");
}
function modeFile() {
  return path.join(dataDir, "version-bpos.json");
}

/** La nube válida: dirección https y llave */
function validNube(n) {
  return n && typeof n.url === "string" && /^https:\/\/[^\s]+$/.test(n.url) && typeof n.key === "string" && n.key.length > 10 ? { url: n.url.replace(/\/$/, ""), key: n.key } : null;
}

/** Pregunta a B-POS a qué nube hablar; si cambió, se guarda y se reabre el despertador */
async function refreshNube() {
  try {
    const response = await fetch(`${getWebUrl()}/api/nube`, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
    const next = validNube(await response.json());
    if (!response.ok || !next) return;
    if (next.url === nube.url && next.key === nube.key) return;
    nube = next;
    fs.writeFileSync(nubeFile(), JSON.stringify(next));
    console.log("B-POS Agent: la nube ahora es", next.url);
    // El despertador se vuelve a abrir con la nube nueva
    wakeTopic = "";
    stopWake();
    ensureWake();
  } catch {
    // sin internet o B-POS no contesta: se queda la que ya tenía
  }
}

function linkFile() {
  return path.join(dataDir, prueba ? "agent-link-prueba.json" : "agent-link.json");
}
function outboxFile() {
  return path.join(dataDir, "outbox.json");
}

function setStatus(patch) {
  // La hora del último aviso cambia cada 2 s: no cuenta como cambio para la ventana
  const visible = (s) => JSON.stringify({ ...s, lastPollAt: undefined });
  const before = visible(status);
  status = { ...status, ...patch };
  if (visible(status) !== before || patch.pending !== undefined) listeners.forEach((l) => l(getStatus()));
}

function getStatus() {
  return {
    ...status,
    linked: Boolean(link),
    businessName: link?.businessName || "",
    branchName: link?.branchName || "",
    pending: readOutbox().length,
    prueba,
    nubeKind: nube.url.endsWith("/sb") ? "Cloudflare" : "Supabase",
    webUrl: getWebUrl(),
  };
}

/** Con qué Agent de la nube está vinculado (B-POS en esta misma computadora lo usa para imprimir sin internet) */
function getLinkInfo() {
  return link ? { agentId: link.agentId, businessName: link.businessName || "", branchName: link.branchName || "" } : null;
}

function onStatus(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

async function rpc(name, params) {
  const response = await fetch(`${nube.url}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: nube.key, Authorization: `Bearer ${nube.key}` },
    body: JSON.stringify(params),
    signal: AbortSignal.timeout(20_000),
  });
  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  if (!response.ok) {
    const error = new Error(body?.message || `La nube respondió ${response.status}`);
    error.code = body?.code;
    throw error;
  }
  return body;
}

function readLink() {
  try {
    const saved = JSON.parse(fs.readFileSync(linkFile(), "utf8"));
    return saved?.token ? saved : null;
  } catch {
    return null;
  }
}

function writeLink(next) {
  link = next;
  fs.mkdirSync(dataDir, { recursive: true });
  if (next) fs.writeFileSync(linkFile(), JSON.stringify(next, null, 2), { encoding: "utf8", mode: 0o600 });
  else fs.rmSync(linkFile(), { force: true });
}

// ------------------------------------------------------------ bandeja de salida

function readOutbox() {
  try {
    const list = JSON.parse(fs.readFileSync(outboxFile(), "utf8"));
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function writeOutbox(list) {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(outboxFile(), JSON.stringify(list.slice(-500)));
}

/** Sube un pedido. Si no se puede ahora, queda en la bandeja y se reintenta solo. */
async function submitOrder(order) {
  if (link) {
    try {
      const result = await rpc("bpos_agent_submit_order", { p_token: link.token, p_order: order });
      return { sent: true, duplicate: Boolean(result?.duplicate) };
    } catch (error) {
      handleAuthError(error);
      console.error("No se pudo subir el pedido a la nube (queda en espera):", error.message);
    }
  }
  const outbox = [...readOutbox(), order];
  writeOutbox(outbox);
  setStatus({ pending: outbox.length });
  return { sent: false, duplicate: false };
}

async function flushOutbox() {
  if (!link) return;
  const list = readOutbox();
  if (!list.length) return;
  const left = [];
  for (const order of list) {
    // Pedidos que quedaron en la bandeja sin número (versiones anteriores): se les pone uno para que suban
    if (!order.platform) order.platform = "otro";
    if (!order.orderId) order.orderId = `SINID-${crypto.createHash("sha1").update(String(order.rawText || order.id || "")).digest("hex").slice(0, 8).toUpperCase()}`;
    try {
      await rpc("bpos_agent_submit_order", { p_token: link.token, p_order: order });
      console.log(`Pedido en espera subido a la nube: ${order.platform}:${order.orderId}`);
    } catch (error) {
      handleAuthError(error);
      left.push(order);
    }
  }
  writeOutbox(left);
  // Con pending la ventana se entera aunque nada más cambie (antes se quedaba con el número viejo)
  setStatus({ pending: left.length });
}

// ------------------------------------------------------------ vincular

/** El negocio desvinculó este Agent desde la web: se olvida la llave. */
function handleAuthError(error) {
  if (error?.code === "28000" && link) {
    console.warn("Este Agent fue desvinculado desde B-POS.");
    writeLink(null);
    setStatus({ state: "unlinked", message: "Desvinculado desde B-POS. Escribe un código nuevo para vincularlo." });
  }
}

async function pair(code) {
  const result = await rpc("bpos_agent_pair", { p_code: String(code || ""), p_name: os.hostname(), p_version: version });
  writeLink({
    token: result.token,
    agentId: result.agent_id,
    businessName: result.business_name,
    branchName: result.branch_name,
    pairedAt: new Date().toISOString(),
    imported: false,
  });
  console.log(`Agent vinculado a ${result.business_name} · ${result.branch_name}`);
  lastPrintersAt = 0;
  lastStationConfig = "";
  await importLegacyData().catch((error) => console.error("No se pudieron subir los datos de B-POS 1.x:", error.message));
  void flushOutbox();
  schedulePoll(0);
  return getStatus();
}

function unlink() {
  if (!prueba) license.clear();
  writeLink(null);
  setStatus({ state: "unlinked", message: "Sin vincular" });
}

/** B-POS 1.x guardaba equivalencias y pedidos pendientes en esta PC: se suben una vez. */
async function importLegacyData() {
  if (!link || link.imported) return;
  const read = (name) => {
    try {
      return JSON.parse(fs.readFileSync(path.join(dataDir, name), "utf8"));
    } catch {
      return null;
    }
  };
  const aliasesFile = read("bridge-aliases.json");
  const aliases = Array.isArray(aliasesFile?.aliases) ? aliasesFile.aliases : [];
  const ordersFile = read("bridge-orders.json");
  const orders = (Array.isArray(ordersFile) ? ordersFile : []).filter((o) => o && o.status !== "Finalizado");
  if (aliases.length || orders.length) {
    const result = await rpc("bpos_agent_import", { p_token: link.token, p_aliases: aliases, p_orders: orders });
    console.log(`Datos de B-POS 1.x subidos a la nube: ${result?.aliases ?? 0} equivalencias, ${result?.orders ?? 0} pedidos.`);
  }
  writeLink({ ...link, imported: true });
}

// ------------------------------------------------------------ ciclo

/** Configuración → Impresoras (guardada en la web) al formato del Agent */
function toStationConfig(saved) {
  const pick = (s) => (saved && typeof saved[s] === "string" ? saved[s] : "");
  return {
    printers: { Parrilla: pick("Parrilla"), Freidora: pick("Freidora"), Barra: pick("Barra"), Cocina: pick("Cocina"), Caja: pick("Caja") },
    paperWidthMm: Number(saved?.paperWidthMm) === 58 ? 58 : 80,
    printMode: saved?.printMode === "windows" ? "windows" : "escpos",
    openDrawer: saved?.openDrawer !== false,
  };
}

async function runJob(job) {
  const handler = handlers[job.kind];
  let ok = false;
  let result;
  try {
    if (!handler) throw new Error(`Este Agent no sabe hacer "${job.kind}". Actualízalo.`);
    result = await handler(job.payload || {});
    ok = result?.success !== false;
  } catch (error) {
    result = { success: false, error: error.message };
  }
  try {
    await rpc("bpos_agent_finish", { p_token: link.token, p_job_id: job.id, p_ok: ok, p_result: result ?? {} });
  } catch (error) {
    console.error(`No se pudo avisar el resultado del trabajo ${job.id}:`, error.message);
  }
}

async function pollOnce() {
  if (!link) {
    setStatus({ state: "unlinked", message: status.state === "unlinked" ? status.message : "Sin vincular" });
    return POLL_OFFLINE_MS;
  }
  let printers = null;
  if (Date.now() - lastPrintersAt > PRINTERS_EVERY_MS) {
    try {
      printers = await listPrinters();
      lastPrintersAt = Date.now();
    } catch (error) {
      console.error("No se pudieron leer las impresoras:", error.message);
    }
  }
  try {
    const result = await rpc("bpos_agent_poll", { p_token: link.token, p_version: version, p_printers: printers });
    if (result.business_name !== link.businessName || result.branch_name !== link.branchName) {
      writeLink({ ...link, businessName: result.business_name, branchName: result.branch_name });
    }
    const config = JSON.stringify(result.station_printers ?? null);
    if (result.station_printers && config !== lastStationConfig) {
      try {
        applyStationPrinters(toStationConfig(result.station_printers));
        lastStationConfig = config;
      } catch (error) {
        console.error("No se pudo guardar la configuración de impresoras:", error.message);
      }
    }
    setStatus({ state: "connected", message: "Conectado a B-POS", lastPollAt: new Date().toISOString() });
    // Permiso de uso: se renueva cada 6 h mientras hay internet
    // (o ya mismo si el permiso no está vigente, p. ej. recién pagó o volvió el internet)
    // (de la versión con la que está vinculado: la de Cloudflare también lo firma)
    void license.refresh(getWebUrl(), link.token, !license.status().ok);
    // Una historia tarda ~20 s manejando WhatsApp: va aparte para no detener las impresiones
    for (const job of result.jobs || []) {
      if (job.kind === "wa-story") void runJob(job);
      else await runJob(job);
    }
    return POLL_MS;
  } catch (error) {
    handleAuthError(error);
    if (link) setStatus({ state: "offline", message: `Sin conexión con la nube: ${String(error.message).slice(0, 120)}` });
    return POLL_OFFLINE_MS;
  }
}

function schedulePoll(ms) {
  clearTimeout(pollTimer);
  pollTimer = setTimeout(async () => {
    if (polling) return; // la vuelta en curso programa la siguiente al terminar
    polling = true;
    let next = POLL_OFFLINE_MS;
    try {
      next = await pollOnce();
    } finally {
      polling = false;
      ensureWake();
      schedulePoll(wakePending ? 0 : next);
      wakePending = false;
    }
  }, ms);
}

/** Aviso de B-POS: hay un trabajo nuevo, revisar la cola ya. */
function wake() {
  if (polling) {
    wakePending = true;
    return;
  }
  schedulePoll(0);
}

/** Abre (o cierra) el despertador según el Agent esté vinculado o no. */
function ensureWake() {
  const topic = link ? `agent-${link.agentId}` : "";
  if (topic === wakeTopic) return;
  wakeTopic = topic;
  if (!topic) {
    stopWake();
    return;
  }
  startWake({ url: nube.url, key: nube.key, topic, onWake: wake });
}

/**
 * @param {{ dataDir: string, version: string, handlers: Record<string, (payload: any) => Promise<any>>,
 *   listPrinters: () => Promise<any[]>, applyStationPrinters: (config: any) => void }} opts
 */
function startCloudLink(opts) {
  dataDir = opts.dataDir;
  version = opts.version;
  handlers = opts.handlers;
  listPrinters = opts.listPrinters;
  applyStationPrinters = opts.applyStationPrinters;
  license.init(dataDir);
  try {
    prueba = JSON.parse(fs.readFileSync(modeFile(), "utf8"))?.prueba === true;
  } catch {
    prueba = false;
  }
  loadNube();
  void refreshNube();
  nubeTimer = setInterval(() => void refreshNube(), NUBE_EVERY_MS);
  link = readLink();
  if (link) {
    setStatus({ state: "connecting", message: "Conectando..." });
    void importLegacyData().catch((error) => console.error("No se pudieron subir los datos de B-POS 1.x:", error.message));
  }
  schedulePoll(500);
  outboxTimer = setInterval(() => void flushOutbox(), OUTBOX_EVERY_MS);
  void leavePrueba().catch((error) => console.error("No se pudo dejar la versión de prueba:", error.message));
}

function stopCloudLink() {
  clearInterval(nubeTimer);
  stopWake();
  wakeTopic = "";
  clearTimeout(pollTimer);
  clearInterval(outboxTimer);
}

function loadNube() {
  try {
    nube = validNube(JSON.parse(fs.readFileSync(nubeFile(), "utf8"))) || { ...DEFAULT_NUBE };
  } catch {
    nube = { ...DEFAULT_NUBE };
  }
}

/**
 * Pasa el Agent a la versión Cloudflare (prueba = true) o lo regresa al
 * B-POS de siempre. Los pedidos que lleguen se mandan a la versión elegida.
 */
async function setMode(next) {
  next = next === true;
  if (next === prueba) return getStatus();
  clearTimeout(pollTimer);
  stopWake();
  wakeTopic = "";
  prueba = next;
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(modeFile(), JSON.stringify({ prueba }));
  loadNube();
  link = readLink();
  lastPrintersAt = 0;
  lastStationConfig = "";
  console.log(`B-POS Agent: ahora habla con ${getWebUrl()}`);
  setStatus(link ? { state: "connecting", message: "Conectando..." } : { state: "unlinked", message: "Sin vincular" });
  await refreshNube();
  // Antes de saber la nube de la versión Cloudflare no se puede vincular: sin ella se queda en la de siempre
  schedulePoll(0);
  return getStatus();
}

/**
 * Desde el 22 nov 2026 www.bpos.com.mx ya es Cloudflare, con la misma base que
 * la versión de prueba. Un Agent que se quedó en la prueba se regresa solo a
 * www.bpos.com.mx con la vinculación de la prueba (no pide código). Solo si
 * www contesta que es Cloudflare con la misma llave pública (= misma nube);
 * si no, se queda como está. La vinculación vieja de Supabase se guarda aparte.
 */
async function leavePrueba() {
  if (!prueba) return false;
  let www = null;
  try {
    const response = await fetch(`${WEB_URL}/api/nube`, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
    const body = await response.json();
    if (response.ok && body?.kind === "cloudflare") www = validNube(body);
  } catch {
    return false; // sin internet: se intenta al volver a abrir
  }
  if (!prueba || !www || www.key !== nube.key) return false;
  const pruebaLink = readLink();
  const linkWww = path.join(dataDir, "agent-link.json");
  if (pruebaLink) {
    if (fs.existsSync(linkWww)) fs.renameSync(linkWww, path.join(dataDir, "agent-link-supabase.json"));
    fs.writeFileSync(linkWww, JSON.stringify(pruebaLink, null, 2), { encoding: "utf8", mode: 0o600 });
  }
  fs.writeFileSync(path.join(dataDir, "nube.json"), JSON.stringify(www));
  console.log("B-POS Agent: www.bpos.com.mx ya es Cloudflare, se deja la versión de prueba");
  await setMode(false);
  return true;
}

/** A qué nube habla ahora (para la ventana y las pruebas) */
function getNube() {
  return { ...nube };
}

module.exports = { startCloudLink, stopCloudLink, submitOrder, flushOutbox, pair, unlink, onStatus, getStatus, getLinkInfo, getNube, refreshNube, validNube, setMode, leavePrueba, getWebUrl, WEB_URL, PRUEBA_URL };
