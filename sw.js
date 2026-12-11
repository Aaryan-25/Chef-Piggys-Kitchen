// App files: network first, phone copy when offline. Private data goes through the GitHub API and is never cached here.
const C = 'kitchen-app-v2';
const SHELL = ['./', 'index.html', 'app.css', 'core.js', 'manifest.webmanifest', 'studio/', 'studio/index.html', 'studio/manifest.webmanifest', 'icons/kitchen-192.png', 'icons/studio-192.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(C).then(c => c.addAll(SHELL)).catch(() => {})); self.skipWaiting(); });
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x.startsWith('kitchen-app-') && x !== C).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.hostname === 'api.github.com') return;
  if (/fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) {
    e.respondWith(caches.match(e.request).then(r => r || fetch(e.request).then(n => { const k = n.clone(); caches.open(C).then(c => c.put(e.request, k)); return n; })));
    return;
  }
  if (u.origin !== location.origin || u.pathname.includes('/__media/')) return;
  const key = u.origin + u.pathname;
  e.respondWith(fetch(e.request).then(n => { if (n.ok) { const k = n.clone(); caches.open(C).then(c => c.put(key, k)); } return n; })
    .catch(() => caches.match(key).then(r => r || caches.match(e.request, { ignoreSearch: true }))));
});
