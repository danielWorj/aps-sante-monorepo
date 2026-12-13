// src/services/demandeRdvMedecin.service.js
//
// Page /medecin (décisions du 13/12/2026, document
// Decisions-parcours-medecin-2026-12-13.pdf) : le MÉDECIN confirme la demande
// AVANT le paiement.
//
//   1. Le patient choisit un créneau et envoie sa demande : RDV « cree » avec
//      confirmation_medecin_requise, créneau réservé. Sans compte, le compte
//      est créé (sans PIN) et un code OTP part sur WhatsApp.
//   2. OTP validé (ou patient déjà connecté) : identite_verifiee_le. Le
//      médecin est alors prévenu (cloche + push + WhatsApp + alarme) et a 4 h.
//   3. Le médecin confirme (lieu obligatoire pour un RDV physique) : le patient
//      reçoit le lien de paiement (WhatsApp + cloche), délai T selon la
//      proximité du RDV (lib/delaiConfirmation.js). Après le paiement, le
//      médecin peut seulement changer le lieu (acceptationRdv.service.js).
//   4. Refus, ou silence du médecin : RDV annulé, créneau libéré, patient
//      prévenu avec un lien vers d'autres médecins (même spécialité, même ville).
// Toute échéance dépassée est traitée par expirationConfirmation.service.js.

import prisma from "../lib/prisma.js";
import { NOM_MARQUE } from "../lib/marque.js";
import { normaliserNumeroInternational } from "../lib/telephone.js";
import { fuseauOuDefaut } from "../lib/fuseauHoraire.js";
import {
  DELAI_IDENTITE_MIN,
  delaiPaiementHeures,
  echeanceDemandeMedecin,
  phaseDemandeMedecin,
} from "../lib/delaiConfirmation.js";
import { normaliserLieu } from "./acceptationRdv.service.js";
import { libererCreneauxDuRdv } from "./agendaCreneau.service.js";
import { neutraliserPaiementsEnCours } from "./annulation.service.js";
import { creerNotifications } from "./notification.service.js";
import { envoyerMessageModele } from "./modeleMessageWhatsapp.service.js";

const LIEN_RDV_MEDECIN = "/portail/medecin-rdv";
const LIEN_RDV_PATIENT = "/portail/patient-rdv";
// Demandes non vérifiées en attente pour un même patient (anti-abus : la
// demande est créée AVANT l'OTP).
export const MAX_DEMANDES_NON_VERIFIEES = 2;

export class ErreurDemande extends Error {
  constructor(message, status = 400, code = "DEMANDE_INVALIDE") {
    super(message);
    this.name = "ErreurDemande";
    this.status = status;
    this.code = code;
  }
}

function urlSite() {
  return (process.env.FRONTEND_URL || "http://localhost:5173").replace(/\/+$/, "");
}

/** Lien de paiement envoyé au patient (page /rdv/:id/paiement de client-express). */
export function lienPaiementRdv(rdv_id) {
  return `${urlSite()}/rdv/${rdv_id}/paiement`;
}

/** Lien vers d'autres médecins de la même spécialité, dans la même ville. */
export function lienAutresMedecins(medecin) {
  const p = new URLSearchParams();
  if (medecin?.pays_exercice_id) p.set("pays_exercice_id", medecin.pays_exercice_id);
  if (medecin?.ville_exercice_id) p.set("ville_exercice_id", medecin.ville_exercice_id);
  if (medecin?.specialite_id) p.set("specialite_id", medecin.specialite_id);
  return `${urlSite()}/medecin?${p.toString()}`;
}

const SELECTION_RDV = {
  rdv_id: true,
  medecin_id: true,
  patient_id: true,
  type_rdv: true,
  statut: true,
  motif: true,
  date_creneau: true,
  date_creation: true,
  delai_confirmation_heures: true,
  confirmation_medecin_requise: true,
  identite_verifiee_le: true,
  confirme_medecin_le: true,
  lieu_rdv: true,
  accepte_le: true,
  patient: { select: { utilisateur: { select: { utilisateur_id: true, prenom: true, nom: true, telephone: true } } } },
  medecin: {
    select: {
      medecin_id: true,
      specialite_id: true,
      pays_exercice_id: true,
      ville_exercice_id: true,
      tarif_indicatif: true,
      specialite: { select: { nom: true } },
      ville_exercice: { select: { nom: true } },
      pays_exercice: { select: { code_iso2: true, fuseau_horaire: true, devise: { select: { libelle: true } } } },
      utilisateur: { select: { utilisateur_id: true, prenom: true, nom: true, telephone: true } },
    },
  },
};

