"use client";

import { CamposPaisMoneda } from "./pais-moneda";
import Link from "next/link";
import { useState, useTransition, type FormEvent, type ReactNode } from "react";
import { unstable_rethrow, useRouter } from "next/navigation";
import { DIAS, NOMBRE_DIA, type Horario } from "@/models/configuracion";
import { agregarPolitica, editarPolitica, eliminarPolitica, guardarEntrega, guardarHorario, guardarNegocio, guardarPagos, guardarPais, guardarTienda, guardarUbicacion, type Resultado } from "../../controllers/configuracion";
import { cambiarClavePanel } from "../../controllers/panel";
import { BotonSubmit } from "./controles";
import { DialogoRevision } from "./revisar";

const campo = "min-h-11 w-full rounded-lg border border-[var(--arm-control)] bg-white px-3 py-2 text-base lg:text-sm text-[var(--arm-ink)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]";
const etiqueta = "mb-1 block text-sm font-medium text-[var(--arm-muted)]";
const hora = "min-h-11 lg:min-h-10 rounded-lg border border-[var(--arm-control)] px-2 py-1 text-base lg:text-sm text-[var(--arm-ink)]";

const ERROR_RED = "No se pudo confirmar. Revise si se guardó antes de repetir.";

function Mensaje({ estado }: { estado: Resultado }) {
  if (estado?.error) return <p role="alert" className="rounded-lg bg-[var(--arm-danger-soft)] p-2.5 text-sm text-[var(--arm-danger-ink)]">{estado.error}</p>;
  if (estado?.ok) return <p role="status" className="rounded-lg bg-[var(--arm-brand-soft)] p-2.5 text-sm text-[var(--arm-brand-soft-ink)]">{estado.ok}</p>;
  return null;
}

function Formulario({ accion, children, boton }: { accion: (p: unknown, f: FormData) => Promise<Resultado>; children: ReactNode; boton: string }) {
  const router = useRouter();
  const [estado, setEstado] = useState<Resultado>(null);
  const [pendiente, startTransition] = useTransition();

  const manejarSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    setEstado(null);
    startTransition(async () => {
      try {
        const res = await accion(null, fd);
        setEstado(res);
        if (res?.ok) router.refresh();
      } catch (err) {
        unstable_rethrow(err);
        setEstado({ error: ERROR_RED });
      }
    });
  };

  return (
    <form onSubmit={manejarSubmit} className="space-y-3">
      {children}
      <Mensaje estado={estado} />
      <BotonSubmit pendiente={pendiente} cargandoTexto="Guardando…">{boton}</BotonSubmit>
    </form>
  );
}

export function FormNegocio(p: { nombre: string; rubro: string }) {
  return (
    <Formulario accion={guardarNegocio} boton="Guardar datos">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label><span className={etiqueta}>Nombre del negocio</span><input name="nombre" defaultValue={p.nombre} required className={campo} /></label>
        <label><span className={etiqueta}>Rubro</span><input name="rubro" defaultValue={p.rubro} required placeholder="Ferretería" className={campo} /></label>
      </div>
    </Formulario>
  );
}

export function FormPais(p: { pais: string; moneda: string; productos: number }) {
  return (
    <Formulario accion={guardarPais} boton="Guardar país y moneda">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <CamposPaisMoneda key={`${p.pais}-${p.moneda}`} pais={p.pais} moneda={p.moneda} clase={campo} etiqueta="block text-sm font-medium" />
      </div>
      <p className="text-sm text-[var(--arm-muted)]">
        El panel, la tienda y el agente usan esta moneda.
        {p.productos > 0 && ` Cambiarla no convierte los precios de sus ${p.productos} productos: un 100 sigue siendo 100.`}
      </p>
    </Formulario>
  );
}

export function FormUbicacion(p: { direccion: string; ciudad: string; pais: string; link: string }) {
  return (
    <Formulario accion={guardarUbicacion} boton="Guardar dirección">
      <label className="block"><span className={etiqueta}>Calle y número</span><input name="direccion" defaultValue={p.direccion} placeholder="Av. Comercio #123, esquina Sucre" className={campo} /></label>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label><span className={etiqueta}>Ciudad</span><input name="ciudad" defaultValue={p.ciudad} placeholder="Santa Cruz" className={campo} /></label>
        <label><span className={etiqueta}>País</span><input name="pais" defaultValue={p.pais} placeholder="Bolivia" className={campo} /></label>
      </div>
      <label className="block"><span className={etiqueta}>Enlace de Google Maps o Waze (opcional)</span><input name="link" defaultValue={p.link} placeholder="https://maps.app.goo.gl/..." className={campo} /></label>
    </Formulario>
  );
}

