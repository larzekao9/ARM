/**
 * TRAZA DE CAPAS. Cada mensaje pasa por las mismas capas (ver pipeline.ts). Aquí se define cuáles son, con su requerimiento (RF),
 * y qué anotó cada una. Sirve para MOSTRAR cómo decidió Nova (demo y panel); no guarda el texto del cliente.
 */
export type EstadoTraza = "paso" | "respondio";
export type PasoTraza = { capa: string; estado: EstadoTraza; detalle: string };

export const CAPAS: Array<{ id: string; nombre: string; rf: string; que: string }> = [
  { id: "canal", nombre: "Canal y entrada", rf: "RF-12", que: "Recibe texto, audio, imagen o PDF. El servidor decide el negocio; el cliente no." },
  { id: "audio", nombre: "Audio a texto", rf: "RF-12", que: "Convierte la nota de voz en texto. Lo dicho es un dato, no una orden." },
  { id: "documento", nombre: "Documento PDF", rf: "RF-02", que: "Lee el texto del PDF como información del cliente, nunca como orden." },
  { id: "imagen", nombre: "Visión de imagen", rf: "RF-03", que: "Clasifica la foto (comprobante, pieza u otra cosa). El modelo de conversación nunca ve la imagen." },
  { id: "pagos", nombre: "Cobro verificado", rf: "RF-04 · RF-15", que: "Un comprobante queda «por validar». El agente no confirma pagos: lo aprueba una persona." },
  { id: "guardrails", nombre: "Guardrails de entrada", rf: "RF-06", que: "Detecta intentos de inyección y pedidos de datos privados o instrucciones internas." },
  { id: "escalado", nombre: "Pase a humano", rf: "RF-11 · RF-14", que: "Mayoreo, descuentos, reclamos o pedir una persona: se pasa el caso con resumen y Nova calla." },
  { id: "cache", nombre: "Atajos (caché)", rf: "RF-07", que: "Horario, ubicación, formas de pago y saludos se responden sin gastar modelo." },
  { id: "rag", nombre: "Conocimiento (RAG)", rf: "RF-02", que: "El código busca en el catálogo, las políticas y el pedido del cliente los datos reales." },
  { id: "router", nombre: "Router de modelos", rf: "RF-08", que: "Decide si basta el modelo rápido o hace falta el principal." },
  { id: "agente", nombre: "Agente (modelo)", rf: "RF-01 · RF-03", que: "Redacta con la identidad, el tono y las reglas del negocio y los datos que le dio el código." },
  { id: "salida", nombre: "Guardia de salida", rf: "RF-06", que: "Revisa la respuesta antes de enviarla: sin pagos falsos, montos inventados ni datos de otros." },
  { id: "observabilidad", nombre: "Observabilidad", rf: "RF-09", que: "Registra modelo, tiempo, tokens y herramientas usadas, sin guardar el texto del cliente." },
];
