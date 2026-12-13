// src/lib/delaiConfirmation.js
// Agenda — calculs PURS autour du délai de confirmation H d'un rendez-vous.
//
// Module SANS dépendance : testable sans base.
//
// Un RDV « cree » (demandé mais pas encore confirmé, c.-à-d. pas encore payé)
// réserve son créneau : la case disparaît de la grille des autres patients.
// Cette réservation est provisoire : à l'échéance
//   échéance = min(date_creation + H, date_creneau)
// le RDV est annulé automatiquement et la case redevient disponible.
//
// Principe « aucune valeur dérivée stockée » (comme delaiLiberation.js) : en
// base on ne garde que les FAITS `rendez_vous.date_creation` et
// `rendez_vous.delai_confirmation_heures` (H figé à la création) ;
// l'échéance se recalcule ici.

const MS_PAR_HEURE = 60 * 60 * 1000;

// Bornes de H : miroir de la contrainte CHECK
// parametre_delai_confirmation_heures_check (1 <= heures <= 720) de la
// migration 20261017100100_agenda_reservation.
export const HEURES_MIN = 1;
export const HEURES_MAX = 720;

// Valeur appliquée quand aucun paramètre actif n'existe pour le pays.
export const DELAI_CONFIRMATION_PAR_DEFAUT_H = 4;

/**
 * H est-il une valeur acceptable ? Entier, dans [HEURES_MIN, HEURES_MAX].
 * Pas de conversion implicite ("4" ou 4.5 sont refusés).
 * @param {unknown} heures
 * @returns {boolean}
 */
export function heuresDelaiConfirmationValides(heures) {
  return Number.isInteger(heures) && heures >= HEURES_MIN && heures <= HEURES_MAX;
}

/**
 * Échéance de confirmation d'un RDV « cree ».
 * @param {{ date_creation: Date|string, date_creneau: Date|string, delai_confirmation_heures?: number|null }} rdv
 * @param {number} [delaiParDefaut] H à appliquer quand le RDV n'en porte pas
 *   (RDV antérieur au module) : le délai actif du pays, à défaut 4 h.
 * @returns {Date}
 */
export function echeanceConfirmation(rdv, delaiParDefaut = DELAI_CONFIRMATION_PAR_DEFAUT_H) {
  if (rdv.confirmation_medecin_requise) return echeanceDemandeMedecin(rdv);
  const heures = rdv.delai_confirmation_heures ?? delaiParDefaut;
  const creation = new Date(rdv.date_creation).getTime();
  const creneau = new Date(rdv.date_creneau).getTime();
  if (Number.isNaN(creation) || Number.isNaN(creneau)) {
    throw new Error(`RDV ${rdv.rdv_id ?? "?"} : date_creation ou date_creneau invalide.`);
  }
  return new Date(Math.min(creation + heures * MS_PAR_HEURE, creneau));
}

/**
 * L'échéance est-elle atteinte ? Borne INCLUSIVE.
 * @param {object} rdv voir echeanceConfirmation
 * @param {Date} [maintenant]
 * @param {number} [delaiParDefaut]
 * @returns {boolean}
 */
export function confirmationExpiree(rdv, maintenant = new Date(), delaiParDefaut = DELAI_CONFIRMATION_PAR_DEFAUT_H) {
  return echeanceConfirmation(rdv, delaiParDefaut).getTime() <= maintenant.getTime();
}

/* =====================================================================
 * Page /medecin (décisions du 13/12/2026) : le MÉDECIN confirme la demande
 * AVANT le paiement. Trois phases successives, chacune bornée par l'heure
 * du rendez-vous :
 *   1. « identite » : demande créée, le patient doit ouvrir son espace par
 *      OTP sous DELAI_IDENTITE_MIN (30 min) ;
 *   2. « medecin »  : OTP validé, le médecin a DELAI_REPONSE_MEDECIN_H (4 h)
 *      pour confirmer ou refuser ;
 *   3. « paiement » : confirmé, le patient a T heures pour payer, T figé à la
 *      confirmation (delai_confirmation_heures) selon delaiPaiementHeures.
 * ===================================================================== */
export const DELAI_IDENTITE_MIN = 30;
export const DELAI_REPONSE_MEDECIN_H = 4;
export const DELAI_PAIEMENT_MAX_H = 24;

// [temps restant avant le RDV (h, borne exclue), délai T (h)]
const PALIERS_PAIEMENT = [
  [6, 2],
  [12, 6],
  [24, 8],
  [48, 12],
];

/**
 * Délai de paiement T (heures) selon le temps restant avant le RDV au moment
 * de la confirmation du médecin : < 6 h -> 2 h, < 12 h -> 6 h, < 24 h -> 8 h,
 * < 48 h -> 12 h, au-delà -> 24 h (le lien de paiement vaut au plus 24 h).
 * @param {Date|string} dateCreneau
 * @param {Date} [maintenant]
 * @returns {number}
 */
export function delaiPaiementHeures(dateCreneau, maintenant = new Date()) {
  const restantH = (new Date(dateCreneau).getTime() - maintenant.getTime()) / MS_PAR_HEURE;
  for (const [seuil, delai] of PALIERS_PAIEMENT) if (restantH < seuil) return delai;
  return DELAI_PAIEMENT_MAX_H;
}

/**
 * Phase d'un RDV du parcours « confirmation par le médecin ».
 * @returns {"identite"|"medecin"|"paiement"}
 */
export function phaseDemandeMedecin(rdv) {
  if (rdv.confirme_medecin_le) return "paiement";
  if (rdv.identite_verifiee_le) return "medecin";
  return "identite";
}

/** Échéance de la phase en cours (voir plus haut). */
export function echeanceDemandeMedecin(rdv) {
  const creneau = new Date(rdv.date_creneau).getTime();
  let fin;
  switch (phaseDemandeMedecin(rdv)) {
    case "paiement": {
      const heures = Math.min(rdv.delai_confirmation_heures ?? DELAI_PAIEMENT_MAX_H, DELAI_PAIEMENT_MAX_H);
      fin = new Date(rdv.confirme_medecin_le).getTime() + heures * MS_PAR_HEURE;
      break;
    }
    case "medecin":
      fin = new Date(rdv.identite_verifiee_le).getTime() + DELAI_REPONSE_MEDECIN_H * MS_PAR_HEURE;
      break;
    default:
      fin = new Date(rdv.date_creation).getTime() + DELAI_IDENTITE_MIN * 60_000;
  }
  if (Number.isNaN(fin) || Number.isNaN(creneau)) {
    throw new Error(`RDV ${rdv.rdv_id ?? "?"} : dates de la demande invalides.`);
  }
  return new Date(Math.min(fin, creneau));
}
