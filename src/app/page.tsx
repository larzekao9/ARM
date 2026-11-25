import Link from "next/link";
import { PLANES } from "@/panel/cuentas";

export const metadata = { title: "Nova · Su asistente de ventas por WhatsApp" };

const PASOS = [
  ["1", "Elija un plan", "Sin tarjeta por ahora: el pago es una simulación mientras probamos."],
  ["2", "Cuéntenos de su negocio", "Suba su catálogo (Excel, CSV o PDF), horario, ubicación y formas de pago. Una persona revisa todo antes de publicar."],
  ["3", "Pruebe a su agente", "Chatee con él como si fuera un cliente y corrija lo que haga falta."],
  ["4", "Atienda a sus clientes", "Nova responde, arma pedidos y recibe comprobantes. Usted aprueba los pagos."],
];

export default function Inicio() {
  return (
    <div className="min-h-screen bg-neutral-50 text-neutral-900">
      <header className="mx-auto flex max-w-5xl items-center justify-between p-6">
        <span className="text-xl font-bold text-[#075e54]">Nova</span>
        <nav className="flex gap-4 text-sm">
          <Link href="/chat" className="hover:underline">Ver demo</Link>
          <Link href="/panel/login" className="rounded bg-neutral-900 px-3 py-1.5 text-white">Entrar</Link>
        </nav>
      </header>

      <section className="mx-auto max-w-3xl px-6 py-12 text-center">
        <h1 className="text-4xl font-bold leading-tight">Un asistente que atiende y vende por WhatsApp, con su información.</h1>
        <p className="mt-4 text-lg text-neutral-600">
          Nova responde a sus clientes con su catálogo real, arma el pedido y recibe el comprobante de pago. <strong>Nunca confirma un pago:</strong> usted lo valida.
        </p>
        <Link href="/registro" className="mt-8 inline-block rounded-lg bg-[#075e54] px-6 py-3 font-medium text-white">Crear mi agente</Link>
      </section>

      <section className="mx-auto max-w-5xl px-6 py-10">
        <h2 className="mb-6 text-center text-2xl font-semibold">Cómo funciona</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {PASOS.map(([n, t, d]) => (
            <div key={n} className="rounded-xl bg-white p-5 shadow-sm">
              <div className="mb-2 flex h-8 w-8 items-center justify-center rounded-full bg-[#075e54] text-sm font-bold text-white">{n}</div>
              <h3 className="font-semibold">{t}</h3>
              <p className="mt-1 text-sm text-neutral-600">{d}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="mx-auto max-w-5xl px-6 py-10">
        <h2 className="mb-6 text-center text-2xl font-semibold">Planes</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          {(Object.entries(PLANES) as [keyof typeof PLANES, (typeof PLANES)[keyof typeof PLANES]][]).map(([id, p]) => (
            <div key={id} className="flex flex-col rounded-xl bg-white p-6 shadow-sm">
              <h3 className="text-lg font-semibold">{p.nombre}</h3>
              <p className="mt-1 text-sm font-medium text-[#075e54]">{p.precio}</p>
              <ul className="mt-4 flex-1 space-y-1 text-sm text-neutral-700">
                {p.incluye.map((i) => <li key={i}>✔ {i}</li>)}
              </ul>
              <Link href={`/registro?plan=${id}`} className="mt-5 rounded-lg border border-[#075e54] px-4 py-2 text-center text-sm font-medium text-[#075e54]">Elegir {p.nombre}</Link>
            </div>
          ))}
        </div>
        <p className="mt-4 text-center text-xs text-neutral-500">Los precios son de ejemplo y no se cobra nada: es una simulación de pago.</p>
      </section>

      <footer className="p-8 text-center text-xs text-neutral-500">Nova · versión de prueba</footer>
    </div>
  );
}
