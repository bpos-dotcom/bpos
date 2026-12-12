/**
 * Crecimiento de B-POS (solo en el servidor): cada página que B-POS genera
 * para un negocio (menú digital, sitio, club, cupón, "avisar entregado"...)
 * trae abajo "Powered by B-POS · contrata ahora". Aquí se guarda cada clic y
 * cada registro de un negocio nuevo (tabla bpos_growth_events) y se le avisa
 * por correo al dueño de B-POS. Las métricas se ven en Configuración →
 * Administrador de B-POS.
 */
import { createHash } from "node:crypto";
import { supabaseAdmin } from "@/lib/billing/mercadopago";
import { sendEmail } from "@/lib/email/send";
import { sourceLabel } from "@/lib/growth-sources";

export type GrowthKind = "click" | "signup";

/** A quién le llegan los avisos: variable BPOS_AVISOS_EMAIL (panel de Cloudflare) o el correo del equipo */
export const ownerEmail = () => process.env.BPOS_AVISOS_EMAIL || "equipo@bpos.com.mx";

/** Huella del visitante (IP + navegador) cifrada: sirve para no contar doble, no guarda la IP */
export function visitorOf(headers: Headers) {
  const ip = headers.get("cf-connecting-ip") || headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "";
  const ua = headers.get("user-agent") || "";
  return createHash("sha256").update(`bpos-growth|${ip}|${ua}`).digest("hex").slice(0, 20);
}

/** Limpia el origen que viene en la liga (?from=menu:burger-planet) */
export function cleanSource(raw: unknown) {
  return String(raw || "")
    .toLowerCase()
    .replace(/[^a-z0-9:._-]/g, "")
    .slice(0, 80);
}

/** ¿Este visitante ya dio clic hoy? (para no mandar un correo por cada clic repetido) */
async function clickedToday(visitor: string) {
  if (!visitor) return false;
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { count } = await supabaseAdmin().from("bpos_growth_events").select("id", { count: "exact", head: true }).eq("kind", "click").eq("visitor", visitor).gte("created_at", since);
  return (count || 0) > 0;
}

function mail(subject: string, lines: string[]) {
  const html = `<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;padding:24px;color:#18181b">
  <h2 style="margin:0 0 12px;color:#f97316">B-POS · ${subject}</h2>
  ${lines.map((l) => `<p style="margin:6px 0">${l.replace(/</g, "&lt;")}</p>`).join("\n  ")}
  <p style="color:#a1a1aa;font-size:12px;margin-top:24px">Las métricas están en bpos.com.mx → Configuración → Administrador de B-POS.</p>
</div>`;
  return { to: ownerEmail(), subject: `B-POS: ${subject}`, html, text: lines.join("\n") };
}

/** Clic en "Powered by B-POS": se guarda siempre; el correo solo la primera vez del día por visitante */
export async function recordClick(source: string, headers: Headers) {
  const visitor = visitorOf(headers);
  const repeated = await clickedToday(visitor).catch(() => false);
  await supabaseAdmin().from("bpos_growth_events").insert({ kind: "click", source, visitor });
  if (!repeated) {
    await sendEmail(mail("alguien quiere probar B-POS", [`Alguien dio clic en "Powered by B-POS · contrata ahora".`, `Desde: ${sourceLabel(source)}`, `Hora: ${new Date().toLocaleString("es-MX", { timeZone: "America/Mexico_City" })}`])).catch(() => false);
  }
}

/** Negocio nuevo registrado: se guarda (con el origen si llegó por "Powered by B-POS") y se avisa */
export async function recordSignup(input: { source: string; businessName: string; businessType: string; email: string; phone: string }) {
  await supabaseAdmin()
    .from("bpos_growth_events")
    .insert({ kind: "signup", source: input.source })
    .then(
      () => undefined,
      () => undefined
    );
  await sendEmail(
    mail("se registró un negocio nuevo", [
      `Negocio: ${input.businessName} (${input.businessType})`,
      `Correo: ${input.email}`,
      `Teléfono: ${input.phone}`,
      `Llegó desde: ${input.source ? sourceLabel(input.source) : "directo a bpos.com.mx"}`,
      `Hora: ${new Date().toLocaleString("es-MX", { timeZone: "America/Mexico_City" })}`,
    ])
  ).catch(() => false);
}
