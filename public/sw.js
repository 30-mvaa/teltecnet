// Service worker de TelTec Net: permite instalar la app y que abra rápido.
// Guarda SOLO la interfaz (HTML, JS, CSS, imágenes). Nunca guarda datos de la API:
// clientes, pagos y deudas siempre se piden al servidor (requieren internet).
const VERSION = 'teltec-v1';
const BASICOS = ['/', '/logo.webp', '/logo-chico.webp', '/icono-192.png', '/manifest.webmanifest'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(BASICOS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/telegram/')) return; // datos: siempre en línea

  // Pantallas: primero la red (versión más nueva); sin conexión, la última guardada.
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then((res) => { const copia = res.clone(); caches.open(VERSION).then((c) => c.put('/', copia)); return res; })
        .catch(() => caches.match('/')),
    );
    return;
  }
  // Archivos con nombre versionado (/assets/...) e imágenes: primero la copia guardada.
  if (url.pathname.startsWith('/assets/') || /\.(webp|png|svg|woff2?)$/.test(url.pathname)) {
    e.respondWith(
      caches.match(req).then((guardado) => guardado || fetch(req).then((res) => {
        if (res.ok) { const copia = res.clone(); caches.open(VERSION).then((c) => c.put(req, copia)); }
        return res;
      })),
    );
  }
});
