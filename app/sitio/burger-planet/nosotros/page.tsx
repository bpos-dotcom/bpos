/**
 * burgerplanet.com.mx/nosotros: historia, concepto, misión, visión, valores y
 * manifiesto. Textos del documento de identidad aprobado por el dueño (la nota
 * de expansión a otras ciudades es de uso interno y NO se publica).
 */
import type { Metadata } from "next";
import { Poppins } from "next/font/google";
import { ASSETS, ICONS, MENU_URL, WA_ORDER, SiteFooter, SiteHeader, loadMenu, orderChannels, siteLinks } from "../shared";

export const dynamic = "force-dynamic";

const poppins = Poppins({ subsets: ["latin"], weight: ["400", "600", "800"], style: ["normal", "italic"] });

export const metadata: Metadata = {
  title: "Nosotros · Burger Planet",
  description: "Burger Planet nació en 2021 con un carrito y un sueño familiar: hamburguesas de gran calidad al alcance de todos. Conoce nuestra historia, misión, visión y valores.",
  icons: ICONS,
  openGraph: { title: "Nosotros · Burger Planet", description: "Un sueño que comenzó con un carrito de hamburguesas.", images: [`${ASSETS}/newyork-calle.webp`] },
};

const VALUES = [
  { icon: "🤲", title: "Vocación de servicio", text: "Servimos con disposición, cercanía y respeto, buscando siempre una solución y una buena experiencia para cada cliente." },
  { icon: "🏅", title: "Compromiso con la calidad", text: "Cuidamos nuestros ingredientes, procesos y presentación, manteniendo el estándar que nos distingue desde el primer día." },
  { icon: "🤝", title: "Respeto y honestidad", text: "Valoramos a nuestros clientes y colaboradores, actuando con transparencia, responsabilidad y disposición para reconocer y resolver nuestros errores." },
  { icon: "👨‍👩‍👧‍👦", title: "Espíritu de familia", text: "Creemos que un equipo cuidado y unido es fundamental para ofrecer un servicio humano y construir juntos algo duradero." },
  { icon: "⭐", title: "Calidad al alcance de todos", text: "Trabajamos para ofrecer productos bien elaborados, con ingredientes de calidad y una propuesta de valor justa, para que más personas disfruten de una gran hamburguesa." },
];

const MANIFESTO = [
  "Creemos que los grandes proyectos pueden comenzar con pequeños recursos.",
  "Que la calidad está en los ingredientes, pero también en los detalles.",
  "Que un buen servicio empieza por escuchar, respetar y cuidar a las personas.",
  "Que una experiencia bien hecha debe ofrecer valor real.",
  "Y que detrás de cada hamburguesa hay personas que trabajan, sueñan y crecen juntas.",
];

