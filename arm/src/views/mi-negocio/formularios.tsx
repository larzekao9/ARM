"use client";

import { useActionState, useRef, useState, type ReactNode } from "react";
import { DIAS, NOMBRE_DIA, type Horario } from "@/models/configuracion";
import type { EstiloAgente } from "@/models/negocio";
import { descartarBorrador, guardarBorradorAccion, guardarEnvios, guardarHorario, guardarNegocio, guardarEstilo, guardarPagos, guardarUbicacion, agregarConocimiento, publicarCatalogo, subirCatalogo, type Resultado } from "../../controllers/mi-negocio";

const campo = "w-full rounded border border-neutral-300 px-3 py-2 text-sm text-neutral-900";
const etiqueta = "mb-1 block text-xs font-medium text-neutral-600";

function Formulario({ accion, children, boton = "Guardar" }: { accion: (p: unknown, f: FormData) => Promise<Resultado>; children: ReactNode; boton?: string }) {
  const [estado, enviar, pendiente] = useActionState(accion, null);
  return (
    <form action={enviar} className="space-y-3">
      {children}
      {estado?.error && <p className="rounded bg-red-50 p-2 text-sm text-red-700">{estado.error}</p>}
      {estado?.ok && <p className="rounded bg-emerald-50 p-2 text-sm text-emerald-800">✔ {estado.ok}</p>}
      <button disabled={pendiente} className="rounded bg-[#075e54] px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
        {pendiente ? "Guardando…" : boton}
      </button>
    </form>
  );
}

export function FormNegocio(p: { nombre: string; rubro: string; ciudad: string; agente?: string; tono?: string; controlaStock: boolean; agenda: boolean }) {
  return (
    <Formulario accion={guardarNegocio}>
      <input type="hidden" name="agente" value={p.agente ?? "Nova"} />
      <input type="hidden" name="tono" value={p.tono ?? ""} />
      <div className="grid gap-3 sm:grid-cols-2">
        <div><label className={etiqueta}>Nombre del negocio</label><input name="nombre" defaultValue={p.nombre} required className={campo} /></div>
        <div><label className={etiqueta}>¿A qué se dedica?</label><input name="rubro" defaultValue={p.rubro} required className={campo} /></div>
        <div className="sm:col-span-2"><label className={etiqueta}>Ciudad</label><input name="ciudad" defaultValue={p.ciudad} className={campo} /></div>
      </div>
      <label className="flex items-center gap-2 text-sm text-neutral-700">
        <input type="checkbox" name="controla_stock" defaultChecked={p.controlaStock} />
        Llevo control de stock (si no, Nova no dirá cuántas unidades hay)
      </label>
      <label className="flex items-center gap-2 text-sm text-neutral-700">
        <input type="checkbox" name="agenda" defaultChecked={p.agenda} />
        Permitir que los clientes agenden visitas y recojos (usa su horario; usted confirma cada cita en el panel)
      </label>
    </Formulario>
  );
}

const PRESETS_ESTILO: Record<string, {
  titulo: string;
  badge: string;
  descripcion: string;
  tono: string;
  formalidad: "usted" | "tu";
  detalle: "conciso" | "detallado";
  emojis: "ninguno" | "moderado" | "frecuente";
  saludo: string;
  instrucciones_extra: string;
}> = {
  tecnico: {
    titulo: "Asesor Técnico (Electro & Tecnología)",
    badge: "Ideal Electrodomésticos",
    descripcion: "Formal, claro, enfocado en especificaciones técnicas reales (capacidad, potencia, 220V, marcas) y respaldo de garantía.",
    tono: "Asesor técnico y confiable en electrodomésticos y tecnología: formal, claro, enfocado en especificaciones técnicas reales (capacidad, potencia, voltaje 220V, garantía) y trato de usted impecable.",
    formalidad: "usted",
    detalle: "detallado",
    emojis: "moderado",
    saludo: "¡Hola! Bienvenido a ElectroHogar Santa Cruz 👋 ¿En qué electrodoméstico o equipo puedo asesorarle hoy?",
    instrucciones_extra: "Mencione siempre que los equipos cuentan con garantía real de fábrica y funcionan con 220 voltios.",
  },
  cercano: {
    titulo: "Cercano y Amigable",
    badge: "Cálido y empático",
    descripcion: "Lenguaje accesible, empático y servicial. Hace sentir cómodo al cliente manteniendo respeto.",
    tono: "Cercano, amable, servicial y empático. Respuestas cálidas con lenguaje sencillo y trato cordial.",
    formalidad: "usted",
    detalle: "conciso",
    emojis: "moderado",
    saludo: "¡Hola! Qué gusto saludarle 😊 ¿En qué podemos ayudarle hoy?",
    instrucciones_extra: "Sé muy cordial y servicial en todo momento.",
  },
  formal: {
    titulo: "Corporativo y Ejecutivo",
    badge: "Sobrio y formal",
    descripcion: "Trato formal de usted impecable, sobrio, sin emojis, enfocado en resolver consultas con máxima seriedad.",
    tono: "Formal, sobrio, altamente profesional y respetuoso. Trato estricto de usted, respuestas precisas y ejecutivas.",
    formalidad: "usted",
    detalle: "conciso",
    emojis: "ninguno",
    saludo: "Estimado cliente, bienvenido. ¿En qué podemos servirle?",
    instrucciones_extra: "Mantén un tono estrictamente formal y sobrio sin emojis.",
  },
  directo: {
    titulo: "Directo y Rápido",
    badge: "Al grano",
    descripcion: "Respuestas ultra breves, sin rodeos ni preámbulos, orientadas a cotizar y vender rápido.",
    tono: "Directo, conciso y ágil. Respuestas cortas enfocadas en precios, disponibilidad y cierre de venta.",
    formalidad: "usted",
    detalle: "conciso",
    emojis: "ninguno",
    saludo: "Hola, ¿qué producto busca cotizar hoy?",
    instrucciones_extra: "Evita introducciones largas, ve directo a las opciones y precios.",
  },
};

