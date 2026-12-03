import { extractText, getDocumentProxy } from "unpdf";

/** Lectura de texto de PDFs (la usan Nova, para los PDF que manda el cliente, y el ARM, para importar catálogos). */
export const MIN_TEXTO = 80;
export const MAX_CARACTERES = 60_000;

export async function extraerTextoPdf(bytes: Buffer): Promise<{ texto: string; paginas: number }> {
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  const { text, totalPages } = await extractText(pdf, { mergePages: false });
  const paginas = Array.isArray(text) ? text : [text];
  return { texto: paginas.join("\n").slice(0, MAX_CARACTERES), paginas: totalPages };
}
