/* public/sw.js — service worker du site (mode hors ligne).
 *
 * Garde le SITE lui-même pour qu'il s'ouvre sans réseau ; les DONNÉES de
 * l'API sont gardées à part par l'application (src/lib/cacheDonnees.js).
 *
 *  - pages (navigation) : réseau d'abord, la dernière page d'accueil gardée
 *    sinon (l'application route ensuite côté navigateur) ;
 *  - /assets/* (nom avec empreinte, immuable) : cache d'abord ;
 *  - polices et images (y compris Cloudinary / Google Fonts) : cache
 *    d'abord avec rafraîchissement en arrière-plan, nombre limité ;
 *  - API et tout le reste : jamais touchés ici.
 *
 * Changer VERSION vide les anciens caches à l'activation.
 */
const VERSION = 'v1';
const CACHE_SITE = `apsa-site-${VERSION}`;
const CACHE_MEDIAS = `apsa-medias-${VERSION}`;
const MAX_MEDIAS = 150;
const ORIGINES_MEDIAS = ['res.cloudinary.com', 'fonts.googleapis.com', 'fonts.gstatic.com', 'placehold.co'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_SITE).then((cache) => cache.addAll(['/', '/index.html'])).catch(() => {}),
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const noms = await caches.keys();
    await Promise.all(noms
      .filter((n) => n.startsWith('apsa-') && n !== CACHE_SITE && n !== CACHE_MEDIAS)
      .map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

async function limiter(nomCache, max) {
  const cache = await caches.open(nomCache);
  const cles = await cache.keys();
  for (let i = 0; i < cles.length - max; i += 1) await cache.delete(cles[i]);
}

async function pageReseauDabord(requete) {
  const cache = await caches.open(CACHE_SITE);
  try {
    const reponse = await fetch(requete);
    if (reponse.ok) cache.put('/index.html', reponse.clone());
    return reponse;
  } catch {
    return (await cache.match('/index.html')) || (await cache.match('/')) || Response.error();
  }
}

async function cacheDabord(requete, nomCache) {
  const cache = await caches.open(nomCache);
  const gardee = await cache.match(requete);
  if (gardee) return gardee;
  const reponse = await fetch(requete);
  if (reponse.ok) cache.put(requete, reponse.clone());
  return reponse;
}

async function mediaGardeEtRafraichi(requete) {
  const cache = await caches.open(CACHE_MEDIAS);
  const gardee = await cache.match(requete);
  const reseau = fetch(requete)
    .then((reponse) => {
      // Réponses opaques (images d'un autre domaine sans CORS) acceptées.
      if (reponse.ok || reponse.type === 'opaque') {
        cache.put(requete, reponse.clone()).then(() => limiter(CACHE_MEDIAS, MAX_MEDIAS));
      }
      return reponse;
    })
    .catch(() => gardee || Response.error());
  return gardee || reseau;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  if (request.mode === 'navigate' && url.origin === self.location.origin) {
    event.respondWith(pageReseauDabord(request));
    return;
  }
  if (url.origin === self.location.origin && url.pathname.startsWith('/assets/')) {
    event.respondWith(cacheDabord(request, CACHE_SITE));
    return;
  }
  const estMedia = request.destination === 'image' || request.destination === 'font' || request.destination === 'style';
  if (estMedia && (url.origin === self.location.origin || ORIGINES_MEDIAS.includes(url.hostname))) {
    event.respondWith(mediaGardeEtRafraichi(request));
  }
});
