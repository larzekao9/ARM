import { redirect } from "next/navigation";

/** Nova solo tiene el chat: la raíz entra directo a él. */
export default function Inicio() {
  redirect("/chat");
}
