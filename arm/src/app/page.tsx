import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { listarPlanes } from "@/models/plataforma";

export const metadata = { title: "ARM · Gestión comercial para su negocio" };

const PILARES = [
  [
    "1",
    "Catálogo e inventario bajo llave",
    "Cargue sus productos en el catálogo. El ARM calcula montos, reserva stock y registra cada movimiento en kardex.",
  ],
  [
    "2",
    "Pedidos y cobros verificados",
    "Arme pedidos con stock y precios reales, reciba comprobantes de pago y gestione solicitudes de devolución o cancelación desde un solo panel.",
  ],
  [
    "3",
    "Usted decide lo delicado",
    "Ningún pago se confirma solo y ningún precio cambia sin usted. Cada comprobante, reembolso o envío externo pasa por su aprobación.",
  ],
  [
    "4",
    "Despacho y postventa trazables",
    "Tres carriles claros por pedido (Pedido, Pago y Envío), guías de transportista, alertas de reposición y métricas al día.",
  ],
];

async function PlanesSeccion() {
  await connection(); // precios vigentes, no los de la compilación
  const planes = await listarPlanes(true);
  return (
    <div className="grid gap-4 sm:grid-cols-3">
      {planes.map((p) => (
        <div key={p.id} className="flex flex-col rounded-2xl border border-[var(--arm-border)] bg-white p-6">
          <h3 className="text-base font-semibold text-[#111917]">{p.nombre}</h3>
          <p className="mt-1 text-sm font-semibold text-[#0b5d4b]">
            {p.precioBs === 0 ? "Gratis (14 días)" : `Bs ${p.precioBs} / mes`}
          </p>
          <ul className="mt-4 flex-1 space-y-2 text-xs text-[#2c3834]">
            <li className="flex items-start gap-2">
              <span className="mt-0.5 text-[#0b5d4b]">•</span>
              <span>Hasta {p.maxProductos.toLocaleString("es-BO")} productos</span>
            </li>
            <li className="flex items-start gap-2">
              <span className="mt-0.5 text-[#0b5d4b]">•</span>
              <span>Hasta {p.maxConversaciones.toLocaleString("es-BO")} conversaciones al mes</span>
            </li>
          </ul>
          <Link
            href="/registro"
            className="mt-6 rounded-xl border border-[#0b5d4b] px-4 py-2.5 text-center text-xs font-semibold text-[#0b5d4b] transition-colors hover:bg-[#e6f3ef]"
          >
            Empezar prueba gratis
          </Link>
        </div>
      ))}
    </div>
  );
}

export default function Inicio() {
  return (
    <div className="min-h-dvh bg-[var(--arm-bg)] text-[#111917]">
      <header className="border-b border-[var(--arm-border)] bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-2.5">
            <span className="rounded-md bg-[#0b5d4b] px-2.5 py-1 font-mono text-xs font-semibold tracking-tight text-white">
              ARM
            </span>
            <span className="text-base font-semibold tracking-tight text-[#111917]">Gestión comercial</span>
          </div>
          <nav className="flex items-center gap-3 text-sm">
            <Link
              href="/panel/login"
              className="rounded-lg border border-[var(--arm-border)] bg-white px-3.5 py-2 font-medium text-[#111917] hover:bg-[#f2f5f3]"
            >
              Entrar al panel
            </Link>
            <Link
              href="/registro"
              className="hidden rounded-lg bg-[#0b5d4b] px-4 py-2 font-medium text-white hover:bg-[#084739] sm:inline-block"
            >
              Crear cuenta
            </Link>
          </nav>
        </div>
      </header>

      <main>
        <section className="mx-auto max-w-4xl px-6 py-16 text-center sm:py-20">
          <p className="mx-auto inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3.5 py-1 text-xs font-medium text-emerald-900">
            Centro operativo ARM
          </p>
          <h1 className="mt-5 text-3xl font-bold tracking-tight text-[#111917] sm:text-5xl sm:leading-[1.12]">
            Maneje sus ventas sin perder el control de su caja ni su inventario.
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-base leading-relaxed text-[var(--arm-muted)] sm:text-lg">
            Catálogo real, envíos cotizados y comprobantes verificados.{" "}
            <strong className="font-semibold text-[#111917]">Usted aprueba los pagos, despacha y decide devoluciones</strong> desde un mostrador claro.
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Link
              href="/registro"
              className="min-h-11 inline-flex items-center rounded-xl bg-[#0b5d4b] px-6 py-3 text-sm font-medium text-white hover:bg-[#084739]"
            >
              Crear mi negocio gratis
            </Link>
            <Link
              href="/panel/login"
              className="min-h-11 inline-flex items-center rounded-xl border border-[var(--arm-border)] bg-white px-6 py-3 text-sm font-medium text-[#111917] hover:bg-[#f2f5f3]"
            >
              Ya tengo cuenta · Ir al panel
            </Link>
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-6 py-10">
          <h2 className="mb-6 text-center text-xl font-semibold tracking-tight text-[#111917]">
            Usted mantiene el control de lo importante
          </h2>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {PILARES.map(([n, t, d]) => (
              <div key={n} className="rounded-2xl border border-[var(--arm-border)] bg-white p-5">
                <div className="mb-3 flex h-7 w-7 items-center justify-center rounded-lg bg-[#e6f3ef] font-mono text-xs font-bold text-[#0b5d4b]">
                  {n}
                </div>
                <h3 className="text-sm font-semibold text-[#111917]">{t}</h3>
                <p className="mt-1.5 text-xs leading-relaxed text-[var(--arm-muted)]">{d}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="mx-auto max-w-5xl px-6 py-12">
          <div className="mb-6 text-center">
            <h2 className="text-xl font-semibold tracking-tight text-[#111917]">Planes disponibles</h2>
            <p className="mt-1 text-xs text-[var(--arm-muted)]">
              Empiece gratis por 14 días y elija su plan cuando esté listo.
            </p>
          </div>
          <Suspense fallback={<p className="text-center text-sm text-[var(--arm-muted)]">Cargando planes…</p>}>
            <PlanesSeccion />
          </Suspense>
        </section>
      </main>

      <footer className="border-t border-[var(--arm-border)] bg-white py-6 text-center text-xs text-[var(--arm-muted)]">
        ARM · Sistema operativo comercial · Bolivia
      </footer>
    </div>
  );
}
