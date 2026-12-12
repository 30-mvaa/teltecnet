// Rutas públicas de inicio de sesión (no requieren sesión).
import { Hono } from 'hono';
import type { AppEnv, Env } from '../types';
import {
  CODIGO_INTENTOS, CODIGO_MINUTOS, ahoraSeg, cerrarSesion, codigoAleatorio, cookieSesion, crearSesion,
  esLocal, hashCodigo, iguales, sha256, tokenAleatorio,
} from '../lib/auth';
import { ErrorUsuario, auditar, emailValido } from '../lib/util';
import { enviarTelegram } from '../lib/telegram';
import { chatDelUsuario, sentenciasGuardarTelegram, type FilaTelegram } from '../lib/cifrado';
import { ahora } from '../lib/fechas';

const r = new Hono<AppEnv>();

const MENSAJE_GENERICO = 'Si el correo está registrado y tiene Telegram vinculado, en unos segundos te llegará un código.';
const MAX_CODIGOS_POR_USUARIO = 3;   // en 15 minutos
const MAX_CODIGOS_POR_IP = 10;       // en 15 minutos

r.post('/codigo', async (c) => {
  const { email } = await c.req.json<{ email?: string }>().catch(() => ({ email: undefined }));
  const correo = String(email ?? '').trim().toLowerCase();
  if (!emailValido(correo)) throw new ErrorUsuario('Escriba un correo válido');
  const ip = c.req.header('CF-Connecting-IP') ?? 'local';
  const t = ahoraSeg();

  const porIp = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM login_codigos WHERE ip = ? AND creado > ?`).bind(ip, t - 900).first<{ n: number }>();
  if ((porIp?.n ?? 0) >= MAX_CODIGOS_POR_IP) throw new ErrorUsuario('Demasiados intentos. Espere 15 minutos.', 429);

  const u = await c.env.DB.prepare(`SELECT id, nombre, telegram_cifrado, telegram_chat_id FROM usuarios WHERE email = ? AND activo = 1`)
    .bind(correo).first<FilaTelegram & { nombre: string }>();
  const chat = u ? await chatDelUsuario(c.env, c.req.raw, u) : null;
  // Solo en la computadora del desarrollador (localhost) se puede ver el código en pantalla, sin Telegram.
  const devMostrar = esLocal(c.req.raw) && c.env.DEV_MOSTRAR_CODIGO === '1';
  // Respuesta igual exista o no el correo (no revela quién tiene cuenta).
  if (!u || (!chat && !devMostrar)) {
    // Se registra igual el intento para el límite por IP.
    if (u) await c.env.DB.prepare(`INSERT INTO login_codigos (usuario_id, codigo_hash, expira, usado, ip, creado) VALUES (?, '', ?, 1, ?, ?)`).bind(u.id, t, ip, t).run();
    return c.json({ ok: true, mensaje: MENSAJE_GENERICO });
  }
  const porUsuario = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM login_codigos WHERE usuario_id = ? AND creado > ?`).bind(u.id, t - 900).first<{ n: number }>();
  if ((porUsuario?.n ?? 0) >= MAX_CODIGOS_POR_USUARIO) throw new ErrorUsuario('Ya se enviaron varios códigos. Espere 15 minutos o use el último que recibió.', 429);

  const codigo = codigoAleatorio();
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE login_codigos SET usado = 1 WHERE usuario_id = ? AND usado = 0`).bind(u.id),
    c.env.DB.prepare(`INSERT INTO login_codigos (usuario_id, codigo_hash, expira, ip, creado) VALUES (?, ?, ?, ?, ?)`)
      .bind(u.id, await hashCodigo(c.env, c.req.raw, u.id, codigo), t + CODIGO_MINUTOS * 60, ip, t),
  ]);
  const envio = !chat ? { ok: false, error: 'sin Telegram' } : await enviarTelegram(c.env, chat,
    `🔐 Tu código para entrar al panel de TelTec Net es: ${codigo}\n\nVence en ${CODIGO_MINUTOS} minutos. Si no fuiste tú, ignora este mensaje y avisa al administrador.`);

  const respuesta: Record<string, unknown> = { ok: true, mensaje: MENSAJE_GENERICO };
  if (devMostrar) respuesta.codigo_local = codigo;
  else if (!envio.ok) console.error('No se pudo enviar el código por Telegram:', envio.error);
  return c.json(respuesta);
});

r.post('/entrar', async (c) => {
  const b = await c.req.json<{ email?: string; codigo?: string }>().catch(() => ({} as { email?: string; codigo?: string }));
  const correo = String(b.email ?? '').trim().toLowerCase();
  const codigo = String(b.codigo ?? '').replace(/\D/g, '');
  if (!emailValido(correo) || codigo.length !== 6) throw new ErrorUsuario('Escriba el código de 6 dígitos');
  const t = ahoraSeg();
  const fila = await c.env.DB.prepare(`SELECT u.id AS usuario_id, u.nombre, u.email, u.telegram_cifrado, u.telegram_chat_id, lc.id, lc.codigo_hash, lc.intentos
      FROM usuarios u JOIN login_codigos lc ON lc.usuario_id = u.id
      WHERE u.email = ? AND u.activo = 1 AND lc.usado = 0 AND lc.expira > ?
      ORDER BY lc.id DESC LIMIT 1`).bind(correo, t)
    .first<{ usuario_id: number; nombre: string; email: string; telegram_cifrado: string | null; telegram_chat_id: string | null; id: number; codigo_hash: string; intentos: number }>();
  if (!fila) throw new ErrorUsuario('El código venció o no es válido. Pida uno nuevo.', 401);

  const correcto = iguales(await hashCodigo(c.env, c.req.raw, fila.usuario_id, codigo), fila.codigo_hash);
  if (!correcto) {
    const intentos = fila.intentos + 1;
    await c.env.DB.prepare(`UPDATE login_codigos SET intentos = ?, usado = ? WHERE id = ?`)
      .bind(intentos, intentos >= CODIGO_INTENTOS ? 1 : 0, fila.id).run();
    const quedan = CODIGO_INTENTOS - intentos;
    throw new ErrorUsuario(quedan > 0 ? `Código incorrecto. Le quedan ${quedan} intento(s).` : 'Demasiados intentos. Pida un código nuevo.', 401);
  }

  await c.env.DB.prepare(`UPDATE login_codigos SET usado = 1 WHERE id = ?`).bind(fila.id).run();
  const { token, maxAge } = await crearSesion(c.env.DB, fila.usuario_id, c.req.raw);
  await auditar(c.env.DB, fila.email, 'ingreso', 'sesion', fila.usuario_id, { ip: c.req.header('CF-Connecting-IP') ?? 'local' }).run();
  const chat = await chatDelUsuario(c.env, c.req.raw, { id: fila.usuario_id, telegram_cifrado: fila.telegram_cifrado, telegram_chat_id: fila.telegram_chat_id });
  if (chat) {
    c.executionCtx.waitUntil(enviarTelegram(c.env, chat,
      `✅ Ingresaste al panel de TelTec Net (${ahora().slice(0, 16)}).\nSi no fuiste tú, avisa de inmediato al administrador.`));
  }
  c.header('Set-Cookie', cookieSesion(c.req.raw, token, maxAge));
  return c.json({ ok: true });
});

r.post('/salir', async (c) => {
  await cerrarSesion(c.env.DB, c.req.raw);
  c.header('Set-Cookie', cookieSesion(c.req.raw, '', 0));
  return c.json({ ok: true });
});

export default r;

// ---------- Vinculación de Telegram para usuarios del panel ----------
let usuarioBot: string | null = null;

export async function nombreDelBot(env: Env): Promise<string> {
  if (env.TELEGRAM_BOT_USERNAME) return env.TELEGRAM_BOT_USERNAME.replace(/^@/, '');
  if (usuarioBot) return usuarioBot;
  if (!env.TELEGRAM_BOT_TOKEN) throw new ErrorUsuario('Telegram no está configurado (falta TELEGRAM_BOT_TOKEN).');
  const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/getMe`);
  const data = (await res.json().catch(() => ({}))) as { result?: { username?: string } };
  if (!data.result?.username) throw new ErrorUsuario('No se pudo consultar el bot de Telegram. Revise el token.');
  usuarioBot = data.result.username;
  return usuarioBot;
}

