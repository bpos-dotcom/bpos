import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { SUPABASE_KEY, SUPABASE_URL } from "@/lib/supabase/client";
import { supabaseAdmin } from "@/lib/billing/mercadopago";
import { sourceLabel } from "@/lib/growth-sources";

/**
 * Administrador de B-POS → Crecimiento (solo el dueño de la plataforma):
 * clics en "Powered by B-POS" de las páginas de los negocios y negocios
 * nuevos registrados (hoy, 7 y 30 días) y de qué páginas vienen.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DAY = 86_400_000;
const reply = (body: object, status = 200) => NextResponse.json(body, { status });

async function isAdmin(request: NextRequest) {
  const auth = request.headers.get("authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!token) return false;
  const db = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false, autoRefreshToken: false }, global: { headers: { Authorization: `Bearer ${token}` } } });
  const { data } = await db.rpc("is_platform_admin");
  return data === true;
}

type Row = { kind: string; source: string; visitor: string; created_at: string };

export async function GET(request: NextRequest) {
  if (!(await isAdmin(request))) return reply({ error: "Solo para el administrador de B-POS." }, 403);
  try {
    const db = supabaseAdmin();
    const now = Date.now();
    const since30 = new Date(now - 30 * DAY).toISOString();
    const [{ data: events, error }, { data: businesses }] = await Promise.all([
      db.from("bpos_growth_events").select("kind, source, visitor, created_at").gte("created_at", since30).order("created_at", { ascending: false }).limit(5000),
      db.from("businesses").select("created_at").gte("created_at", since30).limit(5000),
    ]);
    if (error) throw new Error(error.message);
    const rows = (events || []) as Row[];
    // "Hoy" según la hora de México
    const today = new Date(now).toLocaleDateString("en-CA", { timeZone: "America/Mexico_City" });
    const isToday = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Mexico_City" }) === today;
    const within = (iso: string, days: number) => Date.parse(iso) >= now - days * DAY;
    const clicks = rows.filter((r) => r.kind === "click");
    const signups = rows.filter((r) => r.kind === "signup");
    const period = (list: Row[], days: number) => list.filter((r) => within(r.created_at, days));
    const unique = (list: Row[]) => new Set(list.map((r) => r.visitor).filter(Boolean)).size;
    const bySource = new Map<string, { clicks: number; visitors: Set<string>; signups: number }>();
    for (const r of rows) {
      const key = r.source || "";
      if (r.kind === "signup" && !key) continue;
      const s = bySource.get(key) || { clicks: 0, visitors: new Set<string>(), signups: 0 };
      if (r.kind === "click") {
        s.clicks += 1;
        if (r.visitor) s.visitors.add(r.visitor);
      } else s.signups += 1;
      bySource.set(key, s);
    }
    const created = (businesses || []).map((b) => String(b.created_at || ""));
    return reply({
      clicks: { today: clicks.filter((r) => isToday(r.created_at)).length, d7: period(clicks, 7).length, d30: clicks.length },
      visitors: { d7: unique(period(clicks, 7)), d30: unique(clicks) },
      signups: { today: created.filter(isToday).length, d7: created.filter((c) => within(c, 7)).length, d30: created.length },
      signupsFromPowered: { d7: period(signups, 7).filter((r) => r.source).length, d30: signups.filter((r) => r.source).length },
      sources: [...bySource.entries()]
        .map(([source, s]) => ({ source, label: sourceLabel(source), clicks: s.clicks, visitors: s.visitors.size, signups: s.signups }))
        .sort((a, b) => b.clicks - a.clicks || b.signups - a.signups)
        .slice(0, 15),
      recent: rows.slice(0, 12).map((r) => ({ kind: r.kind, label: r.kind === "signup" && !r.source ? "Directo a bpos.com.mx" : sourceLabel(r.source), at: r.created_at })),
    });
  } catch (e) {
    return reply({ error: e instanceof Error ? e.message : "No se pudo leer." }, 500);
  }
}
