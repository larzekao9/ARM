# Lee una URL de PostgreSQL y ejecuta un comando con PGHOST, PGPORT, PGUSER, PGPASSWORD y PGDATABASE.
# La clave viaja por el entorno: nunca en los argumentos ni en la salida.
#   con_url "$DATABASE_URL" psql -At -c "select 1"
#   con_base "$DATABASE_URL" otra_base psql …      mismo servidor, otra base

_pg_exportar() {
  PG_URL_LEER="$1" node -e '
    let u;
    try { u = new URL(process.env.PG_URL_LEER); } catch { u = null; }
    if (!u || !/^postgres(ql)?:$/.test(u.protocol)) { console.error("La URL de la base de datos no es válida."); process.exit(1); }
    const q = (v) => "\u0027" + v.split("\u0027").join("\u0027\\\u0027\u0027") + "\u0027";
    const dec = decodeURIComponent;
    const v = {
      PGHOST: u.searchParams.get("host") || dec(u.hostname).replace(/^\[|\]$/g, ""),
      PGPORT: u.port,
      PGUSER: dec(u.username),
      PGPASSWORD: dec(u.password),
      PGDATABASE: dec(u.pathname.replace(/^\//, "")),
      PGSSLMODE: u.searchParams.get("sslmode") || "",
      PGSSLROOTCERT: u.searchParams.get("sslrootcert") || "",
    };
    if (!v.PGDATABASE) { console.error("La URL de la base de datos no indica la base."); process.exit(1); }
    for (const [k, x] of Object.entries(v)) if (x) console.log(`export ${k}=${q(x)}`);
  '
}

con_url() {
  local url="$1" vars; shift
  vars="$(_pg_exportar "$url")" || return 1
  ( eval "$vars"; "$@" )
}

con_base() {
  local url="$1" base="$2" vars; shift 2
  vars="$(_pg_exportar "$url")" || return 1
  ( eval "$vars"; export PGDATABASE="$base"; "$@" )
}

nombre_base() { con_url "$1" printenv PGDATABASE; }
