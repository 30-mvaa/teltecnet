import { createMiddleware } from 'hono/factory';
import type { AppEnv } from './types';
import { puede, usuarioDeLaPeticion } from './lib/auth';
import { ErrorUsuario } from './lib/util';

/** Exige una sesión válida (cookie) de un usuario activo. */
export const autenticar = createMiddleware<AppEnv>(async (c, next) => {
  const usuario = await usuarioDeLaPeticion(c.req.raw, c.env);
  if (!usuario) return c.json({ error: 'Su sesión terminó. Vuelva a ingresar.' }, 401);
  c.set('usuario', usuario);
  await next();
});

/** Bloquea peticiones que cambian datos si vienen de otro sitio (protección CSRF extra a SameSite). */
export const mismoOrigen = createMiddleware<AppEnv>(async (c, next) => {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)) {
    const origen = c.req.header('Origin');
    if (origen && origen !== new URL(c.req.url).origin) return c.json({ error: 'Origen no permitido' }, 403);
  }
  await next();
});

/** Exige un permiso concreto según el rol. */
export function requiere(permiso: string) {
  return createMiddleware<AppEnv>(async (c, next) => {
    if (!puede(c.get('usuario'), permiso)) throw new ErrorUsuario('No tiene permiso para esta acción', 403);
    await next();
  });
}
