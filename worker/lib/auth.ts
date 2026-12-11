// Inicio de sesión con Cloudflare Access (Zero Trust).
// Cloudflare Access pide el email, envía un código y, si el usuario entra,
// agrega a cada petición el token firmado `Cf-Access-Jwt-Assertion`.
// Aquí se valida ese token y se busca al usuario en la tabla `usuarios`.
import type { Env, Usuario } from '../types';

type Rol = Usuario['rol'];

export const PERMISOS: Record<string, Rol[]> = {
  'clientes:leer': ['administrador', 'economia', 'atencion_cliente'],
  'clientes:escribir': ['administrador', 'economia', 'atencion_cliente'],
  'clientes:borrar': ['administrador'],
  'pagos:registrar': ['administrador', 'economia', 'atencion_cliente'],
  'pagos:anular': ['administrador'],
  'deudas:leer': ['administrador', 'economia', 'atencion_cliente'],
  'reportes:leer': ['administrador', 'economia', 'atencion_cliente'],
  'notificaciones': ['administrador', 'economia', 'atencion_cliente'],
  'gastos': ['administrador'],
  'catalogos:escribir': ['administrador'],
  'usuarios': ['administrador'],
  'configuracion': ['administrador'],
};

export function puede(usuario: Usuario, permiso: string): boolean {
  return (PERMISOS[permiso] ?? []).includes(usuario.rol);
}

export function permisosDe(rol: Rol): string[] {
  return Object.entries(PERMISOS).filter(([, roles]) => roles.includes(rol)).map(([p]) => p);
}

// ---- Validación del JWT de Cloudflare Access ----

interface Jwk { kid: string; kty: string; n: string; e: string; alg?: string }
let certCache: { keys: Jwk[]; expira: number } | null = null;

function b64urlDecode(s: string): Uint8Array {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function claves(teamDomain: string): Promise<Jwk[]> {
  if (certCache && certCache.expira > Date.now()) return certCache.keys;
  const res = await fetch(`https://${teamDomain}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error('No se pudieron obtener las claves de Cloudflare Access');
  const data = (await res.json()) as { keys: Jwk[] };
  certCache = { keys: data.keys, expira: Date.now() + 60 * 60 * 1000 };
  return data.keys;
}

function dominioEquipo(env: Env): string {
  // Acepta "equipo.cloudflareaccess.com" o "https://equipo.cloudflareaccess.com/".
  return (env.ACCESS_TEAM_DOMAIN ?? '').trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
}

async function verificarJwt(token: string, env: Env): Promise<string | null> {
  const [h, p, s] = token.split('.');
  if (!h || !p || !s) return null;
  const header = JSON.parse(new TextDecoder().decode(b64urlDecode(h)));
  const payload = JSON.parse(new TextDecoder().decode(b64urlDecode(p)));
  if (header.alg !== 'RS256') return null;

  const jwk = (await claves(dominioEquipo(env))).find((k) => k.kid === header.kid);
  if (!jwk) return null;
  const key = await crypto.subtle.importKey(
    'jwk', { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify'],
  );
  const ok = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5', key, b64urlDecode(s), new TextEncoder().encode(`${h}.${p}`),
  );
  if (!ok) return null;

  const ahora = Math.floor(Date.now() / 1000);
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!aud.includes(env.ACCESS_AUD)) return null;
  if (payload.exp && payload.exp < ahora) return null;
  if (payload.iss && payload.iss !== `https://${dominioEquipo(env)}`) return null;
  return typeof payload.email === 'string' ? payload.email.toLowerCase() : null;
}

/** Devuelve el email autenticado o null. */
export async function emailDeLaPeticion(req: Request, env: Env): Promise<string | null> {
  // Modo desarrollo local (wrangler dev): solo en localhost y solo si DEV_USER_EMAIL está definido.
  const host = new URL(req.url).hostname;
  if (env.DEV_USER_EMAIL && (host === 'localhost' || host === '127.0.0.1')) {
    return env.DEV_USER_EMAIL.toLowerCase();
  }
  if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) return null;
  const token = req.headers.get('Cf-Access-Jwt-Assertion')
    ?? req.headers.get('Cookie')?.match(/CF_Authorization=([^;]+)/)?.[1];
  if (!token) return null;
  try {
    return await verificarJwt(token, env);
  } catch {
    return null;
  }
}

/** Busca el usuario; si la tabla está vacía, crea el primer administrador (ADMIN_EMAIL). */
export async function usuarioPorEmail(db: D1Database, email: string, env: Env): Promise<Usuario | null> {
  const u = await db.prepare(`SELECT id, email, nombre, rol, activo FROM usuarios WHERE email = ?`)
    .bind(email).first<Usuario>();
  if (u) return u.activo ? u : null;
  if (env.ADMIN_EMAIL && email === env.ADMIN_EMAIL.toLowerCase()) {
    const hay = await db.prepare(`SELECT COUNT(*) AS n FROM usuarios`).first<{ n: number }>();
    if (!hay?.n) {
      await db.prepare(`INSERT INTO usuarios (email, nombre, rol) VALUES (?, 'Administrador', 'administrador')`)
        .bind(email).run();
      return db.prepare(`SELECT id, email, nombre, rol, activo FROM usuarios WHERE email = ?`).bind(email).first<Usuario>();
    }
  }
  return null;
}
