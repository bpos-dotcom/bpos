"use client";
/**
 * Capel: la página que abre el QR de cada estación (bpos.com.mx/capel/<negocio>/<estación>).
 * Solo abre desde el Wi-Fi del restaurante. El empleado entra con su PIN de
 * B-POS, ve los videos de la estación y arriba una barra gris que se llena de
 * verde con los que ya vio. Un video cuenta como visto al reproducirlo casi
 * completo (adelantar no cuenta). El video no se puede descargar ni guardar
 * dejándolo presionado, y lleva el nombre del empleado como marca de agua.
 */
import { use, useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import {
  CapelError,
  anonViewerId,
  capelLogin,
  capelPage,
  capelProgress,
  capelSrc,
  capelVideos,
  fmtDuration,
  type CapelPage,
  type CapelTheme,
  type CapelWatch,
} from "@/lib/capel";

const passKey = (negocio: string) => `bpos_capel_pase_${negocio}`;
const REPORT_EVERY_S = 10;

type Blocked = { ip: string | null; business?: { name: string; logo: string | null }; theme?: CapelTheme };

function readPass(negocio: string) {
  try {
    return localStorage.getItem(passKey(negocio)) || "";
  } catch {
    return "";
  }
}
function savePass(negocio: string, value: string) {
  try {
    if (value) localStorage.setItem(passKey(negocio), value);
    else localStorage.removeItem(passKey(negocio));
  } catch {
    // sin almacenamiento: tendrá que volver a entrar
  }
}

const noSave: CSSProperties = { WebkitTouchCallout: "none", WebkitUserSelect: "none", userSelect: "none" };

export default function CapelStationPage({ params }: { params: Promise<{ negocio: string; estacion: string }> }) {
  const { negocio, estacion } = use(params);
  const [page, setPage] = useState<CapelPage | null>(null);
  const [blocked, setBlocked] = useState<Blocked | null>(null);
  const [fatal, setFatal] = useState("");
  const [pass, setPass] = useState("");
  const [name, setName] = useState("");
  const [videos, setVideos] = useState<CapelWatch[] | null>(null);
  const [expires, setExpires] = useState(0);
  const [current, setCurrent] = useState<string | null>(null);

  const loadVideos = useCallback(
    async (p: string) => {
      try {
        const res = await capelVideos(negocio, estacion, p);
        setVideos(res.videos);
        setName(res.name);
        setExpires(res.expires_at);
        return res.videos;
      } catch (e) {
        if (e instanceof CapelError && e.data.blocked) setBlocked(e.data as Blocked);
        else if (e instanceof CapelError && e.data.login) {
          savePass(negocio, "");
          setPass("");
        } else setFatal(e instanceof Error ? e.message : "No se pudo cargar.");
        return null;
      }
    },
    [negocio, estacion]
  );

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const info = await capelPage(negocio, estacion);
        if (!alive) return;
        setPage(info);
        const saved = readPass(negocio);
        if (saved) {
          setPass(saved);
          const list = await loadVideos(saved);
          if (list && alive) setCurrent(list.find((v) => !v.completed)?.id || list[0]?.id || null);
        }
      } catch (e) {
        if (!alive) return;
        if (e instanceof CapelError && e.data.blocked) setBlocked(e.data as Blocked);
        else setFatal(e instanceof Error ? e.message : "No se pudo abrir la página.");
      }
    })();
    return () => {
      alive = false;
    };
  }, [negocio, estacion, loadVideos]);

  const theme = page?.theme || blocked?.theme;
  const shell: CSSProperties = theme ? { background: theme.background, color: theme.text, minHeight: "100dvh" } : { background: "#0b0b0f", color: "#fafafa", minHeight: "100dvh" };
  const business = page?.business || blocked?.business;

  const header = (
    <header className="px-5 pt-6 text-center">
      {business?.logo ? (
        // eslint-disable-next-line @next/next/no-img-element -- logo del negocio (data URL)
        <img src={business.logo} alt={business.name} className="mx-auto max-h-20 max-w-[65%] object-contain" style={noSave} draggable={false} />
      ) : business ? (
        <div className="text-2xl font-black">{business.name}</div>
      ) : null}
      {page && (
        <>
          <p className="mt-3 text-sm font-bold opacity-70">{page.title || "Capacitación en línea"}</p>
          <h1 className="text-3xl font-black leading-tight">{page.station.name}</h1>
          {page.station.description && <p className="mx-auto mt-1 max-w-md text-sm opacity-80">{page.station.description}</p>}
        </>
      )}
    </header>
  );

  if (blocked) {
    return (
      <main style={shell} className="flex flex-col">
        {header}
        <div className="mx-auto mt-10 max-w-sm px-6 text-center">
          <div className="text-6xl">📶</div>
          <h2 className="mt-4 text-2xl font-black">Solo dentro del restaurante</h2>
          <p className="mt-2 opacity-80">Conéctate al Wi-Fi del restaurante (no con tus datos) y vuelve a escanear el QR.</p>
          <p className="mt-6 text-xs opacity-50">Tu red: {blocked.ip || "desconocida"}. Si ya estás en el Wi-Fi y no abre, pásale este dato al encargado.</p>
          <button onClick={() => window.location.reload()} className="mt-6 rounded-2xl px-6 py-3 font-black" style={{ background: theme?.accent || "#f97316", color: "#000" }}>
            Reintentar
          </button>
        </div>
      </main>
    );
  }

  if (fatal) {
    return (
      <main style={shell} className="flex flex-col">
        {header}
        <div className="mx-auto mt-10 max-w-sm px-6 text-center">
          <div className="text-5xl">😕</div>
          <p className="mt-4 font-bold">{fatal}</p>
          <button onClick={() => window.location.reload()} className="mt-6 rounded-2xl bg-orange-500 px-6 py-3 font-black text-black">
            Reintentar
          </button>
        </div>
      </main>
    );
  }

  if (!page) return <main style={shell} className="flex items-center justify-center text-sm opacity-70">Cargando…</main>;

  if (!pass) {
    return (
      <main style={shell}>
        {header}
        <Login
          page={page}
          onLogin={async (body) => {
            const res = await capelLogin(negocio, estacion, body);
            savePass(negocio, res.pass);
            setPass(res.pass);
            const list = await loadVideos(res.pass);
            if (list) setCurrent(list.find((v) => !v.completed)?.id || list[0]?.id || null);
          }}
        />
      </main>
    );
  }

  const t = page.theme;
  const list = videos || [];
  const seen = list.filter((v) => v.completed).length;
  const pct = list.length ? Math.round((seen / list.length) * 100) : 0;
  const playing = list.find((v) => v.id === current) || null;
  const nextUnseen = (afterId: string) => {
    const i = list.findIndex((v) => v.id === afterId);
    return list.slice(i + 1).find((v) => !v.completed) || list.find((v) => !v.completed && v.id !== afterId) || null;
  };

  return (
    <main style={shell} className="pb-16" onContextMenu={(e) => e.preventDefault()}>
      {/* Barra de avance hasta arriba */}
      <div className="sticky top-0 z-20 px-5 pb-3 pt-3 shadow-lg" style={{ background: t.background }}>
        <div className="mx-auto max-w-xl">
          <div className="flex items-center justify-between text-sm font-black">
            <span>{pct === 100 && list.length ? "🎉 ¡Terminaste esta estación!" : `Tu avance, ${name.split(" ")[0]}`}</span>
            <span>
              {seen} de {list.length} {list.length === 1 ? "video" : "videos"}
            </span>
          </div>
          <div className="mt-2 h-4 overflow-hidden rounded-full" style={{ background: t.barEmpty }}>
            <div className="h-full rounded-full transition-all duration-700" style={{ width: `${pct}%`, background: t.bar }} />
          </div>
        </div>
      </div>

      {header}
      {page.subtitle && <p className="mx-auto mt-3 max-w-md px-6 text-center text-sm opacity-80">{page.subtitle}</p>}

      <div className="mx-auto mt-5 max-w-xl px-4">
        {videos === null && <p className="text-center text-sm opacity-70">Cargando videos…</p>}
        {videos !== null && list.length === 0 && <p className="text-center opacity-70">Todavía no hay videos en esta estación.</p>}

        {playing && (
          <Player
            key={playing.id}
            video={playing}
            theme={t}
            viewer={name}
            negocio={negocio}
            pass={pass}
            expiresSoon={() => expires - Date.now() < 5 * 60 * 1000}
            refresh={() => loadVideos(pass)}
            onProgress={(r) => setVideos((vs) => (vs || []).map((v) => (v.id === playing.id ? { ...v, watched: r.watched, position: r.position, completed: v.completed || r.completed } : v)))}
            onEnded={() => {
              const next = nextUnseen(playing.id);
              if (next) setTimeout(() => setCurrent(next.id), 1200);
            }}
            onLogout={() => {
              savePass(negocio, "");
              setPass("");
              setVideos(null);
            }}
          />
        )}

        <div className="mt-5 space-y-2">
          {list.map((v, i) => {
            const active = v.id === current;
            return (
              <button
                key={v.id}
                onClick={() => {
                  setCurrent(v.id);
                  window.scrollTo({ top: 0, behavior: "smooth" });
                }}
                className="flex w-full items-center gap-3 rounded-2xl p-3 text-left"
                style={{ background: t.card, outline: active ? `3px solid ${t.accent}` : "none" }}
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-black" style={{ background: v.completed ? t.bar : t.barEmpty, color: "#fff" }}>
                  {v.completed ? "✓" : i + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-black">{v.title}</span>
                  <span className="block text-xs opacity-60">
                    {v.completed ? "Visto" : v.watched > 0 && v.duration ? `Llevas ${Math.min(99, Math.round((v.watched / v.duration) * 100))}%` : "Sin ver"}
                    {v.duration ? ` · ${fmtDuration(v.duration)}` : ""}
                  </span>
                </span>
                {active && <span className="text-xs font-black" style={{ color: t.accent }}>▶ Viendo</span>}
              </button>
            );
          })}
        </div>

        <p className="mt-8 text-center text-xs opacity-50">
          {name} ·{" "}
          <button
            className="underline"
            onClick={() => {
              savePass(negocio, "");
              setPass("");
              setVideos(null);
            }}
          >
            No soy yo
          </button>
        </p>
      </div>
    </main>
  );
}

