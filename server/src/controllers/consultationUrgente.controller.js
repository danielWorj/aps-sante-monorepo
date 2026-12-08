// src/controllers/consultationUrgente.controller.js
// Consultation urgente — couche HTTP. Règles métier :
// services/consultationUrgente.service.js.
//
// Visiteur non connecté : un compte patient est créé avec son nom et son
// numéro WhatsApp et un code PIN PROVISOIRE aléatoire, envoyé sur ce numéro
// (aucune session n'est ouverte ici). À la première connexion, le patient
// choisit son PIN (parcours existant « PIN provisoire »). Tant qu'il ne l'a
// pas fait, le lien de paiement reçu sur WhatsApp ouvre la session pour
// payer. Un numéro déjà inscrit comme patient : l'urgence est rattachée à ce
// compte.

import bcrypt from "bcrypt";
import crypto from "crypto";
import prisma from "../lib/prisma.js";
import { SALT_ROUNDS } from "../services/compte.service.js";
import { ErreurPin, genererPinProvisoire, normaliserTelephoneConnexion } from "../services/pin.service.js";
import { MESSAGE_CGU_REFUSEES, cguAcceptees, enregistrerAcceptationsLegales } from "../services/documentLegal.service.js";
import { emailSansAdresse } from "../utils/emailFictif.js";
import { reponseSession } from "./pin.controller.js";
import {
  ErreurUrgence,
  STATUTS_URGENCE,
  attribuerMedecin,
  autresMedecinsAdmin,
  compteursAdmin,
  consulterParJeton,
  creerConsultationUrgente,
  detailUrgenceAdmin,
  envoyerPinProvisoireUrgence,
  listerUrgencesAdmin,
  listerUrgencesPatient,
  medecinsDisponibles,
  prendreEnCharge,
  refuserProposition,
  refuserUrgence,
  renvoyerLien,
  utilisateurPourSessionParJeton,
} from "../services/consultationUrgente.service.js";

const LONGUEUR_MAX_NOM = 100;
const texte = (v) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ") : "");

function gererErreur(err, res, next) {
  if (err instanceof ErreurUrgence || err instanceof ErreurPin) {
    return res.status(err.status).json({ message: err.message, ...(err.code ? { code: err.code } : {}) });
  }
  if (err?.status === 403 && err?.name === "ErreurHorsPerimetre") {
    return res.status(403).json({ message: err.message });
  }
  return next(err);
}

/** « Marie Atangana » -> { prenom: "Marie", nom: "Atangana" } */
export function separerNomComplet(nomComplet) {
  const mots = texte(nomComplet).split(" ").filter(Boolean);
  if (!mots.length) return null;
  if (mots.length === 1) return { prenom: "", nom: mots[0] };
  return { prenom: mots[0], nom: mots.slice(1).join(" ") };
}

/**
 * Patient de la demande : compte connecté (patient), ou compte retrouvé /
 * créé à partir du nom et du numéro. Répond lui-même en cas de refus.
 * @returns {Promise<{ patient: object, compte_cree: boolean } | null>}
 */
