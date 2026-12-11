<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# Cómo trabajar en B-POS (para cualquier agente: Claude Code, Codex u otro)

B-POS es un punto de venta en la nube para restaurantes, tiendas y ferreterías en México. Lo usan negocios reales todos los días: un error en `main` llega a sus cajas en minutos. Varios agentes (Claude Code y Codex) trabajan en este repositorio **por turnos, en la misma carpeta de la computadora del dueño**: cuando a uno se le acaba el uso, el otro continúa. Por eso todo lo que el siguiente necesite saber tiene que quedar en el repositorio (rama, commits, Pull Request y la nota de relevo), no en la memoria de una herramienta.

## Idioma y trato

- Todo en **español de México**: mensajes al dueño, commits, Pull Requests, comentarios de código y textos de la app.
- El dueño no es programador. Explícale en palabras sencillas qué hiciste, qué probaste y qué falta. Nada de tecnicismos sin explicar.
- No le pidas confirmación para cada paso: haz el trabajo completo y al final cuéntale. Pregunta solo cuando una decisión de verdad sea suya (precios, textos legales, datos de trámites, algo que cambie cómo trabaja su negocio).

## Cómo está armado

| Parte | Dónde |
|---|---|
| Web y API (Next.js 16, React 19, TypeScript, Tailwind 4, Zod 4) | `app/`, `components/`, `lib/` |
| Producción: Cloudflare Workers con OpenNext. **No usamos Vercel.** | `wrangler.jsonc`, `custom-worker.ts`, `open-next.config.ts` |
| Base de datos: Cloudflare D1 a través de una capa propia compatible con Supabase (supabase-js apunta a `/sb`) | `nube/`, `lib/supabase/` |
| Migraciones SQL numeradas | `supabase/migrations/NNNN_nombre.sql` |
| Agent de Windows (impresoras, caja local, Bridge de Uber/DiDi/Rappi) | `bpos-agent/` |
| App del dueño para Android | `bpos-android/` |
| Pruebas y utilidades | `scripts/` (pruebas: `scripts/test-*.ts`) |

- `main` es producción. Cada cosa que entra a `main` se compila y publica sola en www.bpos.com.mx (Cloudflare Workers Builds). `https://www.bpos.com.mx/api/version` dice qué commit está publicado.
- Muchos archivos usan saltos de línea **CRLF**. Respétalos al editar; no conviertas archivos completos.
- Planes: Basic, Pro (+ KDS y delivery) y Max (+ IA). Revisa en el código qué plan habilita cada función antes de agregar una.

## Al empezar un turno (antes de tocar nada)

1. `git status` y `git branch --show-current`: mira en qué rama estás y si hay cambios sin guardar.
2. **Si hay cambios sin guardar o una rama a medias, son del agente anterior: NO los borres ni los descartes.** Lee `docs/agentes/relevo.md` (si existe) y `git diff` para entender en qué iba, y continúa ahí, o pregúntale al dueño si no queda claro.
3. Si todo está limpio, regresa a `main` y actualízalo (`git checkout main` y `git pull`) antes de crear tu rama.
4. Nunca trabajen dos agentes **al mismo tiempo** en esta carpeta: se pisan los cambios.

## Flujo para cada cambio (función nueva o arreglo)

1. **Rama:** parte de `main` actualizado y crea una rama `claude/<tema>`, `codex/<tema>`, `feat/<tema>` o `fix/<tema>`. Si te piden continuar el trabajo de otro agente, usa **su** rama y lee primero la nota de relevo, la descripción de su PR y sus últimos commits.
2. **Entiende antes de cambiar:** busca cómo está hecho algo parecido en el repositorio y sigue ese estilo. Para código de Next.js, lee la guía que toque en `node_modules/next/dist/docs/`.
3. **Haz solo lo que se pidió.** Si ves otra cosa que arreglar, menciónala al final en lugar de hacerla.
4. **Revisa tipos:** `npx tsc --noEmit -p .` debe salir sin errores. También revisa `scripts/`, porque el build de producción los compila.
5. **Pruebas:** corre las de lo que tocaste (`npx tsx scripts/test-<tema>.ts`). Si agregas lógica importante (dinero, inventario, cortes, permisos, sincronización), agrega o amplía su prueba.
6. **Pruébalo funcionando** si puedes: `NEXT_PUBLIC_BPOS_LOCAL=1 npx next dev -p 3200` arranca B-POS en modo local, sin nube. El usuario de prueba local es "Administrador" con PIN 1234 (dato de ejemplo del código, no es de un negocio real).
7. **Commits** claros en español que expliquen el porqué.
8. **Pull Request a `main`** con: qué cambió y por qué, cómo lo probaste, qué **no** pudiste probar y qué tiene que hacer el dueño (por ejemplo aplicar una migración o probarlo en la caja).
9. **Unir a `main` y publicar:** el dueño quiere que el agente termine el trabajo completo. Une el PR (`gh pr merge --merge --delete-branch`) solo cuando los pasos 4 y 5 salieron bien y lo probaste. Si algo no se pudo probar, explícalo en el PR y pregúntale al dueño antes de unir. Después espera a que Cloudflare publique: en GitHub, el check "Workers Builds: bpos" del commit en `main` debe salir en verde.
10. **Después de publicar:** confirma en `/api/version` que salió el commit y corre `npm run revisar-paginas` (abre las páginas públicas de producción).

## Prohibido

- Escribir contraseñas, tokens o claves en el código, en commits o en mensajes. Los secretos viven en el panel de Cloudflare; solo se mencionan por su nombre.
- Aplicar migraciones a la base de producción o tocar Cloudflare, DNS, Meta, Mercado Pago u otras cuentas de servicios. Deja el SQL en `supabase/migrations/` y avisa que hay que aplicarlo.
- Cambiar datos acordados (precios de planes, textos legales, datos de trámites) sin preguntar.
- Subir archivos locales: `.claude/launch.json`, `nube-local.db` ni borradores de `docs/` que no sean parte del cambio.
- `git push --force`, `git reset --hard` o borrar ramas de otros.
- Escribir en este repositorio datos personales (nombres de personas, teléfonos, correos, direcciones, datos de clientes): el repositorio es público.

## Al terminar o al quedarte sin uso

Guarda (commit) y sube tu rama a GitHub aunque no esté terminada, y escribe un relevo corto en `docs/agentes/relevo.md` (reemplaza el anterior) y en la descripción del PR:

- Qué hiciste y qué falta.
- Nombre de la rama y link del PR.
- Qué probaste y qué no.
- Si el dueño tiene que hacer algo.

Así el siguiente agente continúa exactamente donde te quedaste. Si el dueño te dice "se me va a acabar el uso" o "sube lo que llevas", haz esto de inmediato.
