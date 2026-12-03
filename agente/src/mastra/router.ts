/**
 * ROUTER de modelos (RF-08): un modelo barato (NOVA_MODEL_FAST) para lo fácil y el modelo principal para lo difícil.
 * El código decide el nivel ANTES del modelo, con reglas simples y seguras: ante cualquier duda, nivel «completo».
 *
 *  - rápido: conversación sin números ni productos (gracias, ok, chau) y consultas de política que ya traen su texto.
 *  - completo: todo lo demás (productos, precios, pedidos, pagos, agenda, imágenes, audios, mensajes largos).
 */

export type Nivel = "rapido" | "completo";

export type SenalesDelTurno = {
  texto: string;
  hayCatalogo: boolean;
  hayPedido: boolean;
  hayAgenda: boolean;
  hayPoliticas: boolean;
  hayMedia: boolean;
  /** El cliente ya tiene un pedido en curso en esta conversación (no se baja de nivel a mitad de una compra). */
  conversacionDeVenta?: boolean;
};

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const CORTESIA = /^\W*(gracias|muchas gracias|ok|okey|vale|listo|perfecto|entendido|chau|adios|hasta luego|buenas noches|de nada|genial|excelente)\b[\s\S]{0,40}$/;

export function elegirNivel(s: SenalesDelTurno): Nivel {
  if (s.hayCatalogo || s.hayPedido || s.hayAgenda || s.hayMedia || s.conversacionDeVenta) return "completo";
  const t = norm(s.texto).trim();
  if (/\d/.test(t) || t.split(/\s+/).length > 25) return "completo";
  if (CORTESIA.test(t)) return "rapido";
  if (s.hayPoliticas) return "rapido"; // la respuesta ya viene escrita en el contexto: el modelo solo la comunica
  return "completo";
}
