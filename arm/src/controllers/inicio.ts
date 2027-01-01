import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "@/models/db";
import { leerConfiguracion } from "@/models/negocio";
import { leerSuscripcion } from "@/models/plataforma";
import { estadoNegocioNova } from "@/services/plataforma-nova";

export type PasoInicio = {
  clave: "productos" | "whatsapp" | "encender_agente" | "cobro" | "horario" | "direccion" | "tienda";
  titulo: string;
  hecho: boolean;
  necesario: boolean;
  href: string;
};

/**
 * Calcula la guía de inicio a partir de los datos reales del negocio (no de la columna `onboarding`).
 * Necesarios: un producto activo, una forma de cobro y el horario. Opcionales: dirección y tienda web.
 */
export async function cargarInicio(tenantId: string): Promise<{ pasos: PasoInicio[]; listo: boolean }> {
  const [conteoProd, conf, sus, estNova] = await Promise.all([
    db
      .select({ total: sql<number>`count(*)::int` })
      .from(schema.productos)
      .where(and(eq(schema.productos.tenantId, tenantId), eq(schema.productos.activo, true))),
    leerConfiguracion(tenantId),
    leerSuscripcion(tenantId),
    estadoNegocioNova(tenantId),
  ]);

  const tieneProductos = (conteoProd[0]?.total ?? 0) > 0;
  const tieneWhatsapp = estNova.ok && estNova.datos.canal.estado === "conectado";
  const agenteEncendido = sus.agenteEncendido;

  const tieneCobro = Boolean(
    conf &&
      (conf.pagos.efectivo ||
        (conf.pagos.qr &&
          (Boolean(conf.pagos.titular.trim()) ||
            Boolean(conf.pagos.cuenta.trim()) ||
            conf.pagos.tieneImagen))),
  );

  const tieneHorario = Boolean(
    conf?.horario && Object.values(conf.horario).some((turnos) => Array.isArray(turnos) && turnos.length > 0),
  );

  const tieneDireccion = Boolean(conf && (conf.ubicacion?.direccion?.trim() || conf.ciudad?.trim()));
  const tieneTienda = Boolean(conf && conf.tienda.activa && conf.tienda.slug?.trim());

  const pasos: PasoInicio[] = [
    {
      clave: "productos",
      titulo: "Agregar su primer producto",
      hecho: tieneProductos,
      necesario: true,
      href: "/panel/catalogo?nuevo=1#nuevo-producto",
    },
    {
      clave: "whatsapp",
      titulo: "Conecte su WhatsApp",
      hecho: tieneWhatsapp,
      necesario: false,
      href: "/panel/agente",
    },
    {
      clave: "encender_agente",
      titulo: "Encienda su agente",
      hecho: agenteEncendido,
      necesario: false,
      href: "/panel/agente",
    },
    {
      clave: "cobro",
      titulo: "Configurar cómo cobra (QR o efectivo)",
      hecho: tieneCobro,
      necesario: true,
      href: "/panel/configuracion#cobro",
    },
    {
      clave: "horario",
      titulo: "Definir su horario de atención",
      hecho: tieneHorario,
      necesario: true,
      href: "/panel/configuracion#horario",
    },
    {
      clave: "direccion",
      titulo: "Agregar dirección de la tienda (opcional)",
      hecho: tieneDireccion,
      necesario: false,
      href: "/panel/configuracion#direccion",
    },
    {
      clave: "tienda",
      titulo: "Encender su tienda web para compartir (opcional)",
      hecho: tieneTienda,
      necesario: false,
      href: "/panel/configuracion#tienda",
    },
  ];

  const listo = pasos.filter((p) => p.necesario).every((p) => p.hecho);
  return { pasos, listo };
}
