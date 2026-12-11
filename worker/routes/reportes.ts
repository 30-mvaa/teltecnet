import { Hono } from 'hono';
import type { AppEnv } from '../types';
import { requiere } from '../middleware';
import { like, normalizar, paginacion } from '../lib/util';
import { hoy } from '../lib/fechas';
import { generarCuotas } from '../lib/cuotas';
import { puede } from '../lib/auth';

const r = new Hono<AppEnv>();

const DEUDA = `(SELECT cliente_id, SUM(monto_centavos - pagado_centavos) AS deuda, COUNT(*) AS meses, MIN(vence) AS desde
                FROM cuotas WHERE estado = 'pendiente' AND vence <= ? GROUP BY cliente_id)`;

// ---------- Panel de inicio ----------
r.get('/dashboard', requiere('reportes:leer'), async (c) => {
  await generarCuotas(c.env.DB, 'todos', hoy());
  const h = hoy();
  const mes = h.slice(0, 7);
  const verGastos = puede(c.get('usuario'), 'gastos');
  const [cli, cobrosHoy, cobrosMes, deuda, gastosMes, recientes, conf] = await c.env.DB.batch([
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM clientes WHERE estado = 'activo'`),
    c.env.DB.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(monto_centavos), 0) AS t FROM pagos WHERE estado = 'valido' AND fecha = ?`).bind(h),
    c.env.DB.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(monto_centavos), 0) AS t FROM pagos WHERE estado = 'valido' AND substr(fecha, 1, 7) = ?`).bind(mes),
    c.env.DB.prepare(`SELECT COUNT(*) AS clientes, COALESCE(SUM(d.deuda), 0) AS total,
        SUM(CASE WHEN d.meses >= (SELECT CAST(valor AS INTEGER) FROM configuracion WHERE clave = 'avisos_meses_corte') THEN 1 ELSE 0 END) AS corte
        FROM ${DEUDA} d JOIN clientes c ON c.id = d.cliente_id`).bind(h),
    c.env.DB.prepare(`SELECT COALESCE(SUM(monto_centavos), 0) AS t FROM gastos WHERE substr(fecha, 1, 7) = ?`).bind(mes),
    c.env.DB.prepare(`SELECT p.id, p.numero, p.fecha, p.monto_centavos, c.nombres || ' ' || c.apellidos AS cliente
        FROM pagos p JOIN clientes c ON c.id = p.cliente_id WHERE p.estado = 'valido' ORDER BY p.id DESC LIMIT 6`),
    c.env.DB.prepare(`SELECT valor FROM configuracion WHERE clave = 'empresa_nombre'`),
  ]);
  const f = (x: D1Result) => x.results[0] as any;
  return c.json({
    empresa: f(conf)?.valor ?? 'TelTec Net',
    clientes_activos: f(cli).n,
    cobros_hoy: f(cobrosHoy), cobros_mes: f(cobrosMes),
    deuda: f(deuda),
    gastos_mes: verGastos ? f(gastosMes).t : null,
    recientes: recientes.results,
  });
});

// ---------- Deudas (clientes con meses pendientes) ----------
r.get('/deudas', requiere('deudas:leer'), async (c) => {
  await generarCuotas(c.env.DB, 'todos', hoy());
  const { page, size, offset } = paginacion(c, 5000);
  const where = [`c.estado <> 'inactivo'`];
  const params: unknown[] = [hoy()];
  const q = c.req.query('q');
  if (q) { where.push(`c.busqueda LIKE ? ESCAPE '\\'`); params.push(like(normalizar(q))); }
  const sector = c.req.query('sector');
  if (sector) { where.push('c.sector_id = ?'); params.push(Number(sector)); }
  const min = Number(c.req.query('min_meses'));
  if (min > 0) { where.push('d.meses >= ?'); params.push(min); }
  const base = `FROM ${DEUDA} d JOIN clientes c ON c.id = d.cliente_id LEFT JOIN sectores s ON s.id = c.sector_id WHERE ${where.join(' AND ')}`;
  const [filas, tot] = await c.env.DB.batch([
    c.env.DB.prepare(`SELECT c.id, c.cedula, c.nombres || ' ' || c.apellidos AS cliente, c.telefono, c.estado,
        (c.telegram_chat_id IS NOT NULL) AS tiene_telegram, s.nombre AS sector, d.deuda AS deuda_centavos, d.meses, d.desde,
        (SELECT MAX(fecha) FROM pagos WHERE cliente_id = c.id AND estado = 'valido') AS ultimo_pago
        ${base} ORDER BY d.deuda DESC LIMIT ? OFFSET ?`).bind(...params, size, offset),
    c.env.DB.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(d.deuda), 0) AS total ${base}`).bind(...params),
  ]);
  const t = tot.results[0] as { n: number; total: number };
  return c.json({ datos: filas.results, total: t.n, suma_centavos: t.total, page, size });
});

