# Relevo entre agentes

Última nota del agente que trabajó antes. Quien termine un turno la reemplaza (ver "Al terminar o al quedarte sin uso" en AGENTS.md).

- **Fecha:** 11 dic 2026
- **Agente:** Claude Code
- **Qué se hizo:** se escribieron las reglas de trabajo para agentes en AGENTS.md.
- **Rama / PR:** docs/reglas-agentes
- **Qué falta:** nada de este tema.
- **Probado:** no aplica (solo documentación).
- **El dueño tiene que:** nada.

## Pendientes conocidos (por si el dueño pregunta)

- Bot de WhatsApp, después de que Meta apruebe la revisión de la app: botones interactivos; que el pedido confirmado por el cliente llegue a Pedidos en línea con la etiqueta WhatsApp y suene la voz `WA_VOICE` (lib/notifications/settings.ts); que el bot conozca las opciones (modifierGroups) y los días de las promos (saleSchedule) en `lib/wa/bot.ts`; el envío de Burger Planet se cotiza, no inventar costo. Mientras Meta revisa, NO cambiar el bot ni el negocio de prueba.
- Voces guardadas sin usar todavía: DiDi Food, Rappi y Uber Eats (`DIDI_VOICE`, `RAPPI_VOICE`, `UBER_VOICE`), solo para cuando exista la conexión oficial con cada app.
- PAUSADO por el dueño hasta que Meta termine la revisión: "imprimir sin Agent sin avisos" (un solo aviso suave por sesión cuando la sucursal no tiene B-POS Agent, en vez de un aviso rojo en cada venta). Está guardado en `git stash` ("sin-agent-sin-avisos (pausado por el usuario)"); toca app/pos/page.tsx, components/print/ReprintDialog.tsx y lib/agent/client.ts. No aplicarlo ni borrarlo sin que el dueño lo pida.
