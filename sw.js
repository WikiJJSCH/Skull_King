// Service worker : met l'application en cache pour un démarrage rapide et hors ligne.
//
// Chaque version est installée en bloc dans son propre cache (CACHE_NAME), puis servie telle quelle :
// HTML, CSS et modules JS proviennent toujours du même déploiement. Une nouvelle version attend que
// l'utilisateur accepte de recharger (bandeau dans l'application), pour ne jamais interrompre une saisie.
// À chaque modification d'un fichier mis en cache, changer CACHE_NAME.

const CACHE_PREFIX = "skull-king-";
const CACHE_NAME = CACHE_PREFIX + "v14";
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
  "./js/html.js",
  "./js/stats.js",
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

// Jusqu'à la v9, le cache était mis à jour fichier par fichier et ces versions n'affichent pas le
// bandeau de mise à jour : on les remplace donc sans attendre, une seule fois.
const LEGACY_CACHE = /^skull-king-v[1-9]$/;

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      // cache: "reload" contourne le cache HTTP du navigateur : la version installée est bien la nouvelle.
      await cache.addAll([...APP_SHELL, ...FIREBASE_SDK].map((url) => new Request(url, { cache: "reload" })));
      const keys = await caches.keys();
      if (keys.some((key) => LEGACY_CACHE.test(key))) await self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      // Le site (wikijjsch.github.io) est partagé avec d'autres projets GitHub Pages : on ne supprime
      // que les anciennes versions de Skull King, jamais les caches des autres applications.
      const obsolete = keys.filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME);
      await Promise.all(obsolete.map((k) => caches.delete(k)));
      await self.clients.claim();
    })()
  );
});

// Demande de l'application, après accord de l'utilisateur : la nouvelle version prend le relais.
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  const isSdk = request.url.startsWith(FIREBASE_SDK_PREFIX);
  // Les autres origines (dont Firestore lui-même) passent directement au réseau.
  if (!isSdk && url.origin !== self.location.origin) return;

  // Cache de la version installée uniquement ; le réseau sert de secours sans modifier ce cache.
  event.respondWith(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.match(request, { ignoreSearch: request.mode === "navigate" }))
      .then((cached) => cached || fetch(request))
  );
});
