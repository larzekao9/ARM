"use client";

import { useState } from "react";
import { MONEDAS, PAISES } from "@nova/comun/moneda";

/** País y moneda. Al cambiar de país propone su moneda; se puede elegir otra. */
export function CamposPaisMoneda({ pais = "BO", moneda = "Bs", clase, etiqueta = "text-sm font-medium" }: { pais?: string; moneda?: string; clase: string; etiqueta?: string }) {
  const [p, setP] = useState(pais);
  const [m, setM] = useState(moneda);
  return (
    <>
      <label className={etiqueta}>
        País
        <select
          name="pais"
          value={p}
          onChange={(e) => {
            setP(e.target.value);
            setM(PAISES.find((x) => x.codigo === e.target.value)?.moneda ?? m);
          }}
          className={clase}
        >
          {PAISES.map((x) => (
            <option key={x.codigo} value={x.codigo}>
              {x.nombre}
            </option>
          ))}
        </select>
      </label>
      <label className={etiqueta}>
        Moneda en la que vende
        <select name="moneda" value={m} onChange={(e) => setM(e.target.value)} className={clase}>
          {MONEDAS.map((x) => (
            <option key={x.codigo} value={x.codigo}>
              {x.nombre} ({x.simbolo})
            </option>
          ))}
        </select>
      </label>
    </>
  );
}
