// Fechas en hora de Ecuador (UTC-5, sin horario de verano).
const OFFSET_MS = -5 * 60 * 60 * 1000;

export const MESES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];

function ec(date = new Date()): Date {
  return new Date(date.getTime() + OFFSET_MS);
}

/** 'YYYY-MM-DD' de hoy en Ecuador. */
export function hoy(date = new Date()): string {
  return ec(date).toISOString().slice(0, 10);
}

/** 'YYYY-MM-DD HH:MM:SS' de ahora en Ecuador. */
export function ahora(date = new Date()): string {
  return ec(date).toISOString().slice(0, 19).replace('T', ' ');
}

/** Hora actual (0-23) en Ecuador. */
export function horaEC(date = new Date()): number {
  return ec(date).getUTCHours();
}

export function esFecha(s: unknown): s is string {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function partes(fecha: string): [number, number, number] {
  const [y, m, d] = fecha.slice(0, 10).split('-').map(Number);
  return [y, m, d];
}

function diasDelMes(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function iso(y: number, m: number, d: number): string {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/**
 * Suma n meses a una fecha conservando el día; si el mes es más corto,
 * usa el último día (registro 31 -> 28/29 feb, 30 abr...).
 */
export function sumarMeses(fecha: string, n: number, diaBase?: number): string {
  const [y, m, d] = partes(fecha);
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const dia = Math.min(diaBase ?? d, diasDelMes(ny, nm));
  return iso(ny, nm, dia);
}

/** Meses completos transcurridos desde el registro (misma regla que el sistema anterior). */
export function mesesTranscurridos(registro: string, ref: string): number {
  const [ry, rm, rd] = partes(registro);
  const [hy, hm, hd] = partes(ref);
  let meses = (hy - ry) * 12 + (hm - rm);
  if (hd < rd && hd < diasDelMes(hy, hm)) meses -= 1;
  return Math.max(0, meses);
}

export function diasEntre(desde: string, hasta: string): number {
  const a = Date.UTC(...(partes(desde).map((v, i) => (i === 1 ? v - 1 : v)) as [number, number, number]));
  const b = Date.UTC(...(partes(hasta).map((v, i) => (i === 1 ? v - 1 : v)) as [number, number, number]));
  return Math.round((b - a) / 86400000);
}

export function nombrePeriodo(periodo: string): string {
  const [y, m] = periodo.split('-').map(Number);
  return `${MESES[m - 1]} ${y}`;
}

/** dd/mm/aaaa */
export function fechaCorta(fecha: string): string {
  const [y, m, d] = partes(fecha);
  return `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`;
}
