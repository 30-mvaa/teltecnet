import { Hono } from 'hono';
import type { AppEnv } from '../types';
import { requiere } from '../middleware';
import { ErrorUsuario, auditar, cedulaValida, emailValido, like, normalizar, paginacion, texto } from '../lib/util';
import { ahora, esFecha, hoy } from '../lib/fechas';
import { generarCuotas } from '../lib/cuotas';

const r = new Hono<AppEnv>();

const ESTADOS = ['activo', 'suspendido', 'inactivo'];

interface DatosCliente {
  cedula: string; nombres: string; apellidos: string;
  fecha_nacimiento: string | null; direccion: string | null; email: string | null;
  telefono: string | null; sector_id: number | null; estado: string; notas: string | null;
  telegram_chat_id: string | null;
}

function busqueda(d: { cedula: string; nombres: string; apellidos: string; email: string | null; telefono: string | null }) {
  return normalizar([d.cedula, d.nombres, d.apellidos, d.email ?? '', d.telefono ?? ''].join(' '));
}

/** Valida y limpia los datos de un cliente. Devuelve errores por campo. */
export function validarCliente(body: Record<string, unknown>, opciones: { validarCedula: boolean }) {
  const errores: Record<string, string> = {};
  const cedula = String(body.cedula ?? '').replace(/\D/g, '');
  if (cedula.length !== 10 && cedula.length !== 13) errores.cedula = 'La cédula debe tener 10 dígitos (o 13 si es RUC)';
  else if (opciones.validarCedula && !cedulaValida(cedula)) errores.cedula = 'Cédula o RUC ecuatoriano no válido';
  const nombres = texto(body.nombres, 100);
  const apellidos = texto(body.apellidos, 100);
  if (!nombres) errores.nombres = 'Requerido';
  if (!apellidos) errores.apellidos = 'Requerido';
  const email = texto(body.email, 150)?.toLowerCase() ?? null;
  if (email && !emailValido(email)) errores.email = 'Email no válido';
  const telefono = texto(body.telefono, 20)?.replace(/[^\d+]/g, '') || null;
  if (telefono && !/^\+?\d{7,15}$/.test(telefono)) errores.telefono = 'Teléfono no válido';
  const fecha_nacimiento = texto(body.fecha_nacimiento, 10);
  if (fecha_nacimiento && (!esFecha(fecha_nacimiento) || fecha_nacimiento > hoy())) errores.fecha_nacimiento = 'Fecha no válida';
  const estado = String(body.estado ?? 'activo');
  if (!ESTADOS.includes(estado)) errores.estado = 'Estado no válido';
  const sector_id = body.sector_id ? Number(body.sector_id) : null;
  const datos: DatosCliente = {
    cedula, nombres: nombres ?? '', apellidos: apellidos ?? '', fecha_nacimiento,
    direccion: texto(body.direccion, 250), email, telefono, sector_id, estado,
    notas: texto(body.notas, 1000), telegram_chat_id: texto(body.telegram_chat_id, 40),
  };
  return { datos, errores };
}

