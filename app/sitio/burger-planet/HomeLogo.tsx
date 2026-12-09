"use client";

import type { ReactNode } from "react";

/** Logo de arriba: en el inicio sube hasta arriba (sin recargar); en otra página lleva al inicio */
export function HomeLogo({ href, onHome, children }: { href: string; onHome: boolean; children: ReactNode }) {
  return (
    <a
      href={href}
      className="flex shrink-0 items-center gap-2"
      aria-label="Burger Planet, inicio"
      onClick={(e) => {
        if (!onHome) return;
        e.preventDefault();
        window.history.replaceState(null, "", window.location.pathname + window.location.search);
        window.scrollTo({ top: 0, behavior: "smooth" });
      }}
    >
      {children}
    </a>
  );
}