export function FormEstiloAgente(p: { agente: string; tono: string; estilo?: EstiloAgente; nombreNegocio?: string }) {
  const [tab, setTab] = useState<"entrevista" | "parametros">("entrevista");
  const [preset, setPreset] = useState(p.estilo?.preset || "tecnico");
  const [nombreAgente, setNombreAgente] = useState(p.agente || "Nova");
  const [formalidad, setFormalidad] = useState<"usted" | "tu">(p.estilo?.formalidad || "usted");
  const [detalle, setDetalle] = useState<"conciso" | "detallado">(p.estilo?.detalle || "detallado");
  const [emojis, setEmojis] = useState<"ninguno" | "moderado" | "frecuente">(p.estilo?.emojis || "moderado");
  const [saludo, setSaludo] = useState(p.estilo?.saludo || "");
  const [tono, setTono] = useState(p.tono || PRESETS_ESTILO.tecnico.tono);
  const [instruccionesExtra, setInstruccionesExtra] = useState(p.estilo?.instrucciones_extra || "");

  // Las 6 situaciones reales de WhatsApp
  const ej = p.estilo?.respuestas_ejemplo ?? {};
  const [p1, setP1] = useState(ej["Hola, ¿hasta qué hora atienden hoy?"] || "");
  const [p2, setP2] = useState(ej["Busco un microondas bueno y no muy caro, ¿cuál me recomiendas?"] || "");
  const [p3, setP3] = useState(ej["¿Me haces una rebajita si te pago en efectivo ya mismo?"] || "");
  const [p4, setP4] = useState(ej["¿Tienes la licuadora Oster roja?"] || "");
  const [p5, setP5] = useState(ej["¿Y si me falla el equipo qué respaldo tengo? ¿Tienen garantía de verdad?"] || "");
  const [p6, setP6] = useState(ej["Listo amigo, me convence el microondas. ¿Cómo hacemos?"] || "");

  const seleccionarPreset = (id: string) => {
    const pr = PRESETS_ESTILO[id];
    if (!pr) return;
    setPreset(id);
    setFormalidad(pr.formalidad);
    setDetalle(pr.detalle);
    setEmojis(pr.emojis);
    const saludoAdaptado = p.nombreNegocio ? pr.saludo.replace("ElectroHogar Santa Cruz", p.nombreNegocio) : pr.saludo;
    setSaludo(saludoAdaptado);
    setTono(pr.tono);
    setInstruccionesExtra(pr.instrucciones_extra);
  };

  const prellenarSugerenciasElectro = () => {
    setP1("¡Buenas tardes! Hoy atendemos de 9:00 a 19:00 en horario continuo. Pase cuando guste por nuestra tienda o le ayudamos con su pedido por aquí.");
    setP2("Buenas, le recomiendo el microondas Mabe de 20 litros en 650 Bs: calienta rápido, es muy duradero y consume poca energía.");
    setP3("El precio de 2.850 Bs ya es precio de oferta oficial con factura y 12 meses de garantía. Si busca cotización por 5 o más unidades, con gusto le contacto con el encargado de ventas.");
    setP4("En color rojo se nos agotó en este momento, pero la tenemos disponible en color negro al mismo precio de 450 Bs, con exactamente el mismo motor y potencia.");
    setP5("Todos nuestros electrodomésticos son 100% nuevos de fábrica y funcionan a 220V. Cuentan con 12 meses de garantía oficial y soporte técnico directo.");
    setP6("¡Excelente elección! ¿Prefiere pasar a recogerlo por nuestra tienda física o se lo enviamos por delivery? Aceptamos transferencia bancaria y QR.");
  };

  return (
    <Formulario accion={guardarEstilo} boton="Guardar estilo del agente">
      <input type="hidden" name="preset" value={preset} />

      {/* Selector de Pestaña */}
      <div className="flex border-b border-neutral-200 gap-2 mb-3">
        <button
          type="button"
          onClick={() => setTab("entrevista")}
          className={`pb-2 px-3 text-xs font-semibold border-b-2 transition-colors ${
            tab === "entrevista"
              ? "border-[#075e54] text-[#075e54]"
              : "border-transparent text-neutral-500 hover:text-neutral-700"
          }`}
        >
          💬 Entrevista de estilo (6 situaciones reales)
        </button>
        <button
          type="button"
          onClick={() => setTab("parametros")}
          className={`pb-2 px-3 text-xs font-semibold border-b-2 transition-colors ${
            tab === "parametros"
              ? "border-[#075e54] text-[#075e54]"
              : "border-transparent text-neutral-500 hover:text-neutral-700"
          }`}
        >
          ⚙️ Ajustes rápidos y plantillas
        </button>
      </div>

      {tab === "entrevista" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded bg-emerald-50 p-3 text-xs text-emerald-900 border border-emerald-200">
            <span>
              💡 <strong>Calibración directa:</strong> Escriba cómo respondería usted normalmente por WhatsApp. Nova aprenderá su forma de hablar y sus expresiones.
            </span>
            <button
              type="button"
              onClick={prellenarSugerenciasElectro}
              className="rounded bg-emerald-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-800 transition-colors"
            >
              🪄 Prellenar respuestas sugeridas
            </button>
          </div>

          <div className="space-y-3">
            <div className="rounded border border-neutral-200 p-3 bg-white space-y-1.5">
              <span className="font-semibold text-xs text-neutral-800">1. Saludo y horario</span>
              <p className="text-xs text-neutral-500 italic">El cliente dice: «Hola, ¿hasta qué hora atienden hoy?»</p>
              <textarea
                name="p1_saludo"
                value={p1}
                onChange={(e) => setP1(e.target.value)}
                rows={2}
                placeholder="Escriba cómo respondería usted..."
                className={campo}
              />
            </div>

            <div className="rounded border border-neutral-200 p-3 bg-white space-y-1.5">
              <span className="font-semibold text-xs text-neutral-800">2. Recomendación de un producto</span>
              <p className="text-xs text-neutral-500 italic">El cliente dice: «Busco un microondas bueno y no muy caro, ¿cuál me recomiendas?»</p>
              <textarea
                name="p2_recomendacion"
                value={p2}
                onChange={(e) => setP2(e.target.value)}
                rows={2}
                placeholder="Escriba cómo respondería usted..."
                className={campo}
              />
            </div>

            <div className="rounded border border-neutral-200 p-3 bg-white space-y-1.5">
              <span className="font-semibold text-xs text-neutral-800">3. Cuando le piden rebaja o regateo</span>
              <p className="text-xs text-neutral-500 italic">El cliente dice: «¿Me haces una rebajita si te pago en efectivo ya mismo?»</p>
              <textarea
                name="p3_rebaja"
                value={p3}
                onChange={(e) => setP3(e.target.value)}
                rows={2}
                placeholder="Escriba cómo respondería usted..."
                className={campo}
              />
            </div>

            <div className="rounded border border-neutral-200 p-3 bg-white space-y-1.5">
              <span className="font-semibold text-xs text-neutral-800">4. Producto agotado o sin stock</span>
              <p className="text-xs text-neutral-500 italic">El cliente dice: «¿Tienes la licuadora Oster roja?» (y solo le queda en negro)</p>
              <textarea
                name="p4_agotado"
                value={p4}
                onChange={(e) => setP4(e.target.value)}
                rows={2}
                placeholder="Escriba cómo respondería usted..."
                className={campo}
              />
            </div>

            <div className="rounded border border-neutral-200 p-3 bg-white space-y-1.5">
              <span className="font-semibold text-xs text-neutral-800">5. Duda sobre garantía y respaldo</span>
              <p className="text-xs text-neutral-500 italic">El cliente dice: «¿Y si me falla el equipo qué respaldo tengo? ¿Tienen garantía de verdad?»</p>
              <textarea
                name="p5_garantia"
                value={p5}
                onChange={(e) => setP5(e.target.value)}
                rows={2}
                placeholder="Escriba cómo respondería usted..."
                className={campo}
              />
            </div>

            <div className="rounded border border-neutral-200 p-3 bg-white space-y-1.5">
              <span className="font-semibold text-xs text-neutral-800">6. Cierre de venta (entrega y cobro)</span>
              <p className="text-xs text-neutral-500 italic">El cliente dice: «Listo amigo, me convence el microondas. ¿Cómo hacemos?»</p>
              <textarea
                name="p6_cierre"
                value={p6}
                onChange={(e) => setP6(e.target.value)}
                rows={2}
                placeholder="Escriba cómo respondería usted..."
                className={campo}
              />
            </div>
          </div>
        </div>
      )}

      {tab === "parametros" && (
        <div className="space-y-3">
          {/* Selector de Presets */}
          <div>
            <label className={etiqueta}>Plantillas de estilo recomendadas (elija una para autocompletar):</label>
            <div className="grid gap-2 sm:grid-cols-2">
              {Object.entries(PRESETS_ESTILO).map(([id, item]) => {
                const activo = preset === id;
                return (
                  <button
                    type="button"
                    key={id}
                    onClick={() => seleccionarPreset(id)}
                    className={`flex flex-col items-start rounded border p-3 text-left transition-colors ${
                      activo ? "border-[#075e54] bg-[#075e54]/5 ring-1 ring-[#075e54]" : "border-neutral-200 bg-neutral-50 hover:border-neutral-300"
                    }`}
                  >
                    <div className="flex w-full items-center justify-between">
                      <span className="font-semibold text-xs text-neutral-900">{item.titulo}</span>
                      <span className={`text-[10px] rounded px-1.5 py-0.5 font-medium ${activo ? "bg-[#075e54] text-white" : "bg-neutral-200 text-neutral-700"}`}>
                        {item.badge}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-neutral-500 line-clamp-2">{item.descripcion}</p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Identidad y Trato */}
          <div className="grid gap-3 sm:grid-cols-2 pt-2 border-t border-neutral-100">
            <div>
              <label className={etiqueta}>Nombre del agente</label>
              <input
                name="nombre"
                value={nombreAgente}
                onChange={(e) => setNombreAgente(e.target.value)}
                required
                className={campo}
                placeholder="Ej. Nova, Sofía, Carlos"
              />
            </div>

            <div>
              <label className={etiqueta}>Trato / Formalidad con el cliente</label>
              <select
                name="formalidad"
                value={formalidad}
                onChange={(e) => setFormalidad(e.target.value as "usted" | "tu")}
                className={campo}
              >
                <option value="usted">Trato de "Usted" (Respetuoso, profesional)</option>
                <option value="tu">Trato de "Tú" (Cercano, amigable, juvenil)</option>
              </select>
            </div>
          </div>

          {/* Emojis y Nivel de Detalle */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className={etiqueta}>Uso de Emojis en las respuestas</label>
              <select
                name="emojis"
                value={emojis}
                onChange={(e) => setEmojis(e.target.value as "ninguno" | "moderado" | "frecuente")}
                className={campo}
              >
                <option value="moderado">Moderado (1 o 2 emojis para dar calidez 👋)</option>
                <option value="ninguno">Sin emojis (Sobrio, corporativo)</option>
                <option value="frecuente">Frecuente (Expresivo y dinámico ✨🎉)</option>
              </select>
            </div>

            <div>
              <label className={etiqueta}>Nivel de detalle técnico en productos</label>
              <select
                name="detalle"
                value={detalle}
                onChange={(e) => setDetalle(e.target.value as "conciso" | "detallado")}
                className={campo}
              >
                <option value="detallado">Detallado & Técnico (potencia, capacidad, 220V, garantía)</option>
                <option value="conciso">Conciso & Breve (directo al precio y disponibilidad)</option>
              </select>
            </div>
          </div>

          {/* Saludo inicial característico */}
          <div>
            <label className={etiqueta}>Saludo inicial característico (opcional)</label>
            <input
              name="saludo"
              value={saludo}
              onChange={(e) => setSaludo(e.target.value)}
              className={campo}
              placeholder="Ej. ¡Hola! Bienvenido a ElectroHogar 👋 ¿En qué electrodoméstico puedo asesorarle hoy?"
            />
            <span className="block text-[11px] text-neutral-400 mt-0.5">Frase de bienvenida que el agente usará al saludar a nuevos clientes.</span>
          </div>

          {/* Tono descriptivo */}
          <div>
            <label className={etiqueta}>Tono y personalidad general</label>
            <textarea
              name="tono"
              value={tono}
              onChange={(e) => setTono(e.target.value)}
              rows={2}
              className={campo}
            />
          </div>

          {/* Directrices especiales de estilo */}
          <div>
            <label className={etiqueta}>Directrices o reglas de estilo adicionales (opcional)</label>
            <textarea
              name="instrucciones_extra"
              value={instruccionesExtra}
              onChange={(e) => setInstruccionesExtra(e.target.value)}
              rows={2}
              className={campo}
              placeholder="Ej. Destacar siempre los 12 meses de garantía real de fábrica y que todos los equipos son a 220V."
            />
          </div>
        </div>
      )}

      {/* Vista previa en vivo */}
      <div className="rounded-lg bg-neutral-50 p-3 border border-neutral-200 text-xs text-neutral-700">
        <span className="font-semibold text-neutral-900 block mb-1">💡 Vista previa del comportamiento:</span>
        <p>
          <strong>{nombreAgente || "Nova"}</strong> hablará a sus clientes de <strong>{formalidad === "tu" ? '"tú"' : '"usted"'}</strong>, con un nivel de detalle <strong>{detalle === "detallado" ? "técnico y completo" : "breve y conciso"}</strong> y un uso de emojis <strong>{emojis === "ninguno" ? "nulo (sobrio)" : emojis === "frecuente" ? "frecuente" : "moderado (1-2)"}</strong>.
          {saludo && <span className="block mt-1 italic text-neutral-600">Saludo: "{saludo}"</span>}
          {p1 && <span className="block mt-1 text-emerald-800 font-medium">✔ Incluye ejemplos reales de conversación del dueño.</span>}
        </p>
      </div>
    </Formulario>
  );
}

export function FormHorario({ horario }: { horario: Horario }) {
  return (
    <Formulario accion={guardarHorario}>
      <div className="space-y-2">
        {DIAS.map((d) => {
          const t = horario[d] ?? [];
          return (
            <div key={d} className="grid grid-cols-[90px_1fr] items-center gap-2 text-sm sm:grid-cols-[90px_auto_1fr]">
              <span className="font-medium text-neutral-700">{NOMBRE_DIA[d]}</span>
              <label className="flex items-center gap-1 text-xs text-neutral-600"><input type="checkbox" name={`${d}_cerrado`} defaultChecked={t.length === 0} /> Cerrado</label>
              <div className="col-span-2 flex flex-wrap items-center gap-1 sm:col-span-1">
                <input type="time" name={`${d}_d1`} defaultValue={t[0]?.desde ?? ""} className="rounded border border-neutral-300 px-2 py-1 text-neutral-900" />
                <span>a</span>
                <input type="time" name={`${d}_h1`} defaultValue={t[0]?.hasta ?? ""} className="rounded border border-neutral-300 px-2 py-1 text-neutral-900" />
                <span className="px-1 text-neutral-400">y</span>
                <input type="time" name={`${d}_d2`} defaultValue={t[1]?.desde ?? ""} className="rounded border border-neutral-300 px-2 py-1 text-neutral-900" />
                <span>a</span>
                <input type="time" name={`${d}_h2`} defaultValue={t[1]?.hasta ?? ""} className="rounded border border-neutral-300 px-2 py-1 text-neutral-900" />
              </div>
            </div>
          );
        })}
      </div>
      <p className="text-xs text-neutral-500">El segundo turno es opcional (por ejemplo, si cierra al mediodía).</p>
    </Formulario>
  );
}

export function FormUbicacion(p: { direccion: string; link: string; lat: number | null; lng: number | null }) {
  const lat = useRef<HTMLInputElement>(null);
  const lng = useRef<HTMLInputElement>(null);
  const usarMiUbicacion = () => {
    if (!navigator.geolocation) return alert("Su navegador no permite obtener la ubicación.");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (lat.current) lat.current.value = pos.coords.latitude.toFixed(6);
        if (lng.current) lng.current.value = pos.coords.longitude.toFixed(6);
      },
      () => alert("No pudimos obtener su ubicación. Pegue un enlace de Google Maps o escriba la dirección."),
    );
  };
  return (
    <Formulario accion={guardarUbicacion}>
      <div><label className={etiqueta}>Dirección</label><input name="direccion" defaultValue={p.direccion} placeholder="Av. Comercio #123, esquina Sucre" className={campo} /></div>
      <div>
        <label className={etiqueta}>Enlace de Google Maps (opcional)</label>
        <input name="link" defaultValue={p.link} placeholder="https://maps.app.goo.gl/..." className={campo} />
        <p className="mt-1 text-xs text-neutral-500">En Google Maps: Compartir → Copiar enlace. Así Nova puede mandar el mapa a sus clientes.</p>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div><label className={etiqueta}>Latitud</label><input ref={lat} name="lat" defaultValue={p.lat ?? ""} placeholder="-17.783327" className={campo} /></div>
        <div><label className={etiqueta}>Longitud</label><input ref={lng} name="lng" defaultValue={p.lng ?? ""} placeholder="-63.182140" className={campo} /></div>
      </div>
      <button type="button" onClick={usarMiUbicacion} className="rounded border border-[#075e54] px-3 py-1.5 text-sm text-[#075e54]">📍 Usar mi ubicación actual</button>
    </Formulario>
  );
}

export function FormPagos(p: { qr: boolean; titular: string; cuenta: string; efectivo: boolean; vigenteHasta?: string; tieneImagen?: boolean }) {
  const hoy = new Date().toISOString().slice(0, 10);
  const vencido = !!p.vigenteHasta && p.vigenteHasta < hoy;
  const porVencer = !!p.vigenteHasta && !vencido && p.vigenteHasta < new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
  return (
    <Formulario accion={guardarPagos}>
      <div className="space-y-3 rounded border border-neutral-200 p-3">
        <label className="flex items-center gap-2 text-sm font-medium text-neutral-800"><input type="checkbox" name="qr" defaultChecked={p.qr} /> Cobro con QR</label>
        <div className="grid gap-2 sm:grid-cols-2">
          <div>
            <label className={etiqueta}>Nombre del titular de la cuenta</label>
            <input name="qr_titular" defaultValue={p.titular} placeholder="Mi Negocio S.R.L." className={campo} />
          </div>
          <div>
            <label className={etiqueta}>Número de cuenta</label>
            <input name="qr_cuenta" defaultValue={p.cuenta} inputMode="numeric" placeholder="1234567890" className={campo} />
          </div>
        </div>
        <div className="space-y-2 rounded border border-dashed border-neutral-300 p-3">
          <label className={etiqueta}>Imagen de su QR de cobro</label>
          {p.tieneImagen && (
            <div className="flex items-center gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/api/panel/qr" alt="QR de cobro actual" className="h-24 w-24 rounded border border-neutral-200 object-contain" />
              <p className={`text-xs ${vencido ? "font-medium text-red-700" : porVencer ? "font-medium text-amber-700" : "text-neutral-600"}`}>
                {vencido ? `Este QR venció el ${p.vigenteHasta}: suba uno nuevo o Nova no podrá enviarlo.` : `QR actual · vigente hasta ${p.vigenteHasta}${porVencer ? " (pronto vence: suba uno nuevo)" : ""}.`}
              </p>
            </div>
          )}
          <input type="file" name="qr_imagen" accept="image/png,image/jpeg,image/webp" className="block w-full text-sm text-neutral-700 file:mr-3 file:rounded file:border-0 file:bg-neutral-200 file:px-3 file:py-2" />
          <label className="flex items-start gap-2 text-xs text-neutral-700"><input type="checkbox" name="qr_vigente" className="mt-0.5" /> Confirmo que este QR <b>no vence durante al menos 1 año</b> (use un QR sin vencimiento). Marque esto solo al subir un QR nuevo.</label>
          <p className="text-xs text-neutral-500">Nova envía esta imagen al cliente cuando va a pagar por QR. {p.tieneImagen ? "Si no sube otra, se mantiene la actual." : "Es obligatoria para cobrar por QR."}</p>
        </div>
        <p className="text-xs text-neutral-500">Se usan para revisar que el comprobante del cliente sea para su cuenta. Nova le muestra estos datos al cliente al pagar.</p>
      </div>
      <label className="flex items-center gap-2 rounded border border-neutral-200 p-3 text-sm font-medium text-neutral-800"><input type="checkbox" name="efectivo" defaultChecked={p.efectivo} /> Efectivo (en la tienda)</label>
    </Formulario>
  );
}

export function FormEnvios(p: { delivery: boolean; zonas: Array<{ nombre: string; costo: number }> }) {
  return (
    <Formulario accion={guardarEnvios}>
      <label className="flex items-center gap-2 text-sm text-neutral-700"><input type="checkbox" name="delivery" defaultChecked={p.delivery} /> Hago entregas a domicilio (delivery)</label>
      <div className="space-y-2">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="grid grid-cols-[1fr_120px] gap-2">
            <input name={`zona${i}_nombre`} defaultValue={p.zonas[i]?.nombre ?? ""} placeholder={i === 0 ? "Zona (ej. Centro)" : "Otra zona (opcional)"} className={campo} />
            <input name={`zona${i}_costo`} defaultValue={p.zonas[i]?.costo ?? ""} placeholder="Costo Bs" inputMode="decimal" className={campo} />
          </div>
        ))}
      </div>
      <p className="text-xs text-neutral-500">Si no hace delivery, deje la casilla vacía: Nova solo ofrecerá recojo en tienda.</p>
    </Formulario>
  );
}