// ---------- Listado ----------
r.get('/', requiere('clientes:leer'), async (c) => {
  const { page, size, offset } = paginacion(c, 10000);
  const q = c.req.query('q');
  const estado = c.req.query('estado');
  const sector = c.req.query('sector');
  const plan = c.req.query('plan');
  const deuda = c.req.query('deuda'); // 'con' | 'sin' | 'corte'
  const where: string[] = ['1=1'];
  const params: unknown[] = [hoy()];
  if (q) {
    for (const palabra of normalizar(q).split(' ').slice(0, 5)) {
      where.push(`c.busqueda LIKE ? ESCAPE '\\'`);
      params.push(like(palabra));
    }
  }
  if (estado && ESTADOS.includes(estado)) { where.push('c.estado = ?'); params.push(estado); }
  if (sector) { where.push('c.sector_id = ?'); params.push(Number(sector)); }
  if (plan) { where.push('cp.plan_id = ?'); params.push(Number(plan)); }
  const corte = Number((await c.env.DB.prepare(`SELECT valor FROM configuracion WHERE clave='avisos_meses_corte'`).first<{ valor: string }>())?.valor ?? 3);
  if (deuda === 'con') where.push('COALESCE(d.deuda, 0) > 0');
  if (deuda === 'sin') where.push('COALESCE(d.deuda, 0) = 0');
  if (deuda === 'corte') { where.push('COALESCE(d.meses, 0) >= ?'); params.push(corte); }

  const base = `
    FROM clientes c
    LEFT JOIN sectores s ON s.id = c.sector_id
    LEFT JOIN clientes_planes cp ON cp.cliente_id = c.id AND cp.hasta IS NULL
    LEFT JOIN planes p ON p.id = cp.plan_id
    LEFT JOIN (SELECT cliente_id, SUM(monto_centavos - pagado_centavos) AS deuda, COUNT(*) AS meses
               FROM cuotas WHERE estado = 'pendiente' AND vence <= ? GROUP BY cliente_id) d ON d.cliente_id = c.id
    WHERE ${where.join(' AND ')}`;
  const [filas, total] = await c.env.DB.batch([
    c.env.DB.prepare(`SELECT c.id, c.cedula, c.nombres, c.apellidos, c.email, c.telefono, c.direccion, c.estado,
        c.fecha_registro, c.fecha_nacimiento, c.sector_id, s.nombre AS sector, cp.plan_id, p.nombre AS plan,
        cp.precio_centavos, (c.telegram_chat_id IS NOT NULL) AS tiene_telegram,
        COALESCE(d.deuda, 0) AS deuda_centavos, COALESCE(d.meses, 0) AS meses_deuda
        ${base} ORDER BY c.apellidos, c.nombres LIMIT ? OFFSET ?`).bind(...params, size, offset),
    c.env.DB.prepare(`SELECT COUNT(*) AS n ${base}`).bind(...params),
  ]);
  return c.json({ datos: filas.results, total: (total.results[0] as { n: number }).n, page, size, meses_corte: corte });
});

// ---------- Estadísticas ----------
r.get('/estadisticas', requiere('clientes:leer'), async (c) => {
  const filas = await c.env.DB.prepare(`SELECT estado, COUNT(*) AS n FROM clientes GROUP BY estado`).all<{ estado: string; n: number }>();
  const porEstado = Object.fromEntries(filas.results.map((f) => [f.estado, f.n]));
  const total = filas.results.reduce((a, f) => a + f.n, 0);
  return c.json({ total, activo: porEstado.activo ?? 0, suspendido: porEstado.suspendido ?? 0, inactivo: porEstado.inactivo ?? 0 });
});

// ---------- Detalle ----------
r.get('/:id{[0-9]+}', requiere('clientes:leer'), async (c) => {
  const id = Number(c.req.param('id'));
  await generarCuotas(c.env.DB, [id], hoy());
  const [cli, planes, cuotas, pagos] = await c.env.DB.batch([
    c.env.DB.prepare(`SELECT c.*, s.nombre AS sector FROM clientes c LEFT JOIN sectores s ON s.id = c.sector_id WHERE c.id = ?`).bind(id),
    c.env.DB.prepare(`SELECT cp.id, cp.plan_id, p.nombre AS plan, cp.precio_centavos, cp.desde, cp.hasta
        FROM clientes_planes cp JOIN planes p ON p.id = cp.plan_id WHERE cp.cliente_id = ? ORDER BY cp.desde DESC, cp.id DESC`).bind(id),
    c.env.DB.prepare(`SELECT id, periodo, vence, monto_centavos, pagado_centavos, estado FROM cuotas
        WHERE cliente_id = ? ORDER BY periodo DESC LIMIT 36`).bind(id),
    c.env.DB.prepare(`SELECT id, numero, fecha, monto_centavos, metodo, estado FROM pagos
        WHERE cliente_id = ? ORDER BY fecha DESC, id DESC LIMIT 50`).bind(id),
  ]);
  const cliente = cli.results[0] as Record<string, unknown> | undefined;
  if (!cliente) throw new ErrorUsuario('Cliente no encontrado', 404);
  delete cliente.busqueda;
  return c.json({ cliente, planes: planes.results, cuotas: cuotas.results, pagos: pagos.results });
});

