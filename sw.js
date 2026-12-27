const CACHE = 'mes-comptes-v3';
const FILES = ['./', './index.html', './sauvegarde.js', './nuage.js', './manifest.webmanifest', './icon-192.png', './icon-512.png'];
/* Seuls l'appli, ses polices et le kit Firebase sont gardés hors ligne. Les échanges avec le cloud ne passent jamais par ce cache. */
const GARDER = u => u.origin === location.origin || u.origin === 'https://fonts.googleapis.com' || u.origin === 'https://fonts.gstatic.com' || (u.origin === 'https://www.gstatic.com' && u.pathname.startsWith('/firebasejs/'));
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !GARDER(new URL(e.request.url))) return;
  e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request).then(r => {
    if (r.ok && (r.type === 'basic' || r.type === 'cors')) { const cp = r.clone(); caches.open(CACHE).then(c => c.put(e.request, cp)); }
    return r;
  }).catch(() => e.request.mode === 'navigate' ? caches.match('./index.html') : Response.error())));
});
