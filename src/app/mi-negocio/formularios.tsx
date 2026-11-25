"use client";

import { useActionState, useRef, type ReactNode } from "react";
import { DIAS, NOMBRE_DIA, type Horario } from "@/mastra/configuracion";
import { descartarBorrador, guardarBorradorAccion, guardarEnvios, guardarHorario, guardarNegocio, guardarPagos, guardarUbicacion, agregarConocimiento, agregarEquipo, publicarCatalogo, subirCatalogo, type Resultado } from "./acciones";

const campo = "w-full rounded border border-neutral-300 px-3 py-2 text-sm text-neutral-900";
const etiqueta = "mb-1 block text-xs font-medium text-neutral-600";

function Formulario({ accion, children, boton = "Guardar" }: { accion: (p: unknown, f: FormData) => Promise<Resultado>; children: ReactNode; boton?: string }) {
  const [estado, enviar, pendiente] = useActionState(accion, null);
  return (
    <form action={enviar} className="space-y-3">
      {children}
      {estado?.error && <p className="rounded bg-red-50 p-2 text-sm text-red-700">{estado.error}</p>}
      {estado?.ok && <p className="rounded bg-emerald-50 p-2 text-sm text-emerald-800">✔ {estado.ok}</p>}
      <button disabled={pendiente} className="rounded bg-[#075e54] px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
        {pendiente ? "Guardando…" : boton}
      </button>
    </form>
  );
}

export function FormNegocio(p: { nombre: string; rubro: string; ciudad: string; agente: string; tono: string; controlaStock: boolean; agenda: boolean }) {
  return (
    <Formulario accion={guardarNegocio}>
      <div className="grid gap-3 sm:grid-cols-2">
        <div><label className={etiqueta}>Nombre del negocio</label><input name="nombre" defaultValue={p.nombre} required className={campo} /></div>
        <div><label className={etiqueta}>¿A qué se dedica?</label><input name="rubro" defaultValue={p.rubro} required className={campo} /></div>
        <div><label className={etiqueta}>Ciudad</label><input name="ciudad" defaultValue={p.ciudad} className={campo} /></div>
        <div><label className={etiqueta}>Nombre de su agente</label><input name="agente" defaultValue={p.agente} className={campo} /></div>
      </div>
      <div><label className={etiqueta}>Tono para hablar con sus clientes</label><textarea name="tono" defaultValue={p.tono} rows={2} className={campo} /></div>
      <label className="flex items-center gap-2 text-sm text-neutral-700">
        <input type="checkbox" name="controla_stock" defaultChecked={p.controlaStock} />
        Llevo control de stock (si no, Nova no dirá cuántas unidades hay)
      </label>
      <label className="flex items-center gap-2 text-sm text-neutral-700">
        <input type="checkbox" name="agenda" defaultChecked={p.agenda} />
        Permitir que los clientes agenden visitas y recojos (usa su horario; usted confirma cada cita en el panel)
      </label>
    </Formulario>
  );
}

export function FormHorario({ horario }: { horario: Horario }) {
  return (
    <Formulario accion={guardarHorario}>
      <div className="space-y-2">
        {DIAS.map((d) => {
          const t = horario[d] ?? [];
          return (
            <div key={d} className="grid grid-cols-[90px_1fr] items-center gap-2 text-sm sm:grid-cols-[90px_auto_1fr]">
              <span className="font-medium text-neutral-700">{NOMBRE_DIA[d]}</span>
              <label className="flex items-center gap-1 text-xs text-neutral-600"><input type="checkbox" name={`${d}_cerrado`} defaultChecked={t.length === 0} /> Cerrado</label>
              <div className="col-span-2 flex flex-wrap items-center gap-1 sm:col-span-1">
                <input type="time" name={`${d}_d1`} defaultValue={t[0]?.desde ?? ""} className="rounded border border-neutral-300 px-2 py-1 text-neutral-900" />
                <span>a</span>
                <input type="time" name={`${d}_h1`} defaultValue={t[0]?.hasta ?? ""} className="rounded border border-neutral-300 px-2 py-1 text-neutral-900" />
                <span className="px-1 text-neutral-400">y</span>
                <input type="time" name={`${d}_d2`} defaultValue={t[1]?.desde ?? ""} className="rounded border border-neutral-300 px-2 py-1 text-neutral-900" />
                <span>a</span>
                <input type="time" name={`${d}_h2`} defaultValue={t[1]?.hasta ?? ""} className="rounded border border-neutral-300 px-2 py-1 text-neutral-900" />
              </div>
            </div>
          );
        })}
      </div>
      <p className="text-xs text-neutral-500">El segundo turno es opcional (por ejemplo, si cierra al mediodía).</p>
    </Formulario>
  );
}

