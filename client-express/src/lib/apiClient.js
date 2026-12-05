// src/lib/apiClient.js
//
// Client HTTP centralisé pour communiquer avec l'API back-office APS.
//
// Répartition des tokens (cf. src/utils/token.utils.js côté serveur) :
//  - le REFRESH TOKEN vit uniquement dans un cookie httpOnly posé par
//    le serveur (voir optionsCookieRefreshToken). On ne le lit ni ne
//    le manipule jamais en JS ici : `credentials: 'include'` suffit à
//    ce qu'il voyage automatiquement avec chaque requête vers
//    /api/auth/*.
//  - l'ACCESS TOKEN, lui, ne doit JAMAIS être persisté (localStorage /
//    sessionStorage l'exposerait au vol par XSS). Il vit uniquement en
//    mémoire JS, le temps de vie de l'onglet. Il est donc perdu à
//    chaque rechargement de page — c'est voulu : on le régénère au
//    démarrage via /api/auth/refresh (voir AuthContext.jsx).
//
// Stratégie 401 : un appel protégé qui échoue en 401 (access token
// expiré, courant après 15 min) déclenche UNE tentative de refresh
// silencieux puis rejoue la requête d'origine. Si le refresh échoue
// aussi (refresh token expiré/révoqué), l'appelant reçoit l'erreur et
// `onUnauthorized` est invoqué pour déconnecter proprement l'UI.

import { ecrireReponse, lireReponse } from './cacheDonnees';

const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:3000/api';

let accessToken = null;
let onUnauthorized = null; // injecté par AuthProvider
let onTokenRefreshed = null; // injecté par AuthProvider
let onPinRequis = null; // injecté par GardePin (demande du code PIN)

export function setAccessToken(token) {
  accessToken = token;
}

export function getAccessToken() {
  return accessToken;
}

/** Permet à AuthProvider de s'abonner à une déconnexion forcée (401 non récupérable). */
export function setUnauthorizedHandler(handler) {
  onUnauthorized = handler;
}

/**
 * Permet à AuthProvider de s'abonner à l'obtention d'un nouvel access
 * token via tenterRefresh() — que ce refresh ait été déclenché
 * explicitement (restauration de session, refresh proactif planifié
 * côté AuthProvider) ou implicitement par le filet de sécurité réactif
 * d'apiFetch (retry sur 401, voir plus bas). Ainsi AuthProvider peut
 * reprogrammer son timer de refresh proactif à partir de CE token,
 * quel que soit le chemin par lequel il a été obtenu — sans ça, un
 * refresh déclenché uniquement par le filet réactif laissait le timer
 * proactif désynchronisé (toujours calé sur l'expiration de l'ancien
 * token plutôt que du nouveau).
 */
export function setTokenRefreshedHandler(handler) {
  onTokenRefreshed = handler;
}

/**
 * Opérations protégées par le code PIN (403 { code: "PIN_REQUIS" }) :
 * `handler` demande le PIN, le confirme et résout `true` (la requête est
 * alors rejouée une fois) ou `false` (abandon : l'erreur remonte).
 */
export function setPinRequisHandler(handler) {
  onPinRequis = handler;
}

/**
 * Appel de refresh actuellement "en vol", partagé entre tous les
 * appelants concurrents. Sans cette déduplication, deux appels
 * simultanés à tenterRefresh() (ex. React.StrictMode qui monte l'app
 * deux fois en dev, ou plusieurs onglets) partent chacun avec le MÊME
 * cookie refresh_token. Le serveur applique une rotation stricte : le
 * premier appel révoque ce cookie et en émet un nouveau, donc le
 * second appel — parti avec l'ancien cookie avant que le Set-Cookie du
 * premier ait pu être appliqué — se voit rejeté en 401 ("Refresh token
 * invalide"), alors même que la session est valide. Ce 401 fait croire
 * à AuthContext que la session a expiré et renvoie l'utilisateur sur
 * /login à chaque rechargement.
 */
let refreshEnCours = null;

/**
 * Appelle POST /api/auth/refresh (cookie httpOnly envoyé
 * automatiquement) pour obtenir un nouvel access token.
 * Retourne le nouveau token, ou null si aucune session valide.
 *
 * Si un refresh est déjà en cours, on réutilise sa promesse au lieu
 * d'en déclencher un second : un seul appel réseau part réellement,
 * quel que soit le nombre d'appelants concurrents.
 */
