const CACHE_NAME = 'kemio-shell-v2';

const APP_SHELL_ASSETS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icon.svg',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
  '/pwa-maskable-512x512.png',
  '/apple-touch-icon.png',
];

function isBypassedPath(pathname) {
  return (
    pathname === '/chat' ||
    pathname.startsWith('/chat/') ||
    pathname === '/stream' ||
    pathname.startsWith('/stream/') ||
    pathname === '/tts' ||
    pathname.startsWith('/tts/') ||
    pathname.startsWith('/files/') ||
    pathname.startsWith('/admin/') ||
    pathname === '/admin' ||
    pathname.startsWith('/__/auth/')
  );
}

function isBypassedHost(hostname) {
  return (
    hostname.endsWith('onrender.com') ||
    hostname.endsWith('trycloudflare.com')
  );
}

function isStaticAsset(request, url) {
  const dest = request.destination;
  if (
    dest === 'script' ||
    dest === 'style' ||
    dest === 'image' ||
    dest === 'font' ||
    dest === 'manifest'
  ) {
    return true;
  }
  return /\.(?:js|mjs|css|png|jpg|jpeg|webp|svg|ico|woff2?|webmanifest)$/i.test(
    url.pathname
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await Promise.allSettled(
        APP_SHELL_ASSETS.map(async (assetUrl) => {
          const response = await fetch(assetUrl, { cache: 'no-cache' });
          if (response.ok) {
            await cache.put(assetUrl, response);
          }
        })
      );
      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((staleKey) => caches.delete(staleKey))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Completely ignore all POST / non-GET requests (POST /chat, POST /tts, etc.)
  if (request.method === 'POST' || request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // Completely bypass cross-origin tunnel/router API hosts and sensitive dynamic paths
  if (
    isBypassedHost(url.hostname) ||
    isBypassedPath(url.pathname) ||
    request.url.includes('/tts') ||
    request.url.includes('/chat') ||
    request.url.includes('/files/') ||
    request.url.includes('/admin/')
  ) {
    return;
  }

  // Only handle http(s) same-origin requests; never cache/intercept cross-origin APIs
  if (url.origin !== self.location.origin) return;

  // Network-first for HTML navigations with offline fallback to cached app shell
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        try {
          const response = await fetch(request);
          if (response && response.ok && response.type === 'basic') {
            cache.put('/index.html', response.clone());
          }
          return response;
        } catch {
          return (
            (await cache.match('/index.html')) ||
            (await cache.match('/')) ||
            new Response('Offline', {
              status: 503,
              headers: { 'Content-Type': 'text/plain' },
            })
          );
        }
      })()
    );
    return;
  }

  // Stale-while-revalidate for same-origin static assets
  if (isStaticAsset(request, url)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        const cached = await cache.match(request);
        const networkPromise = fetch(request)
          .then((response) => {
            if (response && response.ok && response.type === 'basic') {
              cache.put(request, response.clone());
            }
            return response;
          })
          .catch(() => null);

        if (cached) {
          event.waitUntil(networkPromise);
          return cached;
        }

        const fresh = await networkPromise;
        return fresh || Response.error();
      })()
    );
  }
});
