import { redirect } from "next/navigation";

// Por ahora la única pantalla es el chat de prueba.
export default function Inicio() {
  redirect("/chat");
}
