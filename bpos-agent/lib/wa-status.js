/**
 * Historias programadas (6 dic 2026): publica un estado de WhatsApp desde
 * WhatsApp para Windows, como lo haría una persona. La API oficial de Meta no
 * deja publicar estados, así que el Agent:
 *   1. abre WhatsApp (o lo lanza) y entra a Estados,
 *   2. le da al ⊕ → "Fotos y videos" (elige la foto en la ventana "Abrir") o "Texto",
 *   3. escribe el comentario o el texto (pegado, para acentos y emojis),
 *   4. le da enviar y revisa en una captura que ya salió.
 * El contenido de WhatsApp (WebView2) no se puede leer con UI Automation: cada
 * paso se ubica con una captura de la ventana + OCR (tesseract, español).
 * Las ventanas se manejan con lib/wa-status.ps1.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");

let busy = false;
let psFile = "";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function tmp(name) {
  return path.join(os.tmpdir(), `bpos-historia-${name}`);
}

/** PowerShell no lee dentro del .asar: el script se copia a la carpeta temporal */
function scriptPath() {
  if (psFile && fs.existsSync(psFile)) return psFile;
  psFile = path.join(os.tmpdir(), "bpos-wa-status.ps1");
  // Con BOM para que PowerShell 5 lea bien los acentos de los mensajes
  fs.writeFileSync(psFile, "﻿" + fs.readFileSync(path.join(__dirname, "wa-status.ps1"), "utf8"));
  return psFile;
}

function ps(action, opts = {}) {
  const args = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", scriptPath(), "-Action", action];
  if (opts.x !== undefined) args.push("-X", String(Math.round(opts.x)));
  if (opts.y !== undefined) args.push("-Y", String(Math.round(opts.y)));
  if (opts.arg !== undefined) args.push("-Arg", opts.arg);
  if (opts.out !== undefined) args.push("-Out", opts.out);
  return new Promise((resolve, reject) => {
    execFile("powershell.exe", args, { windowsHide: true, timeout: 30_000 }, (error, stdout) => {
      const out = String(stdout || "").trim();
      const line = out.split(/\r?\n/).pop() || "";
      if (/^ERROR:/.test(line)) return reject(new Error(line.slice(6).trim()));
      if (error) return reject(new Error(`PowerShell (${action}): ${error.message.slice(0, 160)}`));
      resolve(line);
    });
  });
}

// ------------------------------------------------------------ OCR

function tessdataDir() {
  const packaged = process.resourcesPath && path.join(process.resourcesPath, "tessdata");
  if (packaged && fs.existsSync(path.join(packaged, "spa.traineddata"))) return packaged;
  return path.join(__dirname, "..", "tessdata");
}

let worker = null;
async function getWorker() {
  if (!worker) {
    const { createWorker } = require("tesseract.js");
    worker = await createWorker("spa", 1, { langPath: tessdataDir(), gzip: false, cacheMethod: "none" });
  }
  return worker;
}
async function closeWorker() {
  const w = worker;
  worker = null;
  if (w) await w.terminate().catch(() => {});
}

/** Renglones leídos de la captura: [{ text, words: [{ text, x0, y0, x1, y1 }] }] */
async function readScreen(img) {
  const w = await getWorker();
  const { data } = await w.recognize(img, {}, { blocks: true });
  const lines = [];
  for (const b of data.blocks || [])
    for (const p of b.paragraphs || [])
      for (const l of p.lines || []) lines.push({ text: String(l.text || "").trim(), bbox: l.bbox, words: (l.words || []).map((x) => ({ text: x.text, ...x.bbox })) });
  return lines;
}

const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Centro de la primera palabra de `phrase` en el renglón que la contiene (o null) */
function findText(lines, phrase, area) {
  const target = norm(phrase);
  const first = target.split(/\s+/)[0];
  for (const l of lines) {
    if (!norm(l.text).includes(target)) continue;
    const w = l.words.find((x) => norm(x.text).includes(first)) || { x0: l.bbox.x0, y0: l.bbox.y0, x1: l.bbox.x1, y1: l.bbox.y1 };
    const c = { x: (w.x0 + w.x1) / 2, y: (w.y0 + w.y1) / 2 };
    if (area && (c.x < area.x0 || c.x > area.x1 || c.y < area.y0 || c.y > area.y1)) continue;
    return c;
  }
  return null;
}

