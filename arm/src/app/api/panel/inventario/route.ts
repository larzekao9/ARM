import { generarExcel } from "@/casos-de-uso/excel-inventario";
import { puede } from "@/controllers/permisos";
import { sesionActual } from "@/controllers/sesion";

/** Descarga del inventario en Excel (`?plantilla=1` para el formato vacío). Solo el propio negocio. */
export async function GET(req: Request) {
  const sesion = await sesionActual();
  if (!sesion) return new Response("No autorizado", { status: 401 });
  if (!puede(sesion.rol, "inventario")) return new Response("No permitido para su rol", { status: 403 });
  const plantilla = new URL(req.url).searchParams.get("plantilla") === "1";
  const bytes = await generarExcel(sesion.tenantId, { plantilla });
  const nombre = plantilla ? "plantilla-productos.xlsx" : `inventario-${new Date().toISOString().slice(0, 10)}.xlsx`;
  return new Response(new Uint8Array(bytes), {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="${nombre}"`,
      "cache-control": "private, no-store",
    },
  });
}
