"use client";

import { useBs, useLocal, useSimbolo } from "@/views/panel/moneda";
import { useMemo, useState, useTransition, type FormEvent } from "react";
import { unstable_rethrow } from "next/navigation";
import {
  cambiarEstadoOfertaPanel,
  eliminarOfertaPanel,
  guardarOfertaPanel,
} from "@/controllers/ofertas";
import { useAvisos } from "@/views/panel/avisos";
import { BotonSubmit } from "@/views/panel/controles";
import { CampoDinero } from "@/views/panel/campo-dinero";
import { DialogoRevision, type Revision } from "@/views/panel/revisar";
import { ETIQUETA_OFERTA_ALCANCE, ETIQUETA_OFERTA_ESTADO, etiqueta, fechaEnZona } from "@/views/panel/textos";

type OfertaVista = {
  id: number;
  nombre: string;
  descripcion: string | null;
  tipo: "porcentaje" | "monto" | "precio_especial" | "lleva_paga";
  valor: number | null;
  lleva: number | null;
  paga: number | null;
  alcance: "producto" | "categoria" | "tienda";
  desdeUnidades: number;
  inicia: string;
  termina: string | null;
  activa: boolean;
  productoIds: string[];
  categoriaIds: number[];
  etiqueta: string;
  estado: "vigente" | "programada" | "vencida" | "pausada";
};

type ProductoSimple = { id: string; nombre: string; categoria: string; precio_bs: number };
type CategoriaSimple = { id: number; nombre: string };

const BADGE_ESTADO: Record<OfertaVista["estado"], string> = {
  vigente: "bg-[var(--arm-brand-soft)] text-[var(--arm-brand-soft-ink)]",
  programada: "bg-[var(--arm-pend-soft)] text-[var(--arm-pend-soft-ink)]",
  vencida: "bg-[var(--arm-surface-muted)] text-[var(--arm-muted)]",
  pausada: "bg-[var(--arm-pend-soft)] text-[var(--arm-pend-soft-ink)]",
};

const CAMPO =
  "min-h-11 w-full rounded-lg border border-[var(--arm-control)] bg-white px-3 py-2 text-base lg:text-sm text-[var(--arm-ink)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]";

