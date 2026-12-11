// Planes, sectores, usuarios, configuración y auditoría.
import { Hono } from 'hono';
import type { AppEnv } from '../types';
import { requiere } from '../middleware';
import { ErrorUsuario, aCentavos, auditar, emailValido, texto } from '../lib/util';
import { permisosDe } from '../lib/auth';
import { crearEnlaceTelegram } from './auth';

const r = new Hono<AppEnv>();

r.get('/yo', (c) => {
  const { telegram_chat_id, ...u } = c.get('usuario');
  return c.json({ ...u, tiene_telegram: Boolean(telegram_chat_id), permisos: permisosDe(u.rol) });
});

/** Enlace para que el propio usuario vincule su Telegram. */
r.post('/yo/telegram', async (c) => c.json(await crearEnlaceTelegram(c.env, c.get('usuario').id)));

// ---------- Planes ----------
r.get('/planes', async (c) => {
  const filas = await c.env.DB.prepare(`SELECT p.*, (SELECT COUNT(*) FROM clientes_planes cp JOIN clientes cl ON cl.id = cp.cliente_id
      WHERE cp.plan_id = p.id AND cp.hasta IS NULL AND cl.estado = 'activo') AS clientes FROM planes p ORDER BY p.activo DESC, p.nombre`).all();
  return c.json(filas.results);
});

r.post('/planes', requiere('catalogos:escribir'), async (c) => {
  const b = await c.req.json<Record<string, unknown>>();
  const nombre = texto(b.nombre, 80);
  if (!nombre) throw new ErrorUsuario('El nombre es requerido', 400, { nombre: 'Requerido' });
  const precio = aCentavos(b.precio, 'precio');
  try {
    const res = await c.env.DB.prepare(`INSERT INTO planes (nombre, precio_centavos, descripcion) VALUES (?, ?, ?)`)
      .bind(nombre, precio, texto(b.descripcion, 300)).run();
    await auditar(c.env.DB, c.get('usuario').email, 'crear', 'plan', res.meta.last_row_id, { nombre, precio }).run();
    return c.json({ id: res.meta.last_row_id }, 201);
  } catch (e) {
    if (String(e).includes('UNIQUE')) throw new ErrorUsuario('Ya existe un plan con ese nombre', 409);
    throw e;
  }
});

r.put('/planes/:id{[0-9]+}', requiere('catalogos:escribir'), async (c) => {
  const id = Number(c.req.param('id'));
  const b = await c.req.json<Record<string, unknown>>();
  const actual = await c.env.DB.prepare(`SELECT * FROM planes WHERE id = ?`).bind(id).first<{ precio_centavos: number }>();
  if (!actual) throw new ErrorUsuario('Plan no encontrado', 404);
  const nombre = texto(b.nombre, 80);
  if (!nombre) throw new ErrorUsuario('El nombre es requerido');
  const precio = aCentavos(b.precio, 'precio');
  const activo = b.activo === false || b.activo === 0 ? 0 : 1;
  // Cambiar el precio de un plan NO cambia lo que pagan los clientes que ya lo tienen:
  // para eso se usa "cambiar plan" en cada cliente o se crea un plan nuevo.
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE planes SET nombre = ?, precio_centavos = ?, descripcion = ?, activo = ? WHERE id = ?`)
      .bind(nombre, precio, texto(b.descripcion, 300), activo, id),
    auditar(c.env.DB, c.get('usuario').email, 'editar', 'plan', id, { precio_antes: actual.precio_centavos, precio }),
  ]);
  return c.json({ ok: true });
});

// ---------- Sectores ----------
r.get('/sectores', async (c) => {
  const filas = await c.env.DB.prepare(`SELECT s.*, (SELECT COUNT(*) FROM clientes cl WHERE cl.sector_id = s.id AND cl.estado = 'activo') AS clientes
      FROM sectores s ORDER BY s.activo DESC, s.nombre`).all();
  return c.json(filas.results);
});

r.post('/sectores', requiere('catalogos:escribir'), async (c) => {
  const b = await c.req.json<Record<string, unknown>>();
  const nombre = texto(b.nombre, 80);
  if (!nombre) throw new ErrorUsuario('El nombre es requerido');
  try {
    const res = await c.env.DB.prepare(`INSERT INTO sectores (nombre, descripcion) VALUES (?, ?)`).bind(nombre, texto(b.descripcion, 300)).run();
    return c.json({ id: res.meta.last_row_id }, 201);
  } catch (e) {
    if (String(e).includes('UNIQUE')) throw new ErrorUsuario('Ya existe un sector con ese nombre', 409);
    throw e;
  }
});

r.put('/sectores/:id{[0-9]+}', requiere('catalogos:escribir'), async (c) => {
  const b = await c.req.json<Record<string, unknown>>();
  const nombre = texto(b.nombre, 80);
  if (!nombre) throw new ErrorUsuario('El nombre es requerido');
  await c.env.DB.prepare(`UPDATE sectores SET nombre = ?, descripcion = ?, activo = ? WHERE id = ?`)
    .bind(nombre, texto(b.descripcion, 300), b.activo === false || b.activo === 0 ? 0 : 1, Number(c.req.param('id'))).run();
  return c.json({ ok: true });
});

// ---------- Usuarios ----------
const ROLES = ['administrador', 'economia', 'atencion_cliente'];

r.get('/usuarios', requiere('usuarios'), async (c) => {
  return c.json((await c.env.DB.prepare(`SELECT id, email, nombre, rol, activo, creado_en, (telegram_chat_id IS NOT NULL) AS tiene_telegram
      FROM usuarios ORDER BY activo DESC, nombre`).all()).results);
});

r.post('/usuarios/:id{[0-9]+}/telegram', requiere('usuarios'), async (c) => {
  const id = Number(c.req.param('id'));
  const u = await c.env.DB.prepare(`SELECT id FROM usuarios WHERE id = ? AND activo = 1`).bind(id).first();
  if (!u) throw new ErrorUsuario('Usuario no encontrado o sin acceso', 404);
  await auditar(c.env.DB, c.get('usuario').email, 'enlace_telegram', 'usuario', id).run();
  return c.json(await crearEnlaceTelegram(c.env, id));
});

r.delete('/usuarios/:id{[0-9]+}/telegram', requiere('usuarios'), async (c) => {
  const id = Number(c.req.param('id'));
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE usuarios SET telegram_chat_id = NULL WHERE id = ?`).bind(id),
    c.env.DB.prepare(`DELETE FROM sesiones WHERE usuario_id = ?`).bind(id),
    auditar(c.env.DB, c.get('usuario').email, 'quitar_telegram', 'usuario', id),
  ]);
  return c.json({ ok: true });
});

