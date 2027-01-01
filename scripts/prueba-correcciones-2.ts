/** Pruebas de CORRECCIONES-2.md (puntos 1, 2, 3, 4 y 6). Solo usa bases temporales que crea y borra. */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join, resolve } from "node:path";
import { db, schema } from "../arm/src/models/db";
import { crearNegocioYCuenta } from "../arm/src/models/cuentas";
import * as plataforma from "../arm/src/models/plataforma";
import { puedeEncenderAgente } from "../arm/src/casos-de-uso/mi-agente";

const RAIZ = resolve(process.cwd());
const ID = `c2_${process.pid}`;
const TMP = mkdtempSync(join(tmpdir(), "np-c2-"));
const ARM = `${ID}_arm`, NOVA = `${ID}_nova`;
const url = (b: string) => `postgresql://${userInfo().username}@localhost:5432/${b}`;
const sql = (base: string, q: string) => execFileSync("psql", ["-XAt", "-v", "ON_ERROR_STOP=1", "-d", base, "-c", q], { encoding: "utf8" }).trim();
const bases = () => sql("postgres", `select datname from pg_database where datname like '${ID}%' or datname like 'nova%respaldo_check_%' order by 1`).split("\n").filter(Boolean);

let mal = 0;
async function caso(nombre: string, fn: () => unknown) {
  try {
    await fn();
    console.log(`✅ ${nombre}`);
  } catch (e) {
    mal++;
    console.log(`❌ ${nombre}:`, e instanceof Error ? e.message : e);
  }
}

// PGHOST inválido = como en el contenedor, donde no hay un Postgres local.
const entorno = {
  ...process.env,
  PGHOST: "/no-existe",
  DATABASE_URL: url(ARM),
  NOVA_DATABASE_URL: url(NOVA),
  RESPALDO_DIR: join(TMP, "copias"),
  STORAGE_DIR: join(TMP, "storage"),
  NOVA_STORAGE_DIR: join(TMP, "nova-storage"),
  RESPALDO_EXTERNO_COMANDO: "",
};
const correr = (guion: string, args: string[] = [], env: Record<string, string> = {}) => {
  const r = spawnSync("bash", [`scripts/${guion}`, ...args], { cwd: RAIZ, env: { ...entorno, ...env }, encoding: "utf8" });
  return { ok: r.status === 0, texto: r.stdout + r.stderr };
};

