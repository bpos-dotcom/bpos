"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { hiddenForType, isRetailType, useBusinessType, wordsFor } from "@/lib/business-type";
import { AppShell } from "@/components/layout/AppShell";
import RequireRole from "@/components/auth/RequireRole";
import { PlatformAdminCard } from "@/components/admin/PlatformAdminCard";

type AdminModule = { title: string; href: string; icon: string; description: string; keywords?: string };

/** Para buscar sin importar acentos ni mayúsculas */
const plain = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** ¿El módulo tiene todas las palabras buscadas (en título, descripción o palabras clave)? */
const matches = (m: AdminModule, query: string) => {
  const hay = plain(`${m.title} ${m.description} ${m.keywords || ""}`);
  return plain(query).split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
};

const adminModules: AdminModule[] = [
  {
    title: "Centro de Operaciones",
    href: "/centro-operaciones",
    icon: "🚨",
    description: "Alertas críticas, delivery, inventario e historial de incidencias.",
  },
  {
    title: "Empresa y propietario",
    href: "/configuracion/empresa",
    keywords: "negocio nombre direccion dueño telefono whatsapp correo corte",
    icon: "🏢",
    description: "Nombre del negocio y WhatsApp del dueño para cortes y listas de compras.",
  },
  {
    title: "Delivery: equivalencias guardadas",
    href: "/configuracion/delivery-equivalencias",
    keywords: "didi uber rappi bridge",
    icon: "🔗",
    description: "Productos, ingredientes, grupos e instrucciones ignoradas de plataformas delivery.",
  },
  {
    title: "Productos",
    href: "/configuracion/productos",
    keywords: "precios categorias menu articulos",
    icon: "🍔",
    description: "Alta, edición, precios, categorías y estaciones.",
  },
  {
    title: "Marcas",
    href: "/configuracion/marcas",
    icon: "🏷️",
    description: "Multimarca: vende con otra marca (ej. solo en DiDi y Uber) con los mismos productos e inventario; Finanzas separa ventas y food cost por marca.",
  },
  {
    title: "Menú digital",
    href: "/configuracion/menu-digital",
    keywords: "pedidos en linea qr horario agotado promociones",
    icon: "🌐",
    description: "Tu menú en internet y pedidos sin comisión: liga, QR de mesas, horario, agotados y ocultos.",
  },
  {
    title: "Club de clientes",
    href: "/configuracion/club",
    keywords: "lealtad puntos sellos cashback clientes",
    icon: "⭐",
    description: "Fidelidad: puntos, sellos o cashback, regalo de bienvenida, comunidad y redes, y el QR para tu restaurante.",
  },
  {
    title: "Notificaciones",
    href: "/configuracion/notificaciones",
    keywords: "sonido avisos alertas",
    icon: "🔔",
    description: "Sonido, veces, color y parpadeo de cada aviso: pedidos en línea, equivalencias, inventario y errores.",
  },
  {
    title: "Mesas",
    href: "/configuracion/mesas",
    icon: "🪑",
    description: "Las mesas de tu restaurante por zona (salón, terraza...): en el POS eliges la mesa, mandas rondas a cocina, sacas la precuenta y cobras.",
  },
  {
    title: "Meseros",
    href: "/configuracion/meseros",
    icon: "🧑‍🍳",
    description: "App de meseros en el celular: vincula sus teléfonos con un código, toman la orden en la mesa y la mandan a cocina. Se corta por turno (checador) y fuera de horario.",
  },
  {
    title: "Cena del personal",
    href: "/configuracion/personal",
    icon: "🍽️",
    description: "Quiénes tienen cena, qué días les toca, qué pueden elegir y el tope por cena. Se marca en la sección Personal: va a cocina, descuenta inventario y te avisa.",
  },
  {
    title: "Tablets de cocina",
    href: "/configuracion/kds",
    icon: "👨‍🍳",
    description: "La pantalla de cocina (KDS) en tablets: se vinculan con un código, cada quien entra con su PIN y solo ven sus pedidos, sin el resto de B-POS.",
  },
  {
    title: "Reparto",
    href: "/configuracion/reparto",
    icon: "🛵",
    description: "Tus repartidores y su WhatsApp, y cómo dice el mensaje que les llega: al salir un pedido a domicilio eliges quién lo lleva y le llega todo por WhatsApp.",
    keywords: "repartidor repa mensaje formato texto domicilio envio entrega ubicacion",
  },
  {
    title: "Sistema",
    href: "/configuracion/sistema",
    keywords: "tema oscuro claro modo moneda idioma tactil respaldo descargar agent caja local actualizar",
    icon: "⚙️",
    description: "Modo oscuro/claro, moneda, idioma, pantalla táctil, respaldos y descargar B-POS.",
  },
  {
    title: "Mi plan",
    href: "/configuracion/plan",
    keywords: "suscripcion pago mensualidad",
    icon: "💳",
    description: "Tu suscripción a B-POS: Basic, Pro o Max, prueba gratis y sucursales.",
  },
  {
    title: "Subir menú con IA",
    href: "/configuracion/menu-ia",
    icon: "🤖",
    description: "Fotos o PDF de tu menú: Claude registra tus productos y tú los revisas.",
  },
  {
    title: "Ingredientes",
    href: "/configuracion/ingredientes",
    icon: "🥩",
    description: "Catálogo maestro de inventario.",
  },
  {
    title: "Recetas",
    href: "/configuracion/recetas",
    icon: "📖",
    description: "Consumo de ingredientes por producto.",
  },
  {
    title: "Usuarios y seguridad",
    href: "/configuracion/usuarios",
    keywords: "empleados pin permisos roles contraseña cajero",
    icon: "👥",
    description: "Empleados, PIN, roles y permisos.",
  },
  {
    title: "Asistencia",
    href: "/configuracion/asistencia",
    icon: "⏱️",
    description: "Checador de entrada y salida con PIN (bpos.com.mx/checador) y horas trabajadas por empleado.",
  },
  {
    title: "Proveedores",
    href: "/compras",
    icon: "🏪",
    description: "Administración de proveedores.",
  },
  {
    title: "Estaciones de cocina",
    href: "/configuracion/pos",
    keywords: "estaciones cocina parrilla freidora barra",
    icon: "👨‍🍳",
    description: "Nombre de cada estación, cuáles existen y a dónde va lo que no tiene estación.",
  },
  {
    title: "Impresoras",
    href: "/configuracion/impresoras",
    keywords: "ticket comanda impresion termica",
    icon: "🖨️",
    description: "Asignación de impresoras por estación.",
  },
  {
    title: "Métodos de pago",
    href: "/configuracion/pagos",
    keywords: "efectivo tarjeta transferencia cobro",
    icon: "💳",
    description: "Efectivo, Tarjeta, Uber, Didi, etc.",
  },
  {
    title: "Bitácora general",
    href: "/configuracion/auditoria",
    icon: "📒",
    description: "Auditoría de caja, ventas y acciones sensibles.",
  },
];

