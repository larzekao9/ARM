"use client";

import { useMemo, useState } from "react";
import { MONEDAS, formatearMonto, monedaDe } from "@nova/comun/moneda";
import { leerNumero } from "@nova/comun/numeros";
import type { ListaEntendida } from "@/casos-de-uso/entender-lista";
import { aplicarReceta, describirColumna, letraDeColumna, preguntaDeCambio, type CampoReceta, type Receta } from "@/casos-de-uso/receta-lista";

const CAMPOS: Array<{ campo: CampoReceta; etiqueta: string }> = [
  { campo: "ignorar", etiqueta: "No se usará" },
  { campo: "nombre", etiqueta: "Nombre del producto" },
  { campo: "precio", etiqueta: "Precio de venta" },
  { campo: "stock", etiqueta: "Cantidad (stock)" },
  { campo: "codigo", etiqueta: "Código" },
  { campo: "categoria", etiqueta: "Categoría" },
  { campo: "marca", etiqueta: "Marca" },
  { campo: "descripcion", etiqueta: "Descripción" },
  { campo: "precio_por_variante", etiqueta: "Precio de una talla o tamaño" },
  { campo: "stock_por_variante", etiqueta: "Cantidad de una talla o tamaño" },
  { campo: "stock_minimo", etiqueta: "Stock mínimo" },
  { campo: "mayoreo", etiqueta: "Mayoreo desde" },
  { campo: "visible", etiqueta: "Mostrar a clientes" },
];
const control =
  "min-h-11 w-full rounded-lg border border-[var(--arm-control)] bg-white px-3 text-base text-[var(--arm-ink)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]";

const mostrarPrecio = (p: string, moneda: string) => {
  const n = Number(p);
  if (!Number.isFinite(n)) return `«${p}» no es un precio`;
  return formatearMonto(n, moneda);
};

