// Offline support. The app opens instantly from this cache, then each file is refreshed
// in the background, so a new version appears the next time the app is opened.
// There is no version number to bump when you change the app.

const CACHE = 'timekeeper';
const APP_PAGE = './';
const SHELL = [
  APP_PAGE,
  './styles.css',
  './js/app.js',
  './js/logic.js',
  './js/store.js',
  './manifest.webmanifest',
  './icons/favicon.svg',
  './icons/apple-touch-icon.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

/** A fingerprint the server sends with each file, used to notice that a file changed. */
function fingerprint(response) {
  const tag = response.headers.get('etag') ?? response.headers.get('last-modified');
  return tag ? tag.replace(/^W\//, '') : null;
}

async function tellPages() {
  const pages = await self.clients.matchAll({ type: 'window' });
  for (const page of pages) page.postMessage({ type: 'update' });
}

async function respond(event) {
  const { request } = event;
  const cache = await caches.open(CACHE);
  // Every page load gets the one app page, whatever the exact address was.
  const key = request.mode === 'navigate' ? APP_PAGE : request.url;
  const cached = await cache.match(key, { ignoreSearch: true });

  const refresh = fetch(key, { cache: 'no-cache' }).then(async (fresh) => {
    if (fresh.ok) {
      const before = cached && fingerprint(cached);
      const after = fingerprint(fresh);
      await cache.put(key, fresh.clone());
      if (before && after && before !== after) tellPages();
    }
    return fresh;
  });

  if (!cached) return refresh;
  event.waitUntil(refresh.catch(() => {})); // offline is fine: the cached copy is already on its way
  return cached;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(respond(event));
});
