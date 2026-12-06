import type { Metadata, Viewport } from "next";

/** "Avisar entregado": página para el repartidor, no para buscadores */
export const metadata: Metadata = {
  title: "Avisar entregado",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: "#000000" };

export default function DeliveredLayout({ children }: { children: React.ReactNode }) {
  return children;
}
