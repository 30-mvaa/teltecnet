import { createMiddleware } from 'hono/factory';
import type { AppEnv } from './types';
import { emailDeLaPeticion, puede, usuarioPorEmail } from './lib/auth';
import { ErrorUsuario } from './lib/util';

/** Exige sesión de Cloudflare Access y un usuario activo en la tabla `usuarios`. */
export const autenticar = createMiddleware<AppEnv>(async (c, next) => {
  const email = await emailDeLaPeticion(c.req.raw, c.env);
  if (!email) return c.json({ error: 'Sesión no válida. Vuelva a ingresar.' }, 401);
  const usuario = await usuarioPorEmail(c.env.DB, email, c.env);
  if (!usuario) return c.json({ error: `El correo ${email} no tiene acceso al panel. Pida a un administrador que lo agregue.` }, 403);
  c.set('usuario', usuario);
  await next();
});

/** Exige un permiso concreto según el rol. */
export function requiere(permiso: string) {
  return createMiddleware<AppEnv>(async (c, next) => {
    if (!puede(c.get('usuario'), permiso)) throw new ErrorUsuario('No tiene permiso para esta acción', 403);
    await next();
  });
}
