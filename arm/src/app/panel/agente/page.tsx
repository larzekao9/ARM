import { Suspense } from "react";
import { leerConfiguracion } from "@/models/negocio";
import { leerAgenteConfig, leerPlan, leerSuscripcion } from "@/models/plataforma";
import { productosActivosCatalogo } from "@/controllers/consultas";
import { puedeEscribir } from "@/controllers/permisos";
import { estadoPantallaAgente } from "@/casos-de-uso/mi-agente";
import { estadoNegocioNova } from "@/services/plataforma-nova";
import { VistaMiAgente } from "@/views/panel/mi-agente";
import { MarcoPanel, sesionConPermiso } from "@/views/panel/ui";

export const metadata = { title: "Mi agente · ARM" };

export default function PaginaMiAgente({
  searchParams,
}: {
  searchParams: Promise<{ whatsapp?: string }>;
}) {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-[var(--arm-muted)]">Cargando su agente…</p>}>
      <Contenido searchParams={searchParams} />
    </Suspense>
  );
}

async function Contenido({ searchParams }: { searchParams: Promise<{ whatsapp?: string }> }) {
  const sp = await searchParams;
  // Nunca leer `phone_number_id` de la dirección: solo vale el aviso firmado de Kapso (6.2).
  const regresoMeta = sp.whatsapp === "listo";
  const s = await sesionConPermiso("agente");
  const [sus, ag, conf, productos, estadoNova] = await Promise.all([
    leerSuscripcion(s.tenantId),
    leerAgenteConfig(s.tenantId),
    leerConfiguracion(s.tenantId),
    productosActivosCatalogo(s.tenantId),
    estadoNegocioNova(s.tenantId),
  ]);
  const plan = await leerPlan(sus.planId);
  const visibles = productos.filter((p) => p.visibleClientes).length;
  const tieneHorario = Boolean(
    conf?.horario && Object.values(conf.horario).some((d) => Array.isArray(d) && d.length > 0),
  );
  const canalEstado = estadoNova.ok ? estadoNova.datos.canal.estado : "desconocido";
  const numeroVisible = estadoNova.ok ? estadoNova.datos.canal.numero_visible : null;

  const estadoInicial = estadoPantallaAgente({
    servicio: sus.servicio,
    productosVisibles: visibles,
    canalEstado,
    agenteEncendido: sus.agenteEncendido,
    agenteNombre: ag.nombre,
    numeroVisible,
  });

  const soporteWhatsapp = (process.env.SOPORTE_WHATSAPP ?? "").replace(/\D/g, "");

  return (
    <MarcoPanel
      activa="agente"
      sesion={s}
      titulo="Mi agente"
      subtitulo="Configure cómo responde su asistente de WhatsApp y pruébelo antes de encenderlo."
    >
      <VistaMiAgente
        estadoInicial={estadoInicial}
        agenteInicial={{
          nombre: ag.nombre,
          trato: ag.trato,
          atiende: ag.atiende,
          indicaciones: ag.indicaciones,
        }}
        probado={Boolean(ag.probadoEn)}
        tieneHorario={tieneHorario}
        conversacionesMes={estadoNova.ok ? estadoNova.datos.conversaciones_mes : null}
        maxConversaciones={plan?.maxConversaciones ?? 0}
        soporteWhatsapp={soporteWhatsapp}
        regresoMeta={regresoMeta}
        soloLectura={!puedeEscribir(s.rol)}
        ultimaHoraEstado={estadoNova.ok ? new Date().toISOString() : null}
      />
    </MarcoPanel>
  );
}
