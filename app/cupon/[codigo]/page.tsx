"use client";
/**
 * Cuponera del club: bpos.com.mx/cupon/<código> (el QR de un sticker o del
 * ticket). Enseña los cupones con candado; al entrar o registrarse en el club
 * se activan y el código queda ligado a esa cuenta (ya no le sirve a nadie más).
 * Si el restaurante "unificó" el QR del ticket, la misma página lleva además
 * a pedir en línea y a las ventajas del club.
 */
import { use, useCallback, useEffect, useState } from "react";
import { AccountSheet, useCustomer } from "@/components/menu/CustomerAccount";
import { SOCIALS, type SocialKey } from "@/lib/loyalty";
import type { PromoPage, UnifiedPage } from "@/lib/club-promos";

type PublicCoupon = { id: string; emoji: string; name: string; description: string; days: string; reward: string; requirement: string; note: string; online: boolean };
type MineCoupon = { id: string; name: string; emoji: string; daysLabel: string; requirementLabel: string; note: string; online: boolean; used_at: string | null; used_ref: string; expires_at: string | null };
type CodeData = {
  code: string;
  slug: string;
  kind: "stickers" | "ticket";
  unified: boolean;
  business: { name: string; color: string; logo: string; slug: string };
  page: PromoPage;
  unifiedPage: UnifiedPage;
  coupons: PublicCoupon[];
  active: boolean;
  club: { enabled: boolean; name: string; how: string; welcome: string };
  links: Partial<Record<SocialKey, string>>;
  state: "libre" | "tuyo" | "usado" | "ya-tienes";
  member: boolean;
  mine: MineCoupon[];
};

