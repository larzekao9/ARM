"use client";

import { CamposPaisMoneda } from "@/views/panel/pais-moneda";
import Link from "next/link";
import { useRef, useState, useTransition, type FormEvent } from "react";
import { unstable_rethrow } from "next/navigation";
import { registrar, type ResultadoRegistro } from "../../controllers/registro";

const campo =
  "mt-1 min-h-11 w-full rounded-lg border border-[var(--arm-border)] bg-white px-3.5 py-2 text-base sm:text-sm text-[#111917] focus:border-[#0b5d4b] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#FFB627]";

const ERROR_RED = "No se pudo confirmar. Revise su conexión e intente de nuevo.";

export default function Formulario({ planInicial: _planInicial }: { planInicial?: string }) {
  void _planInicial;
  const formRef = useRef<HTMLFormElement>(null);
  const [negocio, setNegocio] = useState("");
  const [rubro, setRubro] = useState("");
  const [nombre, setNombre] = useState("");
  const [email, setEmail] = useState("");
  const [clave, setClave] = useState("");
  const [verClave, setVerClave] = useState(false);
  const [sitioWeb, setSitioWeb] = useState("");

  const [estado, setEstado] = useState<ResultadoRegistro | null>(null);
  const [enviando, startTransition] = useTransition();

  const manejarSubmit = (e: FormEvent) => {
    e.preventDefault();
    setEstado(null);

    const elegido = new FormData(e.currentTarget as HTMLFormElement);
    const fd = new FormData();
    for (const k of ["pais", "moneda"]) fd.set(k, String(elegido.get(k) ?? ""));
    fd.set("negocio", negocio);
    fd.set("rubro", rubro);
    fd.set("nombre", nombre);
    fd.set("email", email);
    fd.set("clave", clave);
    fd.set("sitio_web", sitioWeb);

    startTransition(async () => {
      try {
        const res = await registrar(null, fd);
        if (res) {
          setEstado(res);
          if (res.campo && formRef.current) {
            formRef.current.querySelector<HTMLElement>(`[name="${CSS.escape(res.campo)}"]`)?.focus();
          }
        }
      } catch (err) {
        unstable_rethrow(err);
        setEstado({ error: ERROR_RED });
      }
    });
  };

  const errorDe = (c: ResultadoRegistro["campo"]) => (estado && estado.campo === c ? estado.error : null);

  return (
    <form ref={formRef} onSubmit={manejarSubmit} noValidate className="space-y-3.5">
      <div className="space-y-1">
        <label htmlFor="reg-negocio" className="block text-xs font-medium text-[#2c3834]">
          Nombre comercial de su negocio
        </label>
        <input
          id="reg-negocio"
          name="negocio"
          value={negocio}
          onChange={(e) => setNegocio(e.target.value)}
          placeholder="Ej. Ferretería El Clavo"
          required
          aria-invalid={Boolean(errorDe("negocio")) || undefined}
          aria-describedby={errorDe("negocio") ? "err-negocio" : undefined}
          className={campo}
        />
        {errorDe("negocio") && (
          <p id="err-negocio" role="alert" className="text-xs font-medium text-red-700">
            {errorDe("negocio")}
          </p>
        )}
      </div>

      <div className="space-y-1">
        <label htmlFor="reg-rubro" className="block text-xs font-medium text-[#2c3834]">
          Rubro o especialidad
        </label>
        <input
          id="reg-rubro"
          name="rubro"
          value={rubro}
          onChange={(e) => setRubro(e.target.value)}
          placeholder="Ej. Electrodomésticos, ferretería, farmacia…"
          required
          aria-invalid={Boolean(errorDe("rubro")) || undefined}
          aria-describedby={errorDe("rubro") ? "err-rubro" : undefined}
          className={campo}
        />
        {errorDe("rubro") && (
          <p id="err-rubro" role="alert" className="text-xs font-medium text-red-700">
            {errorDe("rubro")}
          </p>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <CamposPaisMoneda clase={campo} etiqueta="block space-y-1 text-xs font-medium text-[#2c3834]" />
      </div>

      <div className="space-y-1">
        <label htmlFor="reg-nombre" className="block text-xs font-medium text-[#2c3834]">
          Su nombre
        </label>
        <input
          id="reg-nombre"
          name="nombre"
          value={nombre}
          onChange={(e) => setNombre(e.target.value)}
          placeholder="Nombre y apellido"
          autoComplete="name"
          required
          aria-invalid={Boolean(errorDe("nombre")) || undefined}
          aria-describedby={errorDe("nombre") ? "err-nombre" : undefined}
          className={campo}
        />
        {errorDe("nombre") && (
          <p id="err-nombre" role="alert" className="text-xs font-medium text-red-700">
            {errorDe("nombre")}
          </p>
        )}
      </div>

      <div className="space-y-1">
        <label htmlFor="reg-email" className="block text-xs font-medium text-[#2c3834]">
          Correo de acceso
        </label>
        <input
          id="reg-email"
          name="email"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="usted@negocio.com"
          autoComplete="email"
          required
          aria-invalid={Boolean(errorDe("email")) || undefined}
          aria-describedby={errorDe("email") ? "err-email" : undefined}
          className={campo}
        />
        {errorDe("email") && (
          <p id="err-email" role="alert" className="text-xs font-medium text-red-700">
            {errorDe("email")}{" "}
            {estado?.cuentaExiste && (
              <Link href="/panel/login" className="font-semibold text-[#0b5d4b] underline">
                Iniciar sesión
              </Link>
            )}
          </p>
        )}
      </div>

      <div className="space-y-1">
        <label htmlFor="reg-clave" className="block text-xs font-medium text-[#2c3834]">
          Clave (mínimo 10 caracteres)
        </label>
        <div className="relative flex items-center gap-2">
          <input
            id="reg-clave"
            name="clave"
            type={verClave ? "text" : "password"}
            value={clave}
            onChange={(e) => setClave(e.target.value)}
            placeholder="Mínimo 10 caracteres"
            autoComplete="new-password"
            minLength={10}
            required
            aria-invalid={Boolean(errorDe("clave")) || undefined}
            aria-describedby={errorDe("clave") ? "err-clave" : undefined}
            className={campo}
          />
          <button
            type="button"
            onClick={() => setVerClave((v) => !v)}
            className="mt-1 min-h-11 shrink-0 cursor-pointer rounded-lg border border-[var(--arm-border)] bg-white px-3 text-xs font-medium text-[#2c3834] hover:bg-gray-50 focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#FFB627]"
          >
            {verClave ? "Ocultar" : "Mostrar clave"}
          </button>
        </div>
        {errorDe("clave") && (
          <p id="err-clave" role="alert" className="text-xs font-medium text-red-700">
            {errorDe("clave")}
          </p>
        )}
      </div>

      <p className="rounded-xl border border-[var(--arm-border)] bg-[var(--arm-bg)] px-3.5 py-2.5 text-xs text-[var(--arm-muted)]">
        Empieza con <strong>14 días de prueba gratis</strong>. Sin tarjeta.
      </p>

      {/* Campo trampa anti-bots: oculto para las personas. */}
      <input
        name="sitio_web"
        value={sitioWeb}
        onChange={(e) => setSitioWeb(e.target.value)}
        tabIndex={-1}
        autoComplete="off"
        aria-hidden="true"
        className="hidden"
      />

      {estado?.error && !estado.campo && (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-800">
          {estado.error}
        </p>
      )}

      <button
        type="submit"
        disabled={enviando}
        className="min-h-11 w-full cursor-pointer rounded-xl bg-[#0b5d4b] py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#084739] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#FFB627] disabled:cursor-not-allowed disabled:opacity-50"
      >
        {enviando ? "Creando su negocio…" : "Crear mi negocio y continuar"}
      </button>
    </form>
  );
}
