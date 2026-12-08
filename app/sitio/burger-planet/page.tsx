/**
 * Página de inicio de Burger Planet: burgerplanet.com.mx (la raíz del dominio
 * muestra esta página; cualquier otra ruta, como el /Landing-Page/ de los QR
 * impresos, sigue llevando al menú digital). Ver lib/domain-redirects.ts.
 *
 * Productos, fotos, precios, horario y ligas de DiDi/Uber salen en vivo del
 * menú digital (bpos_menu_public), así que si cambian en B-POS, cambian aquí.
 * Los personajes viven en public/sitio/burger-planet/.
 */
import type { Metadata } from "next";
import { Poppins } from "next/font/google";
import { createClient } from "@supabase/supabase-js";
import { SUPABASE_KEY, SUPABASE_URL } from "@/lib/supabase/client";
import { normalizeDigitalMenu, publicHoursLabel, type DigitalMenuSettings } from "@/lib/digital-menu";

export const dynamic = "force-dynamic";

const poppins = Poppins({ subsets: ["latin"], weight: ["400", "600", "800"], style: ["normal", "italic"] });

const SLUG = "burger-planet";
const MENU_URL = `https://www.bpos.com.mx/m/${SLUG}`;
const ASSETS = "/sitio/burger-planet";
const WHATSAPP = "525631820373";
const WHATSAPP_LABEL = "56 3182 0373";
const EMAIL = "contacto@burgerplanet.com.mx";
const INSTAGRAM = "https://www.instagram.com/burgerplanet_mx/";
const ADDRESS = ["Prol. Francisco I. Madero 364 Nte.", "Col. Niños Héroes, Lerdo, Durango", "C.P. 35158"];
const MAPS_QUERY = "Prol. Francisco I. Madero 364 Nte, Niños Héroes, 35158 Lerdo, Durango";
const OWNER = "Tomas Gerardo Chavarria Coronado";

export const metadata: Metadata = {
  title: "Burger Planet · Hamburguesas, boneless y alitas en Lerdo, Durango",
  description:
    "Burger Planet: hamburguesas, boneless, alitas, papas y más en Lerdo, Durango. Pide por WhatsApp, DiDi Food, Uber Eats o en línea.",
  icons: { icon: `${ASSETS}/logo.png`, apple: `${ASSETS}/logo.png` },
  // Verificación del dominio en Meta (portafolio Burger Planet)
  other: { "facebook-domain-verification": "6whlgxujxhw2qq9636gsjh30n147o4" },
  openGraph: { title: "Burger Planet", description: "Hamburguesas que se disfrutan en serio. Lerdo, Durango.", images: [`${ASSETS}/newyork-calle.webp`] },
};

type Product = { id: number | string; name: string; category?: string; price: number | string; image?: string; description?: string | null };
type MenuData = { business: { name: string; logo: string }; menu: DigitalMenuSettings; products: Product[]; top: { id: number | string; qty: number }[] };

async function loadMenu(): Promise<MenuData | null> {
  try {
    const db = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data } = await db.rpc("bpos_menu_public", { p_slug: SLUG });
    if (!data) return null;
    const r = data as MenuData;
    return { ...r, menu: normalizeDigitalMenu(r.menu), products: r.products || [], top: r.top || [] };
  } catch {
    return null;
  }
}

/** Las especialidades, cada una con su personaje */
const SPECIALS: { name: string; title: string; character: string; tilt: string }[] = [
  { name: "Hamburguesa Mexicana", title: "Mexicana", character: "mexicana", tilt: "-rotate-6" },
  { name: "Hamburguesa Hawaiana", title: "Hawaiana", character: "hawaiana", tilt: "rotate-6" },
  { name: "Hamburguesa Polaca", title: "Polaca", character: "polaca", tilt: "-rotate-3" },
  { name: "Hamburguesa NewYork BBQ", title: "New York BBQ", character: "newyork", tilt: "rotate-3" },
  { name: "Hamburguesa Kansas City", title: "Kansas City", character: "vaquero", tilt: "-rotate-6" },
  { name: "Hamburguesa Italiana", title: "Italiana", character: "italiana", tilt: "rotate-6" },
  { name: "Hamburguesa Si Racha", title: "Si Racha", character: "picante", tilt: "-rotate-3" },
];

