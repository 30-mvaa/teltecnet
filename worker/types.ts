export interface Env {
  DB: D1Database;
  ARCHIVOS?: R2Bucket;
  ASSETS: Fetcher;
  // Cloudflare Access
  ACCESS_TEAM_DOMAIN?: string; // ej: teltec.cloudflareaccess.com
  ACCESS_AUD?: string;         // "Application Audience (AUD) Tag" de la aplicación en Access
  ADMIN_EMAIL?: string;        // primer administrador (solo si la tabla usuarios está vacía)
  DEV_USER_EMAIL?: string;     // solo desarrollo local
  // Telegram
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
}

export interface Usuario {
  id: number;
  email: string;
  nombre: string;
  rol: 'administrador' | 'economia' | 'atencion_cliente';
  activo: number;
}

export type AppEnv = { Bindings: Env; Variables: { usuario: Usuario } };
