// src/controllers/inscriptionExpress.controller.js
//
// POST /api/auth/register-express — inscription patient minimale de
// l'application simplifiée (client-express) :
//   { prenom, nom, telephone, pays_id, pin, preuve_telephone?, accepte_cgu,
//     email?, date_naissance? }
//
// Différences avec POST /auth/register (inchangé) :
//   - e-mail facultatif : sans e-mail, une adresse technique non routable
//     est enregistrée (utils/emailFictif.js) ;
//   - pas de mot de passe : il est aléatoire et inconnu, la connexion se
//     fait par numéro + PIN (« Mot de passe oublié » reste possible si une
//     vraie adresse est ajoutée plus tard) ;
//   - date de naissance facultative ;
//   - la session est ouverte directement (même réponse que /auth/login-pin),
//     pour enchaîner sans détour sur la prise de rendez-vous.
// Le numéro est prouvé par code quand la vérification est active
// (donneesPinCreation), comme pour /auth/register.
//
// Variante « pin_par_whatsapp: true » (prise de RDV depuis la page Médecins
// mobile) : le visiteur ne choisit PAS de PIN. Un PIN PROVISOIRE est généré
// et envoyé sur son numéro WhatsApp (modèle « compte_pin ») ; il le changera
// à sa première connexion (parcours PIN provisoire existant). La preuve du
// numéro (vérification WhatsApp) est exigée quand la vérification est
// active, et consommée si elle est fournie (WhatsApp inversé seul).
// La réponse porte alors `pin_envoye` (le message WhatsApp est-il parti ?).

import bcrypt from "bcrypt";
import crypto from "crypto";
import prisma from "../lib/prisma.js";
import { EMAIL_REGEX, normaliserEmail, SALT_ROUNDS } from "../services/compte.service.js";
import { donneesPinCreation, exigerPreuve, genererPinProvisoire, verificationTelephoneActive } from "../services/pin.service.js";
import { envoyerPinCompteWhatsapp } from "../services/pinWhatsapp.service.js";
import { faireConfianceAppareilRequete } from "../services/appareilConfiance.service.js";
import { MESSAGE_CGU_REFUSEES, cguRefusees, enregistrerAcceptationsLegales } from "../services/documentLegal.service.js";
import { emailSansAdresse } from "../utils/emailFictif.js";
import { repondreErreurPin, reponseSession } from "./pin.controller.js";

const LONGUEUR_MAX_NOM = 100;

const texte = (v) => (typeof v === "string" ? v.trim() : "");

export async function inscrireExpress(req, res, next) {
  try {
    const corps = req.body ?? {};
    const prenom = texte(corps.prenom);
    const nom = texte(corps.nom);
    const telephone = texte(corps.telephone);
    const { pays_id, pin, preuve_telephone } = corps;
    const pinParWhatsapp = corps.pin_par_whatsapp === true || corps.pin_par_whatsapp === "true";

    if (cguRefusees(corps)) {
      return res.status(400).json({ message: MESSAGE_CGU_REFUSEES });
    }
    if (!prenom || !nom) {
      return res.status(400).json({ message: "Indiquez votre prénom et votre nom." });
    }
    if (prenom.length > LONGUEUR_MAX_NOM || nom.length > LONGUEUR_MAX_NOM) {
      return res.status(400).json({ message: "Prénom ou nom trop long." });
    }
    if (!telephone) {
      return res.status(400).json({ message: "Indiquez votre numéro de téléphone." });
    }
    if (!pays_id) {
      return res.status(400).json({ message: "Choisissez votre pays." });
    }
    if (!pinParWhatsapp && (pin === undefined || pin === null || pin === "")) {
      return res.status(400).json({ message: "Choisissez un code PIN à 6 chiffres." });
    }

    let dateNaissance = null;
    if (corps.date_naissance) {
      dateNaissance = new Date(corps.date_naissance);
      if (Number.isNaN(dateNaissance.getTime()) || dateNaissance > new Date()) {
        return res.status(400).json({ message: "Date de naissance invalide." });
      }
    }

    const pays = await prisma.pays.findUnique({ where: { pays_id: String(pays_id) } });
    if (!pays) return res.status(400).json({ message: "Pays introuvable." });

    const roleRecord = await prisma.role.findUnique({ where: { libelle: "patient" } });
    if (!roleRecord) {
      return res.status(500).json({ message: "Rôle 'patient' introuvable en base. Contactez un administrateur." });
    }

    // Numéro normalisé, libre, prouvé si la vérification est active ; PIN contrôlé.
    // PIN par WhatsApp : PIN provisoire généré, preuve du numéro gérée ici
    // (donneesPinCreation ne l'exige pas pour un PIN provisoire).
    const pinProvisoire = pinParWhatsapp ? genererPinProvisoire() : null;
    const donneesPin = await donneesPinCreation({
      telephone, pays_id: pays.pays_id, pin: pinProvisoire ?? String(pin), provisoire: pinParWhatsapp,
      date_naissance: dateNaissance, preuve_telephone,
    });
    if (pinParWhatsapp && (preuve_telephone || verificationTelephoneActive())) {
      await exigerPreuve(preuve_telephone, "inscription", donneesPin.telephone_connexion);
      donneesPin.telephone_verifie = true;
    }

    let email;
    if (texte(corps.email)) {
      email = normaliserEmail(corps.email);
      if (!EMAIL_REGEX.test(email)) return res.status(400).json({ message: "Adresse e-mail invalide." });
      const pris = await prisma.utilisateur.findUnique({ where: { email } });
      if (pris) return res.status(409).json({ message: "Cette adresse e-mail est déjà utilisée." });
    } else {
      email = emailSansAdresse(donneesPin.telephone_connexion);
    }

    const mot_de_passe_hash = await bcrypt.hash(crypto.randomBytes(24).toString("base64url"), SALT_ROUNDS);

    const utilisateur = await prisma.$transaction(async (tx) => {
      const cree = await tx.utilisateur.create({
        data: {
          nom,
          prenom,
          email,
          telephone: `+${donneesPin.telephone_connexion}`,
          mot_de_passe_hash,
          role_id: roleRecord.role_id,
          pays_id: pays.pays_id,
          statut_compte: "actif",
          ...donneesPin,
        },
        include: { role: true },
      });
      await tx.patient.create({
        data: { utilisateur_id: cree.utilisateur_id, date_naissance: dateNaissance },
      });
      return cree;
    });

    await enregistrerAcceptationsLegales({
      utilisateurId: utilisateur.utilisateur_id, req, contexte: "inscription_patient",
    });
    // Compte créé sur cet appareil : il est de confiance d'emblée.
    await faireConfianceAppareilRequete(req, res, utilisateur.utilisateur_id, "inscription");

    if (pinParWhatsapp) {
      const envoi = await envoyerPinCompteWhatsapp(utilisateur, pinProvisoire, pays.code_iso2 ?? null);
      const pinEnvoye = envoi?.statut === "envoye" || envoi?.statut === "en_attente";
      return reponseSession(req, res, utilisateur,
        pinEnvoye ? "Compte créé : votre code PIN vous est envoyé sur WhatsApp." : "Compte créé.",
        { pinVerifie: true, extra: { pin_envoye: pinEnvoye } });
    }

    return reponseSession(req, res, utilisateur, "Compte créé.", { pinVerifie: true });
  } catch (err) {
    // Course entre deux inscriptions sur le même numéro ou e-mail.
    if (err?.code === "P2002") {
      return res.status(409).json({ message: "Ce numéro ou cet e-mail a déjà un compte. Connectez-vous." });
    }
    return repondreErreurPin(err, res, next);
  }
}
