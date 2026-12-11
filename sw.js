/* Service worker TokoKita: app shell tersedia offline setelah kunjungan online pertama (PRD §15 no.7).
   - Aset statis: cache-first (versi cache menggantikan yang lama saat VERSION berubah).
   - Navigasi: jaringan dulu, jatuh ke index.html di cache saat offline.
   - /api/*: tidak pernah disimpan di cache; kegagalan jaringan ditangani antrean IndexedDB di aplikasi. */
const VERSION = 'tk-v3';
const SHELL = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'js/app.js', 'js/auth.js', 'js/db.js', 'js/icons.js', 'js/receipt.js', 'js/remote.js', 'js/repo.js', 'js/seed.js', 'js/sync.js', 'js/util.js',
  'js/pages/auth.js', 'js/pages/dashboard.js', 'js/pages/expenses.js', 'js/pages/pos.js', 'js/pages/products.js', 'js/pages/purchases.js', 'js/pages/settings.js', 'js/pages/stock.js', 'js/pages/transactions.js',
  'assets/brand/favicon.svg', 'assets/brand/tokokita-logo.svg', 'assets/brand/tokokita-mark.svg',
  'assets/brand/icon-192.png', 'assets/brand/icon-512.png', 'assets/brand/icon-maskable-512.png',
  'assets/fonts/inter-latin-wght-normal.woff2', 'assets/fonts/plus-jakarta-sans-latin-wght-normal.woff2',
  'assets/illustrations/empty-products.svg', 'assets/illustrations/empty-transactions.svg', 'assets/illustrations/empty-search.svg',
  'assets/illustrations/offline-mode.svg', 'assets/illustrations/sync-error.svg', 'assets/illustrations/backup-success.svg', 'assets/illustrations/store-welcome.svg',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).catch(() => caches.match('index.html')));
    return;
  }
  e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); }
    return res;
  })));
});
