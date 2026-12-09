/**
 * Piezas compartidas del sitio de Burger Planet (inicio y Nosotros): datos del
 * negocio, carga del menú en vivo, barra de arriba y pie de página.
 *
 * Textos e identidad: documento "Burger Planet · Identidad y contenidos web"
 * (aprobado por el dueño). Burger Planet NO es temática espacial: el nombre es
 * un mundo de sabores inspirados en países; nada de cohetes ni planetas.
 */
import { headers } from "next/headers";
import { createClient } from "@supabase/supabase-js";
import type { SaleSchedule } from "@/lib/sale-schedule";
import { MenuCloser } from "./MenuCloser";
import { OrderButton } from "./OrderButton";
import { HomeLogo } from "./HomeLogo";
import { SUPABASE_KEY, SUPABASE_URL } from "@/lib/supabase/client";
import { normalizeDigitalMenu, type DigitalMenuSettings } from "@/lib/digital-menu";

export const SLUG = "burger-planet";
export const MENU_URL = `https://www.bpos.com.mx/m/${SLUG}`;
export const CLUB_URL = `https://www.bpos.com.mx/fidelidad/${SLUG}`;
export const ASSETS = "/sitio/burger-planet";
export const WHATSAPP = "525631820373";
export const WHATSAPP_LABEL = "56 3182 0373";
export const EMAIL = "contacto@burgerplanet.com.mx";
export const INSTAGRAM = "https://www.instagram.com/burgerplanet_mx/";
export const FACEBOOK = "https://www.facebook.com/share/1DqBcws1XX/";
export const ADDRESS = ["Prol. Francisco I. Madero 364 Nte.", "Col. Niños Héroes, Lerdo, Durango", "C.P. 35158"];
export const MAPS_QUERY = "Prol. Francisco I. Madero 364 Nte, Niños Héroes, 35158 Lerdo, Durango";
export const OWNER = "Tomas Gerardo Chavarria Coronado";
export const ICONS = { icon: `${ASSETS}/logo.png`, apple: `${ASSETS}/logo.png` };

export type Product = { id: number | string; name: string; category?: string; price: number | string; image?: string; description?: string | null; saleSchedule?: SaleSchedule | null };
export type MenuData = { business: { name: string; logo: string }; menu: DigitalMenuSettings; products: Product[]; top: { id: number | string; qty: number }[] };

export async function loadMenu(): Promise<MenuData | null> {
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

/** Club del restaurante, tal como está configurado en B-POS (en vivo) */
export type Club = {
  enabled: boolean;
  name: string;
  kind: "puntos" | "sellos" | "cashback";
  how: string;
  welcome: string;
  rewards: { name: string; points: number }[];
  stampsGoal: number;
  stampReward: string;
  links: Partial<Record<string, string>>;
};

export async function loadClub(): Promise<Club | null> {
  try {
    const res = await fetch("https://www.bpos.com.mx/api/cuenta/club", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ slug: SLUG }),
      cache: "no-store",
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { club?: Club };
    return data.club?.enabled ? data.club : null;
  } catch {
    return null;
  }
}

export const price = (n: number | string) => {
  const v = Number(n);
  return `$${Number.isInteger(v) ? v : v.toFixed(2)}`;
};

export const wa = (text: string) => `https://wa.me/${WHATSAPP}?text=${encodeURIComponent(text)}`;
export const WA_ORDER = wa("¡Hola Burger Planet! Quiero hacer un pedido 🍔");

/**
 * Ligas internas. En burgerplanet.com.mx la página vive en "/" y "/nosotros";
 * vista desde www.bpos.com.mx (pruebas) vive bajo /sitio/burger-planet.
 */
export async function siteLinks() {
  const host = ((await headers()).get("host") || "").toLowerCase();
  const own = host.endsWith("burgerplanet.com.mx");
  const home = own ? "/" : ASSETS;
  return { home, nosotros: own ? "/nosotros" : `${ASSETS}/nosotros` };
}

type Links = Awaited<ReturnType<typeof siteLinks>>;

/** Ligas de DiDi y Uber tal como están prendidas en el menú digital de B-POS */
export function orderChannels(data: MenuData | null) {
  const channels = data?.menu.design.channels;
  return {
    didi: channels?.didi?.on && channels.didi.url ? channels.didi.url : "",
    uber: channels?.uber?.on && channels.uber.url ? channels.uber.url : "",
  };
}

