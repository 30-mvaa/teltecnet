import { Hono } from 'hono';
import type { AppEnv } from '../types';
import { requiere } from '../middleware';
import { puede } from '../lib/auth';
import { ErrorUsuario, aCentavos, auditar, like, normalizar, paginacion, texto } from '../lib/util';
import { ahora, esFecha, hoy, nombrePeriodo, sumarMeses } from '../lib/fechas';
import { cuotasFaltantes, generarCuotas, repartir, type PlanTramo } from '../lib/cuotas';
import { enviarTelegram } from '../lib/telegram';

const r = new Hono<AppEnv>();
const METODOS = ['efectivo', 'transferencia', 'tarjeta', 'cheque', 'deposito'];
const MESES_ADELANTO = 6;

async function datosCobro(db: D1Database, clienteId: number) {
  await generarCuotas(db, [clienteId], hoy());
  const [cli, tramos, cuotas] = await db.batch([
    db.prepare(`SELECT c.id, c.cedula, c.nombres, c.apellidos, c.estado, c.fecha_registro, c.telegram_chat_id, c.telefono,
        p.nombre AS plan, cp.precio_centavos FROM clientes c
        LEFT JOIN clientes_planes cp ON cp.cliente_id = c.id AND cp.hasta IS NULL
        LEFT JOIN planes p ON p.id = cp.plan_id WHERE c.id = ?`).bind(clienteId),
    db.prepare(`SELECT cliente_id, precio_centavos, desde, hasta FROM clientes_planes WHERE cliente_id = ?`).bind(clienteId),
    db.prepare(`SELECT id, periodo, vence, monto_centavos, pagado_centavos, estado FROM cuotas WHERE cliente_id = ? ORDER BY periodo`).bind(clienteId),
  ]);
  const cliente = cli.results[0] as Record<string, any> | undefined;
  if (!cliente) throw new ErrorUsuario('Cliente no encontrado', 404);
  return {
    cliente,
    tramos: tramos.results as unknown as PlanTramo[],
    cuotas: cuotas.results as unknown as { id: number; periodo: string; vence: string; monto_centavos: number; pagado_centavos: number; estado: string }[],
  };
}

// ---------- Datos para la pantalla de cobro ----------
r.get('/cobro/:clienteId{[0-9]+}', requiere('pagos:registrar'), async (c) => {
  const { cliente, tramos, cuotas } = await datosCobro(c.env.DB, Number(c.req.param('clienteId')));
  const existentes = new Set(cuotas.map((q) => q.periodo));
  const hasta = sumarMeses(hoy(), MESES_ADELANTO);
  const futuras = cuotasFaltantes({ id: cliente.id, fecha_registro: cliente.fecha_registro, estado: cliente.estado }, tramos, existentes, hasta)
    .map((q) => ({ id: null, ...q, pagado_centavos: 0, estado: 'pendiente', futura: true }));
  const pendientes = cuotas.filter((q) => q.estado === 'pendiente').map((q) => ({ ...q, futura: q.vence > hoy() }));
  const todas = [...pendientes, ...futuras].sort((a, b) => a.periodo.localeCompare(b.periodo))
    .map((q) => ({ ...q, nombre: nombrePeriodo(q.periodo), vencida: q.vence <= hoy() }));
  const deuda = todas.filter((q) => q.vencida).reduce((s, q) => s + q.monto_centavos - q.pagado_centavos, 0);
  return c.json({ cliente, cuotas: todas, deuda_centavos: deuda, hoy: hoy() });
});

