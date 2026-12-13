// src/services/medecinService.js
// Service de consommation des APIs du module "Gestion des médecins"
// (voir src/routes/medecin.routes.js et src/controllers/medecin.controller.js
// côté backend), bâti sur le client centralisé src/lib/apiClient.js
// (apiFetch : Authorization automatique depuis l'access token en
// mémoire, refresh silencieux sur 401, erreurs déjà normalisées avec
// .message/.status — donc pas de gestion d'erreur supplémentaire ici).
//
// Rendez-vous : section ajoutée pour couvrir la prise de rendez-vous
// patient/médecin, avec le champ `motif` (précision libre du motif de
// consultation, optionnel, 1000 caractères max — voir
// MOTIF_RENDEZ_VOUS_LONGUEUR_MAX et la section "Rendez-vous" plus bas).
//
// Référentiels Pays / Ville : NE sont PAS redéfinis ici. Ils sont déjà
// exposés par src/services/geoService.js (routes génériques
// src/routes/referentiels.routes.js, GET /pays et GET /villes,
// publiques, partagées par tous les modules annuaire). Importer
// listerPays/listerVilles depuis geoService.js plutôt que d'ici.

import { apiFetch } from '../lib/apiClient';

// Cycle de vie d'un rendez-vous (statut), y compris la fin de
// consultation constatée par le CODE du patient (code_unique, 6
// caractères, saisi par le médecin via terminerRendezVous), la
// libération différée des fonds (T heures) et la contestation a
// posteriori — voir la section "Rendez-vous" plus bas.
export const STATUTS_RENDEZ_VOUS = [
  { valeur: 'cree', libelle: 'Créé' },
  { valeur: 'confirme', libelle: 'Confirmé' },
  { valeur: 'en_attente_presence', libelle: 'En attente de présence' },
  { valeur: 'honore', libelle: 'Honoré' },
  { valeur: 'non_honore', libelle: 'Non honoré' },
  { valeur: 'annule', libelle: 'Annulé' },
  { valeur: 'conteste', libelle: 'Contesté' },
  { valeur: 'a_reprogrammer', libelle: 'À reprogrammer' },
];

// Motifs d'annulation d'un rendez-vous (liste fermée) — miroir de
// MOTIFS_ANNULATION dans server/src/controllers/rendezVous.controller.js
// et de l'enum Prisma MotifAnnulation. Le serveur refuse (400) toute
// annulation sans l'une de ces valeurs.
export const MOTIFS_ANNULATION_PATIENT = [
  { valeur: 'changement_horaire_patient', libelle: "Changement d'horaire" },
  { valeur: 'urgence_personnelle', libelle: 'Urgence personnelle' },
  { valeur: 'erreur_reservation', libelle: 'Erreur de réservation' },
  { valeur: 'autre', libelle: 'Autre motif' },
];

export const MOTIFS_ANNULATION_MEDECIN = [
  { valeur: 'professionnel_indisponible', libelle: 'Professionnel indisponible' },
  { valeur: 'autre', libelle: 'Autre motif' },
];

// structure_id n'a de sens que pour "physique" (sinon cabinet libéral,
// structure_id reste null) ; "teleconsultation" exige que le médecin
// visé ait teleconsultation_activee = true, sans quoi le serveur
// renvoie 400.
export const TYPES_RENDEZ_VOUS = [
  { valeur: 'physique', libelle: 'Consultation physique' },
  { valeur: 'teleconsultation', libelle: 'Téléconsultation' },
];

// motif : champ texte libre optionnel (précision du motif de
// consultation), trim() côté serveur, 1000 caractères maximum — au
// delà le serveur renvoie 400. Envoyer une chaîne vide ou null en
// modification efface le motif existant.
export const MOTIF_RENDEZ_VOUS_LONGUEUR_MAX = 1000;

// Construit une query string à partir d'un objet, en ignorant les
// valeurs vides/undefined/null (apiFetch ne gère pas les params lui-
// même, contrairement à un client axios).
function construireQueryString(params = {}) {
  const entrees = Object.entries(params).filter(
    ([, valeur]) => valeur !== undefined && valeur !== null && valeur !== ''
  );
  if (entrees.length === 0) return '';
  const recherche = new URLSearchParams(entrees);
  return `?${recherche.toString()}`;
}

// Construit un FormData à partir des champs texte/nombre/booléen et
// des fichiers. Les booléens sont convertis en chaîne ("true"/"false")
// car FormData ne transporte que des chaînes ou des Blob — le backend
// les reconvertit via Boolean(...) (voir creerMedecin côté contrôleur).
function construireFormData(donnees, fichiers) {
  const formData = new FormData();

  Object.entries(donnees).forEach(([cle, valeur]) => {
    if (valeur === undefined || valeur === null) return;
    formData.append(cle, typeof valeur === 'boolean' ? String(valeur) : valeur);
  });

  Object.entries(fichiers).forEach(([champ, fichier]) => {
    if (fichier) formData.append(champ, fichier);
  });

  return formData;
}

/* ===================================================================
 * Médecins (fiche Annuaire)
 * =================================================================== */

/**
 * GET /medecins
 * Route publique (authentification optionnelle) — l'access token, s'il
 * existe, est ajouté automatiquement par apiFetch et permet au backend
 * d'enrichir la réponse (email/téléphone) si l'appelant est admin/superadmin.
 * @param {Object} filtres - { specialite_id, specialite, ville_exercice_id, pays_exercice_id, recherche,
 *   statut_verification?, lat?, lng?, rayon_km? }
 *   - statut_verification (optionnel) : "publie" | "en_cours" | "non_publie"… (voir
 *     STATUTS_VERIFICATION_MEDECIN côté serveur). Sans ce paramètre, le comportement
 *     historique de l'API est inchangé.
 *   - lat + lng (ensemble, WGS84) : active la recherche par proximité « autour de moi »
 *     (rayon_km optionnel, 10 km par défaut côté serveur). Seuls les médecins ayant
 *     renseigné leur position sont renvoyés, triés par distance croissante.
 * @returns {Promise<Array>} liste des médecins. Chaque fiche porte
 *   `geolocalisation: { latitude, longitude } | null` et, en recherche de proximité,
 *   `distance_km` (arrondi à 1 décimale).
 */
// Application simplifiée : filtres.prochain_creneau = 'true' ajoute à chaque
// fiche son prochain créneau libre (`prochain_creneau`) et trie la liste par
// disponibilité (le plus tôt d'abord).
export async function listerMedecins(filtres = {}) {
  const data = await apiFetch(`/medecins${construireQueryString(filtres)}`);
  return data.medecins;
}

