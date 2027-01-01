"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { unstable_rethrow, useRouter } from "next/navigation";
import { subirFotoProductoPanel } from "@/controllers/panel";
import { useAvisos } from "@/views/panel/avisos";
import { coincideBusqueda } from "@/views/panel/buscar";
import { prepararFoto } from "@/views/panel/fotos/preparar-foto";
import { sugerirProducto } from "@/views/panel/fotos/sugerir-producto";

export type ProductoParaFoto = {
  id: string;
  nombre: string;
  marca: string;
  categoria: string;
};

type ItemFoto = {
  clave: string;
  archivo: File;
  vista: string;
  productoId: string;
  estado: "pendiente" | "subiendo" | "ok" | "error";
  error?: string;
};

const ERROR_RED = "No se pudo confirmar. Revise si se guardó antes de repetir.";

function SelectorProductoFoto({
  valor,
  productos,
  deshabilitado,
  alCambiar,
}: {
  valor: string;
  productos: ProductoParaFoto[];
  deshabilitado: boolean;
  alCambiar: (productoId: string) => void;
}) {
  const [busqueda, setBusqueda] = useState("");
  const [abierto, setAbierto] = useState(false);

  const seleccionado = useMemo(() => productos.find((p) => p.id === valor) ?? null, [productos, valor]);

  const resultados = useMemo(() => {
    if (!busqueda.trim()) return productos.slice(0, 8);
    return productos
      .filter((p) => coincideBusqueda(busqueda, `${p.id} ${p.nombre} ${p.marca} ${p.categoria}`))
      .slice(0, 8);
  }, [productos, busqueda]);

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={deshabilitado}
          onClick={() => setAbierto((a) => !a)}
          className={`min-h-11 lg:min-h-9 w-full cursor-pointer rounded-lg border px-3 py-1.5 text-left text-sm focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)] disabled:opacity-50 ${
            seleccionado
              ? "border-[var(--arm-control)] bg-white text-[var(--arm-ink)]"
              : "border-dashed border-[var(--arm-control)] bg-[var(--arm-bg)] text-[var(--arm-muted)]"
          }`}
        >
          {seleccionado ? (
            <span className="block truncate">
              <strong className="font-semibold">{seleccionado.nombre}</strong>{" "}
              <span className="font-mono text-xs text-[var(--arm-muted)]">({seleccionado.id})</span>
            </span>
          ) : (
            <span>Elija el producto…</span>
          )}
        </button>
      </div>

      {abierto && !deshabilitado && (
        <div className="space-y-2 rounded-lg border border-[var(--arm-border)] bg-white p-2 shadow-sm">
          <input
            type="search"
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              if (busqueda.trim() && resultados.length === 1) {
                alCambiar(resultados[0].id);
                setAbierto(false);
                setBusqueda("");
              }
            }}
            placeholder="Buscar por nombre o código…"
            aria-label="Buscar producto para esta foto"
            className="min-h-11 lg:min-h-9 w-full rounded-lg border border-[var(--arm-control)] bg-white px-2.5 text-base lg:text-sm text-[var(--arm-ink)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
          />
          <ul className="max-h-48 space-y-1 overflow-y-auto">
            {valor && (
              <li>
                <button
                  type="button"
                  onClick={() => {
                    alCambiar("");
                    setAbierto(false);
                    setBusqueda("");
                  }}
                  className="min-h-9 w-full cursor-pointer rounded-md px-2.5 py-1 text-left text-xs font-medium text-[var(--arm-muted)] hover:bg-[var(--arm-bg)]"
                >
                  Dejar sin producto (no subir)
                </button>
              </li>
            )}
            {resultados.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  onClick={() => {
                    alCambiar(p.id);
                    setAbierto(false);
                    setBusqueda("");
                  }}
                  className={`min-h-10 w-full cursor-pointer rounded-md px-2.5 py-1.5 text-left text-sm hover:bg-[var(--arm-bg)] ${
                    p.id === valor ? "bg-[var(--arm-brand-soft)] font-semibold text-[var(--arm-brand-soft-ink)]" : "text-[var(--arm-ink)]"
                  }`}
                >
                  <span className="block truncate">{p.nombre}</span>
                  <span className="block font-mono text-xs text-[var(--arm-muted)]">
                    {p.id} · {p.categoria}
                  </span>
                </button>
              </li>
            ))}
            {resultados.length === 0 && (
              <li className="px-2.5 py-2 text-xs text-[var(--arm-muted)]">Sin coincidencias.</li>
            )}
          </ul>
        </div>
      )}
    </div>
  );
}

