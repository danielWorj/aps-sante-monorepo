// src/lib/cacheDonnees.js
//
// Dernières réponses GET de l'API, gardées dans le navigateur (IndexedDB)
// pour le mode hors ligne : sans connexion, apiClient renvoie la dernière
// version connue au lieu d'une erreur.
//
// Clé : « compte|chemin ». Le compte est l'identifiant de l'utilisateur
// connecté (« public » pour un visiteur) : un compte ne lit jamais les
// données d'un autre, et la déconnexion efface celles du compte.
//
// Sans IndexedDB (navigation privée de certains navigateurs), tout est
// gardé en mémoire le temps de l'onglet : le site fonctionne, sans hors
// ligne après fermeture.

const NOM_BASE = 'apsa-cache';
const MAGASIN = 'reponses';
const MAX_ENTREES = 400;

let basePromesse = null;
const memoire = new Map();

function ouvrirBase() {
  if (basePromesse) return basePromesse;
  basePromesse = new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') { resolve(null); return; }
      const requete = indexedDB.open(NOM_BASE, 1);
      requete.onupgradeneeded = () => {
        const magasin = requete.result.createObjectStore(MAGASIN, { keyPath: 'cle' });
        magasin.createIndex('compte', 'compte');
        magasin.createIndex('date', 'date');
      };
      requete.onsuccess = () => resolve(requete.result);
      requete.onerror = () => resolve(null);
      requete.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return basePromesse;
}

async function transaction(mode, travail) {
  const base = await ouvrirBase();
  if (!base) return null;
  return new Promise((resolve) => {
    try {
      const tx = base.transaction(MAGASIN, mode);
      const resultat = travail(tx.objectStore(MAGASIN));
      tx.oncomplete = () => resolve(resultat?.result ?? null);
      tx.onerror = () => resolve(null);
      tx.onabort = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

const cleDe = (compte, chemin) => `${compte}|${chemin}`;

/** @returns {Promise<{ donnees: any, date: number } | null>} */
export async function lireReponse(compte, chemin) {
  const cle = cleDe(compte, chemin);
  const enregistrement = (await transaction('readonly', (m) => m.get(cle))) ?? memoire.get(cle);
  return enregistrement ? { donnees: enregistrement.donnees, date: enregistrement.date } : null;
}

export async function ecrireReponse(compte, chemin, donnees) {
  const enregistrement = { cle: cleDe(compte, chemin), compte, donnees, date: Date.now() };
  memoire.set(enregistrement.cle, enregistrement);
  if (memoire.size > MAX_ENTREES) memoire.delete(memoire.keys().next().value);
  await transaction('readwrite', (m) => m.put(enregistrement));
  elaguer();
}

/** Efface toutes les réponses d'un compte (déconnexion). */
export async function effacerCompte(compte) {
  for (const [cle, e] of memoire) if (e.compte === compte) memoire.delete(cle);
  await transaction('readwrite', (m) => {
    const curseur = m.index('compte').openCursor(IDBKeyRange.only(compte));
    curseur.onsuccess = () => {
      const c = curseur.result;
      if (c) { c.delete(); c.continue(); }
    };
    return curseur;
  });
}

// Garde au plus MAX_ENTREES réponses (les plus récentes), vérifié au plus
// une fois par minute.
let dernierElagage = 0;
function elaguer() {
  if (Date.now() - dernierElagage < 60_000) return;
  dernierElagage = Date.now();
  transaction('readwrite', (m) => {
    const compte = m.count();
    compte.onsuccess = () => {
      let enTrop = compte.result - MAX_ENTREES;
      if (enTrop <= 0) return;
      const curseur = m.index('date').openCursor();
      curseur.onsuccess = () => {
        const c = curseur.result;
        if (c && enTrop > 0) { c.delete(); enTrop -= 1; c.continue(); }
      };
    };
    return compte;
  });
}