/**
 * GET /medecins/:id
 * Route publique (authentification optionnelle).
 */
export async function obtenirMedecin(id) {
  const data = await apiFetch(`/medecins/${id}`);
  return data.medecin;
}

/**
 * POST /medecins
 * Réservé à admin/superadmin côté backend (voir medecin.routes.js).
 * Envoie un multipart/form-data car cni et attestation sont obligatoires
 * (photo optionnelle). `donnees` regroupe tous les champs texte/nombre,
 * `fichiers` regroupe { cni, attestation, photo? } (objets File du navigateur).
 *
 * @param {Object} donnees - { nom, prenom, email, telephone?, pays_id,
 *   specialite_id, numero_ordre, pays_exercice_id, ville_exercice_id,
 *   teleconsultation_activee, tarif_indicatif, statut_verification?,
 *   latitude?, longitude? }
 *   latitude/longitude : position facultative du lieu d'exercice (nombres ou chaînes,
 *   à fournir ensemble ; omettre les deux si non renseignée). Le serveur répond 400
 *   si elles sont invalides (latitude hors [-90, 90], longitude hors [-180, 180]).
 * @param {Object} fichiers - { cni: File, attestation: File, photo?: File }
 * @returns {Promise<{medecin, utilisateur}>} utilisateur.mot_de_passe_temporaire
 *   n'est renvoyé qu'une seule fois par le backend — à afficher immédiatement
 *   à l'appelant, jamais restocké.
 */
export async function creerMedecin(donnees, fichiers = {}) {
  return apiFetch('/medecins', {
    method: 'POST',
    body: construireFormData(donnees, fichiers),
  });
}

/**
 * PUT /medecins/:id
 * Ouvert au médecin propriétaire ou à admin/superadmin. cni/attestation/
 * photo sont optionnels ici (remplacement d'un fichier existant
 * uniquement).
 *
 * Position (latitude/longitude, à fournir ensemble) : une requête ne
 * contenant que ces deux champs est acceptée. Pour EFFACER la position,
 * envoyer des chaînes vides ('') pour les deux : le multipart ne sait pas
 * transporter `null` (construireFormData ignore null/undefined mais
 * transmet bien ''), et le serveur convertit '' en null. Une modification
 * de position par un non-admin repasse la fiche à statut_verification=
 * "en_cours".
 */
export async function modifierMedecin(id, donnees = {}, fichiers = {}) {
  return apiFetch(`/medecins/${id}`, {
    method: 'PUT',
    body: construireFormData(donnees, fichiers),
  });
}
export async function obtenirMonProfil() {
  const data = await apiFetch('/medecins/mon-profil');
  return data;
}
/**
 * DELETE /medecins/:id
 * Réservé à superadmin côté backend.
 */
export async function supprimerMedecin(id) {
  return apiFetch(`/medecins/${id}`, { method: 'DELETE' });
}

/**
 * PATCH /medecins/:id/publier
 * Réservé à admin/superadmin. Fait passer la fiche à
 * statut_verification="publie". Ne touche jamais statut_compte.
 * @returns {Promise<Object>} le médecin mis à jour (ou message seul
 *   si la fiche était déjà publiée).
 */
export async function publierMedecin(id) {
  return apiFetch(`/medecins/${id}/publier`, { method: 'PATCH' });
}

/**
 * PATCH /medecins/:id/suspendre
 * Réservé à admin/superadmin. Bloque le compte utilisateur lié
 * (statut_compte="suspendu") ET retire la fiche de l'annuaire public
 * (statut_verification repassé à "non_publie") en même temps.
 * Réversible via reactiverMedecin.
 */
export async function suspendreMedecin(id) {
  return apiFetch(`/medecins/${id}/suspendre`, { method: 'PATCH' });
}

/**
 * PATCH /medecins/:id/reactiver
 * Réservé à admin/superadmin. Débloque le compte (statut_compte=
 * "actif") sans republier automatiquement la fiche — appeler
 * publierMedecin() ensuite si nécessaire.
 */
export async function reactiverMedecin(id) {
  return apiFetch(`/medecins/${id}/reactiver`, { method: 'PATCH' });
}

/**
 * POST /medecins/verifier-ordre
 * Route publique — aucune authentification requise. Vérifie
 * l'appartenance au Tableau de l'Ordre National des Médecins du
 * Cameroun (ONMC) à partir d'un numero_ordre, indépendamment de tout
 * enregistrement local (utile avant même la création d'un compte).
 * @param {string} numeroOrdre
 * @returns {Promise<{numero_ordre, appartient_ordre: boolean, nom_complet?, numero_ordre_onmc?}>}
 * @throws {Error} avec .status 400 (numero_ordre manquant) ou 502
 *   (ONMC injoignable — ne signifie PAS que le médecin n'y figure pas).
 */
export async function verifierAppartenanceOrdre(numeroOrdre) {
  return apiFetch('/medecins/verifier-ordre', {
    method: 'POST',
    body: { numero_ordre: numeroOrdre },
  });
}

/* ===================================================================
 * Agenda du médecin (module transverse — voir agenda.routes /
 * agenda.controller.js côté backend)
 *
 * Trois niveaux :
 *   - Horaire              : référentiel PARTAGÉ des tranches de 30
 *     minutes (07h00-07h30, ...), réutilisé par tous les médecins.
 *     Lecture publique, écriture réservée à admin/superadmin (même
 *     patron que Specialite).
 *   - DisponibiliteMedecin : le GABARIT récurrent déclaré par le
 *     médecin lui-même ("je reçois tous les lundis sur ce créneau").
 *     Consultation publique, gestion réservée au médecin propriétaire
 *     (utilisateur_id déduit du token) ou à admin/superadmin.
 *   - CreneauAgenda         : les instances CONCRÈTES par date réelle,
 *     générées à partir du gabarit (genererCreneauxAgenda) ou ajoutées
 *     manuellement hors gabarit. Consultation publique (c'est cette
 *     liste qu'un patient regarde avant de prendre rendez-vous),
 *     gestion réservée au médecin propriétaire ou à admin/superadmin.
 *
 * ⚠️ statut "reserve" : jamais positionné à la main depuis ce module —
 * c'est le module Rendez-vous (PATCH /rendez-vous/:id/statut) qui
 * rattache/détache un créneau à un rendez-vous. modifierCreneauAgenda
 * ci-dessous n'accepte donc que "disponible" ou "bloque", et le
 * serveur renvoie 409 si le créneau visé est déjà occupé (rdv_id
 * renseigné) — voir STATUTS_CRENEAU_AGENDA_MODIFIABLES.
 * =================================================================== */

