"use client";

import { Simbolo, useBs, useLocal } from "@/views/panel/moneda";
import { useEffect, useMemo, useRef, useState, useTransition, type FormEvent } from "react";
import { unstable_rethrow } from "next/navigation";
import { formatearPrecioInput, leerNumero, leerPrecioBs } from "@nova/comun/numeros";
import {
  crearProductoPanel,
  fijarFotoPrincipalPanel,
  guardarProducto,
  mostrarAClientes,
  quitarFotoProductoPanel,
  subirFotoProductoPanel,
} from "@/controllers/panel";
import { alertaPrecio } from "@/controllers/revision-montos";
import { useAvisos } from "@/views/panel/avisos";
import { CampoDinero } from "@/views/panel/campo-dinero";
import { BotonSubmit } from "@/views/panel/controles";
import { FormAccion } from "@/views/panel/formularios/form-accion";
import { prepararFoto } from "@/views/panel/fotos/preparar-foto";
import { DialogoRevision, type Revision } from "@/views/panel/revisar";

const CAMPO =
  "min-h-11 lg:min-h-10 w-full rounded-lg border border-[var(--arm-control)] bg-white px-3 py-2 text-base lg:text-sm text-[var(--arm-ink)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]";

const ERROR_RED = "No se pudo confirmar. Revise si se guardó antes de repetir.";

function normalizarCodigo(texto: string): string {
  return texto.trim().replace(/\s+/g, "-").toUpperCase();
}

const slugCat = (t: string) =>
  t.replace(/\s+/g, " ").trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

function raizCat(s: string): string {
  if (s.length > 4 && s.endsWith("es")) return s.slice(0, -2);
  if (s.length > 3 && s.endsWith("s")) return s.slice(0, -1);
  return s;
}

function distHastaUno(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let c = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    c++;
    if (c > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else {
      i++;
      j++;
    }
  }
  if (i < a.length || j < b.length) c++;
  return c <= 1;
}

function buscarCategoriaParecida(nombre: string, existentes: string[]): string | null {
  const s = slugCat(nombre);
  if (!s) return null;
  for (const ex of existentes) if (slugCat(ex) === s) return null;
  const r = raizCat(s);
  for (const ex of existentes) if (raizCat(slugCat(ex)) === r) return ex;
  if (s.length >= 6 || r.length >= 6) {
    for (const ex of existentes) {
      const sex = slugCat(ex);
      const rex = raizCat(sex);
      if (Math.min(s.length, sex.length) >= 6 && distHastaUno(s, sex)) return ex;
      if (Math.min(r.length, rex.length) >= 6 && distHastaUno(r, rex)) return ex;
    }
  }
  return null;
}

export type InicialCrearProducto = {
  nombre?: string;
  precioBs?: number;
  categoria?: string;
  marca?: string;
  descripcion?: string;
  stockMinimo?: number;
  mayoreoDesdeUnidades?: number;
  visibleClientes?: boolean;
};

