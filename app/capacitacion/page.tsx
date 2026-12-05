"use client";
/**
 * Capel (Capacitación en línea), 5 dic 2026: el dueño da de alta estaciones,
 * sube los videos de cada una, imprime el QR que va pegado en la estación,
 * elige los colores de la página y ve el avance de cada empleado.
 * El empleado los ve en /capel/<negocio>/<estación> (solo desde el Wi-Fi del restaurante).
 */
import QRCode from "qrcode";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppShell } from "@/components/layout/AppShell";
import { ask, askText, notify } from "@/components/layout/Dialogs";
import { loadCloudAccount } from "@/lib/cloud/account";
import {
  DEFAULT_CAPEL_THEME,
  capelAdmin,
  capelPreview,
  fmtDuration,
  fmtSize,
  progressTable,
  stationUrl,
  uploadCapelVideo,
  type CapelAdmin,
  type CapelStation,
  type CapelTheme,
  type CapelVideo,
} from "@/lib/capel";

const card = "rounded-3xl border border-zinc-800 bg-zinc-950 p-5";
const input = "w-full rounded-2xl border border-zinc-800 bg-black px-4 py-3 text-white placeholder:text-zinc-600";
const btn = "rounded-2xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm font-black text-zinc-200 hover:bg-zinc-800 disabled:opacity-50";
const btnMain = "rounded-2xl bg-orange-500 px-4 py-2 text-sm font-black text-black hover:bg-orange-400 disabled:opacity-50";

type Tab = "estaciones" | "avance" | "apariencia" | "seguridad";
const TABS: [Tab, string][] = [
  ["estaciones", "🎬 Estaciones y videos"],
  ["avance", "📊 Avance del personal"],
  ["apariencia", "🎨 Apariencia"],
  ["seguridad", "🔒 Seguridad"],
];