export function SubirFotosLote({ productos }: { productos: ProductoParaFoto[] }) {
  const router = useRouter();
  const { avisar } = useAvisos();
  const inputRef = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<ItemFoto[]>([]);
  const [subiendo, setSubiendo] = useState(false);
  const [progreso, setProgreso] = useState<string | null>(null);
  const vistasRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const vistas = vistasRef.current;
    return () => {
      for (const u of vistas) URL.revokeObjectURL(u);
      vistas.clear();
    };
  }, []);

  const asignadasPendientes = items.filter((it) => it.productoId && (it.estado === "pendiente" || it.estado === "error"));
  const sinProducto = items.filter((it) => !it.productoId && it.estado !== "ok");
  const fallidas = items.filter((it) => it.estado === "error");

  useEffect(() => {
    if (!subiendo && asignadasPendientes.length === 0) return;
    const avisarSalida = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", avisarSalida);
    return () => window.removeEventListener("beforeunload", avisarSalida);
  }, [subiendo, asignadasPendientes.length]);

  const agregarArchivos = (lista: FileList | null) => {
    if (!lista || lista.length === 0) return;
    const nuevos: ItemFoto[] = Array.from(lista).map((archivo, idx) => {
      const vista = URL.createObjectURL(archivo);
      vistasRef.current.add(vista);
      const sugerido = sugerirProducto(archivo.name, productos) ?? "";
      return {
        clave: `${archivo.name}-${archivo.size}-${idx}-${Date.now()}`,
        archivo,
        vista,
        productoId: sugerido,
        estado: "pendiente",
      };
    });
    setItems((prev) => [...prev, ...nuevos]);
    if (inputRef.current) inputRef.current.value = "";
  };

  const quitarItem = (clave: string) => {
    setItems((prev) => {
      const target = prev.find((x) => x.clave === clave);
      if (target) {
        URL.revokeObjectURL(target.vista);
        vistasRef.current.delete(target.vista);
      }
      return prev.filter((x) => x.clave !== clave);
    });
  };

  const asignarProducto = (clave: string, productoId: string) => {
    setItems((prev) =>
      prev.map((it) => (it.clave === clave ? { ...it, productoId, estado: it.estado === "error" ? "pendiente" : it.estado, error: undefined } : it)),
    );
  };

  const ejecutarSubida = async (soloFallidas: boolean) => {
    const objetivo = items.filter(
      (it) => it.productoId && (soloFallidas ? it.estado === "error" : it.estado === "pendiente" || it.estado === "error"),
    );
    if (objetivo.length === 0) return;

    setSubiendo(true);
    let subidas = 0;
    let errores = 0;

    for (let i = 0; i < objetivo.length; i++) {
      const item = objetivo[i];
      setProgreso(`Subiendo ${i + 1} de ${objetivo.length}…`);
      setItems((prev) => prev.map((x) => (x.clave === item.clave ? { ...x, estado: "subiendo", error: undefined } : x)));

      try {
        const preparada = await prepararFoto(item.archivo);
        if (!preparada.ok) {
          errores++;
          setItems((prev) =>
            prev.map((x) => (x.clave === item.clave ? { ...x, estado: "error", error: preparada.error } : x)),
          );
          continue;
        }
        const fd = new FormData();
        fd.set("foto", preparada.archivo);
        const res = await subirFotoProductoPanel(item.productoId, fd);
        if (res.ok) {
          subidas++;
          setItems((prev) => prev.map((x) => (x.clave === item.clave ? { ...x, estado: "ok" } : x)));
        } else {
          errores++;
          setItems((prev) => prev.map((x) => (x.clave === item.clave ? { ...x, estado: "error", error: res.mensaje } : x)));
        }
      } catch (err) {
        unstable_rethrow(err);
        errores++;
        setItems((prev) => prev.map((x) => (x.clave === item.clave ? { ...x, estado: "error", error: ERROR_RED } : x)));
      }
    }

    setProgreso(null);
    setSubiendo(false);

    if (subidas > 0) router.refresh();
    const omitidas = sinProducto.length;
    const notaOmitidas = omitidas > 0 ? ` ${omitidas} sin producto no se subieron.` : "";

    if (errores === 0 && subidas > 0) {
      avisar({
        ok: true,
        mensaje: `${subidas === 1 ? "1 foto subida." : `${subidas} fotos subidas.`}${notaOmitidas}`,
      });
    } else if (subidas > 0 && errores > 0) {
      avisar({
        ok: false,
        mensaje: `${subidas} subidas y ${errores} fallaron.${notaOmitidas} Puede reintentar solo las fallidas.`,
      });
    } else if (errores > 0) {
      avisar({ ok: false, mensaje: `No se pudieron subir ${errores} fotos. Revise el detalle abajo.` });
    }
  };

  return (
    <div className="space-y-4 border-t border-[var(--arm-border)] bg-[var(--arm-bg)]/50 p-4">
      <p className="text-sm text-[var(--arm-muted)]">
        Elija varias fotos de su celular o computadora. Si el nombre coincide con el código del producto se asigna sola; si no, elija el producto aquí. Se achican y suben de una en una.
      </p>

      <div className="flex flex-wrap items-center gap-3">
        <input
          ref={inputRef}
          name="fotos"
          type="file"
          multiple
          accept="image/*"
          disabled={subiendo}
          onChange={(e) => agregarArchivos(e.target.files)}
          aria-label="Elegir varias fotos"
          className="block min-h-11 w-full min-w-0 max-w-full text-sm text-[var(--arm-ink)] file:mr-3 file:min-h-10 file:cursor-pointer file:rounded-lg file:border file:border-[var(--arm-control)] file:bg-white file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-[var(--arm-ink)] hover:file:bg-[var(--arm-bg)]"
        />
        {items.length > 0 && !subiendo && (
          <button
            type="button"
            onClick={() => {
              for (const it of items) {
                URL.revokeObjectURL(it.vista);
                vistasRef.current.delete(it.vista);
              }
              setItems([]);
            }}
            className="min-h-11 lg:min-h-10 cursor-pointer rounded-lg border border-[var(--arm-control)] bg-white px-3 text-xs font-medium text-[var(--arm-muted)] hover:text-[var(--arm-ink)]"
          >
            Limpiar lista
          </button>
        )}
      </div>

      {items.length > 0 && (
        <>
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {items.map((it) => (
              <li
                key={it.clave}
                className={`flex gap-3 rounded-xl border bg-white p-3 ${
                  it.estado === "error"
                    ? "border-[var(--arm-danger)]"
                    : it.estado === "ok"
                      ? "border-[var(--arm-brand)] bg-[var(--arm-brand-soft)]/30"
                      : "border-[var(--arm-border)]"
                }`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={it.vista}
                  alt={it.archivo.name}
                  className="size-16 shrink-0 rounded-lg border border-[var(--arm-border)] object-cover"
                />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <p className="truncate text-xs font-medium text-[var(--arm-muted)]" title={it.archivo.name}>
                      {it.archivo.name}
                    </p>
                    {!subiendo && it.estado !== "ok" && (
                      <button
                        type="button"
                        onClick={() => quitarItem(it.clave)}
                        aria-label={`Quitar ${it.archivo.name}`}
                        className="cursor-pointer rounded px-1.5 text-xs text-[var(--arm-muted)] hover:bg-[var(--arm-bg)] hover:text-[var(--arm-danger)]"
                      >
                        Quitar
                      </button>
                    )}
                  </div>

                  {it.estado === "ok" ? (
                    <p className="text-xs font-semibold text-[var(--arm-brand-soft-ink)]">Subida correctamente</p>
                  ) : (
                    <SelectorProductoFoto
                      valor={it.productoId}
                      productos={productos}
                      deshabilitado={subiendo}
                      alCambiar={(pid) => asignarProducto(it.clave, pid)}
                    />
                  )}

                  {it.estado === "subiendo" && <p className="text-xs text-[var(--arm-muted)]">Subiendo…</p>}
                  {it.estado === "error" && it.error && (
                    <p className="text-xs font-medium text-[var(--arm-danger)]">{it.error}</p>
                  )}
                </div>
              </li>
            ))}
          </ul>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={subiendo || asignadasPendientes.length === 0}
              onClick={() => ejecutarSubida(false)}
              className="inline-flex min-h-11 cursor-pointer items-center rounded-lg bg-[var(--arm-brand)] px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--arm-brand-hover)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {subiendo
                ? (progreso ?? "Subiendo…")
                : asignadasPendientes.length === 1
                  ? "Subir 1 foto"
                  : `Subir ${asignadasPendientes.length} fotos`}
            </button>

            {fallidas.length > 0 && !subiendo && (
              <button
                type="button"
                onClick={() => ejecutarSubida(true)}
                className="inline-flex min-h-11 cursor-pointer items-center rounded-lg border border-[var(--arm-control)] bg-white px-4 py-2 text-sm font-medium text-[var(--arm-ink)] hover:bg-[var(--arm-bg)]"
              >
                Reintentar {fallidas.length} {fallidas.length === 1 ? "fallida" : "fallidas"}
              </button>
            )}

            {sinProducto.length > 0 && (
              <span className="text-xs text-[var(--arm-muted)]">
                {sinProducto.length === 1
                  ? "1 foto sin producto elegido (no se subirá)."
                  : `${sinProducto.length} fotos sin producto elegido (no se subirán).`}
              </span>
            )}
          </div>
        </>
      )}
    </div>
  );
}