export function FormUbicacion(p: { direccion: string; link: string; lat: number | null; lng: number | null }) {
  const lat = useRef<HTMLInputElement>(null);
  const lng = useRef<HTMLInputElement>(null);
  const usarMiUbicacion = () => {
    if (!navigator.geolocation) return alert("Su navegador no permite obtener la ubicación.");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (lat.current) lat.current.value = pos.coords.latitude.toFixed(6);
        if (lng.current) lng.current.value = pos.coords.longitude.toFixed(6);
      },
      () => alert("No pudimos obtener su ubicación. Pegue un enlace de Google Maps o escriba la dirección."),
    );
  };
  return (
    <Formulario accion={guardarUbicacion}>
      <div><label className={etiqueta}>Dirección</label><input name="direccion" defaultValue={p.direccion} placeholder="Av. Comercio #123, esquina Sucre" className={campo} /></div>
      <div>
        <label className={etiqueta}>Enlace de Google Maps (opcional)</label>
        <input name="link" defaultValue={p.link} placeholder="https://maps.app.goo.gl/..." className={campo} />
        <p className="mt-1 text-xs text-neutral-500">En Google Maps: Compartir → Copiar enlace. Así Nova puede mandar el mapa a sus clientes.</p>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div><label className={etiqueta}>Latitud</label><input ref={lat} name="lat" defaultValue={p.lat ?? ""} placeholder="-17.783327" className={campo} /></div>
        <div><label className={etiqueta}>Longitud</label><input ref={lng} name="lng" defaultValue={p.lng ?? ""} placeholder="-63.182140" className={campo} /></div>
      </div>
      <button type="button" onClick={usarMiUbicacion} className="rounded border border-[#075e54] px-3 py-1.5 text-sm text-[#075e54]">📍 Usar mi ubicación actual</button>
    </Formulario>
  );
}

export function FormPagos(p: { metodos: Array<{ tipo: string; nombre: string; detalle: string }>; destinatarios: string }) {
  return (
    <Formulario accion={guardarPagos}>
      {[0, 1, 2].map((i) => (
        <div key={i} className="grid gap-2 rounded border border-neutral-200 p-3 sm:grid-cols-[130px_1fr]">
          <select name={`pago${i}_tipo`} defaultValue={p.metodos[i]?.tipo ?? "qr"} className={campo}>
            <option value="qr">QR</option><option value="transferencia">Transferencia</option><option value="efectivo">Efectivo</option><option value="tarjeta">Tarjeta</option><option value="otro">Otro</option>
          </select>
          <input name={`pago${i}_nombre`} defaultValue={p.metodos[i]?.nombre ?? ""} placeholder={i === 0 ? "Ej.: Pago con QR" : "Nombre (opcional)"} className={campo} />
          <textarea name={`pago${i}_detalle`} defaultValue={p.metodos[i]?.detalle ?? ""} rows={2} placeholder="Datos para pagar: banco, cuenta, titular, NIT…" className={`${campo} sm:col-span-2`} />
        </div>
      ))}
      <div>
        <label className={etiqueta}>Los pagos llegan a nombre de (separe varios con coma)</label>
        <input name="destinatarios" defaultValue={p.destinatarios} placeholder="Mi Negocio S.R.L., Juan Pérez" className={campo} />
        <p className="mt-1 text-xs text-neutral-500">Se usa para revisar que el comprobante del cliente sea para usted.</p>
      </div>
    </Formulario>
  );
}

