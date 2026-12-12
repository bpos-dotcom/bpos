import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import Script from "next/script";
import "./globals.css";
import { CloudGate } from "@/components/cloud/CloudGate";
import { CajaLocalMoved } from "@/components/cloud/CajaLocalMoved";
import { TouchKeyboard } from "@/components/TouchKeyboard";
import { Dialogs } from "@/components/layout/Dialogs";
import { OfflineSupport } from "@/components/layout/OfflineSupport";
import { NubeBadge } from "@/components/layout/NubeBadge";
import { WaWatcher } from "@/components/wa/WaWatcher";
import { PoweredByBpos } from "@/components/layout/PoweredByBpos";
import { THEME_BOOT_SCRIPT } from "@/lib/theme";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "B-POS",
  description: "Punto de venta para restaurantes",
  // Instalada en iPhone/iPad abre sin barra de Safari
  appleWebApp: { capable: true, title: "B-POS", statusBarStyle: "black-translucent" },
};

export const viewport: Viewport = {
  themeColor: "#000000",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="es"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <body className="min-h-full flex flex-col">
        {/* Modo claro u oscuro de este dispositivo, antes de pintar */}
        <Script id="bpos-theme" strategy="beforeInteractive">
          {THEME_BOOT_SCRIPT}
        </Script>
        <CajaLocalMoved>
          <CloudGate>{children}</CloudGate>
        </CajaLocalMoved>
        <PoweredByBpos />
        <TouchKeyboard />
        <Dialogs />
        <OfflineSupport />
        <NubeBadge />
        <WaWatcher />
      </body>
    </html>
  );
}