async function patientDeLaDemande(req, res) {
  if (req.utilisateur) {
    const patient = await prisma.patient.findUnique({ where: { utilisateur_id: req.utilisateur.utilisateur_id } });
    if (!patient) {
      res.status(403).json({ message: "Réservé aux comptes patient : ouvrez votre espace patient pour signaler une urgence." });
      return null;
    }
    return { patient, compte_cree: false };
  }

  const corps = req.body ?? {};
  if (!cguAcceptees(corps)) {
    res.status(400).json({ message: MESSAGE_CGU_REFUSEES, code: "CGU_REQUISES" });
    return null;
  }
  const noms = separerNomComplet(corps.nom_complet);
  if (!noms) {
    res.status(400).json({ message: "Indiquez votre nom et prénom." });
    return null;
  }
  if (noms.prenom.length > LONGUEUR_MAX_NOM || noms.nom.length > LONGUEUR_MAX_NOM) {
    res.status(400).json({ message: "Nom trop long." });
    return null;
  }
  if (!texte(corps.telephone)) {
    res.status(400).json({ message: "Indiquez votre numéro WhatsApp." });
    return null;
  }
  const ville = await prisma.ville.findUnique({
    where: { ville_id: String(corps.ville_id || "") },
    select: { pays_id: true },
  });
  if (!ville) {
    res.status(404).json({ message: "Ville introuvable." });
    return null;
  }
  const pays_id = corps.pays_id ? String(corps.pays_id) : ville.pays_id;
  const numero = await normaliserTelephoneConnexion(texte(corps.telephone), { pays_id });

  const existant = await prisma.utilisateur.findUnique({
    where: { telephone_connexion: numero },
    include: { patient: true },
  });
  if (existant) {
    if (!existant.patient || existant.statut_compte !== "actif") {
      res.status(409).json({
        message: "Ce numéro est déjà associé à un compte : connectez-vous pour signaler votre urgence.",
        code: "COMPTE_EXISTANT",
      });
      return null;
    }
    return { patient: existant.patient, compte_cree: false };
  }

  const role = await prisma.role.findUnique({ where: { libelle: "patient" } });
  if (!role) {
    res.status(500).json({ message: "Rôle 'patient' introuvable en base. Contactez un administrateur." });
    return null;
  }
  const mot_de_passe_hash = await bcrypt.hash(crypto.randomBytes(24).toString("base64url"), SALT_ROUNDS);
  const pin = genererPinProvisoire();
  const pin_hash = await bcrypt.hash(pin, SALT_ROUNDS);
  const { utilisateur, patient } = await prisma.$transaction(async (tx) => {
    const cree = await tx.utilisateur.create({
      data: {
        nom: noms.nom,
        prenom: noms.prenom,
        email: emailSansAdresse(numero),
        telephone: `+${numero}`,
        telephone_connexion: numero,
        telephone_verifie: false,
        pin_hash,
        pin_provisoire: true,
        mot_de_passe_hash,
        role_id: role.role_id,
        pays_id,
        statut_compte: "actif",
      },
    });
    const p = await tx.patient.create({ data: { utilisateur_id: cree.utilisateur_id } });
    return { utilisateur: cree, patient: p };
  });
  await enregistrerAcceptationsLegales({ utilisateurId: utilisateur.utilisateur_id, req, contexte: "consultation_urgente" });
  // Envoyé tout de suite : même si l'urgence échoue ensuite, le patient a son PIN.
  const pays = await prisma.pays.findUnique({ where: { pays_id }, select: { code_iso2: true } });
  await envoyerPinProvisoireUrgence(utilisateur, pin, pays?.code_iso2 ?? null);
  return { patient, compte_cree: true };
}

/* ----------------------------- Public ----------------------------- */

/**
 * GET /api/consultations-urgentes/medecins?specialite_id=&ville_id=&moment=&jour=&heure=&medecin_id=
 * medecin_id : parcours ouvert depuis la fiche d'un médecin (sa disponibilité).
 */
export async function listerMedecinsDisponibles(req, res, next) {
  try {
    const { specialite_id, ville_id, moment, jour, heure, medecin_id } = req.query;
    return res.status(200).json(await medecinsDisponibles({ specialite_id, ville_id, moment, jour, heure, medecin_id }));
  } catch (err) {
    return gererErreur(err, res, next);
  }
}

/**
 * POST /api/consultations-urgentes
 * { specialite_id, ville_id, moment, jour?, heure?, medecin_id?,
 *   nom_complet?, telephone?, accepte_cgu? (visiteur) }
 */
export async function signalerUrgence(req, res, next) {
  try {
    const qui = await patientDeLaDemande(req, res);
    if (!qui) return;
    const { specialite_id, ville_id, moment, jour, heure, medecin_id } = req.body ?? {};
    const urgence = await creerConsultationUrgente(qui.patient, { specialite_id, ville_id, moment, jour, heure, medecin_id });
    return res.status(201).json({
      message: "Demande urgente transmise : l'équipe vous répond sur WhatsApp.",
      urgence,
      compte_cree: qui.compte_cree,
    });
  } catch (err) {
    if (err?.code === "P2002") {
      return res.status(409).json({ message: "Ce numéro vient d'être inscrit : réessayez dans un instant." });
    }
    return gererErreur(err, res, next);
  }
}

/** GET /api/consultations-urgentes/lien/:jeton — page du lien WhatsApp. */
export async function consulterLien(req, res, next) {
  try {
    return res.status(200).json(await consulterParJeton(req.params.jeton));
  } catch (err) {
    return gererErreur(err, res, next);
  }
}

/**
 * POST /api/consultations-urgentes/lien/:jeton/session — ouvre la session du
 * patient pour payer, tant qu'il n'a pas choisi son PIN (PIN provisoire).
 */
export async function ouvrirSessionParLien(req, res, next) {
  try {
    const utilisateur = await utilisateurPourSessionParJeton(req.params.jeton);
    return reponseSession(req, res, utilisateur, "Session ouverte.");
  } catch (err) {
    return gererErreur(err, res, next);
  }
}