const nomComplet = (u) => [u?.prenom, u?.nom].filter(Boolean).join(" ");

/** « lundi 15 décembre à 09:30 », heure de la ville du médecin. */
export function dateLisible(instant, fuseau) {
  return new Intl.DateTimeFormat("fr-FR", {
    weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: fuseau,
  }).format(new Date(instant));
}

function contexte(rdv) {
  const fuseau = fuseauOuDefaut(rdv.medecin?.pays_exercice?.fuseau_horaire);
  const tarif = rdv.medecin?.tarif_indicatif == null
    ? ""
    : `${Number(rdv.medecin.tarif_indicatif).toLocaleString("fr-FR")} ${rdv.medecin.pays_exercice?.devise?.libelle ?? ""}`.trim();
  return {
    fuseau,
    iso2: rdv.medecin?.pays_exercice?.code_iso2 ?? null,
    variables: {
      patient: rdv.patient?.utilisateur?.prenom || nomComplet(rdv.patient?.utilisateur) || "",
      medecin: nomComplet(rdv.medecin?.utilisateur),
      date: dateLisible(rdv.date_creneau, fuseau),
      type: rdv.type_rdv === "teleconsultation" ? "téléconsultation" : "au cabinet",
      specialite: rdv.medecin?.specialite?.nom ?? "",
      ville: rdv.medecin?.ville_exercice?.nom ?? "",
      tarif,
      marque: NOM_MARQUE,
    },
  };
}

/** WhatsApp (modèle éditable au back-office). Jamais bloquant. */
async function envoyerWhatsapp(utilisateur, code, variables, cle, iso2) {
  const numero = utilisateur?.telephone ? normaliserNumeroInternational(utilisateur.telephone, iso2) : null;
  if (!numero) return { statut: "ignore" };
  try {
    return await envoyerMessageModele({ code, variables, destinataire: `+${numero}`, cle, utilisateur_id: utilisateur.utilisateur_id });
  } catch (err) {
    console.error(`[demande-rdv-medecin] WhatsApp ${code} impossible :`, err.message);
    return { statut: "echec" };
  }
}

async function notifier(entree) {
  try {
    await creerNotifications([entree]);
  } catch (err) {
    console.error(`[demande-rdv-medecin] Notification ${entree.type} impossible :`, err.message);
  }
}

async function chargerRdv(rdv_id, client = prisma) {
  return client.rendezVous.findUnique({ where: { rdv_id }, select: SELECTION_RDV });
}

/* -------------------------------------------------------------------
 * 2. Identité vérifiée : le médecin est prévenu
 * ------------------------------------------------------------------- */

/** Prévient le médecin d'une demande à confirmer (cloche + push + WhatsApp). */
export async function signalerDemandeAuMedecin(rdv_id) {
  const rdv = await chargerRdv(rdv_id);
  if (!rdv || rdv.statut !== "cree" || phaseDemandeMedecin(rdv) !== "medecin") return;
  const { fuseau, iso2, variables } = contexte(rdv);
  const echeance = echeanceDemandeMedecin(rdv);
  const medecin = rdv.medecin.utilisateur;
  await notifier({
    utilisateur_id: medecin.utilisateur_id,
    type: "rdv_demande_a_confirmer",
    rdv_id: rdv.rdv_id,
    titre: "Demande de rendez-vous à confirmer",
    message: `${nomComplet(rdv.patient?.utilisateur) || "Un patient"} demande un rendez-vous. Confirmez ou refusez dans les 4 h.`,
    donnees: {
      date_creneau: rdv.date_creneau.toISOString(),
      type_rdv: rdv.type_rdv,
      echeance_reponse: echeance.toISOString(),
      lien: LIEN_RDV_MEDECIN,
    },
    cle: `rdv_demande_a_confirmer:${rdv.rdv_id}`,
  });
  await envoyerWhatsapp(medecin, "rdv_demande_medecin", {
    ...variables,
    patient: nomComplet(rdv.patient?.utilisateur) || "un patient",
    echeance: dateLisible(echeance, fuseau),
    lien: `${urlSite()}${LIEN_RDV_MEDECIN}`,
  }, `rdv_demande_medecin:${rdv.rdv_id}`, iso2);
}

/**
 * Le patient vient d'ouvrir son espace (OTP) : ses demandes encore dans le
 * délai d'identification passent à la phase « médecin », qui est prévenu.
 * @returns {Promise<string[]>} identifiants des RDV transmis aux médecins
 */