export function FormSubirCatalogo() {
  return (
    <Formulario accion={subirCatalogo} boton="Subir y leer el archivo">
      <div>
        <label className={etiqueta}>Su lista de productos (Excel .xlsx, CSV o PDF)</label>
        <input type="file" name="archivo" accept=".xlsx,.csv,.pdf,.txt" required className="block w-full text-sm text-neutral-700 file:mr-3 file:rounded file:border-0 file:bg-neutral-200 file:px-3 file:py-2" />
        <p className="mt-1 text-xs text-neutral-500">
          Una fila por producto, con títulos como <em>Producto, Precio, Stock, Categoría</em>. ¿No sabe cómo armarlo?{" "}
          <a href="/plantilla-catalogo.csv" download className="text-[#075e54] underline">Descargue la plantilla</a>.
          Lo que suba se muestra abajo para que lo revise: nada llega a sus clientes hasta que pulse Publicar.
        </p>
      </div>
    </Formulario>
  );
}

const AVISOS: Record<string, string> = {
  sin_precio: "Falta el precio",
  precio_ilegible: "Precio no legible",
  precio_cero: "Precio en 0",
  duplicado: "Repetido en el archivo",
  stock_ilegible: "Stock no legible",
};

type FilaBorrador = { id: number; nombre: string; categoria: string; precioBs: number | null; stock: number | null; avisos: string[] };

