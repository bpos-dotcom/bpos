"use client";
/**
 * Avisos que llegan a la caja (una sola vez en app/layout.tsx):
 *  - 🛵 "Pedido #1234 entregado por Juan": cuando el repartidor pica su liga
 *    "Avisar entregado". Si el pedido se cobra al entregar, dice cuánto
 *    tiene que traer el repartidor.
 *  - 💬 "Martín te necesita en WhatsApp": el bot le pasó la plática a una
 *    persona o tomó un pedido por chat.
 * Llegan al momento por tiempo real (canal "wa-<negocio>") y, por si la caja
 * estaba apagada o sin internet, también se revisa cada 2 minutos.
 */
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { isPublicPath } from "@/components/cloud/CloudGate";
import { deviceAccount } from "@/lib/cloud/devices";
import { DELIVERED_EVENT, flushDelivered, markDeliveredSeen, markSaleDelivered, recentDelivered, seenDelivered, type DeliveredNotice } from "@/lib/delivered";
import { BEEP_SOUND, getNotificationSettings, playAlert } from "@/lib/notifications/settings";
import { getCurrentUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { getWaConnected, whatsappApi, WA_REFRESH_EVENT } from "@/lib/wa/client";
import { getWaUnread, setWaUnread, type WaUnread } from "@/lib/wa/unread";
import { getSupabase, isCloudConfigured } from "@/lib/supabase/client";
import { openWhatsapp, whatsappLink } from "@/lib/whatsapp";

type Attention = { phone: string; name: string; reason: string };

const money = (n: number) => `$${(Number(n) || 0).toFixed(2)}`;
const SEEN_KEY = "bpos_delivered_seen";

export function WaWatcher() {
  const pathname = usePathname() || "/";
  // La App del dueño no recibe estos avisos de caja
  const off = isPublicPath(pathname) || pathname.startsWith("/dueno") || !isCloudConfigured;
  const [delivered, setDelivered] = useState<DeliveredNotice[]>([]);
  const [attention, setAttention] = useState<Attention[]>([]);
  const started = useRef(false);
  const attentionRef = useRef<Attention[]>([]);
  useEffect(() => {
    attentionRef.current = attention;
  }, [attention]);


  useEffect(() => {
    if (off || started.current) return;
    let businessId = "";
    let stop = false;
    let botReplied = false;
    const channels: { unsubscribe: () => unknown }[] = [];
    const canWhatsapp = () => hasPermission(getCurrentUser(), "whatsapp.view");
    const prefs = () => getNotificationSettings();

    const show = (n: DeliveredNotice) => {
      if (seenDelivered().includes(n.code)) return;
      markDeliveredSeen(n.code);
      markSaleDelivered(n.saleId, n.deliveredAt);
      setDelivered((list) => [...list.filter((x) => x.code !== n.code), n]);
      window.dispatchEvent(new CustomEvent(DELIVERED_EVENT, { detail: n }));
      void playAlert({ sound: BEEP_SOUND, times: n.collect ? 2 : 1 });
    };

    const check = async () => {
      try {
        await flushDelivered();
        const items = await recentDelivered();
        // Equipo nuevo: lo de antes no se anuncia
        if (localStorage.getItem(SEEN_KEY) === null) {
          for (const n of items) markDeliveredSeen(n.code);
          if (!items.length) localStorage.setItem(SEEN_KEY, "[]");
        } else for (const n of items.reverse()) show(n);
      } catch {
        // sin internet: en la siguiente vuelta
      }
      await refreshUnread();
    };

    // Mensajes sin leer (para el parpadeo del menú)
    const refreshUnread = async () => {
      if (!canWhatsapp() || !getWaConnected()) return;
      try {
        const b = await whatsappApi({ action: "noleidos" });
        if (b.success) setWaUnread({ chats: Number(b.chats) || 0, messages: Number(b.messages) || 0, attention: Array.isArray(b.attention) ? (b.attention as WaUnread["attention"]) : [] });
      } catch {}
    };

    const needsPerson = (a: Attention) => {
      if (!canWhatsapp()) return;
      setAttention((list) => [...list.filter((x) => x.phone !== a.phone), a]);
      void playAlert(prefs()["whatsapp-attention"]);
      // El chat se abre solo en la app de WhatsApp (Brave ya tiene permiso de abrirla)
      try {
        window.location.href = `whatsapp://send?phone=${a.phone}`;
      } catch {}
    };

    const connect = () => {
      const acc = deviceAccount();
      if (!acc) return false;
      businessId = acc.businessId;
      started.current = true;
      const ch = getSupabase()
        .channel(`wa-${businessId}`)
        .on("broadcast", { event: "entregado" }, ({ payload }) => show(payload as DeliveredNotice))
        .on("broadcast", { event: "atencion" }, ({ payload }) => needsPerson(payload as Attention))
        .on("broadcast", { event: "mensaje" }, ({ payload }) => {
          if (!canWhatsapp()) return;
          botReplied = Boolean((payload as { botReplied?: boolean })?.botReplied);
          void playAlert(prefs()["whatsapp-message"]);
          void refreshUnread();
        })
        .subscribe();
      channels.push(ch);
      void check();
      return true;
    };

    // La cuenta del equipo tarda un poco en estar lista al abrir B-POS
    const wait = window.setInterval(() => {
      if (stop || connect()) window.clearInterval(wait);
    }, 3000);
    if (connect()) window.clearInterval(wait);
    const every = window.setInterval(() => started.current && void check(), 2 * 60 * 1000);

    // Vuelve a sonar mientras nadie atiende (lo que diga Configuración → Notificaciones)
    let lastMessageRing = Date.now();
    let lastAttentionRing = Date.now();
    const ring = window.setInterval(() => {
      if (!canWhatsapp()) return;
      const p = prefs();
      const u = getWaUnread();
      const now = Date.now();
      if (attentionRef.current.length && p["whatsapp-attention"].repeat && now - lastAttentionRing >= p["whatsapp-attention"].every * 1000) {
        lastAttentionRing = now;
        void playAlert(p["whatsapp-attention"]);
      } else if (u.messages > 0 && !botReplied && p["whatsapp-message"].repeat && now - lastMessageRing >= p["whatsapp-message"].every * 1000) {
        lastMessageRing = now;
        void playAlert(p["whatsapp-message"]);
      }
    }, 2000);

    const online = () => void check();
    const refresh = () => void refreshUnread();
    window.addEventListener("online", online);
    window.addEventListener(WA_REFRESH_EVENT, refresh);
    return () => {
      stop = true;
      window.clearInterval(wait);
      window.clearInterval(every);
      window.clearInterval(ring);
      window.removeEventListener("online", online);
      window.removeEventListener(WA_REFRESH_EVENT, refresh);
      for (const c of channels) void c.unsubscribe();
      started.current = false;
    };
  }, [off]);

  if (off || (!delivered.length && !attention.length)) return null;
  const d = delivered[0];
  const a = !d ? attention[0] : null;

  return (
    <div className="fixed inset-0 z-[95] flex items-center justify-center bg-black/80 p-4">
      {d && (
        <div className={`w-full max-w-md rounded-3xl border-2 bg-zinc-950 p-6 text-center ${d.collect ? "border-yellow-400" : "border-emerald-400"}`}>
          <p className="text-5xl">🛵</p>
          <h2 className="mt-2 text-2xl font-black">{d.title || "Pedido"} entregado</h2>
          <p className="mt-1 text-zinc-400">
            {d.driver ? `Lo avisó ${d.driver}` : "El repartidor lo avisó"}
            {d.customer ? ` · ${d.customer}` : ""}
          </p>
          {d.collect ? (
            <div className="mt-4 rounded-2xl border border-yellow-400/60 bg-yellow-500/10 p-4">
              <p className="text-sm font-bold text-yellow-200">Espera el pago</p>
              <p className="text-4xl font-black text-yellow-100">{money(d.amount)}</p>
              <p className="text-sm text-yellow-200/80">{d.method ? `en ${d.method.toLowerCase()}` : ""} · cóbralo en Cuentas en espera cuando regrese</p>
            </div>
          ) : (
            <p className="mt-4 rounded-2xl border border-emerald-400/50 bg-emerald-500/10 p-3 font-bold text-emerald-200">Ya estaba pagado ✅</p>
          )}
          <button onClick={() => setDelivered((list) => list.slice(1))} className="mt-5 w-full rounded-2xl bg-white py-3 text-lg font-black text-black">
            Enterado{delivered.length > 1 ? ` (${delivered.length - 1} más)` : ""}
          </button>
        </div>
      )}
      {a && (
        <div className="w-full max-w-md rounded-3xl border-2 border-[#25d366] bg-zinc-950 p-6 text-center">
          <p className="text-5xl">💬</p>
          <h2 className="mt-2 text-2xl font-black">{a.name || `+${a.phone}`} te necesita en WhatsApp</h2>
          <p className="mt-2 text-zinc-300">{a.reason || "El bot le pasó la plática a una persona."}</p>
          <div className="mt-5 grid grid-cols-2 gap-2">
            <button
              onClick={() => {
                openWhatsapp(whatsappLink(a.phone));
                setAttention((list) => list.slice(1));
              }}
              className="rounded-2xl bg-[#25d366] py-3 font-black text-black"
            >
              Abrir chat
            </button>
            <Link href="/whatsapp" onClick={() => setAttention((list) => list.slice(1))} className="rounded-2xl border border-zinc-600 py-3 font-black">
              Ver en B-POS
            </Link>
          </div>
          <button onClick={() => setAttention((list) => list.slice(1))} className="mt-3 w-full rounded-2xl border border-zinc-700 py-2 text-sm font-bold text-zinc-300">
            ✓ Ya lo estoy atendiendo
          </button>
        </div>
      )}
    </div>
  );
}
