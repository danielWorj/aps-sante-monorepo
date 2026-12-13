// src/controllers/demandeRdvExpress.controller.js
//
// Page /medecin de client-express (décisions du 13/12/2026) :
//
// POST /api/auth/demande-rdv-express
//   { prenom, nom, telephone, pays_id, accepte_cgu, medecin_id, type_rdv,
//     creneau_id, motif? }
//   Sans session : le compte patient est trouvé par son numéro, ou créé SANS
//   code PIN (connexion par OTP) ; la demande de RDV est créée (créneau
//   réservé, médecin PAS encore prévenu) ; un code OTP part sur WhatsApp.
//   Aucune session n'est ouverte : il faut le code (POST /auth/otp/connexion).
//   La demande expire si l'OTP n'est pas validé sous 30 min.
//
// POST /api/auth/otp/connexion   { telephone, pays_iso2?, code }
//   Code OTP (objet « connexion ») -> session persistante sur l'espace
//   patient. Les demandes en attente d'OTP de ce patient sont transmises à
//   leur médecin (4 h pour répondre).
//
// Renvoyer le code : POST /api/verification-telephone/envoyer
//   { telephone, objet: "connexion", canal: "whatsapp" } (route existante).

import bcrypt from "bcrypt";
import crypto from "crypto";
import prisma from "../lib/prisma.js";
import { SALT_ROUNDS } from "../services/compte.service.js";
import { normaliserTelephoneConnexion } from "../services/pin.service.js";
import { listerEspaces } from "../services/espaces.service.js";
import { faireConfianceAppareilRequete } from "../services/appareilConfiance.service.js";
import { MESSAGE_CGU_REFUSEES, cguRefusees, enregistrerAcceptationsLegales } from "../services/documentLegal.service.js";
import {
  consommerPreuveTelephone,
  demanderCodeVerification,
  verifierCodeVerification,
} from "../services/verificationTelephone.service.js";
import {
  MAX_DEMANDES_NON_VERIFIEES,
  compterDemandesNonVerifiees,
  validerIdentiteDemandes,
} from "../services/demandeRdvMedecin.service.js";
import { emailSansAdresse } from "../utils/emailFictif.js";
import { creerRendezVous } from "./rendezVous.controller.js";
import { repondreErreurPin, reponseSession } from "./pin.controller.js";

const LONGUEUR_MAX_NOM = 100;
const OBJET_OTP = "connexion";
const texte = (v) => (typeof v === "string" ? v.trim() : "");

/** Envoie le code OTP sur WhatsApp ; jamais d'exception (le client peut renvoyer). */
async function envoyerOtp(numero, adresse_ip) {
  try {
    const r = await demanderCodeVerification({ telephone: `+${numero}`, objet: OBJET_OTP, canal: "whatsapp", adresse_ip });
    return { envoye: true, telephone_masque: r.telephone_masque, delai_renvoi_s: r.delai_renvoi_s, expire_le: r.expire_le };
  } catch (err) {
    return { envoye: false, message: err.message, code: err.code ?? null, attente_s: err.attente_s ?? null };
  }
}

/** Compte patient du numéro : existant, ou créé sans PIN. */
async function comptePatient(req, { prenom, nom, numero, pays }) {
  const existant = await prisma.utilisateur.findUnique({
    where: { telephone_connexion: numero },
    select: { utilisateur_id: true, statut_compte: true, patient: { select: { patient_id: true } } },
  });
  if (existant) {
    if (existant.statut_compte !== "actif") {
      return { erreur: { status: 403, message: "Ce compte n'est pas actif : contactez le support." } };
    }
    if (!existant.patient) {
      return { erreur: { status: 409, code: "COMPTE_NON_PATIENT", message: "Ce numéro est lié à un compte professionnel : connectez-vous avec un compte patient." } };
    }
    return { utilisateur_id: existant.utilisateur_id, patient_id: existant.patient.patient_id, nouveau: false };
  }

  const role = await prisma.role.findUnique({ where: { libelle: "patient" } });
  if (!role) throw new Error("Rôle 'patient' introuvable en base.");
  // Pas de PIN : la connexion se fait par OTP ; mot de passe aléatoire inconnu.
  const mot_de_passe_hash = await bcrypt.hash(crypto.randomBytes(24).toString("base64url"), SALT_ROUNDS);
  const cree = await prisma.$transaction(async (tx) => {
    const u = await tx.utilisateur.create({
      data: {
        nom,
        prenom,
        email: emailSansAdresse(numero),
        telephone: `+${numero}`,
        telephone_connexion: numero,
        telephone_verifie: false,
        mot_de_passe_hash,
        role_id: role.role_id,
        pays_id: pays.pays_id,
        statut_compte: "actif",
      },
    });
    const p = await tx.patient.create({ data: { utilisateur_id: u.utilisateur_id } });
    return { utilisateur_id: u.utilisateur_id, patient_id: p.patient_id };
  });
  await enregistrerAcceptationsLegales({ utilisateurId: cree.utilisateur_id, req, contexte: "inscription_patient" });
  return { ...cree, nouveau: true };
}