// Jours de la semaine acceptés par jour_semaine (DisponibiliteMedecin).
export const JOURS_SEMAINE_AGENDA = [
  { valeur: 'lundi', libelle: 'Lundi' },
  { valeur: 'mardi', libelle: 'Mardi' },
  { valeur: 'mercredi', libelle: 'Mercredi' },
  { valeur: 'jeudi', libelle: 'Jeudi' },
  { valeur: 'vendredi', libelle: 'Vendredi' },
  { valeur: 'samedi', libelle: 'Samedi' },
  { valeur: 'dimanche', libelle: 'Dimanche' },
];

// Statuts possibles d'un CreneauAgenda en LECTURE. "reserve" n'est
// jamais envoyable en écriture depuis ce module (voir plus haut).
export const STATUTS_CRENEAU_AGENDA = [
  { valeur: 'disponible', libelle: 'Disponible' },
  { valeur: 'reserve', libelle: 'Réservé' },
  { valeur: 'bloque', libelle: 'Bloqué' },
];

// Sous-ensemble de STATUTS_CRENEAU_AGENDA réellement acceptés par
// creerCreneauAgenda / modifierCreneauAgenda côté serveur.
export const STATUTS_CRENEAU_AGENDA_MODIFIABLES = ['disponible', 'bloque'];

// Nombre de jours maximum accepté par genererCreneauxAgenda en un seul
// appel (borne serveur — voir PLAGE_GENERATION_MAX_JOURS côté
// agenda.controller.js).
export const PLAGE_GENERATION_AGENDA_MAX_JOURS = 90;

/* --- Horaire (référentiel partagé) -------------------------------- */

/**
 * GET /horaires
 * Publique. Liste triée par heure de début côté serveur.
 */
export async function listerHoraires() {
  const data = await apiFetch('/horaires');
  return data.horaires;
}

/**
 * GET /horaires/:id
 * Publique.
 */
export async function obtenirHoraire(id) {
  const data = await apiFetch(`/horaires/${id}`);
  return data.horaire;
}

/**
 * POST /horaires
 * Réservé à admin/superadmin.
 * @param {Object} donnees - { heure_debut, heure_fin } au format
 *   "HH:mm".
 */
export async function creerHoraire(donnees) {
  const data = await apiFetch('/horaires', {
    method: 'POST',
    body: donnees,
  });
  return data.horaire;
}

/**
 * DELETE /horaires/:id
 * Réservé à superadmin. Le serveur renvoie 409 si des disponibilités
 * ou créneaux d'agenda référencent encore cet horaire.
 */
export async function supprimerHoraire(id) {
  return apiFetch(`/horaires/${id}`, { method: 'DELETE' });
}

/* --- DisponibiliteMedecin (gabarit récurrent) ---------------------- */

/**
 * GET /medecins/:medecinId/disponibilites
 * Publique — sert notamment à afficher "reçoit le lundi/mercredi de
 * 9h à 12h" sur la fiche annuaire d'un médecin.
 * @param {string} medecinId
 * @param {Object} [filtres] - { jour_semaine? } - une valeur de
 *   JOURS_SEMAINE_AGENDA.
 * @returns {Promise<Array>} liste des disponibilités du gabarit
 */
export async function listerDisponibilitesMedecin(medecinId, filtres = {}) {
  const data = await apiFetch(
    `/medecins/${medecinId}/disponibilites${construireQueryString(filtres)}`
  );
  return data.disponibilites;
}

/**
 * POST /medecins/:medecinId/disponibilites
 * Médecin propriétaire (utilisateur_id déduit du token) ou
 * admin/superadmin. Déclare une tranche récurrente. Ne crée AUCUN
 * créneau concret : voir genererCreneauxAgenda pour matérialiser ce
 * gabarit sur une période de dates réelles.
 * @param {string} medecinId
 * @param {Object} donnees - { horaire_id, jour_semaine } — requis,
 *   jour_semaine doit être une valeur de JOURS_SEMAINE_AGENDA.
 * @returns {Promise<Object>} la disponibilité créée
 */
export async function creerDisponibiliteMedecin(medecinId, donnees) {
  const data = await apiFetch(`/medecins/${medecinId}/disponibilites`, {
    method: 'POST',
    body: donnees,
  });
  return data.disponibilite;
}

/**
 * DELETE /disponibilites/:disponibiliteId
 * Médecin propriétaire ou admin/superadmin. Le serveur re-synchronise
 * aussitôt les créneaux à venir : les créneaux libres de cette tranche
 * disparaissent (jamais ceux déjà réservés par un rendez-vous).
 */
export async function supprimerDisponibiliteMedecin(disponibiliteId) {
  return apiFetch(`/disponibilites/${disponibiliteId}`, { method: 'DELETE' });
}

/**
 * PUT /medecins/:medecinId/disponibilites
 * Médecin propriétaire ou admin/superadmin. REMPLACE tout le gabarit
 * hebdomadaire en une fois, puis re-synchronise les créneaux à venir.
 * @param {string} medecinId
 * @param {Array<{ jour_semaine: string, horaire_id: string }>} disponibilites
 * @returns {Promise<{ disponibilites: Array, rdv_maintenus: Array<{ creneau_id, debut, fin }> }>}
 *   le gabarit enregistré, et les rendez-vous à venir qu'il ne couvre plus
 *   (maintenus : jamais retirés par le serveur).
 */
export async function remplacerDisponibilitesMedecin(medecinId, disponibilites) {
  const data = await apiFetch(`/medecins/${medecinId}/disponibilites`, {
    method: 'PUT',
    body: { disponibilites },
  });
  return { disponibilites: data.disponibilites ?? [], rdv_maintenus: data.rdv_maintenus ?? [] };
}

/* --- CreneauAgenda (instances concrètes) ---------------------------- */

/**
 * GET /medecins/:medecinId/agenda
 * Publique — c'est cette route qu'un patient (connecté ou non)
 * consulte pour voir les créneaux réellement libres avant de prendre
 * rendez-vous. rdv_id n'est jamais exposé ici.
 * @param {string} medecinId
 * @param {Object} [filtres] - { date_debut?, date_fin?, statut?, libres? } -
 *   bornes de date incluses (AAAA-MM-JJ), statut une valeur de
 *   STATUTS_CRENEAU_AGENDA ; libres=true ne renvoie que les créneaux
 *   réservables (disponibles, sans rendez-vous, heure non passée).
 * @returns {Promise<Array>} liste des créneaux ; chacun porte `debut` /
 *   `fin` (ISO, instants réels) à afficher tels quels.
 */
