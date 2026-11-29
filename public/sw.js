// Offline play: the game's own files are kept as they're first fetched, so a phone with no signal still plays.
// The page itself is always asked for fresh first (a new release reaches you at once), and kept only as a fallback;
// everything else (built files with their version in their names) comes from the store once it's there.
const STORE = 'ground-rules';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  const keep = (res) => { if (res.ok) { const copy = res.clone(); caches.open(STORE).then((c) => c.put(req, copy)); } return res; };
  if (req.mode === 'navigate') e.respondWith(fetch(req).then(keep).catch(() => caches.match(req).then((hit) => hit || caches.match('/'))));
  else e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then(keep)));
});
