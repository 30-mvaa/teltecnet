import { HTTPException } from 'hono/http-exception';
import type { Context } from 'hono';
import type { AppEnv } from '../types';
import { ahora } from './fechas';

export class ErrorUsuario extends HTTPException {
  constructor(mensaje: string, status: 400 | 401 | 403 | 404 | 409 | 429 = 400, public campos?: Record<string, string>) {
    super(status, { message: mensaje });
  }
}

/** '12.50' | 12.5 -> 1250 centavos. Lanza error si no es un monto válido > 0. */
export function aCentavos(valor: unknown, campo = 'monto'): number {
  const n = typeof valor === 'number' ? valor : Number(String(valor ?? '').replace(',', '.'));
  if (!isFinite(n) || n <= 0) throw new ErrorUsuario(`El ${campo} debe ser mayor que 0`, 400, { [campo]: 'Monto inválido' });
  const c = Math.round(n * 100);
  if (c > 100_000_000) throw new ErrorUsuario(`El ${campo} es demasiado grande`);
  return c;
}

export function aDolares(c: number | null | undefined): number {
  return Math.round(c ?? 0) / 100;
}

/** Valida cédula ecuatoriana (10 dígitos) o RUC (13 dígitos terminado en 001). */
export function cedulaValida(cedula: string): boolean {
  if (/^\d{13}$/.test(cedula)) {
    if (!cedula.endsWith('001') && !/^\d{10}0\d{2}$/.test(cedula)) return false;
    const tercero = Number(cedula[2]);
    // Persona natural: los 10 primeros dígitos son su cédula. Sociedades (6, 9): solo formato.
    return tercero < 6 ? cedulaValida(cedula.slice(0, 10)) : tercero === 6 || tercero === 9;
  }
  if (!/^\d{10}$/.test(cedula)) return false;
  const provincia = Number(cedula.slice(0, 2));
  if (!((provincia >= 1 && provincia <= 24) || provincia === 30)) return false;
  if (Number(cedula[2]) >= 6) return false;
  let suma = 0;
  for (let i = 0; i < 9; i++) {
    let v = Number(cedula[i]) * (i % 2 === 0 ? 2 : 1);
    if (v > 9) v -= 9;
    suma += v;
  }
  const verificador = (10 - (suma % 10)) % 10;
  return verificador === Number(cedula[9]);
}

export function texto(v: unknown, max = 200): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim().replace(/\s+/g, ' ');
  if (!s) return null;
  return s.slice(0, max);
}

export function emailValido(e: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);
}

export function paginacion(c: Context<AppEnv>, maxSize = 100) {
  const page = Math.max(1, Number(c.req.query('page')) || 1);
  const size = Math.min(maxSize, Math.max(1, Number(c.req.query('size')) || 25));
  return { page, size, offset: (page - 1) * size };
}

export function auditar(db: D1Database, usuario: string, accion: string, entidad: string, id: number | null, detalle?: unknown) {
  return db.prepare(
    `INSERT INTO auditoria (usuario, accion, entidad, entidad_id, detalle, creado_en) VALUES (?, ?, ?, ?, ?, ?)`,
  ).bind(usuario, accion, entidad, id, detalle === undefined ? null : JSON.stringify(detalle), ahora());
}

/** minúsculas, sin tildes ni espacios repetidos (para buscar). */
export function normalizar(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Escapa texto para LIKE. */
export function like(q: string): string {
  return `%${q.replace(/[\\%_]/g, (m) => '\\' + m)}%`;
}
