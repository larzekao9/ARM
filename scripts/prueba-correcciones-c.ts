/**
 * Pruebas de regresión para el bloque C de CORRECCIONES.md (C1–C5).
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

const RAIZ = resolve(process.cwd());
const NOVA = resolve(RAIZ, "../agente-fusion");

let mal = 0;
function caso(nombre: string, fn: () => void) {
  try {
    fn();
    console.log(`✅ ${nombre}`);
  } catch (err) {
    mal++;
    console.log(`❌ ${nombre}:`, err instanceof Error ? err.message : err);
  }
}

caso("C1: docker-compose tiene servicio crear_bases y migrar_nova depende de él", () => {
  const yml = readFileSync(resolve(RAIZ, "despliegue/docker-compose.yml"), "utf8");
  assert.ok(yml.includes("crear_bases:"), "Falta servicio crear_bases en docker-compose.yml");
  const idxMigrarNova = yml.indexOf("migrar_nova:");
  const idxArm = yml.indexOf("\n  arm:");
  assert.ok(idxMigrarNova > 0 && idxArm > idxMigrarNova);
  const bloqueMigrarNova = yml.slice(idxMigrarNova, idxArm);
  assert.ok(
    bloqueMigrarNova.includes("crear_bases:") && bloqueMigrarNova.includes("service_completed_successfully"),
    "migrar_nova debe depender de crear_bases con service_completed_successfully",
  );
});

caso("C2: Dockerfile.arm trae postgresql-client-16 y respaldar.sh respalda NOVA_STORAGE_DIR sin ocultar errores", () => {
  const dfArm = readFileSync(resolve(RAIZ, "despliegue/Dockerfile.arm"), "utf8");
  assert.ok(
    dfArm.includes("postgresql-client-16") && dfArm.includes("apt.postgresql.org"),
    "Dockerfile.arm debe instalar postgresql-client-16 desde el repositorio oficial de PostgreSQL",
  );

  const resp = readFileSync(resolve(RAIZ, "scripts/respaldar.sh"), "utf8");
  assert.ok(resp.includes("NOVA_STORAGE_DIR"), "respaldar.sh debe respaldar NOVA_STORAGE_DIR");
  assert.ok(
    !/pg_restore[^\n]*\|\|\s*true/.test(resp),
    "respaldar.sh --comprobar no debe silenciar errores de pg_restore con || true",
  );
  const idxNovaDump = resp.indexOf('NOVA_DATABASE_URL:-');
  const idxConteosNova = resp.indexOf('conteos_nova.txt', idxNovaDump);
  assert.ok(idxNovaDump > 0 && idxConteosNova > idxNovaDump);
  const bloqueNovaConteos = resp.slice(idxNovaDump, idxConteosNova);
  assert.ok(
    !bloqueNovaConteos.includes('|| echo "0"'),
    "respaldar.sh no debe convertir errores de conteo de Nova en 0",
  );

  const yml = readFileSync(resolve(RAIZ, "despliegue/docker-compose.yml"), "utf8");
  assert.ok(
    yml.includes("NOVA_STORAGE_DIR:") && yml.includes(":ro"),
    "trabajos debe montar nova_storage de solo lectura y definir NOVA_STORAGE_DIR",
  );
});

caso("C3: comandos admin/cuenta/eventos usan --env-file-if-exists=.env.local y corren sin .env.local", () => {
  const pkg = JSON.parse(readFileSync(resolve(RAIZ, "package.json"), "utf8")) as {
    scripts: Record<string, string>;
  };
  for (const name of ["admin:crear", "admin:restablecer", "cuenta:clave", "eventos:enviar", "eventos:destino"]) {
    const cmd = pkg.scripts[name] ?? "";
    assert.ok(
      cmd.includes("--env-file-if-exists=.env.local"),
      `Script ${name} debe usar --env-file-if-exists=.env.local (actual: ${cmd})`,
    );
  }

  // Comprobar ejecución real en una carpeta temporal SIN .env.local
  const dirTmp = mkdtempSync(resolve(tmpdir(), "np-c3-"));
  try {
    const scriptTmp = resolve(dirTmp, "ok.ts");
    writeFileSync(scriptTmp, 'console.log("C3_OK");\n');
    const out = execFileSync(
      resolve(RAIZ, "node_modules/.bin/tsx"),
      ["--env-file-if-exists=.env.local", scriptTmp],
      { cwd: dirTmp, encoding: "utf8" },
    );
    assert.ok(out.includes("C3_OK"));
  } finally {
    rmSync(dirTmp, { recursive: true, force: true });
  }
});

caso("C4: Nova arranca sin uv run y ambas imágenes crean usuario con carpeta propia", () => {
  const dfNova = readFileSync(resolve(RAIZ, "despliegue/Dockerfile.nova"), "utf8");
  assert.ok(!dfNova.includes("uv run"), "Dockerfile.nova no debe usar uv run en CMD");
  assert.ok(dfNova.includes("/app/.venv/bin/uvicorn"), "Dockerfile.nova debe ejecutar /app/.venv/bin/uvicorn");
  assert.ok(/useradd[^\n]*-m/.test(dfNova), "Dockerfile.nova debe crear el usuario con carpeta propia (-m)");

  const dfArm = readFileSync(resolve(RAIZ, "despliegue/Dockerfile.arm"), "utf8");
  assert.ok(/useradd[^\n]*-m/.test(dfArm), "Dockerfile.arm debe crear el usuario con carpeta propia (-m)");

  const yml = readFileSync(resolve(RAIZ, "despliegue/docker-compose.yml"), "utf8");
  assert.ok(!yml.includes('"uv", "run"'), "docker-compose.yml no debe usar uv run en migrar_nova");
  assert.ok(yml.includes("/app/.venv/bin/alembic"), "migrar_nova debe ejecutar /app/.venv/bin/alembic");
});

caso("C5: .dockerignore, healthcheck de trabajos, variables en compose, Nova sin ARM_API_KEY y README", () => {
  for (const dir of [RAIZ, NOVA]) {
    const p = resolve(dir, ".dockerignore");
    assert.ok(existsSync(p), `Falta .dockerignore en ${dir}`);
    const txt = readFileSync(p, "utf8");
    for (const pat of [".env*", ".git", "node_modules", ".next", ".venv", "local", "storage"]) {
      assert.ok(txt.includes(pat), `.dockerignore en ${dir} debe ignorar ${pat}`);
    }
  }

  const yml = readFileSync(resolve(RAIZ, "despliegue/docker-compose.yml"), "utf8");
  const idxArm = yml.indexOf("\n  arm:");
  const idxTrabajos = yml.indexOf("\n  trabajos:");
  const idxNova = yml.indexOf("\n  nova:");
  const bloqueArm = yml.slice(idxArm, idxTrabajos);
  const bloqueTrabajos = yml.slice(idxTrabajos, idxNova);
  const bloqueNova = yml.slice(idxNova);

  assert.ok(bloqueArm.includes("RESPALDO_EXTERNO_COMANDO:"), "arm debe recibir RESPALDO_EXTERNO_COMANDO");
  assert.ok(bloqueTrabajos.includes("PANEL_SECRET:"), "trabajos debe recibir PANEL_SECRET");
  assert.ok(bloqueTrabajos.includes("ARM_URL_PUBLICA:"), "trabajos debe recibir ARM_URL_PUBLICA");
  assert.ok(bloqueTrabajos.includes("healthcheck:"), "trabajos debe tener healthcheck");
  assert.ok(!bloqueNova.includes("ARM_API_KEY:?"), "ARM_API_KEY no debe ser obligatoria en docker-compose");

  const mainPy = readFileSync(resolve(NOVA, "src/nova/main.py"), "utf8");
  const idxMs = mainPy.indexOf("def missing_secrets");
  const idxCa = mainPy.indexOf("def create_app");
  assert.ok(
    !mainPy.slice(idxMs, idxCa).includes('"ARM_API_KEY"'),
    "Nova missing_secrets no debe exigir ARM_API_KEY en una instalación nueva",
  );

  const readme = readFileSync(resolve(RAIZ, "despliegue/README.md"), "utf8");
  assert.ok(/restaurar/i.test(readme) && readme.includes("pg_restore"), "README debe explicar cómo restaurar una copia");
});

if (mal > 0) {
  console.error(`\n${mal} prueba(s) del bloque C fallaron.`);
  process.exit(1);
}
console.log("\nTodas las pruebas del bloque C pasaron.");
