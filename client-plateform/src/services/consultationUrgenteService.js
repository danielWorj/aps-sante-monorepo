// src/services/consultationUrgenteService.js
//
// Consultation urgente (bouton flottant des pages médecins) — miroir des
// routes publiques et patient de server/src/routes/consultationUrgente.routes.js.

import { apiFetch } from '../lib/apiClient';

/**
 * GET /consultations-urgentes/medecins : les 4 médecins les mieux notés libres
 * à ce moment (+ `medecin_demande` si medecin_id est donné).
 * @param {{ specialite_id, ville_id, moment, jour?, heure?, medecin_id? }} criteres
 * -> { medecins, medecin_demande?, fenetre, fuseau }
 */
export function medecinsDisponibles(criteres) {
  const params = new URLSearchParams();
  Object.entries(criteres).forEach(([k, v]) => { if (v) params.set(k, v); });
  return apiFetch(`/consultations-urgentes/medecins?${params.toString()}`);
}

/**
 * POST /consultations-urgentes : envoi de l'urgence. Visiteur : nom_complet,
 * telephone et accepte_cgu (compte créé sans PIN, aucune session ouverte).
 * -> { message, urgence, compte_cree }
 */
export function signalerUrgence(donnees) {
  return apiFetch('/consultations-urgentes', { method: 'POST', body: donnees });
}

/** GET /consultations-urgentes/mes-urgences -> { urgences } */
export function listerMesUrgences() {
  return apiFetch('/consultations-urgentes/mes-urgences');
}

/** GET /consultations-urgentes/lien/:jeton -> { urgence, compte: { prenom, a_un_pin } } */
export function consulterLien(jeton) {
  return apiFetch(`/consultations-urgentes/lien/${encodeURIComponent(jeton)}`, { skipAuthRetry: true });
}

/** POST /consultations-urgentes/lien/:jeton/session -> session (compte sans PIN) */
export function ouvrirSessionParLien(jeton) {
  return apiFetch(`/consultations-urgentes/lien/${encodeURIComponent(jeton)}/session`, { method: 'POST', skipAuthRetry: true });
}

/** POST /consultations-urgentes/lien/:jeton/refuser — refus du médecin proposé. */
export function refuserPropositionParLien(jeton) {
  return apiFetch(`/consultations-urgentes/lien/${encodeURIComponent(jeton)}/refuser`, { method: 'POST', skipAuthRetry: true });
}