export async function listerCreneauxAgenda(medecinId, filtres = {}) {
  const data = await apiFetch(
    `/medecins/${medecinId}/agenda${construireQueryString(filtres)}`
  );
  return data.creneaux;
}

/**
 * Créneaux RÉSERVABLES d'un médecin entre deux dates (incluses) : ceux
 * que la grille de prise de rendez-vous doit afficher. Un créneau déjà
 * demandé par un autre patient (en attente de confirmation) ou confirmé
 * n'y figure pas.
 * @param {string} medecinId
 * @param {string} dateDebut AAAA-MM-JJ
 * @param {string} dateFin AAAA-MM-JJ
 */
export async function listerCreneauxLibres(medecinId, dateDebut, dateFin) {
  return listerCreneauxAgenda(medecinId, { date_debut: dateDebut, date_fin: dateFin, libres: true });
}

/**
 * GET /creneaux-agenda/:id
 * Publique.
 */
export async function obtenirCreneauAgenda(id) {
  const data = await apiFetch(`/creneaux-agenda/${id}`);
  return data.creneau;
}

/**
 * POST /medecins/:medecinId/agenda/generer
 * Médecin propriétaire ou admin/superadmin. Matérialise le gabarit
 * (DisponibiliteMedecin) en créneaux concrets (origine="genere") sur
 * une période [date_debut, date_fin] (bornes incluses,
 * PLAGE_GENERATION_AGENDA_MAX_JOURS jours maximum). Idempotent :
 * les créneaux déjà existants sont silencieusement ignorés côté
 * serveur, donc rappelable sans risque pour étendre l'agenda semaine
 * après semaine.
 * @param {string} medecinId
 * @param {Object} donnees - { date_debut, date_fin } au format
 *   AAAA-MM-JJ.
 * @returns {Promise<{message, nombre_crees}>}
 */
export async function genererCreneauxAgenda(medecinId, donnees) {
  return apiFetch(`/medecins/${medecinId}/agenda/generer`, {
    method: 'POST',
    body: donnees,
  });
}

/**
 * POST /medecins/:medecinId/agenda
 * Médecin propriétaire ou admin/superadmin. Ajoute un créneau ponctuel
 * HORS gabarit (origine="manuel" — ex. ouverture exceptionnelle un
 * jour normalement non couvert).
 * @param {string} medecinId
 * @param {Object} donnees - { horaire_id, date, statut? } — date au
 *   format AAAA-MM-JJ, statut optionnel restreint à
 *   STATUTS_CRENEAU_AGENDA_MODIFIABLES (par défaut "disponible").
 * @returns {Promise<Object>} le créneau créé
 */
export async function creerCreneauAgenda(medecinId, donnees) {
  const data = await apiFetch(`/medecins/${medecinId}/agenda`, {
    method: 'POST',
    body: donnees,
  });
  return data.creneau;
}

/**
 * PUT /creneaux-agenda/:id
 * Médecin propriétaire ou admin/superadmin. Ne permet de changer que
 * le statut, entre "disponible" et "bloque" (voir
 * STATUTS_CRENEAU_AGENDA_MODIFIABLES). Un créneau déjà occupé par un
 * rendez-vous (statut "reserve") ne peut pas être modifié ici — le
 * serveur renvoie 409 et il faut passer par PATCH
 * /rendez-vous/:id/statut côté module Rendez-vous.
 * @param {string} id
 * @param {Object} donnees - { statut }
 * @returns {Promise<Object>} le créneau mis à jour
 */
export async function modifierCreneauAgenda(id, donnees) {
  const data = await apiFetch(`/creneaux-agenda/${id}`, {
    method: 'PUT',
    body: donnees,
  });
  return data.creneau;
}

/**
 * DELETE /creneaux-agenda/:id
 * Médecin propriétaire ou admin/superadmin. Refusé (409) si un
 * rendez-vous est rattaché au créneau : il faut d'abord annuler le
 * rendez-vous via le module Rendez-vous.
 */
export async function supprimerCreneauAgenda(id) {
  return apiFetch(`/creneaux-agenda/${id}`, { method: 'DELETE' });
}

/**
 * PUT /medecins/:medecinId/agenda/jours/:date
 * Exception datée : fixe les horaires ouverts aux patients pour cette date
 * uniquement (la semaine type n'est pas modifiée). Une liste vide ferme la
 * journée ; les horaires déjà réservés ne sont jamais fermés.
 * @param {string} medecinId
 * @param {string} date AAAA-MM-JJ
 * @param {string[]} horaireIds
 * @returns {Promise<{ message, ouverts, fermes, maintenus }>}
 */
export async function definirJourAgenda(medecinId, date, horaireIds) {
  return apiFetch(`/medecins/${medecinId}/agenda/jours/${date}`, {
    method: 'PUT',
    body: { horaire_ids: horaireIds },
  });
}

/**
 * DELETE /medecins/:medecinId/agenda/jours/:date
 * Annule l'exception : la journée reprend les horaires de la semaine type.
 */
export async function retablirJourAgenda(medecinId, date) {
  return apiFetch(`/medecins/${medecinId}/agenda/jours/${date}`, { method: 'DELETE' });
}

/* ===================================================================
 * Spécialités médicales (référentiel — /specialites, confirmé dans
 * medecin.routes.js)
 * =================================================================== */

/**
 * GET /specialites
 * Publique. @param {string} recherche - filtre optionnel sur le nom.
 * @param {{ avecNombreMedecins?: boolean, paysId?: string, villeId?: string }} [options] -
 *   avecNombreMedecins : ajoute `nombre_medecins` (médecins activés, 0 compris),
 *   restreint au pays d'exercice `paysId` et/ou à la ville d'exercice
 *   `villeId` s'ils sont fournis.
 */
export async function listerSpecialites(recherche, { avecNombreMedecins = false, paysId, villeId } = {}) {
  const data = await apiFetch(`/specialites${construireQueryString({
    recherche,
    avec_nombre_medecins: avecNombreMedecins ? '1' : undefined,
    pays_id: avecNombreMedecins ? paysId || undefined : undefined,
    ville_id: avecNombreMedecins ? villeId || undefined : undefined,
  })}`);
  return data.specialites;
}

/**
 * GET /specialites/:id
 * Publique.
 */
export async function obtenirSpecialite(id) {
  const data = await apiFetch(`/specialites/${id}`);
  return data.specialite;
}

