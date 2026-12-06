"use client";
/**
 * La liga "Avisar entregado" que va al final del mensaje del repartidor
 * (bpos.com.mx/entregado/<negocio>/<código>). Al abrirla se marca el pedido
 * como entregado y la caja recibe el aviso. Pantalla negra con el logo del
 * negocio. Si la abre otra vez, solo dice que ya estaba avisado.
 *
 * Se marca con JavaScript al abrir (no al pedir la página): así la vista
 * previa que arma WhatsApp de la liga no lo marca antes de tiempo.
 */
import { use, useEffect, useState } from "react";

type State =
  | { step: "loading" }
  | { step: "ok"; already: boolean; title: string; business: { name: string; logo: string }; at: string }
  | { step: "error"; message: string };

const hour = (iso: string) => new Date(iso).toLocaleTimeString("es-MX", { hour: "numeric", minute: "2-digit" });

export default function DeliveredPage({ params }: { params: Promise<{ negocio: string; codigo: string }> }) {
  const { codigo } = use(params);
  const [state, setState] = useState<State>({ step: "loading" });

  useEffect(() => {
    let alive = true;
    const run = async (tries: number): Promise<void> => {
      try {
        const r = await fetch("/api/entregado", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "marcar", code: codigo }) });
        const b = await r.json().catch(() => ({}));
        if (!alive) return;
        if (r.ok && b.success) setState({ step: "ok", already: Boolean(b.already), title: String(b.title || ""), business: b.business || { name: "", logo: "" }, at: String(b.deliveredAt || new Date().toISOString()) });
        else if (r.status >= 500 && tries > 0) return run(tries - 1);
        else setState({ step: "error", message: b.error || "No se pudo avisar. Avísale al restaurante por WhatsApp." });
      } catch {
        if (!alive) return;
        if (tries > 0) {
          await new Promise((res) => setTimeout(res, 1500));
          return run(tries - 1);
        }
        setState({ step: "error", message: "Sin internet. Vuelve a abrir la liga cuando tengas señal." });
      }
    };
    void run(2);
    return () => {
      alive = false;
    };
  }, [codigo]);

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-black p-8 text-center text-white">
      {state.step === "loading" && <p className="text-lg text-zinc-400">Avisando…</p>}
      {state.step === "ok" && (
        <>
          {state.business.logo ? (
            // eslint-disable-next-line @next/next/no-img-element -- el logo es una imagen guardada en el negocio (data URL)
            <img src={state.business.logo} alt={state.business.name} className="mb-8 max-h-40 max-w-[70vw] object-contain" />
          ) : (
            <p className="mb-8 text-3xl font-black">{state.business.name}</p>
          )}
          <p className="text-6xl">✅</p>
          <h1 className="mt-4 text-3xl font-black">{state.already ? "Ya estaba avisado" : "¡Gracias por avisar!"}</h1>
          <p className="mt-2 text-xl text-zinc-300">
            {state.title ? `${state.title} · ` : ""}entregado{state.already ? ` a las ${hour(state.at)}` : ""}
          </p>
          <p className="mt-10 text-sm text-zinc-600">Ya puedes cerrar esta página.</p>
        </>
      )}
      {state.step === "error" && (
        <>
          <p className="text-5xl">⚠️</p>
          <p className="mt-4 max-w-sm text-lg text-zinc-300">{state.message}</p>
        </>
      )}
    </main>
  );
}
