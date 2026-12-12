import { NextResponse, type NextRequest } from "next/server";
import { cleanSource, recordClick } from "@/lib/growth";

/**
 * "Powered by B-POS · contrata ahora": la leyenda de las páginas de los
 * negocios llega aquí (?from=menu:burger-planet). Se cuenta el clic, se le
 * avisa al dueño de B-POS y se manda a bpos.com.mx. La cookie bpos_ref
 * recuerda de dónde vino por si se registra en los siguientes 30 días.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const source = cleanSource(request.nextUrl.searchParams.get("from")) || "desconocido";
  // Si falla el registro del clic, igual lleva a B-POS
  await recordClick(source, request.headers).catch((e) => console.error("[B-POS] powered:", e));
  const res = NextResponse.redirect(new URL("/?ref=powered", request.url), 302);
  res.cookies.set("bpos_ref", source, { maxAge: 30 * 24 * 60 * 60, path: "/", sameSite: "lax", secure: request.nextUrl.protocol === "https:" });
  return res;
}
