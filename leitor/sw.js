/* Service worker: deixa o app abrir offline e instalável. */
const V = 'folha-v11';
const SHELL = ['./', 'index.html', 'css/app.css', 'js/app.js', 'js/store.js', 'js/pdftext.js', 'js/player.js', 'js/piper-worker.js', 'js/ui.js', 'js/docs.js', 'js/comics.js', 'js/wake.js', 'js/nosleep-media.js', 'js/ai.js', 'js/notes.js', 'js/share.js', 'js/study.js', 'js/habits.js', 'js/ambient.js', 'js/focus.js', 'js/voicecmd.js', 'vendor/jspdf.umd.min.js',
  'vendor/pdf.min.js', 'vendor/pdf.worker.min.js', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(V).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('folha-v') && k !== V).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (u.origin === location.origin) {
    // rede primeiro (atualizações), cache se offline
    e.respondWith(fetch(e.request).then((r) => { const cp = r.clone(); if (r.ok) caches.open(V).then((c) => c.put(e.request, cp)); return r; }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('index.html'))));
  } else if (/fonts\.(googleapis|gstatic)\.com|cdn\.jsdelivr\.net/.test(u.host)) {
    e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request).then((r) => { const cp = r.clone(); caches.open(V + '-ext').then((c) => c.put(e.request, cp)); return r; })));
  }
});