async function copias() {
  for (const b of [ARM, NOVA]) execFileSync("createdb", [b]);
  for (const t of ["pedidos", "ventas", "productos", "comprobantes"]) sql(ARM, `create table ${t}(id int); insert into ${t} select generate_series(1,3)`);
  for (const t of ["tenants", "customers", "conversations", "inbox_messages", "outbox_messages"]) sql(NOVA, `create table ${t}(id int); insert into ${t} select generate_series(1,2)`);
  for (const [d, f] of [["storage/productos", "foto.txt"], ["nova-storage/receipts", "recibo.txt"]]) {
    mkdirSync(join(TMP, d), { recursive: true });
    writeFileSync(join(TMP, d, f), "original");
  }
  let copia = "";

  await caso("1: la copia y --comprobar funcionan sin Postgres local y no dejan bases", () => {
    const antes = bases();
    const r = correr("respaldar.sh");
    assert.ok(r.ok, r.texto);
    copia = readdirSync(entorno.RESPALDO_DIR).find((n) => n.startsWith("auto-"))!;
    const c = correr("respaldar.sh", ["--comprobar"]);
    assert.ok(c.ok && c.texto.includes("verificada"), c.texto);
    assert.deepEqual(bases(), antes);
  });

  await caso("1: la clave de la URL se decodifica y no aparece en la salida", () => {
    const r = spawnSync("bash", ["-c", '. scripts/pg-url.sh; con_url "$U" bash -c \'printf "%s|%s|%s|%s|%s" "$PGHOST" "$PGPORT" "$PGUSER" "$PGPASSWORD" "$PGDATABASE"\''], {
      cwd: RAIZ, encoding: "utf8", env: { ...process.env, U: "postgresql://us%40r:a%2Fb%27%24x%20y@servidor:6543/mi_base?sslmode=require" },
    });
    assert.equal(r.stdout, "servidor|6543|us@r|a/b'$x y|mi_base");
    const malo = correr("respaldar.sh", [], { DATABASE_URL: "postgresql://u:clave-secreta@localhost:1/x" });
    assert.ok(!malo.ok && !malo.texto.includes("clave-secreta"), malo.texto);
  });

  await caso("2: sin --confirmar no cambia nada", () => {
    sql(ARM, "delete from pedidos");
    const r = correr("restaurar.sh", [copia]);
    assert.ok(r.ok && r.texto.includes("No se cambió nada"), r.texto);
    assert.equal(sql(ARM, "select count(*) from pedidos"), "0");
  });

  await caso("2: una copia dañada se rechaza sin tocar las bases", () => {
    const rota = join(TMP, "rota");
    execFileSync("cp", ["-R", join(entorno.RESPALDO_DIR, copia), rota]);
    writeFileSync(join(rota, "nova.dump"), "dañado");
    const r = correr("restaurar.sh", [rota, "--confirmar"]);
    assert.ok(!r.ok, "debía fallar");
    assert.equal(sql(ARM, "select count(*) from pedidos"), "0");
    writeFileSync(join(rota, "nova.dump"), readFileSync(join(entorno.RESPALDO_DIR, copia, "nova.dump")));
    writeFileSync(join(rota, "conteos_nova.txt"), "tenants=99\n");
    const r2 = correr("restaurar.sh", [rota, "--confirmar"]);
    assert.ok(!r2.ok && r2.texto.includes("no coincide"), r2.texto);
    assert.deepEqual(bases(), [ARM, NOVA]);
  });

  await caso("2: restaura las dos bases y los archivos, y guarda las bases anteriores", () => {
    sql(NOVA, "drop table customers");
    rmSync(join(TMP, "storage/productos/foto.txt"));
    writeFileSync(join(TMP, "nova-storage/receipts/recibo.txt"), "cambiado");
    writeFileSync(join(TMP, "storage/productos/nuevo.txt"), "posterior");
    const r = correr("restaurar.sh", [copia, "--confirmar"]);
    assert.ok(r.ok, r.texto);
    assert.equal(sql(ARM, "select count(*) from pedidos"), "3");
    assert.equal(sql(NOVA, "select count(*) from customers"), "2");
    assert.equal(readFileSync(join(TMP, "storage/productos/foto.txt"), "utf8"), "original");
    assert.equal(readFileSync(join(TMP, "nova-storage/receipts/recibo.txt"), "utf8"), "original");
    assert.ok(existsSync(join(TMP, "storage/productos/nuevo.txt")), "no debe borrar archivos actuales");
    const viejas = bases().filter((b) => b.includes("_antes_"));
    assert.equal(viejas.length, 2);
    assert.equal(sql(viejas.find((b) => b.startsWith(ARM))!, "select count(*) from pedidos"), "0");
    assert.equal(bases().filter((b) => b.includes("_nueva_")).length, 0);
  });
}

