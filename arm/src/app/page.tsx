import Link from "next/link";
import { PLANES } from "@/models/cuentas";

export const metadata = { title: "ARM + Nova · Gestión comercial y ventas por WhatsApp" };

const PILARES = [
  [
    "1",
    "Catálogo e inventario bajo llave",
    "Suba su lista en Excel, CSV o PDF o cargue ítems sueltos. El ARM calcula montos, reserva stock y registra cada movimiento en kardex.",
  ],
  [
    "2",
    "Nova atiende y cotiza 24/7",
    "Su agente responde con stock y tarifas reales, arma el pedido, gestiona solicitudes de devolución o cancelación y recibe comprobantes.",
  ],
  [
    "3",
    "Usted decide lo delicado",
    "Nova jamás confirma un pago, regala descuentos ni altera precios. Cada comprobante, reembolso o envío externo pasa por su aprobación.",
  ],
  [
    "4",
    "Despacho y postventa trazables",
    "Tres carriles claros por pedido (Pedido, Pago y Envío), guías de transportista, alertas de reposición y métricas al día.",
  ],
];

export default function Inicio() {
  const demoUrl = process.env.NOVA_PUBLIC_URL
    ? `${process.env.NOVA_PUBLIC_URL.replace(/\/+$/, "")}/demo`
    : null;

  return (
    <div className="min-h-dvh bg-[var(--arm-bg)] text-[#111917]">
      <header className="border-b border-[var(--arm-border)] bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-2.5">
            <span className="rounded-md bg-[#0b5d4b] px-2.5 py-1 font-mono text-xs font-semibold tracking-tight text-white">
              ARM
            </span>
            <span className="text-base font-semibold tracking-tight text-[#111917]">+ Agente Nova</span>
          </div>
          <nav className="flex items-center gap-3 text-sm">
            {demoUrl && (
              <a href={demoUrl} className="font-medium text-[#2c3834] hover:text-[#0b5d4b]">
                Probar demo pública
              </a>
            )}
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
            Centro operativo ARM + Atención automatizada Nova
          </p>
          <h1 className="mt-5 text-3xl font-bold tracking-tight text-[#111917] sm:text-5xl sm:leading-[1.12]">
            Atienda clientes por chat sin perder el control de su caja ni su inventario.
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-base leading-relaxed text-[var(--arm-muted)] sm:text-lg">
            Nova asesora con su catálogo real, cotiza envíos exactos y recibe comprobantes.{" "}
            <strong className="font-semibold text-[#111917]">Usted aprueba los pagos, despacha y decide devoluciones</strong> desde un mostrador claro.
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Link
              href="/registro"
              className="min-h-11 inline-flex items-center rounded-xl bg-[#0b5d4b] px-6 py-3 text-sm font-medium text-white hover:bg-[#084739]"
            >
              Configurar mi negocio gratis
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
            Separación estricta entre atención automática y decisiones de negocio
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
              Entorno demostrativo: la suscripción es simulada y no requiere tarjeta.
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            {(Object.entries(PLANES) as [keyof typeof PLANES, (typeof PLANES)[keyof typeof PLANES]][]).map(([id, p]) => (
              <div key={id} className="flex flex-col rounded-2xl border border-[var(--arm-border)] bg-white p-6">
                <h3 className="text-base font-semibold text-[#111917]">{p.nombre}</h3>
                <p className="mt-1 text-sm font-semibold text-[#0b5d4b]">{p.precio}</p>
                <ul className="mt-4 flex-1 space-y-2 text-xs text-[#2c3834]">
                  {p.incluye.map((i) => (
                    <li key={i} className="flex items-start gap-2">
                      <span className="mt-0.5 text-[#0b5d4b]">•</span>
                      <span>{i}</span>
                    </li>
                  ))}
                </ul>
                <Link
                  href={`/registro?plan=${id}`}
                  className="mt-6 rounded-xl border border-[#0b5d4b] px-4 py-2.5 text-center text-xs font-semibold text-[#0b5d4b] transition-colors hover:bg-[#e6f3ef]"
                >
                  Empezar con {p.nombre}
                </Link>
              </div>
            ))}
          </div>
        </section>
      </main>

      <footer className="border-t border-[var(--arm-border)] bg-white py-6 text-center text-xs text-[var(--arm-muted)]">
        ARM · Sistema operativo comercial para atención con IA · Bolivia
      </footer>
    </div>
  );
}
