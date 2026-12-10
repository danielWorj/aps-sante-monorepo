// src/services/geoService.js
//
// Consomme les routes génériques du composant "référentiels"
// (src/routes/referentiels.routes.js) pour les tables Pays / Ville
// (schema.prisma), partagées par tous les modules annuaire (centres
// de santé, pharmacies, assurances, inscription utilisateur...).
//
// Montées dans index.js sous /api/referentiels (cf.
// app.use("/api/referentiels", referentielsRoutes)), donc les
// chemins réels sont /api/referentiels/pays et
// /api/referentiels/villes. Le préfixe /api étant déjà géré par
// apiClient.js, on appelle ici /referentiels/pays et /referentiels/villes.
//
// Lecture (GET /referentiels/pays, GET /referentiels/pays/:id,
// GET /referentiels/villes, GET /referentiels/villes/:id) :
// PUBLIQUE, aucun `authentifier` requis côté back — utilisable avant
// inscription (ex : peupler un champ `pays_id` dans un formulaire
// public).
//
// Écriture (POST/PUT) : réservée aux comptes admin/superadmin côté
// back (`autoriser("admin","superadmin")`). Suppression (DELETE) :
// superadmin uniquement (impact transverse via FK sur les autres
// modules). Ces fonctions renverront 401/403 si appelées par un
// utilisateur non habilité — à réserver aux écrans d'administration.

import { apiFetch } from "../lib/apiClient";

// ─── Pays ─────────────────────────────────────────────────────

/** @returns {Promise<{ pays: { pays_id: string, nom: string, code_iso2: string }[] }>} */
export function listerPays() {
  return apiFetch("/referentiels/pays");
}

/** @returns {Promise<{ pays: { pays_id: string, nom: string, code_iso2: string } }>} */
export function obtenirPays(paysId) {
  return apiFetch(`/referentiels/pays/${paysId}`);
}

/** Admin/superadmin uniquement. */
export function creerPays(data) {
  return apiFetch("/referentiels/pays", { method: "POST", body: data });
}

/** Admin/superadmin uniquement. */
export function modifierPays(paysId, data) {
  return apiFetch(`/referentiels/pays/${paysId}`, { method: "PUT", body: data });
}

/** Superadmin uniquement. */
export function supprimerPays(paysId) {
  return apiFetch(`/referentiels/pays/${paysId}`, { method: "DELETE" });
}

// ─── Villes ───────────────────────────────────────────────────

/**
 * @param {string} [paysId]
 * @param {{ avecNombreMedecins?: boolean, specialiteId?: string, exclureSpecialiteId?: string, arrondissementId?: string }} [options] -
 *   avecNombreMedecins : ajoute `nombre_medecins` (médecins activés, 0 compris)
 *   et trie par nombre décroissant puis par nom ; specialiteId : ne compte
 *   que les médecins de cette spécialité ; exclureSpecialiteId : ne compte
 *   pas ceux de cette spécialité ; arrondissementId : villes de cet
 *   arrondissement.
 * @returns {Promise<{ villes: { ville_id: string, nom: string, pays_id: string, arrondissement_id: string|null, arrondissement: object|null, nombre_medecins?: number }[] }>}
 */
export function listerVilles(paysId, { avecNombreMedecins = false, specialiteId, exclureSpecialiteId, arrondissementId } = {}) {
  const params = new URLSearchParams();
  if (paysId) params.set("pays_id", paysId);
  if (arrondissementId) params.set("arrondissement_id", arrondissementId);
  if (avecNombreMedecins) {
    params.set("avec_nombre_medecins", "1");
    if (specialiteId) params.set("specialite_id", specialiteId);
    else if (exclureSpecialiteId) params.set("exclure_specialite_id", exclureSpecialiteId);
  }
  const qs = params.toString();
  return apiFetch(`/referentiels/villes${qs ? `?${qs}` : ""}`);
}

/**
 * Ville APS la plus proche d'une position (public).
 * @returns {Promise<{ ville: object, pays: object }>} 404 si aucune ville ne correspond.
 */
export function detecterVille(lat, lng) {
  return apiFetch(`/referentiels/villes/detecter?lat=${lat}&lng=${lng}`);
}

/** Arrondissements d'un pays (public), avec `nombre_villes`. */
export function listerArrondissements(paysId) {
  return apiFetch(`/referentiels/arrondissements${paysId ? `?pays_id=${paysId}` : ""}`);
}

/** @returns {Promise<{ ville: { ville_id: string, nom: string, pays_id: string } }>} */
export function obtenirVille(villeId) {
  return apiFetch(`/referentiels/villes/${villeId}`);
}

/** Admin/superadmin uniquement. */
export function creerVille(data) {
  return apiFetch("/referentiels/villes", { method: "POST", body: data });
}

/** Admin/superadmin uniquement. */
export function modifierVille(villeId, data) {
  return apiFetch(`/referentiels/villes/${villeId}`, { method: "PUT", body: data });
}

/** Superadmin uniquement. */
export function supprimerVille(villeId) {
  return apiFetch(`/referentiels/villes/${villeId}`, { method: "DELETE" });
}
// ─── Source des villes (manuel / Google Maps) ────────────────
// Voir server/src/services/sourceVilles.service.js. En mode « google »,
// la recherche renvoie aussi des villes Google pas encore en base, à
// importer avec importerVilleGoogle avant d'utiliser leur ville_id.

/** @returns {Promise<{ source: 'manuel' | 'google' }>} */
export function obtenirSourceVilles() {
  return apiFetch('/referentiels/villes/source');
}

/**
 * @returns {Promise<{
 *   source: 'manuel' | 'google',
 *   villes: { ville_id: string, nom: string, pays_id: string }[],
 *   suggestions: { place_id: string, nom: string, description: string }[]
 * }>}
 */
export function rechercherVilles({ q = '', paysId = '', jetonSession = '' } = {}) {
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (paysId) params.set('pays_id', paysId);
  if (jetonSession) params.set('jeton_session', jetonSession);
  return apiFetch(`/referentiels/villes/rechercher?${params.toString()}`);
}

/** @returns {Promise<{ ville: { ville_id: string, nom: string, pays_id: string }, creee: boolean }>} */
export function importerVilleGoogle({ placeId, paysId = '', jetonSession = '' }) {
  return apiFetch('/referentiels/villes/importer', {
    method: 'POST',
    body: { place_id: placeId, pays_id: paysId || undefined, jeton_session: jetonSession || undefined },
  });
}