/** Categorías del menú (nombre en B-POS → cómo se muestra) */
const CATEGORIES: { category: string; label: string; prefer?: string }[] = [
  { category: "Burgers", label: "Hamburguesas", prefer: "Hamburguesa NewYork BBQ" },
  { category: "Boneless", label: "Boneless", prefer: "Boneless Orden Individual" },
  { category: "Alitas", label: "Alitas", prefer: "Alitas Individuales" },
  { category: "Papas fritas", label: "Papas", prefer: "Papas Fritas Doble" },
  { category: "Otras Delicias", label: "Antojos", prefer: "Aros de Cebolla" },
  { category: "Combos", label: "Combos", prefer: "Combo Clasico BP" },
  { category: "Bebidas", label: "Bebidas", prefer: "Coca-Cola 600ml" },
  { category: "Postres", label: "Postres", prefer: "Cheesecake" },
];

const price = (n: number | string) => {
  const v = Number(n);
  return `$${Number.isInteger(v) ? v : v.toFixed(2)}`;
};

const wa = (text: string) => `https://wa.me/${WHATSAPP}?text=${encodeURIComponent(text)}`;

export default async function BurgerPlanetHome() {
  const data = await loadMenu();
  const products = (data?.products || []).filter((p) => Number(p.price) > 0);
  const byName = (name: string) => products.find((p) => p.name === name);
  const channels = data?.menu.design.channels;
  const didi = channels?.didi?.on && channels.didi.url ? channels.didi.url : "";
  const uber = channels?.uber?.on && channels.uber.url ? channels.uber.url : "";
  const hours = data ? publicHoursLabel(data.menu) : "";
  const hero = byName("Hamburguesa NewYork BBQ") || byName("Hamburguesa Mexicana");

  const categories = CATEGORIES.map((c) => {
    const list = products.filter((p) => p.category === c.category && p.image);
    const pick = list.find((p) => p.name === c.prefer) || list[0];
    return pick ? { ...c, image: pick.image! } : null;
  }).filter(Boolean) as (typeof CATEGORIES[number] & { image: string })[];

  const specials = SPECIALS.map((s) => ({ ...s, product: byName(s.name) })).filter((s) => s.product);

  const topIds = new Set((data?.top || []).map((t) => String(t.id)));
  const favorites = (data?.top || [])
    .map((t) => products.find((p) => String(p.id) === String(t.id)))
    .filter((p): p is Product => Boolean(p?.image) && p!.category !== "Promociones Diarias")
    .slice(0, 4);

  return (
    <div className={`${poppins.className} min-h-screen bg-[#fff6ec] text-zinc-900`} style={{ colorScheme: "light" }}>
      {/* Barra de arriba */}
      <header className="sticky top-0 z-40 px-3 pt-3">
        <nav className="mx-auto flex max-w-6xl items-center gap-4 rounded-full bg-zinc-950 px-4 py-2 shadow-xl shadow-orange-900/20">
          <a href="#inicio" className="flex shrink-0 items-center gap-2" aria-label="Burger Planet, inicio">
            {/* eslint-disable-next-line @next/next/no-img-element -- logo del negocio */}
            <img src={`${ASSETS}/logo.png`} alt="Burger Planet" className="h-10 w-auto" />
          </a>
          <div className="ml-auto hidden items-center gap-1 text-sm font-semibold text-white md:flex">
            <a href="#inicio" className="rounded-full bg-orange-500 px-4 py-1.5">Inicio</a>
            <a href={MENU_URL} className="rounded-full px-3 py-1.5 hover:bg-white/10">Menú</a>
            <a href="#especialidades" className="rounded-full px-3 py-1.5 hover:bg-white/10">Especialidades</a>
            <a href="#nosotros" className="rounded-full px-3 py-1.5 hover:bg-white/10">Nosotros</a>
            <a href="#sucursal" className="rounded-full px-3 py-1.5 hover:bg-white/10">Sucursal</a>
            <a href="#contacto" className="rounded-full px-3 py-1.5 hover:bg-white/10">Contacto</a>
          </div>
          <a href={MENU_URL} className="ml-auto whitespace-nowrap rounded-full bg-orange-500 px-4 py-2 text-sm font-extrabold text-white transition hover:bg-orange-400 md:ml-2">
            Pedir 🛒
          </a>
          <details className="relative md:hidden">
            <summary className="flex h-10 w-10 cursor-pointer list-none items-center justify-center rounded-full text-2xl text-white [&::-webkit-details-marker]:hidden" aria-label="Abrir menú">
              ☰
            </summary>
            <div className="absolute right-0 mt-3 grid w-48 gap-1 rounded-2xl bg-zinc-950 p-2 text-sm font-semibold text-white shadow-xl">
              <a href={MENU_URL} className="rounded-xl px-3 py-2 hover:bg-white/10">Menú</a>
              <a href="#especialidades" className="rounded-xl px-3 py-2 hover:bg-white/10">Especialidades</a>
              <a href="#nosotros" className="rounded-xl px-3 py-2 hover:bg-white/10">Nosotros</a>
              <a href="#sucursal" className="rounded-xl px-3 py-2 hover:bg-white/10">Sucursal</a>
              <a href="#contacto" className="rounded-xl px-3 py-2 hover:bg-white/10">Contacto</a>
            </div>
          </details>
        </nav>
      </header>

      {/* Portada */}
      <section id="inicio" className="relative scroll-mt-24 overflow-hidden">
        <div className="relative mx-auto grid max-w-6xl items-center gap-6 px-5 pb-10 pt-10 md:grid-cols-[1.05fr_1fr] md:pt-16">
          <div>
            <p className="mb-3 inline-block rounded-full bg-orange-100 px-3 py-1 text-xs font-bold uppercase tracking-wider text-orange-700">
              Lerdo, Durango 🍔
            </p>
            <h1 className="text-4xl font-extrabold italic leading-tight tracking-tight break-words sm:text-5xl md:text-6xl">
              Hamburguesas que se <span className="text-orange-500 underline decoration-orange-300 decoration-4 underline-offset-8">disfrutan en serio</span>
            </h1>
            <p className="mt-5 max-w-md text-base text-zinc-700 md:text-lg">
              Ingredientes reales, combinaciones únicas y un sabor que siempre te deja con ganas de más.
            </p>
            <div className="mt-7 flex flex-wrap gap-3">
              <a href={wa("¡Hola Burger Planet! Quiero hacer un pedido 🍔")} target="_blank" rel="noopener" className="flex items-center gap-2 rounded-2xl bg-green-600 px-5 py-3 text-white shadow-lg shadow-green-900/20 transition hover:-translate-y-0.5">
                <WhatsappIcon />
                <span className="leading-tight"><span className="block text-[11px] opacity-90">Pedir por</span><b>WhatsApp</b></span>
              </a>
              {didi && (
                <a href={didi} target="_blank" rel="noopener" className="flex items-center gap-2 rounded-2xl bg-orange-500 px-5 py-3 text-white shadow-lg shadow-orange-900/20 transition hover:-translate-y-0.5">
                  <span className="text-2xl font-black leading-none">D</span>
                  <span className="leading-tight"><span className="block text-[11px] opacity-90">Pedir por</span><b>DiDi Food</b></span>
                </a>
              )}
              {uber && (
                <a href={uber} target="_blank" rel="noopener" className="flex items-center gap-2 rounded-2xl bg-zinc-950 px-5 py-3 text-white shadow-lg transition hover:-translate-y-0.5">
                  <span className="leading-tight"><span className="block text-[11px] opacity-90">Pedir por</span><b>Uber <span className="text-green-400">Eats</span></b></span>
                </a>
              )}
            </div>
            <a href={MENU_URL} className="mt-4 inline-flex items-center gap-2 text-sm font-bold text-orange-600 hover:underline">
              O pide en línea sin comisiones y recoge en tienda →
            </a>
          </div>
          <div className="relative mx-auto h-72 w-full max-w-lg sm:h-96 md:h-[440px]">
            <div
              className="pointer-events-none absolute"
              style={{ inset: "1.5rem 0 0 0", borderRadius: "42% 58% 46% 54% / 50% 44% 56% 50%", background: "linear-gradient(135deg, #fb923c, #ea580c)", boxShadow: "0 25px 50px -12px rgba(249,115,22,0.35)" }}
            />
            {hero?.image && (
              // eslint-disable-next-line @next/next/no-img-element -- foto del producto
              <img src={hero.image} alt={hero.name} className="absolute bottom-4 left-0 w-[78%] drop-shadow-[0_25px_25px_rgba(0,0,0,0.35)]" />
            )}
            {/* eslint-disable-next-line @next/next/no-img-element -- personaje */}
            <img src={`${ASSETS}/vaquero.webp`} alt="" className="absolute -right-2 top-0 w-[48%] rotate-6 drop-shadow-xl" />
          </div>
        </div>
      </section>

      {/* Categorías */}
      {categories.length > 0 && (
        <section className="mx-auto max-w-6xl px-5">
          <div className="grid grid-cols-4 gap-2 sm:gap-3 md:grid-cols-8">
            {categories.map((c) => (
              <a key={c.category} href={MENU_URL} className="group rounded-2xl border border-orange-100 bg-white p-2 text-center shadow-sm transition hover:-translate-y-1 hover:shadow-md">
                {/* eslint-disable-next-line @next/next/no-img-element -- foto del producto */}
                <img src={c.image} alt="" loading="lazy" className="mx-auto aspect-square w-full object-contain transition group-hover:scale-105" />
                <span className="block text-xs font-bold sm:text-sm">{c.label}</span>
                <span className="mx-auto mt-1 block h-1 w-6 rounded-full bg-orange-500" />
              </a>
            ))}
          </div>
        </section>
      )}

      {/* Especialidades */}
      {specials.length > 0 && (
        <section id="especialidades" className="mx-auto max-w-6xl scroll-mt-24 px-5 pt-16">
          <SectionTitle title="Nuestras especialidades" text="Cada hamburguesa tiene su personalidad. ¿Cuál eres tú?" />
          <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {specials.map((s) => (
              <article key={s.name} className="group relative overflow-hidden rounded-3xl border border-orange-100 bg-white shadow-sm transition hover:-translate-y-1 hover:shadow-lg">
                <div className="relative h-44 bg-gradient-to-br from-orange-500 to-orange-700">
                  <div className="absolute inset-0 opacity-20 [background-image:radial-gradient(white_1px,transparent_1px)] [background-size:14px_14px]" />
                  {/* eslint-disable-next-line @next/next/no-img-element -- foto del producto */}
                  <img src={s.product!.image} alt={s.product!.name} loading="lazy" className="absolute bottom-1 left-3 w-[70%] drop-shadow-[0_14px_14px_rgba(0,0,0,0.4)] transition group-hover:scale-105" />
                  {/* eslint-disable-next-line @next/next/no-img-element -- personaje */}
                  <img src={`${ASSETS}/${s.character}.webp`} alt="" loading="lazy" className={`absolute -right-3 -top-2 w-[46%] ${s.tilt} drop-shadow-lg transition group-hover:rotate-0`} />
                </div>
                <div className="p-4">
                  <div className="flex items-baseline justify-between gap-2">
                    <h3 className="text-xl font-extrabold italic">{s.title}</h3>
                    <span className="rounded-full bg-orange-100 px-2.5 py-0.5 text-sm font-extrabold text-orange-700">{price(s.product!.price)}</span>
                  </div>
                  {s.product!.description && <p className="mt-1 text-sm text-zinc-600">{s.product!.description.replace(/,\s*$/, ".")}</p>}
                </div>
              </article>
            ))}
            <a href={MENU_URL} className="flex flex-col items-center justify-center gap-2 rounded-3xl border-2 border-dashed border-orange-300 bg-orange-50 p-6 text-center font-extrabold text-orange-700 transition hover:bg-orange-100">
              <span className="text-4xl">🍔</span>
              Ver el menú completo
              <span className="text-sm font-semibold text-orange-600">Boneless, alitas, combos y más</span>
            </a>
          </div>
        </section>
      )}

      {/* Los más pedidos */}
      {favorites.length > 0 && (
        <section className="mx-auto max-w-6xl px-5 pt-16">
          <SectionTitle title="Los más pedidos" text="Lo que más se llevan nuestros clientes." />
          <div className="mt-8 grid grid-cols-2 gap-4 md:grid-cols-4">
            {favorites.map((p) => (
              <a key={String(p.id)} href={MENU_URL} className="rounded-3xl bg-white p-3 text-center shadow-sm transition hover:-translate-y-1 hover:shadow-md">
                {/* eslint-disable-next-line @next/next/no-img-element -- foto del producto */}
                <img src={p.image} alt={p.name} loading="lazy" className="mx-auto aspect-[4/3] w-full object-contain" />
                <b className="mt-1 block text-sm">{p.name}</b>
                <span className="text-sm font-extrabold text-orange-600">{price(p.price)}</span>
                {topIds.size > 0 && <span className="ml-1 text-xs">🔥</span>}
              </a>
            ))}
          </div>
        </section>
      )}

      {/* Nuestra historia */}
      <section id="nosotros" className="relative mt-16 scroll-mt-24 overflow-hidden bg-gradient-to-r from-orange-500 via-orange-500 to-orange-600 text-white">
        <div className="mx-auto grid max-w-6xl items-center gap-6 px-5 py-12 md:grid-cols-[0.8fr_1.2fr]">
          {/* eslint-disable-next-line @next/next/no-img-element -- personaje */}
          <img src={`${ASSETS}/hawaiana.webp`} alt="" loading="lazy" className="mx-auto w-64 -rotate-3 drop-shadow-2xl md:w-80" />
          <div>
            <h2 className="text-3xl font-extrabold italic md:text-5xl">Nuestra historia</h2>
            <p className="mt-4 text-lg font-semibold">En Burger Planet creamos más que hamburguesas: creamos buenos momentos.</p>
            <p className="mt-3 max-w-xl text-white/90">
              Somos un concepto 100% mexicano, nacido en Lerdo, Durango, de la pasión por la buena comida, el servicio cercano y los antojos que se disfrutan en compañía.
            </p>
          </div>
        </div>
      </section>

      {/* Pide donde quieras */}
      <section className="mx-auto max-w-6xl px-5 pt-16">
        <div className="relative grid items-center overflow-hidden rounded-[2rem] bg-zinc-950 text-white md:grid-cols-2">
          {/* eslint-disable-next-line @next/next/no-img-element -- personaje */}
          <img src={`${ASSETS}/newyork-calle.webp`} alt="" loading="lazy" className="h-72 w-full object-cover md:h-full" />
          <div className="p-7 md:p-10">
            <h2 className="text-3xl font-extrabold italic md:text-4xl">
              Pide <span className="text-orange-400">donde quieras</span>
            </h2>
            <p className="mt-3 text-white/80">Por WhatsApp, en DiDi Food, en Uber Eats o directo en nuestro menú en línea. Tú escoges, nosotros cocinamos.</p>
            <div className="mt-6 flex flex-wrap gap-2">
              <a href={wa("¡Hola Burger Planet! Quiero hacer un pedido 🍔")} target="_blank" rel="noopener" className="rounded-full bg-green-600 px-4 py-2 text-sm font-bold">WhatsApp</a>
              {didi && <a href={didi} target="_blank" rel="noopener" className="rounded-full bg-orange-500 px-4 py-2 text-sm font-bold">DiDi Food</a>}
              {uber && <a href={uber} target="_blank" rel="noopener" className="rounded-full bg-white px-4 py-2 text-sm font-bold text-zinc-950">Uber Eats</a>}
              <a href={MENU_URL} className="rounded-full border border-white/40 px-4 py-2 text-sm font-bold">Menú en línea</a>
            </div>
          </div>
        </div>
      </section>

      {/* Sucursal */}
      <section id="sucursal" className="mx-auto max-w-6xl scroll-mt-24 px-5 pt-16">
        <SectionTitle title="Nuestra sucursal" text="Visítanos y vive la experiencia Burger Planet." />
        <div className="mt-8 grid overflow-hidden rounded-3xl border border-orange-100 bg-white shadow-sm md:grid-cols-2">
          <iframe
            title="Mapa de Burger Planet Lerdo"
            src={`https://maps.google.com/maps?q=${encodeURIComponent(MAPS_QUERY)}&z=16&output=embed`}
            className="h-72 w-full md:h-full md:min-h-80"
            loading="lazy"
            referrerPolicy="no-referrer-when-downgrade"
          />
          <div className="relative p-6 md:p-8">
            {/* eslint-disable-next-line @next/next/no-img-element -- personaje */}
            <img src={`${ASSETS}/polaca.webp`} alt="" loading="lazy" className="absolute -right-2 bottom-2 hidden w-36 rotate-6 opacity-95 md:block" />
            <h3 className="flex items-center gap-2 text-2xl font-extrabold italic">📍 Sucursal Lerdo</h3>
            <address className="mt-3 not-italic text-zinc-700">
              {ADDRESS.map((line) => (
                <span key={line} className="block">{line}</span>
              ))}
            </address>
            {hours && (
              <p className="mt-4 text-sm">
                <b className="block">Horario</b>
                <span className="text-zinc-700">{hours}</span>
              </p>
            )}
            <div className="mt-6 flex flex-wrap gap-2">
              <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(MAPS_QUERY)}`} target="_blank" rel="noopener" className="rounded-full bg-orange-500 px-5 py-2.5 text-sm font-extrabold text-white hover:bg-orange-400">
                Cómo llegar →
              </a>
              <a href={MENU_URL} className="rounded-full border border-orange-300 px-5 py-2.5 text-sm font-extrabold text-orange-700 hover:bg-orange-50">
                Pedir para recoger
              </a>
            </div>
          </div>
        </div>
      </section>

      {/* Contacto */}
      <section id="contacto" className="mx-auto max-w-6xl scroll-mt-24 px-5 py-16">
        <div className="grid gap-4 rounded-3xl bg-white p-6 shadow-sm sm:grid-cols-2 lg:grid-cols-4">
          <h2 className="text-3xl font-extrabold italic sm:col-span-2 lg:col-span-4">Contacto</h2>
          <a href={wa("¡Hola Burger Planet!")} target="_blank" rel="noopener" className="flex items-start gap-3 rounded-2xl p-2 hover:bg-orange-50">
            <span className="mt-0.5 text-green-600"><WhatsappIcon /></span>
            <span><b className="block">WhatsApp</b><span className="text-zinc-700">{WHATSAPP_LABEL}</span><span className="block text-xs text-zinc-500">Solo mensajes</span></span>
          </a>
          <a href={`mailto:${EMAIL}`} className="flex items-start gap-3 rounded-2xl p-2 hover:bg-orange-50">
            <span className="text-2xl">✉️</span>
            <span><b className="block">Correo</b><span className="break-all text-zinc-700">{EMAIL}</span></span>
          </a>
          <a href={INSTAGRAM} target="_blank" rel="noopener" className="flex items-start gap-3 rounded-2xl p-2 hover:bg-orange-50">
            <span className="text-2xl">📸</span>
            <span><b className="block">Instagram</b><span className="text-zinc-700">@burgerplanet_mx</span></span>
          </a>
          <div className="flex items-start gap-3 p-2">
            <span className="text-2xl">🕒</span>
            <span><b className="block">Horario</b><span className="text-sm text-zinc-700">{hours || "Consulta nuestro menú en línea"}</span></span>
          </div>
        </div>
      </section>

      {/* Pie */}
      <footer className="bg-zinc-950 text-white">
        <div className="mx-auto flex max-w-6xl flex-col items-center gap-4 px-5 py-8 text-center md:flex-row md:text-left">
          {/* eslint-disable-next-line @next/next/no-img-element -- logo del negocio */}
          <img src={`${ASSETS}/logo.png`} alt="Burger Planet" className="h-12 w-auto" />
          <div className="text-xs text-white/70 md:ml-4">
            <p>© {new Date().getFullYear()} Burger Planet. Todos los derechos reservados.</p>
            <p>{ADDRESS.join(", ")}</p>
            <p>Burger Planet es un negocio de {OWNER}.</p>
          </div>
          <div className="flex gap-3 text-sm font-semibold md:ml-auto">
            <a href={MENU_URL} className="hover:text-orange-400">Menú</a>
            <a href="#sucursal" className="hover:text-orange-400">Sucursal</a>
            <a href="#contacto" className="hover:text-orange-400">Contacto</a>
          </div>
        </div>
      </footer>
    </div>
  );
}

function SectionTitle({ title, text }: { title: string; text: string }) {
  return (
    <div className="text-center">
      <h2 className="flex items-center justify-center gap-3 text-3xl font-extrabold italic md:text-4xl">
        <span className="hidden h-1.5 w-10 rounded-full bg-orange-500 sm:block" />
        {title}
        <span className="hidden h-1.5 w-10 rounded-full bg-orange-500 sm:block" />
      </h2>
      <p className="mt-2 text-zinc-600">{text}</p>
    </div>
  );
}

function WhatsappIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-7 w-7" fill="currentColor" aria-hidden>
      <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.8 11.9 11.9 0 0 0 4.6 4c1.7.7 2.3.8 3.2.6a2.7 2.7 0 0 0 1.8-1.3 2.2 2.2 0 0 0 .2-1.3c-.1-.1-.3-.2-.5-.3Z" />
    </svg>
  );
}
