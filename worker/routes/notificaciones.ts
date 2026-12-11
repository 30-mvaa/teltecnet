import { Hono } from 'hono';
import type { AppEnv } from '../types';
import { requiere } from '../middleware';
import { ErrorUsuario, auditar, paginacion, texto } from '../lib/util';
import { ahora } from '../lib/fechas';
import { generarCuotas } from '../lib/cuotas';
import { hoy } from '../lib/fechas';
import { calcularAvisos, enviarPendientesTelegram, guardarAvisos } from '../lib/avisos';
import { enlaceWhatsapp } from '../lib/telegram';

const r = new Hono<AppEnv>();
r.use('*', requiere('notificaciones'));

r.get('/', async (c) => {
  const { page, size, offset } = paginacion(c);
  const where = ['1=1'];
  const params: unknown[] = [];
  const estado = c.req.query('estado');
  if (estado && ['pendiente', 'enviada', 'fallida'].includes(estado)) { where.push('n.estado = ?'); params.push(estado); }
  const canal = c.req.query('canal');
  if (canal && ['telegram', 'whatsapp'].includes(canal)) { where.push('n.canal = ?'); params.push(canal); }
  const base = `FROM notificaciones n JOIN clientes c ON c.id = n.cliente_id WHERE ${where.join(' AND ')}`;
  const [filas, tot, resumen] = await c.env.DB.batch([
    c.env.DB.prepare(`SELECT n.*, c.nombres || ' ' || c.apellidos AS cliente, c.telefono ${base} ORDER BY n.id DESC LIMIT ? OFFSET ?`).bind(...params, size, offset),
    c.env.DB.prepare(`SELECT COUNT(*) AS n ${base}`).bind(...params),
    c.env.DB.prepare(`SELECT estado, canal, COUNT(*) AS n FROM notificaciones GROUP BY estado, canal`),
  ]);
  const datos = (filas.results as any[]).map((n) => ({
    ...n, whatsapp: n.canal === 'whatsapp' ? enlaceWhatsapp(n.telefono, n.mensaje) : null,
  }));
  return c.json({ datos, total: (tot.results[0] as { n: number }).n, resumen: resumen.results, page, size, telegram: Boolean(c.env.TELEGRAM_BOT_TOKEN) });
});

/** Vista previa de los avisos que corresponden hoy (no guarda nada). */
r.get('/avisos', async (c) => {
  await generarCuotas(c.env.DB, 'todos', hoy());
  return c.json(await calcularAvisos(c.env.DB));
});

/** Crea los avisos de hoy y envía por Telegram los primeros (el resto, la tarea programada). */
r.post('/generar', async (c) => {
  await generarCuotas(c.env.DB, 'todos', hoy());
  const avisos = await calcularAvisos(c.env.DB);
  const creadas = await guardarAvisos(c.env.DB, avisos, c.get('usuario').id);
  const envio = await enviarPendientesTelegram(c.env.DB, c.env, 20);
  await auditar(c.env.DB, c.get('usuario').email, 'generar', 'notificaciones', null, { creadas }).run();
  return c.json({ creadas, ...envio });
});

/** Mensaje manual a uno o varios clientes. */
r.post('/manual', async (c) => {
  const b = await c.req.json<{ cliente_ids: number[]; mensaje: string }>();
  const mensaje = texto(b.mensaje, 1000);
  const ids = Array.isArray(b.cliente_ids) ? [...new Set(b.cliente_ids.map(Number).filter(Boolean))] : [];
  if (!mensaje) throw new ErrorUsuario('Escriba el mensaje');
  if (!ids.length) throw new ErrorUsuario('Elija al menos un cliente');
  if (ids.length > 500) throw new ErrorUsuario('Máximo 500 clientes por envío');
  const clientes = (await c.env.DB.prepare(`SELECT id, telefono, telegram_chat_id FROM clientes WHERE id IN (${ids.map(() => '?').join(',')})`)
    .bind(...ids).all<{ id: number; telefono: string | null; telegram_chat_id: string | null }>()).results;
  const st = c.env.DB.prepare(`INSERT INTO notificaciones (cliente_id, tipo, canal, mensaje, usuario_id, creado_en) VALUES (?, 'manual', ?, ?, ?, ?)`);
  const validos = clientes.filter((x) => x.telegram_chat_id || x.telefono);
  if (validos.length) {
    await c.env.DB.batch(validos.map((x) => st.bind(x.id, x.telegram_chat_id ? 'telegram' : 'whatsapp', mensaje, c.get('usuario').id, ahora())));
  }
  const envio = await enviarPendientesTelegram(c.env.DB, c.env, 20);
  return c.json({ creadas: validos.length, sin_contacto: clientes.length - validos.length, ...envio });
});

r.post('/enviar-pendientes', async (c) => c.json(await enviarPendientesTelegram(c.env.DB, c.env)));

/** Marca como enviada una notificación de WhatsApp (después de abrir el enlace). */
r.post('/:id{[0-9]+}/enviada', async (c) => {
  await c.env.DB.prepare(`UPDATE notificaciones SET estado = 'enviada', enviado_en = ? WHERE id = ? AND estado <> 'enviada'`)
    .bind(ahora(), Number(c.req.param('id'))).run();
  return c.json({ ok: true });
});

r.post('/:id{[0-9]+}/reintentar', async (c) => {
  await c.env.DB.prepare(`UPDATE notificaciones SET estado = 'pendiente', error = NULL WHERE id = ? AND estado = 'fallida'`)
    .bind(Number(c.req.param('id'))).run();
  return c.json(await enviarPendientesTelegram(c.env.DB, c.env, 5));
});

export default r;