/** «Así entendimos su lista»: qué es cada columna, con ejemplos reales, para confirmar o corregir. */
export function EntenderLista({
  lista,
  nombreArchivo,
  pendiente,
  onHoja,
  onContinuar,
  onOtro,
}: {
  lista: ListaEntendida;
  nombreArchivo: string;
  pendiente: boolean;
  onHoja: (hoja: string) => void;
  onContinuar: (receta: Receta, cambio: string) => void;
  onOtro: () => void;
}) {
  const [receta, setReceta] = useState<Receta>(lista.receta);
  const [cambio, setCambio] = useState("");

  const poner = (indice: number, c: Partial<Receta["columnas"][number]>) =>
    setReceta((r) => ({ ...r, columnas: r.columnas.map((x) => (x.indice === indice ? { ...x, ...c } : x)) }));

  const elegirCampo = (indice: number, campo: CampoReceta) =>
    poner(indice, {
      campo,
      variante: campo.endsWith("_por_variante") ? describirColumna(lista.muestra, receta, indice).titulo : null,
    });

  const cambioLeido = leerNumero(cambio)?.valor ?? null;
  const propia = lista.monedaNegocio;
  const sinDecir = receta.moneda === "desconocida";
  const convierte = !sinDecir && receta.moneda !== propia;
  const cambioOk = cambioLeido !== null && cambioLeido >= 0.0001 && cambioLeido <= 1_000_000;
  const pregunta = useMemo(() => (convierte ? preguntaDeCambio(receta.moneda, propia) : null), [convierte, receta.moneda, propia]);
  const debeElegir = lista.pistaDolar || Boolean(lista.rango?.parecenOtraMoneda);
  const ejemplos = useMemo(() => {
    const factor = pregunta && cambioOk ? pregunta.factor(cambioLeido!) : 1;
    return aplicarReceta(lista.muestra, receta, { cambio: factor, decimales: monedaDe(propia).decimales }).filter((f) => f.nombre).slice(0, 3);
  }, [lista.muestra, receta, cambioLeido, cambioOk, pregunta, propia]);

  const cuantas = (c: CampoReceta) => receta.columnas.filter((x) => x.campo === c).length;
  const falta =
    cuantas("nombre") === 0
      ? "Indique qué columna tiene el nombre del producto."
      : cuantas("precio") + cuantas("precio_por_variante") === 0
        ? "Indique qué columna tiene el precio de venta."
        : cuantas("precio") > 1
          ? "Hay más de un precio. Deje solo el que cobra a sus clientes y ponga «No se usará» en el otro."
          : sinDecir && debeElegir
            ? "Elija en qué moneda están los precios."
            : pregunta && !cambioOk
              ? "Escriba el cambio para convertir los precios."
              : null;

  return (
    <section className="space-y-5 rounded-xl border border-[var(--arm-border)] bg-white p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-[var(--arm-ink)]">
            {lista.fuente === "ia" ? "Así entendimos su lista" : "Díganos qué hay en cada columna"}
          </h2>
          <p className="mt-0.5 break-words text-sm text-[var(--arm-muted)]">
            {nombreArchivo}. Revise y corrija lo que haga falta. Todavía no se guarda nada.
          </p>
        </div>
        <button
          type="button"
          disabled={pendiente}
          onClick={onOtro}
          className="min-h-11 cursor-pointer rounded-lg border border-[var(--arm-control)] bg-white px-3 text-sm font-medium text-[var(--arm-ink)] hover:bg-[var(--arm-bg)]"
        >
          Elegir otro archivo
        </button>
      </div>

      {lista.aviso && (
        <p role="status" className="rounded-lg border border-[var(--arm-pend)] bg-[var(--arm-pend-soft)] px-3 py-2 text-sm text-[var(--arm-pend-soft-ink)]">
          {lista.aviso}
        </p>
      )}

      {lista.hojas.length > 1 && (
        <label className="block text-sm font-medium text-[var(--arm-ink)]">
          Hoja del archivo
          <select value={lista.hojaActiva} disabled={pendiente} onChange={(e) => onHoja(e.target.value)} className={`mt-1 ${control}`}>
            {lista.hojas.map((h) => (
              <option key={h}>{h}</option>
            ))}
          </select>
        </label>
      )}

      <ul className="divide-y divide-[var(--arm-border)] rounded-xl border border-[var(--arm-border)]">
        {receta.columnas.map((c) => {
          const d = describirColumna(lista.muestra, receta, c.indice);
          const variante = c.campo.endsWith("_por_variante");
          return (
            <li key={c.indice} className={`grid gap-2 p-3 sm:grid-cols-2 sm:items-center ${c.campo === "ignorar" ? "bg-[var(--arm-bg)]" : ""}`}>
              <div className="min-w-0">
                <p className="break-words text-sm font-semibold text-[var(--arm-ink)]">
                  {d.titulo} <span className="font-normal text-[var(--arm-muted)]">· columna {letraDeColumna(c.indice)}</span>
                </p>
                <p className="break-words text-sm text-[var(--arm-muted)]">{d.ejemplos.length ? `Ej.: ${d.ejemplos.join(" · ")}` : "Sin datos"}</p>
              </div>
              <div className="space-y-2">
                <select
                  aria-label={`Qué es la columna ${d.titulo}`}
                  value={c.campo}
                  disabled={pendiente}
                  onChange={(e) => elegirCampo(c.indice, e.target.value as CampoReceta)}
                  className={control}
                >
                  {CAMPOS.map((o) => (
                    <option key={o.campo} value={o.campo}>
                      {o.etiqueta}
                    </option>
                  ))}
                </select>
                {variante && (
                  <label className="block text-sm text-[var(--arm-ink)]">
                    ¿Qué talla o tamaño es?
                    <input
                      value={c.variante ?? ""}
                      maxLength={40}
                      disabled={pendiente}
                      onChange={(e) => poner(c.indice, { variante: e.target.value })}
                      className={`mt-1 ${control}`}
                    />
                  </label>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold text-[var(--arm-ink)]">¿En qué moneda están los precios de la lista?</legend>
        {lista.rango?.parecenOtraMoneda && (
          <p className="text-sm font-medium text-[var(--arm-pend-soft-ink)]">
            Los precios van de {formatearMonto(lista.rango.min, "COP").slice(2)} a {formatearMonto(lista.rango.max, "COP").slice(2)}. No parecen {monedaDe(propia).nombre.toLowerCase()}, la moneda de su negocio.
          </p>
        )}
        {lista.pistaDolar && <p className="text-sm font-medium text-[var(--arm-pend-soft-ink)]">El archivo menciona dólares.</p>}
        {sinDecir && !debeElegir && (
          <p className="text-sm text-[var(--arm-muted)]">El archivo no lo dice. Tomaremos los precios en {monedaDe(propia).nombre.toLowerCase()}.</p>
        )}
        <select
          aria-label="Moneda de la lista"
          value={sinDecir ? (debeElegir ? "" : propia) : receta.moneda}
          disabled={pendiente}
          onChange={(e) => {
            const moneda = e.target.value;
            setReceta((r) => ({ ...r, moneda }));
            setCambio("");
          }}
          className={`max-w-md ${control}`}
        >
          {sinDecir && debeElegir && <option value="">Elija la moneda</option>}
          {[...MONEDAS].sort((a, b) => Number(b.codigo === propia) - Number(a.codigo === propia)).map((m) => (
            <option key={m.codigo} value={m.codigo}>
              {m.nombre} ({m.simbolo}){m.codigo === propia ? " · la de su negocio" : ""}
            </option>
          ))}
        </select>
        {pregunta && (
          <div className="space-y-2">
            <label className="block max-w-md text-sm font-medium text-[var(--arm-ink)]">
              {pregunta.texto}
              <input inputMode="decimal" value={cambio} disabled={pendiente} onChange={(e) => setCambio(e.target.value)} className={`mt-1 ${control}`} />
            </label>
            <p className="text-sm text-[var(--arm-muted)]">
              Con ese cambio convertimos los precios a {monedaDe(propia).nombre.toLowerCase()}. Si prefiere vender en {monedaDe(receta.moneda).nombre.toLowerCase()}, sin convertir,{" "}
              <a href="/panel/configuracion#pais" className="font-medium text-[var(--arm-brand)] underline">
                cambie la moneda de su negocio
              </a>{" "}
              y vuelva a subir la lista.
            </p>
          </div>
        )}
      </fieldset>

      <details className="rounded-xl border border-[var(--arm-border)]">
        <summary className="min-h-11 cursor-pointer px-3 py-3 text-sm font-medium text-[var(--arm-ink)]">¿No empieza donde debe? Ajustar filas</summary>
        <div className="grid gap-3 border-t border-[var(--arm-border)] p-3 sm:grid-cols-2">
          <label className="text-sm font-medium text-[var(--arm-ink)]">
            Fila de los títulos
            <select
              value={receta.tituloHasta}
              disabled={pendiente}
              onChange={(e) => {
                const n = Number(e.target.value);
                setReceta((r) => ({ ...r, tituloDesde: n, tituloHasta: n, primeraFila: n + 1 }));
              }}
              className={`mt-1 ${control}`}
            >
              <option value={0}>No tiene títulos</option>
              {lista.muestra.slice(0, 30).map((f, i) =>
                f.length ? (
                  <option key={i} value={i + 1}>
                    Fila {i + 1}: {f.filter((x) => x !== null).slice(0, 3).join(" · ").slice(0, 50)}
                  </option>
                ) : null,
              )}
            </select>
          </label>
          <label className="flex min-h-11 items-center gap-2.5 text-sm text-[var(--arm-ink)]">
            <input
              type="checkbox"
              checked={receta.filasDeCategoria}
              disabled={pendiente}
              onChange={(e) => setReceta((r) => ({ ...r, filasDeCategoria: e.target.checked }))}
              className="h-5 w-5 shrink-0"
            />
            Las filas con un solo texto son títulos de grupo, como «HERRAMIENTAS»
          </label>
        </div>
      </details>

      {ejemplos.length > 0 && (
        <div className="rounded-xl bg-[var(--arm-bg)] p-3">
          <p className="text-sm font-semibold text-[var(--arm-ink)]">Quedarían así</p>
          <ul className="mt-1 space-y-1 text-sm text-[var(--arm-ink)]">
            {ejemplos.map((f) => (
              <li key={`${f.fila}-${f.nombre}`} className="break-words">
                <strong>{f.nombre}</strong>
                {f.precio ? ` · ${mostrarPrecio(f.precio, pregunta && !cambioOk ? receta.moneda : propia)}` : " · sin precio"}
                {f.stock ? ` · ${f.stock} unidades` : " · sin cantidad"}
                {f.categoria ? ` · ${f.categoria}` : ""}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="space-y-2">
        {falta && <p className="text-sm font-medium text-[var(--arm-pend-soft-ink)]">{falta}</p>}
        <button
          type="button"
          disabled={pendiente || falta !== null}
          onClick={() => onContinuar(receta, cambio)}
          className="min-h-12 cursor-pointer rounded-xl bg-[var(--arm-brand)] px-6 text-base font-semibold text-white hover:bg-[var(--arm-brand-hover)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {pendiente ? "Revisando…" : "Está bien, revisar productos"}
        </button>
      </div>
    </section>
  );
}
