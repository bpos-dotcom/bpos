/**
 * Nubecita casi invisible abajo a la derecha: sale solo cuando B-POS se
 * compiló para la nube de Cloudflare (NEXT_PUBLIC_BPOS_NUBE). Es para que el
 * dueño lo note si se fija; los clientes del pedido en línea no la ven.
 * No estorba los clics.
 */
import { SUPABASE_URL } from "@/lib/supabase/client";

/** Cloudflare si así se compiló o si la dirección de la nube es la de Cloudflare (termina en /sb) */
export const NUBE_KIND = process.env.NEXT_PUBLIC_BPOS_NUBE === "cloudflare" || SUPABASE_URL.endsWith("/sb") ? "cloudflare" : "supabase";

export function NubeBadge() {
  if (NUBE_KIND !== "cloudflare") return null;
  return (
    <div aria-hidden data-nube-badge title="Cloudflare" className="pointer-events-none fixed bottom-0.5 right-1 z-[9999] select-none text-[9px] leading-none opacity-20 grayscale">
      ☁
    </div>
  );
}
