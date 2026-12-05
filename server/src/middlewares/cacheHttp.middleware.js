// src/middlewares/cacheHttp.middleware.js
//
// Cache des réponses de l'API, en deux niveaux :
//
//  1. Consignes HTTP (navigateur, application, Cloudflare) :
//     - par défaut, toute réponse GET de l'API est « private, no-cache » :
//       le client garde la réponse mais la revalide à chaque fois. Express
//       pose un ETag sur chaque res.json : si rien n'a changé, le serveur
//       répond 304 sans corps (moins de données transférées) ;
//     - les données publiques peu changeantes (référentiels, urgences,
//       spécialités…) et les annuaires sont « public, max-age=N » pour un
//       visiteur anonyme : le client ne redemande rien pendant N secondes.
//
//  2. Cache mémoire du serveur (référentiels seulement) : la réponse JSON
//     est gardée N secondes par URL, la base n'est plus interrogée. Toute
//     écriture réussie (POST/PUT/PATCH/DELETE) sur le même groupe de routes
//     vide le groupe : un admin voit tout de suite sa modification.
//
// Un utilisateur connecté (en-tête Authorization) n'est jamais servi depuis
// le cache public ni le cache mémoire : ses réponses peuvent dépendre de son
// rôle ou de son pays (ABAC).
//
// Le cache mémoire est propre à chaque processus Node : avec plusieurs
// instances derrière un répartiteur, chacune a le sien (durées courtes,
// donc sans conséquence ; passer à Redis si besoin).

const MAX_ENTREES = 1000;
const magasin = new Map(); // cle -> { expire, corps, groupe }

const estLecture = (req) => req.method === "GET" || req.method === "HEAD";
const estAnonyme = (req) => !req.headers.authorization;

/** Toute réponse GET de l'API : gardée mais revalidée (ETag -> 304). */
export function cachePriveParDefaut(req, res, next) {
  if (estLecture(req)) res.set("Cache-Control", "private, no-cache");
  next();
}

/**
 * Cache public pour un visiteur anonyme, et éventuellement mémoire serveur.
 * @param {object} options
 * @param {string} options.groupe       nom du groupe (invalidation)
 * @param {number} [options.maxAge=300] fraîcheur, en secondes
 * @param {number} [options.swr=3600]   délai pendant lequel une réponse
 *                                      périmée peut être servie le temps de
 *                                      la rafraîchir (stale-while-revalidate)
 * @param {boolean} [options.memoire=false] garder aussi la réponse en mémoire
 * @param {RegExp[]} [options.exclure=[]]   chemins (req.originalUrl) exclus
 */
export function cachePublic({ groupe, maxAge = 300, swr = 3600, memoire = false, exclure = [] }) {
  return (req, res, next) => {
    if (!estLecture(req) || !estAnonyme(req)) return next();
    if (exclure.some((motif) => motif.test(req.originalUrl))) return next();

    res.set("Cache-Control", `public, max-age=${maxAge}, stale-while-revalidate=${swr}`);
    if (!memoire) return next();

    const cle = req.originalUrl;
    const entree = magasin.get(cle);
    if (entree && entree.expire > Date.now()) {
      res.set("X-Cache", "HIT");
      return res.status(200).json(entree.corps);
    }
    if (entree) magasin.delete(cle);

    const jsonOriginal = res.json.bind(res);
    res.json = (corps) => {
      if (res.statusCode === 200) {
        if (magasin.size >= MAX_ENTREES) magasin.delete(magasin.keys().next().value);
        magasin.set(cle, { expire: Date.now() + maxAge * 1000, corps, groupe });
      }
      res.set("X-Cache", "MISS");
      return jsonOriginal(corps);
    };
    next();
  };
}

/** Vide le groupe après toute écriture réussie sur ces routes. */
export function invaliderSurEcriture(groupe) {
  return (req, res, next) => {
    if (!estLecture(req)) {
      res.on("finish", () => {
        if (res.statusCode < 400) invaliderGroupe(groupe);
      });
    }
    next();
  };
}

/** Retire du cache mémoire toutes les réponses d'un groupe. */
export function invaliderGroupe(groupe) {
  for (const [cle, entree] of magasin) {
    if (entree.groupe === groupe) magasin.delete(cle);
  }
}

/** Tests uniquement. */
export function _viderCache() {
  magasin.clear();
}
