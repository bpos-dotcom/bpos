/**
 * Dominios propios de los negocios que llevan a su página en B-POS (menú,
 * club…). Se configuran con la variable DOMAIN_REDIRECTS (en Cloudflare: variables de la compilación) y el dominio va en "routes" de wrangler.jsonc:
 *   "burger.com.mx=/m/burger,otro.mx=/fidelidad/otro"
 * El dominio (con o sin www) y cualquier ruta suya (ej. el /Landing-Page/ de
 * un QR ya impreso) caen en esa página de www.bpos.com.mx.
 * Sin imports de la app: lo usa next.config.
 */
export const BPOS_ORIGIN = "https://www.bpos.com.mx";

export function parseDomainRedirects(raw: string | undefined) {
  const out: { host: string; path: string }[] = [];
  for (const pair of String(raw || "").split(/[,;\n]/)) {
    const [h, p] = pair.split("=").map((s) => s?.trim() || "");
    const host = h.toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^www\./, "");
    if (!host || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host) || !p) continue;
    const path = `/${p.replace(/^https?:\/\/[^/]+/, "").replace(/^\/+/, "")}`;
    out.push({ host, path });
  }
  return out;
}

/**
 * Dominios con página de inicio propia: la raíz muestra esa página (sin
 * cambiar la barra de direcciones), sus subpáginas (ej. /nosotros) muestran
 * las suyas y cualquier otra ruta sigue al menú.
 */
export const DOMAIN_HOMES: Record<string, string> = {
  "burgerplanet.com.mx": "/sitio/burger-planet",
};

/** Subpáginas del sitio propio (burgerplanet.com.mx/nosotros → /sitio/burger-planet/nosotros); CloudGate las deja ver sin cuenta */
export const HOME_PAGES = ["nosotros"];

/** Archivos y páginas del sitio propio que no deben mandarse al menú */
const HOME_ASSETS = `_next/|sitio/|favicon|(?:${HOME_PAGES.join("|")})/?$`;

export function domainRedirects(raw: string | undefined) {
  return parseDomainRedirects(raw).flatMap(({ host, path }) =>
    [host, `www.${host}`].flatMap((value) => {
      const has = [{ type: "host" as const, value }];
      const destination = `${BPOS_ORIGIN}${path}`;
      if (DOMAIN_HOMES[host]) return [{ source: `/:path((?!${HOME_ASSETS}).+)`, has, destination, permanent: false }];
      return [
        { source: "/", has, destination, permanent: false },
        { source: "/:path*", has, destination, permanent: false },
      ];
    })
  );
}

/** La raíz de los dominios con página de inicio muestra esa página */
export function domainHomeRewrites() {
  return Object.entries(DOMAIN_HOMES).flatMap(([host, page]) =>
    [host, `www.${host}`].flatMap((value) => {
      const has = [{ type: "host" as const, value }];
      return [
        { source: "/", has, destination: page },
        ...HOME_PAGES.map((sub) => ({ source: `/${sub}`, has, destination: `${page}/${sub}` })),
      ];
    })
  );
}
