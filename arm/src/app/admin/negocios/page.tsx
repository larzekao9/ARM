import Link from "next/link";
import { Suspense } from "react";
import { cargarNegociosAdmin } from "@/controllers/admin/datos";
import { exigirAdmin } from "@/controllers/admin/sesion";
import { FormCrearNegocio } from "@/views/admin/formularios";
import { MarcoAdmin } from "@/views/admin/marco";

export const metadata = { title: "Negocios · Administración" };

export default function NegociosAdmin({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; estado?: string; pagina?: string }>;
}) {
  return (
    <Suspense fallback={<p className="p-6 text-sm">Cargando negocios…</p>}>
      <Contenido searchParams={searchParams} />
    </Suspense>
  );
}

const ETIQUETA_CANAL: Record<string, string> = {
  sin_conectar: "Sin conectar",
  conectando: "Conectando",
  conectado: "Conectado",
  con_falla: "Con falla",
  desconectado: "Desconectado",
};

async function Contenido({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; estado?: string; pagina?: string }>;
}) {
  const sp = await searchParams;
  const q = sp.q ?? "";
  const estado = sp.estado ?? "";
  const pagina = Number(sp.pagina ?? "1") || 1;
  const admin = await exigirAdmin();
  const data = await cargarNegociosAdmin({ q, estado, pagina });

  return (
    <MarcoAdmin
      activa="negocios"
      admin={admin}
      titulo="Negocios"
      subtitulo={`${data.total} negocio(s) encontrado(s).`}
    >
      <div className="space-y-5">
        <FormCrearNegocio planes={data.planes} />

        <form method="get" className="flex flex-wrap gap-2 rounded-2xl border border-[var(--arm-border)] bg-white p-4">
          <label className="sr-only" htmlFor="q-negocios">
            Buscar negocio
          </label>
          <input
            id="q-negocios"
            name="q"
            defaultValue={q}
            placeholder="Buscar por nombre…"
            className="min-h-11 flex-1 rounded-lg border border-[var(--arm-control)] px-3 text-base"
          />
          <label className="sr-only" htmlFor="estado-negocios">
            Filtrar por estado
          </label>
          <select
            id="estado-negocios"
            name="estado"
            defaultValue={estado}
            className="min-h-11 rounded-lg border border-[var(--arm-control)] bg-white px-3 text-sm"
          >
            <option value="">Todos los estados</option>
            <option value="activo">Activos</option>
            <option value="prueba">En prueba</option>
            <option value="suspendido">Suspendidos</option>
          </select>
          <button
            type="submit"
            className="min-h-11 cursor-pointer rounded-xl bg-slate-900 px-4 text-sm font-semibold text-white"
          >
            Filtrar
          </button>
        </form>

        {!data.novaDisponible && (
          <p className="text-xs text-[var(--arm-muted)]">
            Sin datos del agente ahora; los campos de WhatsApp y conversaciones se muestran sin valor.
          </p>
        )}

        {/* Vista de tarjetas en celular */}
        <div className="space-y-3 md:hidden">
          {data.filas.map((f) => (
            <Link
              key={f.tenantId}
              href={`/admin/negocios/${f.tenantId}`}
              className="block rounded-2xl border border-[var(--arm-border)] bg-white p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold break-words">{f.nombre}</span>
                <span className="rounded-full bg-[var(--arm-bg)] px-2.5 py-0.5 text-xs font-medium">
                  {f.servicio}
                </span>
              </div>
              <p className="mt-1 text-xs text-[var(--arm-muted)]">
                Plan: {f.planNombre} · WhatsApp: {f.canalEstado ? (ETIQUETA_CANAL[f.canalEstado] ?? f.canalEstado) : "Sin datos"} · Conversaciones:{" "}
                {f.conversacionesMes === null ? "—" : `${f.conversacionesMes}/${f.maxConversaciones}`}
              </p>
              <p className="mt-1 text-xs text-[var(--arm-muted)]">Vence: {f.venceEn ?? "Sin vencimiento"}</p>
            </Link>
          ))}
        </div>

        {/* Tabla en escritorio */}
        <div className="hidden overflow-x-auto rounded-2xl border border-[var(--arm-border)] bg-white md:block">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-[var(--arm-border)] bg-[var(--arm-bg)] text-xs text-[var(--arm-muted)]">
              <tr>
                <th className="px-4 py-3">Negocio</th>
                <th className="px-4 py-3">Plan</th>
                <th className="px-4 py-3">Estado</th>
                <th className="px-4 py-3">WhatsApp</th>
                <th className="px-4 py-3">Conversaciones</th>
                <th className="px-4 py-3">Vence</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--arm-border)]">
              {data.filas.map((f) => (
                <tr key={f.tenantId} className="hover:bg-[var(--arm-bg)]/60">
                  <td className="px-4 py-3 font-medium">
                    <Link href={`/admin/negocios/${f.tenantId}`} className="text-[var(--arm-brand)] underline">
                      {f.nombre}
                    </Link>
                  </td>
                  <td className="px-4 py-3">{f.planNombre}</td>
                  <td className="px-4 py-3">{f.servicio}</td>
                  <td className="px-4 py-3">{f.canalEstado ? (ETIQUETA_CANAL[f.canalEstado] ?? f.canalEstado) : "—"}</td>
                  <td className="px-4 py-3">
                    {f.conversacionesMes === null ? "—" : `${f.conversacionesMes} / ${f.maxConversaciones}`}
                  </td>
                  <td className="px-4 py-3">{f.venceEn ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {data.totalPaginas > 1 && (
          <div className="flex items-center justify-between text-sm">
            <span>
              Página {data.pagina} de {data.totalPaginas}
            </span>
            <div className="flex gap-2">
              {data.pagina > 1 && (
                <Link
                  href={`/admin/negocios?q=${encodeURIComponent(q)}&estado=${encodeURIComponent(estado)}&pagina=${data.pagina - 1}`}
                  className="inline-flex min-h-11 items-center rounded-lg border border-[var(--arm-control)] bg-white px-3"
                >
                  Anterior
                </Link>
              )}
              {data.pagina < data.totalPaginas && (
                <Link
                  href={`/admin/negocios?q=${encodeURIComponent(q)}&estado=${encodeURIComponent(estado)}&pagina=${data.pagina + 1}`}
                  className="inline-flex min-h-11 items-center rounded-lg border border-[var(--arm-control)] bg-white px-3"
                >
                  Siguiente
                </Link>
              )}
            </div>
          </div>
        )}
      </div>
    </MarcoAdmin>
  );
}