// ---------- Registrar pago ----------
r.post('/', requiere('pagos:registrar'), async (c) => {
  const b = await c.req.json<Record<string, any>>();
  const clienteId = Number(b.cliente_id);
  const periodos: string[] = Array.isArray(b.periodos) ? [...new Set(b.periodos.map(String))].sort() as string[] : [];
  const metodo = String(b.metodo ?? 'efectivo');
  const fecha = texto(b.fecha, 10) ?? hoy();
  const idem = texto(b.idem_key, 64);
  if (!clienteId) throw new ErrorUsuario('Elija un cliente');
  if (!periodos.length || periodos.some((p) => !/^\d{4}-\d{2}$/.test(p))) throw new ErrorUsuario('Elija al menos un mes a pagar');
  if (!METODOS.includes(metodo)) throw new ErrorUsuario('Método de pago no válido');
  if (!esFecha(fecha) || fecha > hoy()) throw new ErrorUsuario('La fecha del pago no puede ser futura');
  if (!idem) throw new ErrorUsuario('Falta la clave de la operación (recargue la página)');

  // ¿Ya se registró este mismo envío? Devolver el pago existente (doble clic, reintento).
  const previo = await c.env.DB.prepare(`SELECT id, numero FROM pagos WHERE idem_key = ?`).bind(idem).first<{ id: number; numero: string }>();
  if (previo) return c.json({ ...previo, repetido: true });

  const { cliente, tramos, cuotas } = await datosCobro(c.env.DB, clienteId);
  // Crear solo las cuotas futuras que se están pagando por adelantado.
  const ultimo = periodos[periodos.length - 1];
  const existentes = new Set(cuotas.map((q) => q.periodo));
  const limite = sumarMeses(hoy(), MESES_ADELANTO);
  const nuevas = cuotasFaltantes({ id: clienteId, fecha_registro: cliente.fecha_registro, estado: cliente.estado }, tramos, existentes, limite)
    .filter((q) => periodos.includes(q.periodo) && q.periodo <= ultimo);
  if (nuevas.length) {
    const ins = c.env.DB.prepare(`INSERT OR IGNORE INTO cuotas (cliente_id, periodo, vence, monto_centavos) VALUES (?, ?, ?, ?)`);
    await c.env.DB.batch(nuevas.map((q) => ins.bind(q.cliente_id, q.periodo, q.vence, q.monto_centavos)));
  }
  const elegidas = (await c.env.DB.prepare(
    `SELECT id, periodo, monto_centavos, pagado_centavos, estado FROM cuotas WHERE cliente_id = ? AND periodo IN (${periodos.map(() => '?').join(',')}) ORDER BY periodo`,
  ).bind(clienteId, ...periodos).all<{ id: number; periodo: string; monto_centavos: number; pagado_centavos: number; estado: string }>()).results;

  const faltan = periodos.filter((p) => !elegidas.some((q) => q.periodo === p));
  if (faltan.length) throw new ErrorUsuario(`No hay cuota para: ${faltan.map(nombrePeriodo).join(', ')}`);
  const noPendientes = elegidas.filter((q) => q.estado !== 'pendiente');
  if (noPendientes.length) throw new ErrorUsuario(`Ya pagado o anulado: ${noPendientes.map((q) => nombrePeriodo(q.periodo)).join(', ')}`, 409);

  const totalPendiente = elegidas.reduce((s, q) => s + q.monto_centavos - q.pagado_centavos, 0);
  const monto = b.monto === undefined || b.monto === null || b.monto === '' ? totalPendiente : aCentavos(b.monto);
  if (monto > totalPendiente) throw new ErrorUsuario(`El monto supera lo pendiente de los meses elegidos ($${(totalPendiente / 100).toFixed(2)})`);
  const { asignaciones } = repartir(monto, elegidas);

  // Saldo con el que queda el cliente: meses vencidos sin pagar, menos lo que cubre este pago.
  const vencidas = (await c.env.DB.prepare(`SELECT id, monto_centavos - pagado_centavos AS falta FROM cuotas
      WHERE cliente_id = ? AND estado = 'pendiente' AND vence <= ?`).bind(clienteId, hoy()).all<{ id: number; falta: number }>()).results;
  const aplicado = new Map(asignaciones.map((a) => [a.cuota_id, a.monto_centavos]));
  const restantes = vencidas.map((q) => q.falta - (aplicado.get(q.id) ?? 0)).filter((x) => x > 0);
  const saldo = restantes.reduce((s, x) => s + x, 0);
  const mesesPendientes = restantes.length;

  const u = c.get('usuario');
  const db = c.env.DB;
  const idPago = `(SELECT id FROM pagos WHERE idem_key = ?)`;
  const stmts: D1PreparedStatement[] = [
    db.prepare(`UPDATE contadores SET valor = valor + 1 WHERE nombre = 'pago'`),
    db.prepare(`INSERT INTO pagos (numero, cliente_id, fecha, monto_centavos, metodo, referencia, observaciones, usuario_id, idem_key, creado_en, saldo_centavos, meses_pendientes)
        VALUES (printf('TT-%06d', (SELECT valor FROM contadores WHERE nombre = 'pago')), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(clienteId, fecha, monto, metodo, texto(b.referencia, 100), texto(b.observaciones, 500), u.id, idem, ahora(), saldo, mesesPendientes),
  ];
  for (const a of asignaciones) {
    stmts.push(
      db.prepare(`INSERT INTO pago_cuotas (pago_id, cuota_id, monto_centavos) VALUES (${idPago}, ?, ?)`).bind(idem, a.cuota_id, a.monto_centavos),
      // El CHECK (pagado <= monto) hace fallar TODO el lote si la cuota ya fue pagada por otro usuario.
      db.prepare(`UPDATE cuotas SET pagado_centavos = pagado_centavos + ?,
          estado = CASE WHEN pagado_centavos + ? >= monto_centavos THEN 'pagada' ELSE 'pendiente' END
          WHERE id = ? AND estado = 'pendiente'`).bind(a.monto_centavos, a.monto_centavos, a.cuota_id),
    );
  }
  stmts.push(auditar(db, u.email, 'registrar', 'pago', null, { cliente_id: clienteId, monto, periodos, saldo }));
  try {
    await db.batch(stmts);
  } catch (e) {
    const msg = String(e);
    if (msg.includes('idem_key')) {
      const p = await db.prepare(`SELECT id, numero FROM pagos WHERE idem_key = ?`).bind(idem).first();
      return c.json({ ...p, repetido: true });
    }
    if (msg.includes('CHECK')) throw new ErrorUsuario('Otro usuario acaba de registrar un pago para estos meses. Recargue la página.', 409);
    throw e;
  }
  const pago = await db.prepare(`SELECT id, numero FROM pagos WHERE idem_key = ?`).bind(idem).first<{ id: number; numero: string }>();

  // Aviso al cliente por Telegram (si está vinculado), sin demorar la respuesta.
  if (cliente.telegram_chat_id && c.env.TELEGRAM_BOT_TOKEN) {
    const meses = periodos.map(nombrePeriodo).join(', ');
    const estadoCuenta = saldo > 0
      ? `Saldo pendiente: $${(saldo / 100).toFixed(2)} (${mesesPendientes} mes${mesesPendientes === 1 ? '' : 'es'}).`
      : 'Estás al día. ✅';
    const mensaje = `✅ Hola ${String(cliente.nombres).split(' ')[0]}, registramos tu pago de $${(monto / 100).toFixed(2)} (${meses}).\nComprobante: ${pago!.numero}\n${estadoCuenta}\n¡Gracias! — TelTec Net`;
    c.executionCtx.waitUntil((async () => {
      const r2 = await enviarTelegram(c.env, cliente.telegram_chat_id, mensaje);
      await db.prepare(`INSERT INTO notificaciones (cliente_id, tipo, canal, mensaje, estado, error, usuario_id, creado_en, enviado_en)
          VALUES (?, 'pago_recibido', 'telegram', ?, ?, ?, ?, ?, ?)`)
        .bind(clienteId, mensaje, r2.ok ? 'enviada' : 'fallida', r2.error ?? null, u.id, ahora(), r2.ok ? ahora() : null).run();
    })());
  }
  return c.json({ ...pago, saldo_centavos: saldo, meses_pendientes: mesesPendientes }, 201);
});

// ---------- Listado ----------
r.get('/', requiere('pagos:registrar'), async (c) => {
  const { page, size, offset } = paginacion(c, 5000);
  const where = ['1=1'];
  const params: unknown[] = [];
  const desde = c.req.query('desde'); const hasta = c.req.query('hasta');
  if (desde && esFecha(desde)) { where.push('p.fecha >= ?'); params.push(desde); }
  if (hasta && esFecha(hasta)) { where.push('p.fecha <= ?'); params.push(hasta); }
  const metodo = c.req.query('metodo');
  if (metodo && METODOS.includes(metodo)) { where.push('p.metodo = ?'); params.push(metodo); }
  const estado = c.req.query('estado');
  if (estado === 'valido' || estado === 'anulado') { where.push('p.estado = ?'); params.push(estado); }
  const cliente = c.req.query('cliente_id');
  if (cliente) { where.push('p.cliente_id = ?'); params.push(Number(cliente)); }
  const q = c.req.query('q');
  if (q) { where.push(`(c.busqueda LIKE ? ESCAPE '\\' OR p.numero LIKE ? ESCAPE '\\')`); params.push(like(normalizar(q)), like(q.toUpperCase())); }
  // Atención al cliente ve solo los cobros que registró (el comprobante de cualquier pago sí, para reimprimirlo).
  const yo = c.get('usuario');
  const soloMios = !puede(yo, 'pagos:ver_todos');
  if (soloMios) { where.push('p.usuario_id = ?'); params.push(yo.id); }
  const base = `FROM pagos p JOIN clientes c ON c.id = p.cliente_id WHERE ${where.join(' AND ')}`;
  const [filas, tot] = await c.env.DB.batch([
    c.env.DB.prepare(`SELECT p.id, p.numero, p.fecha, p.monto_centavos, p.metodo, p.referencia, p.estado, p.cliente_id,
        c.cedula, c.nombres || ' ' || c.apellidos AS cliente,
        (SELECT group_concat(q.periodo, ',') FROM pago_cuotas pc JOIN cuotas q ON q.id = pc.cuota_id WHERE pc.pago_id = p.id) AS periodos
        ${base} ORDER BY p.fecha DESC, p.id DESC LIMIT ? OFFSET ?`).bind(...params, size, offset),
    c.env.DB.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN p.estado = 'valido' THEN p.monto_centavos END), 0) AS total ${base}`).bind(...params),
  ]);
  const t = tot.results[0] as { n: number; total: number };
  return c.json({ datos: filas.results, total: t.n, suma_centavos: t.total, page, size, solo_mios: soloMios });
});

