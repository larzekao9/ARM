import { comprobarSaludBase } from "@/controllers/salud";

export async function GET() {
  const ok = await comprobarSaludBase();
  return Response.json(
    { estado: ok ? "ok" : "caido" },
    { status: ok ? 200 : 503, headers: { "cache-control": "no-store" } },
  );
}
