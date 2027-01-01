"use client";

import Link from "next/link";
import { useMemo, useRef, useState, useTransition } from "react";
import { unstable_rethrow } from "next/navigation";
import type { ListaEntendida } from "@/casos-de-uso/entender-lista";
import type { FilaExcel, SinStock } from "@/casos-de-uso/excel-inventario";
import {
  aplicarImportacionPanel,
  explorarArchivoExcel,
  recalcularPlanExcel,
  type PlanConTope,
  revisarArchivoConReceta,
} from "@/controllers/excel-inventario";
import { EntenderLista } from "./entender-lista";

const POR_PAGINA = 50;
const ERROR_RED = "No se pudo confirmar. Revise si se guardó antes de repetir.";

type Paso = "archivo" | "entender" | "revisar" | "listo";

export function ImportarExcelWizard() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [paso, setPaso] = useState<Paso>("archivo");
  const [archivo, setArchivo] = useState<File | null>(null);
  const [lista, setLista] = useState<ListaEntendida | null>(null);
  const [vistos, setVistos] = useState(POR_PAGINA);
  const [filas, setFilas] = useState<FilaExcel[]>([]);
  const [plan, setPlan] = useState<PlanConTope | null>(null);

  const [categoriasMapa, setCategoriasMapa] = useState<Record<string, string>>({});
  const [preciosRevisados, setPreciosRevisados] = useState(false);
  const [decisionStock, setDecisionStock] = useState<"" | "mantener" | "archivo">("");
  const [omitirConError, setOmitirConError] = useState(false);
  const [sinStock, setSinStock] = useState<SinStock | "">("");

  const [error, setError] = useState<string | null>(null);
  const [resultado, setResultado] = useState<{ creados: number; actualizados: number } | null>(null);
  const [pendiente, startTransition] = useTransition();

  const mostrarPlan = (r: { filas: FilaExcel[]; plan: PlanConTope }) => {
    setFilas(r.filas);
    setPlan(r.plan);
    setCategoriasMapa({});
    setPreciosRevisados(false);
    setDecisionStock("");
    setSinStock("");
    setOmitirConError(false);
    setVistos(POR_PAGINA);
    setPaso("revisar");
  };

  const iniciarConArchivo = (file: File, opts?: { hoja?: string; corregir?: boolean }) => {
    setError(null);
    setArchivo(file);
    const fd = new FormData();
    fd.set("archivo", file);
    if (opts?.hoja) fd.set("hoja", opts.hoja);
    if (opts?.corregir) fd.set("corregir", "1");

    startTransition(async () => {
      try {
        const res = await explorarArchivoExcel(fd);
        if (!res.ok) {
          setError(res.error);
          if (inputRef.current) inputRef.current.value = "";
          return;
        }
        if (res.paso === "entender") {
          setLista(res.lista);
          setPaso("entender");
        } else {
          setLista(null);
          mostrarPlan(res);
        }
      } catch (err) {
        unstable_rethrow(err);
        setError("No se pudo leer el archivo. No se guardó nada; intente de nuevo.");
        if (inputRef.current) inputRef.current.value = "";
      }
    });
  };

  const confirmarReceta = (receta: ListaEntendida["receta"], cambio: string) => {
    if (!archivo || !lista) return;
    setError(null);
    setLista({ ...lista, receta });
    const fd = new FormData();
    fd.set("archivo", archivo);
    fd.set("hoja", lista.hojaActiva);
    fd.set("receta", JSON.stringify(receta));
    fd.set("cambio", cambio);
    startTransition(async () => {
      try {
        const res = await revisarArchivoConReceta(fd);
        if (!res.ok) setError(res.error);
        else mostrarPlan(res);
      } catch (err) {
        unstable_rethrow(err);
        setError("No se pudo revisar la lista. No se guardó nada; intente de nuevo.");
      }
    });
  };

  const recalcular = (nuevasCats: Record<string, string>, nuevaDecisionStock: "" | "mantener" | "archivo", nuevoSinStock: SinStock | "" = sinStock) => {
    setError(null);
    startTransition(async () => {
      try {
        const res = await recalcularPlanExcel({
          filas,
          categorias: nuevasCats,
          mantenerStock: nuevaDecisionStock === "mantener",
          sinStock: nuevoSinStock || undefined,
        });
        if (!res.ok) {
          setError(res.error);
          return;
        }
        setPlan(res.plan);
      } catch (err) {
        unstable_rethrow(err);
        setError(ERROR_RED);
      }
    });
  };

  const aplicar = () => {
    if (!plan) return;
    setError(null);
    startTransition(async () => {
      try {
        const res = await aplicarImportacionPanel({
          filas,
          omitirConError,
          mantenerStock: decisionStock === "mantener",
          sinStock: sinStock || undefined,
          categorias: categoriasMapa,
          huella: plan.huella,
          preciosRevisados,
        });
        if (!res.ok) {
          setError(res.error);
          if (res.cambioDetectado && res.planNuevo) {
            setPlan(res.planNuevo);
            setPreciosRevisados(false);
          }
          return;
        }
        setResultado({ creados: res.creados, actualizados: res.actualizados });
        setPaso("listo");
      } catch (err) {
        unstable_rethrow(err);
        setError(ERROR_RED);
      }
    });
  };

  const reiniciar = () => {
    setPaso("archivo");
    setArchivo(null);
    setLista(null);
    setFilas([]);
    setPlan(null);
    setError(null);
    setResultado(null);
    setCategoriasMapa({});
    setPreciosRevisados(false);
    setDecisionStock("");
    setOmitirConError(false);
    if (inputRef.current) inputRef.current.value = "";
  };

  const conteos = useMemo(() => {
    if (!plan) return { nuevos: 0, cambian: 0, igual: 0, problemas: 0 };
    const nuevos = plan.acciones.filter((a) => Boolean(a.nuevo)).length;
    const cambian = plan.acciones.length - nuevos;
    return {
      nuevos,
      cambian,
      igual: plan.sinCambios,
      problemas: plan.filasConError.length,
    };
  }, [plan]);

  const faltaRevisarPrecios = (plan?.preciosRevisar.length ?? 0) > 0 && !preciosRevisados;
  const faltaElegirStock = Boolean(plan?.cambiaStockExistentes) && decisionStock === "";
  const bloqueadoPorErrores = (plan?.filasConError.length ?? 0) > 0 && !omitirConError;
  const nadaPorAplicar = (plan?.acciones.length ?? 0) === 0;
  const faltaElegirSinStock = (plan?.nuevosSinStock ?? 0) > 0 && sinStock === "";
  const puedeAplicar = !pendiente && !plan?.tope && !faltaElegirSinStock && !faltaRevisarPrecios && !faltaElegirStock && !bloqueadoPorErrores && !nadaPorAplicar;

  const textoBotonAplicar = useMemo(() => {
    if (conteos.nuevos > 0 && conteos.cambian > 0) {
      return `Agregar ${conteos.nuevos} y actualizar ${conteos.cambian} productos`;
    }
    if (conteos.nuevos > 0) {
      return conteos.nuevos === 1 ? "Agregar 1 producto" : `Agregar ${conteos.nuevos} productos`;
    }
    if (conteos.cambian > 0) {
      return conteos.cambian === 1 ? "Actualizar 1 producto" : `Actualizar ${conteos.cambian} productos`;
    }
    return "Sin cambios por aplicar";
  }, [conteos]);

  const pasoActualNum = paso === "archivo" ? 1 : paso === "entender" ? 2 : 3;

  return (
    <div className="space-y-5">
      {/* Indicador de 3 pasos */}
      <ol aria-label="Pasos de importación" className="grid grid-cols-3 gap-2">
        {[
          { num: 1, titulo: "Archivo" },
          { num: 2, titulo: "Confirmar" },
          { num: 3, titulo: "Revisar" },
        ].map((p) => {
          const activo = pasoActualNum === p.num && paso !== "listo";
          const completado = pasoActualNum > p.num || paso === "listo";
          return (
            <li
              key={p.num}
              aria-current={activo ? "step" : undefined}
              className={`flex min-w-0 items-center gap-1.5 rounded-xl border px-2 py-2.5 text-xs font-medium sm:gap-2 sm:px-3 sm:text-sm ${
                activo
                  ? "border-[var(--arm-brand)] bg-[var(--arm-brand-soft)] text-[var(--arm-brand-soft-ink)]"
                  : completado
                    ? "border-[var(--arm-border)] bg-white text-[var(--arm-ink)]"
                    : "border-[var(--arm-border)] bg-[var(--arm-bg)] text-[var(--arm-muted)]"
              }`}
            >
              <span
                className={`grid size-6 shrink-0 place-items-center rounded-full text-xs font-bold ${
                  activo || completado ? "bg-[var(--arm-brand)] text-white" : "bg-[var(--arm-border)] text-[var(--arm-muted)]"
                }`}
              >
                {p.num}
              </span>
              <span>{p.titulo}</span>
            </li>
          );
        })}
      </ol>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-[var(--arm-danger)]/40 bg-[var(--arm-danger-soft)] px-4 py-3 text-sm font-medium text-[var(--arm-danger-soft-ink)]"
        >
          {error}
        </div>
      )}

      {/* PASO 1: ARCHIVO */}
      {paso === "archivo" && (
        <section className="space-y-4 rounded-xl border border-[var(--arm-border)] bg-white p-5">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-[var(--arm-ink)]">Elija su lista de Excel o CSV</h2>
            <p className="text-sm text-[var(--arm-muted)]">
              Puede subir su propia lista (aunque tenga otros títulos o filas de encabezado arriba) o usar la{" "}
              <a href="/api/panel/inventario?plantilla=1" className="font-medium text-[var(--arm-brand)] underline">
                plantilla vacía
              </a>
              . Importar nunca borra productos que ya tiene.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <input
              ref={inputRef}
              type="file"
              accept=".xlsx,.csv"
              disabled={pendiente}
              aria-label="Archivo de Excel"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) iniciarConArchivo(f);
              }}
              className="min-h-11 w-full min-w-0 max-w-full text-sm text-[var(--arm-ink)] file:mr-3 file:min-h-10 file:cursor-pointer file:rounded-lg file:border file:border-[var(--arm-control)] file:bg-white file:px-4 file:text-sm file:font-medium file:text-[var(--arm-ink)] hover:file:bg-[var(--arm-bg)]"
            />
            {pendiente && <span role="status" className="text-sm text-[var(--arm-muted)]">Entendiendo su lista… puede tardar hasta un minuto.</span>}
          </div>

          <p className="text-xs text-[var(--arm-muted)]">
            Máximo 5 MB, 5.000 productos y 60 columnas. Para entender las columnas, un servicio de inteligencia artificial lee las primeras 40 filas.
          </p>
        </section>
      )}

      {/* PASO 2: CONFIRMAR LO ENTENDIDO */}
      {paso === "entender" && lista && archivo && (
        <EntenderLista
          key={`${archivo.name}-${lista.hojaActiva}`}
          lista={lista}
          nombreArchivo={archivo.name}
          pendiente={pendiente}
          onHoja={(hoja) => iniciarConArchivo(archivo, { hoja })}
          onContinuar={confirmarReceta}
          onOtro={reiniciar}
        />
      )}

      {/* PASO 3: REVISAR */}
      {paso === "revisar" && plan && (
        <section className="space-y-4">
          {/* Resumen arriba */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-[var(--arm-border)] bg-white p-3.5">
              <p className="text-xs text-[var(--arm-muted)]">Nuevos</p>
              <p className="tabular-nums text-2xl font-bold text-[var(--arm-ink)]">{conteos.nuevos}</p>
            </div>
            <div className="rounded-xl border border-[var(--arm-border)] bg-white p-3.5">
              <p className="text-xs text-[var(--arm-muted)]">Cambian</p>
              <p className="tabular-nums text-2xl font-bold text-[var(--arm-ink)]">{conteos.cambian}</p>
            </div>
            <div className="rounded-xl border border-[var(--arm-border)] bg-white p-3.5">
              <p className="text-xs text-[var(--arm-muted)]">Quedan igual</p>
              <p className="tabular-nums text-2xl font-bold text-[var(--arm-muted)]">{conteos.igual}</p>
            </div>
            <div className="rounded-xl border border-[var(--arm-border)] bg-white p-3.5">
              <p className="text-xs text-[var(--arm-muted)]">Con problemas</p>
              <p className={`tabular-nums text-2xl font-bold ${conteos.problemas > 0 ? "text-[var(--arm-danger)]" : "text-[var(--arm-muted)]"}`}>
                {conteos.problemas}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {archivo && (
              <button
                type="button"
                disabled={pendiente}
                onClick={() => (lista ? setPaso("entender") : iniciarConArchivo(archivo, { corregir: true }))}
                className="min-h-10 cursor-pointer rounded-lg border border-[var(--arm-control)] bg-white px-3 text-sm font-medium text-[var(--arm-ink)] hover:bg-[var(--arm-bg)]"
              >
                Cambiar columnas
              </button>
            )}
            <button
              type="button"
              disabled={pendiente}
              onClick={reiniciar}
              className="min-h-10 cursor-pointer rounded-lg border border-[var(--arm-control)] bg-white px-3 text-sm font-medium text-[var(--arm-muted)] hover:text-[var(--arm-ink)]"
            >
              Elegir otro archivo
            </button>
          </div>

          {/* 1. Precios que conviene mirar */}
          {plan.preciosRevisar.length > 0 && (
            <div className="space-y-3 rounded-xl border border-[var(--arm-pend)] bg-[var(--arm-pend-soft)] p-4 text-[var(--arm-pend-soft-ink)]">
              <h3 className="text-base font-semibold">
                Precios que conviene mirar ({plan.preciosRevisar.length})
              </h3>
              <ul className="max-h-56 space-y-1.5 overflow-y-auto text-sm">
                {plan.preciosRevisar.map((pr, idx) => (
                  <li key={`${pr.fila}-${idx}`}>
                    <strong>Fila {pr.fila} · {pr.producto}:</strong> {pr.motivo}
                  </li>
                ))}
              </ul>
              <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm font-semibold">
                <input
                  type="checkbox"
                  checked={preciosRevisados}
                  onChange={(e) => setPreciosRevisados(e.target.checked)}
                  className="h-5 w-5"
                />
                <span>
                  Revisé {plan.preciosRevisar.length === 1 ? "este precio" : `estos ${plan.preciosRevisar.length} precios`}
                </span>
              </label>
            </div>
          )}

          {/* 2. Categorías nuevas */}
          {plan.categoriasNuevas.length > 0 && (
            <div className="space-y-2.5 rounded-xl border border-[var(--arm-border)] bg-white p-4">
              <h3 className="text-base font-semibold text-[var(--arm-ink)]">
                Categorías nuevas ({plan.categoriasNuevas.length})
              </h3>
              <ul className="space-y-2 text-sm">
                {plan.categoriasNuevas.map((c) => (
                  <li key={c.nombre} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--arm-bg)] px-3 py-2">
                    <span className="font-medium text-[var(--arm-ink)]">{c.nombre}</span>
                    {c.parecida && (
                      <button
                        type="button"
                        disabled={pendiente}
                        onClick={() => {
                          const nuevas = { ...categoriasMapa, [c.nombre]: c.parecida! };
                          setCategoriasMapa(nuevas);
                          recalcular(nuevas, decisionStock);
                        }}
                        className="min-h-9 cursor-pointer rounded-lg border border-[var(--arm-brand)] bg-white px-3 text-xs font-semibold text-[var(--arm-brand)] hover:bg-[var(--arm-brand-soft)]"
                      >
                        Usar «{c.parecida}»
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* 3. Stock de productos existentes */}
          {plan.cambiaStockExistentes && (
            <fieldset className="space-y-2.5 rounded-xl border border-[var(--arm-border)] bg-white p-4">
              <legend className="text-base font-semibold text-[var(--arm-ink)]">
                Este archivo cambia el stock de productos que ya existen
              </legend>
              <p className="text-sm text-[var(--arm-muted)]">
                Elija qué hacer con esas cantidades antes de aplicar (un archivo de ayer podría pisar ventas de hoy):
              </p>
              <div className="space-y-2 pt-1">
                <label className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg border border-[var(--arm-border)] px-3 py-2 text-sm text-[var(--arm-ink)]">
                  <input
                    type="radio"
                    name="decision_stock"
                    checked={decisionStock === "mantener"}
                    onChange={() => {
                      setDecisionStock("mantener");
                      recalcular(categoriasMapa, "mantener");
                    }}
                    className="h-5 w-5"
                  />
                  <span>Dejar el stock como está</span>
                </label>
                <label className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg border border-[var(--arm-border)] px-3 py-2 text-sm text-[var(--arm-ink)]">
                  <input
                    type="radio"
                    name="decision_stock"
                    checked={decisionStock === "archivo"}
                    onChange={() => {
                      setDecisionStock("archivo");
                      recalcular(categoriasMapa, "archivo");
                    }}
                    className="h-5 w-5"
                  />
                  <span>Usar el conteo del archivo</span>
                </label>
              </div>
            </fieldset>
          )}

          {/* Lista sin cantidades */}
          {plan.nuevosSinStock > 0 && (
            <fieldset className="space-y-2.5 rounded-xl border border-[var(--arm-pend)] bg-white p-4">
              <legend className="text-base font-semibold text-[var(--arm-ink)]">
                {plan.nuevosSinStock === 1 ? "Un producto nuevo no dice" : `${plan.nuevosSinStock.toLocaleString("es-BO")} productos nuevos no dicen`} cuántas unidades hay
              </legend>
              {([
                ["disponible", "Están disponibles: el agente los ofrece, sin contar unidades"],
                ["cero", "Ponerlos en cero: el agente dirá que están agotados hasta que los cuente"],
              ] as const).map(([valor, etiqueta]) => (
                <label key={valor} className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg border border-[var(--arm-border)] px-3 py-2 text-sm text-[var(--arm-ink)]">
                  <input
                    type="radio"
                    name="sin_stock"
                    checked={sinStock === valor}
                    disabled={pendiente}
                    onChange={() => {
                      setSinStock(valor);
                      recalcular(categoriasMapa, decisionStock, valor);
                    }}
                    className="h-5 w-5 shrink-0"
                  />
                  <span>{etiqueta}</span>
                </label>
              ))}
            </fieldset>
          )}

          {plan.repetidasIguales > 0 && (
            <p className="text-sm text-[var(--arm-muted)]">
              {plan.repetidasIguales === 1 ? "Una fila estaba repetida igual y se tomó" : `${plan.repetidasIguales} filas estaban repetidas iguales y se tomaron`} una sola vez.
            </p>
          )}

          {plan.tope && (
            <p role="alert" className="rounded-xl border border-[var(--arm-danger)]/40 bg-[var(--arm-danger-soft)] p-4 text-sm font-medium text-[var(--arm-danger-soft-ink)]">
              {plan.tope}
            </p>
          )}

          {/* 4. Filas con problemas */}
          {plan.filasConError.length > 0 && (
            <div className="space-y-3 rounded-xl border border-[var(--arm-danger)]/40 bg-[var(--arm-danger-soft)] p-4 text-[var(--arm-danger-soft-ink)]">
              <h3 className="text-base font-semibold">
                Filas con problemas ({plan.filasConError.length})
              </h3>
              <ul className="max-h-56 space-y-1.5 overflow-y-auto text-sm">
                {plan.filasConError.map((err, idx) => (
                  <li key={`${err.fila}-${idx}`}>
                    <strong>Fila {err.fila} ({err.producto}):</strong> {err.mensaje}
                  </li>
                ))}
              </ul>
              {plan.acciones.length > 0 && (
                <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm font-semibold">
                  <input
                    type="checkbox"
                    checked={omitirConError}
                    onChange={(e) => setOmitirConError(e.target.checked)}
                    className="h-5 w-5"
                  />
                  <span>
                    Importar solo las {plan.acciones.length} {plan.acciones.length === 1 ? "correcta" : "correctas"}
                  </span>
                </label>
              )}
            </div>
          )}

          {/* 5. Lista completa, plegada */}
          {plan.acciones.length > 0 && (
            <details className="rounded-xl border border-[var(--arm-border)] bg-white">
              <summary className="min-h-12 cursor-pointer px-4 py-3 text-sm font-semibold text-[var(--arm-ink)]">
                Ver lista completa de cambios ({plan.acciones.length})
              </summary>
              <ul className="max-h-80 divide-y divide-[var(--arm-border)] overflow-y-auto border-t border-[var(--arm-border)] text-sm">
                {plan.acciones.slice(0, vistos).map((a) => (
                  <li key={`${a.fila}-${a.id}-${a.nombre}`} className="px-4 py-2.5">
                    <div className="flex flex-wrap items-baseline gap-2">
                      <span className="font-medium text-[var(--arm-ink)]">{a.nombre}</span>
                      {a.id && <span className="font-mono text-xs text-[var(--arm-muted)]">{a.id}</span>}
                      <span className="text-xs text-[var(--arm-muted)]">Fila {a.fila}</span>
                    </div>
                    <p className="text-xs text-[var(--arm-muted)]">{a.resumen.join(" · ")}</p>
                  </li>
                ))}
              </ul>
              {vistos < plan.acciones.length && (
                <button
                  type="button"
                  onClick={() => setVistos((v) => v + POR_PAGINA)}
                  className="min-h-11 w-full cursor-pointer border-t border-[var(--arm-border)] px-4 text-sm font-medium text-[var(--arm-brand)] hover:bg-[var(--arm-bg)]"
                >
                  Ver 50 más (quedan {plan.acciones.length - vistos})
                </button>
              )}
            </details>
          )}

          {/* Botón final */}
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              disabled={!puedeAplicar}
              onClick={aplicar}
              className="min-h-12 cursor-pointer rounded-xl bg-[var(--arm-brand)] px-6 text-base font-semibold text-white hover:bg-[var(--arm-brand-hover)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {pendiente ? "Aplicando cambios…" : textoBotonAplicar}
            </button>
          </div>
        </section>
      )}

      {/* PASO LISTO */}
      {paso === "listo" && resultado && (
        <section className="space-y-4 rounded-xl border border-[var(--arm-brand)] bg-[var(--arm-brand-soft)] p-6 text-[var(--arm-brand-soft-ink)]">
          <h2 className="text-lg font-bold">
            {resultado.creados} {resultado.creados === 1 ? "producto nuevo" : "productos nuevos"} y {resultado.actualizados}{" "}
            {resultado.actualizados === 1 ? "actualizado" : "actualizados"}
          </h2>
          <p className="text-sm">
            Sus productos ya están guardados en el catálogo.
          </p>
          <div className="flex flex-wrap gap-3">
            <Link
              href="/panel/catalogo"
              className="inline-flex min-h-11 items-center rounded-lg bg-[var(--arm-brand)] px-4 text-sm font-semibold text-white hover:bg-[var(--arm-brand-hover)]"
            >
              Ver catálogo
            </Link>
            <Link
              href="/panel/catalogo#subir-fotos"
              className="inline-flex min-h-11 items-center rounded-lg border border-[var(--arm-control)] bg-white px-4 text-sm font-semibold text-[var(--arm-ink)] hover:bg-[var(--arm-bg)]"
            >
              Poner fotos
            </Link>
            <button
              type="button"
              onClick={reiniciar}
              className="inline-flex min-h-11 cursor-pointer items-center rounded-lg border border-[var(--arm-control)] bg-white px-4 text-sm font-medium text-[var(--arm-muted)] hover:text-[var(--arm-ink)]"
            >
              Importar otra lista
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
