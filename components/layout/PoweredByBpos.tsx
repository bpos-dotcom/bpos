"use client";
/**
 * Leyenda chica en gris al final de las páginas que B-POS genera para los
 * negocios (menú digital, sitio propio, club, cupón, "avisar entregado"):
 * "Powered by B-POS · Contrata ahora (14 días de prueba gratis)". El clic se
 * cuenta en /api/bpos-prueba y lleva a bpos.com.mx.
 */
import { usePathname } from "next/navigation";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { TRIAL_DAYS } from "@/lib/plans";
import { poweredHref, poweredSource } from "@/lib/growth-sources";

const noop = () => () => undefined;

/** Color de fondo de la página (el primer fondo no transparente bajando desde su contenedor) */
function pageBackground(el: Element | null) {
  for (let node = el, depth = 0; node && depth < 5; node = node.firstElementChild, depth++) {
    const bg = getComputedStyle(node).backgroundColor;
    if (bg && bg !== "transparent" && !/rgba\(0, 0, 0, 0\)/.test(bg)) return bg;
  }
  return "";
}

export function PoweredByBpos() {
  const pathname = usePathname() || "/";
  // El dominio solo se sabe en el navegador (burgerplanet.com.mx muestra su sitio en "/")
  const host = useSyncExternalStore(noop, () => window.location.hostname.toLowerCase(), () => null);
  const source = host === null ? null : poweredSource(pathname, host);
  const ref = useRef<HTMLElement>(null);
  // Toma el fondo de la página para no quedar en una franja negra (y lo sigue si cambian a modo claro/oscuro)
  useEffect(() => {
    if (!source) return;
    const paint = () => {
      const el = ref.current;
      if (el) el.style.backgroundColor = pageBackground(el.previousElementSibling);
    };
    paint();
    const timer = window.setInterval(paint, 1500);
    return () => window.clearInterval(timer);
  }, [source, pathname]);
  if (!source) return null;
  // El menú tiene el botón del pedido fijo abajo: deja espacio para que no tape la leyenda
  const menu = source.startsWith("menu:") || source.startsWith("sitio:");
  return (
    <footer ref={ref} className={`bpos-powered w-full px-4 pt-3 text-center text-[11px] leading-snug text-zinc-500 ${menu ? "pb-28" : "pb-4"}`}>
      <a href={poweredHref(source)} target="_blank" rel="noopener" className="hover:text-zinc-300 hover:underline">
        Powered by B-POS · Contrata ahora ({TRIAL_DAYS} días de prueba gratis)
      </a>
    </footer>
  );
}
