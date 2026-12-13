import { listarNegocios } from "@/controllers/dev-simulador";

/** Solo desarrollo: lista los negocios para el selector del simulador de chat. */
export async function GET(req: Request) {
  return listarNegocios(req);
}
