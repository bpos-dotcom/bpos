# Relevo entre agentes

Última nota del agente que trabajó antes. Quien termine un turno la reemplaza (ver "Al terminar o al quedarte sin uso" en AGENTS.md).

- **Fecha:** 11 dic 2026
- **Agente:** Claude Code
- **Qué se hizo:** cuponera del club (Configuración → Club → Promocionales): QR únicos en stickers por lotes y/o en el ticket del cliente (reemplazar, los dos o unificado), página /cupon/<código> para activar, cupones de un solo uso que se canjean en caja (número del club) y en el menú en línea (banner sin sesión, aviso y regalito con sesión, "Tus cupones" al pagar) y métricas por lote.
- **Rama / PR:** feat/cuponera-club
- **Qué falta:** crear en la nube de producción las 3 tablas nuevas (bpos_promo_batches, bpos_promo_codes, bpos_promo_coupons): `npx wrangler d1 execute bpos-nube --remote -c wrangler.nube.jsonc --file <archivo>` con el bloque de esas tablas de nube/schema.sql. Sin ellas la cuponera no funciona, pero el resto de B-POS sigue igual.
- **Probado:** scripts/test-cuponera.ts (71 bien), test-nube-rpc, test-nube-rest y test-menu-digital; en la nube local: lote de stickers, activar con el QR, cupón en el menú en línea y en la caja, métricas. No probado: imprimir stickers en la impresora real ni el QR en un ticket impreso.
- **Ojo:** scripts/test-sync-ligera-nube.ts ya fallaba en main (12 mal) antes de este cambio; no es de la cuponera.
- **El dueño tiene que:** configurar sus cupones en Promocionales, imprimir un sticker de prueba y escanearlo con su celular.

## Pendientes conocidos (por si el dueño pregunta)

- Bot de WhatsApp, después de que Meta apruebe la revisión de la app: botones interactivos; que el pedido confirmado por el cliente llegue a Pedidos en línea con la etiqueta WhatsApp y suene la voz `WA_VOICE` (lib/notifications/settings.ts); que el bot conozca las opciones (modifierGroups) y los días de las promos (saleSchedule) en `lib/wa/bot.ts`; el envío de Burger Planet se cotiza, no inventar costo. Mientras Meta revisa, NO cambiar el bot ni el negocio de prueba.
- Voces guardadas sin usar todavía: DiDi Food, Rappi y Uber Eats (`DIDI_VOICE`, `RAPPI_VOICE`, `UBER_VOICE`), solo para cuando exista la conexión oficial con cada app.
- PAUSADO por el dueño hasta que Meta termine la revisión: "imprimir sin Agent sin avisos" (un solo aviso suave por sesión cuando la sucursal no tiene B-POS Agent, en vez de un aviso rojo en cada venta). Está guardado en `git stash` ("sin-agent-sin-avisos (pausado por el usuario)"); toca app/pos/page.tsx, components/print/ReprintDialog.tsx y lib/agent/client.ts. No aplicarlo ni borrarlo sin que el dueño lo pida.
