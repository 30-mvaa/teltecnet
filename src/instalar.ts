// Instalación como app (PWA). Se carga al inicio para no perder el aviso del navegador.
import { useEffect, useState } from 'react';

interface EventoInstalar extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let aviso: EventoInstalar | null = null;
const oyentes = new Set<() => void>();
const avisar = () => oyentes.forEach((f) => f());

export function prepararInstalacion() {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // se muestra con nuestro botón "Descargar app móvil"
    aviso = e as EventoInstalar;
    avisar();
  });
  window.addEventListener('appinstalled', () => { aviso = null; avisar(); });

  // El service worker permite instalar la app. No se usa en desarrollo (npm run dev).
  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => {}); });
  }
}

export function enModoApp(): boolean {
  return window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
}

export function sistema(): 'ios' | 'android' | 'escritorio' {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ios';
  if (/Android/i.test(ua)) return 'android';
  return 'escritorio';
}

export function useInstalacion() {
  const [, refrescar] = useState(0);
  useEffect(() => {
    const f = () => refrescar((n) => n + 1);
    oyentes.add(f);
    return () => { oyentes.delete(f); };
  }, []);
  return {
    puedeInstalar: aviso !== null,
    instalada: enModoApp(),
    sistema: sistema(),
    async instalar(): Promise<boolean> {
      if (!aviso) return false;
      await aviso.prompt();
      const { outcome } = await aviso.userChoice;
      aviso = null;
      avisar();
      return outcome === 'accepted';
    },
  };
}

/** true si hay internet (se actualiza solo). */
export function useEnLinea(): boolean {
  const [enLinea, setEnLinea] = useState(navigator.onLine);
  useEffect(() => {
    const on = () => setEnLinea(true), off = () => setEnLinea(false);
    window.addEventListener('online', on); window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);
  return enLinea;
}
