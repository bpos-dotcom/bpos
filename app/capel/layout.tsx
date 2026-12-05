import type { Metadata, Viewport } from "next";

/** Capel (capacitación en línea): páginas para el personal, no para buscadores */
export const metadata: Metadata = {
  title: "Capacitación en línea",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: "#0b0b0f" };

export default function CapelLayout({ children }: { children: React.ReactNode }) {
  return children;
}