// ------------------------------------------------------------ entrar

function Login({ page, onLogin }: { page: CapelPage; onLogin: (body: { userId: string; pin: string } | { name: string; anonId: string }) => Promise<void> }) {
  const t = page.theme;
  const [who, setWho] = useState<{ id: string; name: string } | null>(null);
  const [pin, setPin] = useState("");
  const [typed, setTyped] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (body: Parameters<typeof onLogin>[0]) => {
    setBusy(true);
    setError("");
    try {
      await onLogin(body);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo entrar.");
      setPin("");
    } finally {
      setBusy(false);
    }
  };

  if (!page.require_pin) {
    return (
      <div className="mx-auto mt-8 max-w-sm px-6">
        <h2 className="text-center text-xl font-black">¿Cómo te llamas?</h2>
        <input
          className="mt-4 w-full rounded-2xl px-4 py-4 text-lg font-bold outline-none"
          style={{ background: t.card, color: t.text }}
          value={typed}
          maxLength={40}
          onChange={(e) => setTyped(e.target.value)}
          placeholder="Tu nombre"
        />
        {error && <p className="mt-3 text-center text-sm font-bold text-red-400">{error}</p>}
        <button disabled={busy || !typed.trim()} onClick={() => void submit({ name: typed.trim(), anonId: anonViewerId() })} className="mt-4 w-full rounded-2xl py-4 text-lg font-black disabled:opacity-50" style={{ background: t.accent, color: "#000" }}>
          Entrar
        </button>
      </div>
    );
  }

  if (!who) {
    return (
      <div className="mx-auto mt-8 max-w-md px-5">
        <h2 className="text-center text-xl font-black">¿Quién eres?</h2>
        {page.staff.length === 0 && <p className="mt-4 text-center text-sm opacity-70">Todavía no hay empleados dados de alta. Pídele al encargado que te agregue en B-POS.</p>}
        <div className="mt-4 grid grid-cols-2 gap-3">
          {page.staff.map((u) => (
            <button key={u.id} onClick={() => setWho(u)} className="rounded-2xl p-4 text-center font-black" style={{ background: t.card }}>
              <span className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full text-lg" style={{ background: t.accent, color: "#000" }}>
                {u.name.slice(0, 1).toUpperCase()}
              </span>
              {u.name}
            </button>
          ))}
        </div>
      </div>
    );
  }

  const press = (d: string) => {
    if (busy) return;
    const next = (pin + d).slice(0, 6);
    setPin(next);
    setError("");
  };

  return (
    <div className="mx-auto mt-6 max-w-xs px-5 text-center">
      <button onClick={() => (setWho(null), setPin(""), setError(""))} className="text-sm underline opacity-70">
        ← No soy {who.name}
      </button>
      <h2 className="mt-3 text-xl font-black">Hola, {who.name}</h2>
      <p className="text-sm opacity-70">Escribe tu PIN de B-POS</p>
      <div className="mt-4 flex justify-center gap-3">
        {Array.from({ length: Math.max(4, pin.length) }).map((_, i) => (
          <span key={i} className="h-4 w-4 rounded-full" style={{ background: i < pin.length ? t.accent : t.barEmpty }} />
        ))}
      </div>
      {error && <p className="mt-3 text-sm font-bold text-red-400">{error}</p>}
      <div className="mt-5 grid grid-cols-3 gap-3">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
          <button key={d} onClick={() => press(d)} className="rounded-2xl py-4 text-2xl font-black" style={{ background: t.card }}>
            {d}
          </button>
        ))}
        <button onClick={() => setPin(pin.slice(0, -1))} className="rounded-2xl py-4 text-xl font-black" style={{ background: t.card }}>
          ⌫
        </button>
        <button onClick={() => press("0")} className="rounded-2xl py-4 text-2xl font-black" style={{ background: t.card }}>
          0
        </button>
        <button disabled={busy || pin.length < 4} onClick={() => void submit({ userId: who.id, pin })} className="rounded-2xl py-4 text-lg font-black disabled:opacity-40" style={{ background: t.accent, color: "#000" }}>
          {busy ? "…" : "OK"}
        </button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------ reproductor