async function raizYSistema() {
  await caso("3: raíz, fotos y /admin/sistema funcionan desde arm/ y sin la carpeta pruebas/", () => {
    const falsa = join(TMP, "servidor");
    for (const d of ["arm", "packages", "local/backups/auto-20270101-100000"]) mkdirSync(join(falsa, d), { recursive: true });
    for (const f of ["package.json", "arm/package.json", "local/backups/.trabajos-ok"]) writeFileSync(join(falsa, f), "{}");
    const guion = join(TMP, "ver.ts");
    writeFileSync(guion, `import { cargarSistemaAdmin } from ${JSON.stringify(join(RAIZ, "arm/src/controllers/admin/datos"))};
import { raizStorage } from ${JSON.stringify(join(RAIZ, "arm/src/models/almacen"))};
cargarSistemaAdmin().then((s) => { console.log(JSON.stringify({ c: !!s.ultimaCopia, t: !!s.ultimaPasadaTrabajos, r: raizStorage() })); process.exit(0); });`);
    const env = { ...process.env, AGENTE_URL: "" };
    delete (env as Record<string, string | undefined>).RESPALDO_DIR;
    for (const cwd of [falsa, join(falsa, "arm")]) {
      const s = execFileSync(join(RAIZ, "node_modules/.bin/tsx"), ["--tsconfig", join(RAIZ, "tsconfig.json"), guion], { cwd, encoding: "utf8", env });
      const v = JSON.parse(s.trim().split("\n").pop()!);
      assert.ok(v.c && v.t, `desde ${cwd}: ${s}`);
      assert.ok(v.r.endsWith("servidor/local/storage"), v.r);
    }
  });
}

async function imagen() {
  await caso("7: con solo lo que copia la imagen, los guiones del servidor encuentran sus módulos", () => {
    const docker = readFileSync("despliegue/Dockerfile.arm", "utf8").split(" AS runner")[1];
    const copiado = [...docker.matchAll(/\/app\/([\w.-]+)(?=\s)/g)].map((m) => m[1]).filter((n) => existsSync(join(RAIZ, n)));
    assert.ok(copiado.includes("scripts") && copiado.includes("arm"), copiado.join());
    const img = join(TMP, "imagen");
    mkdirSync(img);
    for (const n of new Set(copiado)) {
      if (n === "node_modules") symlinkSync(join(RAIZ, n), join(img, n));
      else execFileSync("rsync", ["-a", "--exclude", "node_modules", "--exclude", ".next", "--exclude", ".env*", join(RAIZ, n), img]);
    }
    const corre = (args: string[]) => spawnSync(join(img, "node_modules/.bin/tsx"), args, { cwd: img, encoding: "utf8", env: { ...process.env, AGENTE_URL: "", RESPALDO_AUTOMATICO: "0" } });
    const guion = join(img, "scripts/ver.ts");
    writeFileSync(guion, readFileSync(join(img, "scripts/enviar-eventos.ts"), "utf8").replace(/\nmain\(\);\s*$/, '\nvoid main; console.log("CARGA_OK"); process.exit(0);\n'));
    const t = corre([guion]);
    assert.ok(t.stdout.includes("CARGA_OK"), t.stderr.slice(0, 400));
    for (const g of ["admin-crear", "admin-restablecer", "restablecer-clave"]) {
      const r = corre([`scripts/${g}.ts`]);
      assert.ok(!/Cannot find module|ERR_MODULE/.test(r.stderr), `${g}: ${r.stderr.slice(0, 400)}`);
    }
  });
}