async function post<T>(action: string, body: Record<string, unknown>, token = ""): Promise<T> {
  const res = await fetch(`/api/cupon/${action}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error || "Algo falló. Intenta otra vez.");
  return data;
}

export default function CuponPage({ params }: { params: Promise<{ codigo: string }> }) {
  const { codigo } = use(params);
  const code = decodeURIComponent(codigo || "").toUpperCase();
  const [first, setFirst] = useState<CodeData | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    post<CodeData>("codigo", { code })
      .then((d) => alive && setFirst(d))
      .catch((e) => alive && setError(e instanceof Error ? e.message : "No se pudo abrir."));
    return () => {
      alive = false;
    };
  }, [code]);

  if (!first)
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-950 p-6 text-center text-zinc-300">
        <div>
          <p className="text-4xl">{error ? "😕" : "🎁"}</p>
          <p className="mt-3 font-bold">{error || "Abriendo tus cupones..."}</p>
        </div>
      </div>
    );
  return <Cuponera initial={first} code={code} />;
}

function Cuponera({ initial, code }: { initial: CodeData; code: string }) {
  const customer = useCustomer(initial.slug);
  const [data, setData] = useState(initial);
  const [sheet, setSheet] = useState<"entrar" | "registro" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  /** Se activa sola en cuanto entra a su cuenta */
  const [wantActivate, setWantActivate] = useState(false);

  const reload = useCallback(
    async (token: string) => {
      try {
        setData(await post<CodeData>("codigo", { code, scan: false }, token));
      } catch {}
    },
    [code]
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- con su sesión se sabe si ya es suyo
    if (customer.token) void reload(customer.token);
  }, [customer.token, reload]);

  const activate = useCallback(
    async (token: string) => {
      setBusy(true);
      setError("");
      try {
        const r = await post<{ already: boolean; coupons: MineCoupon[] }>("activar", { code }, token);
        setData((d) => ({ ...d, state: r.already && d.state === "libre" ? "ya-tienes" : "tuyo", member: true, mine: r.coupons }));
      } catch (e) {
        setError(e instanceof Error ? e.message : "No se pudo activar.");
        void reload(token);
      } finally {
        setBusy(false);
        setWantActivate(false);
      }
    },
    [code, reload]
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- recién entró: se activan sus cupones
    if (wantActivate && customer.token) void activate(customer.token);
  }, [wantActivate, customer.token, activate]);

  const p = data.page;
  const accent = p.accent || data.business.color;
  const unlocked = data.mine.length > 0;
  const links = SOCIALS.filter((s) => data.links[s.key]);
  const advantages = data.unifiedPage.advantages
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean);
  const menuUrl = `/m/${data.slug}`;
  const clubUrl = `/fidelidad/${data.slug}`;

  const couponList = (
    <div className="mt-5 space-y-2 rounded-3xl p-3" style={{ background: "rgba(255,255,255,0.05)" }}>
      {(unlocked ? data.mine : data.coupons).map((c) => {
        const used = "used_at" in c && c.used_at;
        const days = "daysLabel" in c ? c.daysLabel : c.days;
        const req = "requirementLabel" in c ? c.requirementLabel : c.requirement;
        return (
          <div key={c.id} className={`flex items-center gap-3 rounded-2xl px-3 py-3 ${used ? "opacity-50" : ""}`}>
            <span className="text-3xl">{c.emoji}</span>
            <div className="min-w-0 flex-1 text-left">
              <p className="text-xs font-black uppercase tracking-wide" style={{ color: accent }}>
                {days}
              </p>
              <p className="text-lg font-black leading-tight">{c.name}</p>
              {(req || c.note) && <p className="text-xs opacity-70">{[req, c.note].filter(Boolean).join(" · ")}</p>}
              {unlocked && !c.online && <p className="text-xs opacity-70">Solo en el local</p>}
              {used && <p className="text-xs font-bold">Ya lo usaste{"used_ref" in c && c.used_ref ? ` · ${c.used_ref}` : ""}</p>}
            </div>
            <span className="text-xl" aria-label={unlocked ? "Activo" : "Bloqueado"}>
              {used ? "✔️" : unlocked ? "✅" : "🔒"}
            </span>
          </div>
        );
      })}
    </div>
  );

  return (
    <div className="min-h-screen w-full" style={{ background: p.background, color: p.text }}>
      <div className="mx-auto max-w-lg px-4 pb-16 pt-6">
        <header className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element -- logo del negocio */}
          <img src={data.business.logo || "/bpos-logo.png"} alt="" className="h-12 w-12 rounded-xl bg-white object-contain" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-lg font-black">{data.business.name}</p>
            <p className="truncate text-sm opacity-70">{data.club.name}</p>
          </div>
        </header>

        {data.unified && (
          <section className="mt-6 text-center">
            <h1 className="text-3xl font-black leading-tight">{data.unifiedPage.title}</h1>
            {data.unifiedPage.subtitle && <p className="mt-2 opacity-80">{data.unifiedPage.subtitle}</p>}
            <a href={menuUrl} className="mt-4 block rounded-2xl py-4 text-lg font-black" style={{ background: accent, color: "#fff" }}>
              🛵 {data.unifiedPage.orderButton}
            </a>
          </section>
        )}

        <section className="mt-6 rounded-[2rem] p-6 text-center" style={{ background: p.card }}>
          {!data.active ? (
            <>
              <p className="text-4xl">🎁</p>
              <p className="mt-2 text-xl font-black">Por ahora no hay cupones activos</p>
              <p className="mt-2 opacity-70">Únete al club y entérate de las próximas promociones.</p>
            </>
          ) : (
            <>
              <span className="inline-block rounded-full px-4 py-1 text-sm font-black" style={{ background: accent, color: "#fff" }}>
                {p.badge || data.club.name}
              </span>
              <p className="mt-3 text-4xl">{unlocked ? "🥳" : "🎉"}</p>
              <h2 className="mt-1 text-3xl font-black leading-tight">{unlocked ? p.successTitle : p.title}</h2>
              <p className="mt-2 text-lg">{unlocked ? p.successText : p.subtitle}</p>
              {!unlocked && data.state !== "usado" && <p className="mt-1 text-sm opacity-70">Inicia sesión o regístrate para agregarlos a tu {data.club.name}.</p>}

              {couponList}

              {data.state === "usado" && !unlocked ? (
                <div className="mt-5 rounded-2xl bg-black/30 p-4">
                  <p className="font-black">Este código ya fue activado por otra persona.</p>
                  <p className="mt-1 text-sm opacity-80">Cada QR sirve para una sola cuenta. Únete al club de todos modos para juntar en tus compras.</p>
                  <a href={clubUrl} className="mt-3 block rounded-2xl py-3 font-black" style={{ background: accent, color: "#fff" }}>
                    Unirme al club
                  </a>
                </div>
              ) : unlocked ? (
                <div className="mt-5 grid gap-2">
                  {data.state === "ya-tienes" && <p className="rounded-2xl bg-black/30 p-3 text-sm">Ya tenías tu cuponera: este QR sigue libre para alguien más.</p>}
                  <p className="text-sm opacity-80">En el local di tu número del club o tu teléfono. En línea, entra a tu cuenta y te aparecen al pagar.</p>
                  <a href={menuUrl} className="block rounded-2xl py-3 font-black" style={{ background: accent, color: "#fff" }}>
                    🛵 Pedir en línea
                  </a>
                  <a href={clubUrl} className="block rounded-2xl border border-white/20 py-3 font-black">
                    ⭐ Ver mi tarjeta del club
                  </a>
                </div>
              ) : !customer.account ? (
                <div className="mt-5 grid gap-2">
                  <button
                    onClick={() => {
                      setWantActivate(true);
                      setSheet("registro");
                    }}
                    className="rounded-2xl bg-white py-4 text-lg font-black text-black"
                  >
                    Crear mi cuenta y activar
                  </button>
                  <button
                    onClick={() => {
                      setWantActivate(true);
                      setSheet("entrar");
                    }}
                    className="rounded-2xl border border-white/25 py-3 font-black"
                  >
                    Ya tengo cuenta: entrar
                  </button>
                  {data.club.welcome && <p className="text-sm opacity-80">Además, al unirte al club: {data.club.welcome}</p>}
                </div>
              ) : (
                <button disabled={busy} onClick={() => void activate(customer.token)} className="mt-5 w-full rounded-2xl bg-white py-4 text-lg font-black text-black disabled:opacity-50">
                  {busy ? "Activando..." : `Activar mis cupones, ${customer.account.name.split(" ")[0]}`}
                </button>
              )}
              {error && <p className="mt-3 rounded-xl bg-red-500/20 p-3 text-sm font-bold">{error}</p>}
            </>
          )}
        </section>

        {data.unified && advantages.length > 0 && (
          <section className="mt-6 rounded-[2rem] p-6" style={{ background: p.card }}>
            <p className="text-xl font-black">{data.unifiedPage.advantagesTitle}</p>
            <ul className="mt-3 space-y-2">
              {advantages.map((a) => (
                <li key={a} className="flex gap-2">
                  <span style={{ color: accent }}>★</span>
                  <span>{a}</span>
                </li>
              ))}
            </ul>
            {data.club.how && <p className="mt-3 text-sm opacity-70">{data.club.how}</p>}
          </section>
        )}

        {(!data.unified || data.unifiedPage.showSocials) && links.length > 0 && (
          <section className="mt-6">
            <p className="mb-2 text-center text-sm font-black opacity-70">Síguenos</p>
            <div className="grid gap-2">
              {links.map((s) => (
                <a key={s.key} href={data.links[s.key]} target="_blank" rel="noreferrer" className="flex items-center justify-center gap-2 rounded-2xl py-3 font-black text-white" style={{ background: s.color }}>
                  <span>{s.icon}</span> {s.label}
                </a>
              ))}
            </div>
          </section>
        )}

        {!data.unified && (
          <a href={menuUrl} className="mt-6 block rounded-2xl border border-white/20 py-3 text-center font-black">
            🍔 Ver el menú y pedir
          </a>
        )}
        {customer.account && (
          <button onClick={() => void customer.signOut()} className="mt-4 w-full text-sm opacity-60 underline">
            Salir de mi cuenta ({customer.account.name.split(" ")[0]})
          </button>
        )}
        <p className="mt-8 text-center text-xs opacity-50">Código {code} · bpos.com.mx</p>
      </div>
      {sheet && (
        <AccountSheet
          slug={data.slug}
          color={accent}
          businessName={data.business.name}
          customer={customer}
          start={sheet}
          onClose={() => {
            setSheet(null);
            if (!customer.token) setWantActivate(false);
          }}
          onSignedIn={() => setSheet(null)}
        />
      )}
    </div>
  );
}