export function FormCrearProducto({
  categorias,
  categoriasPopulares,
  controlaStock = true,
  inicial,
}: {
  categorias: string[];
  categoriasPopulares?: string[];
  controlaStock?: boolean;
  inicial?: InicialCrearProducto;
}) {
  const bs = useBs();
  const { avisar } = useAvisos();
  const formRef = useRef<HTMLFormElement>(null);
  const nombreRef = useRef<HTMLInputElement>(null);
  const fotoInputRef = useRef<HTMLInputElement>(null);

  const [foto, setFoto] = useState<File | null>(null);
  const [vistaFoto, setVistaFoto] = useState<string | null>(null);
  const [nombre, setNombre] = useState(inicial?.nombre ?? "");
  const [precio, setPrecio] = useState(inicial?.precioBs ? formatearPrecioInput(inicial.precioBs) : "");
  const [stock, setStock] = useState("");
  const [categoria, setCategoria] = useState(inicial?.categoria ?? "");
  const [codigo, setCodigo] = useState("");
  const [marca, setMarca] = useState(inicial?.marca ?? "");
  const [descripcion, setDescripcion] = useState(inicial?.descripcion ?? "");
  const [stockMinimo, setStockMinimo] = useState(inicial?.stockMinimo !== undefined ? String(inicial.stockMinimo) : "0");
  const [mayoreo, setMayoreo] = useState(inicial?.mayoreoDesdeUnidades !== undefined ? String(inicial.mayoreoDesdeUnidades) : "10");
  const [visible, setVisible] = useState(inicial?.visibleClientes ?? true);

  const [seguirAgregando, setSeguirAgregando] = useState(false);
  const [revision, setRevision] = useState<Revision | null>(null);
  const [fotoPendiente, setFotoPendiente] = useState<{ productoId: string; archivo: File } | null>(null);
  const [subiendoFoto, setSubiendoFoto] = useState(false);
  const [pendiente, startTransition] = useTransition();

  const botonesCategorias = useMemo(
    () => (categoriasPopulares && categoriasPopulares.length > 0 ? categoriasPopulares : categorias).slice(0, 6),
    [categorias, categoriasPopulares],
  );
  const catSugerida = useMemo(() => buscarCategoriaParecida(categoria, categorias), [categoria, categorias]);
  const codigoVista = useMemo(() => (codigo.trim() ? normalizarCodigo(codigo) : ""), [codigo]);

  useEffect(() => {
    if (!foto) {
      setVistaFoto(null);
      return;
    }
    const url = URL.createObjectURL(foto);
    setVistaFoto(url);
    return () => URL.revokeObjectURL(url);
  }, [foto]);

  const limpiarFoto = () => {
    setFoto(null);
    if (fotoInputRef.current) fotoInputRef.current.value = "";
  };

  const reiniciar = (conservarGrupo: boolean) => {
    limpiarFoto();
    setNombre("");
    setPrecio("");
    setStock("");
    setCodigo("");
    setDescripcion("");
    setFotoPendiente(null);
    if (!conservarGrupo) {
      setCategoria("");
      setMarca("");
      setStockMinimo("0");
      setMayoreo("10");
      setVisible(true);
    }
    if (conservarGrupo) {
      setTimeout(() => nombreRef.current?.focus(), 0);
    }
  };

  const subirFotoDe = async (productoId: string, archivo: File, mensajeCreacion: string, conservarGrupo: boolean) => {
    setSubiendoFoto(true);
    try {
      const preparada = await prepararFoto(archivo);
      if (!preparada.ok) {
        setFotoPendiente({ productoId, archivo });
        avisar({ ok: false, mensaje: `Producto creado. La foto no se subió: ${preparada.error}` });
        return;
      }
      const fdFoto = new FormData();
      fdFoto.set("foto", preparada.archivo);
      const resFoto = await subirFotoProductoPanel(productoId, fdFoto);
      if (resFoto.ok) {
        setFotoPendiente(null);
        avisar({ ok: true, mensaje: mensajeCreacion });
        reiniciar(conservarGrupo);
      } else {
        setFotoPendiente({ productoId, archivo });
        avisar({ ok: false, mensaje: `Producto creado. La foto no se subió: ${resFoto.mensaje}` });
      }
    } catch (err) {
      unstable_rethrow(err);
      setFotoPendiente({ productoId, archivo });
      avisar({ ok: false, mensaje: "Producto creado. La foto no se subió. Puede reintentar." });
    } finally {
      setSubiendoFoto(false);
    }
  };

  const ejecutar = (confirmado: boolean, conservarGrupo: boolean) => {
    const fd = new FormData();
    if (codigo.trim()) fd.set("id", normalizarCodigo(codigo));
    fd.set("nombre", nombre.trim());
    fd.set("precio", precio.trim());
    if (controlaStock) fd.set("stock", stock.trim());
    fd.set("categoria", categoria.trim());
    fd.set("marca", marca.trim());
    fd.set("descripcion", descripcion.trim());
    fd.set("stock_minimo", stockMinimo.trim() || "0");
    fd.set("mayoreo", mayoreo.trim() || "10");
    if (visible) fd.set("visible", "on");
    if (confirmado) fd.set("confirmado", "si");

    startTransition(async () => {
      try {
        const res = await crearProductoPanel(fd);
        if (!res.ok && res.requiereConfirmacion) {
          const leido = leerNumero(precio);
          const filas: Array<[string, string]> = [
            ["Nombre", nombre.trim()],
            ["Precio", leido ? bs(leido.valor) : precio],
            ["Categoría", categoria.trim()],
          ];
          setRevision({
            titulo: "Revise antes de guardar",
            filas,
            alertas: res.alertas ?? [res.mensaje],
            enlace: res.duplicadoId
              ? { texto: `Ver producto existente (${res.duplicadoId})`, href: `/panel/catalogo?q=${encodeURIComponent(res.duplicadoId)}` }
              : undefined,
            confirmar: "Guardar de todos modos",
          });
          return;
        }
        setRevision(null);
        if (!res.ok) {
          avisar(res);
          if (res.campo && formRef.current) {
            formRef.current.querySelector<HTMLElement>(`[name="${CSS.escape(res.campo)}"]`)?.focus();
          }
          return;
        }

        if (foto && res.productoId) {
          await subirFotoDe(res.productoId, foto, res.mensaje, conservarGrupo);
        } else {
          avisar(res);
          reiniciar(conservarGrupo);
        }
      } catch (err) {
        unstable_rethrow(err);
        setRevision(null);
        avisar({ ok: false, mensaje: ERROR_RED });
      }
    });
  };

  const manejarSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (fotoPendiente) {
      avisar({ ok: false, mensaje: "Tiene una foto pendiente de subir del producto recién creado. Reintente o descártela antes de crear otro." });
      return;
    }
    const p = leerPrecioBs(precio);
    if (!p.ok) {
      avisar({ ok: false, mensaje: p.error });
      formRef.current?.querySelector<HTMLElement>('[name="precio"]')?.focus();
      return;
    }
    ejecutar(false, seguirAgregando);
  };

  return (
    <>
      {fotoPendiente && (
        <div
          role="alert"
          className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--arm-pend)] bg-[var(--arm-pend-soft)] px-4 py-3 text-sm text-[var(--arm-pend-soft-ink)]"
        >
          <p className="font-medium">
            Producto creado ({fotoPendiente.productoId}). La foto no se subió.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={subiendoFoto}
              onClick={() =>
                startTransition(async () => {
                  await subirFotoDe(
                    fotoPendiente.productoId,
                    fotoPendiente.archivo,
                    `Foto subida para ${fotoPendiente.productoId}.`,
                    seguirAgregando,
                  );
                })
              }
              className="min-h-11 lg:min-h-9 cursor-pointer rounded-lg bg-[var(--arm-brand)] px-3.5 text-sm font-medium text-white hover:bg-[var(--arm-brand-hover)] disabled:opacity-50"
            >
              {subiendoFoto ? "Subiendo foto…" : "Reintentar foto"}
            </button>
            <button
              type="button"
              disabled={subiendoFoto}
              onClick={() => reiniciar(seguirAgregando)}
              className="min-h-11 lg:min-h-9 cursor-pointer rounded-lg border border-[var(--arm-control)] bg-white px-3 text-sm font-medium text-[var(--arm-ink)] hover:bg-[var(--arm-bg)]"
            >
              Seguir sin foto
            </button>
          </div>
        </div>
      )}

      <form ref={formRef} onSubmit={manejarSubmit} className="space-y-4">
        {/* 1. Foto (opcional) */}
        <div className="space-y-2">
          <span className="block text-sm font-medium text-[var(--arm-ink)]">Foto (opcional)</span>
          <div className="flex flex-wrap items-center gap-3">
            {vistaFoto ? (
              <div className="relative">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={vistaFoto}
                  alt="Vista previa de la foto"
                  className="size-16 rounded-lg border border-[var(--arm-border)] object-cover"
                />
                <button
                  type="button"
                  onClick={limpiarFoto}
                  aria-label="Quitar foto seleccionada"
                  className="absolute -right-2 -top-2 grid size-6 cursor-pointer place-items-center rounded-full border border-[var(--arm-border)] bg-white text-xs font-bold text-[var(--arm-ink)] shadow-sm hover:bg-[var(--arm-danger-soft)] hover:text-[var(--arm-danger)]"
                >
                  ×
                </button>
              </div>
            ) : null}
            <input
              ref={fotoInputRef}
              name="foto_alta"
              type="file"
              accept="image/*"
              onChange={(e) => setFoto(e.target.files?.[0] ?? null)}
              aria-label="Elegir foto del producto"
              className="min-h-11 w-full min-w-0 max-w-full text-sm text-[var(--arm-muted)] file:mr-2 file:min-h-9 file:cursor-pointer file:rounded-lg file:border file:border-[var(--arm-control)] file:bg-white file:px-3 file:text-sm file:font-medium file:text-[var(--arm-ink)]"
            />
          </div>
        </div>

        {/* 2. Nombre, 3. Precio, 4. Cantidad */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <label className="space-y-1">
            <span className="block text-sm font-medium text-[var(--arm-ink)]">Nombre *</span>
            <input
              ref={nombreRef}
              name="nombre"
              required
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
              placeholder="Ej. Licuadora de vaso 1.5L"
              className={CAMPO}
            />
          </label>
          <label className="space-y-1">
            <span className="block text-sm font-medium text-[var(--arm-ink)]">Precio (<Simbolo />) *</span>
            <CampoDinero id="alta-precio" name="precio" required value={precio} onChange={setPrecio} />
          </label>
          {controlaStock && (
            <label className="space-y-1">
              <span className="block text-sm font-medium text-[var(--arm-ink)]">Cantidad que tiene hoy *</span>
              <input
                name="stock"
                type="text"
                inputMode="numeric"
                required
                value={stock}
                onChange={(e) => setStock(e.target.value)}
                placeholder="Ej. 10 (puede poner 0)"
                className={`${CAMPO} tabular-nums`}
              />
            </label>
          )}
        </div>

        {/* 5. Categoría */}
        <div className="space-y-2">
          <label className="block space-y-1">
            <span className="block text-sm font-medium text-[var(--arm-ink)]">Categoría *</span>
            <input
              name="categoria"
              list="cats-nuevo"
              required
              value={categoria}
              onChange={(e) => setCategoria(e.target.value)}
              placeholder="Elija una o escriba otra"
              className={CAMPO}
            />
            <datalist id="cats-nuevo">
              {categorias.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </label>
          {botonesCategorias.length > 0 && (
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Categorías más usadas">
              {botonesCategorias.map((c) => {
                const activa = slugCat(categoria) === slugCat(c);
                return (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setCategoria(c)}
                    className={`min-h-11 lg:min-h-8 cursor-pointer rounded-full border px-3 text-sm lg:text-xs font-medium transition-colors focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)] ${
                      activa
                        ? "border-[var(--arm-brand)] bg-[var(--arm-brand-soft)] text-[var(--arm-brand-soft-ink)]"
                        : "border-[var(--arm-border)] bg-white text-[var(--arm-ink)] hover:bg-[var(--arm-bg)]"
                    }`}
                  >
                    {c}
                  </button>
                );
              })}
            </div>
          )}
          {catSugerida && (
            <p className="text-sm text-[var(--arm-pend-soft-ink)]">
              ¿Quiso decir{" "}
              <button
                type="button"
                onClick={() => setCategoria(catSugerida)}
                className="cursor-pointer font-semibold underline"
              >
                {catSugerida}
              </button>
              ?
            </p>
          )}
        </div>

        {/* Más datos (plegado) */}
        <details className="rounded-xl border border-[var(--arm-border)] bg-white px-3.5 py-2">
          <summary className="flex min-h-11 cursor-pointer items-center py-1.5 text-sm font-medium text-[var(--arm-muted)] lg:min-h-0">
            Más datos (código, marca, descripción, mayoreo)
          </summary>
          <div className="mt-2 grid grid-cols-1 gap-3 pb-2 sm:grid-cols-2 lg:grid-cols-4">
            <label className="space-y-1">
              <span className="block text-xs font-medium text-[var(--arm-muted)]">Código (opcional)</span>
              <input
                name="id"
                value={codigo}
                onChange={(e) => setCodigo(e.target.value)}
                placeholder="Se genera solo"
                className={CAMPO}
              />
              {codigoVista && codigoVista !== codigo.trim().toUpperCase() && (
                <p className="font-mono text-xs text-[var(--arm-muted)]">
                  Se guardará como <strong className="text-[var(--arm-ink)]">{codigoVista}</strong>
                </p>
              )}
            </label>
            <label className="space-y-1">
              <span className="block text-xs font-medium text-[var(--arm-muted)]">Marca</span>
              <input name="marca" value={marca} onChange={(e) => setMarca(e.target.value)} placeholder="Opcional" className={CAMPO} />
            </label>
            {controlaStock && (
              <label className="space-y-1">
                <span className="block text-xs font-medium text-[var(--arm-muted)]">Avisar si quedan menos de</span>
                <input
                  name="stock_minimo"
                  type="text"
                  inputMode="numeric"
                  value={stockMinimo}
                  onChange={(e) => setStockMinimo(e.target.value)}
                  className={`${CAMPO} tabular-nums`}
                />
              </label>
            )}
            <label className="space-y-1">
              <span className="block text-xs font-medium text-[var(--arm-muted)]">Mayoreo desde</span>
              <input
                name="mayoreo"
                type="text"
                inputMode="numeric"
                value={mayoreo}
                onChange={(e) => setMayoreo(e.target.value)}
                className={`${CAMPO} tabular-nums`}
              />
            </label>
            <label className="space-y-1 sm:col-span-2 lg:col-span-3">
              <span className="block text-xs font-medium text-[var(--arm-muted)]">Descripción</span>
              <input
                name="descripcion"
                value={descripcion}
                onChange={(e) => setDescripcion(e.target.value)}
                placeholder="Detalles útiles para clientes"
                className={CAMPO}
              />
            </label>
            <label className="flex min-h-11 items-center gap-2 text-sm text-[var(--arm-ink)]">
              <input
                type="checkbox"
                name="visible"
                checked={visible}
                onChange={(e) => setVisible(e.target.checked)}
                className="h-5 w-5"
              />
              <span>Visible a clientes</span>
            </label>
          </div>
        </details>

        <div className="flex flex-wrap gap-2">
          <BotonSubmit
            pendiente={pendiente || subiendoFoto}
            cargandoTexto={subiendoFoto ? "Subiendo foto…" : "Guardando…"}
            onClick={() => setSeguirAgregando(false)}
          >
            Guardar producto
          </BotonSubmit>
          <BotonSubmit
            variante="secundario"
            pendiente={pendiente || subiendoFoto}
            cargandoTexto={subiendoFoto ? "Subiendo foto…" : "Guardando…"}
            onClick={() => setSeguirAgregando(true)}
          >
            Guardar y agregar otro
          </BotonSubmit>
        </div>
      </form>

      <DialogoRevision
        revision={revision}
        pendiente={pendiente}
        alVolver={() => setRevision(null)}
        alConfirmar={() => ejecutar(true, seguirAgregando)}
      />
    </>
  );
}

