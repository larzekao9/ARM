import { getHistorial, postChat } from "../../api/chat/manejador";

/** Chat público de la demo para un cliente. El negocio lo fija el SERVIDOR (NOVA_DEMO_TENANT), nunca el navegador. */
export const POST = (req: Request) => {
  const t = process.env.NOVA_DEMO_TENANT;
  return t ? postChat(req, t, { conTraza: true }) : new Response("No disponible", { status: 404 });
};
export const GET = (req: Request) => {
  const t = process.env.NOVA_DEMO_TENANT;
  return t ? getHistorial(req, t) : new Response("No disponible", { status: 404 });
};
