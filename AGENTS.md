<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

---

## Estado de la migración: Nova sin Mastra (2026-12-05)

- Hecho (M1–M5): agente sobre Vercel AI SDK, memoria propia (`conversaciones`, `mensajes`), herramientas con `tool()`,
  guardia con reintentos, router de 3 especialistas (`agente/src/nova/router.ts`) y paquetes de Mastra desinstalados.
- Pendiente: renombrar `agente/src/nova/`; borrar las tablas `mastra_*` viejas de la base local `nova_agente`;
  actualizar `docs/diagramas/bd-agente.drawio`.
- Plan original: `plan-migracion-sin-mastra-especialistas.md`.