// ---------- Detalle (para el comprobante) ----------
r.get('/:id{[0-9]+}', requiere('pagos:registrar'), async (c) => {
  const id = Number(c.req.param('id'));
  const [pago, cuotas, conf] = await c.env.DB.batch([
    c.env.DB.prepare(`SELECT p.*, c.cedula, c.nombres, c.apellidos, c.direccion, c.telefono, c.email, u.nombre AS cajero,
        (SELECT pl.nombre FROM clientes_planes cp JOIN planes pl ON pl.id = cp.plan_id WHERE cp.cliente_id = c.id AND cp.hasta IS NULL) AS plan
        FROM pagos p JOIN clientes c ON c.id = p.cliente_id LEFT JOIN usuarios u ON u.id = p.usuario_id WHERE p.id = ?`).bind(id),
    c.env.DB.prepare(`SELECT q.periodo, q.vence, pc.monto_centavos, q.monto_centavos AS valor_cuota FROM pago_cuotas pc
        JOIN cuotas q ON q.id = pc.cuota_id WHERE pc.pago_id = ? ORDER BY q.periodo`).bind(id),
    c.env.DB.prepare(`SELECT clave, valor FROM configuracion WHERE clave LIKE 'empresa_%'`),
  ]);
  if (!pago.results.length) throw new ErrorUsuario('Pago no encontrado', 404);
  return c.json({
    pago: pago.results[0],
    detalle: (cuotas.results as { periodo: string }[]).map((q) => ({ ...q, nombre: nombrePeriodo(q.periodo) })),
    empresa: Object.fromEntries((conf.results as { clave: string; valor: string }[]).map((f) => [f.clave.replace('empresa_', ''), f.valor])),
  });
});

