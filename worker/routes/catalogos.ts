// Planes, sectores, usuarios, configuración y auditoría.
import { Hono } from 'hono';
import type { AppEnv, Usuario } from '../types';
import { requiere } from '../middleware';
import { ErrorUsuario, aCentavos, auditar, emailValido, texto } from '../lib/util';
import { ahora } from '../lib/fechas';
import { permisosDe } from '../lib/auth';
import { crearEnlaceTelegram, nombreDelBot } from './auth';
import { TIENE_TELEGRAM, chatIdValido, duenoDelTelegram, sentenciasGuardarTelegram } from '../lib/cifrado';
import { enviarTelegram } from '../lib/telegram';
import type { Context } from 'hono';

const r = new Hono<AppEnv>();

r.get('/yo', (c) => {
  const u = c.get('usuario');
  return c.json({ ...u, tiene_telegram: Boolean(u.tiene_telegram), permisos: permisosDe(u.rol) });
});

/** Enlace para que el propio usuario vincule su Telegram. */
r.post('/yo/telegram', async (c) => c.json(await crearEnlaceTelegram(c.env, c.get('usuario').id)));

// ---------- Planes ----------
r.get('/planes', async (c) => {
  const filas = await c.env.DB.prepare(`SELECT p.*, (SELECT COUNT(*) FROM clientes_planes cp JOIN clientes cl ON cl.id = cp.cliente_id
      WHERE cp.plan_id = p.id AND cp.hasta IS NULL AND cl.estado = 'activo') AS clientes,
      (SELECT COUNT(DISTINCT cp.cliente_id) FROM clientes_planes cp WHERE cp.plan_id = p.id) AS usos
      FROM planes p ORDER BY p.activo DESC, p.nombre`).all();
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
  try {
    await c.env.DB.batch([
      c.env.DB.prepare(`UPDATE planes SET nombre = ?, precio_centavos = ?, descripcion = ?, activo = ? WHERE id = ?`)
        .bind(nombre, precio, texto(b.descripcion, 300), activo, id),
      auditar(c.env.DB, c.get('usuario').email, 'editar', 'plan', id, { precio_antes: actual.precio_centavos, precio, activo }),
    ]);
  } catch (e) {
    if (String(e).includes('UNIQUE')) throw new ErrorUsuario('Ya existe un plan con ese nombre', 409);
    throw e;
  }
  return c.json({ ok: true });
});

/** Confirmación escrita: el usuario debe escribir "eliminar". */
function exigirConfirmacion(b: Record<string, unknown>) {
  if (String(b.confirmacion ?? '').trim().toLowerCase() !== 'eliminar') throw new ErrorUsuario('Escriba ELIMINAR para confirmar', 400, { confirmacion: 'Escriba ELIMINAR' });
}

/**
 * Eliminar un plan: solo si ningún cliente lo usó nunca. Las cuotas y pagos guardan de qué plan venían,
 * así que borrar un plan usado dañaría el historial. Para esos casos existe "Inactivo".
 */
