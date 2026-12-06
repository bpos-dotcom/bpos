"use client";
/**
 * Historias programadas (6 dic 2026): el dueño programa estados de WhatsApp
 * (foto con comentario o texto), una vez o cada semana, y B-POS Agent los
 * publica a su hora desde WhatsApp para Windows de la PC elegida.
 * Facebook e Instagram se suman después (la tabla ya trae `channels`).
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { AppShell } from "@/components/layout/AppShell";
import { ask, notify } from "@/components/layout/Dialogs";
import { agentScope, listAgents, type AgentInfo } from "@/lib/agent/client";
import { getSupabase } from "@/lib/supabase/client";
import { DAY_NAMES, STORY_AGENT_VERSION, STORY_TEXT_MAX, cleanRepeat, describeRepeat, nextRun, repeats, versionAtLeast, type Story, type StoryKind, type StoryStatus } from "@/lib/stories";

const card = "rounded-3xl border border-zinc-800 bg-zinc-950 p-5";
const input = "w-full rounded-2xl border border-zinc-800 bg-black px-4 py-3 text-white placeholder:text-zinc-600";
const btn = "rounded-2xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm font-black text-zinc-200 hover:bg-zinc-800 disabled:opacity-50";
const btnMain = "rounded-2xl bg-orange-500 px-4 py-2 text-sm font-black text-black hover:bg-orange-400 disabled:opacity-50";
const AGENT_KEY = "bpos-historias-agent";

const STATUS: Record<StoryStatus, [string, string]> = {
  programada: ["🕒 Programada", "border-sky-700 bg-sky-950 text-sky-300"],
  publicando: ["⏳ Publicando…", "border-amber-700 bg-amber-950 text-amber-300"],
  publicada: ["✅ Publicada", "border-emerald-700 bg-emerald-950 text-emerald-300"],
  error: ["⚠️ No se publicó", "border-red-800 bg-red-950 text-red-300"],
  pausada: ["⏸️ Pausada", "border-zinc-700 bg-zinc-900 text-zinc-400"],
};

const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString("es-MX", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "—");

/** Fecha y hora local para <input type="datetime-local"> */
function localInput(at: number) {
  const d = new Date(at - new Date(at).getTimezoneOffset() * 60000);
  return d.toISOString().slice(0, 16);
}

/** La foto se sube en JPG (WhatsApp para Windows no siempre abre WEBP), máximo 1920 px */
async function uploadStoryImage(file: File, businessId: string): Promise<string> {
  if (!/^image\/(png|jpe?g|webp)$/i.test(file.type)) throw new Error("Sube una imagen JPG, PNG o WEBP.");
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("No se pudo abrir la imagen."));
      i.src = url;
    });
    const scale = Math.min(1, 1920 / Math.max(img.width, img.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("El navegador no pudo procesar la imagen.");
    ctx.fillStyle = "#fff"; // PNG con transparencia: fondo blanco en vez de negro
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
    if (!blob) throw new Error("No se pudo preparar la imagen.");
    const path = `${businessId}/historias/${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}.jpg`;
    const { error } = await getSupabase().storage.from("bpos-media").upload(path, blob, { contentType: "image/jpeg", cacheControl: "31536000" });
    if (error) throw new Error(error.message);
    return getSupabase().storage.from("bpos-media").getPublicUrl(path).data.publicUrl;
  } finally {
    URL.revokeObjectURL(url);
  }
}

type When = "ahora" | "fecha" | "repetir";

