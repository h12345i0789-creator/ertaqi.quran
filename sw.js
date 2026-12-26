const SHELL_CACHE = 'ertaqi-shell-v4';
const QURAN_API_CACHE = 'ertaqi-mushaf-api-v1';
const FONTS_CACHE = 'ertaqi-fonts-v1';
const TAFSIR_CACHE = 'ertaqi-tafsir-v1';
const CDN_CACHE = 'ertaqi-cdn-v1';

const KEEP_CACHES = new Set([
  SHELL_CACHE,
  QURAN_API_CACHE,
  FONTS_CACHE,
  TAFSIR_CACHE,
  CDN_CACHE
]);

const OFFLINE_DATA_CACHES = [
  QURAN_API_CACHE,
  FONTS_CACHE,
  TAFSIR_CACHE
];

const SHELL_ASSETS = [
  './',
  './index.html',
  './404.html',
  './manifest.json',
  './ertaqi-icon-192.png',
  './ertaqi-icon-512.png',
  './ertaqi-logo.jpg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL_ASSETS).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => !KEEP_CACHES.has(k)).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

function isCacheableResponse(res) {
  return res && (res.ok || res.type === 'opaque');
}

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request, { ignoreVary: true });
  if (cached) return cached;
  try {
    const res = await fetch(request);
    if (isCacheableResponse(res)) {
      cache.put(request, res.clone()).catch(() => {});
    }
    return res;
  } catch (err) {
    const retryCached = await cache.match(request, { ignoreVary: true });
    if (retryCached) return retryCached;
    throw err;
  }
}

function getCrossOriginCacheName(url) {
  const host = url.hostname;
  const path = url.pathname;

  if (
    host.endsWith('.supabase.co') ||
    host === 'www.mp3quran.net' ||
    host === 'mp3quran.net' ||
    host === 'cdn.islamic.network'
  ) {
    return null;
  }

  if (host === 'api.quran.com' || host === 'api.alquran.cloud') {
    return QURAN_API_CACHE;
  }

  if (
    host === 'static-cdn.tarteel.ai' ||
    host === 'fonts.googleapis.com' ||
    host === 'fonts.gstatic.com'
  ) {
    return FONTS_CACHE;
  }

  if (
    host === 'quranenc.com' ||
    (host === 'cdn.jsdelivr.net' && path.includes('spa5k/tafsir_api'))
  ) {
    return TAFSIR_CACHE;
  }

  if (host === 'cdn.jsdelivr.net') {
    if (path.includes('kfgqpc')) return FONTS_CACHE;
    return CDN_CACHE;
  }

  return null;
}

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const reqUrl = new URL(event.request.url);

  if (reqUrl.origin !== self.location.origin) {
    const targetCache = getCrossOriginCacheName(reqUrl);
    if (!targetCache) return;
    event.respondWith(
      cacheFirst(event.request, targetCache).catch(() => caches.match(event.request, { ignoreVary: true }))
    );
    return;
  }

  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then((res) => {
          if (res && res.ok) {
            const clone = res.clone();
            caches.open(SHELL_CACHE).then((c) => c.put('./index.html', clone)).catch(() => {});
          }
          return res;
        })
        .catch(() =>
          caches.match('./index.html')
            .then((cached) => cached || caches.match('./'))
            .then((cached) => cached || caches.match('./404.html'))
        )
    );
    return;
  }

  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if (isCacheableResponse(res)) {
          const clone = res.clone();
          caches.open(SHELL_CACHE).then((cache) => cache.put(event.request, clone)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(event.request, { ignoreVary: true }).then((cached) => cached || caches.match('./404.html')))
  );
});

self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }
  if (data.type === 'GET_OFFLINE_STATS' && event.ports && event.ports[0]) {
    (async () => {
      try {
        const apiCache = await caches.open(QURAN_API_CACHE);
        const fontCache = await caches.open(FONTS_CACHE);
        const tafsirCache = await caches.open(TAFSIR_CACHE);
        const [apiKeys, fontKeys, tafsirKeys] = await Promise.all([
          apiCache.keys(),
          fontCache.keys(),
          tafsirCache.keys()
        ]);
        const cachedPages = new Set();
        apiKeys.forEach((req) => {
          const m = req.url.match(/\/by_page\/(\d+)/) || req.url.match(/\/v1\/page\/(\d+)/);
          if (m) cachedPages.add(Number(m[1]));
        });
        const cachedFonts = fontKeys.filter((req) => /\/p\d+\.woff2/.test(req.url)).length;
        event.ports[0].postMessage({
          cachedPages: cachedPages.size,
          cachedFonts,
          cachedTafsirs: tafsirKeys.length
        });
      } catch (e) {
        event.ports[0].postMessage({ cachedPages: 0, cachedFonts: 0, cachedTafsirs: 0 });
      }
    })();
    return;
  }
  if (data.type === 'CLEAR_OFFLINE_CACHES' && event.ports && event.ports[0]) {
    (async () => {
      try {
        await Promise.all(OFFLINE_DATA_CACHES.map((name) => caches.delete(name)));
        event.ports[0].postMessage({ ok: true });
      } catch (e) {
        event.ports[0].postMessage({ ok: false });
      }
    })();
  }
});