// ---------- Anular ----------
r.post('/:id{[0-9]+}/anular', requiere('pagos:anular'), async (c) => {
  const id = Number(c.req.param('id'));
  const { motivo } = await c.req.json<{ motivo?: string }>();
  const m = texto(motivo, 300);
  if (!m) throw new ErrorUsuario('Indique el motivo de la anulación');
  const pago = await c.env.DB.prepare(`SELECT id, estado FROM pagos WHERE id = ?`).bind(id).first<{ estado: string }>();
  if (!pago) throw new ErrorUsuario('Pago no encontrado', 404);
  if (pago.estado === 'anulado') throw new ErrorUsuario('El pago ya está anulado', 409);
  const asign = (await c.env.DB.prepare(`SELECT cuota_id, monto_centavos FROM pago_cuotas WHERE pago_id = ?`).bind(id)
    .all<{ cuota_id: number; monto_centavos: number }>()).results;
  const db = c.env.DB;
  await db.batch([
    db.prepare(`UPDATE pagos SET estado = 'anulado', motivo_anulacion = ? WHERE id = ? AND estado = 'valido'`).bind(m, id),
    // Se conserva pago_cuotas como historial (qué meses cubría el pago anulado).
    ...asign.map((a) => db.prepare(`UPDATE cuotas SET pagado_centavos = pagado_centavos - ?, estado = 'pendiente' WHERE id = ?`).bind(a.monto_centavos, a.cuota_id)),
    auditar(db, c.get('usuario').email, 'anular', 'pago', id, { motivo: m }),
  ]);
  return c.json({ ok: true });
});

export default r;