function Player(props: {
  video: CapelWatch;
  theme: CapelTheme;
  viewer: string;
  negocio: string;
  pass: string;
  expiresSoon: () => boolean;
  refresh: () => Promise<CapelWatch[] | null>;
  onProgress: (r: { watched: number; position: number; completed: boolean }) => void;
  onEnded: () => void;
  onLogout: () => void;
}) {
  const { video, theme: t } = props;
  const box = useRef<HTMLDivElement>(null);
  const el = useRef<HTMLVideoElement>(null);
  const [src, setSrc] = useState(capelSrc(video.src));
  const [paused, setPaused] = useState(true);
  const [time, setTime] = useState(video.position || 0);
  const [duration, setDuration] = useState(video.duration || 0);
  const [mark, setMark] = useState({ x: 8, y: 10 });
  const [stamp] = useState(() => new Date().toLocaleString("es-MX", { dateStyle: "short", timeStyle: "short" }));
  const [full, setFull] = useState(false);
  const [error, setError] = useState("");
  // Hasta dónde puede adelantar: lo que ya vio de corrido (si ya lo terminó, a donde quiera)
  const reach = useRef(Math.max(video.position || 0, 0));
  const lastTime = useRef(video.position || 0);
  const played = useRef(0);
  const sinceReport = useRef(0);
  const retried = useRef(false);
  const completed = useRef(video.completed);
  const [reachShown, setReachShown] = useState(Math.max(video.position || 0, 0));
  const [doneShown, setDoneShown] = useState(video.completed);
  const [canFull, setCanFull] = useState(false);
  // Lo último que mandó la página (los avisos se leen aquí para no rearmar los efectos en cada cuadro)
  const latest = useRef(props);
  useEffect(() => {
    latest.current = props;
  });
  useEffect(() => {
    const d = document as Document & { webkitFullscreenEnabled?: boolean };
    const t = setTimeout(() => setCanFull(Boolean(d.fullscreenEnabled || d.webkitFullscreenEnabled)), 0);
    return () => clearTimeout(t);
  }, []);

  const report = useCallback(async () => {
    const v = el.current;
    const amount = played.current;
    if (!v || amount < 0.5) return;
    played.current = 0;
    sinceReport.current = 0;
    try {
      const p = latest.current;
      const r = await capelProgress(p.negocio, p.pass, { videoId: video.id, played: amount, position: v.currentTime, duration: v.duration || undefined });
      if (r.completed && !completed.current) {
        completed.current = true;
        setDoneShown(true);
      }
      p.onProgress(r);
    } catch (e) {
      if (e instanceof CapelError && e.status === 401) latest.current.onLogout();
      else played.current += amount; // se manda en el siguiente
    }
  }, [video.id]);

  // La marca de agua cambia de lugar cada rato
  useEffect(() => {
    const id = setInterval(() => setMark({ x: 3 + Math.random() * 35, y: 6 + Math.random() * 70 }), 6000);
    return () => clearInterval(id);
  }, []);

  // Si se sale de la página o apaga la pantalla: pausa y guarda
  useEffect(() => {
    const hide = () => {
      if (document.visibilityState === "hidden") {
        el.current?.pause();
        void report();
      }
    };
    const fs = () => setFull(Boolean(document.fullscreenElement || (document as Document & { webkitFullscreenElement?: Element }).webkitFullscreenElement));
    document.addEventListener("visibilitychange", hide);
    document.addEventListener("fullscreenchange", fs);
    document.addEventListener("webkitfullscreenchange", fs);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      document.removeEventListener("fullscreenchange", fs);
      document.removeEventListener("webkitfullscreenchange", fs);
      void report();
    };
  }, [report]);

  const toggle = async () => {
    const v = el.current;
    if (!v) return;
    if (v.paused) {
      if (props.expiresSoon()) {
        const list = await props.refresh();
        const fresh = list?.find((x) => x.id === video.id);
        if (fresh) {
          const at = v.currentTime;
          setSrc(capelSrc(fresh.src));
          lastTime.current = at;
          setTimeout(() => {
            if (el.current) {
              el.current.currentTime = at;
              void el.current.play().catch(() => undefined);
            }
          }, 300);
          return;
        }
      }
      void v.play().catch(() => setError("Toca otra vez para reproducir."));
    } else v.pause();
  };

  const seekTo = (ratio: number) => {
    const v = el.current;
    if (!v || !duration) return;
    const limit = completed.current ? duration : reach.current;
    const target = Math.min(ratio * duration, limit);
    v.currentTime = target;
    lastTime.current = target;
    setTime(target);
  };

  const toggleFull = async () => {
    const node = box.current as (HTMLDivElement & { webkitRequestFullscreen?: () => Promise<void> }) | null;
    if (!node) return;
    const d = document as Document & { webkitExitFullscreen?: () => Promise<void>; webkitFullscreenElement?: Element };
    if (document.fullscreenElement || d.webkitFullscreenElement) await (document.exitFullscreen?.() || d.webkitExitFullscreen?.());
    else await (node.requestFullscreen?.() || node.webkitRequestFullscreen?.());
  };

  const pct = duration ? (time / duration) * 100 : 0;
  const reachPct = duration ? ((doneShown ? duration : reachShown) / duration) * 100 : 0;

  return (
    <div>
      <div ref={box} className={`relative overflow-hidden bg-black ${full ? "flex h-full w-full items-center" : "rounded-3xl"}`} style={noSave} onContextMenu={(e) => e.preventDefault()}>
        <video
          ref={el}
          src={src}
          playsInline
          preload="metadata"
          disablePictureInPicture
          disableRemotePlayback
          controlsList="nodownload nofullscreen noremoteplayback noplaybackrate"
          className="block aspect-video w-full bg-black object-contain"
          style={noSave}
          draggable={false}
          onLoadedMetadata={(e) => {
            const v = e.currentTarget;
            if (Number.isFinite(v.duration)) setDuration(v.duration);
            // Sigue donde se quedó (si no lo había terminado)
            if (video.position && !video.completed && video.position < v.duration - 3) v.currentTime = video.position;
            lastTime.current = v.currentTime;
          }}
          onPlay={() => {
            setPaused(false);
            setError("");
          }}
          onPause={() => {
            setPaused(true);
            void report();
          }}
          onTimeUpdate={(e) => {
            const v = e.currentTarget;
            const now = v.currentTime;
            const delta = now - lastTime.current;
            // Solo cuenta lo que avanzó reproduciéndose (no saltos)
            if (!v.paused && !v.seeking && delta > 0 && delta < 1.5) {
              played.current += delta;
              sinceReport.current += delta;
              if (now > reach.current) {
                reach.current = now;
                setReachShown(now);
              }
            }
            lastTime.current = now;
            setTime(now);
            if (sinceReport.current >= REPORT_EVERY_S) void report();
          }}
          onSeeking={(e) => {
            const v = e.currentTarget;
            const limit = completed.current ? v.duration : reach.current + 1;
            if (v.currentTime > limit) v.currentTime = reach.current;
            lastTime.current = v.currentTime;
          }}
          onEnded={() => {
            void report().then(() => props.onEnded());
          }}
          onError={async () => {
            if (retried.current) {
              setError("No se pudo cargar el video. Revisa que sigas en el Wi-Fi del restaurante.");
              return;
            }
            retried.current = true;
            const list = await props.refresh();
            const fresh = list?.find((x) => x.id === video.id);
            if (fresh) setSrc(capelSrc(fresh.src));
          }}
        />
        {/* Capa encima del video: el toque largo no llega al video (no sale "Guardar video") */}
        <div className="absolute inset-0" style={noSave} onClick={() => void toggle()} onContextMenu={(e) => e.preventDefault()} />
        {/* Marca de agua con el nombre de quien lo ve */}
        <div
          className="pointer-events-none absolute select-none whitespace-nowrap text-xs font-black transition-all duration-1000 sm:text-sm"
          style={{ left: `${mark.x}%`, top: `${mark.y}%`, color: "rgba(255,255,255,0.38)", textShadow: "0 0 3px rgba(0,0,0,0.6)" }}
        >
          {props.viewer} · {stamp}
        </div>
        {paused && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <span className="flex h-16 w-16 items-center justify-center rounded-full text-2xl" style={{ background: t.accent, color: "#000" }}>
              ▶
            </span>
          </div>
        )}
        {full && (
          <button onClick={() => void toggleFull()} className="absolute right-3 top-3 rounded-full bg-black/60 px-3 py-1 text-sm font-black text-white">
            ✕
          </button>
        )}
      </div>

      {/* Controles propios (sin descargar ni pantalla completa del sistema) */}
      <div className="mt-3 flex items-center gap-3">
        <button onClick={() => void toggle()} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-lg font-black" style={{ background: t.accent, color: "#000" }}>
          {paused ? "▶" : "❚❚"}
        </button>
        <div
          className="relative h-3 flex-1 cursor-pointer rounded-full"
          style={{ background: t.barEmpty }}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            seekTo((e.clientX - r.left) / r.width);
          }}
        >
          <div className="absolute inset-y-0 left-0 rounded-full opacity-40" style={{ width: `${reachPct}%`, background: t.text }} />
          <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${pct}%`, background: t.accent }} />
        </div>
        <span className="w-24 shrink-0 text-right text-xs font-bold tabular-nums opacity-80">
          {fmtDuration(time) || "0:00"} / {fmtDuration(duration) || "--:--"}
        </span>
        {canFull && (
          <button onClick={() => void toggleFull()} className="shrink-0 rounded-xl px-2 py-1 text-lg" style={{ background: t.card }} aria-label="Pantalla completa">
            ⛶
          </button>
        )}
      </div>
      <h2 className="mt-3 text-xl font-black">{video.title}</h2>
      {video.description && <p className="mt-1 whitespace-pre-line text-sm opacity-80">{video.description}</p>}
      {!video.completed && <p className="mt-1 text-xs opacity-60">Para que cuente como visto, míralo completo. Solo puedes adelantar hasta donde ya viste.</p>}
      {error && <p className="mt-2 text-sm font-bold text-red-400">{error}</p>}
    </div>
  );
}
