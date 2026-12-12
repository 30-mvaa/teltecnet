import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { AppEnv, Env } from './types';
import { autenticar, mismoOrigen } from './middleware';
import { ErrorUsuario } from './lib/util';
import { ahora, horaEC, hoy } from './lib/fechas';
import { generarCuotas } from './lib/cuotas';
import { avisosAutomaticosActivos, calcularAvisos, enviarPendientesTelegram, guardarAvisos } from './lib/avisos';
import { enviarTelegram } from './lib/telegram';
import catalogos from './routes/catalogos';
import clientes from './routes/clientes';
import pagos from './routes/pagos';
import reportes from './routes/reportes';
import gastos from './routes/gastos';
import notificaciones from './routes/notificaciones';
import auth, { completarVinculo } from './routes/auth';
import { limpiarAuth } from './lib/auth';
import { cifrarPendientes } from './lib/cifrado';

const app = new Hono<AppEnv>();

// Cabeceras de seguridad en todas las respuestas de la API.
app.use('*', async (c, next) => {
  await next();
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'same-origin');
  c.header('Cache-Control', c.res.headers.get('Cache-Control') ?? 'no-store');
});

// ---------- Webhook de Telegram (público, protegido con secreto) ----------
app.post('/telegram/webhook', async (c) => {
  const secreto = c.env.TELEGRAM_WEBHOOK_SECRET;
  if (!secreto || c.req.header('X-Telegram-Bot-Api-Secret-Token') !== secreto) return c.json({ ok: false }, 403);
  const update = await c.req.json<any>().catch(() => ({}));
  const msg = update?.message;
  const chatId = msg?.chat?.id ? String(msg.chat.id) : null;
  const textoMsg = String(msg?.text ?? '').trim();
  if (!chatId) return c.json({ ok: true });

  const responder = (t: string) => c.executionCtx.waitUntil(enviarTelegram(c.env, chatId, t));
  const vinculo = textoMsg.match(/^\/start u_([A-Za-z0-9_-]{10,60})$/);
  if (vinculo) {
    // Usuario del panel que abrió su enlace de vinculación.
    responder(await completarVinculo(c.env, c.req.raw, vinculo[1], chatId));
  } else if (textoMsg.startsWith('/start')) {
    responder('👋 ¡Hola! Soy el asistente de TelTec Net.\nPara recibir tus avisos de pago aquí, envíame tu número de cédula (10 dígitos).');
  } else if (/^\d{10}(\d{3})?$/.test(textoMsg)) {
    const cli = await c.env.DB.prepare(`SELECT id, nombres, telegram_chat_id FROM clientes WHERE cedula = ?`).bind(textoMsg)
      .first<{ id: number; nombres: string; telegram_chat_id: string | null }>();
    if (!cli) {
      responder('No encontramos un cliente con esa cédula. Revisa el número o comunícate con TelTec Net.');
    } else if (cli.telegram_chat_id && cli.telegram_chat_id !== chatId) {
      responder('Esa cédula ya está vinculada a otra cuenta de Telegram. Comunícate con TelTec Net si necesitas cambiarla.');
    } else {
      await c.env.DB.prepare(`UPDATE clientes SET telegram_chat_id = ?, actualizado_en = ? WHERE id = ?`).bind(chatId, ahora(), cli.id).run();
      responder(`✅ Listo, ${cli.nombres.split(' ')[0]}. Desde ahora recibirás aquí tus avisos de pago y comprobantes.`);
    }
  } else {
    responder('Envíame tu número de cédula (10 dígitos) para vincular tu cuenta.');
  }
  return c.json({ ok: true });
});

// ---------- API del panel (requiere sesión) ----------
app.use('/api/*', mismoOrigen);
app.route('/api/auth', auth);

const api = new Hono<AppEnv>();
api.use('*', autenticar);
api.route('/', catalogos);
api.route('/clientes', clientes);
api.route('/pagos', pagos);
api.route('/reportes', reportes);
api.route('/gastos', gastos);
api.route('/notificaciones', notificaciones);
app.route('/api', api);

app.notFound((c) => (c.req.path.startsWith('/api/') ? c.json({ error: 'Ruta no encontrada' }, 404) : c.env.ASSETS.fetch(c.req.raw)));

app.onError((err, c) => {
  if (err instanceof ErrorUsuario) return c.json({ error: err.message, campos: err.campos }, err.status);
  if (err instanceof HTTPException) return c.json({ error: err.message }, err.status);
  if (err instanceof SyntaxError) return c.json({ error: 'Datos mal formados' }, 400);
  // Detalle solo en los registros del Worker, nunca al usuario.
  console.error('Error no controlado:', c.req.method, c.req.path, err);
  return c.json({ error: 'Ocurrió un error inesperado. Intente de nuevo.' }, 500);
});

// ---------- Tarea programada (cada hora) ----------
async function tareaProgramada(env: Env) {
  await limpiarAuth(env.DB);
  await cifrarPendientes(env).catch((e) => console.error('No se pudieron cifrar los Telegram pendientes:', e));
  await generarCuotas(env.DB, 'todos', hoy());
  // Los avisos automáticos se crean una vez al día, a las 9:00 de Ecuador.
  if (horaEC() === 9 && (await avisosAutomaticosActivos(env.DB))) {
    const avisos = await calcularAvisos(env.DB);
    await guardarAvisos(env.DB, avisos, null);
  }
  // Envía los pendientes de Telegram por tandas (límite del plan gratis).
  if (horaEC() >= 8 && horaEC() <= 20) await enviarPendientesTelegram(env.DB, env);
}

export default {
  fetch: app.fetch,
  scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(tareaProgramada(env));
  },
} satisfies ExportedHandler<Env>;
