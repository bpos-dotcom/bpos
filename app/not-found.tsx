import Link from "next/link";

/**
 * Página que sale cuando la dirección no existe (antes salía el "404 This page
 * could not be found" en inglés y sin salida). Da los caminos de siempre.
 */
export default function NotFound() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-black px-6 text-white">
      <div className="w-full max-w-md rounded-3xl border border-zinc-800 bg-zinc-950 p-8 text-center">
        <p className="text-5xl font-black text-orange-500">404</p>
        <h1 className="mt-3 text-2xl font-black">Esta página no existe</h1>
        <p className="mt-2 text-sm text-zinc-400">
          La dirección está mal escrita o la página cambió de lugar. Tus datos están bien; solo elige a dónde ir.
        </p>
        <div className="mt-6 grid gap-3">
          <Link href="/pos" className="rounded-2xl bg-orange-500 px-4 py-3 font-black text-black hover:bg-orange-400">
            Ir a la caja
          </Link>
          <Link href="/dashboard" className="rounded-2xl border border-zinc-700 px-4 py-3 font-bold text-zinc-200 hover:bg-zinc-900">
            Ir al Dashboard
          </Link>
          <Link href="/" className="rounded-2xl px-4 py-2 text-sm font-bold text-zinc-400 hover:text-white">
            Página de inicio de B-POS
          </Link>
        </div>
      </div>
    </main>
  );
}