export async function validerIdentiteDemandes(patient_id, maintenant = new Date()) {
  const candidates = await prisma.rendezVous.findMany({
    where: {
      patient_id,
      statut: "cree",
      confirmation_medecin_requise: true,
      identite_verifiee_le: null,
      date_creation: { gt: new Date(maintenant.getTime() - DELAI_IDENTITE_MIN * 60_000) },
      date_creneau: { gt: maintenant },
    },
    select: { rdv_id: true },
  });
  const transmis = [];
  for (const { rdv_id } of candidates) {
    // eslint-disable-next-line no-await-in-loop
    const { count } = await prisma.rendezVous.updateMany({
      where: { rdv_id, statut: "cree", identite_verifiee_le: null },
      data: { identite_verifiee_le: maintenant },
    });
    if (count === 1) transmis.push(rdv_id);
  }
  for (const rdv_id of transmis) {
    // eslint-disable-next-line no-await-in-loop
    await signalerDemandeAuMedecin(rdv_id).catch((err) =>
      console.error(`[demande-rdv-medecin] Signalement au médecin impossible (${rdv_id}) :`, err.message));
  }
  return transmis;
}

/** Demandes encore en attente d'OTP pour ce patient (anti-abus). */
export function compterDemandesNonVerifiees(patient_id, maintenant = new Date()) {
  return prisma.rendezVous.count({
    where: {
      patient_id,
      statut: "cree",
      confirmation_medecin_requise: true,
      identite_verifiee_le: null,
      date_creation: { gt: new Date(maintenant.getTime() - DELAI_IDENTITE_MIN * 60_000) },
    },
  });
}

/* -------------------------------------------------------------------
 * 3. Confirmation par le médecin
 * ------------------------------------------------------------------- */

function controlerDemandeMedecin(rdv, medecin_id, maintenant) {
  if (!rdv) throw new ErreurDemande("Rendez-vous introuvable.", 404);
  if (rdv.medecin_id !== medecin_id) throw new ErreurDemande("Ce rendez-vous ne vous concerne pas.", 403);
  if (!rdv.confirmation_medecin_requise || rdv.statut !== "cree") {
    throw new ErreurDemande("Cette demande n'attend plus votre réponse.", 409, "DEMANDE_TRAITEE");
  }
  const phase = phaseDemandeMedecin(rdv);
  if (phase === "identite") throw new ErreurDemande("Le patient n'a pas encore confirmé son numéro.", 409, "IDENTITE_NON_VERIFIEE");
  if (phase === "paiement") throw new ErreurDemande("Vous avez déjà confirmé cette demande.", 409, "DEMANDE_TRAITEE");
  if (echeanceDemandeMedecin(rdv).getTime() <= maintenant.getTime()) {
    throw new ErreurDemande("Le délai de réponse de 4 h est dépassé : la demande a expiré.", 409, "DEMANDE_EXPIREE");
  }
}

/**
 * Le médecin confirme : lieu obligatoire pour un RDV physique (vaut
 * acceptation, plus rien à confirmer après le paiement). Le patient reçoit le
 * lien de paiement, valable T heures (borné par l'heure du RDV).
 */
export async function confirmerDemande({ rdv_id, medecin_id, lieu }, maintenant = new Date()) {
  const rdv = await chargerRdv(rdv_id);
  controlerDemandeMedecin(rdv, medecin_id, maintenant);

  let lieuRdv = null;
  if (rdv.type_rdv === "physique") {
    const saisie = normaliserLieu(lieu);
    if (saisie.erreur) throw new ErreurDemande(saisie.erreur.message, saisie.erreur.status, saisie.erreur.code);
    lieuRdv = saisie.lieu;
  }
  const delai = delaiPaiementHeures(rdv.date_creneau, maintenant);

  const { count } = await prisma.rendezVous.updateMany({
    where: { rdv_id, statut: "cree", confirme_medecin_le: null },
    data: {
      confirme_medecin_le: maintenant,
      delai_confirmation_heures: delai,
      ...(lieuRdv ? { lieu_rdv: lieuRdv, accepte_le: maintenant } : {}),
    },
  });
  if (count !== 1) throw new ErreurDemande("Cette demande n'attend plus votre réponse.", 409, "DEMANDE_TRAITEE");

  const misAJour = await chargerRdv(rdv_id);
  const echeance = echeanceDemandeMedecin(misAJour);
  const { fuseau, iso2, variables } = contexte(misAJour);
  const patient = misAJour.patient.utilisateur;
  const lien = lienPaiementRdv(rdv_id);
  await notifier({
    utilisateur_id: patient.utilisateur_id,
    type: "rdv_demande_confirmee",
    rdv_id,
    titre: "Rendez-vous confirmé : à payer",
    message: `Le Dr ${variables.medecin} a confirmé votre rendez-vous. Payez avant l'échéance pour le garder.`,
    donnees: {
      date_creneau: misAJour.date_creneau.toISOString(),
      echeance_paiement: echeance.toISOString(),
      ...(lieuRdv ? { lieu_rdv: lieuRdv } : {}),
      lien: `/rdv/${rdv_id}/paiement`,
    },
    cle: `rdv_demande_confirmee:${rdv_id}`,
  });
  const whatsapp = await envoyerWhatsapp(patient, "rdv_demande_confirmee", {
    ...variables,
    lieu: lieuRdv ? `, ${lieuRdv}` : (misAJour.type_rdv === "teleconsultation" ? " (téléconsultation)" : ""),
    echeance: dateLisible(echeance, fuseau),
    lien,
  }, `rdv_demande_confirmee:${rdv_id}`, iso2);

  return { rdv: misAJour, echeance_paiement: echeance, delai_paiement_heures: delai, lien, whatsapp_statut: whatsapp?.statut ?? null };
}

