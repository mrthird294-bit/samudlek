// เปิดได้ตอนไม่มีเน็ต: ใช้ของใหม่จากเน็ตก่อนเสมอ ถ้าต่อไม่ได้จึงใช้ของที่เก็บไว้
const C = 'samudlek-1', CORE = ['./', 'data/thai.json', 'data/lao.json', 'data/tips.json', 'data/social.json', 'icons/192.png', 'manifest.webmanifest'];
self.addEventListener('install', e => e.waitUntil(caches.open(C).then(c => c.addAll(CORE)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x.startsWith('samudlek-') && x !== C).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url), base = new URL(self.registration.scope);
  if (e.request.method !== 'GET' || u.origin !== base.origin || !u.pathname.startsWith(base.pathname) || /\/(api\/|vip|admin)/.test(u.pathname.slice(base.pathname.length - 1))) return;
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok) { const k = r.clone(); e.waitUntil(caches.open(C).then(c => c.put(u.origin + u.pathname, k))); }
    return r;
  }).catch(async () => (await caches.match(u.origin + u.pathname)) || Response.error()));
});
