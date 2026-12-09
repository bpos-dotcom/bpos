"use client";
/**
 * Configuración → Reparto → "Formato del mensaje al repartidor": el dueño
 * escribe el mensaje con variables ({cliente}, {ubicacion_negocio}…) y ve al
 * lado cómo le llega al repartidor con un pedido de ejemplo. Se guarda en
 * los ajustes del negocio (se sincroniza a todas las cajas).
 */
import { useEffect, useRef, useState } from "react";
import { getBusinessSettings, saveBusinessSettings } from "@/lib/business-settings";
import { DEFAULT_DRIVER_TEMPLATE, DRIVER_VARIABLES } from "@/lib/driver-template";
import { driverMessage } from "@/lib/drivers";

export function DriverTemplateEditor() {
  const [draft, setDraft] = useState("");
  const [saved, setSaved] = useState("");
  const [business, setBusiness] = useState({ name: "Mi negocio", address: "" });
  const box = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const s = getBusinessSettings();
    const current = s.driverTemplate || DEFAULT_DRIVER_TEMPLATE;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- ajustes del navegador: solo después de montar
    setDraft(current);
    setSaved(current);
    setBusiness({ name: s.businessName, address: s.address });
  }, []);

  function insert(key: string) {
    const el = box.current;
    const token = `{${key}}`;
    if (!el) return setDraft((d) => d + token);
    const start = el.selectionStart ?? draft.length;
    const end = el.selectionEnd ?? draft.length;
    const next = draft.slice(0, start) + token + draft.slice(end);
    setDraft(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    });
  }

  function save(value: string) {
    // Si es igual al de B-POS se guarda vacío: así le llegan las mejoras que hagamos al formato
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
      <h2 className="text-lg font-black">📝 Formato del mensaje al repartidor</h2>
      <p className="mt-1 text-sm text-zinc-400">
        Escribe lo que quieras que diga. Toca una variable para meterla donde está el cursor. Lo que pongas entre <b className="text-zinc-200">[ corchetes ]</b> solo sale si
        sus variables tienen algo, y un renglón cuyas variables vienen vacías no se manda. Para negritas de WhatsApp usa *asteriscos*.
      </p>

      <div className="mt-4 flex flex-wrap gap-2">
        {DRIVER_VARIABLES.map((v) => (
          <button key={v.key} type="button" onClick={() => insert(v.key)} title={v.label} className="rounded-full border border-zinc-700 px-3 py-1 text-xs font-bold text-orange-300 hover:border-orange-500">
            {`{${v.key}}`}
          </button>
        ))}
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <label className="block">
          <span className="text-xs font-bold uppercase tracking-wide text-zinc-500">Formato</span>
          <textarea
            ref={box}
            value={draft}
            onChange={(e) => setDraft(e.target.value.slice(0, 3000))}
            rows={20}
            spellCheck={false}
            className="mt-1 w-full rounded-2xl border border-zinc-800 bg-black p-4 font-mono text-sm text-white"
          />
        </label>
        <div>
          <span className="text-xs font-bold uppercase tracking-wide text-zinc-500">Así le llega (pedido de ejemplo)</span>
          <pre className="mt-1 whitespace-pre-wrap rounded-2xl bg-[#005c4b] p-4 font-sans text-sm text-white">{preview}</pre>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <button onClick={() => save(draft)} disabled={!changed} className="rounded-2xl bg-orange-500 px-6 py-3 font-black text-black disabled:opacity-40">
          {changed ? "Guardar formato" : "Guardado ✓"}
        </button>
        <button
          onClick={() => {
            setDraft(DEFAULT_DRIVER_TEMPLATE);
            save(DEFAULT_DRIVER_TEMPLATE);
          }}
          className="rounded-2xl border border-zinc-700 px-5 py-3 font-bold text-zinc-300 hover:border-zinc-500"
        >
          Regresar al formato de B-POS
        </button>
      </div>
    </section>
  );
}
