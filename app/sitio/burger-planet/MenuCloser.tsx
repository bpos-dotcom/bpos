"use client";

import { useEffect } from "react";

/** Cierra el menú del celular (details[data-bp-menu]) al bajar la página, al tocar una opción o fuera de él */
export function MenuCloser() {
  useEffect(() => {
    const close = () => document.querySelectorAll<HTMLDetailsElement>("details[data-bp-menu][open]").forEach((d) => (d.open = false));
    let startY = window.scrollY;
    const onScroll = () => {
      if (Math.abs(window.scrollY - startY) > 30) close();
    };
    const onToggle = () => (startY = window.scrollY);
    const onClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      const menu = target.closest("details[data-bp-menu]");
      if (!menu || target.closest("a")) close();
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    document.addEventListener("toggle", onToggle, true);
    document.addEventListener("click", onClick);
    return () => {
      window.removeEventListener("scroll", onScroll);
      document.removeEventListener("toggle", onToggle, true);
      document.removeEventListener("click", onClick);
    };
  }, []);
  return null;
}
