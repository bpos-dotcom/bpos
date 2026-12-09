"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

/**
 * "Pedir ahora" de la barra de arriba: en vez de mandar directo a WhatsApp abre una
 * ventanita con todas las formas de pedir, primero el menú digital (recomendado).
 */
export function OrderButton({ menuUrl, whatsapp, didi, uber, logo }: { menuUrl: string; whatsapp: string; didi: string; uber: string; logo: string }) {
  const [open, setOpen] = useState(false);
  // La ventanita va en <body>: se le pasa la letra del sitio (Poppins)
  const [font, setFont] = useState("");

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const option = "flex w-full items-center gap-4 rounded-2xl px-5 py-4 text-white shadow-lg ring-1 ring-black/5 transition hover:-translate-y-0.5 active:scale-[0.98]";

  return (
    <>
      <button type="button" onClick={(e) => {
          setFont(getComputedStyle(e.currentTarget).fontFamily);
          setOpen(true);
        }} className="ml-auto whitespace-nowrap rounded-full bg-orange-500 px-4 py-2 text-sm font-extrabold text-white transition hover:bg-orange-400 lg:ml-2">
        Pedir ahora
      </button>
      {open && createPortal(
        <div className="fixed inset-0 z-[100] flex items-end justify-center bg-black/60 p-3 sm:items-center" onClick={() => setOpen(false)} style={{ fontFamily: font || undefined }} role="dialog" aria-modal="true" aria-label="¿Cómo quieres pedir?">
          <div className="w-full max-w-md rounded-3xl bg-[#fff6ec] p-6 text-zinc-900 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="mb-6 flex items-center justify-between">
              <h2 className="text-2xl font-extrabold italic">¿Cómo quieres pedir?</h2>
              <button type="button" onClick={() => setOpen(false)} aria-label="Cerrar" className="flex h-9 w-9 items-center justify-center rounded-full bg-zinc-900/10 text-lg font-black">
                ✕
              </button>
            </div>

            <a href={menuUrl} className="group relative flex items-center gap-3 rounded-2xl border-2 border-orange-400 bg-white p-4 shadow-md transition hover:-translate-y-0.5 hover:border-orange-500">
              <span style={{ position: "absolute", top: -11, right: 12 }} className="rounded-full bg-green-600 px-2 py-0.5 text-[11px] font-extrabold text-white shadow">⭐ Recomendado</span>
              {/* eslint-disable-next-line @next/next/no-img-element -- logo del negocio */}
              <img src={logo} alt="" className="h-12 w-12 shrink-0 rounded-xl bg-zinc-950 object-contain p-1" />
              <span className="min-w-0 flex-1 leading-snug">
                <b className="block text-base">Pide directo a Burger Planet</b>
                <span className="block text-sm text-zinc-700">En nuestro menú digital: 🛵 a domicilio o 🏪 para recoger</span>
                <span className="mt-1 inline-block rounded-full bg-green-100 px-2 py-0.5 text-xs font-extrabold text-green-800">💰 Mejor precio: sin comisiones de DiDi ni Uber</span>
              </span>
              <span className="shrink-0 text-2xl font-black text-orange-500 transition group-hover:translate-x-1">→</span>
            </a>

            <p className="mb-3 mt-6 text-center text-xs font-bold uppercase tracking-wider text-zinc-500">O pide por</p>
            <div className="grid gap-3.5">
              <a href={whatsapp} target="_blank" rel="noopener" className={`${option} bg-green-600`}>
                <svg viewBox="0 0 24 24" className="h-7 w-7" fill="currentColor" aria-hidden>
                  <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.8 11.9 11.9 0 0 0 4.6 4c1.7.7 2.3.8 3.2.6a2.7 2.7 0 0 0 1.8-1.3 2.2 2.2 0 0 0 .2-1.3c-.1-.1-.3-.2-.5-.3Z" />
                </svg>
                <span className="leading-tight"><span className="block text-[11px] opacity-90">Pedir por</span><b>WhatsApp</b></span>
              </a>
              {didi && (
                <a href={didi} target="_blank" rel="noopener" className={`${option} bg-orange-500`}>
                  <span className="w-7 text-center text-2xl font-black leading-none">D</span>
                  <span className="leading-tight"><span className="block text-[11px] opacity-90">Pedir por</span><b>DiDi Food</b></span>
                </a>
              )}
              {uber && (
                <a href={uber} target="_blank" rel="noopener" className={`${option} bg-zinc-950`}>
                  <span className="w-7" />
                  <span className="leading-tight"><span className="block text-[11px] opacity-90">Pedir por</span><b>Uber <span className="text-green-400">Eats</span></b></span>
                </a>
              )}
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
