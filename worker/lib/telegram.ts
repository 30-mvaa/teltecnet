import type { Env } from '../types';

export async function enviarTelegram(env: Env, chatId: string, texto: string): Promise<{ ok: boolean; error?: string }> {
  if (!env.TELEGRAM_BOT_TOKEN) return { ok: false, error: 'Telegram no está configurado' };
  try {
    const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: texto }),
    });
    if (res.ok) return { ok: true };
    const data = (await res.json().catch(() => ({}))) as { description?: string };
    return { ok: false, error: data.description ?? `HTTP ${res.status}` };
  } catch (e) {
    return { ok: false, error: String(e).slice(0, 200) };
  }
}

/** Enlace de WhatsApp con el mensaje listo (número de Ecuador si viene sin código de país). */
export function enlaceWhatsapp(telefono: string | null, mensaje: string): string | null {
  if (!telefono) return null;
  let n = telefono.replace(/\D/g, '');
  if (n.startsWith('0') && n.length === 10) n = '593' + n.slice(1);
  else if (n.length === 9) n = '593' + n;
  if (n.length < 11) return null;
  return `https://wa.me/${n}?text=${encodeURIComponent(mensaje)}`;
}