/**
 * POST /specialites
 * Réservé à admin/superadmin.
 * @param {Object} donnees - { nom, description? } — nom requis et
 *   unique.
 */
export async function creerSpecialite(donnees) {
  const data = await apiFetch('/specialites', {
    method: 'POST',
    body: donnees,
  });
  return data.specialite;
}

/**
 * PUT /specialites/:id
 * Réservé à admin/superadmin.
 * @param {Object} donnees - champs partiels parmi { nom, description }.
 */
export async function modifierSpecialite(id, donnees = {}) {
  const data = await apiFetch(`/specialites/${id}`, {
    method: 'PUT',
    body: donnees,
  });
  return data.specialite;
}

/**
 * DELETE /specialites/:id
 * Réservé à superadmin. Le serveur renvoie 409 si des médecins
 * référencent encore cette spécialité.
 */
export async function supprimerSpecialite(id) {
  return apiFetch(`/specialites/${id}`, { method: 'DELETE' });
}

/* ===================================================================
 * Avis médecin
 *
 * Lecture publique mais enrichie si connecté (l'auteur voit son propre
 * avis en attente/rejeté, admin/superadmin voit tout — authentification
 * optionnelle côté serveur, déjà gérée automatiquement par apiFetch qui
 * ajoute le token s'il existe). Dépôt réservé aux utilisateurs
 * authentifiés (patient inclus).
 *
 * ⚠️ src/controllers/avis.controller.js n'a pas été fourni pour cette
 * tâche (medecin.controller.js le ré-exporte tel quel, voir son
 * en-tête) : la forme exacte des champs d'un avis (note, commentaire,
 * statut_moderation, etc.) n'est donc pas connue avec certitude ici.
 * Les fonctions ci-dessous suivent le seul contrat observable côté
 * routes (medecin.routes.js) : `donnees` est transmis tel quel au
 * serveur, qui reste responsable de sa validation.
 * =================================================================== */

/**
 * GET /avis-medecin
 * @param {Object} filtres - { medecin_id?, statut_moderation?, ... } —
 *   selon ce qu'accepte le serveur.
 * @returns {Promise<Array>} liste des avis
 */
export async function listerAvisMedecin(filtres = {}) {
  const data = await apiFetch(`/avis-medecin${construireQueryString(filtres)}`);
  return data.avis;
}

/**
 * GET /avis-medecin/:id
 */
export async function obtenirAvisMedecin(id) {
  const data = await apiFetch(`/avis-medecin/${id}`);
  return data.avis;
}

/**
 * POST /avis-medecin
 * Réservé aux utilisateurs authentifiés.
 * @param {Object} donnees - contenu de l'avis (ex. medecin_id, note,
 *   commentaire) — voir avis.controller.js côté serveur pour le détail
 *   exact des champs acceptés.
 */
export async function creerAvisMedecin(donnees) {
  const data = await apiFetch('/avis-medecin', {
    method: 'POST',
    body: donnees,
  });
  return data.avis;
}

/**
 * PUT /avis-medecin/:id
 * Ouvert à l'auteur (tant que "en_attente") ou admin/superadmin (peut
 * en plus modifier statut_moderation).
 */
export async function modifierAvisMedecin(id, donnees = {}) {
  const data = await apiFetch(`/avis-medecin/${id}`, {
    method: 'PUT',
    body: donnees,
  });
  return data.avis;
}

/**
 * DELETE /avis-medecin/:id
 * Ouvert à l'auteur (quel que soit le statut) ou admin/superadmin.
 */
export async function supprimerAvisMedecin(id) {
  return apiFetch(`/avis-medecin/${id}`, { method: 'DELETE' });
}

/* ===================================================================
 * Abonnements médecin
 *
 * Donnée commerciale interne : jamais publique, authentification
 * requise partout, autorisation fine (médecin souscripteur vs
 * admin/superadmin) gérée côté serveur.
 *
 * v9 : abonnement_medecin n'a plus de medecin_id direct — c'est une
 * offre reliée aux médecins par la table de jointure N-N
 * forfait_abonnement_medecin. La souscription initiale se fait à la
 * création ; l'ajout/retrait d'un médecin à un abonnement déjà
 * existant passe par ajouterMedecinAbonnement/retirerMedecinAbonnement
 * (réservés à admin/superadmin).
 *
 * ⚠️ src/controllers/abonnementMedecin.controller.js n'a pas été
 * fourni pour cette tâche (même remarque que pour Avis médecin
 * ci-dessus) : la forme exacte des champs n'est pas connue avec
 * certitude, les fonctions suivent le contrat observable côté routes.
 * =================================================================== */

/**
 * GET /abonnements-medecin
 * @param {Object} filtres - selon ce qu'accepte le serveur.
 * @returns {Promise<Array>} liste des abonnements
 */
export async function listerAbonnementsMedecin(filtres = {}) {
  const data = await apiFetch(`/abonnements-medecin${construireQueryString(filtres)}`);
  return data.abonnements;
}

/**
 * GET /abonnements-medecin/:id
 */
export async function obtenirAbonnementMedecin(id) {
  const data = await apiFetch(`/abonnements-medecin/${id}`);
  return data.abonnement;
}

/**
 * POST /abonnements-medecin
 * @param {Object} donnees - contenu de l'offre + souscripteurs
 *   initiaux (un ou plusieurs médecins) — voir
 *   abonnementMedecin.controller.js côté serveur.
 */
export async function creerAbonnementMedecin(donnees) {
  const data = await apiFetch('/abonnements-medecin', {
    method: 'POST',
    body: donnees,
  });
  return data.abonnement;
}

/**
 * PUT /abonnements-medecin/:id
 */
export async function modifierAbonnementMedecin(id, donnees = {}) {
  const data = await apiFetch(`/abonnements-medecin/${id}`, {
    method: 'PUT',
    body: donnees,
  });
  return data.abonnement;
}

/**
 * DELETE /abonnements-medecin/:id
 */
export async function supprimerAbonnementMedecin(id) {
  return apiFetch(`/abonnements-medecin/${id}`, { method: 'DELETE' });
}

/**
 * POST /abonnements-medecin/:id/medecins
 * Réservé à admin/superadmin. Ajoute un médecin aux souscripteurs
 * d'un abonnement groupé déjà existant.
 * @param {string} abonnementId
 * @param {string} medecinId
 */
export async function ajouterMedecinAbonnement(abonnementId, medecinId) {
  return apiFetch(`/abonnements-medecin/${abonnementId}/medecins`, {
    method: 'POST',
    body: { medecin_id: medecinId },
  });
}