export function FormEnvios(p: { delivery: boolean; zonas: Array<{ nombre: string; costo: number }> }) {
  return (
    <Formulario accion={guardarEnvios}>
      <label className="flex items-center gap-2 text-sm text-neutral-700"><input type="checkbox" name="delivery" defaultChecked={p.delivery} /> Hago entregas a domicilio (delivery)</label>
      <div className="space-y-2">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="grid grid-cols-[1fr_120px] gap-2">
            <input name={`zona${i}_nombre`} defaultValue={p.zonas[i]?.nombre ?? ""} placeholder={i === 0 ? "Zona (ej. Centro)" : "Otra zona (opcional)"} className={campo} />
            <input name={`zona${i}_costo`} defaultValue={p.zonas[i]?.costo ?? ""} placeholder="Costo Bs" inputMode="decimal" className={campo} />
          </div>
        ))}
      </div>
      <p className="text-xs text-neutral-500">Si no hace delivery, deje la casilla vacía: Nova solo ofrecerá recojo en tienda.</p>
    </Formulario>
  );
}

export function FormSubirCatalogo() {
  return (
    <Formulario accion={subirCatalogo} boton="Subir y leer el archivo">
      <div>
        <label className={etiqueta}>Su lista de productos (Excel .xlsx, CSV o PDF)</label>
        <input type="file" name="archivo" accept=".xlsx,.csv,.pdf,.txt" required className="block w-full text-sm text-neutral-700 file:mr-3 file:rounded file:border-0 file:bg-neutral-200 file:px-3 file:py-2" />
        <p className="mt-1 text-xs text-neutral-500">
          Una fila por producto, con títulos como <em>Producto, Precio, Stock, Categoría</em>. ¿No sabe cómo armarlo?{" "}
          <a href="/plantilla-catalogo.csv" download className="text-[#075e54] underline">Descargue la plantilla</a>.
          Lo que suba se muestra abajo para que lo revise: nada llega a sus clientes hasta que pulse Publicar.
        </p>
      </div>
    </Formulario>
  );
}

const AVISOS: Record<string, string> = {
  sin_precio: "Falta el precio",
  precio_ilegible: "Precio no legible",
  precio_cero: "Precio en 0",
  duplicado: "Repetido en el archivo",
  stock_ilegible: "Stock no legible",
};

type FilaBorrador = { id: number; nombre: string; categoria: string; precioBs: number | null; stock: number | null; avisos: string[] };