export default function HistoriasPage() {
  const [stories, setStories] = useState<Story[]>([]);
  const [agents, setAgents] = useState<AgentInfo[]>([]);
  const [agentId, setAgentId] = useState("");
  const [scope, setScope] = useState<{ businessId: string; branchId: string } | null>(null);
  const [loadError, setLoadError] = useState("");

  const [kind, setKind] = useState<StoryKind>("foto");
  const [file, setFile] = useState<File | null>(null);
  const [text, setText] = useState("");
  const [when, setWhen] = useState<When>("fecha");
  const [date, setDate] = useState(() => localInput(Date.now() + 3600_000));
  const [days, setDays] = useState<number[]>([]);
  const [time, setTime] = useState("12:00");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const account = await agentScope();
      setScope({ businessId: account.businessId, branchId: account.branchId });
      const [{ data, error }, list] = await Promise.all([
        getSupabase().from("bpos_stories").select("*").eq("branch_id", account.branchId).order("run_at", { ascending: true }).limit(200),
        listAgents(),
      ]);
      if (error) throw new Error(error.message);
      setStories((data ?? []) as Story[]);
      const pcs = list.filter((a) => !a.kiosk_id);
      setAgents(pcs);
      setAgentId((current) => {
        if (current && pcs.some((a) => a.id === current)) return current;
        const saved = typeof localStorage !== "undefined" ? localStorage.getItem(AGENT_KEY) : "";
        return pcs.find((a) => a.id === saved)?.id || pcs.find((a) => a.online)?.id || pcs[0]?.id || "";
      });
      setLoadError("");
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "No se pudo cargar.");
    }
  }, []);

  useEffect(() => {
    const first = setTimeout(() => void load(), 0);
    const timer = setInterval(() => void load(), 10_000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [load]);

  // Vista previa de la foto elegida (se libera al cambiarla)
  const preview = useMemo(() => (file ? URL.createObjectURL(file) : ""), [file]);
  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview);
  }, [preview]);

  const agent = agents.find((a) => a.id === agentId) || null;
  const agentOld = agent ? !versionAtLeast(agent.version, STORY_AGENT_VERSION) : false;
  const upcoming = useMemo(() => stories.filter((s) => s.status === "programada" || s.status === "publicando" || s.status === "pausada" || (s.status === "error" && repeats(s.repeat))), [stories]);
  const history = useMemo(() => stories.filter((s) => !upcoming.includes(s)).sort((a, b) => String(b.last_run_at || b.run_at).localeCompare(String(a.last_run_at || a.run_at))), [stories, upcoming]);

  function chooseAgent(id: string) {
    setAgentId(id);
    localStorage.setItem(AGENT_KEY, id);
  }

  async function save() {
    if (!scope) return;
    if (!agentId) return notify("Primero vincula B-POS Agent en la PC que tiene WhatsApp (Configuración → Sistema).", "error");
    if (kind === "foto" && !file) return notify("Elige la foto de la historia.", "error");
    if (kind === "texto" && !text.trim()) return notify("Escribe el texto de la historia.", "error");
    let runAt = Date.now();
    let repeat = {};
    if (when === "fecha") {
      runAt = new Date(date).getTime();
      if (!Number.isFinite(runAt)) return notify("Elige el día y la hora.", "error");
      if (runAt < Date.now() - 60_000) return notify("Esa hora ya pasó. Elige una más adelante o «Ahora».", "error");
    } else if (when === "repetir") {
      repeat = cleanRepeat({ days, time, tz: Intl.DateTimeFormat().resolvedOptions().timeZone });
      const next = nextRun(repeat, Date.now());
      if (!next) return notify("Elige al menos un día y la hora.", "error");
      runAt = next;
    }
    setSaving(true);
    try {
      const mediaUrl = kind === "foto" && file ? await uploadStoryImage(file, scope.businessId) : "";
      const { error } = await getSupabase()
        .from("bpos_stories")
        .insert({ business_id: scope.businessId, branch_id: scope.branchId, agent_id: agentId, kind, media_url: mediaUrl, text: text.trim().slice(0, STORY_TEXT_MAX), channels: ["whatsapp"], run_at: new Date(runAt).toISOString(), repeat, status: "programada" });
      if (error) throw new Error(error.message);
      notify(when === "ahora" ? "Listo: la PC la publica en unos segundos." : "Historia programada.");
      setFile(null);
      setText("");
      await load();
    } catch (error) {
      notify(error instanceof Error ? error.message : "No se pudo guardar.", "error");
    } finally {
      setSaving(false);
    }
  }

  async function update(story: Story, patch: Partial<Story>) {
    const { error } = await getSupabase().from("bpos_stories").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", story.id);
    if (error) notify(error.message, "error");
    await load();
  }

  async function remove(story: Story) {
    if (!(await ask("¿Borrar esta historia? Si ya se publicó, en WhatsApp se queda hasta que pasen sus 24 horas.", { ok: "Borrar" }))) return;
    const { error } = await getSupabase().from("bpos_stories").delete().eq("id", story.id);
    if (error) notify(error.message, "error");
    await load();
  }

  function resume(story: Story) {
    const next = nextRun(story.repeat, Date.now());
    void update(story, { status: "programada", run_at: next ? new Date(next).toISOString() : new Date().toISOString(), last_error: "" });
  }

  const row = (s: Story) => {
    const [label, color] = STATUS[s.status] || STATUS.programada;
    return (
      <div key={s.id} className="flex flex-col gap-3 rounded-2xl border border-zinc-800 bg-black p-3 sm:flex-row sm:items-center">
        {s.kind === "foto" && s.media_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={s.media_url} alt="" className="h-20 w-20 shrink-0 rounded-xl object-cover" />
        ) : (
          <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-teal-500 p-2 text-center text-[10px] font-bold leading-tight text-white">{s.text.slice(0, 60)}</div>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`rounded-full border px-2 py-0.5 text-xs font-black ${color}`}>{label}</span>
            <span className="text-xs text-zinc-500">🟢 WhatsApp</span>
            <span className="text-xs text-zinc-500">{describeRepeat(s.repeat)}</span>
          </div>
          {s.kind === "foto" && s.text ? <p className="mt-1 line-clamp-2 text-sm text-zinc-300">{s.text}</p> : null}
          <p className="mt-1 text-xs text-zinc-500">
            {s.status === "publicada" ? `Publicada ${fmt(s.last_run_at)}` : s.status === "error" && !repeats(s.repeat) ? `Intentó ${fmt(s.last_run_at)}` : `Toca: ${fmt(s.run_at)}`}
            {s.posted_count > 0 && repeats(s.repeat) ? ` · publicada ${s.posted_count} ${s.posted_count === 1 ? "vez" : "veces"}` : ""}
          </p>
          {s.last_error ? <p className="mt-1 text-xs font-bold text-red-400">⚠️ {s.last_error}</p> : null}
        </div>
        <div className="flex flex-wrap gap-2">
          {s.status !== "publicando" ? (
            <button className={btn} onClick={() => void update(s, { status: "programada", run_at: new Date().toISOString(), last_error: "" })}>
              📤 Publicar ahora
            </button>
          ) : null}
          {s.status === "programada" && repeats(s.repeat) ? (
            <button className={btn} onClick={() => void update(s, { status: "pausada" })}>
              ⏸️ Pausar
            </button>
          ) : null}
          {s.status === "pausada" || (s.status === "error" && repeats(s.repeat)) ? (
            <button className={btn} onClick={() => resume(s)}>
              ▶️ Reanudar
            </button>
          ) : null}
          <button className={btn} onClick={() => void remove(s)}>
            🗑️
          </button>
        </div>
      </div>
    );
  };

  return (
    <AppShell title="Historias programadas" subtitle="Programa los estados de WhatsApp de tu negocio y B-POS Agent los publica solo, a su hora, desde la PC.">
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div className="space-y-4">
          <section className={card}>
            <h3 className="text-lg font-black">¿Dónde se publica?</h3>
            <div className="mt-3 flex flex-wrap gap-2">
              <span className="rounded-full border border-emerald-700 bg-emerald-950 px-3 py-1 text-sm font-black text-emerald-300">✓ Estados de WhatsApp</span>
              <span className="rounded-full border border-zinc-800 bg-zinc-900 px-3 py-1 text-sm font-bold text-zinc-500">Facebook · pronto</span>
              <span className="rounded-full border border-zinc-800 bg-zinc-900 px-3 py-1 text-sm font-bold text-zinc-500">Instagram · pronto</span>
            </div>
            <label className="mt-4 block text-sm font-bold text-zinc-400">PC que publica (la que tiene WhatsApp para Windows con la sesión del negocio)</label>
            {agents.length ? (
              <select className={`${input} mt-1`} value={agentId} onChange={(e) => chooseAgent(e.target.value)}>
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name || "PC sin nombre"} · {a.online ? "conectada" : "desconectada"} · Agent {a.version || "?"}
                  </option>
                ))}
              </select>
            ) : (
              <p className="mt-1 text-sm text-amber-300">No hay ningún B-POS Agent vinculado. Instálalo en la PC del negocio y vincúlalo en Configuración → Sistema.</p>
            )}
            {agent && agentOld ? <p className="mt-2 text-sm font-bold text-amber-300">Esta PC tiene B-POS Agent {agent.version}: actualízalo a {STORY_AGENT_VERSION} o más nuevo para que publique historias.</p> : null}
            {agent && !agent.online ? <p className="mt-2 text-sm font-bold text-amber-300">Esta PC está desconectada ahorita: publicará cuando el Agent vuelva (si no pasan más de 6 horas).</p> : null}
            <ul className="mt-4 list-disc space-y-1 pl-5 text-xs text-zinc-500">
              <li>La PC debe estar prendida, con Windows desbloqueado y WhatsApp para Windows con tu sesión.</li>
              <li>Al publicar, el Agent usa el mouse unos 15 segundos (abre WhatsApp, elige la foto y le da enviar). Mejor a horas tranquilas.</li>
              <li>La historia dura 24 horas en WhatsApp, como siempre.</li>
            </ul>
          </section>

          <section className={card}>
            <h3 className="text-lg font-black">Nueva historia</h3>
            <div className="mt-3 flex gap-2">
              {(["foto", "texto"] as StoryKind[]).map((k) => (
                <button key={k} className={kind === k ? btnMain : btn} onClick={() => setKind(k)}>
                  {k === "foto" ? "🖼️ Foto" : "✍️ Texto"}
                </button>
              ))}
            </div>
            {kind === "foto" ? (
              <div className="mt-3 space-y-3">
                <label className="flex cursor-pointer items-center gap-3 rounded-2xl border border-dashed border-zinc-700 p-3 hover:border-orange-500">
                  {preview ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={preview} alt="" className="h-24 w-24 rounded-xl object-cover" />
                  ) : (
                    <span className="flex h-24 w-24 items-center justify-center rounded-xl bg-zinc-900 text-3xl">🖼️</span>
                  )}
                  <span className="text-sm text-zinc-400">{file ? file.name : "Elige la foto (JPG, PNG o WEBP)"}</span>
                  <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => setFile(e.target.files?.[0] || null)} />
                </label>
                <textarea className={input} rows={2} maxLength={STORY_TEXT_MAX} placeholder="Comentario (opcional): ¡Martes de alitas 2x1!" value={text} onChange={(e) => setText(e.target.value)} />
              </div>
            ) : (
              <textarea className={`${input} mt-3`} rows={4} maxLength={STORY_TEXT_MAX} placeholder="Escribe el estado: Hoy abrimos hasta las 12 🍔" value={text} onChange={(e) => setText(e.target.value)} />
            )}

            <p className="mt-4 text-sm font-bold text-zinc-400">¿Cuándo?</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {(
                [
                  ["ahora", "Ahora"],
                  ["fecha", "Un día y hora"],
                  ["repetir", "Cada semana"],
                ] as [When, string][]
              ).map(([w, l]) => (
                <button key={w} className={when === w ? btnMain : btn} onClick={() => setWhen(w)}>
                  {l}
                </button>
              ))}
            </div>
            {when === "fecha" ? <input type="datetime-local" className={`${input} mt-3`} value={date} onChange={(e) => setDate(e.target.value)} /> : null}
            {when === "repetir" ? (
              <div className="mt-3 space-y-3">
                <div className="flex flex-wrap gap-2">
                  {DAY_NAMES.map((d, i) => (
                    <button key={d} className={days.includes(i) ? btnMain : btn} onClick={() => setDays((list) => (list.includes(i) ? list.filter((x) => x !== i) : [...list, i]))}>
                      {d}
                    </button>
                  ))}
                  <button className={btn} onClick={() => setDays([0, 1, 2, 3, 4, 5, 6])}>
                    Todos
                  </button>
                </div>
                <input type="time" className={input} value={time} onChange={(e) => setTime(e.target.value)} />
                {days.length ? <p className="text-xs text-zinc-500">{describeRepeat(cleanRepeat({ days, time }))}</p> : null}
              </div>
            ) : null}
            <button className={`${btnMain} mt-4 w-full py-3 text-base`} disabled={saving || !agentId} onClick={() => void save()}>
              {saving ? "Guardando…" : when === "ahora" ? "📤 Publicar ahora" : "🕒 Programar historia"}
            </button>
          </section>
        </div>

        <div className="space-y-4">
          {loadError ? <p className="rounded-2xl border border-red-800 bg-red-950 p-3 text-sm text-red-300">{loadError}</p> : null}
          <section className={card}>
            <h3 className="text-lg font-black">Próximas ({upcoming.length})</h3>
            <div className="mt-3 space-y-2">{upcoming.length ? upcoming.map(row) : <p className="text-sm text-zinc-500">No hay historias programadas.</p>}</div>
          </section>
          <section className={card}>
            <h3 className="text-lg font-black">Publicadas y con error</h3>
            <div className="mt-3 space-y-2">{history.length ? history.slice(0, 50).map(row) : <p className="text-sm text-zinc-500">Aquí aparecen las que ya salieron.</p>}</div>
          </section>
        </div>
      </div>
    </AppShell>
  );
}