export function SiteHeader({ links, active, order }: { links: Links; active: "inicio" | "nosotros"; order: { didi: string; uber: string } }) {
  const homeAnchor = (id: string) => (active === "inicio" ? `#${id}` : `${links.home}#${id}`);
  const items = [
    { label: "Inicio", href: active === "inicio" ? "#inicio" : links.home, on: active === "inicio" },
    { label: "Menú", href: MENU_URL, on: false },
    { label: "Promociones", href: homeAnchor("promociones"), on: false },
    { label: "Nosotros", href: links.nosotros, on: active === "nosotros" },
    { label: "Sucursales", href: homeAnchor("sucursales"), on: false },
    { label: "Contacto", href: homeAnchor("contacto"), on: false },
  ];
  return (
    <header className="sticky top-0 z-40 px-3 pt-3">
      <nav className="mx-auto flex max-w-6xl items-center gap-3 rounded-full bg-zinc-950 px-4 py-2 shadow-xl shadow-orange-900/20">
        <HomeLogo href={links.home} onHome={active === "inicio"}>
          {/* eslint-disable-next-line @next/next/no-img-element -- logo del negocio */}
          <img src={`${ASSETS}/logo.png`} alt="Burger Planet" className="h-10 w-auto" />
        </HomeLogo>
        <div className="ml-auto hidden items-center gap-1 text-sm font-semibold text-white lg:flex">
          {items.map((i) => (
            <a key={i.label} href={i.href} className={`rounded-full px-3 py-1.5 ${i.on ? "bg-orange-500" : "hover:bg-white/10"}`}>
              {i.label}
            </a>
          ))}
        </div>
        <OrderButton menuUrl={MENU_URL} whatsapp={WA_ORDER} didi={order.didi} uber={order.uber} logo={`${ASSETS}/logo.png`} />
        <MenuCloser />
        <details data-bp-menu className="relative lg:hidden">
          <summary className="flex h-10 w-10 cursor-pointer list-none items-center justify-center rounded-full text-2xl text-white [&::-webkit-details-marker]:hidden" aria-label="Abrir menú">
            ☰
          </summary>
          <div className="absolute right-0 mt-3 grid w-52 gap-1 rounded-2xl bg-zinc-950 p-2 text-base font-semibold text-white shadow-xl">
            {items.map((i) => (
              <a key={i.label} href={i.href} className={`rounded-xl px-3 py-2.5 ${i.on ? "bg-orange-500" : "hover:bg-white/10"}`}>
                {i.label}
              </a>
            ))}
          </div>
        </details>
      </nav>
    </header>
  );
}

export function SiteFooter({ links }: { links: Links }) {
  return (
    <footer className="bg-zinc-950 text-white">
      <div className="mx-auto flex max-w-6xl flex-col items-center gap-4 px-5 py-8 text-center md:flex-row md:text-left">
        {/* eslint-disable-next-line @next/next/no-img-element -- logo del negocio */}
        <img src={`${ASSETS}/logo.png`} alt="Burger Planet" className="h-12 w-auto" />
        <div className="text-xs text-white/70 md:ml-4">
          <p className="font-semibold text-white">Calidad en cada detalle. Sabor al alcance de todos.</p>
          <p>© {new Date().getFullYear()} Burger Planet. Todos los derechos reservados.</p>
          <p>{ADDRESS.join(", ")}</p>
          <p>Burger Planet es un negocio de {OWNER}.</p>
        </div>
        <div className="flex flex-wrap justify-center gap-3 text-sm font-semibold md:ml-auto">
          <a href={MENU_URL} className="hover:text-orange-400">Menú</a>
          <a href={links.nosotros} className="hover:text-orange-400">Nosotros</a>
          <a href={`${links.home}#sucursales`} className="hover:text-orange-400">Sucursales</a>
          <a href={`${links.home}#contacto`} className="hover:text-orange-400">Contacto</a>
        </div>
      </div>
    </footer>
  );
}

export function SectionTitle({ title, text, kicker }: { title: string; text?: string; kicker?: string }) {
  return (
    <div className="text-center">
      {kicker && <p className="mb-2 text-xs font-bold uppercase tracking-widest text-orange-600">{kicker}</p>}
      <h2 className="flex items-center justify-center gap-3 text-3xl font-extrabold italic md:text-4xl">
        <span className="hidden h-1.5 w-10 rounded-full bg-orange-500 sm:block" />
        {title}
        <span className="hidden h-1.5 w-10 rounded-full bg-orange-500 sm:block" />
      </h2>
      {text && <p className="mx-auto mt-3 max-w-2xl text-zinc-600">{text}</p>}
    </div>
  );
}

export function WhatsappIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-7 w-7" fill="currentColor" aria-hidden>
      <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.8 11.9 11.9 0 0 0 4.6 4c1.7.7 2.3.8 3.2.6a2.7 2.7 0 0 0 1.8-1.3 2.2 2.2 0 0 0 .2-1.3c-.1-.1-.3-.2-.5-.3Z" />
    </svg>
  );
}