const esc = (v: string) => v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Hoja para imprimir y pegar en la estación */
async function printQr(state: CapelAdmin, station: CapelStation) {
  const url = stationUrl(window.location.origin, state.settings.slug, station.slug);
  const qr = await QRCode.toDataURL(url, { margin: 1, width: 900, errorCorrectionLevel: "M" });
  const w = window.open("", "_blank", "width=800,height=1000");
  if (!w) {
    notify("Tu navegador bloqueó la ventana. Permite ventanas emergentes para imprimir el QR.", "error");
    return;
  }
  const logo = state.business.logo ? `<img class="logo" src="${esc(state.business.logo)}" alt="">` : "";
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>QR ${esc(station.name)}</title><style>
    body{font-family:Arial,Helvetica,sans-serif;text-align:center;margin:0;padding:28px;color:#000}
    .logo{max-height:110px;max-width:60%;object-fit:contain}
    h1{font-size:44px;margin:14px 0 4px} h2{font-size:22px;margin:0;color:#444;font-weight:normal}
    .qr{width:72%;max-width:520px;margin:22px auto 10px;display:block}
    p{font-size:20px;margin:6px 0} .small{font-size:13px;color:#555;word-break:break-all}
    @media print{button{display:none}}
  </style></head><body>
    ${logo}
    <h2>${esc(state.settings.title || "Capacitación en línea")}</h2>
    <h1>${esc(station.name)}</h1>
    <img class="qr" src="${qr}" alt="QR">
    <p><b>Escanea con tu celular</b> conectado al Wi-Fi del restaurante</p>
    <p>y entra con tu PIN de B-POS.</p>
    <p class="small">${esc(url)}</p>
    <button onclick="print()" style="margin-top:18px;font-size:18px;padding:10px 24px">Imprimir</button>
  </body></html>`);
  w.document.close();
  setTimeout(() => w.print(), 600);
}

export default function CapacitacionPage() {
  const [businessId, setBusinessId] = useState("");
  const [state, setState] = useState<CapelAdmin | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<Tab>("estaciones");
  const [busy, setBusy] = useState("");
  const [uploads, setUploads] = useState<Record<string, number>>({});
  const [preview, setPreview] = useState<{ title: string; src: string } | null>(null);
  const cancels = useRef<Record<string, { cancelled: boolean }>>({});

  const load = useCallback(async () => {
    try {
      const acc = await loadCloudAccount();
      if (acc.status !== "ready") {
        setError("Capel necesita B-POS en la nube: entra con tu cuenta.");
        return;
      }
      setBusinessId(acc.businessId);
      setState(await capelAdmin("", undefined, acc.businessId));
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo cargar Capel.");
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);

  const run = async (key: string, fn: () => Promise<CapelAdmin | void>, done?: string) => {
    setBusy(key);
    try {
      const next = await fn();
      if (next) setState(next);
      if (done) notify(done);
      return next;
    } catch (e) {
      notify(e instanceof Error ? e.message : "No se pudo.", "error");
    } finally {
      setBusy("");
    }
  };

  const upload = async (video: { id: string; title: string }, file: File) => {
    const signal = { cancelled: false };
    cancels.current[video.id] = signal;
    setUploads((u) => ({ ...u, [video.id]: 0 }));
    try {
      const { state: next, playable } = await uploadCapelVideo(businessId, video.id, file, (r) => setUploads((u) => ({ ...u, [video.id]: r })), signal);
      setState(next);
      notify(`Listo: se subió "${video.title}".`);
      if (!playable)
        notify("Este navegador no pudo leer el video. Si lo grabaste con iPhone, en Ajustes → Cámara → Formatos elige \"Más compatible\" y vuelve a grabarlo, para que se vea en cualquier celular.", "error");
    } catch (e) {
      notify(e instanceof Error ? e.message : "No se pudo subir el video.", "error");
      await load();
    } finally {
      delete cancels.current[video.id];
      setUploads((u) => {
        const next = { ...u };
        delete next[video.id];
        return next;
      });
    }
  };

  const addStation = async () => {
    const name = await askText("¿Cómo se llama la estación? (ej. Plancha, Freidora, Caja, Armado)", { placeholder: "Plancha" });
    if (!name?.trim()) return;
    await run("station", () => capelAdmin("/station", { b: businessId, name }), "Estación creada.");
  };

  const table = useMemo(() => (state ? progressTable(state) : []), [state]);

  return (
    <AppShell title="Capel (Capacitación en línea)" subtitle="Videos de capacitación por estación, con QR, PIN del empleado y su avance.">
      {error && <div className="mb-4 rounded-2xl border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-200">{error}</div>}
      {!state && !error && <p className="text-zinc-400">Cargando…</p>}
      {state && (
        <div className="max-w-5xl space-y-5">
          <div className="flex flex-wrap gap-2">
            {TABS.map(([key, label]) => (
              <button key={key} onClick={() => setTab(key)} className={`rounded-2xl px-4 py-2 text-sm font-black ${tab === key ? "bg-orange-500 text-black" : "border border-zinc-800 bg-zinc-950 text-zinc-300"}`}>
                {label}
              </button>
            ))}
          </div>

          {tab === "estaciones" && (
            <>
              <section className={card}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <h2 className="text-lg font-black">Estaciones</h2>
                    <p className="mt-1 text-sm text-zinc-400">
                      Cada estación tiene su QR. Pégalo en la estación: el empleado lo escanea con su celular conectado al Wi-Fi del restaurante, entra con su PIN y ve los videos.
                    </p>
                  </div>
                  <button className={btnMain} disabled={Boolean(busy)} onClick={() => void addStation()}>
                    + Nueva estación
                  </button>
                </div>
                {state.networks.length === 0 && (
                  <p className="mt-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-200">
                    ⚠️ Todavía no hay una red del restaurante: nadie podrá abrir los videos. Ve a la pestaña Seguridad.
                  </p>
                )}
              </section>
              {state.stations.length === 0 && <p className="text-sm text-zinc-500">Crea tu primera estación (Plancha, Freidora, Caja…) y súbele sus videos.</p>}
              {state.stations.map((s, i) => (
                <StationCard
                  key={s.id}
                  state={state}
                  station={s}
                  first={i === 0}
                  last={i === state.stations.length - 1}
                  busy={busy}
                  uploads={uploads}
                  businessId={businessId}
                  run={run}
                  upload={upload}
                  cancel={(id) => {
                    if (cancels.current[id]) cancels.current[id].cancelled = true;
                  }}
                  onPreview={async (v) => {
                    try {
                      setPreview({ title: v.title, src: await capelPreview(businessId, v.id) });
                    } catch (e) {
                      notify(e instanceof Error ? e.message : "No se pudo abrir el video.", "error");
                    }
                  }}
                />
              ))}
            </>
          )}

          {tab === "avance" && (
            <section className={card}>
              <h2 className="text-lg font-black">Avance del personal</h2>
              <p className="mt-1 text-sm text-zinc-400">Un video cuenta como visto cuando lo reproducen casi completo (90 %), sin adelantarlo.</p>
              {table.length === 0 ? (
                <p className="mt-4 text-sm text-zinc-500">Todavía nadie ha visto videos.</p>
              ) : (
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full min-w-[560px] text-sm">
                    <thead>
                      <tr className="text-left text-xs uppercase tracking-wide text-zinc-500">
                        <th className="py-2 pr-3">Empleado</th>
                        {state.stations.map((s) => (
                          <th key={s.id} className="px-2 py-2">
                            {s.name}
                          </th>
                        ))}
                        <th className="px-2 py-2">Total</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {table.map((p) => {
                        const pct = p.total ? Math.round((p.seen / p.total) * 100) : 0;
                        return (
                          <tr key={p.id} className="border-t border-zinc-800">
                            <td className="py-3 pr-3">
                              <div className="font-black">{p.name || "Sin nombre"}</div>
                              <div className="text-xs text-zinc-500">Último: {new Date(p.last).toLocaleString("es-MX", { dateStyle: "short", timeStyle: "short" })}</div>
                            </td>
                            {p.stations.map((s) => (
                              <td key={s.id} className="px-2 py-3">
                                {s.total ? (
                                  <span className={s.seen === s.total ? "font-black text-green-400" : "text-zinc-300"}>
                                    {s.seen === s.total ? "✅ " : ""}
                                    {s.seen}/{s.total}
                                  </span>
                                ) : (
                                  <span className="text-zinc-600">—</span>
                                )}
                              </td>
                            ))}
                            <td className="px-2 py-3">
                              <div className="flex items-center gap-2">
                                <div className="h-2 w-24 overflow-hidden rounded-full bg-zinc-800">
                                  <div className="h-full bg-green-500" style={{ width: `${pct}%` }} />
                                </div>
                                <span className="font-black">{pct}%</span>
                              </div>
                            </td>
                            <td className="py-3 text-right">
                              <button
                                className="text-xs text-zinc-500 underline"
                                onClick={async () => {
                                  if (!(await ask(`¿Reiniciar el avance de ${p.name}? Tendrá que volver a ver todos los videos.`, { ok: "Reiniciar" }))) return;
                                  await run("reset", () => capelAdmin("/progress/reset", { b: businessId, viewer_id: p.id }), "Avance reiniciado.");
                                }}
                              >
                                Reiniciar
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              {state.settings.require_pin && state.staff.length > 0 && (
                <p className="mt-4 text-xs text-zinc-500">
                  Sin entrar todavía: {state.staff.filter((u) => !table.some((p) => p.id === `u:${u.id}`)).map((u) => u.name).join(", ") || "nadie"}.
                </p>
              )}
            </section>
          )}

          {tab === "apariencia" && <Appearance state={state} businessId={businessId} busy={busy} run={run} />}

          {tab === "seguridad" && <Security state={state} businessId={businessId} busy={busy} run={run} />}
        </div>
      )}

      {preview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" onClick={() => setPreview(null)}>
          <div className="w-full max-w-3xl rounded-3xl border border-zinc-800 bg-zinc-950 p-4" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-center justify-between gap-3">
              <h3 className="font-black">{preview.title}</h3>
              <button className={btn} onClick={() => setPreview(null)}>
                Cerrar
              </button>
            </div>
            <video src={preview.src} controls autoPlay playsInline controlsList="nodownload" className="max-h-[70vh] w-full rounded-2xl bg-black" onContextMenu={(e) => e.preventDefault()} />
          </div>
        </div>
      )}
    </AppShell>
  );
}

type Run = (key: string, fn: () => Promise<CapelAdmin | void>, done?: string) => Promise<CapelAdmin | void | undefined>;

function StationCard(props: {
  state: CapelAdmin;
  station: CapelStation;
  first: boolean;
  last: boolean;
  busy: string;
  uploads: Record<string, number>;
  businessId: string;
  run: Run;
  upload: (video: { id: string; title: string }, file: File) => Promise<void>;
  cancel: (id: string) => void;
  onPreview: (v: CapelVideo) => void;
}) {
  const { state, station: s, busy, uploads, businessId, run } = props;
  const [title, setTitle] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const replaceRef = useRef<HTMLInputElement>(null);
  const [replaceFor, setReplaceFor] = useState<CapelVideo | null>(null);
  const videos = state.videos.filter((v) => v.station_id === s.id);
  const url = typeof window === "undefined" ? "" : stationUrl(window.location.origin, state.settings.slug, s.slug);
  const ids = state.stations.map((x) => x.id);
  const move = (list: string[], id: string, dir: -1 | 1) => {
    const i = list.indexOf(id);
    const next = [...list];
    [next[i], next[i + dir]] = [next[i + dir], next[i]];
    return next;
  };

  const add = async (file: File) => {
    const t = title.trim() || file.name.replace(/\.[a-z0-9]+$/i, "");
    const next = await run(`add-${s.id}`, () => capelAdmin("/video", { b: businessId, station_id: s.id, title: t }));
    setTitle("");
    if (next && next.video_id) await props.upload({ id: next.video_id, title: t }, file);
  };

  return (
    <section className={card}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-xl font-black">{s.name}</h3>
          {s.description && <p className="mt-1 text-sm text-zinc-400">{s.description}</p>}
          <a href={url} target="_blank" rel="noreferrer" className="mt-1 block break-all text-xs text-orange-400 underline">
            {url}
          </a>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className={btnMain} onClick={() => void printQr(state, s)}>
            🖨️ QR
          </button>
          <button className={btn} disabled={props.first || Boolean(busy)} onClick={() => void run("order", () => capelAdmin("/reorder", { b: businessId, kind: "station", ids: move(ids, s.id, -1) }))}>
            ↑
          </button>
          <button className={btn} disabled={props.last || Boolean(busy)} onClick={() => void run("order", () => capelAdmin("/reorder", { b: businessId, kind: "station", ids: move(ids, s.id, 1) }))}>
            ↓
          </button>
          <button
            className={btn}
            onClick={async () => {
              const name = await askText("Nombre de la estación", { defaultValue: s.name });
              if (name === null) return;
              const description = await askText("Descripción corta (opcional)", { defaultValue: s.description });
              if (description === null) return;
              await run("station", () => capelAdmin("/station", { b: businessId, id: s.id, name, description }), name.trim() !== s.name ? "Guardado. Cambió la dirección: vuelve a imprimir el QR." : "Guardado.");
            }}
          >
            Editar
          </button>
          <button
            className={`${btn} text-red-300`}
            onClick={async () => {
              if (!(await ask(`¿Borrar la estación ${s.name} con sus ${videos.length} videos? No se puede deshacer.`, { ok: "Borrar" }))) return;
              await run("station", () => capelAdmin("/station/delete", { b: businessId, id: s.id }), "Estación borrada.");
            }}
          >
            Borrar
          </button>
        </div>
      </div>

      <div className="mt-4 space-y-2">
        {videos.length === 0 && <p className="text-sm text-zinc-500">Sin videos todavía.</p>}
        {videos.map((v, i) => {
          const ratio = uploads[v.id];
          const vids = videos.map((x) => x.id);
          return (
            <div key={v.id} className="flex flex-wrap items-center gap-3 rounded-2xl border border-zinc-800 bg-black/40 p-3">
              <span className="w-6 text-center font-black text-zinc-500">{i + 1}</span>
              <div className="min-w-0 flex-1">
                <div className="font-black">{v.title}</div>
                <div className="text-xs text-zinc-500">
                  {ratio !== undefined ? (
                    <span className="text-orange-300">Subiendo… {Math.round(ratio * 100)}%</span>
                  ) : v.ready ? (
                    [fmtDuration(v.duration), fmtSize(v.size)].filter(Boolean).join(" · ") || "Listo"
                  ) : (
                    <span className="text-amber-300">Falta subir el video</span>
                  )}
                </div>
                {ratio !== undefined && (
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-zinc-800">
                    <div className="h-full bg-orange-500 transition-all" style={{ width: `${Math.round(ratio * 100)}%` }} />
                  </div>
                )}
              </div>
              <div className="flex flex-wrap gap-1">
                {ratio !== undefined ? (
                  <button className={btn} onClick={() => props.cancel(v.id)}>
                    Cancelar
                  </button>
                ) : (
                  <>
                    {v.ready && (
                      <button className={btn} onClick={() => props.onPreview(v)}>
                        ▶ Ver
                      </button>
                    )}
                    <button
                      className={btn}
                      onClick={() => {
                        setReplaceFor(v);
                        replaceRef.current?.click();
                      }}
                    >
                      {v.ready ? "Cambiar video" : "Subir video"}
                    </button>
                    <button
                      className={btn}
                      onClick={async () => {
                        const t = await askText("Título del video", { defaultValue: v.title });
                        if (!t?.trim()) return;
                        await run("video", () => capelAdmin("/video", { b: businessId, id: v.id, title: t, description: v.description }));
                      }}
                    >
                      ✏️
                    </button>
                    <button className={btn} disabled={i === 0 || Boolean(busy)} onClick={() => void run("order", () => capelAdmin("/reorder", { b: businessId, kind: "video", ids: move(vids, v.id, -1) }))}>
                      ↑
                    </button>
                    <button className={btn} disabled={i === videos.length - 1 || Boolean(busy)} onClick={() => void run("order", () => capelAdmin("/reorder", { b: businessId, kind: "video", ids: move(vids, v.id, 1) }))}>
                      ↓
                    </button>
                    <button
                      className={`${btn} text-red-300`}
                      onClick={async () => {
                        if (!(await ask(`¿Borrar el video "${v.title}"? También se borra el avance de quienes lo vieron.`, { ok: "Borrar" }))) return;
                        await run("video", () => capelAdmin("/video/delete", { b: businessId, id: v.id }), "Video borrado.");
                      }}
                    >
                      🗑️
                    </button>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <input className={`${input} min-w-[220px] flex-1`} placeholder="Título del nuevo video (ej. 1. Cómo prender la plancha)" value={title} onChange={(e) => setTitle(e.target.value)} />
        <button className={btnMain} disabled={Boolean(busy)} onClick={() => fileRef.current?.click()}>
          + Subir video
        </button>
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="video/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void add(file);
        }}
      />
      <input
        ref={replaceRef}
        type="file"
        accept="video/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file && replaceFor) void props.upload(replaceFor, file);
          setReplaceFor(null);
        }}
      />
    </section>
  );
}

const COLOR_FIELDS: [keyof CapelTheme, string][] = [
  ["background", "Fondo"],
  ["card", "Tarjetas"],
  ["text", "Letra"],
  ["accent", "Color principal (botones)"],
  ["bar", "Barra de avance (llena)"],
  ["barEmpty", "Barra de avance (vacía)"],
];

function Appearance({ state, businessId, busy, run }: { state: CapelAdmin; businessId: string; busy: string; run: Run }) {
  const [title, setTitle] = useState(state.settings.title);
  const [subtitle, setSubtitle] = useState(state.settings.subtitle);
  const [slug, setSlug] = useState(state.settings.slug);
  const [theme, setTheme] = useState<CapelTheme>(state.settings.theme);
  const t = theme;

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <section className={card}>
        <h2 className="text-lg font-black">Tu página</h2>
        <p className="mt-1 text-sm text-zinc-400">El logo es el de Configuración → Empresa.</p>
        <label className="mt-4 block text-sm font-black text-zinc-300">Título</label>
        <input className={`${input} mt-1`} value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} />
        <label className="mt-3 block text-sm font-black text-zinc-300">Mensaje de bienvenida (opcional)</label>
        <textarea className={`${input} mt-1`} rows={2} value={subtitle} maxLength={300} onChange={(e) => setSubtitle(e.target.value)} placeholder="Ve todos los videos de tu estación antes de tu primer turno." />
        <label className="mt-3 block text-sm font-black text-zinc-300">Dirección</label>
        <div className="mt-1 flex items-center gap-1 text-sm text-zinc-500">
          <span className="shrink-0">bpos.com.mx/capel/</span>
          <input className={input} value={slug} maxLength={48} onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))} />
        </div>
        <p className="mt-1 text-xs text-zinc-500">Si la cambias, vuelve a imprimir los QR.</p>
        <div className="mt-4 grid grid-cols-2 gap-3">
          {COLOR_FIELDS.map(([key, label]) => (
            <label key={key} className="flex items-center gap-2 rounded-2xl border border-zinc-800 bg-black p-2 text-sm">
              <input type="color" value={t[key]} onChange={(e) => setTheme({ ...t, [key]: e.target.value })} className="h-9 w-12 cursor-pointer rounded-lg border-0 bg-transparent" />
              <span>{label}</span>
            </label>
          ))}
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            className={btnMain}
            disabled={Boolean(busy)}
            onClick={() => void run("settings", () => capelAdmin("/settings", { b: businessId, title, subtitle, slug, theme }), "Guardado.")}
          >
            Guardar
          </button>
          <button className={btn} onClick={() => setTheme({ ...DEFAULT_CAPEL_THEME, accent: state.business.color })}>
            Colores oscuros
          </button>
          <button className={btn} onClick={() => setTheme({ background: "#f4f4f5", card: "#ffffff", text: "#18181b", accent: state.business.color, bar: "#16a34a", barEmpty: "#d4d4d8" })}>
            Colores claros
          </button>
        </div>
      </section>

      <section className={card}>
        <h2 className="text-lg font-black">Así se ve en el celular</h2>
        <div className="mx-auto mt-4 w-full max-w-[320px] overflow-hidden rounded-[28px] border-4 border-zinc-700" style={{ background: t.background, color: t.text }}>
          <div className="p-4 text-center">
            {state.business.logo ? (
              // eslint-disable-next-line @next/next/no-img-element -- logo del negocio (data URL)
              <img src={state.business.logo} alt="" className="mx-auto max-h-14 max-w-[60%] object-contain" />
            ) : (
              <div className="text-lg font-black">{state.business.name}</div>
            )}
            <div className="mt-2 text-xs opacity-70">{title || "Capacitación en línea"}</div>
            <div className="text-xl font-black">Plancha</div>
          </div>
          <div className="px-4">
            <div className="flex justify-between text-xs font-black">
              <span>Tu avance</span>
              <span>2 de 5</span>
            </div>
            <div className="mt-1 h-3 overflow-hidden rounded-full" style={{ background: t.barEmpty }}>
              <div className="h-full rounded-full" style={{ width: "40%", background: t.bar }} />
            </div>
          </div>
          <div className="space-y-2 p-4">
            {["1. Prender la plancha", "2. Punto de la carne", "3. Limpieza"].map((x, i) => (
              <div key={x} className="flex items-center gap-2 rounded-2xl p-3 text-sm font-black" style={{ background: t.card }}>
                <span className="flex h-6 w-6 items-center justify-center rounded-full text-xs" style={{ background: i < 2 ? t.bar : t.barEmpty, color: "#fff" }}>
                  {i < 2 ? "✓" : i + 1}
                </span>
                {x}
              </div>
            ))}
            <div className="rounded-2xl py-2 text-center text-sm font-black" style={{ background: t.accent, color: "#000" }}>
              ▶ Ver siguiente
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

function Security({ state, businessId, busy, run }: { state: CapelAdmin; businessId: string; busy: string; run: Run }) {
  const mine = state.networks.find((n) => state.my_ip && n.ip === state.my_ip);
  return (
    <div className="grid gap-5">
      <section className={card}>
        <h2 className="text-lg font-black">Entrar con PIN</h2>
        <p className="mt-1 text-sm text-zinc-400">
          Con PIN, cada empleado elige su nombre y pone su PIN de B-POS (Configuración → Usuarios). Así se guarda el avance de cada quien y su nombre sale en el video como marca de agua.
        </p>
        <label className="mt-4 flex items-center gap-3 text-sm font-black">
          <input
            type="checkbox"
            className="h-5 w-5"
            checked={state.settings.require_pin}
            disabled={Boolean(busy)}
            onChange={(e) => void run("settings", () => capelAdmin("/settings", { b: businessId, require_pin: e.target.checked }), "Guardado.")}
          />
          Pedir PIN del empleado (recomendado)
        </label>
        {!state.settings.require_pin && <p className="mt-2 text-xs text-amber-300">Sin PIN, cualquiera conectado al Wi-Fi del restaurante (también clientes) puede ver los videos escribiendo un nombre.</p>}
        {state.settings.require_pin && state.staff.length === 0 && <p className="mt-2 text-xs text-amber-300">No hay usuarios con PIN todavía: dalos de alta en Configuración → Usuarios.</p>}
      </section>

      <section className={card}>
        <h2 className="text-lg font-black">Redes del restaurante</h2>
        <p className="mt-1 text-sm text-zinc-400">
          Los videos solo se abren desde estos internets. Se toman solos de la caja principal, de la caja local (B-POS Agent) y de las pantallas de cocina, y se actualizan si cambia la IP.
        </p>
        <div className="mt-4 space-y-2">
          {state.networks.length === 0 && (
            <p className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-200">
              No hay ninguna. Abre B-POS en la caja del restaurante y márcala como caja principal (Configuración → Sistema → Dispositivos), o agrega aquí la red de este equipo si estás en el restaurante.
            </p>
          )}
          {state.networks.map((n) => (
            <div key={`${n.source}-${n.ip}`} className="flex flex-wrap items-center gap-3 rounded-2xl border border-zinc-800 bg-black/40 p-3 text-sm">
              <span>{n.source === "agregada" ? "📶" : n.source === "cocina" ? "👨‍🍳" : "🖥️"}</span>
              <div className="min-w-0 flex-1">
                <div className="font-black">{n.label || n.source}</div>
                <div className="text-xs text-zinc-500">
                  {n.source} · {n.ip}
                  {n.last_seen_at ? ` · ${new Date(n.last_seen_at).toLocaleString("es-MX", { dateStyle: "short", timeStyle: "short" })}` : ""}
                </div>
              </div>
              {n.source === "agregada" && (
                <button className={`${btn} text-red-300`} disabled={Boolean(busy)} onClick={() => void run("net", () => capelAdmin("/network/remove", { b: businessId, ip: n.ip }), "Red quitada.")}>
                  Quitar
                </button>
              )}
            </div>
          ))}
        </div>
        <div className="mt-4 rounded-2xl border border-zinc-800 p-3 text-sm">
          <div>
            Este equipo está en la red <b>{state.my_ip || "desconocida"}</b> {mine ? "✅ (permitida)" : ""}
          </div>
          {!mine && state.my_ip && (
            <button
              className={`${btnMain} mt-2`}
              disabled={Boolean(busy)}
              onClick={async () => {
                const label = await askText("¿Cómo se llama esta red? (solo agrégala si estás en el restaurante)", { defaultValue: "Wi-Fi del restaurante" });
                if (label === null) return;
                await run("net", () => capelAdmin("/network/add", { b: businessId, label }), "Red agregada.");
              }}
            >
              Permitir la red de este equipo
            </button>
          )}
        </div>
        <p className="mt-3 text-xs text-zinc-500">
          Si tus clientes usan el mismo Wi-Fi que la caja, deja activado el PIN. Si un empleado no puede entrar estando en el restaurante, la página le muestra su red: agrégala aquí.
        </p>
      </section>
    </div>
  );
}