type DiaEditable = { abierto: boolean; d1: string; h1: string; d2: string; h2: string; partido: boolean };

const enlace = "inline-flex min-h-11 lg:min-h-0 cursor-pointer items-center text-sm font-medium text-[var(--arm-brand)] hover:underline";

export function FormHorario({ horario }: { horario: Horario }) {
  const [dias, setDias] = useState<Record<string, DiaEditable>>(() =>
    Object.fromEntries(
      DIAS.map((d) => {
        const [a, b] = horario[d] ?? [];
        return [d, { abierto: !!a, d1: a?.desde ?? "08:00", h1: a?.hasta ?? "18:00", d2: b?.desde ?? "14:00", h2: b?.hasta ?? "18:00", partido: !!b }];
      }),
    ),
  );
  const cambiar = (d: string, c: Partial<DiaEditable>) => setDias((v) => ({ ...v, [d]: { ...v[d], ...c } }));
  // El segundo turno empieza sin solaparse: la mañana se corta al mediodía y la tarde sigue hasta la hora que ya tenía.
  const partir = (d: string) => {
    const { d1, h1 } = dias[d];
    const seSolapa = h1 > "14:00" && d1 < "12:00";
    cambiar(d, seSolapa ? { partido: true, h1: "12:00", d2: "14:00", h2: h1 } : { partido: true });
  };
  const copiarLunes = () => setDias((v) => ({ ...v, martes: { ...v.lunes }, miercoles: { ...v.lunes }, jueves: { ...v.lunes }, viernes: { ...v.lunes } }));

  const turno = (d: (typeof DIAS)[number], n: "1" | "2") => (
    <span className="flex items-center gap-1.5 whitespace-nowrap">
      <input type="time" aria-label={`${NOMBRE_DIA[d]} turno ${n} abre`} name={`${d}_d${n}`} value={dias[d][`d${n}`]} onChange={(e) => cambiar(d, { [`d${n}`]: e.target.value })} required className={hora} />
      <span className="text-[var(--arm-muted)]">a</span>
      <input type="time" aria-label={`${NOMBRE_DIA[d]} turno ${n} cierra`} name={`${d}_h${n}`} value={dias[d][`h${n}`]} onChange={(e) => cambiar(d, { [`h${n}`]: e.target.value })} required className={hora} />
    </span>
  );

  return (
    <Formulario accion={guardarHorario} boton="Guardar horario">
      <div className="divide-y divide-[var(--arm-border)] rounded-lg border border-[var(--arm-border)]">
        {DIAS.map((d) => {
          const v = dias[d];
          return (
            <div key={d} className="flex min-h-14 flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2 text-sm">
              <button type="button" role="switch" aria-checked={v.abierto} aria-label={`${NOMBRE_DIA[d]} abierto`} onClick={() => cambiar(d, { abierto: !v.abierto })} className="flex min-h-11 w-32 cursor-pointer items-center gap-2">
                <span className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${v.abierto ? "bg-[var(--arm-brand)]" : "bg-[var(--arm-control)]/40"}`}>
                  <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${v.abierto ? "left-[18px]" : "left-0.5"}`} />
                </span>
                <span className="font-medium">{NOMBRE_DIA[d]}</span>
              </button>
              {v.abierto ? (
                <>
                  {turno(d, "1")}
                  {v.partido ? (
                    <span className="flex items-center gap-2">
                      {turno(d, "2")}
                      <button type="button" className={enlace} onClick={() => cambiar(d, { partido: false })}>Quitar</button>
                    </span>
                  ) : (
                    <button type="button" className={enlace} onClick={() => partir(d)}>+ Segundo turno</button>
                  )}
                </>
              ) : (
                <>
                  <span className="text-[var(--arm-muted)]">Cerrado</span>
                  <input type="hidden" name={`${d}_cerrado`} value="on" />
                </>
              )}
            </div>
          );
        })}
      </div>
      <button type="button" className={enlace} onClick={copiarLunes}>Copiar el horario del lunes a martes–viernes</button>
    </Formulario>
  );
}

