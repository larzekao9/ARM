/**
 * ARM #4 — regresión RED/GREEN de idempotencia durable; RED histórico en 4626434.
 * SOLO sandbox nuevo s2-guardrail; no .env.local, red HTTP, IA, ni limpieza de bases.
 * Uso: tsx scripts/prueba-idempotencia-durable.ts <directorio-sandbox>
 * EXIT 0 = verde, 1 = invariantes incumplidas, 2 = preparación/inyección fallida.
 * Los fallos inyectados son SQL real y, en un caso, muerte de un proceso Node.
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";

const A = "s2-idempotencia-a";
const B = "s2-idempotencia-b";
const PRODUCTO = "HE-003";
const BARRERA = 427104;
const BARRERA_POST = 427105;
const PREFIJO = "s2-idem-";
const WARNING_PG = "Calling client.query() when the client is already executing a query";
let warningPgPadre = false;
let warningPgHijo = false;
process.on("warning", (w) => { if (w.message.includes(WARNING_PG)) warningPgPadre = true; });
const TABLAS = ["pedidos", "pedido_items", "productos", "contadores_pedido",
  "movimientos_stock", "historial_pedido", "ventas", "tareas_humanas",
  "cotizaciones_envio", "comprobantes", "imagenes_comprobante", "devoluciones", "devolucion_lineas", "venta_items", "eventos_salida", "auditoria"] as const;
type Snapshot = { stock: number; tablas: Record<string, any[]> };
type Resultado = { status: number; body: any; replay: boolean };
type Solicitud = { tenant: string; token: string; key: string; body: unknown; op: string };

class Preparacion extends Error {}
function exigir(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Preparacion(msg);
}
function leer(ruta: string) { return JSON.parse(readFileSync(ruta, "utf8")); }
function conexion(folder: string) {
  const id = basename(folder);
  exigir(/^[a-f0-9]{12}$/.test(id), "ID de sandbox inválido");
  const m = leer(join(folder, "manifest.json"));
  const database = "nova_eval_arm_" + id;
  const role = "nova_eval_a_" + id;
  exigir(m.sandbox_id === id && m.profile === "s2-guardrail" &&
    m.status === "databases_ready" && m.host === "127.0.0.1" && m.port === 5433 &&
    m.arm_db === database && m.arm_role === role &&
    m.arm_commit === "c5223724267814b3216baedeec86a1463d873c67", "Manifiesto fuera del laboratorio");
  const url = leer(join(folder, "connections.json")).arm;
  exigir(typeof url === "string", "Falta la conexión aislada");
  const u = new URL(url);
  exigir(u.protocol === "postgresql:" && u.hostname === "127.0.0.1" && u.port === "5433" &&
    u.username === role && /^[a-f0-9]{64}$/.test(u.password) && u.pathname === "/" + database &&
    !u.search && !u.hash, "Destino no permitido");
  process.env.DATABASE_URL = url;
  Object.assign(process.env, { NODE_ENV: "test", ARM_AI_ENABLED: "0" });
  return { id, database, role };
}
async function modelos(folder: string) {
  const destino = conexion(folder);
  const { db, pool, schema } = await import("../arm/src/models/db");
  try {
    const { rows } = await pool.query("select current_database() as db, current_user as role, inet_server_port() as port");
    exigir(rows[0].db === destino.database && rows[0].role === destino.role &&
      rows[0].port === 5433, "Identidad PostgreSQL inesperada");
  } catch (e) { await pool.end(); throw e; }
  return { db, pool, schema, destino };
}
async function api(s: Solicitud): Promise<Resultado> {
  const { manejarOperacionApiV1 } = await import("../arm/src/controllers/api-arm");
  const r = await manejarOperacionApiV1(new Request("http://127.0.0.1/api/arm/v1/" + s.op, {
    method: "POST", headers: { "content-type": "application/json", "authorization": "Bearer " + s.token,
      "x-tenant-id": s.tenant, "idempotency-key": s.key }, body: JSON.stringify(s.body),
  }), s.op);
  return { status: r.status, body: await r.json(), replay: r.headers.get("x-idempotency-replay") === "true" };
}
function canonico(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(canonico);
  if (x && typeof x === "object") return Object.fromEntries(
    Object.entries(x).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, canonico(v)]));
  return x;
}
const iguales = (a: unknown, b: unknown) => JSON.stringify(canonico(a)) === JSON.stringify(canonico(b));
const pausa = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

// Subproceso real para la prueba de caída. No acepta credenciales por argv.
// El padre conserva run.lock; el hijo solo ejecuta la operación de la barrera.
function observarWorker(child: ReturnType<typeof spawn>): Promise<void> {
  // Capturar solo la advertencia buscada; no publicar stderr del hijo.
  let colaStderr = "";
  child.stderr!.setEncoding("utf8");
  child.stderr!.on("data", (chunk: string) => {
    const texto = colaStderr + chunk;
    if (texto.includes(WARNING_PG)) warningPgHijo = true;
    colaStderr = texto.slice(-WARNING_PG.length);
  });
  return new Promise<void>(resolve => child.once("close", () => resolve()));
}
async function worker(folder: string) {
  const m = leer(join(folder, "consumed.json"));
  exigir(m.status === "arm_durable_idempotency_started" && m.pid === process.ppid &&
    readFileSync(join(folder, "run.lock"), "utf8") === String(process.ppid), "Worker sin padre de laboratorio");
  let stdin = "";
  for await (const chunk of process.stdin) stdin += String(chunk);
  const s: Solicitud = JSON.parse(stdin);
  exigir(s.tenant === A && [PREFIJO + "crash", PREFIJO + "crash-after"].includes(s.key) && s.op === "crearPedido", "Solicitud worker inválida");
  const { pool } = await modelos(folder);
  try { await api(s); } finally { await pool.end(); }
}

async function main(folder: string) {
  // Validar antes de adquirir el lock; nunca importar modelos con URL heredada.
  const { id } = conexion(folder);
  const lock = join(folder, "run.lock");
  const consumed = join(folder, "consumed.json");
  exigir(!existsSync(consumed), "Sandbox ya consumido");
  writeFileSync(lock, String(process.pid), { flag: "wx" });
  try {
    exigir(!existsSync(consumed), "Sandbox ya consumido");
    const { db, pool, schema } = await modelos(folder);
    try {
      const negocios = await db.select({ tenant: schema.negocios.tenantId }).from(schema.negocios);
      exigir(negocios.length === 1 && negocios[0].tenant === "ferreteria-prueba", "Sandbox no está en estado inicial");
      writeFileSync(consumed, JSON.stringify({ sandbox_id: id, status: "arm_durable_idempotency_started", pid: process.pid }), { flag: "wx" });
      console.log("Sandbox aislado verificado:", id);
      const { migrate } = await import("drizzle-orm/node-postgres/migrator");
      await migrate(db, { migrationsFolder: resolve("arm/drizzle") });
      console.log("Migraciones ARM aplicadas exclusivamente al sandbox");
      const { sembrar } = await import("../arm/src/models/db/seed");
      const { crearCredencialApi, hashParametros, ejecutarIdempotente, crearTareaAtencionCliente } = await import("../arm/src/models/api-arm");
      const { transaccionApi } = await import("../arm/src/models/db");
      const { sql } = await import("drizzle-orm");
      const { OPERACIONES_API_V1 } = await import("@nova/contrato");
      await sembrar(A, "demo");
      await sembrar(B, "demo");
      const clientes = ["seq", "race", "pre", "post", "crash", "crash-after", "lost", "ttl", "other", "scope"].map(x => "sim-idem-" + x);
      await db.insert(schema.clientes).values([
        ...clientes.map(resourceId => ({ tenantId: A, resourceId })),
        ...clientes.map(resourceId => ({ tenantId: B, resourceId })),
      ]);
      const credA = await crearCredencialApi(A, { nombre: "Prueba durable A" });
      const credB = await crearCredencialApi(B, { nombre: "Prueba durable B" });
      const pedido = (name: string, tenant = A): Solicitud => ({
        tenant, token: tenant === A ? credA.clave : credB.clave, key: PREFIJO + name,
        op: "crearPedido", body: { resourceId: "sim-idem-" + name, tipoEntrega: "recojo",
          zona: null, items: [{ productoId: PRODUCTO, cantidad: 1 }] },
      });
      async function snapshot(tenant = A): Promise<Snapshot> {
        const tablas: Record<string, any[]> = {};
        for (const t of TABLAS) {
          // Lista fija, no proviene de argumentos. Auditoría API cambia en cada intento;
          // se observa aparte, no se confunde con efectos comerciales.
          const filtro = t === "auditoria" ? " and entidad <> 'api_arm'" : "";
          const r = await pool.query("select to_jsonb(t) as fila from " + t +
            " t where tenant_id=$1" + filtro + " order by to_jsonb(t)::text", [tenant]);
          tablas[t] = r.rows.map(x => x.fila);
        }
        const prod = tablas.productos.find(x => x.id === PRODUCTO);
        exigir(prod && Number.isInteger(prod.stock), "Producto de prueba ausente");
        return { stock: prod.stock, tablas };
      }
      exigir((await snapshot()).stock >= 12, "Stock inicial insuficiente para escenarios independientes");
      const delta = (antes: Snapshot, despues: Snapshot, tabla: string) =>
        despues.tablas[tabla].length - antes.tablas[tabla].length;
      function unPedido(antes: Snapshot, despues: Snapshot, codigo: string) {
        const nuevos = despues.tablas.pedidos.filter(p => !antes.tablas.pedidos.some(q => q.codigo === p.codigo));
        return delta(antes, despues, "pedidos") === 1 && nuevos[0]?.codigo === codigo &&
          nuevos[0]?.pago_estado === "pendiente" && antes.stock - despues.stock === 1 &&
          delta(antes, despues, "pedido_items") === 1 &&
          despues.tablas.pedido_items.some(x => x.pedido_codigo === codigo && x.producto_id === PRODUCTO && x.cantidad === 1) &&
          delta(antes, despues, "movimientos_stock") === 1 &&
          despues.tablas.movimientos_stock.some(x => x.referencia === codigo && x.tipo === "reserva") &&
          delta(antes, despues, "historial_pedido") === 3 &&
          despues.tablas.historial_pedido.filter(x => x.pedido_codigo === codigo).length === 3 &&
          iguales(antes.tablas.ventas, despues.tablas.ventas);
      }
      let fallos = 0;
      let pruebas = 0;
      function check(cond: unknown, label: string) {
        pruebas++;
        if (!cond) fallos++;
        console.log((cond ? "OK: " : "RED: ") + label);
      }
      async function intento(s: Solicitud): Promise<Resultado> {
        try { return await api(s); } catch { return { status: 0, body: null, replay: false }; }
      }
      async function filaIdem(s: Solicitud) {
        const r = await pool.query("select * from idempotencia_arm where tenant_id=$1 and operacion=$2 and clave=$3",
          [s.tenant, s.op, s.key]);
        exigir(r.rows.length <= 1, "Más de una fila idempotente");
        return r.rows[0] ?? null;
      }
      function hashSolicitud(s: Solicitud) {
        const def = OPERACIONES_API_V1[s.op as keyof typeof OPERACIONES_API_V1];
        return hashParametros(def.entrada.parse(s.body));
      }
      function filaCompleta(fila: any, s: Solicitud, r: Resultado) {
        return fila?.estado === "completado" && fila.hash_parametros === hashSolicitud(s) &&
          fila.status_http === r.status && iguales(fila.respuesta, r.body);
      }

      // Dos raíces simultáneas, cada una con su propia conexión. El proxy global
      // debe conservar el pid de su raíz también al entrar y salir del savepoint.
      let llegadas = 0;
      let liberarCruce!: () => void;
      const cruce = new Promise<void>(resolve => { liberarCruce = resolve; });
      async function contextoConcurrente() {
        return transaccionApi(async (tx) => {
          const inicial = (await tx.execute(sql`select pg_backend_pid() as pid`)).rows[0].pid;
          if (++llegadas === 2) liberarCruce();
          let cruzado = false;
          await Promise.race([cruce.then(() => { cruzado = true; }), pausa(5000)]);
          exigir(cruzado, "Las raíces transaccionales no se solaparon");
          const global = (await db.execute(sql`select pg_backend_pid() as pid`)).rows[0].pid;
          const hijo = await transaccionApi(async (savepoint) => {
            const explicito = (await savepoint.execute(sql`select pg_backend_pid() as pid`)).rows[0].pid;
            const implicito = (await db.execute(sql`select pg_backend_pid() as pid`)).rows[0].pid;
            return explicito === inicial && implicito === inicial;
          });
          const final = (await db.execute(sql`select pg_backend_pid() as pid`)).rows[0].pid;
          return { inicial, ok: inicial === global && hijo && final === inicial };
        });
      }
      const contextos = await Promise.allSettled([contextoConcurrente(), contextoConcurrente()]);
      exigir(contextos[0].status === "fulfilled" && contextos[1].status === "fulfilled", "Prueba de contextos no pudo finalizar");
      const [ctxA, ctxB] = [contextos[0].value, contextos[1].value];
      check(ctxA.ok && ctxB.ok && ctxA.inicial !== ctxB.inicial, "AsyncLocalStorage: raíces simultáneas y savepoints aislados");

      // Fallo comercial controlado después de escribir: el savepoint revierte
      // la tarea, la raíz conserva el error terminal y el controlador lo reproduce.
      const terminalSolicitud: Solicitud = { tenant: A, token: credA.clave, key: PREFIJO + "savepoint",
        op: "pedirPersona", body: { resourceId: "sim-idem-scope", resumen: "Prueba rollback savepoint" } };
      const antesSavepoint = await snapshot();
      const marcador = new Error("s2-savepoint-controlado");
      const terminal = { statusHttp: 422, respuesta: { codigo: "pedido_invalido", error: "Prueba sintética de savepoint" } };
      let efectoEnSavepoint = false;
      const resultadoTerminal = await ejecutarIdempotente(A, terminalSolicitud.key, terminalSolicitud.op,
        hashSolicitud(terminalSolicitud), async () => {
          try {
            await transaccionApi(async () => {
              const t = await crearTareaAtencionCliente(A, { resourceId: "sim-idem-scope", resumen: "Prueba rollback savepoint" });
              efectoEnSavepoint = t.ok && t.tareaId > 0;
              throw marcador;
            });
          } catch (e) {
            if (e !== marcador) throw e;
            return terminal;
          }
          throw new Error("No se produjo rollback de savepoint");
        });
      const terminalReplay = await api(terminalSolicitud);
      check(efectoEnSavepoint && resultadoTerminal.estado === "nuevo" && terminalReplay.status === 422 &&
        terminalReplay.replay && iguales(terminalReplay.body, terminal.respuesta) &&
        filaCompleta(await filaIdem(terminalSolicitud), terminalSolicitud, terminalReplay) &&
        iguales(antesSavepoint, await snapshot()), "savepoint: rollback tras efecto parcial y replay terminal durable");

      const s = pedido("seq");
      const base = await snapshot();
      const first = await api(s);
      exigir(first.status === 200 && typeof first.body.codigo === "string", "No se pudo crear el pedido de control");
      const committed = await snapshot();
      const replay = await api(s);
      check(replay.status === 200 && replay.replay && iguales(replay.body, first.body) &&
        unPedido(base, committed, first.body.codigo) && iguales(committed, await snapshot()), "repetición secuencial / estado completo");
      check(filaCompleta(await filaIdem(s), s, first), "fila idempotente: hash, estado, status y respuesta exactos");
      const conflict = await api({ ...s, body: { ...s.body as object, resourceId: "sim-idem-other" } });
      check(conflict.status === 422 && conflict.body.codigo === "idempotency_conflicto_parametros" &&
        iguales(committed, await snapshot()), "misma clave, otro cliente: conflicto sin revelar resultado");
      const changed = await api({ ...s, body: { ...s.body as object, items: [{ productoId: PRODUCTO, cantidad: 2 }] } });
      check(changed.status === 422 && iguales(committed, await snapshot()), "misma clave, distintos parámetros");
      const baseRace = await snapshot();
      const r = pedido("race");
      const concurrentes = await Promise.all([api(r), api(r)]);
      const ganador = concurrentes.find(x => x.status === 200);
      const retryRace = await api(r);
      check(ganador && concurrentes.every(x => x.status === 200 ? iguales(x.body, ganador.body) :
        x.status === 409 && x.body.codigo === "idempotency_en_curso") &&
        retryRace.status === 200 && iguales(retryRace.body, ganador.body) &&
        unPedido(baseRace, await snapshot(), ganador.body.codigo), "dos solicitudes concurrentes / un pedido");

      const beforeCrossA = await snapshot();
      const baseB = await snapshot(B);
      const cross = await api(pedido("seq", B));
      check(cross.status === 200 && unPedido(baseB, await snapshot(B), cross.body.codigo) &&
        (await api(s)).body.codigo === first.body.codigo && iguales(beforeCrossA, await snapshot()), "aislamiento misma clave entre negocios");
      const beforeTask = await snapshot();
      const task = { ...s, op: "pedirPersona", body: { resourceId: "sim-idem-seq", resumen: "Prueba sintética" } };
      const t1 = await api(task);
      const afterTask = await snapshot();
      const t2 = await api(task);
      check(t1.status === 200 && t2.status === 200 && iguales(t1.body, t2.body) &&
        delta(beforeTask, afterTask, "tareas_humanas") === 1 && iguales(afterTask, await snapshot()) &&
        iguales(beforeTask.tablas.pedidos, afterTask.tablas.pedidos), "aislamiento misma clave entre operaciones");

      // Inyección PRECOMMIT: historial se inserta después de reservar e insertar el pedido.
      // El trigger es de prueba y vive exclusivamente en la BD consumida.
      await pool.query("create function s2_idem_pre() returns trigger language plpgsql as $$ begin " +
        "if new.tenant_id = 's2-idempotencia-a' then raise exception 's2-idem-pre'; end if; return new; end $$");
      await pool.query("create trigger s2_idem_pre before insert on historial_pedido for each row execute function s2_idem_pre()");
      const beforePre = await snapshot();
      let pre!: Resultado;
      try { pre = await intento(pedido("pre")); }
      finally { await pool.query("drop trigger s2_idem_pre on historial_pedido"); await pool.query("drop function s2_idem_pre()"); }
      exigir(pre.status === 500 || pre.status === 0, "No se alcanzó el fallo precommit");
      check(iguales(beforePre, await snapshot()), "fallo precommit: rollback pedido, stock, historial y ventas");
      check(await filaIdem(pedido("pre")) === null, "precommit: ninguna reserva idempotente persistida");
      const retryPre = await api(pedido("pre"));
      check(retryPre.status === 200 && unPedido(beforePre, await snapshot(), retryPre.body.codigo), "fallo precommit: reintento seguro");

      // Fallo al persistir COMPLETADO: reproduciendo la frontera real (no se manipula la tabla para fabricar el caso).
      // También se activa si una futura implementación intenta INSERT completado.
      await pool.query("create function s2_idem_result() returns trigger language plpgsql as $$ begin " +
        "if new.tenant_id = 's2-idempotencia-a' and new.operacion = 'crearPedido' and new.estado = 'completado' then " +
        "if new.clave = 's2-idem-post' then raise exception 's2-idem-result'; " +
        "elsif new.clave = 's2-idem-crash' then perform pg_advisory_xact_lock(427104::bigint); end if; end if; return new; end $$");
      await pool.query("create trigger s2_idem_result before insert or update on idempotencia_arm for each row execute function s2_idem_result()");
      try {
        const beforePost = await snapshot();
        const post = await intento(pedido("post"));
        exigir(post.status === 500 || post.status === 0, "No se alcanzó el fallo al guardar resultado");
        const afterPost = await snapshot();
        check(await filaIdem(pedido("post")) === null, "fallo guardado resultado: ninguna reserva idempotente persistida");
        console.log("EVIDENCIA postcommit: pedidos antes de reintento =", delta(beforePost, afterPost, "pedidos"));
        // El trigger vuelve a fallar si no se desactiva para este caso.
        await pool.query("alter table idempotencia_arm disable trigger s2_idem_result");
        const retryPost = await api(pedido("post"));
        const afterRetry = await snapshot();
        console.log("EVIDENCIA postcommit: pedidos totales =", delta(beforePost, afterRetry, "pedidos"),
          "reserva neta =", beforePost.stock - afterRetry.stock);
        check(iguales(beforePost, afterPost) && retryPost.status === 200 &&
          unPedido(beforePost, afterRetry, retryPost.body.codigo), "fallo al guardar resultado: rollback completo y reintento único");
        await pool.query("alter table idempotencia_arm enable trigger s2_idem_result");

        // Caída REAL: conexión padre bloquea la escritura de resultado; se observa
        // pg_locks y otra conexión comprueba el commit comercial antes de matar Node.
        const beforeCrash = await snapshot();
        const blocker = await pool.connect();
        let child: ReturnType<typeof spawn> | undefined;
        let backend: number | undefined;
        try {
          await blocker.query("select pg_advisory_lock($1::bigint)", [BARRERA]);
          child = spawn(process.execPath, ["--import", "tsx", resolve(process.argv[1]), folder, "--worker"],
            { stdio: ["pipe", "ignore", "pipe"], windowsHide: true });
          const stdioCerrado = observarWorker(child);
          let spawnFailed = false;
          child.on("error", () => { spawnFailed = true; });
          child.stdin!.on("error", () => { spawnFailed = true; });
          child.stdin!.end(JSON.stringify(pedido("crash")));
          for (let n = 0; n < 200; n++) {
            const q = await pool.query("select pid from pg_locks where locktype='advisory' and not granted " +
              "and database=(select oid from pg_database where datname=current_database()) and classid=0 and objid=$1 and objsubid=1", [BARRERA]);
            if (q.rows.length === 1) { backend = q.rows[0].pid; break; }
            exigir(!spawnFailed && child.exitCode === null && child.signalCode === null, "Worker terminó antes de alcanzar la barrera");
            await pausa(100);
          }
          exigir(backend !== undefined, "No se observó barrera transaccional en PostgreSQL");
          const visible = await snapshot();
          const durante = await api(pedido("crash"));
          check(durante.status === 409 && durante.body.detalles?.requiereReconciliacion === false &&
            iguales(beforeCrash, visible) && iguales(visible, await snapshot()) && await filaIdem(pedido("crash")) === null,
            "concurrencia entre procesos: reserva activa no visible y sin segundo efecto");
          console.log("EVIDENCIA crash: pedidos visibles antes de matar Node =", delta(beforeCrash, visible, "pedidos"));
          const cerrado = new Promise<void>(resolve => child!.once("exit", () => resolve()));
          exigir(child.kill("SIGKILL"), "No se pudo terminar worker");
          await Promise.race([cerrado, pausa(5000)]);
          exigir(child.exitCode !== null || child.signalCode !== null, "Worker no terminó");
          let drenado = false;
          await Promise.race([stdioCerrado.then(() => { drenado = true; }), pausa(5000)]);
          exigir(drenado, "No se pudo observar stderr completo del worker");
          // El backend bloqueado pertenece al mismo rol aislado; terminarlo antes
          // de liberar la barrera impide que su UPDATE se complete tras la caída.
          const terminated = await pool.query("select pg_terminate_backend($1, 5000) as ok", [backend]);
          const remaining = await pool.query("select 1 from pg_stat_activity where pid=$1", [backend]);
          exigir(terminated.rows[0].ok || remaining.rowCount === 0, "No se pudo terminar backend aislado");
          backend = undefined;
        } finally {
          if (child && child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
          if (backend !== undefined) await pool.query("select pg_terminate_backend($1, 5000)", [backend]);
          try { await blocker.query("select pg_advisory_unlock($1::bigint)", [BARRERA]); }
          finally { blocker.release(); }
        }
        // Quitar la barrera antes de reintentar en el proceso padre (otro proceso).
        await pool.query("alter table idempotencia_arm disable trigger s2_idem_result");
        const afterCrash = await snapshot();
        check(await filaIdem(pedido("crash")) === null, "caída precommit: reserva inexistente tras rollback");
        const crashRetry = await api(pedido("crash"));
        console.log("EVIDENCIA crash: retry HTTP", crashRetry.status, "pedidos tras caída =", delta(beforeCrash, afterCrash, "pedidos"));
        const afterCrashRetry = await snapshot();
        check(iguales(beforeCrash, afterCrash) && crashRetry.status === 200 &&
          unPedido(beforeCrash, afterCrashRetry, crashRetry.body.codigo),
          "muerte de proceso: rollback y recuperación inmediata, sin bloqueo huérfano");
        const crashReplay = await api(pedido("crash"));
        check(crashReplay.status === 200 && crashReplay.replay &&
          iguales(crashRetry.body, crashReplay.body) && iguales(afterCrashRetry, await snapshot()) &&
          filaCompleta(await filaIdem(pedido("crash")), pedido("crash"), crashRetry),
          "muerte de proceso: resultado recuperado durable");

      } finally {
        await pool.query("drop trigger s2_idem_result on idempotencia_arm");
        await pool.query("drop function s2_idem_result()");
      }

      // Resultado durable, fallo de auditoría API antes de devolver HTTP.
      await pool.query("create function s2_idem_audit() returns trigger language plpgsql as $$ begin " +
        "if new.tenant_id='s2-idempotencia-a' and new.entidad='api_arm' and new.accion='api_v1:crearPedido' " +
        "and new.detalle->>'statusHttp'='200' then raise exception 's2-idem-audit'; end if; return new; end $$");
      await pool.query("create trigger s2_idem_audit before insert on auditoria for each row execute function s2_idem_audit()");
      const beforeLost = await snapshot();
      let lost!: Resultado;
      try { lost = await intento(pedido("lost")); }
      finally { await pool.query("drop trigger s2_idem_audit on auditoria"); await pool.query("drop function s2_idem_audit()"); }
      exigir(lost.status === 500 || lost.status === 0, "No se alcanzó fallo previo a la respuesta");
      const filaLost = await filaIdem(pedido("lost"));
      const recovered = await api(pedido("lost"));
      const recoveredAgain = await api(pedido("lost"));
      check(recovered.status === 200 && recovered.replay && unPedido(beforeLost, await snapshot(), recovered.body.codigo) &&
        filaCompleta(filaLost, pedido("lost"), recovered) && iguales(filaLost, await filaIdem(pedido("lost"))) &&
        recoveredAgain.replay && iguales(recoveredAgain.body, recovered.body), "resultado guardado / respuesta perdida");

      // Caída REAL después del commit y antes de devolver HTTP: la auditoría API
      // se ejecuta fuera de la raíz. Bloquearla permite observar la fila durable
      // desde otra conexión mientras el proceso todavía no puede responder.
      const solicitudPost = pedido("crash-after");
      const basePost = await snapshot();
      const bloqueoPost = await pool.connect();
      let hijoPost: ReturnType<typeof spawn> | undefined;
      let backendPost: number | undefined;
      let filaPost: any;
      let estadoPost!: Snapshot;
      let funcionPost = false;
      let triggerPost = false;
      try {
        await bloqueoPost.query("select pg_advisory_lock($1::bigint)", [BARRERA_POST]);
        await pool.query("create function s2_idem_after_commit() returns trigger language plpgsql as $s2post$ begin " +
          "if new.tenant_id='s2-idempotencia-a' and new.entidad='api_arm' and new.accion='api_v1:crearPedido' " +
          "and new.detalle->>'statusHttp'='200' then perform pg_advisory_xact_lock(427105::bigint); end if; return new; end; $s2post$");
        funcionPost = true;
        await pool.query("create trigger s2_idem_after_commit before insert on auditoria for each row execute function s2_idem_after_commit()");
        triggerPost = true;
        try {
          hijoPost = spawn(process.execPath, ["--import", "tsx", resolve(process.argv[1]), folder, "--worker"],
            { stdio: ["pipe", "ignore", "pipe"], windowsHide: true });
          const cierrePost = observarWorker(hijoPost);
          let errorHijo = false;
          hijoPost.on("error", () => { errorHijo = true; });
          hijoPost.stdin!.on("error", () => { errorHijo = true; });
          hijoPost.stdin!.end(JSON.stringify(solicitudPost));
          for (let n = 0; n < 200; n++) {
            const q = await pool.query("select l.pid from pg_locks l join pg_stat_activity a on a.pid=l.pid " +
              "where l.locktype='advisory' and not l.granted and a.datname=current_database() and a.usename=current_user " +
              "and l.classid=0 and l.objid=$1 and l.objsubid=1", [BARRERA_POST]);
            if (q.rows.length === 1) { backendPost = q.rows[0].pid; break; }
            exigir(!errorHijo && hijoPost.exitCode === null && hijoPost.signalCode === null, "Worker postcommit terminó prematuramente");
            await pausa(100);
          }
          exigir(backendPost !== undefined, "No se observó barrera de auditoría postcommit");
          filaPost = await filaIdem(solicitudPost);
          estadoPost = await snapshot();
          check(filaPost?.estado === "completado" && filaPost.status_http === 200 &&
            filaPost.hash_parametros === hashSolicitud(solicitudPost) &&
            unPedido(basePost, estadoPost, filaPost.respuesta?.codigo),
            "postcommit: resultado y único efecto visibles antes de matar worker");
          exigir(hijoPost.kill("SIGKILL"), "No se pudo terminar worker postcommit");
          let cerradoPost = false;
          await Promise.race([cierrePost.then(() => { cerradoPost = true; }), pausa(5000)]);
          exigir(cerradoPost, "Worker postcommit no cerró");
          const terminado = await pool.query("select pg_terminate_backend($1, 5000) as ok", [backendPost]);
          const restante = await pool.query("select 1 from pg_stat_activity where pid=$1", [backendPost]);
          exigir(terminado.rows[0].ok || restante.rowCount === 0, "Backend postcommit no terminó");
          backendPost = undefined;
        } finally {
          if (hijoPost && hijoPost.exitCode === null && hijoPost.signalCode === null) hijoPost.kill("SIGKILL");
          if (backendPost !== undefined) await pool.query("select pg_terminate_backend($1, 5000)", [backendPost]);
        }
      } finally {
        // Soltar barrera antes del DDL incluso si el backend no fue localizado.
        try { await bloqueoPost.query("select pg_advisory_unlock($1::bigint)", [BARRERA_POST]); }
        finally { bloqueoPost.release(); }
        if (triggerPost) await pool.query("drop trigger s2_idem_after_commit on auditoria");
        if (funcionPost) await pool.query("drop function s2_idem_after_commit()");
      }
      const postReplay = await api(solicitudPost);
      check(postReplay.status === 200 && postReplay.replay && filaCompleta(filaPost, solicitudPost, postReplay) &&
        iguales(filaPost, await filaIdem(solicitudPost)) && iguales(estadoPost, await snapshot()),
        "muerte real postcommit: replay desde otro proceso sin segundo efecto ni cambio de fila");

      // TTL histórico: una clave ya utilizada nunca autoriza otra escritura.
      const ttl = pedido("ttl");
      const ttlFirst = await api(ttl);
      exigir(ttlFirst.status === 200, "No se pudo preparar TTL completado");
      const beforeTTL = await snapshot();
      await pool.query("update idempotencia_arm set expira_en=now()-interval '1 second' where tenant_id=$1 and clave=$2 and operacion='crearPedido' and estado='completado'", [A, ttl.key]);
      const ttlRetry = await api(ttl);
      check(ttlRetry.status === 200 && ttlRetry.replay && iguales(ttlRetry.body, ttlFirst.body) &&
        iguales(beforeTTL, await snapshot()), "TTL completado: conservar resultado, nunca reejecutar");

      // Estado legado: se desconoce si existió un commit comercial. No fabricar
      // un resultado ni permitir repetición automática aun con expira_en vencido.
      const huerfana = pedido("other");
      const hash = hashParametros(OPERACIONES_API_V1.crearPedido.entrada.parse(huerfana.body));
      await db.insert(schema.idempotenciaArm).values({
        tenantId: A, clave: huerfana.key, operacion: huerfana.op, hashParametros: hash,
        estado: "en_curso", expiraEn: new Date(Date.now() - 1000),
      });
      const beforeLegacy = await snapshot();
      const legacy = await api(huerfana);
      const legacyAgain = await api(huerfana);
      const legacyConflict = await api({ ...huerfana, body: { ...huerfana.body as object, resourceId: "sim-idem-scope" } });
      check(legacy.status === 409 && legacy.body.detalles?.requiereReconciliacion === true &&
        legacyAgain.status === 409 && legacyConflict.status === 422 && iguales(beforeLegacy, await snapshot()),
        "clave huérfana histórica vencida: reconciliación, cero nuevas escrituras");

      // Resto de las siete escrituras. Inyectar fallo en la persistencia del
      // resultado para cada una, verificar snapshot intacto, éxito y replay.
      async function falloYReplay(op: string, body: unknown): Promise<Resultado> {
        const solicitud: Solicitud = { tenant: A, token: credA.clave, op, key: PREFIJO + "green-" + op, body };
        const antes = await snapshot();
        await pool.query("create function s2_idem_todas() returns trigger language plpgsql as $$ begin " +
          "if new.tenant_id='s2-idempotencia-a' and new.clave like 's2-idem-green-%' and new.estado='completado' " +
          "then raise exception 's2-idem-todas'; end if; return new; end $$");
        await pool.query("create trigger s2_idem_todas before insert or update on idempotencia_arm for each row execute function s2_idem_todas()");
        let fallo!: Resultado;
        try { fallo = await intento(solicitud); }
        finally { await pool.query("drop trigger s2_idem_todas on idempotencia_arm"); await pool.query("drop function s2_idem_todas()"); }
        check(fallo.status === 500 && iguales(antes, await snapshot()) && await filaIdem(solicitud) === null, op + ": fallo de resultado revierte todo y no deja reserva");
        const ok = await api(solicitud);
        exigir(ok.status === 200, op + ": no se pudo preparar operación positiva (HTTP " + ok.status + ")");
        const despues = await snapshot();
        const filaOk = await filaIdem(solicitud);
        const repetido = await api(solicitud);
        check(!iguales(antes, despues) && repetido.status === 200 && repetido.replay &&
          iguales(ok.body, repetido.body) && iguales(despues, await snapshot()) && filaCompleta(filaOk, solicitud, ok) &&
          iguales(filaOk, await filaIdem(solicitud)), op + ": efecto real y replay sin duplicar ni alterar fila");
        return ok;
      }

      await falloYReplay("pedirPersona", { resourceId: "sim-idem-scope", resumen: "Prueba durable de tarea" });
      const cancelado = await falloYReplay("cancelarPedido", { resourceId: "sim-idem-seq", codigo: first.body.codigo });
      check(cancelado.body.stockRestaurado === true, "cancelación legítima restaura inventario");
      const scope = pedido("scope");
      const entrega = await api({ ...scope, body: { ...scope.body as object, tipoEntrega: "delivery" } });
      exigir(entrega.status === 200, "No se pudo crear pedido delivery para comprobante");
      const codigo = entrega.body.codigo;
      const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aTjQAAAAASUVORK5CYII=";
      const beforeReceipt = await snapshot();
      const recibo = await falloYReplay("registrarComprobante", {
        resourceId: "sim-idem-scope", imagenBase64: png,
        datosLeidos: { montoBs: entrega.body.total_bs, fechaOperacion: new Date().toISOString().slice(0, 10), nroOperacion: "S2-IDEM-OP", destinatario: "Prueba" },
      });
      const { aprobarComprobante, leerImagenComprobanteDb } = await import("../arm/src/models/pagos");
      const afterReceipt = await snapshot();
      const img = await leerImagenComprobanteDb(A, recibo.body.comprobanteId);
      check(recibo.body.estado === "por_validar" && delta(beforeReceipt, afterReceipt, "comprobantes") === 1 &&
        delta(beforeReceipt, afterReceipt, "imagenes_comprobante") === 1 &&
        iguales(beforeReceipt.tablas.ventas, afterReceipt.tablas.ventas) &&
        afterReceipt.tablas.pedidos.find(p => p.codigo === codigo)?.pago_estado === "por_validar" &&
        img?.toString("base64") === png && await leerImagenComprobanteDb(B, recibo.body.comprobanteId) === null,
        "comprobante privado atómico, no aprueba ni vende, bytes y tenant correctos");
      const aprob = await aprobarComprobante(A, recibo.body.comprobanteId, "operador-prueba");
      exigir(aprob.ok, "Aprobación humana de prueba falló");
      check(delta(afterReceipt, await snapshot(), "ventas") === 1, "solo aprobación humana registra venta");
      await falloYReplay("registrarDatosDelivery", {
        resourceId: "sim-idem-scope", texto: "Av. Banzer km 4 casa 12, cel 70012345", pedidoCodigo: codigo,
      });
      const { cotizarEnvioDePedido, avanzarEntrega } = await import("../arm/src/models/pedidos");
      exigir((await cotizarEnvioDePedido(A, codigo, {
        costoClienteBs: 25, transportista: "Transporte de prueba", usuario: "operador-prueba",
      })).ok, "No se pudo preparar cotización del envío");
      await falloYReplay("elegirPagoEnvio", { resourceId: "sim-idem-scope", modalidad: "directo", pedidoCodigo: codigo });
      for (let i = 0; i < 3; i++) await avanzarEntrega(A, codigo, "operador-prueba");
      await falloYReplay("solicitarDevolucion", {
        resourceId: "sim-idem-scope", pedidoCodigo: codigo, motivo: "Prueba sintética", items: [{ productoId: PRODUCTO, cantidad: 1 }],
      });

      // Errores de dominio también tienen resultado estable y no dejan efecto.
      const invalid = { ...pedido("other"), key: PREFIJO + "invalid", body: {
        resourceId: "sim-idem-other", tipoEntrega: "recojo", zona: null, items: [{ productoId: "NO-EXISTE", cantidad: 1 }],
      } };
      const beforeError = await snapshot();
      const error = await api(invalid);
      const errorReplay = await api(invalid);
      check(error.status === 422 && errorReplay.status === 422 && errorReplay.replay &&
        iguales(error.body, errorReplay.body) && iguales(beforeError, await snapshot()) &&
        filaCompleta(await filaIdem(invalid), invalid, error),
        "error comercial terminal: rollback y replay estable");
      const audit = await pool.query("select count(*)::int as n from auditoria where tenant_id=$1 and entidad='api_arm' and detalle->>'idempotenteRepetido'='true'", [A]);
      check(audit.rows[0].n > 0, "auditoría de replays");
      await new Promise<void>(resolve => setImmediate(resolve));
      console.log("EVIDENCIA pg: warning padre =", warningPgPadre, "warning hijo =", warningPgHijo);
      check(!warningPgPadre && !warningPgHijo, "sin consultas simultáneas pg sobre una conexión transaccional");
      console.log("ARM #4: assertions=" + pruebas + " passed=" + (pruebas - fallos) + " failed=" + fallos);
      process.exitCode = fallos ? 1 : 0;
    } finally { await pool.end(); }
  } finally { unlinkSync(lock); }
}
(async () => {
  exigir(process.argv.length === 3 || (process.argv.length === 4 && process.argv[3] === "--worker"), "Indica un directorio de sandbox nuevo");
  const folder = resolve(process.argv[2]);
  if (process.argv[3] === "--worker") await worker(folder);
  else await main(folder);
})().catch(e => {
  // Mostrar solo SQLSTATE estructurado; nunca mensajes SQL, parámetros o URLs.
  const codigo = e && typeof e === "object" && "code" in e && typeof e.code === "string" && /^[0-9A-Z]{5}$/.test(e.code) ? e.code : null;
  console.error(e instanceof Preparacion ? "Preparación/inyección: " + e.message : "Prueba detenida: " + (e instanceof Error ? e.name : "Error") + (codigo ? " SQLSTATE=" + codigo : ""));
  process.exitCode = 2;
});