async function cobros() {
  let n = 0;
  const negocio = async () => {
    const a = await crearNegocioYCuenta({ nombreNegocio: `C2 ${ID} ${++n}`, rubro: "Tienda", nombre: "Ana", email: `${ID}_${n}@ejemplo.bo`, clave: "clave-prueba-12345", plan: "prueba" });
    assert.ok(a.ok);
    return (a as { tenantId: string }).tenantId;
  };
  const cobrar = async (tenantId: string, planId: string, hasta: string) =>
    (await plataforma.registrarCobro({ tenantId, planId, montoBs: 199, metodo: "qr", referencia: "", desde: "2025-12-01", hasta, idempotencia: randomUUID(), registradoPor: "a" })).cobroId;
  const anular = (id: number) => plataforma.anularCobro(id, "Error de carga", "a");
  const plan = (t: string, p: string, v: string | null) => plataforma.cambiarPlanNegocio(t, p, "a", v);
  const queda = async (t: string, p: string, v: string | null) => {
    const s = await plataforma.leerSuscripcion(t);
    assert.deepEqual([s.planId, s.venceEn], [p, v]);
  };

  await caso("4: el segundo cobro anulado devuelve el cambio hecho entre los dos", async () => {
    const t = await negocio();
    await plan(t, "prueba", "2027-01-15");
    await anular(await cobrar(t, "pro", "2027-02-15"));
    await queda(t, "prueba", "2027-01-15");
    await plan(t, "basico", "2027-06-30");
    await anular(await cobrar(t, "pro", "2027-07-30"));
    await queda(t, "basico", "2027-06-30");
  });
  await caso("4: dos cobros anulados en cualquier orden vuelven a lo anterior", async () => {
    for (const alReves of [false, true]) {
      const t = await negocio();
      await plan(t, "prueba", "2027-01-15");
      const ids = [await cobrar(t, "basico", "2027-02-15"), await cobrar(t, "pro", "2027-03-15")];
      if (alReves) ids.reverse();
      await anular(ids[0]);
      await queda(t, alReves ? "basico" : "pro", alReves ? "2027-02-15" : "2027-03-15");
      await anular(ids[1]);
      await queda(t, "prueba", "2027-01-15");
    }
  });
  await caso("4: un cambio manual posterior se conserva, también con otro cobro válido", async () => {
    const t = await negocio();
    await plan(t, "prueba", "2027-01-15");
    await cobrar(t, "basico", "2027-02-15");
    const malo = await cobrar(t, "pro", "2027-03-15");
    await plan(t, "basico", "2027-08-31");
    await anular(malo);
    await queda(t, "basico", "2027-08-31");
  });
  await caso("4: una reactivación posterior se conserva", async () => {
    const t = await negocio();
    await plan(t, "basico", "2026-01-15");
    const c = await cobrar(t, "pro", "2026-02-15");
    await plataforma.reactivarNegocio(t, "a", "2099-01-31");
    await anular(c);
    await queda(t, "basico", "2099-01-31");
  });
  await caso("4: quien no tenía vencimiento vuelve a no tenerlo", async () => {
    const t = await negocio();
    await plan(t, "basico", null);
    await anular(await cobrar(t, "pro", "2027-02-15"));
    await queda(t, "basico", null);
  });
  await caso("6: sin respuesta de Nova no enciende ni pide conectar WhatsApp", async () => {
    const t = await negocio();
    const [cat] = await db.insert(schema.categorias).values({ tenantId: t, nombre: "General C2", slug: "general-c2" }).returning({ id: schema.categorias.id });
    await db.insert(schema.productos).values({ tenantId: t, id: "p1", nombre: "Martillo", categoriaId: cat.id, marca: "", descripcion: "", precioBs: 10, stock: 1, mayoreoDesdeUnidades: 10 });
    const r = await puedeEncenderAgente(t, "desconocido");
    assert.deepEqual(r, { ok: false, error: "No pudimos consultar el estado. Intente de nuevo." });
    assert.equal((await puedeEncenderAgente(t, "conectado")).ok, true);
    const pantalla = readFileSync("arm/src/controllers/mi-agente.ts", "utf8");
    assert.ok(pantalla.includes('est.datos.canal.estado : "desconocido"'), "el panel debe pasar «desconocido»");
  });
}

async function main() {
  try {
    await copias();
    await raizYSistema();
    await imagen();
    await cobros();
  } finally {
    for (const b of bases().filter((x) => x.startsWith(ID))) execFileSync("dropdb", ["--force", b]);
    rmSync(TMP, { recursive: true, force: true });
  }
  console.log(mal ? `\n❌ ${mal} prueba(s) fallaron.` : "\nTodas las pruebas de CORRECCIONES-2 pasaron.");
  process.exit(mal ? 1 : 0);
}
main();