r.delete('/planes/:id{[0-9]+}', requiere('catalogos:escribir'), async (c) => {
  const id = Number(c.req.param('id'));
  exigirConfirmacion(await c.req.json<Record<string, unknown>>().catch(() => ({})));
  const plan = await c.env.DB.prepare(`SELECT nombre, (SELECT COUNT(DISTINCT cliente_id) FROM clientes_planes WHERE plan_id = ?) AS usos FROM planes WHERE id = ?`)
    .bind(id, id).first<{ nombre: string; usos: number }>();
  if (!plan) throw new ErrorUsuario('Plan no encontrado', 404);
  if (plan.usos > 0) {
    throw new ErrorUsuario(`No se puede eliminar "${plan.nombre}": ${plan.usos} cliente(s) lo tienen o lo tuvieron y su historial de cobros depende de él. Márquelo como Inactivo para que no aparezca en clientes nuevos.`, 409);
  }
  await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM planes WHERE id = ?`).bind(id),
    auditar(c.env.DB, c.get('usuario').email, 'eliminar', 'plan', id, { nombre: plan.nombre }),
  ]);
  return c.json({ ok: true });
});

// ---------- Sectores ----------
r.get('/sectores', async (c) => {
  const filas = await c.env.DB.prepare(`SELECT s.*, (SELECT COUNT(*) FROM clientes cl WHERE cl.sector_id = s.id AND cl.estado = 'activo') AS clientes,
      (SELECT COUNT(*) FROM clientes cl WHERE cl.sector_id = s.id) AS usos
      FROM sectores s ORDER BY s.activo DESC, s.nombre`).all();
  return c.json(filas.results);
});

r.post('/sectores', requiere('catalogos:escribir'), async (c) => {
  const b = await c.req.json<Record<string, unknown>>();
  const nombre = texto(b.nombre, 80);
  if (!nombre) throw new ErrorUsuario('El nombre es requerido');
  try {
    const res = await c.env.DB.prepare(`INSERT INTO sectores (nombre, descripcion) VALUES (?, ?)`).bind(nombre, texto(b.descripcion, 300)).run();
    await auditar(c.env.DB, c.get('usuario').email, 'crear', 'sector', res.meta.last_row_id, { nombre }).run();
    return c.json({ id: res.meta.last_row_id }, 201);
  } catch (e) {
    if (String(e).includes('UNIQUE')) throw new ErrorUsuario('Ya existe un sector con ese nombre', 409);
    throw e;
  }
});

r.put('/sectores/:id{[0-9]+}', requiere('catalogos:escribir'), async (c) => {
  const id = Number(c.req.param('id'));
  const b = await c.req.json<Record<string, unknown>>();
  const nombre = texto(b.nombre, 80);
  if (!nombre) throw new ErrorUsuario('El nombre es requerido');
  if (!(await c.env.DB.prepare(`SELECT 1 FROM sectores WHERE id = ?`).bind(id).first())) throw new ErrorUsuario('Sector no encontrado', 404);
  const activo = b.activo === false || b.activo === 0 ? 0 : 1;
  try {
    await c.env.DB.batch([
      c.env.DB.prepare(`UPDATE sectores SET nombre = ?, descripcion = ?, activo = ? WHERE id = ?`).bind(nombre, texto(b.descripcion, 300), activo, id),
      auditar(c.env.DB, c.get('usuario').email, 'editar', 'sector', id, { nombre, activo }),
    ]);
  } catch (e) {
    if (String(e).includes('UNIQUE')) throw new ErrorUsuario('Ya existe un sector con ese nombre', 409);
    throw e;
  }
  return c.json({ ok: true });
});

/**
 * Eliminar un sector. Si tiene clientes, hay que decir a dónde pasan (otro sector o "sin sector");
 * se mueven y se elimina en una sola operación.
 */
r.delete('/sectores/:id{[0-9]+}', requiere('catalogos:escribir'), async (c) => {
  const id = Number(c.req.param('id'));
  const b = await c.req.json<Record<string, unknown>>().catch(() => ({} as Record<string, unknown>));
  exigirConfirmacion(b);
  const sector = await c.env.DB.prepare(`SELECT nombre, (SELECT COUNT(*) FROM clientes WHERE sector_id = ?) AS usos FROM sectores WHERE id = ?`)
    .bind(id, id).first<{ nombre: string; usos: number }>();
  if (!sector) throw new ErrorUsuario('Sector no encontrado', 404);
  let destino: number | null = null;
  if (sector.usos > 0) {
    if (b.mover_a === undefined || b.mover_a === '') {
      throw new ErrorUsuario(`"${sector.nombre}" tiene ${sector.usos} cliente(s). Elija a qué sector pasan antes de eliminarlo.`, 409, { mover_a: 'Elija un sector' });
    }
    if (b.mover_a !== 'ninguno') {
      destino = Number(b.mover_a);
      if (!destino || destino === id || !(await c.env.DB.prepare(`SELECT 1 FROM sectores WHERE id = ?`).bind(destino).first())) {
        throw new ErrorUsuario('El sector de destino no es válido', 400, { mover_a: 'No válido' });
      }
    }
  }
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE clientes SET sector_id = ?, actualizado_en = ? WHERE sector_id = ?`).bind(destino, ahora(), id),
    c.env.DB.prepare(`DELETE FROM sectores WHERE id = ?`).bind(id),
    auditar(c.env.DB, c.get('usuario').email, 'eliminar', 'sector', id, { nombre: sector.nombre, clientes_movidos: sector.usos, a: destino ?? 'sin sector' }),
  ]);
  return c.json({ ok: true, clientes_movidos: sector.usos });
});

// ---------- Usuarios ----------
const ROLES = ['administrador', 'economia', 'atencion_cliente'];

/** Accesos de cada rol (para mostrarlos en Configuración → Usuarios). */
r.get('/roles', requiere('usuarios'), (c) => c.json(Object.fromEntries(ROLES.map((rol) => [rol, permisosDe(rol as Usuario['rol'])]))));