// ---------- Crear ----------
r.post('/', requiere('clientes:escribir'), async (c) => {
  const body = await c.req.json<Record<string, unknown>>();
  const { datos, errores } = validarCliente(body, { validarCedula: true });
  const plan_id = Number(body.plan_id);
  if (!plan_id) errores.plan_id = 'Elija un plan';
  const fecha_registro = texto(body.fecha_registro, 10) ?? hoy();
  if (!esFecha(fecha_registro)) errores.fecha_registro = 'Fecha no válida';
  if (Object.keys(errores).length) throw new ErrorUsuario('Revise los datos del cliente', 400, errores);

  const plan = await c.env.DB.prepare(`SELECT id, precio_centavos FROM planes WHERE id = ? AND activo = 1`).bind(plan_id).first<{ id: number; precio_centavos: number }>();
  if (!plan) throw new ErrorUsuario('El plan no existe o está inactivo', 400, { plan_id: 'Plan no disponible' });
  const dup = await c.env.DB.prepare(`SELECT id FROM clientes WHERE cedula = ?`).bind(datos.cedula).first();
  if (dup) throw new ErrorUsuario('Ya existe un cliente con esa cédula', 409, { cedula: 'Cédula ya registrada' });

  const u = c.get('usuario');
  const res = await c.env.DB.batch([
    c.env.DB.prepare(`INSERT INTO clientes (cedula, nombres, apellidos, fecha_nacimiento, direccion, email, telefono,
        sector_id, estado, fecha_registro, telegram_chat_id, notas, busqueda, creado_en, actualizado_en)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(
      datos.cedula, datos.nombres, datos.apellidos, datos.fecha_nacimiento, datos.direccion, datos.email,
      datos.telefono, datos.sector_id, datos.estado, fecha_registro, datos.telegram_chat_id, datos.notas,
      busqueda(datos), ahora(), ahora()),
    c.env.DB.prepare(`INSERT INTO clientes_planes (cliente_id, plan_id, precio_centavos, desde)
        VALUES ((SELECT id FROM clientes WHERE cedula = ?), ?, ?, ?)`).bind(datos.cedula, plan.id, plan.precio_centavos, fecha_registro),
    auditar(c.env.DB, u.email, 'crear', 'cliente', null, { cedula: datos.cedula }),
  ]);
  const id = res[0].meta.last_row_id;
  await generarCuotas(c.env.DB, [id], hoy());
  return c.json({ id }, 201);
});

// ---------- Editar ----------
r.put('/:id{[0-9]+}', requiere('clientes:escribir'), async (c) => {
  const id = Number(c.req.param('id'));
  const actual = await c.env.DB.prepare(`SELECT * FROM clientes WHERE id = ?`).bind(id).first<Record<string, unknown>>();
  if (!actual) throw new ErrorUsuario('Cliente no encontrado', 404);
  const body = { ...actual, ...(await c.req.json<Record<string, unknown>>()) };
  const cambiaCedula = String(body.cedula).replace(/\D/g, '') !== actual.cedula;
  const { datos, errores } = validarCliente(body, { validarCedula: cambiaCedula });
  const fecha_registro = texto(body.fecha_registro, 10) ?? String(actual.fecha_registro);
  if (!esFecha(fecha_registro)) errores.fecha_registro = 'Fecha no válida';
  if (Object.keys(errores).length) throw new ErrorUsuario('Revise los datos del cliente', 400, errores);
  if (cambiaCedula) {
    const dup = await c.env.DB.prepare(`SELECT id FROM clientes WHERE cedula = ? AND id <> ?`).bind(datos.cedula, id).first();
    if (dup) throw new ErrorUsuario('Ya existe un cliente con esa cédula', 409, { cedula: 'Cédula ya registrada' });
  }
  if (fecha_registro !== actual.fecha_registro) {
    const pagadas = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM cuotas WHERE cliente_id = ? AND pagado_centavos > 0`).bind(id).first<{ n: number }>();
    if (pagadas?.n) throw new ErrorUsuario('No se puede cambiar la fecha de registro de un cliente que ya tiene pagos', 409);
  }
  const u = c.get('usuario');
  const stmts = [
    c.env.DB.prepare(`UPDATE clientes SET cedula=?, nombres=?, apellidos=?, fecha_nacimiento=?, direccion=?, email=?,
        telefono=?, sector_id=?, estado=?, fecha_registro=?, telegram_chat_id=?, notas=?, busqueda=?, actualizado_en=?
        WHERE id = ?`).bind(
      datos.cedula, datos.nombres, datos.apellidos, datos.fecha_nacimiento, datos.direccion, datos.email,
      datos.telefono, datos.sector_id, datos.estado, fecha_registro, datos.telegram_chat_id, datos.notas,
      busqueda(datos), ahora(), id),
    auditar(c.env.DB, u.email, 'editar', 'cliente', id),
  ];
  if (fecha_registro !== actual.fecha_registro) {
    // Sin pagos: se rehacen las cuotas con la nueva fecha.
    stmts.unshift(c.env.DB.prepare(`DELETE FROM cuotas WHERE cliente_id = ?`).bind(id));
    stmts.push(c.env.DB.prepare(`UPDATE clientes_planes SET desde = ? WHERE cliente_id = ? AND desde = ?`).bind(fecha_registro, id, actual.fecha_registro));
  }
  await c.env.DB.batch(stmts);
  await generarCuotas(c.env.DB, [id], hoy());
  return c.json({ ok: true });
});

// ---------- Cambiar plan ----------
r.put('/:id{[0-9]+}/plan', requiere('clientes:escribir'), async (c) => {
  const id = Number(c.req.param('id'));
  const body = await c.req.json<{ plan_id: number; desde?: string }>();
  const desde = body.desde ?? hoy();
  if (!esFecha(desde)) throw new ErrorUsuario('Fecha no válida');
  const [plan, actual] = await Promise.all([
    c.env.DB.prepare(`SELECT id, precio_centavos FROM planes WHERE id = ? AND activo = 1`).bind(Number(body.plan_id)).first<{ id: number; precio_centavos: number }>(),
    c.env.DB.prepare(`SELECT id, plan_id, desde FROM clientes_planes WHERE cliente_id = ? AND hasta IS NULL`).bind(id).first<{ id: number; plan_id: number; desde: string }>(),
  ]);
  if (!plan) throw new ErrorUsuario('El plan no existe o está inactivo');
  if (actual?.plan_id === plan.id) return c.json({ ok: true, sin_cambios: true });
  if (actual && desde < actual.desde) throw new ErrorUsuario('La fecha del cambio no puede ser anterior al plan actual');
  const u = c.get('usuario');
  const stmts = [];
  if (actual) {
    stmts.push(actual.desde === desde
      ? c.env.DB.prepare(`DELETE FROM clientes_planes WHERE id = ?`).bind(actual.id)
      : c.env.DB.prepare(`UPDATE clientes_planes SET hasta = ? WHERE id = ?`).bind(desde, actual.id));
  }
  stmts.push(
    c.env.DB.prepare(`INSERT INTO clientes_planes (cliente_id, plan_id, precio_centavos, desde) VALUES (?, ?, ?, ?)`).bind(id, plan.id, plan.precio_centavos, desde),
    // Las cuotas aún sin pagar que vencen desde el cambio toman el nuevo precio.
    c.env.DB.prepare(`UPDATE cuotas SET monto_centavos = ? WHERE cliente_id = ? AND vence >= ? AND pagado_centavos = 0 AND estado = 'pendiente'`).bind(plan.precio_centavos, id, desde),
    auditar(c.env.DB, u.email, 'cambiar_plan', 'cliente', id, { de: actual?.plan_id ?? null, a: plan.id, desde }),
  );
  await c.env.DB.batch(stmts);
  await generarCuotas(c.env.DB, [id], hoy());
  return c.json({ ok: true });
});

// ---------- Borrar (solo si no tiene pagos) ----------
r.delete('/:id{[0-9]+}', requiere('clientes:borrar'), async (c) => {
  const id = Number(c.req.param('id'));
  const pagos = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM pagos WHERE cliente_id = ?`).bind(id).first<{ n: number }>();
  if (pagos?.n) {
    throw new ErrorUsuario('El cliente tiene pagos registrados. Para conservar el historial, cámbielo a "inactivo" en lugar de borrarlo.', 409);
  }
  const u = c.get('usuario');
  await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM notificaciones WHERE cliente_id = ?`).bind(id),
    c.env.DB.prepare(`DELETE FROM cuotas WHERE cliente_id = ?`).bind(id),
    c.env.DB.prepare(`DELETE FROM clientes_planes WHERE cliente_id = ?`).bind(id),
    c.env.DB.prepare(`DELETE FROM clientes WHERE id = ?`).bind(id),
    auditar(c.env.DB, u.email, 'borrar', 'cliente', id),
  ]);
  return c.json({ ok: true });
});

