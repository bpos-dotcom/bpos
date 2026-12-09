"use client";
/**
 * Configuración → Reparto → "Mensaje al repartidor": editor fácil. El dueño
 * escribe a mano y con botones mete los datos del pedido (salen como
 * botoncitos azules dentro del mensaje: Pedido, Cliente, Ubicación…). Las
 * negritas se ven en negrita (botón N), sin asteriscos; por dentro se guarda
 * como lo entiende WhatsApp (*negrita*, {dato}) en lib/driver-template.ts.
 * A un lado, cómo le llega al repartidor con un pedido de ejemplo.
 */
import { useEffect, useRef, useState } from "react";
import { getBusinessSettings, saveBusinessSettings } from "@/lib/business-settings";
import { DEFAULT_DRIVER_TEMPLATE, DRIVER_VARIABLES } from "@/lib/driver-template";
import { driverMessage } from "@/lib/drivers";

const LABEL = new Map(DRIVER_VARIABLES.map((v) => [v.key, v.label]));
const CHIP = "mx-0.5 inline-block rounded-md bg-sky-500 px-1.5 py-0.5 align-baseline text-[0.85em] font-bold leading-none text-white select-none";

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Formato guardado → HTML del editor (datos = botoncitos azules, *negrita* = negrita) */
function toHtml(template: string) {
  return template
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => {
      let html = escape(line).replace(/\*([^*\n]+)\*/g, "<b>$1</b>");
      html = html.replace(/\{([a-z_]+)\}/g, (all, key: string) =>
        LABEL.has(key) ? `<span contenteditable="false" data-var="${key}" class="${CHIP}">${escape(LABEL.get(key)!)}</span>` : all,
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
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").replace(/\n+$/, "");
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

export function DriverTemplateEditor() {
  const editor = useRef<HTMLDivElement>(null);
  const range = useRef<Range | null>(null);
  const [draft, setDraft] = useState("");
  const [saved, setSaved] = useState("");
  const [business, setBusiness] = useState({ name: "Mi negocio", address: "" });

  function load(template: string) {
    if (editor.current) editor.current.innerHTML = toHtml(template);
    setDraft(template);
  }

  useEffect(() => {
    const s = getBusinessSettings();
    const current = s.driverTemplate || DEFAULT_DRIVER_TEMPLATE;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- ajustes del navegador: solo después de montar
    load(current);
    setSaved(current);
    setBusiness({ name: s.businessName, address: s.address });
    // Recordar dónde está el cursor para meter ahí el dato que toquen
    const remember = () => {
      const sel = window.getSelection();
      if (sel && sel.rangeCount && editor.current?.contains(sel.anchorNode)) range.current = sel.getRangeAt(0).cloneRange();
    };
    document.addEventListener("selectionchange", remember);
    return () => document.removeEventListener("selectionchange", remember);
  }, []);

  const sync = () => editor.current && setDraft(toTemplate(editor.current));

  function insert(key: string) {
    const el = editor.current;
    if (!el) return;
    el.focus();
    const sel = window.getSelection();
    let r = range.current && el.contains(range.current.startContainer) ? range.current : null;
    if (!r) {
      r = document.createRange();
      r.selectNodeContents(el);
      r.collapse(false);
    }
    r.deleteContents();
    const chip = document.createElement("span");
    chip.contentEditable = "false";
    chip.dataset.var = key;
    chip.className = CHIP;
    chip.textContent = LABEL.get(key) || key;
    const after = document.createTextNode("​");
    r.insertNode(after);
    r.insertNode(chip);
    r.setStartAfter(after);
    r.collapse(true);
    sel?.removeAllRanges();
    sel?.addRange(r);
    range.current = r.cloneRange();
    sync();
  }

  function bold() {
    editor.current?.focus();
    if (range.current) {
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range.current);
    }
    document.execCommand("bold");
    sync();
  }

  function save(value: string) {
    // Igual al de B-POS = se guarda vacío: así le llegan las mejoras que hagamos al formato
    saveBusinessSettings({ driverTemplate: value.trim() === DEFAULT_DRIVER_TEMPLATE.trim() ? "" : value });
    setSaved(value);
  }

  const preview = driverMessage({
    template: draft,
    title: "Pedido #000123",
    businessName: business.name,
    businessAddress: business.address || "Calle Ejemplo 123, Centro",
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

  const changed = draft !== saved;

  return (
    <section className="rounded-3xl border border-zinc-800 bg-zinc-950 p-6">
      <h2 className="text-lg font-black">📝 Mensaje al repartidor</h2>
      <p className="mt-1 text-sm text-zinc-400">
        Escribe lo que quieras que diga. Para poner un dato del pedido, deja el cursor donde va y toca su botón: aparece en azul y se cambia solo por el dato de cada pedido.
        Si un dato no viene (por ejemplo, el pedido no trae nota), ese renglón no se manda.
      </p>

      <div className="mt-4 flex flex-wrap gap-2">
        {DRIVER_VARIABLES.map((v) => (
          <button
            key={v.key}
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => insert(v.key)}
            title={v.hint}
            className="rounded-full bg-sky-500/15 px-3 py-1.5 text-sm font-bold text-sky-300 hover:bg-sky-500/30"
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
          <div
            ref={editor}
            contentEditable
            suppressContentEditableWarning
            onInput={sync}
            onPaste={(e) => {
              // Pegar solo texto (sin colores ni letras raras de otras páginas)
              e.preventDefault();
              document.execCommand("insertText", false, e.clipboardData.getData("text/plain"));
            }}
            className="mt-1 min-h-[24rem] whitespace-pre-wrap break-words rounded-2xl border border-zinc-800 bg-black p-4 text-base leading-relaxed text-white outline-none focus:border-orange-500"
          />
        </div>
        <div>
          <span className="text-xs font-bold uppercase tracking-wide text-zinc-500">Así le llega (pedido de ejemplo)</span>
          <p className="mt-1 whitespace-pre-wrap break-words rounded-2xl bg-[#005c4b] p-4 text-sm leading-relaxed text-white">
            <WhatsappText text={preview} />
          </p>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <button onClick={() => save(draft)} disabled={!changed} className="rounded-2xl bg-orange-500 px-6 py-3 font-black text-black disabled:opacity-40">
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