export function TablaBorrador({ filas, total }: { filas: FilaBorrador[]; total: number }) {
  const [estado, enviar, pendiente] = useActionState(guardarBorradorAccion, null);
  return (
    <form action={enviar} className="space-y-3">
      <input type="hidden" name="ids" value={filas.map((f) => f.id).join(",")} />
      <div className="overflow-x-auto rounded border border-neutral-200">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead className="bg-neutral-100 text-xs text-neutral-600">
            <tr><th className="p-2">Producto</th><th className="p-2">Categoría</th><th className="p-2">Precio Bs</th><th className="p-2">Stock</th><th className="p-2">Quitar</th></tr>
          </thead>
          <tbody>
            {filas.map((f) => (
              <tr key={f.id} className={`border-t ${f.avisos.length ? "bg-amber-50" : ""}`}>
                <td className="p-1.5">
                  <input name={`n_${f.id}`} defaultValue={f.nombre} className="w-full rounded border border-neutral-300 px-2 py-1 text-neutral-900" />
                  {f.avisos.length > 0 && <span className="mt-0.5 block text-[11px] text-amber-800">⚠ {f.avisos.map((a) => AVISOS[a] ?? a).join(" · ")}</span>}
                </td>
                <td className="p-1.5"><input name={`c_${f.id}`} defaultValue={f.categoria} className="w-full rounded border border-neutral-300 px-2 py-1 text-neutral-900" /></td>
                <td className="p-1.5"><input name={`p_${f.id}`} defaultValue={f.precioBs ?? ""} inputMode="decimal" className="w-24 rounded border border-neutral-300 px-2 py-1 text-neutral-900" /></td>
                <td className="p-1.5"><input name={`s_${f.id}`} defaultValue={f.stock ?? ""} inputMode="numeric" className="w-20 rounded border border-neutral-300 px-2 py-1 text-neutral-900" /></td>
                <td className="p-1.5 text-center"><input type="checkbox" name={`d_${f.id}`} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {total > filas.length && <p className="text-xs text-neutral-500">Mostrando {filas.length} de {total}. Al publicar se incluyen todos los que tengan precio.</p>}
      {estado?.error && <p className="rounded bg-red-50 p-2 text-sm text-red-700">{estado.error}</p>}
      {estado?.ok && <p className="rounded bg-emerald-50 p-2 text-sm text-emerald-800">✔ {estado.ok}</p>}
      <button disabled={pendiente} className="rounded border border-neutral-400 px-4 py-2 text-sm disabled:opacity-50">{pendiente ? "Guardando…" : "Guardar correcciones"}</button>
    </form>
  );
}

export function BotonesCatalogo({ pendientes }: { pendientes: number }) {
  const [pub, publicar, publicando] = useActionState(publicarCatalogo, null);
  const [, descartar] = useActionState(descartarBorrador, null);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <form action={publicar}>
          <button disabled={publicando || pendientes === 0} className="rounded bg-[#075e54] px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
            {publicando ? "Publicando…" : `Publicar ${pendientes} producto${pendientes === 1 ? "" : "s"}`}
          </button>
        </form>
        <form action={descartar}><button className="rounded border border-red-300 px-4 py-2 text-sm text-red-700">Descartar borrador</button></form>
      </div>
      {pub?.error && <p className="rounded bg-red-50 p-2 text-sm text-red-700">{pub.error}</p>}
      {pub?.ok && <p className="rounded bg-emerald-50 p-2 text-sm text-emerald-800">✔ {pub.ok}</p>}
    </div>
  );
}

const PLANTILLAS_POLITICAS: Record<string, { titulo: string; texto: string; icono: string; etiqueta: string }> = {
  garantias: {
    icono: "🛡️",
    etiqueta: "Garantías y Servicio",
    titulo: "Garantía de productos y servicio técnico",
    texto: `GARANTÍA DE PRODUCTOS
Todos nuestros productos nuevos cuentan con garantía real de fábrica (12 meses o el indicado en la ficha técnica del producto).

QUÉ CUBRE:
Defectos de fabricación y fallas de funcionamiento en condiciones normales de uso. Se procede a reparación técnica oficial o cambio por un equipo equivalente si no tiene reparación.

QUÉ NO CUBRE:
Golpes, caídas, humedad o derrame de líquidos, conexión a voltajes inadecuados (todos nuestros equipos operan a 220V), instalaciones eléctricas defectuosas ni desgaste normal de piezas.

CÓMO TRAMITARLA:
El cliente debe presentar el producto con su comprobante o factura en la tienda. La revisión la realiza el servicio técnico autorizado; el asistente virtual no aprueba garantías directamente.`,
  },
  devoluciones: {
    icono: "🔄",
    etiqueta: "Cambios y Devoluciones",
    titulo: "Cambios y devoluciones",
    texto: `CAMBIOS Y DEVOLUCIONES
Se aceptan cambios dentro de los 7 días corridos posteriores a la entrega del producto.

CONDICIONES:
El producto debe estar nuevo, sin uso, en su empaque original sellado o intacto, con todos sus manuales, cables y accesorios completos, y presentando el comprobante de compra.

DEVOLUCIÓN DE DINERO:
No se realizan devoluciones de dinero en efectivo por arrepentimiento de compra; se otorga cambio por otro producto de igual o mayor valor (abonando la diferencia) o una nota de crédito a favor.

PRODUCTO CON DEFECTO DE FÁBRICA O DAÑO VISIBLE:
Si el producto presenta un daño al recibirlo, el cliente debe reportarlo dentro de las primeras 24 a 48 horas con fotos para coordinar su reemplazo inmediato con el equipo humano.`,
  },
  envios: {
    icono: "🚚",
    etiqueta: "Envíos y Delivery",
    titulo: "Envíos a domicilio y delivery",
    texto: `ENVÍOS A DOMICILIO (DELIVERY)
Realizamos entregas a domicilio dentro del área urbana. La tarifa de envío se calcula automáticamente según la zona seleccionada al armar el pedido.

TIEMPOS DE ENTREGA:
Los pedidos con pago validado de lunes a viernes antes de las 15:00 se entregan en un plazo de 24 a 48 horas hábiles. No se realizan despachos en domingos ni feriados.

PRODUCTOS PESADOS O DE GRAN TAMAÑO:
Refrigeradores, lavadoras y cocinas se entregan en puerta de calle o planta baja. No incluye maniobras de subida por escaleras estrechas o balcones.

RECEPCIÓN DEL PEDIDO:
El cliente debe verificar el estado exterior del paquete frente al transportista al momento de recibirlo.`,
  },
  recojo: {
    icono: "🏪",
    etiqueta: "Recojo en Tienda",
    titulo: "Recojo en tienda física",
    texto: `RETIRO EN TIENDA FÍSICA
El cliente puede optar por recojo en nuestra tienda sin ningún costo de envío, dentro de nuestro horario habitual de atención.

REQUISITOS PARA EL RETIRO:
1. El pago debe haber sido validado previamente por el equipo.
2. Presentar el código del pedido (ej. P-0001) y cédula de identidad del titular.

TIEMPO DE RESERVA:
Una vez validado el pago, el producto queda reservado en tienda por un máximo de 3 días hábiles. Pasado ese lapso, el equipo se contactará con el cliente para coordinar.`,
  },
  pagos: {
    icono: "💳",
    etiqueta: "Pagos y Facturación",
    titulo: "Formas de pago y facturación",
    texto: `PAGOS Y FACTURACIÓN
Las compras se cancelan exclusivamente a través de los canales oficiales configurados: Transferencia Bancaria y Códigos QR oficiales.

VALIDACIÓN OBLIGATORIA:
No se despachan pedidos ni se entregan productos sin que el comprobante de pago haya sido revisado y aprobado por una persona de nuestro equipo en el sistema. No se acepta pago en efectivo contra entrega ni al momento de recibir el delivery.

EMISIÓN DE FACTURA:
Todos los precios incluyen impuestos de ley. Si el cliente requiere factura con NIT y Razón Social, debe solicitarla al momento de coordinar el pedido antes de la entrega.`,
  },
  precios: {
    icono: "🏷️",
    etiqueta: "Precios y Mayoreo",
    titulo: "Precios oficiales y ventas por mayor",
    texto: `PRECIOS Y MAYOREO
Los precios comunicados por el asistente virtual son precios oficiales de venta al público por unidad y no son negociables en el chat.

VENTAS AL POR MAYOR (DESDE 5 UNIDADES):
A partir de 5 unidades del mismo artículo o cotizaciones corporativas, los precios especiales y condiciones comerciales son evaluados y autorizados exclusivamente por el encargado de ventas.

ATENCIÓN PERSONALIZADA:
Ante solicitudes de descuento por volumen, el agente registra los datos del cliente y pasa el caso a un vendedor humano para brindarle una cotización formal.`,
  },
};

export function FormConocimiento() {
  const [titulo, setTitulo] = useState("");
  const [texto, setTexto] = useState("");

  const cargarPlantilla = (clave: string) => {
    const pl = PLANTILLAS_POLITICAS[clave];
    if (!pl) return;
    setTitulo(pl.titulo);
    setTexto(pl.texto);
  };

  return (
    <Formulario accion={agregarConocimiento} boton="Guardar para revisar">
      {/* Botones de inserción rápida de plantillas base */}
      <div className="rounded-lg bg-neutral-50 p-3 border border-neutral-200 space-y-2">
        <label className="text-xs font-semibold text-neutral-800 block">
          📋 Cargar política base recomendada (un clic para rellenar y adaptar):
        </label>
        <div className="flex flex-wrap gap-1.5">
          {Object.entries(PLANTILLAS_POLITICAS).map(([k, item]) => (
            <button
              type="button"
              key={k}
              onClick={() => cargarPlantilla(k)}
              className="inline-flex items-center gap-1 rounded bg-white px-2.5 py-1 text-xs font-medium text-neutral-700 border border-neutral-300 shadow-xs hover:border-[#075e54] hover:text-[#075e54] transition-colors"
            >
              <span>{item.icono}</span>
              <span>{item.etiqueta}</span>
            </button>
          ))}
        </div>
      </div>

      <div>
        <label className={etiqueta}>Título de la política</label>
        <input
          name="titulo"
          value={titulo}
          onChange={(e) => setTitulo(e.target.value)}
          required
          maxLength={80}
          placeholder="Garantías y devoluciones"
          className={campo}
        />
      </div>

      <div>
        <label className={etiqueta}>Texto de la política (lo que Nova citará cuando los clientes pregunten)</label>
        <textarea
          name="texto"
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          rows={7}
          placeholder="Ej.: Aceptamos devoluciones dentro de los 7 días con el producto sin uso y su comprobante…"
          className={campo}
        />
      </div>

      <div>
        <label className={etiqueta}>o suba un PDF con texto</label>
        <input type="file" name="archivo" accept=".pdf" className="block w-full text-sm text-neutral-700 file:mr-3 file:rounded file:border-0 file:bg-neutral-200 file:px-3 file:py-2" />
        <p className="mt-1 text-xs text-neutral-500">Nova solo afirmará lo que escriba aquí: si algo no figura, dirá que una persona se lo confirmará. Escriba los plazos y condiciones tal cual los quiere.</p>
      </div>
    </Formulario>
  );
}