// ---------- Importar ----------
r.post('/importar', requiere('clientes:escribir'), async (c) => {
  const { filas } = await c.req.json<{ filas: Record<string, unknown>[] }>();
  if (!Array.isArray(filas) || !filas.length) throw new ErrorUsuario('No hay filas para importar');
  if (filas.length > 500) throw new ErrorUsuario('Máximo 500 filas por importación');

  const [planes, sectores, existentes] = await c.env.DB.batch([
    c.env.DB.prepare(`SELECT id, nombre, precio_centavos FROM planes WHERE activo = 1`),
    c.env.DB.prepare(`SELECT id, nombre FROM sectores`),
    c.env.DB.prepare(`SELECT cedula FROM clientes`),
  ]);
  const planPor = new Map((planes.results as { id: number; nombre: string; precio_centavos: number }[]).map((p) => [normalizar(p.nombre), p]));
  const sectorPor = new Map((sectores.results as { id: number; nombre: string }[]).map((s) => [normalizar(s.nombre), s.id]));
  const cedulas = new Set((existentes.results as { cedula: string }[]).map((x) => x.cedula));

  const errores: { fila: number; error: string }[] = [];
  const stmts: D1PreparedStatement[] = [];
  let importados = 0;
  filas.forEach((f, i) => {
    const fila = i + 2; // fila 1 = encabezados
    const sectorNombre = texto(f.sector, 100);
    const sector_id = sectorNombre ? sectorPor.get(normalizar(sectorNombre)) ?? null : null;
    const { datos, errores: e } = validarCliente({ ...f, sector_id, estado: f.estado || 'activo' }, { validarCedula: false });
    const plan = planPor.get(normalizar(String(f.plan ?? '')));
    const fecha_registro = texto(f.fecha_registro, 10) ?? hoy();
    const problemas = Object.entries(e).map(([k, v]) => `${k}: ${v}`);
    if (sectorNombre && !sector_id) problemas.push(`el sector "${sectorNombre}" no existe`);
    if (!plan) problemas.push(`el plan "${f.plan ?? ''}" no existe`);
    if (!esFecha(fecha_registro)) problemas.push('fecha_registro no válida (use AAAA-MM-DD)');
    if (cedulas.has(datos.cedula)) problemas.push('la cédula ya existe');
    if (problemas.length) { errores.push({ fila, error: problemas.join('; ') }); return; }
    cedulas.add(datos.cedula);
    importados++;
    stmts.push(
      c.env.DB.prepare(`INSERT INTO clientes (cedula, nombres, apellidos, fecha_nacimiento, direccion, email, telefono,
          sector_id, estado, fecha_registro, busqueda, creado_en, actualizado_en) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(
        datos.cedula, datos.nombres, datos.apellidos, datos.fecha_nacimiento, datos.direccion, datos.email,
        datos.telefono, datos.sector_id, datos.estado, fecha_registro, busqueda(datos), ahora(), ahora()),
      c.env.DB.prepare(`INSERT INTO clientes_planes (cliente_id, plan_id, precio_centavos, desde)
          VALUES ((SELECT id FROM clientes WHERE cedula = ?), ?, ?, ?)`).bind(datos.cedula, plan!.id, plan!.precio_centavos, fecha_registro),
    );
  });
  if (stmts.length) {
    stmts.push(auditar(c.env.DB, c.get('usuario').email, 'importar', 'cliente', null, { importados }));
    await c.env.DB.batch(stmts);
    await generarCuotas(c.env.DB, 'todos', hoy());
  }
  return c.json({ importados, errores });
});

export default r;
