// v2: la versión anterior servía desde la caché TODAS las peticiones GET,
// incluidas las de la API: los datos quedaban congelados y, en un equipo
// compartido, otro usuario podía ver respuestas del anterior. Al activarse,
// esta versión borra esa caché.
const CACHE_NAME = 'tasacionec-v2';
const OFFLINE_URL = '/offline.html';

const ASSETS_TO_CACHE = ['/offline.html', '/manifest.json'];

// Recursos estáticos que sí pueden guardarse (no contienen datos del usuario).
const STATIC_PATH = /^\/(_build\/assets\/|assets\/|icons?\/|favicon|manifest\.json$|offline\.html$)|\.(?:js|css|woff2?|png|svg|ico|webp)$/;
// Nunca se guardan: API, autenticación, verificación ni el servidor de desarrollo.
const NEVER_CACHE = /^\/(trpc|api|verify|@vite|@id|node_modules|_build\/@)/;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS_TO_CACHE)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((n) => n !== CACHE_NAME).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (NEVER_CACHE.test(url.pathname)) return; // red directa

  // Páginas: siempre de la red; sin conexión, la página offline.
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => caches.match(OFFLINE_URL)));
    return;
  }

  // Recursos estáticos: red primero (para no quedar con una versión vieja
  // tras un despliegue) y caché como respaldo sin conexión.
  if (STATIC_PATH.test(url.pathname)) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.status === 200 && response.type === 'basic') {
            const copy = response.clone();
            void caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => caches.match(request)),
    );
  }
  // Todo lo demás va a la red sin intervención.
});

// Background sync for offline data
self.addEventListener('sync', (event) => {
  if (event.tag === 'sync-properties') {
    event.waitUntil(syncPendingProperties());
  }
  if (event.tag === 'sync-photos') {
    event.waitUntil(syncPendingPhotos());
  }
});

async function syncPendingProperties() {
  console.log('Syncing pending properties...');
  // This will be called when the device comes back online
  // The actual sync logic is handled by the offline store in the app
  return Promise.resolve();
}

async function syncPendingPhotos() {
  console.log('Syncing pending photos...');
  return Promise.resolve();
}

// Push notifications
self.addEventListener('push', (event) => {
  const data = event.data ? event.data.json() : {};
  const title = data.title || 'TasaciónEC';
  const options = {
    body: data.body || 'Nueva actualización',
    icon: '/icon-192.png',
    badge: '/badge-72.png',
    data: data.url,
  };

  event.waitUntil(
    self.registration.showNotification(title, options)
  );
});

// Notification click
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  
  if (event.notification.data) {
    event.waitUntil(
      clients.openWindow(event.notification.data)
    );
  }
});
