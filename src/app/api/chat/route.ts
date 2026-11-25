import { getHistorial, postChat } from "./manejador";

/** Chat PÚBLICO de la demo (ferretería de ejemplo). Los negocios reales se prueban en /probar, con sesión. */
const TENANT_DEMO = "demo";

export const POST = (req: Request) => postChat(req, TENANT_DEMO);
export const GET = (req: Request) => getHistorial(req, TENANT_DEMO);
