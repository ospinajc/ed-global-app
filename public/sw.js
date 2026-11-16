// Service worker: permite abrir la app sin internet.
// Los datos sin conexión los maneja Firestore; aquí solo se guardan los archivos de la app.
const CACHE = 'ed-global-v1.0.0';
const SHELL = ['./', 'index.html', 'app.js', 'styles.css', 'firebase-config.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  // No interferir con Firebase/Google ni con la página pública de firma
  if (url.origin !== location.origin || url.pathname.startsWith('/__/') || url.pathname.endsWith('firma.html')) return;
  // Red primero (siempre la versión más nueva); si no hay internet, usa la copia guardada
  e.respondWith(
    fetch(e.request).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request).then(r => r || caches.match('index.html')))
  );
});