export function FormEditarProducto({
  producto,
  categorias,
}: {
  producto: {
    id: string;
    nombre: string;
    marca: string;
    categoria: string;
    descripcion: string;
    precioBs: number;
    mayoreoDesdeUnidades: number;
  };
  categorias: string[];
}) {
  const { moneda } = useLocal();
  const bs = useBs();
  const { avisar } = useAvisos();
  const [nombre, setNombre] = useState(producto.nombre);
  const [marca, setMarca] = useState(producto.marca);
  const [categoria, setCategoria] = useState(producto.categoria);
  const [descripcion, setDescripcion] = useState(producto.descripcion);
  const [precio, setPrecio] = useState(formatearPrecioInput(producto.precioBs));
  const [mayoreo, setMayoreo] = useState(String(producto.mayoreoDesdeUnidades));
  const [revision, setRevision] = useState<Revision | null>(null);
  const [pendiente, startTransition] = useTransition();

  const ejecutar = (confirmado: boolean) => {
    const fd = new FormData();
    fd.set("nombre", nombre);
    fd.set("marca", marca);
    fd.set("categoria", categoria);
    fd.set("descripcion", descripcion);
    fd.set("precio", precio);
    fd.set("mayoreo", mayoreo);
    if (confirmado) fd.set("confirmado", "si");

    startTransition(async () => {
      try {
        const res = await guardarProducto(producto.id, fd);
        if (!res.ok && res.requiereConfirmacion) {
          const leido = leerNumero(precio);
          setRevision({
            titulo: `Cambiar precio de ${nombre}`,
            filas: [
              ["Precio anterior", bs(producto.precioBs)],
              ["Precio nuevo", leido ? bs(leido.valor) : precio],
            ],
            alerta: res.mensaje,
            confirmar: "Guardar precio",
          });
          return;
        }
        setRevision(null);
        avisar(res);
      } catch (err) {
        unstable_rethrow(err);
        setRevision(null);
        avisar({ ok: false, mensaje: ERROR_RED });
      }
    });
  };

  const manejarSubmit = (e: FormEvent) => {
    e.preventDefault();
    const p = leerPrecioBs(precio);
    if (!p.ok) {
      avisar({ ok: false, mensaje: p.error });
      return;
    }
    const alerta = alertaPrecio({ antesBs: producto.precioBs, despuesBs: p.valor }, moneda);
    if (alerta) {
      setRevision({
        titulo: `Cambiar precio de ${nombre}`,
        filas: [
          ["Precio anterior", bs(producto.precioBs)],
          ["Precio nuevo", bs(p.valor)],
        ],
        alerta,
        confirmar: "Guardar precio",
      });
      return;
    }
    ejecutar(false);
  };

  return (
    <>
      <form onSubmit={manejarSubmit} className="space-y-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="space-y-1">
            <span className="block text-xs font-medium text-[var(--arm-muted)]">Nombre</span>
            <input name="nombre" required value={nombre} onChange={(e) => setNombre(e.target.value)} className={CAMPO} />
          </label>
          <label className="space-y-1">
            <span className="block text-xs font-medium text-[var(--arm-muted)]">Precio (<Simbolo />)</span>
            <CampoDinero name="precio" required value={precio} onChange={setPrecio} />
          </label>
          <label className="space-y-1">
            <span className="block text-xs font-medium text-[var(--arm-muted)]">Marca</span>
            <input name="marca" value={marca} onChange={(e) => setMarca(e.target.value)} className={CAMPO} />
          </label>
          <label className="space-y-1">
            <span className="block text-xs font-medium text-[var(--arm-muted)]">Categoría</span>
            <input
              name="categoria"
              list={`cats-${producto.id}`}
              value={categoria}
              onChange={(e) => setCategoria(e.target.value)}
              className={CAMPO}
            />
            <datalist id={`cats-${producto.id}`}>
              {categorias.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </label>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
          <label className="space-y-1 sm:col-span-3">
            <span className="block text-xs font-medium text-[var(--arm-muted)]">Descripción</span>
            <input name="descripcion" value={descripcion} onChange={(e) => setDescripcion(e.target.value)} className={CAMPO} />
          </label>
          <label className="space-y-1">
            <span className="block text-xs font-medium text-[var(--arm-muted)]">Mayoreo desde</span>
            <input
              name="mayoreo"
              type="text"
              inputMode="numeric"
              value={mayoreo}
              onChange={(e) => setMayoreo(e.target.value)}
              className={`${CAMPO} tabular-nums`}
            />
          </label>
        </div>
        <BotonSubmit chico pendiente={pendiente} cargandoTexto="Guardando…">
          Guardar cambios
        </BotonSubmit>
      </form>
      <DialogoRevision
        revision={revision}
        pendiente={pendiente}
        alVolver={() => setRevision(null)}
        alConfirmar={() => ejecutar(true)}
      />
    </>
  );
}

type FotoCola = {
  clave: string;
  archivo: File;
  estado: "pendiente" | "subiendo" | "ok" | "error";
  error?: string;
};

export function FormSubirFoto({ productoId }: { productoId: string }) {
  const { avisar } = useAvisos();
  const inputRef = useRef<HTMLInputElement>(null);
  const [cola, setCola] = useState<FotoCola[]>([]);
  const [subiendo, setSubiendo] = useState(false);
  const [progreso, setProgreso] = useState<string | null>(null);

  const hayPendientes = subiendo || cola.some((c) => c.estado === "error" || c.estado === "pendiente");

  useEffect(() => {
    if (!hayPendientes) return;
    const avisarSalida = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", avisarSalida);
    return () => window.removeEventListener("beforeunload", avisarSalida);
  }, [hayPendientes]);

  const subirLista = async (items: FotoCola[]) => {
    if (items.length === 0) return;
    setSubiendo(true);
    let subidas = 0;
    let fallidas = 0;
    const copia = [...items];

    for (let i = 0; i < copia.length; i++) {
      const actual = copia[i];
      if (actual.estado === "ok") continue;
      setProgreso(`Subiendo ${i + 1} de ${copia.length}…`);
      copia[i] = { ...actual, estado: "subiendo", error: undefined };
      setCola([...copia]);

      try {
        const preparada = await prepararFoto(actual.archivo);
        if (!preparada.ok) {
          fallidas++;
          copia[i] = { ...actual, estado: "error", error: preparada.error };
          setCola([...copia]);
          continue;
        }
        const fd = new FormData();
        fd.set("foto", preparada.archivo);
        const res = await subirFotoProductoPanel(productoId, fd);
        if (res.ok) {
          subidas++;
          copia[i] = { ...actual, estado: "ok" };
        } else {
          fallidas++;
          copia[i] = { ...actual, estado: "error", error: res.mensaje };
        }
      } catch (err) {
        unstable_rethrow(err);
        fallidas++;
        copia[i] = { ...actual, estado: "error", error: ERROR_RED };
      }
      setCola([...copia]);
    }

    setProgreso(null);
    setSubiendo(false);

    if (fallidas === 0 && subidas > 0) {
      setCola([]);
      if (inputRef.current) inputRef.current.value = "";
      avisar({ ok: true, mensaje: subidas === 1 ? "Foto subida." : `${subidas} fotos subidas.` });
    } else if (subidas > 0 && fallidas > 0) {
      avisar({ ok: false, mensaje: `Se subieron ${subidas} fotos y ${fallidas} fallaron. Puede reintentar solo las fallidas.` });
    } else if (fallidas > 0) {
      avisar({ ok: false, mensaje: fallidas === 1 ? (copia.find((c) => c.estado === "error")?.error ?? "No se pudo subir la foto.") : `No se pudieron subir ${fallidas} fotos.` });
    }
  };

  const manejarSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const archivos = Array.from(inputRef.current?.files ?? []);
    if (archivos.length === 0) return;
    const nuevaCola: FotoCola[] = archivos.map((archivo, idx) => ({
      clave: `${archivo.name}-${archivo.size}-${idx}-${Date.now()}`,
      archivo,
      estado: "pendiente",
    }));
    setCola(nuevaCola);
    await subirLista(nuevaCola);
  };

  const reintentarFallidas = async () => {
    const fallidas = cola.filter((c) => c.estado === "error");
    if (fallidas.length === 0) return;
    await subirLista(fallidas);
  };

  const errores = cola.filter((c) => c.estado === "error");

  return (
    <div className="space-y-2">
      <form onSubmit={manejarSubmit} className="flex flex-wrap items-center gap-2">
        <input
          ref={inputRef}
          name="foto"
          type="file"
          accept="image/*"
          multiple
          required
          disabled={subiendo}
          aria-label="Elegir fotos"
          className="min-h-11 w-full min-w-0 max-w-full text-sm text-[var(--arm-muted)] file:mr-2 file:min-h-9 file:cursor-pointer file:rounded-lg file:border file:border-[var(--arm-control)] file:bg-white file:px-3 file:text-sm file:font-medium file:text-[var(--arm-ink)]"
        />
        <BotonSubmit chico variante="secundario" pendiente={subiendo} cargandoTexto={progreso ?? "Subiendo…"}>
          Subir foto
        </BotonSubmit>
      </form>
      {errores.length > 0 && (
        <div className="space-y-2 rounded-lg border border-[var(--arm-danger)]/30 bg-[var(--arm-danger-soft)] p-3 text-xs text-[var(--arm-danger-soft-ink)]">
          <ul className="space-y-1">
            {errores.map((e) => (
              <li key={e.clave}>
                <span className="font-medium">{e.archivo.name}:</span> {e.error}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={subiendo}
              onClick={reintentarFallidas}
              className="min-h-9 cursor-pointer rounded-lg bg-[var(--arm-brand)] px-3 text-xs font-semibold text-white hover:bg-[var(--arm-brand-hover)] disabled:opacity-50"
            >
              Reintentar {errores.length === 1 ? "foto fallida" : `${errores.length} fallidas`}
            </button>
            <button
              type="button"
              disabled={subiendo}
              onClick={() => setCola([])}
              className="min-h-9 cursor-pointer rounded-lg border border-[var(--arm-control)] bg-white px-3 text-xs font-medium text-[var(--arm-ink)]"
            >
              Descartar
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function FormFijarFotoPrincipal({ imagenId }: { imagenId: number }) {
  return (
    <FormAccion accion={() => fijarFotoPrincipalPanel(imagenId)}>
      {({ pendiente }) => (
        <BotonSubmit chico variante="secundario" pendiente={pendiente} cargandoTexto="Cambiando…">
          Usar como principal
        </BotonSubmit>
      )}
    </FormAccion>
  );
}

export function FormQuitarFoto({ imagenId }: { imagenId: number }) {
  return (
    <FormAccion
      accion={() => quitarFotoProductoPanel(imagenId)}
      revision={{
        titulo: "Quitar foto del producto",
        filas: [],
        consecuencia: "La foto dejará de verse en la tienda y en el panel.",
        confirmar: "Quitar foto",
        peligroso: true,
      }}
    >
      {({ pendiente }) => (
        <BotonSubmit chico variante="peligro" pendiente={pendiente} cargandoTexto="Quitando…">
          Quitar
        </BotonSubmit>
      )}
    </FormAccion>
  );
}

export function FormMostrarAClientes({ productoId, visible }: { productoId: string; visible: boolean }) {
  return (
    <FormAccion accion={() => mostrarAClientes(productoId, !visible)}>
      {({ pendiente }) => (
        <BotonSubmit chico variante="secundario" pendiente={pendiente} cargandoTexto="Guardando…">
          {visible ? "Ocultar a clientes" : "Mostrar a clientes"}
        </BotonSubmit>
      )}
    </FormAccion>
  );
}
