/**
 * Página de inicio de Burger Planet: burgerplanet.com.mx (la raíz del dominio
 * muestra esta página; /nosotros la de Nosotros; cualquier otra ruta, como el
 * /Landing-Page/ de los QR impresos, sigue llevando al menú digital). Ver
 * lib/domain-redirects.ts.
 *
 * Todo lo que cambia (productos, fotos, precios, promociones diarias, horario,
 * ligas de DiDi/Uber y el Club BP) sale en vivo del menú digital y del club en
 * B-POS: si el dueño lo cambia allá, cambia aquí. Los textos vienen del
 * documento de identidad aprobado. Personajes en public/sitio/burger-planet/.
 */
import type { Metadata } from "next";
import { Poppins } from "next/font/google";
import { isSoldOut, publicHoursLabel } from "@/lib/digital-menu";
import { DAY_NAMES, cleanSchedule } from "@/lib/sale-schedule";
import {
  ADDRESS, ASSETS, CLUB_URL, EMAIL, FACEBOOK, ICONS, INSTAGRAM, MAPS_QUERY, MENU_URL, WA_ORDER, WHATSAPP_LABEL,
  SectionTitle, SiteFooter, orderChannels, SiteHeader, WhatsappIcon, loadClub, loadMenu, price, siteLinks, wa, type Club, type Product,
} from "./shared";

export const dynamic = "force-dynamic";

const poppins = Poppins({ subsets: ["latin"], weight: ["400", "600", "800"], style: ["normal", "italic"] });

export const metadata: Metadata = {
  title: "Burger Planet · Hamburguesas que se disfrutan en serio · Lerdo, Durango",
  description:
    "Recetas originales, ingredientes de calidad y combinaciones inspiradas en sabores del mundo. Hamburguesas, boneless, alitas y más en Lerdo, Durango. Pide por WhatsApp, DiDi Food, Uber Eats o en línea.",
  icons: ICONS,
  // Verificación del dominio en Meta (portafolio Burger Planet)
  other: { "facebook-domain-verification": "6whlgxujxhw2qq9636gsjh30n147o4" },
  openGraph: { title: "Burger Planet", description: "Hamburguesas que se disfrutan en serio. Calidad en cada detalle, sabor al alcance de todos.", images: [`${ASSETS}/newyork-calle.webp`] },
};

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
  { category: "Otras Delicias", label: "Complementos", prefer: "Aros de Cebolla" },
  { category: "Combos", label: "Combos", prefer: "Combo Clasico BP" },
  { category: "Bebidas", label: "Bebidas", prefer: "Coca-Cola 600ml" },
  { category: "Postres", label: "Postres", prefer: "Cheesecake" },
];

/** Categoría del menú digital que se muestra como "Promociones" */
const PROMO_CATEGORY = "Promociones Diarias";

/** Liga al menú digital que abre ese producto (y si ya no está, lo busca por nombre) */
function productUrl(p: Product) {
  return `${MENU_URL}?producto=${encodeURIComponent(String(p.id))}&buscar=${encodeURIComponent(p.name)}`;
}

/** Día de la semana en Lerdo (0 = domingo); el servidor corre en UTC */
function todayInLerdo() {
  const day = new Intl.DateTimeFormat("en-US", { timeZone: "America/Mexico_City", weekday: "short" }).format(new Date());
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(day);
}

/** Días de la promo según su horario de venta en el menú digital ("Viernes", "Todos los días") */
function promoDays(p: Product) {
  const days = cleanSchedule(p.saleSchedule || undefined)?.days || [];
  if (days.length === 0) return { label: "Todos los días", today: true };
  return { label: days.map((d) => DAY_NAMES[d]).join(" y "), today: days.includes(todayInLerdo()) };
}

