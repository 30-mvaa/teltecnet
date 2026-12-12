// Inicio de sesión: correo + código de 6 dígitos enviado por Telegram.
// - El código vence en 5 minutos, permite 5 intentos y se guarda solo su hash.
// - La sesión es una cookie HttpOnly (el navegador no puede leerla con JavaScript).
// - Se guarda solo el hash del token de sesión: si alguien copia la base, no puede entrar.
import { HTTPException } from 'hono/http-exception';
import type { Env, Usuario } from '../types';

type Rol = Usuario['rol'];

// Accesos de cada rol. Se comprueban en el servidor en cada petición (el menú solo los refleja).
//  - Administrador: todo.
//  - Economía: dinero. Cobra, ve todos los pagos, anula, reportes y gastos. No crea ni edita clientes.
//  - Atención al cliente: clientes. Crea y edita clientes, cobra y ve solo los cobros que registró.
//    Sin reportes financieros, gastos ni anulaciones.
export const PERMISOS: Record<string, Rol[]> = {
  'clientes:leer': ['administrador', 'economia', 'atencion_cliente'],
  'clientes:escribir': ['administrador', 'atencion_cliente'],
  'clientes:borrar': ['administrador'],
  'pagos:registrar': ['administrador', 'economia', 'atencion_cliente'],
  'pagos:ver_todos': ['administrador', 'economia'],
  'pagos:anular': ['administrador', 'economia'],
  'deudas:leer': ['administrador', 'economia', 'atencion_cliente'],
  'notificaciones': ['administrador', 'economia', 'atencion_cliente'],
  'reportes:leer': ['administrador', 'economia'],
  'gastos': ['administrador', 'economia'],
  'catalogos:escribir': ['administrador'],
  'usuarios': ['administrador'],
  'configuracion': ['administrador'],
  'auditoria': ['administrador'],
};

export function puede(usuario: Usuario, permiso: string): boolean {
  return (PERMISOS[permiso] ?? []).includes(usuario.rol);
}

export function permisosDe(rol: Rol): string[] {
  return Object.entries(PERMISOS).filter(([, roles]) => roles.includes(rol)).map(([p]) => p);
}

// ---------- Utilidades criptográficas ----------
export const COOKIE = 'tt_sesion';
export const CODIGO_MINUTOS = 5;
export const CODIGO_INTENTOS = 5;
const SESION_HORAS = 12;
const INACTIVIDAD_HORAS = 3;

export const ahoraSeg = () => Math.floor(Date.now() / 1000);

export async function sha256(texto: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texto));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function tokenAleatorio(bytes = 32): string {
  const a = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...a)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Código de 6 dígitos sin sesgo. */
export function codigoAleatorio(): string {
  const limite = Math.floor(0xffffffff / 1_000_000) * 1_000_000;
  let n: number;
  do { n = crypto.getRandomValues(new Uint32Array(1))[0]; } while (n >= limite);
  return String(n % 1_000_000).padStart(6, '0');
}

