// Protección del Telegram de los usuarios del panel.
//
// El chat id NO se guarda en claro:
//  - telegram_cifrado: chat id cifrado con AES-256-GCM. Solo el servidor (con AUTH_SECRET) puede leerlo
//    para enviar los códigos de ingreso. Un hash no serviría: no se puede revertir y no se podría enviar nada.
//  - telegram_hash: HMAC-SHA256 del chat id. Sirve solo para impedir que un mismo Telegram quede en dos usuarios.
// Si alguien copia la base de datos, no obtiene ningún chat id.
// Las claves se derivan de AUTH_SECRET: si se cambia AUTH_SECRET, hay que volver a vincular los Telegram.
import type { Env } from '../types';
import { secreto } from './auth';

const enc = new TextEncoder();
const dec = new TextDecoder();
const claves = new Map<string, Promise<{ aes: CryptoKey; hmac: CryptoKey }>>();

function clavesDe(sec: string) {
  let p = claves.get(sec);
  if (!p) {
    p = (async () => {
      const base = await crypto.subtle.importKey('raw', enc.encode(sec), 'HKDF', false, ['deriveKey']);
      const derivar = (info: string, alg: { name: string; length: number; hash?: string }, usos: string[]) =>
        crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: enc.encode('teltec-telegram'), info: enc.encode(info) }, base, alg, false, usos);
      return {
        aes: await derivar('cifrado-v1', { name: 'AES-GCM', length: 256 }, ['encrypt', 'decrypt']),
        hmac: await derivar('hash-v1', { name: 'HMAC', hash: 'SHA-256', length: 256 }, ['sign']),
      };
    })();
    claves.set(sec, p);
  }
  return p;
}

const aB64 = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const deB64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (ch) => ch.charCodeAt(0));

export async function cifrar(sec: string, texto: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, (await clavesDe(sec)).aes, enc.encode(texto)));
  const todo = new Uint8Array(iv.length + ct.length);
  todo.set(iv); todo.set(ct, iv.length);
  return `v1.${aB64(todo)}`;
}

export async function descifrar(sec: string, guardado: string): Promise<string | null> {
  try {
    if (!guardado.startsWith('v1.')) return null;
    const todo = deB64(guardado.slice(3));
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: todo.slice(0, 12) }, (await clavesDe(sec)).aes, todo.slice(12));
    return dec.decode(pt);
  } catch {
    return null;
  }
}

export async function hashChat(sec: string, chatId: string): Promise<string> {
  const firma = new Uint8Array(await crypto.subtle.sign('HMAC', (await clavesDe(sec)).hmac, enc.encode(chatId)));
  return [...firma].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Chat id de Telegram de un usuario personal: entero positivo. */
export function chatIdValido(v: unknown): string | null {
  const s = String(v ?? '').trim();
  return /^\d{5,20}$/.test(s) ? s : null;
}

/** Expresión SQL "tiene Telegram" (incluye datos antiguos aún sin cifrar). */
export const TIENE_TELEGRAM = '(telegram_cifrado IS NOT NULL OR telegram_chat_id IS NOT NULL)';

export interface FilaTelegram { id: number; telegram_cifrado: string | null; telegram_chat_id: string | null }

/** Sentencias para guardar (cifrado) el Telegram de un usuario. Si otro usuario lo tenía, se le quita. */
export async function sentenciasGuardarTelegram(env: Env, req: Request | null, usuarioId: number, chatId: string): Promise<D1PreparedStatement[]> {
  const sec = secreto(env, req);
  const hash = await hashChat(sec, chatId);
  return [
    env.DB.prepare(`UPDATE usuarios SET telegram_cifrado = NULL, telegram_hash = NULL, telegram_chat_id = NULL WHERE telegram_hash = ? AND id <> ?`).bind(hash, usuarioId),
    env.DB.prepare(`UPDATE usuarios SET telegram_cifrado = ?, telegram_hash = ?, telegram_chat_id = NULL WHERE id = ?`).bind(await cifrar(sec, chatId), hash, usuarioId),
  ];
}

/** Id de otro usuario que ya tiene ese Telegram, o null. */
export async function duenoDelTelegram(env: Env, req: Request | null, chatId: string, excepto = 0): Promise<{ id: number; email: string } | null> {
  const hash = await hashChat(secreto(env, req), chatId);
  return env.DB.prepare(`SELECT id, email FROM usuarios WHERE telegram_hash = ? AND id <> ?`).bind(hash, excepto).first();
}

/** Devuelve el chat id (descifrado) del usuario. Si estaba guardado en claro (versión anterior), lo cifra en ese momento. */
export async function chatDelUsuario(env: Env, req: Request | null, u: FilaTelegram): Promise<string | null> {
  if (u.telegram_cifrado) {
    const chat = await descifrar(secreto(env, req), u.telegram_cifrado);
    if (!chat) console.error(`No se pudo descifrar el Telegram del usuario ${u.id} (¿cambió AUTH_SECRET?). Vuelva a vincularlo.`);
    return chat;
  }
  if (u.telegram_chat_id) {
    await env.DB.batch(await sentenciasGuardarTelegram(env, req, u.id, u.telegram_chat_id));
    return u.telegram_chat_id;
  }
  return null;
}

/** Tarea programada: cifra los chat id que hayan quedado en claro. */
export async function cifrarPendientes(env: Env) {
  if (!env.AUTH_SECRET) return;
  const filas = (await env.DB.prepare(`SELECT id, telegram_chat_id FROM usuarios WHERE telegram_chat_id IS NOT NULL AND telegram_cifrado IS NULL`)
    .all<{ id: number; telegram_chat_id: string }>()).results;
  for (const f of filas) await env.DB.batch(await sentenciasGuardarTelegram(env, null, f.id, f.telegram_chat_id));
}
