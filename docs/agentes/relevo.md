# Relevo entre agentes

**Último cambio:** "Powered by B-POS" en las páginas de los negocios + métricas de crecimiento (rama `feat/powered-by-bpos`, unida a `main`).

## Qué se hizo
- Leyenda chica gris al final del menú digital (/m), sitio propio (/sitio y dominios propios como burgerplanet.com.mx), club (/fidelidad), cupón (/cupon) y "avisar entregado" (/entregado): "Powered by B-POS · Contrata ahora (14 días de prueba gratis)". No sale en la caja, kiosco, landing ni pantallas internas. `components/layout/PoweredByBpos.tsx`, reglas en `lib/growth-sources.ts`.
- El clic pasa por `/api/bpos-prueba?from=<origen>`: se guarda en la tabla D1 `bpos_growth_events`, deja la cookie `bpos_ref` (30 días) y lleva a bpos.com.mx.
- Correo al dueño de B-POS (variable `BPOS_AVISOS_EMAIL`, si no: equipo@bpos.com.mx) por cada clic (uno por persona al día) y por cada negocio nuevo registrado (`app/api/registro`).
- Métricas en Configuración → Administrador de B-POS → "Crecimiento de B-POS" (`/api/admin/crecimiento`, `components/admin/GrowthCard.tsx`).
- Prueba: `npx tsx scripts/test-powered.ts`.

## Pendiente
- Crear la tabla `bpos_growth_events` en la D1 de producción (SQL en `nube/schema.sql`, busca bpos_growth_events). Sin la tabla la leyenda y los correos funcionan, pero no se guardan las métricas.
- No se probó el correo real (en local no hay clave de Resend).