export default async function BurgerPlanetNosotros() {
  const [links, data] = await Promise.all([siteLinks(), loadMenu()]);
  return (
    <div className={`${poppins.className} min-h-screen bg-[#fff6ec] text-zinc-900`} style={{ colorScheme: "light" }}>
      <SiteHeader links={links} active="nosotros" order={orderChannels(data)} />

      {/* Encabezado */}
      <section className="mx-auto max-w-6xl px-5 pb-6 pt-12 text-center md:pt-16">
        <p className="text-xs font-bold uppercase tracking-widest text-orange-600">Nosotros</p>
        <h1 className="mt-2 text-4xl font-extrabold italic leading-tight md:text-6xl">
          Calidad en cada detalle.<br />
          <span className="text-orange-500">Sabor al alcance de todos.</span>
        </h1>
        <p className="mx-auto mt-4 max-w-2xl text-zinc-700 md:text-lg">
          Una marca original, juvenil y cercana; nacida de la pasión por la cocina, comprometida con el servicio y con una experiencia cuidada de principio a fin.
        </p>
      </section>

      {/* Nuestra historia */}
      <section id="historia" className="mx-auto max-w-6xl scroll-mt-24 px-5 pt-10">
        <div className="grid items-center gap-8 rounded-[2rem] bg-white p-6 shadow-sm md:grid-cols-[1.3fr_0.7fr] md:p-10">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-orange-600">Nuestra historia</p>
            <h2 className="mt-1 text-3xl font-extrabold italic md:text-4xl">Un sueño que comenzó con un carrito de hamburguesas.</h2>
            <div className="mt-5 grid gap-4 text-zinc-700 md:text-lg">
              <p className="text-lg font-semibold text-orange-700 md:text-xl">En Burger Planet creamos más que hamburguesas: creamos buenos momentos.</p>
              <p>
                Somos un concepto 100% mexicano, nacido en Lerdo, Durango, de la pasión por la buena comida, el servicio cercano y los antojos que se disfrutan en compañía.
              </p>
              <p>
                Burger Planet nació en 2021, impulsado por una pasión por la cocina y una idea sencilla: <b className="text-zinc-900">ofrecer hamburguesas de gran calidad al alcance de todos.</b>
              </p>
              <p>
                Comenzamos en casa, con un pequeño carrito, una inversión modesta y el apoyo de nuestra familia. Al principio, nuestro menú era sencillo y nuestros recursos limitados. Incluso preparábamos las papas fritas en una olla convencional. Pero desde el primer día tuvimos algo muy claro: la calidad nunca debía depender del tamaño de nuestro negocio.
              </p>
              <p>
                Gracias a la confianza de nuestros primeros clientes, sus recomendaciones y el esfuerzo de familiares, amigos y colaboradores, comenzamos a crecer. Incorporamos nuevas recetas, ampliamos nuestro menú y llegamos a más personas a través de plataformas de entrega a domicilio.
              </p>
              <p>
                Con el tiempo, transformamos también nuestras instalaciones, mejoramos nuestros equipos y perfeccionamos cada detalle de nuestra presentación, sin abandonar la esencia con la que comenzamos.
              </p>
              <p>
                Hoy seguimos construyendo Burger Planet con la misma pasión de aquel primer día, agradecidos con quienes nos han acompañado y con quienes forman parte de nuestro equipo.
              </p>
              <p className="font-bold text-zinc-900">Porque más que vender hamburguesas, queremos crear buenos momentos al alcance de todos.</p>
            </div>
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element -- personaje */}
          <img src={`${ASSETS}/hawaiana.webp`} alt="" loading="lazy" className="mx-auto w-56 -rotate-3 drop-shadow-2xl md:w-72" />
        </div>
      </section>

      {/* Nuestro concepto */}
      <section id="concepto" className="mx-auto max-w-6xl scroll-mt-24 px-5 pt-14">
        <div className="relative grid items-center overflow-hidden rounded-[2rem] bg-zinc-950 text-white md:grid-cols-2">
          {/* eslint-disable-next-line @next/next/no-img-element -- personaje */}
          <img src={`${ASSETS}/newyork-calle.webp`} alt="" loading="lazy" className="h-72 w-full object-cover md:h-full" />
          <div className="p-7 md:p-10">
            <p className="text-xs font-bold uppercase tracking-widest text-orange-400">Nuestro concepto</p>
            <h2 className="mt-1 text-3xl font-extrabold italic md:text-4xl">Un mundo de sabores, una misma pasión.</h2>
            <div className="mt-4 grid gap-3 text-white/85">
              <p>En Burger Planet creemos que una hamburguesa puede ser mucho más que una receta tradicional.</p>
              <p>
                Nuestro concepto nace de la inspiración en los sabores y las culturas de distintos lugares del mundo. De ahí surgen especialidades como la Mexicana, la Polaca, la Italiana y muchas más, cada una con ingredientes y combinaciones que le dan una personalidad propia.
              </p>
              <p>
                Esa misma creatividad dio vida a nuestros personajes: una familia divertida y original que representa nuestras especialidades y refleja el espíritu juvenil de Burger Planet.
              </p>
              <p>
                Pero nuestra identidad va más allá de las recetas y los personajes. Está también en los pequeños detalles: nuestros panes marcados, empaques personalizados y la dedicación que ponemos en cada pedido.
              </p>
              <p className="font-bold text-white">Somos una marca que busca hacer las cosas diferentes, sin olvidar lo más importante: el sabor, la calidad y las personas.</p>
            </div>
          </div>
        </div>
        {/* La familia de personajes */}
        <div className="mt-6 flex flex-wrap items-end justify-center gap-2 md:gap-4">
          {["mexicana", "polaca", "italiana", "hawaiana", "newyork", "vaquero", "picante"].map((c, i) => (
            // eslint-disable-next-line @next/next/no-img-element -- personaje
            <img key={c} src={`${ASSETS}/${c}.webp`} alt="" loading="lazy" className={`w-20 drop-shadow-lg sm:w-24 md:w-32 ${i % 2 ? "rotate-3" : "-rotate-3"}`} />
          ))}
        </div>
      </section>

      {/* Misión y visión */}
      <section id="mision" className="mx-auto grid max-w-6xl scroll-mt-24 gap-5 px-5 pt-14 md:grid-cols-2">
        <article className="rounded-[2rem] bg-white p-7 shadow-sm md:p-9">
          <span className="text-4xl">🎯</span>
          <h2 className="mt-2 text-3xl font-extrabold italic">Nuestra misión</h2>
          <div className="mt-4 grid gap-3 text-zinc-700">
            <p>Ofrecer hamburguesas y alimentos de calidad, con recetas originales, una presentación cuidada y una experiencia que conserve su valor para cada cliente.</p>
            <p>Nos comprometemos a brindar un servicio cercano, honesto y atento, donde cada cliente se sienta bienvenido, escuchado y valorado.</p>
            <p className="font-bold text-zinc-900">Creemos que una gran experiencia debe estar al alcance de más personas y que servir a los demás es parte esencial de lo que somos.</p>
          </div>
        </article>
        <article className="rounded-[2rem] bg-orange-500 p-7 text-white shadow-sm md:p-9">
          <span className="text-4xl">🔭</span>
          <h2 className="mt-2 text-3xl font-extrabold italic">Nuestra visión</h2>
          <div className="mt-4 grid gap-3 text-white/95">
            <p>Consolidar a Burger Planet como una marca de comida rápida cercana, innovadora y reconocida por su calidad y servicio.</p>
            <p>Aspiramos a crecer en toda la Comarca Lagunera y, posteriormente, llevar nuestra experiencia a nuevas ciudades, conservando siempre nuestra esencia familiar, nuestras recetas originales y nuestro compromiso de ofrecer un valor auténtico.</p>
            <p className="font-bold text-white">Queremos llegar a más personas, generar oportunidades para nuestro equipo y construir un legado que crezca junto con nuestra familia.</p>
          </div>
        </article>
      </section>

      {/* Valores */}
      <section id="valores" className="mx-auto max-w-6xl scroll-mt-24 px-5 pt-14">
        <div className="text-center">
          <p className="text-xs font-bold uppercase tracking-widest text-orange-600">Lo que nos mueve</p>
          <h2 className="mt-1 text-3xl font-extrabold italic md:text-4xl">Nuestros valores</h2>
        </div>
        <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {VALUES.map((v, i) => (
            <article key={v.title} className="rounded-3xl border border-orange-100 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-3xl">{v.icon}</span>
                <span className="text-2xl font-extrabold text-orange-500">0{i + 1}</span>
              </div>
              <h3 className="mt-3 font-extrabold uppercase leading-snug text-orange-600">{v.title}</h3>
              <p className="mt-2 text-sm text-zinc-700">{v.text}</p>
            </article>
          ))}
        </div>
      </section>

      {/* Manifiesto */}
      <section id="esencia" className="mx-auto max-w-6xl scroll-mt-24 px-5 py-14">
        <div className="relative overflow-hidden rounded-[2rem] bg-gradient-to-br from-orange-500 to-orange-700 p-7 text-white md:p-12">
          <p className="text-xs font-bold uppercase tracking-widest text-white/80">Nuestra esencia · Manifiesto Burger Planet</p>
          <div className="mt-4 grid max-w-3xl gap-2 text-lg md:text-xl">
            {MANIFESTO.map((line) => (
              <p key={line}>{line}</p>
            ))}
          </div>
          <p className="mt-6 max-w-3xl text-2xl font-extrabold italic md:text-4xl">Eso es Burger Planet. Una familia, muchas historias y una misma pasión.</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <a href={MENU_URL} className="rounded-full bg-zinc-950 px-6 py-3 text-sm font-extrabold text-white hover:bg-zinc-800">Ver el menú →</a>
            <a href={WA_ORDER} target="_blank" rel="noopener" className="rounded-full bg-white px-6 py-3 text-sm font-extrabold text-orange-700 hover:bg-orange-50">Pedir por WhatsApp</a>
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element -- personaje */}
          <img src={`${ASSETS}/vaquero.webp`} alt="" loading="lazy" className="pointer-events-none absolute -bottom-4 -right-4 hidden w-56 rotate-6 opacity-95 drop-shadow-2xl lg:block" />
        </div>
      </section>

      <SiteFooter links={links} />
    </div>
  );
}