/** Comparación en tiempo constante. */
export function iguales(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/**
 * Clave secreta del servidor (pimienta) para los hashes de códigos.
 * Publicado, sin AUTH_SECRET no se puede ingresar (falla cerrado). En localhost basta una clave fija.
 */
export function secreto(env: Env, req: Request | null): string {
  if (env.AUTH_SECRET && env.AUTH_SECRET.length >= 32) return env.AUTH_SECRET;
  if (req && esLocal(req)) return 'solo-desarrollo-local';
  console.error('Falta el secreto AUTH_SECRET (mínimo 32 caracteres): npx wrangler secret put AUTH_SECRET');
  throw new HTTPException(503, { message: 'El servidor no está configurado. Avise al administrador.' });
}

export function hashCodigo(env: Env, req: Request, usuarioId: number, codigo: string) {
  return sha256(`${usuarioId}:${codigo}:${secreto(env, req)}`);
}

export function esLocal(req: Request): boolean {
  const h = new URL(req.url).hostname;
  return h === 'localhost' || h === '127.0.0.1' || h === '[::1]';
}

export function cookieSesion(req: Request, token: string, maxAge: number): string {
  const seguro = new URL(req.url).protocol === 'https:' ? '; Secure' : '';
  return `${COOKIE}=${token}; HttpOnly; Path=/; SameSite=Strict; Max-Age=${maxAge}${seguro}`;
}

function leerCookie(req: Request, nombre: string): string | null {
  const m = req.headers.get('Cookie')?.match(new RegExp(`(?:^|;\\s*)${nombre}=([^;]+)`));
  return m ? m[1] : null;
}

// ---------- Sesiones ----------
export async function crearSesion(db: D1Database, usuarioId: number, req: Request): Promise<{ token: string; maxAge: number }> {
  const token = tokenAleatorio();
  const t = ahoraSeg();
  const maxAge = SESION_HORAS * 3600;
  await db.prepare(`INSERT INTO sesiones (token_hash, usuario_id, creado, expira, ultimo_uso, ip, agente) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .bind(await sha256(token), usuarioId, t, t + maxAge, t, req.headers.get('CF-Connecting-IP'), (req.headers.get('User-Agent') ?? '').slice(0, 200))
    .run();
  return { token, maxAge };
}

export async function cerrarSesion(db: D1Database, req: Request) {
  const token = leerCookie(req, COOKIE);
  if (token) await db.prepare(`DELETE FROM sesiones WHERE token_hash = ?`).bind(await sha256(token)).run();
}

/** Usuario de la sesión actual, o null. */
export async function usuarioDeLaPeticion(req: Request, env: Env): Promise<Usuario | null> {
  // Modo desarrollo: solo en localhost y solo si DEV_USER_EMAIL está definido.
  if (env.DEV_USER_EMAIL && esLocal(req)) {
    return env.DB.prepare(`SELECT id, email, nombre, rol, activo, (telegram_cifrado IS NOT NULL OR telegram_chat_id IS NOT NULL) AS tiene_telegram FROM usuarios WHERE email = ? AND activo = 1`)
      .bind(env.DEV_USER_EMAIL.toLowerCase()).first<Usuario>();
  }
  const token = leerCookie(req, COOKIE);
  if (!token || token.length > 100) return null;
  const hash = await sha256(token);
  const t = ahoraSeg();
  const fila = await env.DB.prepare(`SELECT u.id, u.email, u.nombre, u.rol, u.activo, (u.telegram_cifrado IS NOT NULL OR u.telegram_chat_id IS NOT NULL) AS tiene_telegram, s.ultimo_uso
      FROM sesiones s JOIN usuarios u ON u.id = s.usuario_id
      WHERE s.token_hash = ? AND s.expira > ? AND u.activo = 1`).bind(hash, t).first<Usuario & { ultimo_uso: number }>();
  if (!fila) return null;
  if (fila.ultimo_uso + INACTIVIDAD_HORAS * 3600 < t) {
    await env.DB.prepare(`DELETE FROM sesiones WHERE token_hash = ?`).bind(hash).run();
    return null;
  }
  if (t - fila.ultimo_uso > 120) {
    await env.DB.prepare(`UPDATE sesiones SET ultimo_uso = ? WHERE token_hash = ?`).bind(t, hash).run();
  }
  const { ultimo_uso: _, ...usuario } = fila;
  return usuario;
}

/** Limpia sesiones y códigos vencidos (lo llama la tarea programada). */
export async function limpiarAuth(db: D1Database) {
  const t = ahoraSeg();
  await db.batch([
    db.prepare(`DELETE FROM sesiones WHERE expira < ? OR ultimo_uso < ?`).bind(t, t - INACTIVIDAD_HORAS * 3600),
    db.prepare(`DELETE FROM login_codigos WHERE creado < ?`).bind(t - 86400),
    db.prepare(`DELETE FROM vinculos_telegram WHERE expira < ?`).bind(t),
  ]);
}