/**
 * DELETE /abonnements-medecin/:id/medecins/:medecinId
 * Réservé à admin/superadmin.
 */
export async function retirerMedecinAbonnement(abonnementId, medecinId) {
  return apiFetch(`/abonnements-medecin/${abonnementId}/medecins/${medecinId}`, {
    method: 'DELETE',
  });
}

/**
 * POST /abonnements-medecin/:id/lignes
 * Ajoute une ligne d'avantage à un abonnement.
 * @param {string} abonnementId
 * @param {Object} donnees - contenu de la ligne d'avantage.
 */
export async function ajouterLigneAbonnementMedecin(abonnementId, donnees) {
  return apiFetch(`/abonnements-medecin/${abonnementId}/lignes`, {
    method: 'POST',
    body: donnees,
  });
}

/**
 * PUT /lignes-abonnement-medecin/:ligneId
 * Route indépendante (pas nichée sous /:id), comme documenté dans
 * medecin.routes.js.
 */
export async function modifierLigneAbonnementMedecin(ligneId, donnees = {}) {
  return apiFetch(`/lignes-abonnement-medecin/${ligneId}`, {
    method: 'PUT',
    body: donnees,
  });
}

/**
 * DELETE /lignes-abonnement-medecin/:ligneId
 */
export async function supprimerLigneAbonnementMedecin(ligneId) {
  return apiFetch(`/lignes-abonnement-medecin/${ligneId}`, { method: 'DELETE' });
}

/* ===================================================================
 * Rendez-vous
 *
 * Donnée privée patient/médecin : authentification requise partout.
 * Autorisation fine (patient concerné, médecin concerné, admin/
 * superadmin) gérée côté serveur dans chaque handler.
 *
 * `patient_id` est TOUJOURS déduit du token côté serveur à la création
 * (jamais lu dans le corps de la requête) — inutile de l'envoyer
 * depuis le front. `code_unique` (code de fin de consultation, 6
 * caractères) est lui aussi généré côté serveur : c'est un SECRET du
 * patient, jamais renvoyé au médecin (le médecin le reçoit oralement du
 * patient et le saisit via terminerRendezVous). `qr_token_secret` n'est
 * plus utilisé ni exposé.
 *
 * `motif` (string, optionnelle, 1000 caractères max, trim() côté
 * serveur) : précision libre du motif de
 * consultation saisie par le patient. Envoyer '' ou null en
 * modification efface le motif existant — voir
 * MOTIF_RENDEZ_VOUS_LONGUEUR_MAX ci-dessus pour valider la longueur
 * côté front avant l'appel réseau.
 * =================================================================== */

/**
 * GET /rendez-vous
 * Toujours scopé à l'utilisateur courant (son propre profil patient
 * ou médecin) côté serveur, sauf admin/superadmin qui peut filtrer
 * librement.
 * @param {Object} filtres - { statut?, medecin_id?, patient_id? } —
 *   `statut` doit être une valeur de STATUTS_RENDEZ_VOUS.
 * @returns {Promise<Array>} liste des rendez-vous
 */
export async function listerRendezVous(filtres = {}) {
  const data = await apiFetch(`/rendez-vous${construireQueryString(filtres)}`);
  return data.rendez_vous;
}

/**
 * GET /rendez-vous — variante dédiée à l'espace médecin connecté
 * (tableau de bord "Rendez-vous", voir portail/medecin-rdv).
 *
 * Ne prend PAS de medecin_id en paramètre : le serveur scope déjà la
 * réponse au médecin correspondant au token de l'appelant (voir
 * listerRendezVous ci-dessus) — inutile et même trompeur de le
 * redemander ici. Cette fonction sert uniquement à documenter
 * l'intention d'appel (« mes rendez-vous en tant que médecin ») côté
 * composants, et à séparer le filtre `statut` du reste pour matcher
 * les onglets du tableau de bord (À venir / En attente / Passés /
 * Annulés).
 *
 * ⚠️ Suppose que l'utilisateur courant est bien connecté avec un
 * compte de rôle "medecin" — sinon le serveur renverra simplement les
 * rendez-vous liés à son propre profil (patient) ou, pour un
 * admin/superadmin, la liste complète si aucun filtre n'est fourni.
 * Cette fonction ne vérifie pas le rôle elle-même (voir useAuth().user
 * côté composant pour ce garde-fou).
 *
 * @param {Object} [filtres]
 * @param {string} [filtres.statut] - une valeur de STATUTS_RENDEZ_VOUS
 *   ('cree' | 'confirme' | 'en_attente_presence' | 'honore' |
 *   'non_honore' | 'annule' | 'conteste'). Omettre pour tout récupérer.
 * @returns {Promise<Array>} liste des rendez-vous du médecin connecté,
 *   triée/telle que renvoyée par le serveur.
 */
export async function listerRendezVousMedecinConnecte({ statut } = {}) {
  return listerRendezVous({ statut });
}

/**
 * GET /rendez-vous — variante dédiée à l'espace patient connecté
 * (tableau de bord "Rendez-vous", voir portail/patient-rdv).
 *
 * Symétrique de listerRendezVousMedecinConnecte ci-dessus : ne prend
 * PAS de patient_id, le serveur scope déjà la réponse au profil
 * patient correspondant au token de l'appelant. Sert uniquement à
 * documenter l'intention d'appel (« mes rendez-vous en tant que
 * patient ») et à isoler le filtre `statut` pour matcher les onglets
 * du tableau de bord (À venir / En attente / Passés / Annulés).
 *
 * @param {Object} [filtres]
 * @param {string} [filtres.statut] - une valeur de STATUTS_RENDEZ_VOUS.
 *   Omettre pour tout récupérer.
 * @returns {Promise<Array>} liste des rendez-vous du patient connecté.
 */
export async function listerRendezVousPatientConnecte({ statut } = {}) {
  return listerRendezVous({ statut });
}

/**
 * GET /rendez-vous/:id
 */
export async function obtenirRendezVous(id) {
  const data = await apiFetch(`/rendez-vous/${id}`);
  return data.rendez_vous;
}

/**
 * POST /rendez-vous
 * Réservé à un compte PATIENT (403 sinon).
 * @param {Object} donnees - {
 *   medecin_id,       // requis
 *   type_rdv,         // requis — 'physique' | 'teleconsultation'
 *   creneau_id,       // requis — créneau LIBRE choisi dans listerCreneauxLibres
 *   structure_id?,    // optionnel, pertinent seulement si type_rdv === 'physique'
 *   motif?,           // optionnel, texte libre, 1000 caractères max — motif de la consultation
 * }
 * 409 (code CRENEAU_INDISPONIBLE) si le créneau vient d'être pris : recharger la grille.
 * @returns {Promise<Object>} le rendez-vous créé, avec `echeance_confirmation`
 *   (ISO : le créneau reste réservé jusqu'à cette heure sans paiement) et
 *   `delai_confirmation_heures`.
 */
