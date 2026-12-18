# ARM #2 — Auditoría y remediación de vulnerabilidades npm

Seguimiento de https://github.com/larzekao9/ARM/issues/2 (2026-12-17).

## Resultado antes / después

| Auditoría | Antes | Después (`npm audit fix`, sin `--force`) |
|---|---|---|
| `npm audit` (total) | 14 (1 crítica, 2 altas, 10 moderadas, 1 baja) | **11 (0 críticas, 2 altas, 9 moderadas, 0 bajas)** |
| `npm audit --omit=dev` (producción) | 9 (1 crítica, 2 altas, 6 moderadas) | **7 (0 críticas, 2 altas, 5 moderadas)** |

- **Críticas resueltas (0 bloqueantes de piloto)**:
  - `cross-spawn` (`GHSA-ghv9-86vm-4v8m`, `GHSA-m6qr-m48x-3xhh`, `GHSA-w3gc-668g-rf8f`, crítica) actualizada a versión parcheada sin cambios incompatibles.
  - `minimatch` (`GHSA-3924-r96c-gp9w`, baja, devDependency) actualizada sin cambios incompatibles.
  - `rimraf` eliminada de la cadena vulnerable de producción.
- Lockfile (`package-lock.json`) regenerado por `npm` y verificado con `npm ci` limpio.

## Riesgo residual documentado (NO se aplicó `npm audit fix --force`)

1. **Cadena `exceljs@4.4.0` (producción — 2 altas `unzipper` + `exceljs`, 5 moderadas `glob`/`archiver`/`archiver-utils`/`zip-stream`/`uuid`)**:
   - `npm audit fix --force` propone un **downgrade breaking e inseguro** a `exceljs@1.7.0` / `3.4.0`, expresamente descartado.
   - **Análisis de explotabilidad en ARM**: `exceljs` se utiliza únicamente en `arm/src/casos-de-uso/excel-inventario.ts` desde el panel autenticado del dueño, operando exclusivamente en memoria (`libro.xlsx.writeBuffer()` y `libro.xlsx.load(bytes)`). No invoca `unzipper.Extract` hacia el sistema de archivos (mitiga el vector Zip Slip de `GHSA-2756-j7rr-9464`), ni expone rutas `glob` o `uuid` controladas por clientes externos.
   - **Plan de seguimiento**: monitorear nueva versión estable de `exceljs` o evaluar reemplazo por una librería sin `unzipper`/`archiver` en S3 si el riesgo deja de ser aceptable.
2. **Cadena `drizzle-kit` → `@esbuild-kit/esm-loader` → `esbuild <=0.24.2` (solo devDependency — 4 moderadas)**:
   - `npm audit fix --force` propone bajar a `drizzle-kit@0.18.1` (breaking change).
   - No entra en el bundle ni en el runtime de producción (`npm audit --omit=dev` no la reporta); `drizzle-kit` solo se ejecuta como CLI de migraciones.

## Verificación tras `npm ci`
- `npm audit` y `npm audit --omit=dev`: **0 vulnerabilidades críticas**.
- `scripts/prueba-excel.ts` en sandbox aislado migrado.
- Regresiones completas de ARM (API, pedidos, #3, #4, #5, #6, pagos, delivery) en sandboxes aislados nuevos.
