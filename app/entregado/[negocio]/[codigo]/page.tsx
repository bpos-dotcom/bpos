"use client";
/**
 * La liga "Avisar entregado" que va al final del mensaje del repartidor
 * (bpos.com.mx/entregado/<negocio>/<código>). Al abrirla pregunta "¿Seguro
 * que ya quedó entregado?" (esto avisa al negocio y al cliente) con Sí, No y
 * "Quiero ver la ubicación de entrega" (Google Maps de la entrega). Con Sí se
 * marca el pedido como entregado y la caja recibe el aviso. Pantalla negra con
 * el logo del negocio. Si la abre otra vez, solo dice que ya estaba avisado.
 *
 * Se marca con JavaScript y solo al picarle Sí: así ni la vista previa que
 * arma WhatsApp ni abrirla por error lo marcan antes de tiempo.
 */
import { use, useCallback, useEffect, useState } from "react";

type Brand = { name: string; logo: string };
type State =
  | { step: "loading" }
  | { step: "ask"; title: string; business: Brand; dest: string }
  | { step: "sending"; title: string; business: Brand; dest: string }
  | { step: "no"; title: string; business: Brand; dest: string }
  | { step: "ok"; already: boolean; title: string; business: Brand; at: string }
  | { step: "error"; message: string };

const hour = (iso: string) => new Date(iso).toLocaleTimeString("es-MX", { hour: "numeric", minute: "2-digit" });

type Reply = { ok: boolean; status: number; body: Record<string, unknown> };

async function call(action: "ver" | "marcar", code: string, tries = 2): Promise<Reply> {
  try {
    const r = await fetch("/api/entregado", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, code }) });
    const body = (await r.json().catch(() => ({}))) as Record<string, unknown>;
    if (r.status >= 500 && tries > 0) return call(action, code, tries - 1);
    return { ok: r.ok && Boolean(body.success), status: r.status, body };
  } catch {
    if (tries > 0) {
      await new Promise((res) => setTimeout(res, 1500));
      return call(action, code, tries - 1);
    }
    return { ok: false, status: 0, body: { error: "Sin internet. Vuelve a abrir la liga cuando tengas señal." } };
  }
}

const brandOf = (b: Record<string, unknown>): Brand => (b.business as Brand) || { name: "", logo: "" };
const failMessage = (b: Record<string, unknown>) => String(b.error || "No se pudo avisar. Avísale al restaurante por WhatsApp.");

function Logo({ business }: { business: Brand }) {
  return business.logo ? (
    // eslint-disable-next-line @next/next/no-img-element -- el logo es una imagen guardada en el negocio (data URL)
    <img src={business.logo} alt={business.name} className="mb-8 max-h-40 max-w-[70vw] object-contain" />
  ) : (
    <p className="mb-8 text-3xl font-black">{business.name}</p>
  );
}

export default function DeliveredPage({ params }: { params: Promise<{ negocio: string; codigo: string }> }) {
  const { codigo } = use(params);
  const [state, setState] = useState<State>({ step: "loading" });

  useEffect(() => {
    let alive = true;
    void call("ver", codigo).then(({ ok, body }) => {
      if (!alive) return;
      const title = String(body.title || "");
      if (!ok) setState({ step: "error", message: failMessage(body) });
      else if (body.already) setState({ step: "ok", already: true, title, business: brandOf(body), at: String(body.deliveredAt || "") });
      else setState({ step: "ask", title, business: brandOf(body), dest: String(body.dest || "") });
    });
    return () => {
      alive = false;
    };
  }, [codigo]);

  const confirm = useCallback(async () => {
    if (state.step !== "ask" && state.step !== "no") return;
    const { title, business, dest } = state;
    setState({ step: "sending", title, business, dest });
    const { ok, body } = await call("marcar", codigo);
    if (ok) setState({ step: "ok", already: Boolean(body.already), title, business: brandOf(body), at: String(body.deliveredAt || new Date().toISOString()) });
    else setState({ step: "error", message: failMessage(body) });
  }, [codigo, state]);

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-black p-8 text-center text-white">
      {state.step === "loading" && <p className="text-lg text-zinc-400">Cargando…</p>}

      {(state.step === "ask" || state.step === "sending" || state.step === "no") && (
        <>
          <Logo business={state.business} />
          {state.title && <p className="text-lg font-bold text-zinc-400">{state.title}</p>}
          {state.step === "no" ? (
            <>
              <p className="mt-2 text-5xl">🛵</p>
              <h1 className="mt-4 text-2xl font-black">No se avisó nada</h1>
              <p className="mt-2 max-w-sm text-zinc-300">Cuando entregues, abre otra vez la liga del pedido o pícale aquí.</p>
            </>
          ) : (
            <>
              <h1 className="mt-2 text-3xl font-black">¿Seguro que ya quedó el pedido entregado?</h1>
              <p className="mt-2 text-zinc-400">(Esto avisará al negocio y al cliente)</p>
            </>
          )}
          <div className="mt-8 grid w-full max-w-sm gap-3">
            <button
              type="button"
              onClick={() => void confirm()}
              disabled={state.step === "sending"}
              className="rounded-2xl bg-green-500 py-4 text-xl font-black text-black transition hover:bg-green-400 disabled:opacity-60"
            >
              {state.step === "sending" ? "Avisando…" : state.step === "no" ? "Ya entregué" : "Sí, ya lo entregué"}
            </button>
            {state.step !== "no" && (
              <button
                type="button"
                onClick={() => state.step === "ask" && setState({ ...state, step: "no" })}
                disabled={state.step === "sending"}
                className="rounded-2xl border-2 border-zinc-600 py-4 text-xl font-black text-white transition hover:bg-zinc-900 disabled:opacity-60"
              >
                No, todavía no
              </button>
            )}
            {state.dest && (
              <a href={state.dest} target="_blank" rel="noopener noreferrer" className="rounded-2xl bg-orange-500 py-4 text-lg font-black text-black transition hover:bg-orange-400">
                📍 Quiero ver la ubicación de entrega
              </a>
            )}
          </div>
        </>
      )}

      {state.step === "ok" && (
        <>
          <Logo business={state.business} />
          <p className="text-6xl">✅</p>
          <h1 className="mt-4 text-3xl font-black">{state.already ? "Ya estaba avisado" : "¡Gracias por avisar!"}</h1>
          <p className="mt-2 text-xl text-zinc-300">
            {state.title ? `${state.title} · ` : ""}entregado{state.already && state.at ? ` a las ${hour(state.at)}` : ""}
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