export async function creerRendezVous(donnees) {
  const data = await apiFetch('/rendez-vous', {
    method: 'POST',
    body: donnees,
  });
  return {
    ...data.rendez_vous,
    echeance_confirmation: data.echeance_confirmation ?? null,
    delai_confirmation_heures: data.delai_confirmation_heures ?? null,
  };
}

/**
 * GET /medecins/:id/teleconsultation-possible (patient connecté).
 * La téléconsultation n'est possible qu'après un RDV physique EFFECTUÉ avec
 * ce médecin. Sert à griser l'option ; le serveur refuse de toute façon
 * (409 TELECONSULTATION_SANS_RDV_PHYSIQUE).
 * @returns {Promise<{ possible: boolean, message?: string }>}
 */
export async function teleconsultationPossible(medecinId) {
  return apiFetch(`/medecins/${medecinId}/teleconsultation-possible`);
}

/** Texte affiché quand la téléconsultation n'est pas encore possible. */
export const MESSAGE_TELECONSULTATION_APRES_PHYSIQUE =
  'Possible seulement après un premier rendez-vous physique effectué avec ce médecin.';

/**
 * PUT /rendez-vous/:id
 * Ouvert au patient concerné, au médecin concerné, ou à
 * admin/superadmin (ex. confirmation, reprogrammation, annulation
 * douce via statut, contestation, correction du motif).
 * @param {Object} donnees - champs partiels parmi { statut, date_creneau,
 *   structure_id, motif } — envoyer motif: '' ou motif: null efface le
 *   motif existant. `statut` doit être une valeur de STATUTS_RENDEZ_VOUS.
 * @returns {Promise<Object>} le rendez-vous mis à jour
 */
export async function modifierRendezVous(id, donnees = {}) {
  const data = await apiFetch(`/rendez-vous/${id}`, {
    method: 'PUT',
    body: donnees,
  });
  return data.rendez_vous;
}

/**
 * PATCH /rendez-vous/:id/statut avec statut = 'annule'.
 * Depuis la Phase 3, le serveur exige un motif d'annulation (liste
 * fermée MOTIFS_ANNULATION_*) car c'est lui qui pilote le remboursement.
 * Ne PAS annuler via modifierRendezVous(id, { statut: 'annule' }) : cet
 * appel sans motif est rejeté (400).
 * @param {string} id
 * @param {{ motif: string, commentaire?: string }} params
 * @returns {Promise<Object>} le rendez-vous mis à jour
 */
export async function annulerRendezVous(id, { motif, commentaire } = {}) {
  const body = { statut: 'annule', motif_annulation: motif };
  const texte = typeof commentaire === 'string' ? commentaire.trim() : '';
  if (texte) body.commentaire_annulation = texte;
  const data = await apiFetch(`/rendez-vous/${id}/statut`, {
    method: 'PATCH',
    body,
  });
  return data.rendez_vous;
}

/**
 * POST /rendez-vous/:id/terminer { code }
 * Réservé au MÉDECIN du rendez-vous (RDV PHYSIQUE payé). Le médecin saisit le
 * code de consultation que le patient lui communique à la fin de la
 * consultation. Succès : la fin est constatée (`termine_le` posé, T figé) et
 * les fonds restent en séquestre jusqu'à `liberation_prevue_le`, date à
 * laquelle le cron les libère. Idempotent : un RDV déjà terminé répond 200
 * avec `deja_constate: true`.
 *
 * Erreurs (Error avec `.status` et `.data`, voir apiFetch) :
 *   - 400 : code absent ou type de RDV invalide (téléconsultation) ;
 *   - 403 : code incorrect — `data.tentatives_restantes` — ou autre médecin ;
 *   - 409 : RDV non payé, statut incompatible, fonds pas en séquestre, ou
 *           délai T non paramétré pour le pays (`data.code`) ;
 *   - 429 : saisie verrouillée — `data.reessayer_dans_secondes`.
 *
 * @param {string} rdvId
 * @param {string} code - saisi par le médecin (6 à 8 caractères ; le serveur
 *   normalise espaces et casse)
 * @returns {Promise<{ message: string, deja_constate: boolean,
 *   rendez_vous: Object, termine_le: string,
 *   delai_liberation_heures: number, liberation_prevue_le: string }>}
 */
export async function terminerRendezVous(rdvId, code) {
  return apiFetch(`/rendez-vous/${rdvId}/terminer`, {
    method: 'POST',
    body: { code },
  });
}

/**
 * POST /rendez-vous/:id/accepter { lieu }
 * Réservé au MÉDECIN du rendez-vous (RDV PHYSIQUE payé, statut « confirme »).
 * Le médecin accepte le RDV en saisissant le lieu de la consultation
 * (obligatoire), ou en change le lieu. Le patient est notifié (date + lieu).
 * Renvoyer le même lieu ne fait rien (`deja_accepte: true`).
 *
 * Erreurs (Error avec `.status` et `.data`, voir apiFetch) :
 *   - 400 : lieu absent / trop long, ou téléconsultation ;
 *   - 403 : autre médecin ;
 *   - 409 : RDV non payé (`data.code` = RDV_NON_PAYE) ou statut incompatible.
 *
 * @param {string} rdvId
 * @param {string} lieu
 * @returns {Promise<{ message: string, deja_accepte: boolean, rendez_vous: Object }>}
 */
export async function accepterRendezVous(rdvId, lieu) {
  return apiFetch(`/rendez-vous/${rdvId}/accepter`, {
    method: 'POST',
    body: { lieu },
  });
}

/**
 * POST /rendez-vous/:id/type { type_rdv }
 * Réservé au MÉDECIN du rendez-vous (RDV payé, statut « confirme », consultation
 * pas encore commencée). Change le type : "physique" <-> "teleconsultation".
 * Le lieu et l'acceptation sont effacés (un RDV redevenu physique doit être
 * ré-accepté avec un lieu). Le patient est notifié.
 *
 * Erreurs (Error avec `.status` et `.data`, voir apiFetch) :
 *   - 400 : type invalide, ou téléconsultation non activée sur le profil ;
 *   - 403 : autre médecin ;
 *   - 409 : RDV non payé, statut incompatible ou consultation commencée.
 *
 * @param {string} rdvId
 * @param {"physique"|"teleconsultation"} typeRdv
 * @returns {Promise<{ message: string, inchange: boolean, rendez_vous: Object }>}
 */
