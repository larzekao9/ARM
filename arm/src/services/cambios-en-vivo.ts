import { Client } from "pg";

/**
 * Una sola conexión `LISTEN arm_cambios` por proceso que reparte avisos por `tenantId`.
 * - Se abre con el primer oyente y se cierra 30 s después del último.
 * - Si se corta, reconecta con espera creciente (1 a 30 s) y, al volver, avisa a todos para que refresquen.
 */

const CIERRE_SIN_OYENTES_MS = 30_000;
const ESPERA_MIN_MS = 1_000;
const ESPERA_MAX_MS = 30_000;

type Oyente = () => void;

class HubCambiosEnVivo {
  private oyentes = new Map<string, Set<Oyente>>();
  private cliente: Client | null = null;
  private conectando: Promise<void> | null = null;
  private timerCierre: ReturnType<typeof setTimeout> | null = null;
  private timerReconexion: ReturnType<typeof setTimeout> | null = null;
  private esperaMs = ESPERA_MIN_MS;
  private huboDesconexion = false;

  private totalOyentes(): number {
    let n = 0;
    for (const s of this.oyentes.values()) n += s.size;
    return n;
  }

  suscribir(tenantId: string, cb: Oyente): () => void {
    if (this.timerCierre) {
      clearTimeout(this.timerCierre);
      this.timerCierre = null;
    }
    let set = this.oyentes.get(tenantId);
    if (!set) {
      set = new Set();
      this.oyentes.set(tenantId, set);
    }
    set.add(cb);
    void this.asegurarConexion();

    let retirado = false;
    return () => {
      if (retirado) return;
      retirado = true;
      const actual = this.oyentes.get(tenantId);
      if (actual) {
        actual.delete(cb);
        if (actual.size === 0) this.oyentes.delete(tenantId);
      }
      if (this.totalOyentes() === 0) {
        this.programarCierre();
      }
    };
  }

  private programarCierre() {
    if (this.timerCierre) clearTimeout(this.timerCierre);
    this.timerCierre = setTimeout(() => {
      this.timerCierre = null;
      if (this.totalOyentes() === 0) {
        void this.cerrarAhora();
      }
    }, CIERRE_SIN_OYENTES_MS);
    this.timerCierre.unref?.();
  }

  private async asegurarConexion(): Promise<void> {
    if (this.cliente || this.conectando || this.totalOyentes() === 0) return;
    this.conectando = this.conectar();
    try {
      await this.conectando;
    } finally {
      this.conectando = null;
    }
  }

  private async conectar(): Promise<void> {
    const url = process.env.DATABASE_URL?.trim() || "postgresql://localhost:5432/nova";
    const c = new Client({ connectionString: url });
    let manejado = false;

    const alCortarse = () => {
      if (manejado) return;
      manejado = true;
      if (this.cliente === c) this.cliente = null;
      c.end().catch(() => {});
      if (this.totalOyentes() > 0) {
        this.huboDesconexion = true;
        this.programarReconexion();
      }
    };

    c.on("error", alCortarse);
    c.on("end", alCortarse);
    c.on("notification", (m) => {
      if (m.channel !== "arm_cambios" || !m.payload) return;
      const set = this.oyentes.get(m.payload);
      if (!set) return;
      for (const cb of [...set]) {
        try {
          cb();
        } catch {
          /* un oyente fallido no corta a los demás */
        }
      }
    });

    try {
      await c.connect();
      await c.query("LISTEN arm_cambios");
      if (this.totalOyentes() === 0) {
        await c.end().catch(() => {});
        return;
      }
      this.cliente = c;
      this.esperaMs = ESPERA_MIN_MS;
      if (this.huboDesconexion) {
        this.huboDesconexion = false;
        this.notificarATodos();
      }
    } catch {
      alCortarse();
    }
  }

  private programarReconexion() {
    if (this.timerReconexion || this.totalOyentes() === 0) return;
    const espera = this.esperaMs;
    this.esperaMs = Math.min(ESPERA_MAX_MS, this.esperaMs * 2);
    this.timerReconexion = setTimeout(() => {
      this.timerReconexion = null;
      if (this.totalOyentes() > 0) {
        void this.asegurarConexion();
      }
    }, espera);
    this.timerReconexion.unref?.();
  }

  private notificarATodos() {
    for (const set of this.oyentes.values()) {
      for (const cb of [...set]) {
        try {
          cb();
        } catch {
          /* ignorar */
        }
      }
    }
  }

  /** Solo para pruebas o apagado ordenado: cierra la conexión inmediatamente. */
  async cerrarAhora(): Promise<void> {
    if (this.timerCierre) {
      clearTimeout(this.timerCierre);
      this.timerCierre = null;
    }
    if (this.timerReconexion) {
      clearTimeout(this.timerReconexion);
      this.timerReconexion = null;
    }
    const c = this.cliente;
    this.cliente = null;
    if (c) await c.end().catch(() => {});
  }

  /** Solo para pruebas: simula una caída de la conexión para comprobar la reconexión. */
  simularCorteParaPrueba(): void {
    const c = this.cliente;
    if (c) {
      c.emit("error", new Error("corte simulado"));
    }
  }

  /** Solo para pruebas: espera hasta que la conexión esté lista. */
  async esperarConexion(): Promise<void> {
    if (this.conectando) await this.conectando;
  }
}

const g = globalThis as unknown as { __novaCambiosEnVivo?: HubCambiosEnVivo };
export const cambiosEnVivo = (g.__novaCambiosEnVivo ??= new HubCambiosEnVivo());

export function suscribirCambiosEnVivo(tenantId: string, cb: Oyente): () => void {
  return cambiosEnVivo.suscribir(tenantId, cb);
}
