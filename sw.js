const CACHE_NAME = 'ecg-training-v34';
const ASSETS = [
  './',
  './index.html',
  './styles.css?v=34',
  './app.js?v=34',
  './manifest.json',
  './icon.svg',
  './ＣＰＲ安尼.png',
  './assets/lead-challenge/standard-limb-placement.svg',
  './assets/lead-challenge/01-fit-man-v2.jpg',
  './assets/lead-challenge/02-obese-older-man-v2.jpg',
  './assets/lead-challenge/03-frail-older-man-v2.jpg',
  './assets/lead-challenge/04-hairy-man-v2.jpg',
  './assets/lead-challenge/05-black-man-v2.jpg',
  './assets/lead-challenge/06-white-man-v2.jpg',
  './assets/lead-challenge/07-middle-aged-obese-woman.jpg',
  './assets/lead-challenge/08-elderly-frail-woman.jpg'
];

// Install Service Worker and cache core assets
self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      console.log('[Service Worker] Caching app shell assets');
      return cache.addAll(ASSETS);
    }).then(() => self.skipWaiting())
  );
});

// Activate Service Worker and clean up old caches
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME) {
            console.log('[Service Worker] Removing old cache:', key);
            return caches.delete(key);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

// Fetch assets from cache, falling back to network and caching new same-origin GET requests
self.addEventListener('fetch', (e) => {
  // Only handle same-origin GET requests to avoid third-party resource caching issues
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) {
    return;
  }

  e.respondWith(
    caches.match(e.request).then((cachedResponse) => {
      if (cachedResponse) {
        return cachedResponse;
      }
      return fetch(e.request).then((response) => {
        // Validate response before caching
        if (!response || response.status !== 200 || response.type !== 'basic') {
          return response;
        }
        
        // Clone response and store in cache
        const responseToCache = response.clone();
        caches.open(CACHE_NAME).then((cache) => {
          cache.put(e.request, responseToCache);
        });
        
        return response;
      }).catch(() => {
        // Fallback for document navigation if offline
        if (e.request.mode === 'navigate') {
          return caches.match('./index.html');
        }
      });
    })
  );
});
