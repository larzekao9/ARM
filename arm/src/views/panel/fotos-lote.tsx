"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { subirFotosEnLotePanel, type ResultadoLoteFotosPanel } from "../../controllers/panel";

const MAX_BYTES_TANDA = 8 * 1024 * 1024;
const MAX_BYTES_ARCHIVO = 5 * 1024 * 1024;
const MAX_ARCHIVOS_TANDA = 50;

const ETIQUETA_MOTIVO: Record<string, string> = {
  producto_no_existe: "No coincide con ningún código de producto",
  limite_fotos: "El producto ya alcanzó el límite de fotos",
  archivo_invalido: "Archivo inválido (solo JPG, PNG o WEBP de hasta 5 MB)",
};

export function SubirFotosLote() {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [subiendo, setSubiendo] = useState(false);
  const [progreso, setProgreso] = useState<string | null>(null);
  const [resumen, setResumen] = useState<ResultadoLoteFotosPanel | null>(null);

  async function manejarEnvio(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const lista = Array.from(inputRef.current?.files ?? []);
    if (lista.length === 0) return;

    setSubiendo(true);
    setResumen(null);

    const erroresAcum: ResultadoLoteFotosPanel["errores"] = [];
    const tandas: File[][] = [];
    let actual: File[] = [];
    let bytesActual = 0;

    for (const archivo of lista) {
      if (archivo.size === 0 || archivo.size > MAX_BYTES_ARCHIVO) {
        erroresAcum.push({ archivo: archivo.name, motivo: "archivo_invalido" });
        continue;
      }
      if (actual.length >= MAX_ARCHIVOS_TANDA || (actual.length > 0 && bytesActual + archivo.size > MAX_BYTES_TANDA)) {
        tandas.push(actual);
        actual = [];
        bytesActual = 0;
      }
      actual.push(archivo);
      bytesActual += archivo.size;
    }
    if (actual.length > 0) tandas.push(actual);

    let subidasAcum = 0;
    try {
      for (let i = 0; i < tandas.length; i++) {
        setProgreso(`Subiendo tanda ${i + 1} de ${tandas.length}…`);
        const fd = new FormData();
        for (const f of tandas[i]) fd.append("fotos", f);
        const r = await subirFotosEnLotePanel(null, fd);
        subidasAcum += r.subidas;
        erroresAcum.push(...r.errores);
      }
      setResumen({ ok: true, subidas: subidasAcum, errores: erroresAcum });
      if (inputRef.current) inputRef.current.value = "";
      if (subidasAcum > 0) router.refresh();
    } finally {
      setProgreso(null);
      setSubiendo(false);
    }
  }

  return (
    <form onSubmit={manejarEnvio} className="space-y-3 border-t border-[var(--arm-border)] bg-[#f8faf9] p-4">
      <p className="text-xs text-[var(--arm-muted)]">
        Nombre cada archivo con el código exacto del producto (ej. <code className="font-mono text-[#111917]">HE-002.jpg</code>). Se envían en tandas de hasta 8 MB.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <input
          ref={inputRef}
          name="fotos"
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp"
          disabled={subiendo}
          required
          className="block text-sm text-[#111917] file:mr-3 file:cursor-pointer file:rounded-lg file:border file:border-[var(--arm-border)] file:bg-white file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-[#111917] hover:file:bg-[#eef1ef]"
        />
        <button
          type="submit"
          disabled={subiendo}
          className="inline-flex min-h-10 cursor-pointer items-center rounded-lg bg-[#0b5d4b] px-4 py-2 text-sm font-medium text-white hover:bg-[#084739] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {subiendo ? (progreso ?? "Subiendo…") : "Subir fotos en lote"}
        </button>
      </div>

      {resumen && (
        <div className="space-y-2 rounded-lg border border-[var(--arm-border)] bg-white p-3 text-xs">
          <p className="font-medium text-[#111917]">
            {resumen.subidas === 1 ? "1 foto subida." : `${resumen.subidas} fotos subidas.`}
            {resumen.errores.length > 0 && ` ${resumen.errores.length} con error.`}
          </p>
          {resumen.errores.length > 0 && (
            <ul className="max-h-40 space-y-1 overflow-y-auto text-red-700">
              {resumen.errores.map((err, idx) => (
                <li key={`${err.archivo}-${idx}`}>
                  <span className="font-mono">{err.archivo}</span>: {ETIQUETA_MOTIVO[err.motivo] ?? err.motivo}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </form>
  );
}
