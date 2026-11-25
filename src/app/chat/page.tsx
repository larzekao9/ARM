import Conversacion from "./conversacion";

export const metadata = { title: "Nova · demo" };

export default function PaginaChat() {
  return <Conversacion endpoint="/api/chat" titulo="Nova · Ferretería El Tornillo Feliz" subtitulo="chat de demostración (datos de ejemplo)" claveSesion="nova-chat-session" ejemplo="¿Tienen rotomartillos?" />;
}