/* -------------------------------------------------------------------
 * 4. Refus, ou silence du médecin
 * ------------------------------------------------------------------- */

/** Patient prévenu (cloche + WhatsApp) avec un lien vers d'autres médecins. */
export async function informerPatientRefus(rdv_id, { silence = false } = {}) {
  const rdv = await chargerRdv(rdv_id);
  if (!rdv) return;
  const { iso2, variables } = contexte(rdv);
  const patient = rdv.patient.utilisateur;
  const lien = lienAutresMedecins(rdv.medecin);
  await notifier({
    utilisateur_id: patient.utilisateur_id,
    type: "rdv_demande_refusee",
    rdv_id,
    titre: silence ? "Le médecin n'a pas répondu" : "Demande de rendez-vous refusée",
    message: `Le Dr ${variables.medecin} n'a pas pu confirmer votre demande. Choisissez un autre médecin ${variables.specialite}.`.trim(),
    donnees: {
      date_creneau: rdv.date_creneau.toISOString(),
      lien: lien.replace(urlSite(), ""),
    },
    cle: `rdv_demande_refusee:${rdv_id}`,
  });
  await envoyerWhatsapp(patient, "rdv_demande_refusee", { ...variables, lien }, `rdv_demande_refusee:${rdv_id}`, iso2);
}

/** Le médecin refuse : RDV annulé, créneau libéré, patient prévenu. */
export async function refuserDemande({ rdv_id, medecin_id, commentaire = null }, maintenant = new Date()) {
  const rdv = await chargerRdv(rdv_id);
  controlerDemandeMedecin(rdv, medecin_id, maintenant);
  const texte = typeof commentaire === "string" ? commentaire.trim().slice(0, 500) : "";

  const annule = await prisma.$transaction(async (tx) => {
    const { count } = await tx.rendezVous.updateMany({
      where: { rdv_id, statut: "cree", confirme_medecin_le: null },
      data: {
        statut: "annule",
        motif_annulation: "professionnel_indisponible",
        commentaire_annulation: texte || "Demande refusée par le médecin.",
        date_annulation: maintenant,
        annule_par: "medecin",
      },
    });
    if (count !== 1) return false;
    await libererCreneauxDuRdv(rdv_id, tx);
    return true;
  });
  if (!annule) throw new ErreurDemande("Cette demande n'attend plus votre réponse.", 409, "DEMANDE_TRAITEE");

  await neutraliserPaiementsEnCours(rdv_id).catch(() => {});
  await informerPatientRefus(rdv_id);
  return { rdv_id };
}

/* -------------------------------------------------------------------
 * Projections
 * ------------------------------------------------------------------- */

/** Le médecin doit-il répondre à ce RDV (phase « médecin ») ? */
export function attendReponseMedecin(rdv) {
  return Boolean(rdv?.confirmation_medecin_requise && rdv.statut === "cree" && phaseDemandeMedecin(rdv) === "medecin");
}

/** Champs ajoutés à un RDV de ce parcours (patient et médecin). */
export function etatDemande(rdv) {
  if (!rdv?.confirmation_medecin_requise || rdv.statut !== "cree") return {};
  const phase = phaseDemandeMedecin(rdv);
  return {
    phase_demande: phase,
    echeance_phase: echeanceDemandeMedecin(rdv).toISOString(),
    a_confirmer: phase === "medecin",
    a_payer: phase === "paiement",
  };
}

export { LIEN_RDV_PATIENT };