r.post('/usuarios', requiere('usuarios'), async (c) => {
  const b = await c.req.json<Record<string, unknown>>();
  const email = texto(b.email, 150)?.toLowerCase();
  const nombre = texto(b.nombre, 100);
  const rol = String(b.rol);
  if (!email || !emailValido(email)) throw new ErrorUsuario('Email no válido');
  if (!nombre) throw new ErrorUsuario('El nombre es requerido');
  if (!ROLES.includes(rol)) throw new ErrorUsuario('Rol no válido');
  try {
    const res = await c.env.DB.prepare(`INSERT INTO usuarios (email, nombre, rol) VALUES (?, ?, ?)`).bind(email, nombre, rol).run();
    await auditar(c.env.DB, c.get('usuario').email, 'crear', 'usuario', res.meta.last_row_id, { email, rol }).run();
    return c.json({ id: res.meta.last_row_id }, 201);
  } catch (e) {
    if (String(e).includes('UNIQUE')) throw new ErrorUsuario('Ya existe un usuario con ese email', 409);
    throw e;
  }
});

r.put('/usuarios/:id{[0-9]+}', requiere('usuarios'), async (c) => {
  const id = Number(c.req.param('id'));
  const b = await c.req.json<Record<string, unknown>>();
  const yo = c.get('usuario');
  const rol = String(b.rol);
  const activo = b.activo === false || b.activo === 0 ? 0 : 1;
  if (!ROLES.includes(rol)) throw new ErrorUsuario('Rol no válido');
  if (id === yo.id && (rol !== 'administrador' || !activo)) throw new ErrorUsuario('No puede quitarse a sí mismo el rol de administrador');
  if (rol !== 'administrador' || !activo) {
    const otros = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM usuarios WHERE rol = 'administrador' AND activo = 1 AND id <> ?`).bind(id).first<{ n: number }>();
    if (!otros?.n) throw new ErrorUsuario('Debe quedar al menos un administrador activo');
  }
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE usuarios SET nombre = ?, rol = ?, activo = ? WHERE id = ?`).bind(texto(b.nombre, 100) ?? 'Usuario', rol, activo, id),
    // Sin acceso = se cierran sus sesiones abiertas al instante.
    c.env.DB.prepare(`DELETE FROM sesiones WHERE usuario_id = ? AND ? = 0`).bind(id, activo),
    auditar(c.env.DB, yo.email, 'editar', 'usuario', id, { rol, activo }),
  ]);
  return c.json({ ok: true });
});

// ---------- Configuración ----------
r.get('/configuracion', async (c) => {
  const filas = await c.env.DB.prepare(`SELECT clave, valor FROM configuracion`).all<{ clave: string; valor: string }>();
  return c.json({
    ...Object.fromEntries(filas.results.map((f) => [f.clave, f.valor])),
    telegram_configurado: Boolean(c.env.TELEGRAM_BOT_TOKEN),
  });
});

r.put('/configuracion', requiere('configuracion'), async (c) => {
  const b = await c.req.json<Record<string, unknown>>();
  const permitidas = ['empresa_nombre', 'empresa_ruc', 'empresa_telefono', 'empresa_direccion',
    'avisos_dias_antes', 'avisos_dias_despues', 'avisos_meses_corte', 'avisos_automaticos'];
  const stmts = [];
  for (const k of permitidas) {
    if (b[k] === undefined) continue;
    let v = String(b[k]).trim().slice(0, 200);
    if (k.startsWith('avisos_') && k !== 'avisos_automaticos') {
      const n = Number(v);
      if (!Number.isInteger(n) || n < 0 || n > 60) throw new ErrorUsuario(`Valor no válido para ${k}`);
    }
    if (k === 'avisos_automaticos') v = v === '1' || v === 'true' ? '1' : '0';
    stmts.push(c.env.DB.prepare(`INSERT INTO configuracion (clave, valor) VALUES (?, ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor`).bind(k, v));
  }
  if (stmts.length) {
    stmts.push(auditar(c.env.DB, c.get('usuario').email, 'editar', 'configuracion', null, b));
    await c.env.DB.batch(stmts);
  }
  return c.json({ ok: true });
});

// ---------- Auditoría ----------
r.get('/auditoria', requiere('usuarios'), async (c) => {
  return c.json((await c.env.DB.prepare(`SELECT * FROM auditoria ORDER BY id DESC LIMIT 200`).all()).results);
});

export default r;