// ------------------------------------------------------------ ventana

async function windowInfo() {
  const line = await ps("info");
  if (line === "none") return null;
  const [, x, y, w, h, dpi, iconic] = line.split(" ");
  return { x: +x, y: +y, w: +w, h: +h, scale: (+dpi || 96) / 96, iconic: iconic === "1" };
}

/** WhatsApp abierto y al frente; lo lanza si no está */
async function ensureWindow() {
  let info = await windowInfo();
  if (!info) {
    await ps("launch");
    for (let i = 0; i < 30 && !info; i++) {
      await sleep(1000);
      info = await windowInfo();
    }
    if (!info) throw new Error("No se pudo abrir WhatsApp para Windows. Ábrelo una vez con tu sesión en esta PC.");
    await sleep(4000); // que cargue los chats
  }
  // Restaurar desde minimizada o desde la bandeja a veces tarda: se reintenta
  for (let i = 0; i < 5; i++) {
    await ps("open");
    await sleep(1200);
    info = await windowInfo();
    if (info && !info.iconic && info.w >= 400) return info;
  }
  throw new Error("No se pudo poner al frente la ventana de WhatsApp.");
}

async function look(name) {
  const file = tmp(`${name}.png`);
  await ps("shot", { out: file });
  return { file, lines: await readScreen(file) };
}

/** Captura sin OCR (regresa la promesa del archivo) */
async function tmpShot(name) {
  const file = tmp(`${name}.png`);
  await ps("shot", { out: file });
  return file;
}

/** ¿La ventana es un fondo de color vivo y parejo? (editor de estado de texto) */
async function isColorEditor(fileOrPromise) {
  const file = await fileOrPromise;
  const { loadImage, createCanvas } = require("@napi-rs/canvas");
  const img = await loadImage(fs.readFileSync(file));
  const canvas = createCanvas(img.width, img.height);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(img, 0, 0);
  const points = [
    [0.2, 0.25],
    [0.8, 0.25],
    [0.2, 0.75],
    [0.8, 0.75],
    [0.5, 0.15],
  ].map(([fx, fy]) => ctx.getImageData(Math.round(img.width * fx), Math.round(img.height * fy), 1, 1).data);
  const [r0, g0, b0] = points[0];
  const vivid = Math.max(r0, g0, b0) - Math.min(r0, g0, b0) > 40 || r0 + g0 + b0 > 240;
  const even = points.every(([r, g, b]) => Math.abs(r - r0) + Math.abs(g - g0) + Math.abs(b - b0) < 30);
  return vivid && even;
}

async function click(x, y, wait = 900) {
  await ps("click", { x, y });
  await sleep(wait);
}

/** Espera a que aparezca alguno de los textos (regresa cuál y dónde) */
async function waitFor(phrases, tries = 6, name = "espera", area) {
  let last = null;
  for (let i = 0; i < tries; i++) {
    last = await look(`${name}-${i}`);
    for (const p of phrases) {
      const at = findText(last.lines, p, area);
      if (at) return { phrase: p, at, lines: last.lines };
    }
    await sleep(900);
  }
  return { phrase: null, at: null, lines: last ? last.lines : [] };
}

/** Pega un texto (acentos y emojis) por el portapapeles y deja el que había antes */
async function pasteText(text) {
  const before = tmp("clip-antes.txt");
  const file = tmp("texto.txt");
  await ps("clipget", { out: before }).catch(() => {});
  fs.writeFileSync(file, text, "utf8");
  await ps("clip", { arg: file });
  await ps("key", { arg: "paste" });
  await sleep(500);
  if (fs.existsSync(before) && fs.readFileSync(before, "utf8")) await ps("clip", { arg: before }).catch(() => {});
}

