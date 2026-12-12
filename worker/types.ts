export interface Env {
  DB: D1Database;
  ARCHIVOS?: R2Bucket;
  ASSETS: Fetcher;
  AUTH_SECRET?: string;          // clave secreta para los hashes de los códigos (wrangler secret put AUTH_SECRET)
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_BOT_USERNAME?: string; // opcional; si falta se consulta al bot
  TELEGRAM_WEBHOOK_SECRET?: string;
  // Solo desarrollo local (se ignoran fuera de localhost)
}

export interface Usuario {
  id: number;
  email: string;
  nombre: string;
  rol: 'administrador' | 'economia' | 'atencion_cliente';
  activo: number;
  tiene_telegram?: number;
}

export type AppEnv = { Bindings: Env; Variables: { usuario: Usuario } };