r.get('/usuarios', requiere('usuarios'), async (c) => {
  return c.json((await c.env.DB.prepare(`SELECT id, email, nombre, rol, activo, creado_en, ${TIENE_TELEGRAM} AS tiene_telegram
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
    c.env.DB.prepare(`UPDATE usuarios SET telegram_cifrado = NULL, telegram_hash = NULL, telegram_chat_id = NULL WHERE id = ?`).bind(id),
    c.env.DB.prepare(`DELETE FROM sesiones WHERE usuario_id = ?`).bind(id),
    auditar(c.env.DB, c.get('usuario').email, 'quitar_telegram', 'usuario', id),
  ]);
  return c.json({ ok: true });
});

/**
 * Comprueba el chat id escrito a mano: formato, que no lo tenga otro usuario y que el bot pueda escribirle
 * (le envía un mensaje de bienvenida). Devuelve el chat id listo para guardar cifrado, o null si se dejó vacío.
 */
async function comprobarChatId(c: Context<AppEnv>, valor: unknown, nombre: string, email: string, excepto = 0): Promise<string | null> {
  if (valor === undefined || valor === null || String(valor).trim() === '') return null;
  const chat = chatIdValido(valor);
  if (!chat) throw new ErrorUsuario('El chat id de Telegram son solo números (por ejemplo 123456789)', 400, { telegram_chat_id: 'Solo números' });
  const dueno = await duenoDelTelegram(c.env, c.req.raw, chat, excepto);
  if (dueno) throw new ErrorUsuario(`Ese Telegram ya está vinculado al usuario ${dueno.email}`, 409, { telegram_chat_id: 'Ya está en uso' });
  if (!c.env.TELEGRAM_BOT_TOKEN) throw new ErrorUsuario('Telegram no está configurado (falta TELEGRAM_BOT_TOKEN).');
  const envio = await enviarTelegram(c.env, chat,
    `👋 Hola ${nombre.split(' ')[0]}. Este Telegram quedó registrado para ingresar al panel de TelTec Net con el correo ${email}.\nAquí te llegarán tus códigos de ingreso.`);
  if (!envio.ok) {
    const bot = await nombreDelBot(c.env).then((n) => `@${n}`).catch(() => 'de TelTec Net');
    throw new ErrorUsuario(`Telegram no pudo escribirle a ese chat id. Pida a la persona que abra el bot ${bot}, pulse "Iniciar" y vuelva a intentar. Revise también el número.`,
      400, { telegram_chat_id: 'El bot no puede escribirle' });
  }
  return chat;
}

r.post('/usuarios', requiere('usuarios'), async (c) => {
  const b = await c.req.json<Record<string, unknown>>();
  const email = texto(b.email, 150)?.toLowerCase();
  const nombre = texto(b.nombre, 100);
  const rol = String(b.rol);
  if (!email || !emailValido(email)) throw new ErrorUsuario('Email no válido');
  if (!nombre) throw new ErrorUsuario('El nombre es requerido');
  if (!ROLES.includes(rol)) throw new ErrorUsuario('Rol no válido');
  if (await c.env.DB.prepare(`SELECT 1 FROM usuarios WHERE email = ?`).bind(email).first()) throw new ErrorUsuario('Ya existe un usuario con ese email', 409);
  const chat = await comprobarChatId(c, b.telegram_chat_id, nombre, email);
  try {
    const res = await c.env.DB.prepare(`INSERT INTO usuarios (email, nombre, rol) VALUES (?, ?, ?)`).bind(email, nombre, rol).run();
    const id = Number(res.meta.last_row_id);
    await c.env.DB.batch([
      ...(chat ? await sentenciasGuardarTelegram(c.env, c.req.raw, id, chat) : []),
      auditar(c.env.DB, c.get('usuario').email, 'crear', 'usuario', id, { email, rol, telegram: chat ? 'vinculado (cifrado)' : 'sin vincular' }),
    ]);
    return c.json({ id, tiene_telegram: Boolean(chat) }, 201);
  } catch (e) {
    if (String(e).includes('UNIQUE')) throw new ErrorUsuario('Ya existe un usuario con ese email o ese Telegram', 409);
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
  const actual = await c.env.DB.prepare(`SELECT email FROM usuarios WHERE id = ?`).bind(id).first<{ email: string }>();
  if (!actual) throw new ErrorUsuario('Usuario no encontrado', 404);
  const nombre = texto(b.nombre, 100) ?? 'Usuario';
  // Chat id nuevo (opcional): reemplaza el anterior y cierra sus sesiones abiertas.
  const chat = await comprobarChatId(c, b.telegram_chat_id, nombre, actual.email, id);
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE usuarios SET nombre = ?, rol = ?, activo = ? WHERE id = ?`).bind(nombre, rol, activo, id),
    ...(chat ? await sentenciasGuardarTelegram(c.env, c.req.raw, id, chat) : []),
    // Sin acceso o Telegram cambiado = se cierran sus sesiones abiertas al instante.
    c.env.DB.prepare(`DELETE FROM sesiones WHERE usuario_id = ? AND (? = 0 OR ? = 1) AND usuario_id <> ?`).bind(id, activo, chat ? 1 : 0, yo.id),
    auditar(c.env.DB, yo.email, 'editar', 'usuario', id, chat ? { rol, activo, telegram: 'cambiado (cifrado)' } : { rol, activo }),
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
r.get('/auditoria', requiere('auditoria'), async (c) => {
  return c.json((await c.env.DB.prepare(`SELECT * FROM auditoria ORDER BY id DESC LIMIT 200`).all()).results);
});

export default r;
