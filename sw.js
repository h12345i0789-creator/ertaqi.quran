const SHELL_CACHE = 'ertaqi-shell-v5';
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
  './manifest.json',
  './ertaqi-icon-192.png',
  './ertaqi-icon-512.png',
  './ertaqi-logo.jpg',
  './404.html'
];

function isCacheableResponse(res) {
  return res && (res.ok || res.type === 'opaque');
}

async function cacheShellIndividually(cache) {
  const results = await Promise.allSettled(
    SHELL_ASSETS.map(async (assetUrl) => {
      const res = await fetch(assetUrl, { cache: 'reload' });
      if (!res || !res.ok) {
        throw new Error(`HTTP ${res ? res.status : 'ERR'} for ${assetUrl}`);
      }
      await cache.put(assetUrl, res.clone());
      // Store normalized index copy so offline navigation always hits
      if (assetUrl === './index.html' || assetUrl === './') {
        await cache.put('./index.html', res.clone());
        await cache.put('/index.html', res.clone());
        await cache.put('./', res);
      }
      return assetUrl;
    })
  );
  results.forEach((r, i) => {
    if (r.status === 'rejected') {
      console.warn('[ERTAQI SW] Skipped shell asset:', SHELL_ASSETS[i], r.reason);
    }
  });
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then((cache) => cacheShellIndividually(cache))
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

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request, { ignoreVary: true, ignoreSearch: false });
  if (cached) return cached;
  try {
    const res = await fetch(request);
    if (isCacheableResponse(res)) {
      cache.put(request, res.clone()).catch((e) => console.warn('[ERTAQI SW] cache.put failed:', e));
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

  // Network-only for live auth/database/cloud-sync calls and audio streams
  if (
    host.endsWith('.supabase.co') ||
    host === 'www.mp3quran.net' ||
    host === 'mp3quran.net' ||
    host === 'cdn.islamic.network'
  ) {
    return null;
  }

  // Quran page data (Quran.com API v4 & AlQuran Cloud)
  if (host === 'api.quran.com' || host === 'api.alquran.cloud') {
    return QURAN_API_CACHE;
  }

  // Mushaf QCF v2 fonts & Google Fonts
  if (
    host === 'static-cdn.tarteel.ai' ||
    host === 'fonts.googleapis.com' ||
    host === 'fonts.gstatic.com'
  ) {
    return FONTS_CACHE;
  }

  // Tafsir APIs
  if (
    host === 'quranenc.com' ||
    (host === 'cdn.jsdelivr.net' && path.includes('spa5k/tafsir_api'))
  ) {
    return TAFSIR_CACHE;
  }

  // Static CDN dependencies (Supabase JS client, KFGQPC CSS/fonts)
  if (host === 'cdn.jsdelivr.net') {
    if (path.includes('kfgqpc')) return FONTS_CACHE;
    return CDN_CACHE;
  }

  return null;
}

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const reqUrl = new URL(event.request.url);

  // Cross-origin requests
  if (reqUrl.origin !== self.location.origin) {
    const targetCache = getCrossOriginCacheName(reqUrl);
    if (!targetCache) return;
    event.respondWith(
      cacheFirst(event.request, targetCache).catch(() =>
        caches.match(event.request, { ignoreVary: true })
      )
    );
    return;
  }

  // Same-origin navigation requests: Network-first, resilient offline fallback to cached index.html
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then((res) => {
          if (res && res.ok) {
            const clone1 = res.clone();
            const clone2 = res.clone();
            caches.open(SHELL_CACHE)
              .then((c) => Promise.all([
                c.put('./index.html', clone1),
                c.put('/index.html', clone2)
              ]))
              .catch((e) => console.warn('[ERTAQI SW] nav cache failed:', e));
          }
          return res;
        })
        .catch(async () => {
          const cache = await caches.open(SHELL_CACHE);
          return (
            (await cache.match('./index.html', { ignoreSearch: true })) ||
            (await cache.match('/index.html', { ignoreSearch: true })) ||
            (await cache.match('./', { ignoreSearch: true })) ||
            (await cache.match(event.request, { ignoreSearch: true })) ||
            (await cache.match('./404.html', { ignoreSearch: true }))
          );
        })
    );
    return;
  }

  // Same-origin static assets: Network-first with cache fallback
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if (isCacheableResponse(res)) {
          const clone = res.clone();
          caches.open(SHELL_CACHE)
            .then((cache) => cache.put(event.request, clone))
            .catch((e) => console.warn('[ERTAQI SW] asset cache failed:', e));
        }
        return res;
      })
      .catch(async () => {
        const cache = await caches.open(SHELL_CACHE);
        return (
          (await cache.match(event.request, { ignoreVary: true, ignoreSearch: true })) ||
          (await caches.match(event.request, { ignoreVary: true, ignoreSearch: true }))
        );
      })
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
        console.warn('[ERTAQI SW] stats failed:', e);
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
        console.warn('[ERTAQI SW] clear failed:', e);
        event.ports[0].postMessage({ ok: false });
      }
    })();
  }
});
