"use client";
/**
 * Configuración → Reparto → "Mensaje al repartidor": editor por módulos.
 * El mensaje se arma con recuadros (módulos) que se arrastran para cambiar el
 * orden (o con las flechitas, en pantalla táctil). Dentro de cada módulo se
 * escribe a mano y los datos del pedido salen como botoncitos azules (Pedido,
 * Cliente, Ubicación…), que también se arrastran. Las negritas se ven en
 * negrita (botón N), sin asteriscos; por dentro se guarda como lo entiende
 * WhatsApp (*negrita*, {dato}) en lib/driver-template.ts. Cada módulo es uno
 * o más renglones; "Espacio" es un renglón en blanco.
 * A un lado, cómo le llega al repartidor con un pedido de ejemplo.
 */
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { getBusinessSettings, saveBusinessSettings } from "@/lib/business-settings";
import { DEFAULT_DRIVER_TEMPLATE, DRIVER_VARIABLES } from "@/lib/driver-template";
import { driverMessage } from "@/lib/drivers";

const LABEL = new Map(DRIVER_VARIABLES.map((v) => [v.key, v.label]));
const CHIP =
  "mx-0.5 inline-block cursor-grab rounded-md bg-sky-500 px-1.5 py-0.5 align-baseline text-[0.85em] font-bold leading-none text-white select-none active:cursor-grabbing";
/** Tipo de dato al arrastrar un botoncito (dentro del mensaje o desde los botones de arriba) */
const DRAG = "application/x-bpos-dato";
/** Tipo de dato al arrastrar un módulo completo */
const DRAG_MODULE = "application/x-bpos-modulo";
const ZWSP = "​";

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Formato guardado → HTML del editor (datos = botoncitos azules, *negrita* = negrita) */
function toHtml(template: string) {
  return template
    .split("\n")
    .map((line) => {
      let html = escape(line).replace(/\*([^*\n]+)\*/g, "<b>$1</b>");
      html = html.replace(/\{([a-z_]+)\}/g, (all, key: string) =>
        LABEL.has(key)
          ? `<span contenteditable="false" draggable="true" data-var="${key}" class="${CHIP}">${escape(LABEL.get(key)!)}</span>`
          : all,
      );
      return `<div>${html || "<br>"}</div>`;
    })
    .join("");
}

/** HTML del editor → formato guardado */
function toTemplate(root: HTMLElement) {
  const lines: string[] = [""];
  const push = (text: string) => (lines[lines.length - 1] += text);
  const isBold = (el: HTMLElement) => el.tagName === "B" || el.tagName === "STRONG" || Number(el.style.fontWeight) >= 600 || el.style.fontWeight === "bold";

  const walk = (node: Node, bold: boolean) => {
    if (node.nodeType === Node.TEXT_NODE) {
      push((node.textContent || "").replace(/ /g, " ").replace(/​/g, ""));
      return;
    }
    if (!(node instanceof HTMLElement)) return;
    if (node.dataset.var) {
      push(`{${node.dataset.var}}`);
      return;
    }
    if (node.tagName === "BR") {
      // El <br> que cierra un renglón (o un renglón vacío) no es otro salto
      const parent = node.parentElement;
      if (parent && parent !== root && !node.nextSibling && /^(DIV|P)$/.test(parent.tagName)) return;
      lines.push("");
      return;
    }
    const block = node.tagName === "DIV" || node.tagName === "P";
    if (block && lines[lines.length - 1] !== "") lines.push("");
    const startBold = !bold && isBold(node);
    if (startBold) {
      // WhatsApp: *negrita* pegado al texto; los espacios van por fuera
      const before = lines.length;
      const mark = lines[lines.length - 1].length;
      node.childNodes.forEach((c) => walk(c, true));
      if (lines.length === before) {
        const line = lines[lines.length - 1];
        const piece = line.slice(mark);
        const text = piece.trim();
        if (text) lines[lines.length - 1] = line.slice(0, mark) + piece.match(/^\s*/)![0] + `*${text}*` + piece.match(/\s*$/)![0];
      }
    } else {
      node.childNodes.forEach((c) => walk(c, bold));
    }
    if (block && node.nextSibling) lines.push("");
  };

  root.childNodes.forEach((c) => walk(c, false));
  // Dentro de un módulo no quedan renglones en blanco: para eso está "Espacio"
  return lines.filter((l) => l.trim() !== "").join("\n");
}

