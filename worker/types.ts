export interface Env {
  DB: D1Database;
  ARCHIVOS?: R2Bucket;
  ASSETS: Fetcher;
  AUTH_SECRET?: string;          // clave secreta para los hashes de los códigos (wrangler secret put AUTH_SECRET)
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_BOT_USERNAME?: string; // opcional; si falta se consulta al bot
  TELEGRAM_WEBHOOK_SECRET?: string;
  // Solo desarrollo local (se ignoran fuera de localhost)
  DEV_USER_EMAIL?: string;       // entrar sin código
  DEV_MOSTRAR_CODIGO?: string;   // "1" = mostrar el código en pantalla en lugar de enviarlo
}

export interface Usuario {
  id: number;
  email: string;
  nombre: string;
  rol: 'administrador' | 'economia' | 'atencion_cliente';
  activo: number;
  telegram_chat_id?: string | null;
}

export type AppEnv = { Bindings: Env; Variables: { usuario: Usuario } };
