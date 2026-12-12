"use client";
/**
 * Administrador de B-POS → Crecimiento: clics en "Powered by B-POS" (la
 * leyenda de las páginas de los negocios) y negocios nuevos. Los avisos por
 * correo llegan al correo del equipo (BPOS_AVISOS_EMAIL). /api/admin/crecimiento
 */
import { useCallback, useEffect, useState } from "react";
import { aiFetch } from "@/lib/ai/client";

type Growth = {
  clicks: { today: number; d7: number; d30: number };
  visitors: { d7: number; d30: number };
  signups: { today: number; d7: number; d30: number };
  signupsFromPowered: { d7: number; d30: number };
  sources: { source: string; label: string; clicks: number; visitors: number; signups: number }[];
  recent: { kind: string; label: string; at: string }[];
};

const when = (iso: string) => new Date(iso).toLocaleString("es-MX", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export function GrowthCard() {
  const [data, setData] = useState<Growth | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const fetchGrowth = useCallback(() => {
    aiFetch("/api/admin/crecimiento")
      .then((r) => r.json())
      .then((b) => {
        if (b.clicks) {
          setData(b as Growth);
          setError("");
        } else setError(b.error || "No se pudo leer.");
      })
      .catch(() => setError("No se pudieron leer las métricas de crecimiento."))
      .finally(() => setLoading(false));
  }, []);

  const load = () => {
    setLoading(true);
    fetchGrowth();
  };

  useEffect(() => {
    fetchGrowth();
  }, [fetchGrowth]);

  const tile = (label: string, value: number, note: string) => (
    <div className="rounded-2xl border border-zinc-800 bg-black p-4">
      <p className="text-xs font-bold text-zinc-500">{label}</p>
      <p className="mt-1 text-3xl font-black text-white">{value}</p>
      <p className="mt-1 text-xs text-zinc-500">{note}</p>
    </div>
  );

  return (
    <section className="rounded-3xl border border-zinc-800 bg-zinc-950 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-black text-white">📈 Crecimiento de B-POS</h2>
          <p className="mt-1 text-sm text-zinc-400">Clics en “Powered by B-POS · contrata ahora” de las páginas de tus clientes y negocios nuevos. Te llega un correo por cada uno.</p>
        </div>
        <button onClick={load} disabled={loading} className="rounded-xl border border-zinc-700 px-3 py-2 text-sm font-black text-zinc-200 hover:border-orange-500 disabled:opacity-50">
          {loading ? "Leyendo..." : "↻ Actualizar"}
        </button>
      </div>
      {error && <p className="mt-3 text-sm text-red-400">{error}</p>}
      {data && (
        <>
          <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
            {tile("Clics hoy", data.clicks.today, `${data.clicks.d7} en 7 días · ${data.clicks.d30} en 30`)}
            {tile("Personas distintas (30 días)", data.visitors.d30, `${data.visitors.d7} en 7 días`)}
            {tile("Negocios nuevos hoy", data.signups.today, `${data.signups.d7} en 7 días · ${data.signups.d30} en 30`)}
            {tile("Registrados por la leyenda (30 días)", data.signupsFromPowered.d30, `${data.signupsFromPowered.d7} en 7 días`)}
          </div>
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <div>
              <p className="text-sm font-black text-zinc-300">De dónde vienen (30 días)</p>
              {data.sources.length === 0 ? (
                <p className="mt-2 text-sm text-zinc-500">Todavía no hay clics.</p>
              ) : (
                <table className="mt-2 w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-zinc-500">
                      <th className="py-1 font-bold">Página</th>
                      <th className="py-1 text-right font-bold">Clics</th>
                      <th className="py-1 text-right font-bold">Personas</th>
                      <th className="py-1 text-right font-bold">Registros</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.sources.map((s) => (
                      <tr key={s.source} className="border-t border-zinc-900 text-zinc-200">
                        <td className="py-1.5">{s.label}</td>
                        <td className="py-1.5 text-right">{s.clicks}</td>
                        <td className="py-1.5 text-right">{s.visitors}</td>
                        <td className="py-1.5 text-right">{s.signups}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            <div>
              <p className="text-sm font-black text-zinc-300">Lo más reciente</p>
              {data.recent.length === 0 ? (
                <p className="mt-2 text-sm text-zinc-500">Nada todavía.</p>
              ) : (
                <ul className="mt-2 space-y-1 text-sm">
                  {data.recent.map((r, i) => (
                    <li key={i} className="flex justify-between gap-3 border-t border-zinc-900 py-1.5 text-zinc-200">
                      <span>{r.kind === "signup" ? "🎉 Registro" : "👆 Clic"} · {r.label}</span>
                      <span className="shrink-0 text-zinc-500">{when(r.at)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