/** POST /api/consultations-urgentes/lien/:jeton/refuser — refus du médecin proposé. */
export async function refuserPropositionParLien(req, res, next) {
  try {
    return res.status(200).json(await refuserProposition({ jeton: req.params.jeton }));
  } catch (err) {
    return gererErreur(err, res, next);
  }
}

/* ----------------------------- Patient ----------------------------- */

async function patientCourant(req, res) {
  const patient = await prisma.patient.findUnique({ where: { utilisateur_id: req.utilisateur.utilisateur_id } });
  if (!patient) res.status(403).json({ message: "Réservé aux comptes patient." });
  return patient;
}

/** GET /api/consultations-urgentes/mes-urgences */
export async function listerMesUrgences(req, res, next) {
  try {
    const patient = await patientCourant(req, res);
    if (!patient) return;
    return res.status(200).json({ urgences: await listerUrgencesPatient(patient) });
  } catch (err) {
    return gererErreur(err, res, next);
  }
}

/** POST /api/consultations-urgentes/:id/refuser-proposition */
export async function refuserMaProposition(req, res, next) {
  try {
    const patient = await patientCourant(req, res);
    if (!patient) return;
    return res.status(200).json(await refuserProposition({ patient, urgence_id: req.params.id }));
  } catch (err) {
    return gererErreur(err, res, next);
  }
}

/* -------------------------- Back-office --------------------------- */

/** GET /api/consultations-urgentes/admin?statut=&page=&limite= */
export async function listerPourAdmin(req, res, next) {
  try {
    const { statut, page, limite } = req.query;
    const groupes = ["a_traiter", "attente_paiement", "closes"];
    if (statut && !STATUTS_URGENCE.includes(statut) && !groupes.includes(statut)) {
      return res.status(400).json({ message: "statut invalide." });
    }
    return res.status(200).json(await listerUrgencesAdmin({ statut, page, limite }));
  } catch (err) {
    return gererErreur(err, res, next);
  }
}

/** GET /api/consultations-urgentes/admin/compteurs (sondé par la sonnerie du back-office) */
export async function compteursPourAdmin(_req, res, next) {
  try {
    return res.status(200).json(await compteursAdmin());
  } catch (err) {
    return gererErreur(err, res, next);
  }
}

/** GET /api/consultations-urgentes/admin/:id */
export async function detailPourAdmin(req, res, next) {
  try {
    return res.status(200).json(await detailUrgenceAdmin(req.params.id));
  } catch (err) {
    return gererErreur(err, res, next);
  }
}

/** GET /api/consultations-urgentes/admin/:id/medecins — autres médecins à proposer. */
export async function autresMedecinsPourAdmin(req, res, next) {
  try {
    return res.status(200).json(await autresMedecinsAdmin(req.params.id));
  } catch (err) {
    return gererErreur(err, res, next);
  }
}

/** POST /api/consultations-urgentes/admin/:id/prendre { forcer? } */
export async function prendreEnChargeAdmin(req, res, next) {
  try {
    return res.status(200).json(await prendreEnCharge(req.params.id, req.utilisateur, { forcer: Boolean(req.body?.forcer) }));
  } catch (err) {
    return gererErreur(err, res, next);
  }
}

/**
 * POST /api/consultations-urgentes/admin/:id/attribuer { medecin_id?, jour?, heure? }
 * Sans medecin_id : « Urgence acceptée » par le médecin choisi ; sinon
 * proposition d'un autre médecin.
 */
export async function attribuerAdmin(req, res, next) {
  try {
    const { medecin_id, jour, heure } = req.body ?? {};
    const r = await attribuerMedecin(req.params.id, req.utilisateur, { medecin_id, jour, heure });
    return res.status(200).json({
      message: r.urgence.statut === "proposee" ? "Médecin proposé au patient." : "Urgence acceptée : lien de paiement envoyé.",
      ...r,
    });
  } catch (err) {
    return gererErreur(err, res, next);
  }
}

/** POST /api/consultations-urgentes/admin/:id/renvoyer-lien */
export async function renvoyerLienAdmin(req, res, next) {
  try {
    return res.status(200).json({ message: "Lien renvoyé.", ...(await renvoyerLien(req.params.id, req.utilisateur)) });
  } catch (err) {
    return gererErreur(err, res, next);
  }
}

/** POST /api/consultations-urgentes/admin/:id/refuser { motif? } */
export async function refuserAdmin(req, res, next) {
  try {
    return res.status(200).json(await refuserUrgence(req.params.id, req.utilisateur, { motif: req.body?.motif }));
  } catch (err) {
    return gererErreur(err, res, next);
  }
}