export function FormPagos(p: { qr: boolean; efectivo: boolean; titular: string; cuenta: string; tieneImagen: boolean; vigenteHasta: string | null }) {
  return (
    <Formulario accion={guardarPagos} boton="Guardar cobro">
      <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" name="qr" defaultChecked={p.qr} /> Cobro con QR</label>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label><span className={etiqueta}>Titular de la cuenta</span><input name="qr_titular" defaultValue={p.titular} className={campo} /></label>
        <label><span className={etiqueta}>Número de cuenta</span><input name="qr_cuenta" defaultValue={p.cuenta} inputMode="numeric" className={campo} /></label>
      </div>
      {p.tieneImagen && (
        <div className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/api/panel/qr" alt="QR de cobro actual" className="h-24 w-24 rounded-lg border border-[var(--arm-border)] object-contain" />
          <p className="text-xs text-[var(--arm-muted)]">QR actual, vigente hasta {p.vigenteHasta}.</p>
        </div>
      )}
      <label className="block"><span className={etiqueta}>Imagen del QR {p.tieneImagen ? "(solo si quiere cambiarla)" : ""}</span><input type="file" name="qr_imagen" accept="image/png,image/jpeg,image/webp" className="block min-h-11 w-full min-w-0 max-w-full text-sm" /></label>
      <label className="flex items-start gap-2 text-xs"><input type="checkbox" name="qr_vigente" className="mt-0.5" /> Al subir un QR nuevo: confirmo que no vence durante al menos 1 año.</label>
      <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" name="efectivo" defaultChecked={p.efectivo} /> Efectivo en la tienda</label>
    </Formulario>
  );
}

export function FormEntrega({ delivery }: { delivery: boolean }) {
  return (
    <Formulario accion={guardarEntrega} boton="Guardar entrega">
      <p className="text-sm">El recojo en tienda está siempre disponible.</p>
      <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" name="delivery" defaultChecked={delivery} /> También hago delivery</label>
      <p className="text-xs text-[var(--arm-muted)]">El costo del envío se cotiza en cada pedido, después de que el cliente paga.</p>
    </Formulario>
  );
}

