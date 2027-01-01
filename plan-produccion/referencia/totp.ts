import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";

/** Segundo paso (RFC 6238: SHA-1, 6 dígitos, 30 s) y cifrado de su secreto. Sin dependencias. */
const ABC = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function nuevoSecretoTotp(): string {
  let bits = 0;
  let n = 0;
  let out = "";
  for (const b of randomBytes(20)) {
    n = (n << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += ABC[(n >>> (bits - 5)) & 31];
      bits -= 5;
    }
    n &= (1 << bits) - 1;
  }
  return out;
}

function deBase32(s: string): Buffer {
  let bits = 0;
  let n = 0;
  const out: number[] = [];
  for (const c of s) {
    const v = ABC.indexOf(c);
    if (v < 0) throw new Error("Secreto inválido");
    n = (n << 5) | v;
    bits += 5;
    if (bits >= 8) {
      out.push((n >>> (bits - 8)) & 255);
      bits -= 8;
    }
    n &= (1 << bits) - 1;
  }
  return Buffer.from(out);
}

export function codigoTotp(secreto: string, paso: number): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(paso));
  const h = createHmac("sha1", deBase32(secreto)).update(msg).digest();
  const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

/** Devuelve el paso usado, o null. Acepta ±30 s y nunca un paso igual o anterior al último: el código no se repite. */
export function verificarTotp(secreto: string, codigo: string, ultimoPaso: number, ahora = Date.now()): number | null {
  const limpio = codigo.replace(/\s/g, "");
  if (!/^\d{6}$/.test(limpio)) return null;
  const actual = Math.floor(ahora / 30_000);
  for (const paso of [actual - 1, actual, actual + 1]) {
    if (paso > ultimoPaso && timingSafeEqual(Buffer.from(codigoTotp(secreto, paso)), Buffer.from(limpio))) return paso;
  }
  return null;
}

export const enlaceTotp = (email: string, secreto: string) =>
  `otpauth://totp/${encodeURIComponent(`ARM:${email}`)}?secret=${secreto}&issuer=ARM&algorithm=SHA1&digits=6&period=30`;

const clave = (maestro: string) => Buffer.from(hkdfSync("sha256", maestro, "", "arm:admin:totp", 32));

export function cifrar(texto: string, maestro: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", clave(maestro), iv);
  const datos = Buffer.concat([c.update(texto, "utf8"), c.final()]);
  return `v1.${Buffer.concat([iv, c.getAuthTag(), datos]).toString("base64url")}`;
}

export function descifrar(guardado: string, maestro: string): string {
  const [v, crudo] = guardado.split(".");
  if (v !== "v1" || !crudo) throw new Error("Formato desconocido");
  const b = Buffer.from(crudo, "base64url");
  const d = createDecipheriv("aes-256-gcm", clave(maestro), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
}
