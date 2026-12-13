const CACHE_NAME = "skull-king-v9";
const APP_SHELL = [
  "./",
  "./index.html",
  "./manifest.json",
  "./css/style.css",
  "./js/app.js",
  "./js/scoring.js",
  "./js/avatar.js",
  "./js/crew.js",
  "./js/players.js",
  "./js/game-data.js",
  "./js/db.js",
  "./js/firebase-config.js",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/apple-touch-icon.png",
  "./fonts/PirataOne-Regular.woff2",
  "./sounds/cannon-shot.mp3",
];

// SDK Firebase, chargé depuis le CDN de Google : sans lui en cache, l'application ne démarre pas hors
// ligne. Ses URL sont versionnées, donc leur contenu ne change jamais (à mettre à jour avec js/db.js).
const FIREBASE_SDK_PREFIX = "https://www.gstatic.com/firebasejs/10.12.2/";
const FIREBASE_SDK = [FIREBASE_SDK_PREFIX + "firebase-app.js", FIREBASE_SDK_PREFIX + "firebase-firestore.js"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll([...APP_SHELL, ...FIREBASE_SDK])));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);

  // SDK Firebase : cache d'abord, le réseau seulement s'il manque.
  if (event.request.url.startsWith(FIREBASE_SDK_PREFIX)) {
    event.respondWith(
      caches.match(event.request).then(
        (cached) =>
          cached ||
          fetch(event.request).then((response) => {
            if (response.ok) {
              const clone = response.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
            }
            return response;
          })
      )
    );
    return;
  }

  // Les autres origines (dont Firestore lui-même) passent directement au réseau.
  if (url.origin !== self.location.origin) return;

  // App shell : réponse immédiate depuis le cache, mise à jour du cache en arrière-plan.
  event.respondWith(
    caches.match(event.request).then((cached) => {
      const networkFetch = fetch(event.request)
        .then((response) => {
          if (response.ok) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return response;
        })
        .catch(() => cached);
      return cached || networkFetch;
    })
  );
});