export async function changerTypeRendezVous(rdvId, typeRdv) {
  return apiFetch(`/rendez-vous/${rdvId}/type`, {
    method: 'POST',
    body: { type_rdv: typeRdv },
  });
}

/**
 * DELETE /rendez-vous/:id
 * Réservé à admin/superadmin — suppression PHYSIQUE. Un rendez-vous
 * s'annule normalement via annulerRendezVous(id, { motif }).
 * Le serveur renvoie 409 si une ordonnance est encore rattachée à ce
 * rendez-vous.
 */
export async function supprimerRendezVous(id) {
  return apiFetch(`/rendez-vous/${id}`, { method: 'DELETE' });
}

/* ===================================================================
 * Ordonnances
 *
 * Donnée médicale nominative : authentification requise partout.
 * Création réservée au médecin du rendez-vous concerné (même un admin
 * ne peut émettre à sa place). Modification ouverte au médecin auteur
 * ou admin/superadmin. Suppression réservée à admin/superadmin — jamais
 * par le médecin après émission.
 *
 * ⚠️ src/controllers/rendezVous.controller.js (qui porte aussi les
 * handlers Ordonnances, voir en-tête de medecin.controller.js) n'a pas
 * été fourni pour cette tâche : la forme exacte des champs d'une
 * ordonnance n'est pas connue avec certitude, les fonctions suivent le
 * contrat observable côté routes (medecin.routes.js).
 * =================================================================== */

/**
 * GET /ordonnances
 * Toujours scopé à l'utilisateur courant côté serveur (son propre
 * profil patient ou médecin), sauf admin/superadmin.
 * @param {Object} filtres - { rendez_vous_id?, medecin_id?, patient_id? }
 *   — selon ce qu'accepte le serveur.
 * @returns {Promise<Array>} liste des ordonnances
 */
export async function listerOrdonnances(filtres = {}) {
  const data = await apiFetch(`/ordonnances${construireQueryString(filtres)}`);
  return data.ordonnances;
}

/**
 * GET /ordonnances/:id
 */
export async function obtenirOrdonnance(id) {
  const data = await apiFetch(`/ordonnances/${id}`);
  return data.ordonnance;
}

/**
 * POST /ordonnances
 * Réservé au médecin du rendez-vous concerné.
 * @param {Object} donnees - contenu de l'ordonnance (ex. rendez_vous_id,
 *   contenu/prescriptions) — voir rendezVous.controller.js côté serveur
 *   pour le détail exact des champs acceptés.
 */
export async function creerOrdonnance(donnees) {
  const data = await apiFetch('/ordonnances', {
    method: 'POST',
    body: donnees,
  });
  return data.ordonnance;
}

/**
 * PUT /ordonnances/:id
 * Ouvert au médecin auteur ou admin/superadmin.
 */
export async function modifierOrdonnance(id, donnees = {}) {
  const data = await apiFetch(`/ordonnances/${id}`, {
    method: 'PUT',
    body: donnees,
  });
  return data.ordonnance;
}

/**
 * DELETE /ordonnances/:id
 * Réservé à admin/superadmin.
 */
export async function supprimerOrdonnance(id) {
  return apiFetch(`/ordonnances/${id}`, { method: 'DELETE' });
}

export default {
  // Médecins
  listerMedecins,
  obtenirMedecin,
  creerMedecin,
  modifierMedecin,
  obtenirMonProfil,
  supprimerMedecin,
  publierMedecin,
  suspendreMedecin,
  reactiverMedecin,
  verifierAppartenanceOrdre,
  // Agenda — Horaire (référentiel partagé)
  JOURS_SEMAINE_AGENDA,
  STATUTS_CRENEAU_AGENDA,
  STATUTS_CRENEAU_AGENDA_MODIFIABLES,
  PLAGE_GENERATION_AGENDA_MAX_JOURS,
  listerHoraires,
  obtenirHoraire,
  creerHoraire,
  supprimerHoraire,
  // Agenda — DisponibiliteMedecin (gabarit récurrent)
  listerDisponibilitesMedecin,
  creerDisponibiliteMedecin,
  supprimerDisponibiliteMedecin,
  // Agenda — CreneauAgenda (instances concrètes)
  listerCreneauxAgenda,
  obtenirCreneauAgenda,
  genererCreneauxAgenda,
  creerCreneauAgenda,
  modifierCreneauAgenda,
  supprimerCreneauAgenda,
  // Spécialités
  listerSpecialites,
  obtenirSpecialite,
  creerSpecialite,
  modifierSpecialite,
  supprimerSpecialite,
  // Avis médecin
  listerAvisMedecin,
  obtenirAvisMedecin,
  creerAvisMedecin,
  modifierAvisMedecin,
  supprimerAvisMedecin,
  // Abonnements médecin
  listerAbonnementsMedecin,
  obtenirAbonnementMedecin,
  creerAbonnementMedecin,
  modifierAbonnementMedecin,
  supprimerAbonnementMedecin,
  ajouterMedecinAbonnement,
  retirerMedecinAbonnement,
  ajouterLigneAbonnementMedecin,
  modifierLigneAbonnementMedecin,
  supprimerLigneAbonnementMedecin,
  // Rendez-vous
  STATUTS_RENDEZ_VOUS,
  TYPES_RENDEZ_VOUS,
  MOTIF_RENDEZ_VOUS_LONGUEUR_MAX,
  listerRendezVous,
  listerRendezVousMedecinConnecte,
  listerRendezVousPatientConnecte,
  obtenirRendezVous,
  creerRendezVous,
  modifierRendezVous,
  annulerRendezVous,
  supprimerRendezVous,
  // Ordonnances
  listerOrdonnances,
  obtenirOrdonnance,
  creerOrdonnance,
  modifierOrdonnance,
  supprimerOrdonnance,
};
/**
 * Page /medecin : le médecin confirme une demande (lieu obligatoire pour un
 * RDV physique) ou la refuse, dans les 4 h, AVANT le paiement.
 */
export async function confirmerDemandeRdv(rdvId, lieu) {
  return apiFetch(`/rendez-vous/${rdvId}/confirmer-demande`, { method: 'POST', body: lieu ? { lieu } : {} });
}

export async function refuserDemandeRdv(rdvId, commentaire) {
  return apiFetch(`/rendez-vous/${rdvId}/refuser-demande`, { method: 'POST', body: commentaire ? { commentaire } : {} });
}