/** Vista previa como en WhatsApp: *negrita* en negrita, sin asteriscos */
function WhatsappText({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\*[^*\n]+\*)/g).map((part, i) =>
        /^\*[^*\n]+\*$/.test(part) ? <b key={i}>{part.slice(1, -1)}</b> : <span key={i}>{part}</span>,
      )}
    </>
  );
}

// ------------------------------------------------------------------ módulos
type Module = { id: string; text: string; space?: boolean };
let nextId = 0;
const newId = () => `m${++nextId}`;

/** Renglón que es título (termina en ":"), como "Ubicación del negocio:" */
const isTitle = (line: string) => /:$/.test(line.replace(/[*_~\s]+$/g, ""));

/** Formato guardado → módulos: cada renglón es un módulo; un título va junto con su renglón de abajo; renglón en blanco = Espacio */
function splitModules(template: string): Module[] {
  const lines = template.replace(/\r\n/g, "\n").split("\n");
  const out: Module[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === "") out.push({ id: newId(), text: "", space: true });
    else if (isTitle(line) && i + 1 < lines.length && lines[i + 1].trim() !== "") {
      out.push({ id: newId(), text: `${line}\n${lines[i + 1]}` });
      i++;
    } else out.push({ id: newId(), text: line });
  }
  return out;
}

/** Módulos → formato guardado (un módulo de texto vacío no cuenta) */
const joinModules = (modules: Module[]) =>
  modules
    .filter((m) => m.space || m.text.trim() !== "")
    .map((m) => (m.space ? "" : m.text))
    .join("\n")
    .replace(/\n+$/, "");

