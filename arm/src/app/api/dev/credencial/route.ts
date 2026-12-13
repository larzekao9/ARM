import { emitirCredencial } from "@/controllers/dev-simulador";

/** Solo desarrollo: emite una clave de API para el negocio elegido en el simulador de chat. */
export async function POST(req: Request) {
  return emitirCredencial(req);
}
