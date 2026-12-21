"use client";

import { useActionState, useMemo, useState, useTransition } from "react";
import {
  cambiarEstadoOfertaPanel,
  eliminarOfertaPanel,
  guardarOfertaPanel,
  type ResultadoAccionOferta,
} from "@/controllers/ofertas";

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
  vigente: "bg-emerald-100 text-emerald-900",
  programada: "bg-sky-100 text-sky-900",
  vencida: "bg-neutral-200 text-neutral-700",
  pausada: "bg-amber-100 text-amber-900",
};

const bs = (n: number) =>
  `Bs ${n.toLocaleString("es-BO", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const fechaInput = (iso: string | null) => (iso ? iso.slice(0, 10) : "");

export function PanelOfertas({
  ofertas,
  productos,
  categorias,
}: {
  ofertas: OfertaVista[];
  productos: ProductoSimple[];
  categorias: CategoriaSimple[];
}) {
  const [editando, setEditando] = useState<OfertaVista | null>(null);
  const [tipo, setTipo] = useState<OfertaVista["tipo"]>("porcentaje");
  const [alcance, setAlcance] = useState<OfertaVista["alcance"]>("producto");
  const [valor, setValor] = useState("15");
  const [lleva, setLleva] = useState("3");
  const [paga, setPaga] = useState("2");
  const [prodSel, setProdSel] = useState<string[]>([]);
  const [catSel, setCatSel] = useState<number[]>([]);
  const [avisoAccion, setAvisoAccion] = useState<ResultadoAccionOferta>(null);
  const [pendiente, startTransition] = useTransition();
  const [resultado, accionGuardar, guardando] = useActionState(guardarOfertaPanel, null);

  function cargarEdicion(o: OfertaVista) {
    setEditando(o);
    setTipo(o.tipo);
    setAlcance(o.alcance);
    setValor(o.valor != null ? String(o.valor) : "");
    setLleva(o.lleva != null ? String(o.lleva) : "3");
    setPaga(o.paga != null ? String(o.paga) : "2");
    setProdSel(o.productoIds);
    setCatSel(o.categoriaIds);
  }

  function limpiarFormulario() {
    setEditando(null);
    setTipo("porcentaje");
    setAlcance("producto");
    setValor("15");
    setLleva("3");
    setPaga("2");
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

  const mensaje = resultado ?? avisoAccion;

  return (
    <div className="space-y-6">
      {mensaje?.ok && (
        <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-900">
          {mensaje.ok}
        </p>
      )}
      {mensaje?.error && (
        <p className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-900">
          {mensaje.error}
        </p>
      )}

      {/* Formulario crear / editar */}
      <form
        key={editando?.id ?? "nueva"}
        action={accionGuardar}
        className="space-y-4 rounded-2xl border border-[var(--arm-border)] bg-white p-5"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-[#111917]">
            {editando ? `Editar oferta: ${editando.nombre}` : "Nueva oferta"}
          </h2>
          {editando && (
            <button
              type="button"
              onClick={limpiarFormulario}
              className="text-xs font-medium text-[var(--arm-muted)] hover:underline"
            >
              Cancelar edición
            </button>
          )}
        </div>

        {editando && <input type="hidden" name="id" value={editando.id} />}

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="space-y-1 text-sm">
            <span className="font-medium">Nombre</span>
            <input
              name="nombre"
              required
              maxLength={80}
              defaultValue={editando?.nombre ?? ""}
              placeholder="Ej. 15% en licuadoras"
              className="w-full rounded-lg border border-[var(--arm-border)] px-3 py-2 text-sm"
            />
          </label>
          <label className="space-y-1 text-sm">
            <span className="font-medium">Descripción (opcional)</span>
            <input
              name="descripcion"
              maxLength={300}
              defaultValue={editando?.descripcion ?? ""}
              placeholder="Ej. Válido hasta fin de mes"
              className="w-full rounded-lg border border-[var(--arm-border)] px-3 py-2 text-sm"
            />
          </label>
        </div>

        <div className="grid gap-4 sm:grid-cols-4">
          <label className="space-y-1 text-sm">
            <span className="font-medium">Tipo</span>
            <select
              name="tipo"
              value={tipo}
              onChange={(e) => setTipo(e.target.value as OfertaVista["tipo"])}
              className="w-full rounded-lg border border-[var(--arm-border)] bg-white px-3 py-2 text-sm"
            >
              <option value="porcentaje">Porcentaje (%)</option>
              <option value="monto">Monto menos (Bs)</option>
              <option value="precio_especial">Precio especial (Bs)</option>
              <option value="lleva_paga">Lleva / Paga</option>
            </select>
          </label>

          {tipo !== "lleva_paga" ? (
            <label className="space-y-1 text-sm">
              <span className="font-medium">
                {tipo === "porcentaje" ? "Porcentaje (1–90)" : "Monto (Bs)"}
              </span>
              <input
                name="valor"
                type="number"
                step="0.01"
                required
                value={valor}
                onChange={(e) => setValor(e.target.value)}
                className="w-full rounded-lg border border-[var(--arm-border)] px-3 py-2 text-sm"
              />
            </label>
          ) : (
            <>
              <label className="space-y-1 text-sm">
                <span className="font-medium">Lleva</span>
                <input
                  name="lleva"
                  type="number"
                  min={2}
                  required
                  value={lleva}
                  onChange={(e) => setLleva(e.target.value)}
                  className="w-full rounded-lg border border-[var(--arm-border)] px-3 py-2 text-sm"
                />
              </label>
              <label className="space-y-1 text-sm">
                <span className="font-medium">Paga</span>
                <input
                  name="paga"
                  type="number"
                  min={1}
                  required
                  value={paga}
                  onChange={(e) => setPaga(e.target.value)}
                  className="w-full rounded-lg border border-[var(--arm-border)] px-3 py-2 text-sm"
                />
              </label>
            </>
          )}

          <label className="space-y-1 text-sm">
            <span className="font-medium">Desde unidades</span>
            <input
              name="desde_unidades"
              type="number"
              min={1}
              defaultValue={editando?.desdeUnidades ?? 1}
              className="w-full rounded-lg border border-[var(--arm-border)] px-3 py-2 text-sm"
            />
          </label>

          <label className="space-y-1 text-sm">
            <span className="font-medium">Alcance</span>
            <select
              name="alcance"
              value={alcance}
              onChange={(e) => setAlcance(e.target.value as OfertaVista["alcance"])}
              className="w-full rounded-lg border border-[var(--arm-border)] bg-white px-3 py-2 text-sm"
            >
              <option value="producto">Productos específicos</option>
              <option value="categoria">Categorías</option>
              <option value="tienda">Toda la tienda</option>
            </select>
          </label>
        </div>

        {alcance === "producto" && (
          <div className="space-y-1.5">
            <span className="text-sm font-medium">Productos incluidos</span>
            <div className="max-h-44 overflow-y-auto rounded-lg border border-[var(--arm-border)] p-2">
              {productos.map((p) => {
                const marcado = prodSel.includes(p.id);
                return (
                  <label key={p.id} className="flex items-center gap-2 py-1 text-sm">
                    <input
                      type="checkbox"
                      name="producto_ids"
                      value={p.id}
                      checked={marcado}
                      onChange={(e) =>
                        setProdSel((prev) =>
                          e.target.checked ? [...prev, p.id] : prev.filter((x) => x !== p.id),
                        )
                      }
                    />
                    <span className="font-mono text-xs text-[var(--arm-muted)]">{p.id}</span>
                    <span>{p.nombre}</span>
                    <span className="ml-auto tabular-nums text-xs text-[var(--arm-muted)]">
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
            <span className="text-sm font-medium">Categorías incluidas</span>
            <div className="flex flex-wrap gap-2">
              {categorias.map((c) => {
                const marcado = catSel.includes(c.id);
                return (
                  <label
                    key={c.id}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--arm-border)] px-3 py-1.5 text-sm"
                  >
                    <input
                      type="checkbox"
                      name="categoria_ids"
                      value={c.id}
                      checked={marcado}
                      onChange={(e) =>
                        setCatSel((prev) =>
                          e.target.checked ? [...prev, c.id] : prev.filter((x) => x !== c.id),
                        )
                      }
                    />
                    <span>{c.nombre}</span>
                  </label>
                );
              })}
            </div>
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="space-y-1 text-sm">
            <span className="font-medium">Inicia</span>
            <input
              name="inicia"
              type="date"
              required
              defaultValue={fechaInput(editando?.inicia ?? new Date().toISOString())}
              className="w-full rounded-lg border border-[var(--arm-border)] px-3 py-2 text-sm"
            />
          </label>
          <label className="space-y-1 text-sm">
            <span className="font-medium">Termina (opcional)</span>
            <input
              name="termina"
              type="date"
              defaultValue={fechaInput(editando?.termina ?? null)}
              className="w-full rounded-lg border border-[var(--arm-border)] px-3 py-2 text-sm"
            />
          </label>
        </div>

        {vistaPrevia && (
          <p className="rounded-lg bg-[#f2f5f3] px-3 py-2 text-sm text-[#0b5d4b]">
            Vista previa: <strong>{vistaPrevia}</strong>
          </p>
        )}

        <button
          type="submit"
          disabled={guardando}
          className="rounded-lg bg-[#0b5d4b] px-4 py-2 text-sm font-semibold text-white hover:bg-[#094a3c] disabled:opacity-50"
        >
          {guardando ? "Guardando…" : editando ? "Guardar cambios" : "Publicar oferta"}
        </button>
      </form>

      {/* Lista de ofertas */}
      <div className="space-y-2">
        <h2 className="text-base font-semibold text-[#111917]">Ofertas publicadas ({ofertas.length})</h2>
        {ofertas.length === 0 ? (
          <p className="rounded-2xl border border-[var(--arm-border)] bg-white p-5 text-sm text-[var(--arm-muted)]">
            Todavía no hay ofertas cargadas.
          </p>
        ) : (
          <ul className="divide-y divide-[var(--arm-border)] rounded-2xl border border-[var(--arm-border)] bg-white">
            {ofertas.map((o) => (
              <li key={o.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[#111917]">{o.nombre}</span>
                    <span className="rounded-full bg-[#e6f3ef] px-2 py-0.5 text-xs font-medium text-[#0b5d4b]">
                      {o.etiqueta}
                    </span>
                    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${BADGE_ESTADO[o.estado]}`}>
                      {o.estado}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--arm-muted)]">
                    Alcance: {o.alcance} · Desde {o.desdeUnidades} u. ·{" "}
                    {o.inicia.slice(0, 10)} {o.termina ? `hasta ${o.termina.slice(0, 10)}` : "(sin fecha fin)"}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => cargarEdicion(o)}
                    className="rounded-lg border border-[var(--arm-border)] px-3 py-1.5 font-medium hover:bg-[#f2f5f3]"
                  >
                    Editar
                  </button>
                  <button
                    type="button"
                    disabled={pendiente}
                    onClick={() =>
                      startTransition(async () => {
                        setAvisoAccion(await cambiarEstadoOfertaPanel(o.id, !o.activa));
                      })
                    }
                    className="rounded-lg border border-[var(--arm-border)] px-3 py-1.5 font-medium hover:bg-[#f2f5f3]"
                  >
                    {o.activa ? "Pausar" : "Activar"}
                  </button>
                  <button
                    type="button"
                    disabled={pendiente}
                    onClick={() => {
                      if (!window.confirm(`¿Eliminar la oferta «${o.nombre}»?`)) return;
                      startTransition(async () => {
                        setAvisoAccion(await eliminarOfertaPanel(o.id));
                      });
                    }}
                    className="rounded-lg border border-red-200 px-3 py-1.5 font-medium text-red-700 hover:bg-red-50"
                  >
                    Eliminar
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