export async function tenterRefresh() {
  if (refreshEnCours) return refreshEnCours;

  refreshEnCours = (async () => {
    try {
      const res = await fetch(`${API_BASE_URL}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
      });
      if (!res.ok) return null;
      const data = await res.json();
      setAccessToken(data.access_token);
      onTokenRefreshed?.(data.access_token);
      return data.access_token;
    } catch {
      return null;
    } finally {
      refreshEnCours = null;
    }
  })();

  return refreshEnCours;
}

/**
 * Wrapper autour de fetch() :
 *  - sérialise `body` en JSON et pose les bons en-têtes ;
 *  - ajoute automatiquement `Authorization: Bearer <access_token>` ;
 *  - envoie les cookies (`credentials: 'include'`) ;
 *  - sur 401, tente un refresh puis rejoue la requête une seule fois
 *    (sauf si `skipAuthRetry: true`, utilisé pour login/logout/refresh
 *    eux-mêmes afin d'éviter toute boucle).
 *
 * Lève une Error (avec `.status` et `.data`) si la réponse finale n'est
 * pas OK, pour un traitement simple par les appelants (try/catch).
 */
// Identifiant aléatoire de ce navigateur, envoyé en `X-Installation-Id`
// pour le SEUL compteur de vues des fiches (statistiques des abonnements
// de présence) : il distingue deux visiteurs derrière la même IP
// (NAT d'opérateur). Jamais lié au compte côté serveur ; sans stockage
// disponible, un identifiant de session est utilisé.
const CLE_INSTALLATION = 'aps_identifiant_installation';
let identifiantInstallation = null;

function enteteInstallation() {
  if (!identifiantInstallation) {
    try {
      identifiantInstallation = localStorage.getItem(CLE_INSTALLATION);
    } catch {
      // stockage indisponible (navigation privée, cookies bloqués)
    }
    if (!identifiantInstallation || identifiantInstallation.length < 16) {
      // randomUUID n'existe qu'en contexte sécurisé (HTTPS, localhost).
      identifiantInstallation = typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
      try {
        localStorage.setItem(CLE_INSTALLATION, identifiantInstallation);
      } catch {
        // identifiant de session seulement
      }
    }
  }
  return { 'X-Installation-Id': identifiantInstallation };
}

/* ============================ Hors ligne ============================
 * Chaque réponse GET réussie est gardée (lib/cacheDonnees.js) sous le
 * compte qui l'a demandée. Sans réseau, apiFetch renvoie cette dernière
 * version et signale l'état « hors ligne » (bandeau EtatReseau.jsx). Les
 * écritures (POST, PUT…) échouent alors avec un message clair.
 * Deux lectures identiques simultanées ne partent qu'une fois. */

/** Identifiant du compte porté par le jeton (champ `sub`), « public » sinon. */
function compteDuJeton(token) {
  if (!token) return 'public';
  try {
    const charge = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(charge)).sub || 'public';
  } catch {
    return 'public';
  }
}

// Session restaurée hors ligne (AuthContext) : pas de jeton, mais les
// données gardées de ce compte restent lisibles.
let compteHorsLigne = null;
export function definirCompteHorsLigne(compte) {
  compteHorsLigne = compte;
}
const compteCourant = () => (accessToken ? compteDuJeton(accessToken) : compteHorsLigne || 'public');

let etatReseau = { horsLigne: false, depuis: null };
const abonnesReseau = new Set();
function changerEtatReseau(horsLigne, depuis = null) {
  if (etatReseau.horsLigne === horsLigne && etatReseau.depuis === depuis) return;
  etatReseau = { horsLigne, depuis };
  abonnesReseau.forEach((fn) => fn(etatReseau));
}
/** État réseau vu par l'API : { horsLigne, depuis (date des données affichées) }. */
export function obtenirEtatReseau() {
  return etatReseau;
}
export function surEtatReseau(fn) {
  abonnesReseau.add(fn);
  return () => abonnesReseau.delete(fn);
}
if (typeof window !== 'undefined') {
  window.addEventListener('offline', () => changerEtatReseau(true, etatReseau.depuis));
}

function erreurHorsLigne() {
  const error = new Error('Vous êtes hors ligne : cette action demande une connexion internet.');
  error.status = 0;
  error.horsLigne = true;
  return error;
}

// Lectures en cours, partagées entre appelants identiques.
const lecturesEnVol = new Map();

export async function apiFetch(path, options = {}) {
  const methode = (options.method || 'GET').toUpperCase();
  if (methode !== 'GET' || options.authOverride) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) throw erreurHorsLigne();
    return requete(path, options);
  }

  const compte = compteCourant();
  const cle = `${compte}|${path}`;
  const enVol = lecturesEnVol.get(cle);
  if (enVol) {
    const donnees = await enVol;
    return typeof structuredClone === 'function' ? structuredClone(donnees) : donnees;
  }

  const promesse = (async () => {
    try {
      const donnees = await requete(path, options);
      if (etatReseau.horsLigne) changerEtatReseau(false);
      ecrireReponse(compte, path, donnees).catch(() => {});
      return donnees;
    } catch (err) {
      if (err.horsLigne) {
        const gardee = await lireReponse(compte, path).catch(() => null);
        if (gardee) {
          changerEtatReseau(true, gardee.date);
          return gardee.donnees;
        }
        changerEtatReseau(true, etatReseau.depuis);
      }
      throw err;
    }
  })();
  lecturesEnVol.set(cle, promesse);
  try {
    return await promesse;
  } finally {
    lecturesEnVol.delete(cle);
  }
}

async function requete(
  path,
  { body, headers, skipAuthRetry = false, skipPinRetry = false, authOverride, ...options } = {}
) {
  // Un FormData (upload multipart, ex. création/modification de centre
  // de santé avec fichiers) ne doit JAMAIS être passé à JSON.stringify
  // (il n'a pas de propriétés énumérables : on obtiendrait "{}", donc
  // tous les champs perdus) ni accompagné d'un Content-Type manuel — le
  // navigateur doit poser lui-même "multipart/form-data; boundary=...".
  // Pour tout le reste (objets JS classiques), on garde le comportement
  // JSON existant.
  const estFormData = typeof FormData !== 'undefined' && body instanceof FormData;

  // Échec réseau (pas de connexion, serveur injoignable) : erreur marquée
  // `horsLigne`, distincte d'une réponse d'erreur du serveur.
  const doFetch = (token) =>
    fetch(`${API_BASE_URL}${path}`, {
      ...options,
      credentials: 'include',
      headers: {
        ...(estFormData ? {} : { 'Content-Type': 'application/json' }),
        ...enteteInstallation(),
        // `authOverride` (ex. token restreint de changement de mot de passe
        // temporaire) prime sur l'access token en mémoire, qui est null
        // tant qu'aucune session n'est ouverte.
        ...(authOverride
          ? { Authorization: authOverride }
          : token
            ? { Authorization: `Bearer ${token}` }
            : {}),
        ...headers,
      },
      body: body === undefined ? undefined : estFormData ? body : JSON.stringify(body),
    }).catch(() => {
      throw erreurHorsLigne();
    });

  let res = await doFetch(accessToken);

  if (res.status === 401 && !skipAuthRetry) {
    const nouveauToken = await tenterRefresh();
    if (nouveauToken) {
      res = await doFetch(nouveauToken);
    } else if (onUnauthorized) {
      onUnauthorized();
    }
  }

  let data = null;
  try {
    data = await res.json();
  } catch {
    // réponse sans corps JSON (ex: 204)
  }

  // Code PIN exigé : on le demande, puis on rejoue la requête une fois.
  if (res.status === 403 && data?.code === 'PIN_REQUIS' && !skipPinRetry && onPinRequis) {
    if (await onPinRequis()) {
      res = await doFetch(accessToken);
      data = null;
      try {
        data = await res.json();
      } catch {
        // réponse sans corps JSON
      }
    }
  }

  if (!res.ok) {
    const error = new Error(data?.message || `Erreur ${res.status}`);
    error.status = res.status;
    error.data = data;
    throw error;
  }

  return data;
}

export { API_BASE_URL };