export default async function BurgerPlanetHome() {
  const [data, club, links] = await Promise.all([loadMenu(), loadClub(), siteLinks()]);
  const hidden = new Set((data?.menu.hidden || []).map(String));
  const products = (data?.products || []).filter((p) => Number(p.price) > 0 && !hidden.has(String(p.id)));
  const byName = (name: string) => products.find((p) => p.name === name);
  const { didi, uber } = orderChannels(data);
  const hours = data ? publicHoursLabel(data.menu) : "";
  const hero = byName("Hamburguesa Kansas City") || byName("Hamburguesa NewYork BBQ") || byName("Hamburguesa Mexicana");

  const categories = CATEGORIES.map((c) => {
    const list = products.filter((p) => p.category === c.category && p.image);
    const pick = list.find((p) => p.name === c.prefer) || list[0];
    return pick ? { ...c, image: pick.image! } : null;
  }).filter(Boolean) as (typeof CATEGORIES[number] & { image: string })[];

  const specials = SPECIALS.map((s) => ({ ...s, product: byName(s.name) })).filter((s) => s.product);

  const promos = products
    .filter((p) => p.category === PROMO_CATEGORY)
    .map((p) => ({ ...p, soldOut: data ? isSoldOut(data.menu, Number(p.id)) : false, days: promoDays(p) }));

  const favorites = (data?.top || [])
    .map((t) => products.find((p) => String(p.id) === String(t.id)))
    .filter((p): p is Product => Boolean(p?.image) && p!.category !== PROMO_CATEGORY)
    .slice(0, 4);

  const channel = club?.links.whatsapp?.includes("whatsapp.com/channel") ? club.links.whatsapp : "";

  return (
    <div className={`${poppins.className} min-h-screen bg-[#fff6ec] text-zinc-900`} style={{ colorScheme: "light" }}>
      <SiteHeader links={links} active="inicio" order={{ didi, uber }} />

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
              Recetas originales, ingredientes de calidad y combinaciones inspiradas en sabores del mundo.
            </p>
            <p className="mt-2 max-w-md font-bold text-zinc-900">Mucho sabor. Grandes detalles. Una experiencia para todos.</p>
            <div className="mt-7 flex flex-wrap gap-3">
              <a href={WA_ORDER} target="_blank" rel="noopener" className="flex items-center gap-2 rounded-2xl bg-green-600 px-5 py-3 text-white shadow-lg shadow-green-900/20 transition hover:-translate-y-0.5">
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
            <DirectOrder />

          </div>
          <div className="relative mx-auto h-72 w-full max-w-lg sm:h-96 md:h-[440px]">
            <div
              className="pointer-events-none absolute"
              style={{ inset: "1.5rem 0 0 0", borderRadius: "42% 58% 46% 54% / 50% 44% 56% 50%", background: "linear-gradient(135deg, #fb923c, #ea580c)", boxShadow: "0 25px 50px -12px rgba(249,115,22,0.35)" }}
            />
            {/* El vaquero (Kansas City) grande y detrás de la hamburguesa */}
            {/* eslint-disable-next-line @next/next/no-img-element -- personaje */}
            <img src={`${ASSETS}/vaquero.webp`} alt="" className="absolute -right-10 -top-4 w-[86%] rotate-6 drop-shadow-xl" />
            {hero?.image && (
              // eslint-disable-next-line @next/next/no-img-element -- foto del producto
              <img src={hero.image} alt={hero.name} className="absolute bottom-4 left-0 w-[78%] drop-shadow-[0_25px_25px_rgba(0,0,0,0.35)]" />
            )}
          </div>
        </div>
      </section>

      {/* Categorías */}
      {categories.length > 0 && (
        <section className="mx-auto max-w-6xl px-5">
          <div className="-mx-5 flex gap-3 overflow-x-auto px-5 pb-3 pt-1 md:mx-0 md:grid md:grid-cols-8 md:overflow-visible md:px-0">
            {categories.map((c) => (
              <a key={c.category} href={`${MENU_URL}?categoria=${encodeURIComponent(c.category)}`} style={{ containerType: "inline-size" }} className="group w-28 shrink-0 overflow-hidden rounded-2xl border border-orange-100 bg-white p-2 text-center shadow-sm transition hover:-translate-y-1 hover:shadow-md md:w-auto">
                {/* eslint-disable-next-line @next/next/no-img-element -- foto del producto */}
                <img src={c.image} alt="" loading="lazy" className="mx-auto aspect-square w-full object-contain transition group-hover:scale-105" />
                <span className="block overflow-hidden whitespace-nowrap font-bold" style={{ fontSize: "min(0.875rem, 12cqw)" }}>{c.label}</span>
                <span className="mx-auto mt-1 block h-1 w-6 rounded-full bg-orange-500" />
              </a>
            ))}
          </div>
        </section>
      )}

      {/* Especialidades */}
      {specials.length > 0 && (
        <section id="especialidades" className="mx-auto max-w-6xl scroll-mt-24 px-5 pt-16">
          <SectionTitle
            kicker="Especialidades"
            title="Un mundo de sabores por descubrir"
            text="Cada especialidad tiene su propia personalidad. Descubre nuestras combinaciones inspiradas en diferentes lugares del mundo y encuentra tu nueva favorita."
          />
          <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {specials.map((s) => (
              <a key={s.name} href={productUrl(s.product!)} className="group relative block overflow-hidden rounded-3xl border border-orange-100 bg-white shadow-sm transition hover:-translate-y-1 hover:shadow-lg">
                <div className="relative h-44 bg-gradient-to-br from-orange-500 to-orange-700">
                  <div className="absolute inset-0 opacity-20 [background-image:radial-gradient(white_1px,transparent_1px)] [background-size:14px_14px]" />
                  {/* eslint-disable-next-line @next/next/no-img-element -- foto del producto */}
                  <img src={s.product!.image} alt={s.product!.name} loading="lazy" className="absolute bottom-1 left-3 w-[70%] drop-shadow-[0_14px_14px_rgba(0,0,0,0.4)] transition group-hover:scale-105" />
                  {/* eslint-disable-next-line @next/next/no-img-element -- personaje */}
                  <img src={`${ASSETS}/${s.character}.webp`} alt="" loading="lazy" className={`absolute -right-3 -top-2 max-h-[112%] w-[46%] object-contain object-top ${s.tilt} drop-shadow-lg transition group-hover:rotate-0`} />
                </div>
                <div className="p-4">
                  <div className="flex items-baseline justify-between gap-2">
                    <h3 className="text-xl font-extrabold italic">{s.title}</h3>
                    <span className="relative z-10 rounded-full bg-orange-100 px-2.5 py-0.5 text-sm font-extrabold text-orange-700">{price(s.product!.price)}</span>
                  </div>
                  {s.product!.description && <p className="mt-1 text-sm text-zinc-600">{s.product!.description.replace(/,\s*$/, ".")}</p>}
                </div>
              </a>
            ))}
            <a href={MENU_URL} className="flex flex-col items-center justify-center gap-2 rounded-3xl border-2 border-dashed border-orange-300 bg-orange-50 p-6 text-center font-extrabold text-orange-700 transition hover:bg-orange-100">
              <span className="text-4xl">🍔</span>
              Ver especialidades
              <span className="text-sm font-semibold text-orange-600">y todo el menú: boneless, alitas, combos y más</span>
            </a>
          </div>
        </section>
      )}

      {/* Los más pedidos (antes que las promociones, a petición del dueño) */}
      {favorites.length > 0 && (
        <section className="mx-auto max-w-6xl px-5 pt-16">
          <SectionTitle title="Los más pedidos" text="Lo que más disfrutan nuestros clientes." />
          <div className="mt-8 grid grid-cols-2 gap-4 md:grid-cols-4">
            {favorites.map((p) => (
              <a key={String(p.id)} href={productUrl(p)} className="rounded-3xl bg-white p-3 text-center shadow-sm transition hover:-translate-y-1 hover:shadow-md">
                {/* eslint-disable-next-line @next/next/no-img-element -- foto del producto */}
                <img src={p.image} alt={p.name} loading="lazy" className="mx-auto aspect-[4/3] w-full object-contain" />
                <b className="mt-1 block text-sm">{p.name}</b>
                <span className="text-sm font-extrabold text-orange-600">{price(p.price)}</span>
              </a>
            ))}
          </div>
        </section>
      )}

      {/* Promociones: visor de "Promociones Diarias" del menú digital; en gris las que no son de hoy */}
      {promos.length > 0 && (
        <section id="promociones" className="mx-auto max-w-6xl scroll-mt-24 px-5 pt-16">
          <SectionTitle kicker="Promociones" title="Promociones diarias" text="Cada día tiene su promo: las de hoy están a color. Se pueden pedir directo en nuestro menú en línea." />
          <div className="mt-8 grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-6">
            {promos.map((p) => (
              <a key={String(p.id)} href={productUrl(p)} className={`relative flex flex-col rounded-3xl border border-orange-100 bg-white p-3 text-center shadow-sm transition hover:-translate-y-1 hover:shadow-md ${p.soldOut ? "opacity-60" : ""}`}>
                <span className="absolute z-10 flex items-center gap-1.5" style={{ top: 8, left: 8, right: 8 }}>
                  <span className="shrink-0 rounded-full bg-orange-500 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-white">Promo</span>
                  <span className="truncate text-xs font-extrabold uppercase text-orange-600">{p.days.label}</span>
                </span>
                {p.image ? (
                  // eslint-disable-next-line @next/next/no-img-element -- foto del producto
                  <img src={p.image} alt={p.name} loading="lazy" className="mx-auto aspect-square w-full object-contain" style={p.days.today ? undefined : { filter: "grayscale(1)", opacity: 0.5 }} />
                ) : (
                  <span className="flex aspect-square w-full items-center justify-center rounded-2xl bg-orange-50 text-5xl">🍔</span>
                )}
                <b className="mt-2 block text-sm leading-snug">{p.name}</b>
                {p.description && <span className="mt-0.5 block text-xs text-zinc-500">{p.description}</span>}
                <span className={`mt-auto pt-1 text-lg font-extrabold ${p.days.today ? "text-orange-600" : "text-zinc-400"}`}>{price(p.price)}</span>
                {p.soldOut ? (
                  <span className="text-xs font-bold text-zinc-500">Agotado por hoy</span>
                ) : !p.days.today ? (
                  <span className="text-xs font-bold text-zinc-500">Disponible el {p.days.label.toLowerCase()}</span>
                ) : p.days.label !== "Todos los días" ? (
                  <span className="text-xs font-extrabold text-green-700">¡Hoy!</span>
                ) : null}
              </a>
            ))}
          </div>
          <p className="mt-4 text-center">
            <a href={`${MENU_URL}?categoria=${encodeURIComponent(PROMO_CATEGORY)}`} className="inline-block rounded-full bg-orange-500 px-6 py-3 text-sm font-extrabold text-white hover:bg-orange-400">Pedir promociones →</a>
          </p>
        </section>
      )}

      {/* Nuestra historia (resumen) */}
      <section id="historia" className="relative mt-16 scroll-mt-24 overflow-hidden bg-gradient-to-r from-orange-500 via-orange-500 to-orange-600 text-white">
        <div className="mx-auto grid max-w-6xl items-center gap-6 px-5 py-12 md:grid-cols-[0.8fr_1.2fr]">
          {/* eslint-disable-next-line @next/next/no-img-element -- personaje */}
          <img src={`${ASSETS}/hawaiana.webp`} alt="" loading="lazy" className="mx-auto w-64 -rotate-3 drop-shadow-2xl md:w-80" />
          <div>
            <h2 className="text-3xl font-extrabold italic md:text-5xl">Nuestra historia</h2>
            <p className="mt-4 text-lg font-semibold">En Burger Planet creamos más que hamburguesas: creamos buenos momentos.</p>
            <p className="mt-3 max-w-xl text-white/90">
              Somos un concepto 100% mexicano, nacido en Lerdo, Durango, de la pasión por la buena comida, el servicio cercano y los antojos que se disfrutan en compañía.
            </p>
            <a href={links.nosotros} className="mt-6 inline-block rounded-full bg-zinc-950 px-6 py-3 text-sm font-extrabold text-white transition hover:bg-zinc-800">
              Conoce Burger Planet →
            </a>
          </div>
        </div>
      </section>

      {/* Club BP */}
      {club && <ClubSection club={club} />}

      {/* Sucursales */}
      <section id="sucursales" className="mx-auto max-w-6xl scroll-mt-24 px-5 pt-16">
        <SectionTitle kicker="Sucursales" title="Siempre es un gusto recibirte" text="Encuentra Burger Planet, conoce nuestra ubicación y ven a disfrutar tus especialidades favoritas." />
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
            <p className="mt-4 font-bold text-orange-700">Aquí siempre hay un lugar para ti.</p>
            <div className="mt-5 flex flex-wrap gap-2">
              <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(MAPS_QUERY)}`} target="_blank" rel="noopener" className="rounded-full bg-orange-500 px-5 py-3 text-sm font-extrabold text-white hover:bg-orange-400">
                Cómo llegar →
              </a>
              <a href={MENU_URL} className="rounded-full border border-orange-300 px-5 py-3 text-sm font-extrabold text-orange-700 hover:bg-orange-50">
                Pedir en línea
              </a>
            </div>
          </div>
        </div>
      </section>

      {/* Contacto */}
      <section id="contacto" className="mx-auto max-w-6xl scroll-mt-24 px-5 py-16">
        <div className="grid gap-4 rounded-3xl bg-white p-6 shadow-sm sm:grid-cols-2 lg:grid-cols-3">
          <h2 className="text-3xl font-extrabold italic sm:col-span-2 lg:col-span-3">Contacto</h2>
          <a href={wa("¡Hola Burger Planet!")} target="_blank" rel="noopener" className="flex items-start gap-3 rounded-2xl p-2 hover:bg-orange-50">
            <span className="mt-0.5 text-green-600"><WhatsappIcon /></span>
            <span><b className="block">WhatsApp</b><span className="text-zinc-700">{WHATSAPP_LABEL}</span><span className="block text-xs text-zinc-500">Solo mensajes</span></span>
          </a>
          <a href={`mailto:${EMAIL}`} className="flex items-start gap-3 rounded-2xl p-2 hover:bg-orange-50">
            <span className="text-2xl">✉️</span>
            <span><b className="block">Correo</b><span className="break-all text-zinc-700">{EMAIL}</span></span>
          </a>
          <div className="flex items-start gap-3 p-2">
            <span className="text-2xl">🕒</span>
            <span><b className="block">Horario</b><span className="text-sm text-zinc-700">{hours || "Consulta nuestro menú en línea"}</span></span>
          </div>
          <a href={FACEBOOK} target="_blank" rel="noopener" className="flex items-start gap-3 rounded-2xl p-2 hover:bg-orange-50">
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#1877f2] text-sm font-black text-white">f</span>
            <span><b className="block">Facebook</b><span className="text-zinc-700">Burger Planet</span></span>
          </a>
          <a href={INSTAGRAM} target="_blank" rel="noopener" className="flex items-start gap-3 rounded-2xl p-2 hover:bg-orange-50">
            <span className="text-2xl">📸</span>
            <span><b className="block">Instagram</b><span className="text-zinc-700">@burgerplanet_mx</span></span>
          </a>
          {channel && (
            <a href={channel} target="_blank" rel="noopener" className="flex items-start gap-3 rounded-2xl p-2 hover:bg-orange-50">
              <span className="text-2xl">📣</span>
              <span><b className="block">Canal de WhatsApp</b><span className="text-zinc-700">Entérate de promos y rifas</span></span>
            </a>
          )}
        </div>
      </section>

      <SiteFooter links={links} />
    </div>
  );
}

/** Pedido directo en el menú digital: a domicilio o para recoger, sin comisiones de apps */
function DirectOrder() {
  return (
    <a href={MENU_URL} className="group mt-4 flex max-w-xl items-center gap-3 rounded-2xl border-2 border-orange-400 bg-white p-3 pr-4 shadow-md transition hover:-translate-y-0.5 hover:border-orange-500">
      {/* eslint-disable-next-line @next/next/no-img-element -- logo del negocio */}
      <img src={`${ASSETS}/logo.png`} alt="" className="h-12 w-12 shrink-0 rounded-xl bg-zinc-950 object-contain p-1" />
      <span className="min-w-0 flex-1 leading-snug">
        <b className="block text-base text-zinc-900">Pide directo a Burger Planet</b>
        <span className="block text-sm text-zinc-700">En nuestro menú digital: 🛵 a domicilio o 🏪 para recoger</span>
        <span className="mt-1 inline-block rounded-full bg-green-100 px-2 py-0.5 text-xs font-extrabold text-green-800">💰 Mejor precio: sin comisiones de DiDi ni Uber</span>
      </span>
      <span className="shrink-0 text-2xl font-black text-orange-500 transition group-hover:translate-x-1">→</span>
    </a>
  );
}

/** Club BP: beneficios + cómo funciona, con lo configurado en B-POS (en vivo) */
function ClubSection({ club }: { club: Club }) {
  const goal = Math.min(Math.max(club.stampsGoal || 0, 0), 12);
  const benefits = [
    { icon: "💸", title: "Mejores precios", text: "Precios y descuentos especiales solo para socios." },
    { icon: "🎁", title: "Productos gratis", text: club.kind === "sellos" && club.stampReward ? `Llena tu tarjeta de sellos y llévate: ${club.stampReward.toLowerCase()}.` : "Junta y canjea por productos gratis." },
    { icon: "🔥", title: "Promociones exclusivas", text: "Promos pensadas solo para los miembros del club." },
    { icon: "🎟️", title: "Rifas y sorpresas", text: "De vez en cuando hacemos rifas para nuestros socios." },
  ];
  return (
    <section id="club" className="mx-auto max-w-6xl scroll-mt-24 px-5 pt-16">
      <div className="relative overflow-hidden rounded-[2rem] bg-zinc-950 text-white">
        <div className="grid items-center gap-6 p-7 md:grid-cols-[1.3fr_0.7fr] md:p-10">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-orange-400">Club BP</p>
            <h2 className="mt-1 text-3xl font-extrabold italic md:text-4xl">Ser parte de Burger Planet tiene sus beneficios.</h2>
            <p className="mt-3 max-w-xl text-white/80">
              Únete al Club BP y disfruta de recompensas y promociones especiales pensadas para agradecer tu preferencia.
            </p>

            <div className="mt-6 grid gap-3 sm:grid-cols-2">
              {benefits.map((b) => (
                <div key={b.title} className="flex gap-3 rounded-2xl bg-white/5 p-3">
                  <span className="text-2xl">{b.icon}</span>
                  <span><b className="block">{b.title}</b><span className="text-sm text-white/70">{b.text}</span></span>
                </div>
              ))}
            </div>

            {/* Cómo funciona (tal cual está en B-POS) */}
            <div className="mt-6 rounded-2xl border border-orange-400/40 bg-orange-500/10 p-4">
              <b className="text-orange-300">¿Cómo funciona?</b>
              {club.how && <p className="mt-1 text-white/90">{club.how}</p>}
              {club.kind === "sellos" && goal > 0 && (
                <div className="mt-3 flex flex-wrap items-center gap-2" aria-label={`${goal} sellos para tu premio`}>
                  {Array.from({ length: goal }, (_, i) => (
                    <span key={i} className={`flex h-9 w-9 items-center justify-center rounded-full border-2 text-sm font-extrabold ${i === goal - 1 ? "border-orange-400 bg-orange-500 text-white" : "border-white/40 text-white/70"}`}>
                      {i === goal - 1 ? "🍔" : i + 1}
                    </span>
                  ))}
                  {club.stampReward && <span className="ml-1 text-sm font-bold text-orange-300">= {club.stampReward}</span>}
                </div>
              )}
              {club.kind !== "sellos" && club.rewards.length > 0 && (
                <ul className="mt-2 grid gap-1 text-sm text-white/90">
                  {club.rewards.map((r) => (
                    <li key={r.name}>⭐ <b>{r.points} {club.kind === "puntos" ? "puntos" : "pesos"}</b> → {r.name}</li>
                  ))}
                </ul>
              )}
              {club.welcome && <p className="mt-3 text-sm">🎉 <b>Regalo de bienvenida:</b> {club.welcome}</p>}
            </div>

            <div className="mt-6 flex flex-wrap items-center gap-3">
              <a href={CLUB_URL} className="rounded-full bg-orange-500 px-6 py-3 text-sm font-extrabold text-white transition hover:bg-orange-400">
                Únete al Club BP →
              </a>
              <span className="text-sm font-semibold text-white/70">Porque nuestros clientes son parte de nuestra familia.</span>
            </div>
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element -- personaje */}
          <img src={`${ASSETS}/mexicana.webp`} alt="" loading="lazy" className="mx-auto hidden w-64 rotate-3 drop-shadow-2xl md:block" />
        </div>
      </div>
    </section>
  );
}
