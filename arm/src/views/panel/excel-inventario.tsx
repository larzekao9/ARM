"use client";

import { useActionState } from "react";
import { aplicarExcel, revisarExcel, type EstadoImportacion } from "../../controllers/excel-inventario";
import { BotonSubmit } from "./controles";

const enlace = "text-xs font-medium text-[#0b5d4b] underline";
const caja = "max-h-64 overflow-y-auto rounded-lg border border-[var(--arm-border)] bg-white text-sm";

function Errores({ lista }: { lista: string[] }) {
  if (!lista.length) return null;
  return (
    <ul className="max-h-48 overflow-y-auto rounded-lg bg-red-50 px-3 py-2 text-xs text-red-800">
      {lista.map((e) => <li key={e}>{e}</li>)}
    </ul>
  );
}

export function ExcelInventario() {
  const [revision, revisar] = useActionState<EstadoImportacion, FormData>(revisarExcel, { paso: "inicio" });
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <a href="/api/panel/inventario" className="inline-flex min-h-9 items-center rounded-lg border border-[var(--arm-border)] bg-white px-3 py-1.5 text-xs font-medium text-[#111917] hover:bg-[#f0f3f1]">
          Exportar a Excel
        </a>
      </div>
      <details className="rounded-xl border border-[var(--arm-border)] bg-white">
        <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-[#111917]">Importar productos desde Excel</summary>
        <div className="space-y-3 border-t border-[var(--arm-border)] bg-[#f8faf9] p-4">
          <p className="text-xs text-[#2c3834]">
            1. Descargue la <a href="/api/panel/inventario?plantilla=1" className={enlace}>plantilla vacía</a> (o use el archivo exportado). 2. Llénela. 3. Súbala y revise antes de aplicar.
          </p>
          <form action={revisar} className="flex flex-wrap items-center gap-2">
            <input name="archivo" type="file" accept=".xlsx" required aria-label="Archivo de Excel" className="text-xs" />
            <BotonSubmit chico variante="secundario" cargandoTexto="Revisando…">Revisar archivo</BotonSubmit>
          </form>
          {revision.paso === "inicio" && revision.error && <Errores lista={[revision.error]} />}
          {revision.paso === "revision" && <Revision key={revision.filas} r={revision} />}
        </div>
      </details>
    </div>
  );
}

function Revision({ r }: { r: Extract<EstadoImportacion, { paso: "revision" }> }) {
  const [resultado, aplicar] = useActionState<EstadoImportacion, FormData>(aplicarExcel, { paso: "inicio" });
  if (resultado.paso === "listo") {
    return (
      <div className="space-y-2">
        <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900">{resultado.mensaje}</p>
        <Errores lista={resultado.errores} />
      </div>
    );
  }
  if (r.errores.length) {
    return (
      <div className="space-y-2">
        <p className="text-sm font-medium text-red-800">Corrija estas filas y vuelva a subir el archivo. No se cambió nada.</p>
        <Errores lista={r.errores} />
      </div>
    );
  }
  return (
    <form action={aplicar} className="space-y-2">
      <input type="hidden" name="filas" value={r.filas} />
      <p className="text-sm text-[#111917]">
        {r.cambios.length === 0 ? "El archivo no cambia nada." : `${r.cambios.length} producto(s) van a cambiar.`} {r.sinCambios > 0 && `${r.sinCambios} quedan igual.`}
      </p>
      {r.cambios.length > 0 && (
        <>
          <ul className={`${caja} divide-y divide-[var(--arm-border)]`}>
            {r.cambios.map((c) => (
              <li key={c.id} className="px-3 py-2">
                <span className="font-medium">{c.nombre}</span> <span className="font-mono text-xs text-[var(--arm-muted)]">{c.id}</span>
                <p className="text-xs text-[#2c3834]">{c.resumen}</p>
              </li>
            ))}
          </ul>
          <BotonSubmit chico cargandoTexto="Aplicando…">Aplicar cambios</BotonSubmit>
          {resultado.paso === "inicio" && resultado.error && <Errores lista={[resultado.error]} />}
        </>
      )}
    </form>
  );
}