// ---------- Resumen anual (mes a mes) ----------
r.get('/anual', requiere('reportes:leer'), async (c) => {
  const anio = String(Number(c.req.query('anio')) || Number(hoy().slice(0, 4)));
  const verGastos = puede(c.get('usuario'), 'gastos');
  const [cobros, emitido, gastos, nuevos, metodos, categorias] = await c.env.DB.batch([
    c.env.DB.prepare(`SELECT substr(fecha, 6, 2) AS mes, COUNT(*) AS n, SUM(monto_centavos) AS t FROM pagos
        WHERE estado = 'valido' AND substr(fecha, 1, 4) = ? GROUP BY mes`).bind(anio),
    c.env.DB.prepare(`SELECT substr(vence, 6, 2) AS mes, SUM(monto_centavos) AS emitido, SUM(pagado_centavos) AS cobrado FROM cuotas
        WHERE estado <> 'anulada' AND substr(vence, 1, 4) = ? AND vence <= ? GROUP BY mes`).bind(anio, hoy()),
    c.env.DB.prepare(`SELECT substr(fecha, 6, 2) AS mes, SUM(monto_centavos) AS t FROM gastos WHERE substr(fecha, 1, 4) = ? GROUP BY mes`).bind(anio),
    c.env.DB.prepare(`SELECT substr(fecha_registro, 6, 2) AS mes, COUNT(*) AS n FROM clientes WHERE substr(fecha_registro, 1, 4) = ? GROUP BY mes`).bind(anio),
    c.env.DB.prepare(`SELECT metodo, COUNT(*) AS n, SUM(monto_centavos) AS t FROM pagos WHERE estado = 'valido' AND substr(fecha, 1, 4) = ? GROUP BY metodo`).bind(anio),
    c.env.DB.prepare(`SELECT categoria, SUM(monto_centavos) AS t FROM gastos WHERE substr(fecha, 1, 4) = ? GROUP BY categoria ORDER BY t DESC`).bind(anio),
  ]);
  const por = (res: D1Result, k: string) => new Map((res.results as any[]).map((x) => [x.mes, x[k]]));
  const cob = por(cobros, 't'), cobN = por(cobros, 'n'), emi = por(emitido, 'emitido'), emiCob = por(emitido, 'cobrado'),
    gas = por(gastos, 't'), nue = por(nuevos, 'n');
  const meses = Array.from({ length: 12 }, (_, i) => {
    const m = String(i + 1).padStart(2, '0');
    const recaudado = cob.get(m) ?? 0;
    const gasto = verGastos ? gas.get(m) ?? 0 : null;
    return {
      mes: m, recaudado_centavos: recaudado, pagos: cobN.get(m) ?? 0,
      emitido_centavos: emi.get(m) ?? 0, cobrado_de_emitido_centavos: emiCob.get(m) ?? 0,
      gastos_centavos: gasto, utilidad_centavos: gasto === null ? null : recaudado - gasto,
      clientes_nuevos: nue.get(m) ?? 0,
    };
  });
  return c.json({ anio, meses, metodos: metodos.results, categorias: verGastos ? categorias.results : [] });
});

// ---------- Deuda por sector ----------
r.get('/sectores', requiere('reportes:leer'), async (c) => {
  const filas = await c.env.DB.prepare(`SELECT COALESCE(s.nombre, 'Sin sector') AS sector, COUNT(c.id) AS clientes,
      SUM(CASE WHEN d.deuda > 0 THEN 1 ELSE 0 END) AS con_deuda, COALESCE(SUM(d.deuda), 0) AS deuda_centavos
      FROM clientes c LEFT JOIN sectores s ON s.id = c.sector_id LEFT JOIN ${DEUDA} d ON d.cliente_id = c.id
      WHERE c.estado = 'activo' GROUP BY s.nombre ORDER BY deuda_centavos DESC`).bind(hoy()).all();
  return c.json(filas.results);
});

export default r;