/** Crea un enlace t.me de un solo uso (24 h) que vincula el Telegram de quien lo abra con el usuario. */
export async function crearEnlaceTelegram(env: Env, usuarioId: number): Promise<{ enlace: string; expira_horas: number }> {
  const bot = await nombreDelBot(env);
  const token = tokenAleatorio(18);
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM vinculos_telegram WHERE usuario_id = ?`).bind(usuarioId),
    env.DB.prepare(`INSERT INTO vinculos_telegram (token_hash, usuario_id, expira) VALUES (?, ?, ?)`)
      .bind(await sha256(token), usuarioId, ahoraSeg() + 86400),
  ]);
  return { enlace: `https://t.me/${bot}?start=u_${token}`, expira_horas: 24 };
}

/** Lo llama el webhook cuando alguien abre el enlace (/start u_TOKEN). */
export async function completarVinculo(env: Env, req: Request, token: string, chatId: string): Promise<string> {
  const v = await env.DB.prepare(`SELECT v.usuario_id, u.nombre FROM vinculos_telegram v JOIN usuarios u ON u.id = v.usuario_id
      WHERE v.token_hash = ? AND v.expira > ? AND u.activo = 1`).bind(await sha256(token), ahoraSeg())
    .first<{ usuario_id: number; nombre: string }>();
  if (!v) return 'Este enlace ya se usó o venció. Pida uno nuevo al administrador del panel.';
  await env.DB.batch([
    ...(await sentenciasGuardarTelegram(env, req, v.usuario_id, chatId)),
    env.DB.prepare(`DELETE FROM vinculos_telegram WHERE usuario_id = ?`).bind(v.usuario_id),
  ]);
  return `✅ Listo, ${v.nombre.split(' ')[0]}. Tu Telegram quedó vinculado al panel de TelTec Net.\nAquí recibirás tus códigos para ingresar.`;
}
