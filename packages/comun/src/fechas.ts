/** Validación de fechas «YYYY-MM-DD» (función pura compartida por Nova y el ARM). */

const FECHA_OK = /^\d{4}-\d{2}-\d{2}$/;

export const fechaValida = (f: string) => FECHA_OK.test(f) && !Number.isNaN(Date.parse(`${f}T12:00:00Z`)) && new Date(`${f}T12:00:00Z`).toISOString().slice(0, 10) === f;