export default function ConfiguracionPage() {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const businessType = useBusinessType();
  const words = wordsFor(businessType);
  // Tienda o ferretería: sin lo de cocina, y "Productos" es "Artículos"
  const modules = adminModules
    .filter((m) => !hiddenForType(m.href, businessType))
    .map((m) =>
      m.href === "/configuracion/productos" && isRetailType(businessType)
        ? { ...m, title: words.products, icon: words.productsIcon, description: "Alta con código de barras, precio, costo, existencias, a granel y mayoreo." }
        : m
    );
  const searching = query.trim() !== "";
  const shown = searching ? modules.filter((m) => matches(m, query)) : modules;
  // La tarjeta del administrador de la plataforma (solo la ve el dueño de B-POS)
  const showPlatform = !searching || matches({ title: "Administrador de B-POS", href: "", icon: "", description: "negocios planes pagos uso de IA" }, query);
  return (
    <RequireRole allow={["Admin"]}>
      <AppShell
        title="Centro de Administración"
        subtitle="Administra completamente tu negocio en B-POS."
      >
        <div className="relative mb-5">
          <span className="pointer-events-none absolute left-5 top-1/2 -translate-y-1/2 text-xl">🔍</span>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && shown.length > 0) router.push(shown[0].href);
              if (e.key === "Escape") setQuery("");
            }}
            placeholder="Buscar en configuración: repartidor, impresoras, horario, usuarios…"
            aria-label="Buscar en configuración"
            className="w-full rounded-2xl border border-zinc-800 bg-zinc-950 py-4 pl-14 pr-5 text-lg text-white outline-none placeholder:text-zinc-500 focus:border-orange-500"
          />
        </div>
        {searching && shown.length === 0 && !showPlatform && (
          <p className="rounded-3xl border border-zinc-800 bg-zinc-950 p-6 text-zinc-400">No encontramos “{query.trim()}”. Prueba con otra palabra.</p>
        )}
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
          {showPlatform && <PlatformAdminCard />}
          {shown.map((module) => (
            <Link
              key={module.title}
              href={module.href}
              className="group rounded-3xl border border-zinc-800 bg-zinc-950 p-6 transition-all duration-200 hover:border-orange-500 hover:bg-zinc-900"
            >
              <div className="flex items-center justify-between">
                <div className="text-5xl">{module.icon}</div>

                <div className="rounded-xl bg-orange-500 px-3 py-1 text-xs font-black text-black opacity-0 transition group-hover:opacity-100">
                  Abrir
                </div>
              </div>

              <h2 className="mt-5 text-2xl font-black text-orange-500">
                {module.title}
              </h2>

              <p className="mt-2 text-sm leading-6 text-zinc-400">
                {module.description}
              </p>
            </Link>
          ))}
        </div>
      </AppShell>
    </RequireRole>
  );
}