/**
 * Dónde está el botón "Descartar" del aviso "¿Quieres descartar los cambios?".
 * El OCR no siempre lee su letra rosa: se calcula desde la pregunta o desde "Cancelar".
 */
function discardButton(lines, s) {
  const direct = findText(lines, "Descartar");
  if (direct && !findText(lines, "descartar los")) return direct;
  for (const l of lines) {
    if (norm(l.text) === "descartar") return { x: (l.bbox.x0 + l.bbox.x1) / 2, y: (l.bbox.y0 + l.bbox.y1) / 2 };
  }
  const cambios = findText(lines, "cambios?");
  if (cambios && findText(lines, "descartar los")) return { x: cambios.x, y: cambios.y + 58 * s };
  const cancel = findText(lines, "Cancelar");
  if (cancel && findText(lines, "descartar los")) return { x: cancel.x, y: cancel.y - 48 * s };
  return null;
}

/** Si algo falló a la mitad: cierra el editor sin publicar */
async function cleanup(s = 1) {
  try {
    if ((await ps("closedialog").catch(() => "none")) === "closed") await sleep(1000);
    for (let i = 0; i < 2; i++) {
      await ps("key", { arg: "esc" });
      await sleep(900);
      const seen = await look(`limpiar-${i}`);
      const discard = discardButton(seen.lines, s);
      if (discard) {
        await click(discard.x, discard.y, 900);
        return;
      }
      // Sin aviso y sin editor: ya está cerrado
      if (!findText(seen.lines, "comentario") && !findText(seen.lines, "Escribe un estado") && !(await isColorEditor(seen.file))) return;
    }
  } catch {
    // lo que se pueda
  }
}

// ------------------------------------------------------------ foto

async function downloadImage(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`No se pudo bajar la foto (${response.status}).`);
  const buffer = Buffer.from(await response.arrayBuffer());
  const isJpg = buffer[0] === 0xff && buffer[1] === 0xd8;
  const isPng = buffer[0] === 0x89 && buffer[1] === 0x50;
  let out = buffer;
  let ext = isPng ? "png" : "jpg";
  if (!isJpg && !isPng) {
    // WEBP u otro: se pasa a JPG para que WhatsApp lo abra seguro
    const { loadImage, createCanvas } = require("@napi-rs/canvas");
    const img = await loadImage(buffer);
    const canvas = createCanvas(img.width, img.height);
    canvas.getContext("2d").drawImage(img, 0, 0);
    out = await canvas.encode("jpeg", 90);
    ext = "jpg";
  }
  const file = path.join(os.tmpdir(), `bpos-historia-${Date.now()}.${ext}`);
  fs.writeFileSync(file, out);
  return file;
}

// ------------------------------------------------------------ publicar

/**
 * @param {{ kind: "foto" | "texto", mediaUrl?: string, text?: string, storyId?: string }} job
 */
