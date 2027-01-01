export type Deshacer =
  | { tipo: "venta"; codigo: string }
  | { tipo: "producto"; auditoriaId: number }
  | { tipo: "stock"; auditoriaId: number }
  | { tipo: "visible"; productoId: string; valor: boolean }
  | { tipo: "activo"; productoId: string; valor: boolean };

export type ResultadoPanel =
  | { ok: true; mensaje: string; deshacer?: Deshacer; productoId?: string }
  | {
      ok: false;
      mensaje: string;
      campo?: string;
      requiereConfirmacion?: boolean;
      alertas?: string[];
      duplicadoId?: string;
      categoriaSugerida?: string;
    };