export function PanelOfertas({
  ofertas,
  productos,
  categorias,
}: {
  ofertas: OfertaVista[];
  productos: ProductoSimple[];
  categorias: CategoriaSimple[];
}) {
  const bs = useBs();
  const simbolo = useSimbolo();
  const { zona } = useLocal();
  const fechaEnLaPaz = (d: Date | string | null | undefined) => fechaEnZona(d, zona);
  const { avisar } = useAvisos();
  const [editando, setEditando] = useState<OfertaVista | null>(null);
  const [nombre, setNombre] = useState("");
  const [descripcion, setDescripcion] = useState("");
  const [tipo, setTipo] = useState<OfertaVista["tipo"]>("porcentaje");
  const [alcance, setAlcance] = useState<OfertaVista["alcance"]>("producto");
  const [valor, setValor] = useState("15");
  const [lleva, setLleva] = useState("3");
  const [paga, setPaga] = useState("2");
  const [desdeUnidades, setDesdeUnidades] = useState("1");
  const [inicia, setInicia] = useState(() => fechaEnLaPaz(new Date()));
  const [termina, setTermina] = useState("");
  const [prodSel, setProdSel] = useState<string[]>([]);
  const [catSel, setCatSel] = useState<number[]>([]);
  const [pendiente, startTransition] = useTransition();
  const [eliminarObjetivo, setEliminarObjetivo] = useState<OfertaVista | null>(null);

  function cargarEdicion(o: OfertaVista) {
    setEditando(o);
    setNombre(o.nombre);
    setDescripcion(o.descripcion ?? "");
    setTipo(o.tipo);
    setAlcance(o.alcance);
    setValor(o.valor != null ? String(o.valor) : "");
    setLleva(o.lleva != null ? String(o.lleva) : "3");
    setPaga(o.paga != null ? String(o.paga) : "2");
    setDesdeUnidades(String(o.desdeUnidades));
    setInicia(fechaEnLaPaz(o.inicia));
    setTermina(fechaEnLaPaz(o.termina));
    setProdSel(o.productoIds);
    setCatSel(o.categoriaIds);
  }

  function limpiarFormulario() {
    setEditando(null);
    setNombre("");
    setDescripcion("");
    setTipo("porcentaje");
    setAlcance("producto");
    setValor("15");
    setLleva("3");
    setPaga("2");
    setDesdeUnidades("1");
    setInicia(fechaEnLaPaz(new Date()));
    setTermina("");
    setProdSel([]);
    setCatSel([]);
  }

  const vistaPrevia = useMemo(() => {
    const muestra =
      alcance === "producto" && prodSel.length > 0
        ? productos.find((p) => prodSel.includes(p.id))
        : productos[0];
    if (!muestra) return null;
    const precio = muestra.precio_bs;
    if (tipo === "porcentaje") {
      const pct = Number(valor) || 0;
      const fin = Math.max(0, Math.round(precio * (1 - pct / 100) * 100) / 100);
      return `${muestra.nombre}: ${bs(precio)} → ${bs(fin)}`;
    }
    if (tipo === "monto") {
      const m = Number(valor) || 0;
      const fin = Math.max(0, Math.round((precio - Math.min(m, precio)) * 100) / 100);
      return `${muestra.nombre}: ${bs(precio)} → ${bs(fin)}`;
    }
    if (tipo === "precio_especial") {
      const pe = Number(valor) || 0;
      return `${muestra.nombre}: ${bs(precio)} → ${bs(pe)}`;
    }
    const ll = Number(lleva) || 3;
    const pa = Number(paga) || 2;
    return `${muestra.nombre}: lleva ${ll} (${bs(precio * ll)}) → paga ${pa} (${bs(precio * pa)})`;
  }, [alcance, prodSel, productos, tipo, valor, lleva, paga]);

  function guardar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pendiente) return;
    const fd = new FormData();
    if (editando) fd.set("id", String(editando.id));
    fd.set("nombre", nombre);
    fd.set("descripcion", descripcion);
    fd.set("tipo", tipo);
    fd.set("alcance", alcance);
    if (tipo === "lleva_paga") {
      fd.set("lleva", lleva);
      fd.set("paga", paga);
    } else {
      fd.set("valor", valor);
    }
    fd.set("desde_unidades", desdeUnidades);
    fd.set("inicia", inicia);
    fd.set("termina", termina);
    for (const id of prodSel) fd.append("producto_ids", id);
    for (const id of catSel) fd.append("categoria_ids", String(id));

    startTransition(async () => {
      try {
        const res = await guardarOfertaPanel(null, fd);
        if (res?.ok) {
          avisar({ ok: true, mensaje: res.ok });
          limpiarFormulario();
        } else if (res?.error) {
          avisar({ ok: false, mensaje: res.error });
        }
      } catch (err) {
        unstable_rethrow(err);
        avisar({ ok: false, mensaje: "No se pudo confirmar. Revise si se guardó antes de repetir." });
      }
    });
  }

  const revisionEliminar: Revision | null = eliminarObjetivo
    ? {
        titulo: `Eliminar oferta «${eliminarObjetivo.nombre}»`,
        filas: [
          ["Oferta", eliminarObjetivo.nombre],
          ["Beneficio", eliminarObjetivo.etiqueta],
        ],
        consecuencia: "Dejará de aplicarse a pedidos nuevos.",
        confirmar: "Eliminar oferta",
        peligroso: true,
      }
    : null;

  return (
    <div className="space-y-6">
      <form
        onSubmit={guardar}
        className="space-y-4 rounded-2xl border border-[var(--arm-border)] bg-white p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-[var(--arm-ink)]">
            {editando ? `Editar oferta: ${editando.nombre}` : "Nueva oferta"}
          </h2>
          {editando && (
            <button
              type="button"
              onClick={limpiarFormulario}
              className="min-h-11 cursor-pointer rounded-lg px-3 text-sm font-medium text-[var(--arm-muted)] hover:bg-[var(--arm-bg)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
            >
              Cancelar edición
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className="space-y-1 text-sm">
            <span className="font-medium text-[var(--arm-ink)]">Nombre</span>
            <input
              name="nombre"
              required
              maxLength={80}
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
              placeholder="Ej. 15% en licuadoras"
              className={CAMPO}
            />
          </label>
          <label className="space-y-1 text-sm">
            <span className="font-medium text-[var(--arm-ink)]">Descripción (opcional)</span>
            <input
              name="descripcion"
              maxLength={300}
              value={descripcion}
              onChange={(e) => setDescripcion(e.target.value)}
              placeholder="Ej. Válido hasta fin de mes"
              className={CAMPO}
            />
          </label>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
          <label className="space-y-1 text-sm">
            <span className="font-medium text-[var(--arm-ink)]">Tipo</span>
            <select
              name="tipo"
              value={tipo}
              onChange={(e) => setTipo(e.target.value as OfertaVista["tipo"])}
              className={CAMPO}
            >
              <option value="porcentaje">Porcentaje (%)</option>
              <option value="monto">Monto menos ({simbolo})</option>
              <option value="precio_especial">Precio especial ({simbolo})</option>
              <option value="lleva_paga">Lleva / Paga</option>
            </select>
          </label>

          {tipo !== "lleva_paga" ? (
            <label className="space-y-1 text-sm">
              <span className="font-medium text-[var(--arm-ink)]">
                {tipo === "porcentaje" ? "Porcentaje (1–90)" : `Monto (${simbolo})`}
              </span>
              {tipo === "porcentaje" ? (
                <input
                  name="valor"
                  type="number"
                  step="0.01"
                  required
                  value={valor}
                  onChange={(e) => setValor(e.target.value)}
                  className={`${CAMPO} tabular-nums`}
                />
              ) : (
                <CampoDinero name="valor" etiquetaError="monto" required value={valor} onChange={setValor} />
              )}
            </label>
          ) : (
            <>
              <label className="space-y-1 text-sm">
                <span className="font-medium text-[var(--arm-ink)]">Lleva</span>
                <input
                  name="lleva"
                  type="number"
                  min={2}
                  required
                  value={lleva}
                  onChange={(e) => setLleva(e.target.value)}
                  className={`${CAMPO} tabular-nums`}
                />
              </label>
              <label className="space-y-1 text-sm">
                <span className="font-medium text-[var(--arm-ink)]">Paga</span>
                <input
                  name="paga"
                  type="number"
                  min={1}
                  required
                  value={paga}
                  onChange={(e) => setPaga(e.target.value)}
                  className={`${CAMPO} tabular-nums`}
                />
              </label>
            </>
          )}

          <label className="space-y-1 text-sm">
            <span className="font-medium text-[var(--arm-ink)]">Desde unidades</span>
            <input
              name="desde_unidades"
              type="number"
              min={1}
              value={desdeUnidades}
              onChange={(e) => setDesdeUnidades(e.target.value)}
              className={`${CAMPO} tabular-nums`}
            />
          </label>

          <label className="space-y-1 text-sm">
            <span className="font-medium text-[var(--arm-ink)]">Alcance</span>
            <select
              name="alcance"
              value={alcance}
              onChange={(e) => setAlcance(e.target.value as OfertaVista["alcance"])}
              className={CAMPO}
            >
              <option value="producto">Productos específicos</option>
              <option value="categoria">Categorías</option>
              <option value="tienda">Toda la tienda</option>
            </select>
          </label>
        </div>

        {alcance === "producto" && (
          <div className="space-y-1.5">
            <span className="text-sm font-medium text-[var(--arm-ink)]">Productos incluidos</span>
            <div className="max-h-52 overflow-y-auto rounded-lg border border-[var(--arm-control)] p-2">
              {productos.map((p) => {
                const marcado = prodSel.includes(p.id);
                return (
                  <label key={p.id} className="flex min-h-11 cursor-pointer items-center gap-2.5 px-1 py-1 text-sm">
                    <input
                      type="checkbox"
                      checked={marcado}
                      onChange={(e) =>
                        setProdSel((prev) =>
                          e.target.checked ? [...prev, p.id] : prev.filter((x) => x !== p.id),
                        )
                      }
                      className="h-5 w-5"
                    />
                    <span className="font-mono text-xs text-[var(--arm-muted)]">{p.id}</span>
                    <span className="truncate">{p.nombre}</span>
                    <span className="ml-auto shrink-0 tabular-nums text-xs text-[var(--arm-muted)]">
                      {bs(p.precio_bs)}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
        )}

        {alcance === "categoria" && (
          <div className="space-y-1.5">
            <span className="text-sm font-medium text-[var(--arm-ink)]">Categorías incluidas</span>
            <div className="flex flex-wrap gap-2">
              {categorias.map((c) => {
                const marcado = catSel.includes(c.id);
                return (
                  <label
                    key={c.id}
                    className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-[var(--arm-control)] px-3 py-1.5 text-sm"
                  >
                    <input
                      type="checkbox"
                      checked={marcado}
                      onChange={(e) =>
                        setCatSel((prev) =>
                          e.target.checked ? [...prev, c.id] : prev.filter((x) => x !== c.id),
                        )
                      }
                      className="h-5 w-5"
                    />
                    <span>{c.nombre}</span>
                  </label>
                );
              })}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className="space-y-1 text-sm">
            <span className="font-medium text-[var(--arm-ink)]">Inicia</span>
            <input
              name="inicia"
              type="date"
              required
              value={inicia}
              onChange={(e) => setInicia(e.target.value)}
              className={CAMPO}
            />
          </label>
          <label className="space-y-1 text-sm">
            <span className="font-medium text-[var(--arm-ink)]">Termina (opcional)</span>
            <input
              name="termina"
              type="date"
              value={termina}
              onChange={(e) => setTermina(e.target.value)}
              className={CAMPO}
            />
          </label>
        </div>

        {vistaPrevia && (
          <p className="rounded-lg bg-[var(--arm-brand-soft)] px-3.5 py-2 text-sm text-[var(--arm-brand-soft-ink)]">
            Vista previa: <strong>{vistaPrevia}</strong>
          </p>
        )}

        <BotonSubmit pendiente={pendiente} cargandoTexto="Guardando…">
          {editando ? "Guardar cambios" : "Publicar oferta"}
        </BotonSubmit>
      </form>

      {/* Lista de ofertas */}
      <div className="space-y-2">
        <h2 className="text-base font-semibold text-[var(--arm-ink)]">Ofertas publicadas ({ofertas.length})</h2>
        {ofertas.length === 0 ? (
          <p className="rounded-2xl border border-[var(--arm-border)] bg-white p-5 text-sm text-[var(--arm-muted)]">
            Todavía no hay ofertas cargadas.
          </p>
        ) : (
          <ul className="divide-y divide-[var(--arm-border)] rounded-2xl border border-[var(--arm-border)] bg-white">
            {ofertas.map((o) => {
              const fechaIni = fechaEnLaPaz(o.inicia);
              const fechaFin = fechaEnLaPaz(o.termina);
              return (
                <li key={o.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-[var(--arm-ink)]">{o.nombre}</span>
                      <span className="rounded-full bg-[var(--arm-brand-soft)] px-2.5 py-0.5 text-xs font-medium text-[var(--arm-brand-soft-ink)]">
                        {o.etiqueta}
                      </span>
                      <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${BADGE_ESTADO[o.estado]}`}>
                        {etiqueta(ETIQUETA_OFERTA_ESTADO, o.estado)}
                      </span>
                    </div>
                    <p className="text-sm text-[var(--arm-muted)]">
                      {etiqueta(ETIQUETA_OFERTA_ALCANCE, o.alcance)} · Desde {o.desdeUnidades} u. · {fechaIni}{" "}
                      {fechaFin ? `hasta ${fechaFin}` : "(sin fecha fin)"}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => cargarEdicion(o)}
                      className="min-h-11 lg:min-h-9 cursor-pointer rounded-lg border border-[var(--arm-control)] bg-white px-3 text-sm lg:text-xs font-medium text-[var(--arm-ink)] hover:bg-[var(--arm-bg)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
                    >
                      Editar
                    </button>
                    <button
                      type="button"
                      disabled={pendiente}
                      onClick={() =>
                        startTransition(async () => {
                          try {
                            const res = await cambiarEstadoOfertaPanel(o.id, !o.activa);
                            if (res?.ok) avisar({ ok: true, mensaje: res.ok });
                            else if (res?.error) avisar({ ok: false, mensaje: res.error });
                          } catch (err) {
                            unstable_rethrow(err);
                            avisar({ ok: false, mensaje: "No se pudo confirmar. Revise si se guardó antes de repetir." });
                          }
                        })
                      }
                      className="min-h-11 lg:min-h-9 cursor-pointer rounded-lg border border-[var(--arm-control)] bg-white px-3 text-sm lg:text-xs font-medium text-[var(--arm-ink)] hover:bg-[var(--arm-bg)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
                    >
                      {o.activa ? "Pausar" : "Activar"}
                    </button>
                    <button
                      type="button"
                      disabled={pendiente}
                      onClick={() => setEliminarObjetivo(o)}
                      className="min-h-11 lg:min-h-9 cursor-pointer rounded-lg border border-[var(--arm-danger)] bg-white px-3 text-sm lg:text-xs font-medium text-[var(--arm-danger)] hover:bg-[var(--arm-danger-soft)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
                    >
                      Eliminar
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <DialogoRevision
        revision={revisionEliminar}
        pendiente={pendiente}
        alVolver={() => setEliminarObjetivo(null)}
        alConfirmar={() => {
          if (!eliminarObjetivo) return;
          const id = eliminarObjetivo.id;
          startTransition(async () => {
            try {
              const res = await eliminarOfertaPanel(id);
              setEliminarObjetivo(null);
              if (res?.ok) avisar({ ok: true, mensaje: res.ok });
              else if (res?.error) avisar({ ok: false, mensaje: res.error });
            } catch (err) {
              unstable_rethrow(err);
              setEliminarObjetivo(null);
              avisar({ ok: false, mensaje: "No se pudo confirmar. Revise si se guardó antes de repetir." });
            }
          });
        }}
      />
    </div>
  );
}