export function TablaBorrador({ filas, total }: { filas: FilaBorrador[]; total: number }) {
  const [estado, enviar, pendiente] = useActionState(guardarBorradorAccion, null);
  return (
    <form action={enviar} className="space-y-3">
      <input type="hidden" name="ids" value={filas.map((f) => f.id).join(",")} />
      <div className="overflow-x-auto rounded border border-neutral-200">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead className="bg-neutral-100 text-xs text-neutral-600">
            <tr><th className="p-2">Producto</th><th className="p-2">Categoría</th><th className="p-2">Precio Bs</th><th className="p-2">Stock</th><th className="p-2">Quitar</th></tr>
          </thead>
          <tbody>
            {filas.map((f) => (
              <tr key={f.id} className={`border-t ${f.avisos.length ? "bg-amber-50" : ""}`}>
                <td className="p-1.5">
                  <input name={`n_${f.id}`} defaultValue={f.nombre} className="w-full rounded border border-neutral-300 px-2 py-1 text-neutral-900" />
                  {f.avisos.length > 0 && <span className="mt-0.5 block text-[11px] text-amber-800">⚠ {f.avisos.map((a) => AVISOS[a] ?? a).join(" · ")}</span>}
                </td>
                <td className="p-1.5"><input name={`c_${f.id}`} defaultValue={f.categoria} className="w-full rounded border border-neutral-300 px-2 py-1 text-neutral-900" /></td>
                <td className="p-1.5"><input name={`p_${f.id}`} defaultValue={f.precioBs ?? ""} inputMode="decimal" className="w-24 rounded border border-neutral-300 px-2 py-1 text-neutral-900" /></td>
                <td className="p-1.5"><input name={`s_${f.id}`} defaultValue={f.stock ?? ""} inputMode="numeric" className="w-20 rounded border border-neutral-300 px-2 py-1 text-neutral-900" /></td>
                <td className="p-1.5 text-center"><input type="checkbox" name={`d_${f.id}`} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {total > filas.length && <p className="text-xs text-neutral-500">Mostrando {filas.length} de {total}. Al publicar se incluyen todos los que tengan precio.</p>}
      {estado?.error && <p className="rounded bg-red-50 p-2 text-sm text-red-700">{estado.error}</p>}
      {estado?.ok && <p className="rounded bg-emerald-50 p-2 text-sm text-emerald-800">✔ {estado.ok}</p>}
      <button disabled={pendiente} className="rounded border border-neutral-400 px-4 py-2 text-sm disabled:opacity-50">{pendiente ? "Guardando…" : "Guardar correcciones"}</button>
    </form>
  );
}

export function BotonesCatalogo({ pendientes }: { pendientes: number }) {
  const [pub, publicar, publicando] = useActionState(publicarCatalogo, null);
  const [, descartar] = useActionState(descartarBorrador, null);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <form action={publicar}>
          <button disabled={publicando || pendientes === 0} className="rounded bg-[#075e54] px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
            {publicando ? "Publicando…" : `Publicar ${pendientes} producto${pendientes === 1 ? "" : "s"}`}
          </button>
        </form>
        <form action={descartar}><button className="rounded border border-red-300 px-4 py-2 text-sm text-red-700">Descartar borrador</button></form>
      </div>
      {pub?.error && <p className="rounded bg-red-50 p-2 text-sm text-red-700">{pub.error}</p>}
      {pub?.ok && <p className="rounded bg-emerald-50 p-2 text-sm text-emerald-800">✔ {pub.ok}</p>}
    </div>
  );
}

export function FormConocimiento() {
  return (
    <Formulario accion={agregarConocimiento} boton="Guardar para revisar">
      <div><label className={etiqueta}>Título</label><input name="titulo" required maxLength={80} placeholder="Garantías y devoluciones" className={campo} /></div>
      <div>
        <label className={etiqueta}>Texto (políticas, garantías, devoluciones, preguntas frecuentes…)</label>
        <textarea name="texto" rows={6} placeholder="Ej.: Aceptamos devoluciones dentro de los 7 días con el producto sin uso y su comprobante…" className={campo} />
      </div>
      <div>
        <label className={etiqueta}>o suba un PDF con texto</label>
        <input type="file" name="archivo" accept=".pdf" className="block w-full text-sm text-neutral-700 file:mr-3 file:rounded file:border-0 file:bg-neutral-200 file:px-3 file:py-2" />
        <p className="mt-1 text-xs text-neutral-500">Nova solo afirmará lo que escriba aquí: si algo no figura, dirá que una persona se lo confirmará. Escriba los plazos y condiciones tal cual los quiere.</p>
      </div>
    </Formulario>
  );
}

export function FormEquipo() {
  return (
    <Formulario accion={agregarEquipo} boton="Agregar a mi equipo">
      <div className="grid gap-3 sm:grid-cols-3">
        <div><label className={etiqueta}>Nombre</label><input name="nombre" required className={campo} /></div>
        <div><label className={etiqueta}>Correo</label><input name="email" type="email" required className={campo} /></div>
        <div><label className={etiqueta}>Clave (mínimo 10 caracteres)</label><input name="clave" type="password" minLength={10} required className={campo} autoComplete="new-password" /></div>
      </div>
      <p className="text-xs text-neutral-500">Un vendedor atiende los casos que Nova le pasa y confirma citas. NO aprueba pagos ni cambia la configuración: eso es solo suyo.</p>
    </Formulario>
  );
}