function normalizarSlugPreview(v: string): string {
  return v
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

export function FormTienda(p: { activa: boolean; slug: string; whatsapp: string; urlBase: string | null; visiblesSinFoto: number }) {
  const [activa, setActiva] = useState(p.activa);
  const [slugInput, setSlugInput] = useState(p.slug);
  const [copiado, setCopiado] = useState(false);

  const slugLimpio = normalizarSlugPreview(slugInput);
  const baseMostrar = p.urlBase ?? "";
  const urlPreview = slugLimpio ? `${baseMostrar}/tienda/${slugLimpio}` : "";
  const cambioSlug = Boolean(p.slug && slugLimpio && slugLimpio !== p.slug);

  async function copiarEnlace() {
    if (!urlPreview) return;
    try {
      await navigator.clipboard.writeText(urlPreview);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2000);
    } catch {
      /* navegador sin permisos de portapapeles */
    }
  }

  return (
    <Formulario accion={guardarTienda} boton="Guardar tienda web">
      <div className="flex items-center justify-between gap-3 rounded-lg border border-[var(--arm-border)] bg-[var(--arm-bg)] px-3 py-2.5">
        <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm font-medium text-[var(--arm-ink)]">
          <input
            type="checkbox"
            name="activa"
            checked={activa}
            onChange={(e) => setActiva(e.target.checked)}
            className="size-5"
          />
          <span>{activa ? "Tienda web encendida" : "Tienda web apagada"}</span>
        </label>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${activa ? "bg-[var(--arm-brand-soft)] text-[var(--arm-brand-soft-ink)]" : "bg-[var(--arm-surface-muted)] text-[var(--arm-muted)]"}`}>
          {activa ? "Pública" : "Oculta"}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block">
          <span className={etiqueta}>Nombre del enlace</span>
          <input
            name="slug"
            value={slugInput}
            onChange={(e) => setSlugInput(e.target.value)}
            placeholder="mi-ferreteria"
            maxLength={60}
            className={campo}
          />
        </label>
        <label className="block">
          <span className={etiqueta}>WhatsApp de la tienda (con código de país)</span>
          <input
            name="whatsapp"
            defaultValue={p.whatsapp}
            inputMode="numeric"
            placeholder="59171234567"
            maxLength={20}
            className={campo}
          />
        </label>
      </div>

      {urlPreview && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--arm-border)] bg-[var(--arm-bg)] px-3 py-2 text-xs">
          <span className="truncate font-mono text-[var(--arm-ink)]">{urlPreview}</span>
          <button
            type="button"
            onClick={copiarEnlace}
            className="min-h-11 lg:min-h-10 shrink-0 cursor-pointer rounded-md border border-[var(--arm-control)] bg-white px-3 py-1 font-medium text-[var(--arm-ink)] hover:bg-[var(--arm-bg)]"
          >
            {copiado ? "Copiado" : "Copiar enlace"}
          </button>
        </div>
      )}

      {cambioSlug && (
        <p className="text-xs text-[var(--arm-muted)]">Los enlaces anteriores seguirán funcionando.</p>
      )}

      {p.visiblesSinFoto > 0 && (
        <p className="rounded-lg bg-[var(--arm-pend-soft)] px-3 py-2 text-sm text-[var(--arm-pend-soft-ink)]">
          {p.visiblesSinFoto} {p.visiblesSinFoto === 1 ? "producto visible sin foto" : "productos visibles sin foto"}.{" "}
          <Link href="/panel/catalogo?sinFoto=1" className="font-medium underline">
            Ver en Catálogo
          </Link>
        </p>
      )}
    </Formulario>
  );
}

export function FormPolitica() {
  const router = useRouter();
  const [titulo, setTitulo] = useState("");
  const [texto, setTexto] = useState("");
  const [estado, setEstado] = useState<Resultado>(null);
  const [pendiente, startTransition] = useTransition();

  const manejarSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData();
    fd.set("titulo", titulo);
    fd.set("texto", texto);
    setEstado(null);
    startTransition(async () => {
      try {
        const r = await agregarPolitica(null, fd);
        setEstado(r);
        if (r?.ok) {
          setTitulo("");
          setTexto("");
          router.refresh();
        }
      } catch (err) {
        unstable_rethrow(err);
        setEstado({ error: ERROR_RED });
      }
    });
  };

  return (
    <form onSubmit={manejarSubmit} className="space-y-3">
      <label className="block"><span className={etiqueta}>Título</span><input name="titulo" value={titulo} onChange={(e) => setTitulo(e.target.value)} required maxLength={80} placeholder="Garantías y devoluciones" className={campo} /></label>
      <label className="block"><span className={etiqueta}>Texto de la política</span><textarea name="texto" value={texto} onChange={(e) => setTexto(e.target.value)} required rows={6} className={campo} /></label>
      <Mensaje estado={estado} />
      <BotonSubmit pendiente={pendiente} cargandoTexto="Guardando…">Guardar borrador</BotonSubmit>
    </form>
  );
}

export function FormEditarPolitica(p: { id: number; titulo: string; texto: string; publicada: boolean }) {
  const router = useRouter();
  const [titulo, setTitulo] = useState(p.titulo);
  const [texto, setTexto] = useState(p.texto);
  const [estado, setEstado] = useState<Resultado>(null);
  const [pendiente, startTransition] = useTransition();

  const manejarSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData();
    fd.set("id", String(p.id));
    fd.set("titulo", titulo);
    fd.set("texto", texto);
    setEstado(null);
    startTransition(async () => {
      try {
        const r = await editarPolitica(null, fd);
        setEstado(r);
        if (r?.ok) router.refresh();
      } catch (err) {
        unstable_rethrow(err);
        setEstado({ error: ERROR_RED });
      }
    });
  };

  return (
    <details className="w-full">
      <summary className="inline-flex w-fit min-h-11 lg:min-h-10 cursor-pointer items-center rounded-lg border border-[var(--arm-control)] px-3 py-2 text-xs font-medium text-[var(--arm-ink)] hover:bg-[var(--arm-bg)]">Editar</summary>
      <form onSubmit={manejarSubmit} className="mt-3 space-y-3">
        <label className="block"><span className={etiqueta}>Título</span><input name="titulo" value={titulo} onChange={(e) => setTitulo(e.target.value)} required maxLength={80} className={campo} /></label>
        <label className="block"><span className={etiqueta}>Texto de la política</span><textarea name="texto" value={texto} onChange={(e) => setTexto(e.target.value)} required rows={8} className={campo} /></label>
        {p.publicada && <p className="text-xs text-[var(--arm-muted)]">Está publicada: el agente usará el texto nuevo en cuanto guarde.</p>}
        <Mensaje estado={estado} />
        <BotonSubmit pendiente={pendiente} cargandoTexto="Guardando…">Guardar cambios</BotonSubmit>
      </form>
    </details>
  );
}

export function FormCambiarClave({ email, esAdmin }: { email: string; esAdmin: boolean }) {
  const [actual, setActual] = useState("");
  const [nueva, setNueva] = useState("");
  const [mostrar, setMostrar] = useState(false);
  const [estado, setEstado] = useState<Resultado>(null);
  const [pendiente, startTransition] = useTransition();

  if (esAdmin) {
    return (
      <div className="space-y-1 text-sm">
        <p className="text-[var(--arm-muted)]">
          Usuario: <strong className="text-[var(--arm-ink)]">{email}</strong>
        </p>
        <p className="text-[var(--arm-muted)]">Esta clave se cambia en la configuración del servidor.</p>
      </div>
    );
  }

  const manejarSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData();
    fd.set("actual", actual);
    fd.set("nueva", nueva);
    setEstado(null);
    startTransition(async () => {
      try {
        const res = await cambiarClavePanel(null, fd);
        setEstado(res);
        if (res?.ok) {
          setActual("");
          setNueva("");
        }
      } catch (err) {
        unstable_rethrow(err);
        setEstado({ error: ERROR_RED });
      }
    });
  };

  return (
    <form onSubmit={manejarSubmit} className="space-y-3">
      <p className="text-sm text-[var(--arm-muted)]">
        Correo: <strong className="text-[var(--arm-ink)]">{email}</strong>
      </p>
      <label className="block">
        <span className={etiqueta}>Clave actual</span>
        <input
          name="actual"
          type={mostrar ? "text" : "password"}
          autoComplete="current-password"
          required
          value={actual}
          onChange={(e) => setActual(e.target.value)}
          className={campo}
        />
      </label>
      <label className="block">
        <span className={etiqueta}>Clave nueva (mínimo 10 caracteres)</span>
        <input
          name="nueva"
          type={mostrar ? "text" : "password"}
          autoComplete="new-password"
          required
          minLength={10}
          value={nueva}
          onChange={(e) => setNueva(e.target.value)}
          className={campo}
        />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => setMostrar((v) => !v)}
          className="min-h-11 cursor-pointer rounded-lg border border-[var(--arm-control)] bg-white px-3.5 text-sm font-medium text-[var(--arm-ink)] hover:bg-[var(--arm-bg)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
        >
          {mostrar ? "Ocultar clave" : "Mostrar clave"}
        </button>
        <BotonSubmit pendiente={pendiente} cargandoTexto="Cambiando…">
          Cambiar clave
        </BotonSubmit>
      </div>
      <Mensaje estado={estado} />
    </form>
  );
}

export function BotonEliminarPolitica({ id, titulo }: { id: number; titulo: string }) {
  const [abierto, setAbierto] = useState(false);
  const [pendiente, startTransition] = useTransition();

  return (
    <>
      <button
        type="button"
        onClick={() => setAbierto(true)}
        className="min-h-11 lg:min-h-9 cursor-pointer rounded-lg border border-[var(--arm-danger)] bg-white px-3 text-sm lg:text-xs font-medium text-[var(--arm-danger)] hover:bg-[var(--arm-danger-soft)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--arm-pend)]"
      >
        Eliminar
      </button>
      <DialogoRevision
        revision={
          abierto
            ? {
                titulo: `Eliminar política «${titulo}»`,
                filas: [["Política", titulo]],
                consecuencia: "El agente dejará de usar esta política en sus respuestas.",
                confirmar: "Eliminar política",
                peligroso: true,
              }
            : null
        }
        pendiente={pendiente}
        alVolver={() => setAbierto(false)}
        alConfirmar={() => {
          const fd = new FormData();
          fd.set("id", String(id));
          startTransition(async () => {
            try {
              await eliminarPolitica(fd);
              setAbierto(false);
            } catch (e) {
              unstable_rethrow(e);
              setAbierto(false);
            }
          });
        }}
      />
    </>
  );
}