export async function demanderRdvExpress(req, res, next) {
  try {
    const corps = req.body ?? {};
    const prenom = texte(corps.prenom);
    const nom = texte(corps.nom);
    if (!prenom || !nom) return res.status(400).json({ message: "Indiquez votre prénom et votre nom." });
    if (prenom.length > LONGUEUR_MAX_NOM || nom.length > LONGUEUR_MAX_NOM) {
      return res.status(400).json({ message: "Prénom ou nom trop long." });
    }
    if (!texte(corps.telephone)) return res.status(400).json({ message: "Indiquez votre numéro WhatsApp." });
    if (!corps.pays_id) return res.status(400).json({ message: "Choisissez votre pays." });
    if (!corps.medecin_id || !corps.type_rdv || !corps.creneau_id) {
      return res.status(400).json({ message: "Choisissez un médecin et un créneau." });
    }

    const pays = await prisma.pays.findUnique({ where: { pays_id: String(corps.pays_id) } });
    if (!pays) return res.status(400).json({ message: "Pays introuvable." });
    const numero = await normaliserTelephoneConnexion(corps.telephone, { pays_id: pays.pays_id });

    const existe = await prisma.utilisateur.findUnique({ where: { telephone_connexion: numero }, select: { utilisateur_id: true } });
    if (!existe && cguRefusees(corps)) return res.status(400).json({ message: MESSAGE_CGU_REFUSEES });

    const compte = await comptePatient(req, { prenom, nom, numero, pays });
    if (compte.erreur) {
      const { status, message, code } = compte.erreur;
      return res.status(status).json({ message, ...(code ? { code } : {}) });
    }
    if ((await compterDemandesNonVerifiees(compte.patient_id)) >= MAX_DEMANDES_NON_VERIFIEES) {
      return res.status(429).json({
        code: "TROP_DE_DEMANDES",
        message: "Vous avez déjà des demandes en attente de votre code WhatsApp : saisissez-le d'abord.",
      });
    }

    // Création de la demande par le contrôleur commun (mêmes contrôles :
    // médecin, téléconsultation, abonnement, créneau libre).
    req.utilisateur = { utilisateur_id: compte.utilisateur_id };
    req.body = {
      medecin_id: corps.medecin_id,
      type_rdv: corps.type_rdv,
      creneau_id: corps.creneau_id,
      ...(corps.motif ? { motif: corps.motif } : {}),
    };
    req.demandeExpress = {
      apresCreation: async () => ({
        compte_cree: compte.nouveau,
        telephone: `+${numero}`,
        otp: await envoyerOtp(numero, req.ip ?? null),
      }),
    };
    return creerRendezVous(req, res, next);
  } catch (err) {
    return repondreErreurPin(err, res, next);
  }
}

export async function connecterParOtp(req, res, next) {
  try {
    const { telephone, pays_iso2, code } = req.body ?? {};
    const verifie = await verifierCodeVerification({ telephone, pays_iso2, objet: OBJET_OTP, code });
    await consommerPreuveTelephone({ preuve: verifie.preuve, objet: OBJET_OTP });

    const utilisateur = await prisma.utilisateur.findUnique({
      where: { telephone_connexion: verifie.telephone },
      include: { role: true, patient: { select: { patient_id: true } } },
    });
    if (!utilisateur) {
      return res.status(404).json({ code: "COMPTE_INTROUVABLE", message: "Aucun compte avec ce numéro : faites d'abord une demande de rendez-vous." });
    }
    if (utilisateur.statut_compte !== "actif") {
      return res.status(403).json({ message: "Ce compte n'est pas actif : contactez le support." });
    }
    if (!utilisateur.telephone_verifie) {
      await prisma.utilisateur.update({ where: { utilisateur_id: utilisateur.utilisateur_id }, data: { telephone_verifie: true } });
    }

    // Les demandes en attente du code partent chez leur médecin.
    const transmises = utilisateur.patient ? await validerIdentiteDemandes(utilisateur.patient.patient_id) : [];

    await faireConfianceAppareilRequete(req, res, utilisateur.utilisateur_id, "otp");
    const espacePatient = (await listerEspaces(utilisateur.utilisateur_id)).find((e) => e.type === "patient");
    return reponseSession(req, res, utilisateur, "Connexion réussie.", {
      ...(espacePatient ? { espace: espacePatient } : {}),
      extra: { demandes_transmises: transmises },
    });
  } catch (err) {
    return repondreErreurPin(err, res, next);
  }
}