export function DriverTemplateEditor() {
  const [modules, setModules] = useState<Module[]>([]);
  const [saved, setSaved] = useState("");
  const [business, setBusiness] = useState({ name: "Mi negocio", address: "" });
  // Liga de Google Maps del negocio (la que pega el dueño)
  const [mapsUrl, setMapsUrl] = useState("");
  const [mapsSaved, setMapsSaved] = useState("");
  /** Línea naranja: dónde va a caer el módulo que arrastran */
  const [dropAt, setDropAt] = useState<number | null>(null);
  /** Módulo que se está arrastrando (se ve medio transparente) */
  const [moving, setMoving] = useState<string | null>(null);

  const list = useRef<HTMLDivElement>(null);
  const editors = useRef(new Map<string, HTMLDivElement>());
  const range = useRef<Range | null>(null);
  /** Botoncito que se está arrastrando dentro del mensaje (para moverlo, no copiarlo) */
  const draggingChip = useRef<HTMLElement | null>(null);
  const draggingModule = useRef<string | null>(null);
  /** Módulo al que hay que poner el cursor al aparecer */
  const focusNext = useRef<string | null>(null);

  function load(template: string) {
    editors.current.clear();
    setModules(splitModules(template));
  }

  useEffect(() => {
    const s = getBusinessSettings();
    const current = s.driverTemplate || DEFAULT_DRIVER_TEMPLATE;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- ajustes del navegador: solo después de montar
    load(current);
    setSaved(joinModules(splitModules(current)));
    setBusiness({ name: s.businessName, address: s.address });
    setMapsUrl(s.businessMapsUrl || "");
    setMapsSaved(s.businessMapsUrl || "");
    // Recordar dónde está el cursor para meter ahí el dato que toquen
    const remember = () => {
      const sel = window.getSelection();
      if (sel && sel.rangeCount && list.current?.contains(sel.anchorNode)) range.current = sel.getRangeAt(0).cloneRange();
    };
    document.addEventListener("selectionchange", remember);
    return () => document.removeEventListener("selectionchange", remember);
  }, []);

  /** Lee otra vez el texto de todos los módulos (después de escribir o mover un dato) */
  const syncAll = () =>
    setModules((ms) =>
      ms.map((m) => {
        const el = editors.current.get(m.id);
        return el && !m.space ? { ...m, text: toTemplate(el) } : m;
      }),
    );

  /** El módulo (cuadro de texto) que contiene ese punto del mensaje */
  const editorOf = (node: Node | null) => {
    for (const el of editors.current.values()) if (node && el.contains(node)) return el;
    return null;
  };

  /** Mete un dato donde está el cursor, o donde lo soltaron (at); sin cursor, en un módulo nuevo al final */
  function insert(key: string, at?: Range) {
    const r = at || (range.current && editorOf(range.current.startContainer) ? range.current : null);
    if (!r) {
      const id = newId();
      focusNext.current = id;
      setModules((ms) => [...ms, { id, text: `{${key}}` }]);
      return;
    }
    const el = editorOf(r.startContainer)!;
    el.focus();
    if (!at) r.deleteContents();
    const chip = document.createElement("span");
    chip.contentEditable = "false";
    chip.draggable = true;
    chip.dataset.var = key;
    chip.className = CHIP;
    chip.textContent = LABEL.get(key) || key;
    const after = document.createTextNode(ZWSP);
    r.insertNode(after);
    r.insertNode(chip);
    r.setStartAfter(after);
    r.collapse(true);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(r);
    range.current = r.cloneRange();
    syncAll();
  }

  function bold() {
    if (range.current) {
      editorOf(range.current.startContainer)?.focus();
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range.current);
    }
    document.execCommand("bold");
    syncAll();
  }

  function addModule(space: boolean) {
    const id = newId();
    if (!space) focusNext.current = id;
    setModules((ms) => [...ms, { id, text: "", space }]);
  }

  const removeModule = (id: string) => {
    editors.current.delete(id);
    setModules((ms) => ms.filter((m) => m.id !== id));
  };

  function moveModule(id: string, to: number) {
    setModules((ms) => {
      const from = ms.findIndex((m) => m.id === id);
      if (from < 0) return ms;
      const copy = [...ms];
      const [m] = copy.splice(from, 1);
      copy.splice(to > from ? to - 1 : to, 0, m);
      return copy;
    });
  }

  // ------------------------------------------------- arrastrar datos (botoncitos azules)
  function dragChipStart(e: React.DragEvent) {
    const chip = (e.target as HTMLElement).closest?.("[data-var]") as HTMLElement | null;
    if (!chip) return;
    e.stopPropagation();
    draggingChip.current = chip;
    e.dataTransfer.setData(DRAG, chip.dataset.var || "");
    e.dataTransfer.effectAllowed = "move";
  }

  function dropChip(e: React.DragEvent) {
    const key = e.dataTransfer.getData(DRAG);
    const source = draggingChip.current;
    draggingChip.current = null;
    if (!key) return;
    e.preventDefault();
    e.stopPropagation();
    // Dónde lo soltaron (Chrome/Edge/Brave: caretRangeFromPoint; Firefox: caretPositionFromPoint)
    const doc = document as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null };
    let at: Range | null = document.caretRangeFromPoint?.(e.clientX, e.clientY) ?? null;
    if (!at && doc.caretPositionFromPoint) {
      const p = doc.caretPositionFromPoint(e.clientX, e.clientY);
      if (p) {
        at = document.createRange();
        at.setStart(p.offsetNode, p.offset);
        at.collapse(true);
      }
    }
    if (!at || !editorOf(at.startContainer)) {
      // Fuera del texto: al final del módulo donde lo soltaron
      const el = editorOf(e.target as Node) || (e.currentTarget.querySelector("[data-editor]") as HTMLDivElement | null);
      if (!el) return;
      at = document.createRange();
      at.selectNodeContents(el.lastElementChild || el);
      at.collapse(false);
    }
    if (source) {
      if (source.contains(at.startContainer)) return;
      // Mover: se quita de donde estaba (con su espacio invisible)
      const next = source.nextSibling;
      if (next?.nodeType === Node.TEXT_NODE && next.textContent === ZWSP) next.remove();
      source.remove();
    }
    insert(key, at);
  }

  // ------------------------------------------------- arrastrar módulos
  function overModule(e: React.DragEvent<HTMLDivElement>, index: number) {
    const types = e.dataTransfer.types;
    if (types.includes(DRAG)) {
      e.preventDefault();
      e.dataTransfer.dropEffect = draggingChip.current ? "move" : "copy";
      return;
    }
    if (!types.includes(DRAG_MODULE)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const box = e.currentTarget.getBoundingClientRect();
    setDropAt(e.clientY < box.top + box.height / 2 ? index : index + 1);
  }

  function dropOnModule(e: React.DragEvent<HTMLDivElement>) {
    if (e.dataTransfer.types.includes(DRAG)) return dropChip(e);
    e.preventDefault();
    const id = draggingModule.current;
    if (id && dropAt !== null) moveModule(id, dropAt);
    draggingModule.current = null;
    setMoving(null);
    setDropAt(null);
  }

  const template = joinModules(modules);
  const changed = template !== saved;

  function save(value: string) {
    // Igual al de B-POS = se guarda vacío: así le llegan las mejoras que hagamos al formato
    saveBusinessSettings({ driverTemplate: value.trim() === DEFAULT_DRIVER_TEMPLATE.trim() ? "" : value });
    setSaved(value);
  }

  const mapsClean = mapsUrl.trim();
  const mapsInvalid = mapsClean !== "" && !/^https:\/\/\S+$/i.test(mapsClean);
  const mapsChanged = mapsClean !== mapsSaved;

  function saveMaps() {
    if (mapsInvalid || !mapsChanged) return;
    const s = saveBusinessSettings({ businessMapsUrl: mapsClean });
    setMapsSaved(s.businessMapsUrl || "");
    setMapsUrl(s.businessMapsUrl || "");
  }

  const preview = driverMessage({
    template,
    title: "Pedido #000123",
    businessName: business.name,
    businessAddress: business.address || "Calle Ejemplo 123, Centro",
    businessMapsUrl: /^https:\/\/\S+$/i.test(mapsClean) ? mapsClean : "",
    customer: { name: "Jorge Sifuentes", phone: "6181234567", address: "Av. Juárez 45, Col. Centro", reference: "Portón negro", mapsUrl: "https://maps.app.goo.gl/ejemplo" },
    lines: [
      { quantity: 1, name: "Combon Original", detail: "Mango Habanero · Dr Pepper" },
      { quantity: 2, name: "Hamburguesa Mexicana" },
    ],
    total: 350,
    payment: { paid: false, method: "Efectivo", amount: 350, cashWith: 500 },
    note: "Tocar el timbre",
    deliveredUrl: "https://www.bpos.com.mx/entregado/negocio/000123-abcdef",
  });

  return (
    <section className="rounded-3xl border border-zinc-800 bg-zinc-950 p-6">
      <h2 className="text-lg font-black">📝 Mensaje al repartidor</h2>
      <p className="mt-1 text-sm text-zinc-400">
        El mensaje está hecho de <b className="text-zinc-200">módulos</b>: agárralos de la manita <b className="text-zinc-200">⠿</b> y arrástralos para cambiar el orden
        (o usa las flechitas). Dentro de cada módulo escribe lo que quieras. Los datos del pedido (en azul) se cambian solos por los de cada pedido: arrástralos o toca
        uno para meterlo donde está el cursor. Si un dato no viene (por ejemplo, el pedido no trae nota), ese renglón no se manda.
      </p>

      {/* Dónde está el negocio: la liga que le llega al repartidor */}
      <div className="mt-4 rounded-2xl border border-zinc-800 bg-black p-4">
        <p className="font-black">📍 Ubicación de tu negocio</p>
        <p className="mt-1 text-sm text-zinc-400">
          Pega la liga de Google Maps de tu negocio (en Google Maps busca tu negocio → <b>Compartir</b> → <b>Copiar vínculo</b>). Si la dejas vacía, se busca por tu dirección:{" "}
          <span className="text-zinc-200">{business.address || "sin dirección"}</span> (
          <Link href="/configuracion/empresa" className="text-orange-400 underline">
            cambiar dirección
          </Link>
          ).
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <input
            value={mapsUrl}
            onChange={(e) => setMapsUrl(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && saveMaps()}
            placeholder="https://maps.app.goo.gl/…"
            inputMode="url"
            className={`min-w-0 flex-1 rounded-xl border bg-zinc-950 px-4 py-3 text-white ${mapsInvalid ? "border-red-500" : "border-zinc-700"}`}
          />
          <button onClick={saveMaps} disabled={!mapsChanged || mapsInvalid} className="rounded-xl bg-orange-500 px-5 py-3 font-black text-black disabled:opacity-40">
            {mapsChanged ? "Guardar liga" : "Guardada ✓"}
          </button>
          {mapsSaved && (
            <a href={mapsSaved} target="_blank" rel="noopener noreferrer" className="rounded-xl border border-zinc-700 px-4 py-3 font-bold text-zinc-300 hover:border-zinc-500">
              Probar liga ↗
            </a>
          )}
        </div>
        {mapsInvalid && <p className="mt-2 text-sm font-bold text-red-300">Pega una liga que empiece con https://</p>}
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        {DRIVER_VARIABLES.map((v) => (
          <button
            key={v.key}
            type="button"
            draggable
            onMouseDown={(e) => e.preventDefault()}
            onDragStart={(e) => {
              draggingChip.current = null;
              e.dataTransfer.setData(DRAG, v.key);
              e.dataTransfer.effectAllowed = "copy";
            }}
            onClick={() => insert(v.key)}
            title={`${v.hint}. Tócalo o arrástralo al mensaje.`}
            className="cursor-grab rounded-full bg-sky-500/15 px-3 py-1.5 text-sm font-bold text-sky-300 hover:bg-sky-500/30 active:cursor-grabbing"
          >
            + {v.label}
          </button>
        ))}
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={bold}
          title="Selecciona texto y tócalo para ponerlo en negrita"
          className="rounded-full border border-zinc-600 px-3 py-1.5 text-sm font-black text-white hover:border-white"
        >
          <b>N</b> Negrita
        </button>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <div>
          <span className="text-xs font-bold uppercase tracking-wide text-zinc-500">Tu mensaje</span>
          <div ref={list} className="mt-1 space-y-1.5 rounded-2xl border border-zinc-800 bg-black p-3" onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDropAt(null)}>
            {modules.map((m, i) => (
              <div key={m.id}>
                {dropAt === i && <div className="mb-1.5 h-1 rounded-full bg-orange-500" />}
                <div
                  onDragOver={(e) => overModule(e, i)}
                  onDrop={dropOnModule}
                  className={`group flex items-stretch gap-1 rounded-xl border bg-zinc-950 ${
                    m.space ? "border-dashed border-zinc-800" : "border-zinc-700/70"
                  } ${moving === m.id ? "opacity-40" : ""}`}
                >
                  <span
                    draggable
                    onDragStart={(e) => {
                      draggingModule.current = m.id;
                      setMoving(m.id);
                      e.dataTransfer.setData(DRAG_MODULE, m.id);
                      e.dataTransfer.effectAllowed = "move";
                      const card = e.currentTarget.parentElement;
                      if (card) e.dataTransfer.setDragImage(card, 20, 20);
                    }}
                    onDragEnd={() => {
                      draggingModule.current = null;
                      setMoving(null);
                      setDropAt(null);
                    }}
                    title="Arrastra para mover este módulo"
                    className="flex cursor-grab select-none items-center rounded-l-xl px-2 text-lg text-zinc-500 hover:bg-zinc-800 hover:text-white active:cursor-grabbing"
                  >
                    ⠿
                  </span>
                  {m.space ? (
                    <div className="flex-1 py-1.5 text-xs font-bold uppercase tracking-wide text-zinc-600">Espacio en blanco</div>
                  ) : (
                    <div
                      data-editor
                      ref={(el) => {
                        if (!el) return;
                        if (!editors.current.has(m.id) || editors.current.get(m.id) !== el) {
                          editors.current.set(m.id, el);
                          el.innerHTML = toHtml(m.text);
                          if (focusNext.current === m.id) {
                            focusNext.current = null;
                            el.focus();
                            const r = document.createRange();
                            r.selectNodeContents(el);
                            r.collapse(false);
                            window.getSelection()?.removeAllRanges();
                            window.getSelection()?.addRange(r);
                          }
                        }
                      }}
                      contentEditable
                      suppressContentEditableWarning
                      onInput={syncAll}
                      onDragStart={dragChipStart}
                      onDragEnd={() => (draggingChip.current = null)}
                      onPaste={(e) => {
                        // Pegar solo texto (sin colores ni letras raras de otras páginas)
                        e.preventDefault();
                        document.execCommand("insertText", false, e.clipboardData.getData("text/plain"));
                      }}
                      className="min-h-[2.25rem] flex-1 whitespace-pre-wrap break-words py-1.5 pr-1 text-base leading-relaxed text-white outline-none"
                    />
                  )}
                  <div className="flex shrink-0 items-center gap-0.5 pr-1 opacity-60 group-focus-within:opacity-100 group-hover:opacity-100">
                    <button type="button" disabled={i === 0} onClick={() => moveModule(m.id, i - 1)} title="Subir" className="rounded-lg px-1.5 py-1 text-zinc-400 hover:bg-zinc-800 hover:text-white disabled:opacity-20">
                      ▲
                    </button>
                    <button type="button" disabled={i === modules.length - 1} onClick={() => moveModule(m.id, i + 2)} title="Bajar" className="rounded-lg px-1.5 py-1 text-zinc-400 hover:bg-zinc-800 hover:text-white disabled:opacity-20">
                      ▼
                    </button>
                    <button type="button" onClick={() => removeModule(m.id)} title="Quitar este módulo" className="rounded-lg px-1.5 py-1 text-zinc-400 hover:bg-red-950 hover:text-red-300">
                      ✕
                    </button>
                  </div>
                </div>
              </div>
            ))}
            {dropAt === modules.length && <div className="h-1 rounded-full bg-orange-500" />}
            <div className="flex flex-wrap gap-2 pt-1.5">
              <button type="button" onClick={() => addModule(false)} className="rounded-xl border border-dashed border-zinc-600 px-3 py-2 text-sm font-bold text-zinc-300 hover:border-orange-500 hover:text-white">
                + Módulo de texto
              </button>
              <button type="button" onClick={() => addModule(true)} className="rounded-xl border border-dashed border-zinc-700 px-3 py-2 text-sm font-bold text-zinc-400 hover:border-zinc-500 hover:text-white">
                + Espacio en blanco
              </button>
            </div>
          </div>
        </div>
        <div>
          <span className="text-xs font-bold uppercase tracking-wide text-zinc-500">Así le llega (pedido de ejemplo)</span>
          <p className="mt-1 whitespace-pre-wrap break-words rounded-2xl bg-[#005c4b] p-4 text-sm leading-relaxed text-white">
            <WhatsappText text={preview} />
          </p>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <button onClick={() => save(template)} disabled={!changed} className="rounded-2xl bg-orange-500 px-6 py-3 font-black text-black disabled:opacity-40">
          {changed ? "Guardar mensaje" : "Guardado ✓"}
        </button>
        <button
          onClick={() => {
            load(DEFAULT_DRIVER_TEMPLATE);
            save(DEFAULT_DRIVER_TEMPLATE);
          }}
          className="rounded-2xl border border-zinc-700 px-5 py-3 font-bold text-zinc-300 hover:border-zinc-500"
        >
          Regresar al mensaje de B-POS
        </button>
      </div>
    </section>
  );
}
