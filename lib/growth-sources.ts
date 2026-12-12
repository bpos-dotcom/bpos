/**
 * "Powered by B-POS": de qué página vino cada clic. Sin imports del servidor
 * (lo usan la página, el correo y el Administrador de B-POS).
 */
import { BPOS_ORIGIN } from "@/lib/domain-redirects";

/** Páginas de B-POS que ven los clientes de los negocios → origen del clic (null = no lleva leyenda) */
export function poweredSource(pathname: string, host: string): string | null {
  const bposHost = !host || host === "localhost" || host === "127.0.0.1" || /(^|\.)bpos\.com\.mx$/.test(host) || host.endsWith(".workers.dev");
  // Sitio propio del negocio (burgerplanet.com.mx y sus subpáginas)
  if (!bposHost) return `sitio:${host.replace(/^www\./, "")}`;
  const [, first = "", second = ""] = pathname.split("/");
  const slug = decodeURIComponent(second).toLowerCase();
  switch (first) {
    case "m":
      return slug ? `menu:${slug}` : null;
    case "sitio":
      return slug ? `sitio:${slug}` : null;
    case "fidelidad":
      return slug ? `club:${slug}` : null;
    case "entregado":
      return slug ? `entregado:${slug}` : null;
    case "cupon":
      return "cupon";
    default:
      return null;
  }
}

/** Liga de la leyenda: cuenta el clic y lleva a bpos.com.mx */
export const poweredHref = (source: string) => `${BPOS_ORIGIN}/api/bpos-prueba?from=${encodeURIComponent(source)}`;

const KINDS: Record<string, string> = {
  menu: "Menú digital",
  sitio: "Sitio web",
  club: "Club de lealtad",
  entregado: "Avisar entregado (repartidor)",
  cupon: "Página de cupón",
};

/** "menu:burger-planet" → "Menú digital · burger-planet" */
export function sourceLabel(source: string) {
  if (!source) return "Sin origen";
  const [kind, ...rest] = source.split(":");
  const name = KINDS[kind] || kind;
  return rest.length ? `${name} · ${rest.join(":")}` : name;
}
