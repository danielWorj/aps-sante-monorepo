// src/services/consultationUrgenteService.js
//
// Miroir front-end des routes admin de server/src/routes/consultationUrgente.routes.js
// (consultation urgente : le patient signale une urgence, l'équipe appelle le
// médecin puis accepte, propose un autre médecin ou refuse).

import { apiFetch } from '../lib/apiClient';

/** GET /consultations-urgentes/admin?statut=&page=&limite= -> { urgences, total, page, limite } */
export function listerUrgences({ statut, page, limite } = {}) {
  const params = new URLSearchParams();
  if (statut) params.set('statut', statut);
  if (page) params.set('page', String(page));
  if (limite) params.set('limite', String(limite));
  const q = params.toString();
  return apiFetch(`/consultations-urgentes/admin${q ? `?${q}` : ''}`);
}

/** GET /consultations-urgentes/admin/compteurs -> { nouvelles, a_traiter, attente_paiement, payees_24h, closes_24h, plus_recente } */
export function compteursUrgences() {
  return apiFetch('/consultations-urgentes/admin/compteurs');
}

/** GET /consultations-urgentes/admin/:id -> détail (journal, médecins affichés au patient). */
export function detailUrgence(id) {
  return apiFetch(`/consultations-urgentes/admin/${id}`);
}

/** GET /consultations-urgentes/admin/:id/medecins -> { medecins } (spécialité + pays, même ville d'abord). */
export function autresMedecins(id) {
  return apiFetch(`/consultations-urgentes/admin/${id}/medecins`);
}

/** POST /consultations-urgentes/admin/:id/prendre { forcer? } */
export function prendreEnCharge(id, { forcer = false } = {}) {
  return apiFetch(`/consultations-urgentes/admin/${id}/prendre`, { method: 'POST', body: { forcer } });
}

/**
 * POST /consultations-urgentes/admin/:id/attribuer { medecin_id?, jour?, heure? }
 * Sans medecin_id : « Urgence acceptée » par le médecin choisi par le patient.
 * -> { message, urgence, lien }
 */
export function attribuerMedecin(id, donnees = {}) {
  return apiFetch(`/consultations-urgentes/admin/${id}/attribuer`, { method: 'POST', body: donnees });
}

/** POST /consultations-urgentes/admin/:id/renvoyer-lien -> { message, urgence, lien } */
export function renvoyerLien(id) {
  return apiFetch(`/consultations-urgentes/admin/${id}/renvoyer-lien`, { method: 'POST' });
}

/** POST /consultations-urgentes/admin/:id/refuser { motif? } */
export function refuserUrgence(id, motif) {
  return apiFetch(`/consultations-urgentes/admin/${id}/refuser`, { method: 'POST', body: { motif } });
}
