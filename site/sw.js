// 網路優先、失敗時用快取（離線時仍可開啟上次看過的資料）
const CACHE = 'taipei-mall-finder-v1';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith(
    fetch(req)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy)).catch((err) => console.warn('快取寫入失敗', err));
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit || Response.error())),
  );
});
