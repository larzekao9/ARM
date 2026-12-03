// Levanta el ARM (puerto 3000) y Nova (puerto 3200) como DOS aplicaciones independientes, con el nombre de cada una delante de su salida.
// Si .env.local no define las claves y direcciones entre servicios, las genera para esta sesión (aleatorias, solo en memoria).
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";

const env = { ...process.env };
env.ARM_SERVICE_KEY ||= randomBytes(24).toString("hex");
env.NOVA_SERVICE_KEY ||= randomBytes(24).toString("hex");
env.ARM_URL ||= "http://localhost:3000";
env.NOVA_URL ||= "http://localhost:3200";
env.ARM_PUBLIC_URL ||= env.ARM_URL;

const apps = [
  { nombre: "ARM ", color: "\x1b[36m", dir: "arm" },
  { nombre: "NOVA", color: "\x1b[35m", dir: "agente" },
];
const hijos = apps.map(({ nombre, color, dir }) => {
  const h = spawn("npm", ["--prefix", dir, "run", "dev"], { stdio: ["ignore", "pipe", "pipe"], env });
  const pref = `${color}[${nombre}]\x1b[0m `;
  for (const flujo of [h.stdout, h.stderr]) flujo.on("data", (b) => process.stdout.write(String(b).split("\n").filter(Boolean).map((l) => pref + l).join("\n") + "\n"));
  h.on("exit", (c) => console.log(`${pref}terminó (${c})`));
  return h;
});
const cerrar = () => hijos.forEach((h) => h.kill("SIGTERM"));
process.on("SIGINT", cerrar);
process.on("SIGTERM", cerrar);