async function publishStory(job) {
  if (process.platform !== "win32") throw new Error("Las historias solo se publican desde Windows.");
  if (busy) throw new Error("Ya se está publicando otra historia en esta PC.");
  busy = true;
  const kind = job?.kind === "texto" ? "texto" : "foto";
  const text = String(job?.text || "").trim().slice(0, 700);
  let imageFile = "";
  let reachedEditor = false;
  let scale = 1;
  try {
    if (kind === "foto") {
      if (!job?.mediaUrl) throw new Error("La historia no tiene foto.");
      imageFile = await downloadImage(job.mediaUrl);
    } else if (!text) {
      throw new Error("La historia de texto está vacía.");
    }

    let win = await ensureWindow();
    const s = win.scale;
    scale = s;
    // Cerrar lo que esté abierto (visor de estados, menús) y entrar a Estados (3er ícono de la izquierda)
    await ps("key", { arg: "esc" });
    await sleep(400);
    await click(40 * s, 158 * s, 1200);
    let seen = await look("estados");
    let header = findText(seen.lines, "Estados", { x0: 60 * s, y0: 40 * s, x1: 460 * s, y1: 110 * s });
    if (!header) {
      // A veces el primer Esc cerró algo y el clic no entró: otra vez
      await click(40 * s, 158 * s, 1500);
      seen = await look("estados2");
      header = findText(seen.lines, "Estados", { x0: 60 * s, y0: 40 * s, x1: 460 * s, y1: 110 * s });
    }
    if (!header) throw new Error("No encontré la sección Estados en WhatsApp (¿tiene la sesión abierta?).");

    // ⊕ de Estados (arriba, a la derecha de la lista) → menú "Fotos y videos" / "Texto"
    await click(412 * s, 72 * s, 900);
    // Siempre se busca "Fotos y videos" (el OCR lee mal "Texto", que está justo debajo)
    const option = "Fotos y videos";
    let menu = await waitFor([option], 2, "menu", { x0: 300 * s, y0: 80 * s, x1: 720 * s, y1: 260 * s });
    if (!menu.at) {
      // Plan B: el + verde de "Mi estado"
      const mine = findText(seen.lines, "Mi estado");
      if (mine) {
        await click(mine.x - 50 * s, mine.y + 22 * s, 900);
        menu = await waitFor([option], 2, "menu2", { x0: 60 * s, y0: 80 * s, x1: 720 * s, y1: 400 * s });
      }
    }
    if (!menu.at) throw new Error(`No apareció el menú para crear el estado (Fotos y videos / Texto).`);
    await click(menu.at.x, kind === "foto" ? menu.at.y : menu.at.y + 36 * s, 1200);
    reachedEditor = true;

    win = (await windowInfo()) || win;
    if (kind === "foto") {
      const pathFile = tmp("ruta.txt");
      fs.writeFileSync(pathFile, imageFile, "utf8");
      await ps("file", { arg: pathFile });
      const editor = await waitFor(["Añade un comentario", "Agrega un comentario", "comentario"], 8, "vista");
      if (!editor.at) throw new Error("No se abrió la vista previa de la foto.");
      if (text) {
        await click(editor.at.x, editor.at.y, 500);
        await pasteText(text);
      }
    } else {
      // El editor de texto es toda la ventana de un color vivo (su letra clara no siempre se lee con OCR)
      let open = false;
      for (let i = 0; i < 5 && !open; i++) {
        open = await isColorEditor(tmpShot(`texto-${i}`));
        if (!open) await sleep(800);
      }
      if (!open) throw new Error("No se abrió el editor de estado de texto.");
      await pasteText(text);
    }

    // Prueba: llega hasta aquí y cierra sin publicar
    if (job?.dryRun || process.env.BPOS_HISTORIAS_PRUEBA === "1") {
      await look("prueba-lista");
      await cleanup(s);
      reachedEditor = false;
      await ps("min").catch(() => {});
      return { success: true, dryRun: true };
    }

    // Enviar (botón verde de abajo a la derecha)
    win = (await windowInfo()) || win;
    await click(win.w - 58 * s, win.h - 58 * s, 2500);

    // Revisar: el editor se cerró y volvió la lista de Estados
    let ok = false;
    for (let i = 0; i < 6 && !ok; i++) {
      const after = await look(`despues-${i}`);
      const editorOpen = findText(after.lines, "comentario") || findText(after.lines, "Escribe un estado") || findText(after.lines, "Descartar");
      ok = !editorOpen && Boolean(findText(after.lines, "Estados") || findText(after.lines, "Mi estado"));
      if (!ok) await sleep(1200);
    }
    if (!ok) throw new Error("Le di enviar pero no se cerró el editor: revisa WhatsApp en la PC.");
    reachedEditor = false;
    await ps("min").catch(() => {});
    console.log(`Historia publicada en WhatsApp (${kind})${job?.storyId ? ` · ${job.storyId}` : ""}`);
    return { success: true, publishedAt: new Date().toISOString() };
  } catch (error) {
    if (reachedEditor) await cleanup(scale);
    await ps("min").catch(() => {});
    console.error("No se pudo publicar la historia:", error.message);
    throw error;
  } finally {
    busy = false;
    await closeWorker();
    if (imageFile) fs.rm(imageFile, { force: true }, () => {});
  }
}

module.exports = { publishStory, findText, norm };
