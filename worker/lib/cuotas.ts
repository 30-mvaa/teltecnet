// Reglas de cobro (iguales al sistema anterior, ahora con cuotas explícitas):
// - La fecha de pago de cada mes es el mismo día del mes en que se registró el cliente.
// - La cuota n vence en fecha_registro + n meses (n = 1, 2, 3...).
// - El valor de cada cuota es el precio del plan vigente en su fecha de vencimiento.
// - Solo se generan cuotas para clientes activos con plan.
// - Deuda = cuotas pendientes ya vencidas (vence <= hoy).
import { sumarMeses } from './fechas';

export interface PlanTramo {
  cliente_id: number;
  precio_centavos: number;
  desde: string;
  hasta: string | null;
}

export interface ClienteCobro {
  id: number;
  fecha_registro: string;
  estado: string;
}

export interface CuotaNueva {
  cliente_id: number;
  periodo: string;
  vence: string;
  monto_centavos: number;
}

/** Precio del plan vigente en una fecha (o el plan abierto si la fecha es futura). */
export function precioEn(tramos: PlanTramo[], fecha: string): number | null {
  let elegido: PlanTramo | null = null;
  for (const t of tramos) {
    if (t.desde <= fecha && (t.hasta === null || t.hasta > fecha)) {
      if (!elegido || t.desde > elegido.desde) elegido = t;
    }
  }
  if (elegido) return elegido.precio_centavos;
  // Fecha anterior al primer plan registrado: usar el primer plan.
  const ordenados = [...tramos].sort((a, b) => a.desde.localeCompare(b.desde));
  if (ordenados.length && fecha < ordenados[0].desde) return ordenados[0].precio_centavos;
  // Fecha posterior a un plan cerrado sin plan abierto: no se cobra.
  return null;
}

/**
 * Calcula las cuotas que faltan para un cliente hasta `hasta` (inclusive),
 * sin tocar la base. `existentes` = periodos ya creados.
 */
export function cuotasFaltantes(
  cliente: ClienteCobro,
  tramos: PlanTramo[],
  existentes: Set<string>,
  hasta: string,
  maxCuotas = 240,
): CuotaNueva[] {
  if (cliente.estado !== 'activo' || !tramos.length) return [];
  const registro = cliente.fecha_registro.slice(0, 10);
  const diaBase = Number(registro.slice(8, 10));
  const nuevas: CuotaNueva[] = [];
  for (let n = 1; n <= maxCuotas; n++) {
    const vence = sumarMeses(registro, n, diaBase);
    if (vence > hasta) break;
    const periodo = vence.slice(0, 7);
    if (existentes.has(periodo)) continue;
    const precio = precioEn(tramos, vence);
    if (!precio) continue;
    nuevas.push({ cliente_id: cliente.id, periodo, vence, monto_centavos: precio });
  }
  return nuevas;
}

/** Inserta las cuotas faltantes de varios clientes en lotes (pocas consultas). */
export async function generarCuotas(db: D1Database, clienteIds: number[] | 'todos', hasta: string): Promise<number> {
  const filtro = clienteIds === 'todos' ? '' : `AND c.id IN (${clienteIds.map(() => '?').join(',') || 'NULL'})`;
  const params = clienteIds === 'todos' ? [] : clienteIds;

  const [clientes, tramos, existentes] = await db.batch([
    db.prepare(`SELECT c.id, c.fecha_registro, c.estado FROM clientes c WHERE c.estado = 'activo' ${filtro}`).bind(...params),
    db.prepare(`SELECT cp.cliente_id, cp.precio_centavos, cp.desde, cp.hasta FROM clientes_planes cp
                JOIN clientes c ON c.id = cp.cliente_id WHERE c.estado = 'activo' ${filtro}`).bind(...params),
    db.prepare(`SELECT q.cliente_id, q.periodo FROM cuotas q JOIN clientes c ON c.id = q.cliente_id
                WHERE c.estado = 'activo' ${filtro}`).bind(...params),
  ]);

  const tramosPor = new Map<number, PlanTramo[]>();
  for (const t of tramos.results as unknown as PlanTramo[]) {
    if (!tramosPor.has(t.cliente_id)) tramosPor.set(t.cliente_id, []);
    tramosPor.get(t.cliente_id)!.push(t);
  }
  const existPor = new Map<number, Set<string>>();
  for (const q of existentes.results as unknown as { cliente_id: number; periodo: string }[]) {
    if (!existPor.has(q.cliente_id)) existPor.set(q.cliente_id, new Set());
    existPor.get(q.cliente_id)!.add(q.periodo);
  }

  const nuevas: CuotaNueva[] = [];
  for (const c of clientes.results as unknown as ClienteCobro[]) {
    nuevas.push(...cuotasFaltantes(c, tramosPor.get(c.id) ?? [], existPor.get(c.id) ?? new Set(), hasta));
  }
  if (!nuevas.length) return 0;

  const stmt = db.prepare(
    `INSERT OR IGNORE INTO cuotas (cliente_id, periodo, vence, monto_centavos) VALUES (?, ?, ?, ?)`,
  );
  for (let i = 0; i < nuevas.length; i += 200) {
    await db.batch(nuevas.slice(i, i + 200).map((q) => stmt.bind(q.cliente_id, q.periodo, q.vence, q.monto_centavos)));
  }
  return nuevas.length;
}

export interface Asignacion {
  cuota_id: number;
  monto_centavos: number;
}

/** Reparte un monto entre cuotas (en el orden dado), llenando cada una antes de pasar a la siguiente. */
export function repartir(
  monto: number,
  cuotas: { id: number; monto_centavos: number; pagado_centavos: number }[],
): { asignaciones: Asignacion[]; sobrante: number } {
  let resto = monto;
  const asignaciones: Asignacion[] = [];
  for (const q of cuotas) {
    if (resto <= 0) break;
    const falta = q.monto_centavos - q.pagado_centavos;
    if (falta <= 0) continue;
    const aplica = Math.min(falta, resto);
    asignaciones.push({ cuota_id: q.id, monto_centavos: aplica });
    resto -= aplica;
  }
  return { asignaciones, sobrante: resto };
}
