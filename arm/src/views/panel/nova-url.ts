/** Dirección pública del chat de Nova (otra aplicación): los botones «Probar agente Nova» del ARM llevan allí. */
export function urlChatNova(): string {
  return `${(process.env.NOVA_PUBLIC_URL ?? process.env.NOVA_URL ?? "http://localhost:3200").replace(/\/+$/, "")}/chat`;
}
