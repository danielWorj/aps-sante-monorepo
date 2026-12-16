// src/services/verificationTelephone.service.js
// Vérification de numéro de téléphone par code à usage unique (OTP), par
// SMS (Twilio) ou WhatsApp (modèle d'authentification Meta).
//
// Parcours :
//   1. demanderCodeVerification  -> un code de 6 chiffres est envoyé ;
//   2. verifierCodeVerification  -> le code saisi est contrôlé ; en cas de
//      succès on rend une `preuve` (identifiant opaque) ;
//   3. consommerPreuveTelephone  -> appelé par le service métier
//      (inscription, réinitialisation…) pour s'assurer, UNE seule fois,
//      que le numéro a bien été vérifié pour cet objet.
//
// Protections :
//   - le code n'est jamais stocké en clair (HMAC lié au numéro et à l'objet),
//     ni dans le journal des SMS / WhatsApp (masqué) ;
//   - nouveau code : délai minimal entre deux demandes, plafond par numéro
//     sur 24 h et par adresse IP sur 1 h ; un nouveau code annule le précédent ;
//   - nombre d'essais limité par code ; expiration courte ;
//   - pays autorisés (SMS_PAYS_AUTORISES) : voir sms.service.js.
//
// Paramètres (variables d'environnement, valeurs par défaut entre parenthèses) :
//   VERIFICATION_CODE_SECRET (éphémère)       clé HMAC des codes — à fixer en production
//   VERIFICATION_CODE_LONGUEUR (6)            VERIFICATION_CODE_VALIDITE_MIN (10)
//   VERIFICATION_TENTATIVES_MAX (5)           VERIFICATION_DELAI_RENVOI_S (60)
//   VERIFICATION_MAX_PAR_NUMERO_JOUR (5)      VERIFICATION_MAX_PAR_IP_HEURE (10)
//   VERIFICATION_PREUVE_VALIDITE_MIN (30)     WHATSAPP_MODELE_CODE_VERIFICATION (code_verification)
//   WHATSAPP_INVERSE_ACTIF (false)            vérification inversée proposée
//
// Vérification INVERSÉE (canal « whatsapp_inverse », gratuite) : aucun
// message n'est envoyé ; l'application affiche le code et un bouton qui
// ouvre WhatsApp avec le message prêt ; l'utilisateur l'ENVOIE à notre
// numéro. Le webhook Meta (whatsappWebhook.controller.js) reçoit le message :
// l'expéditeur (numéro WhatsApp) + le code prouvent la possession du numéro.
// L'appelant sonde statutVerificationInverse() puis utilise la preuve comme
// pour un code reçu. Le code affiché ne peut PAS être saisi via
// verifierCodeVerification (sinon il suffirait de le recopier).
//
// Canal « email » (secours, 16/12/2026) : le code part à l'adresse e-mail
// DU COMPTE lié à ce numéro (utilisateur.telephone_connexion), jamais à une
// adresse saisie par le demandeur. Il ne prouve donc pas la possession du
// numéro mais celle de la boîte du compte : réservé aux objets où le
// compte existe déjà (connexion, code PIN / mot de passe oublié). Comptes
// sans vraie adresse (domaine .invalid) ou suspendus : refusé.

import crypto from "node:crypto";
import prisma from "../lib/prisma.js";
import { normaliserNumeroInternational } from "../lib/telephone.js";
import { destinationSmsAutorisee, envoyerSms, ErreurSms } from "./sms.service.js";
import { envoyerWhatsapp } from "./whatsapp.service.js";
import { obtenirNumeroWhatsappActif } from "./numeroWhatsapp.service.js";
import { NOM_MARQUE } from "../lib/marque.js";
import { adresseEmailValide, construireEmailHtml, envoyerEmail } from "./email.service.js";

export { ErreurSms };

const nombre = (nom, defaut) => {
  const v = Number(process.env[nom]);
  return Number.isFinite(v) && v > 0 ? v : defaut;
};

const LONGUEUR = Math.min(Math.max(nombre("VERIFICATION_CODE_LONGUEUR", 6), 4), 8);
const VALIDITE_MIN = nombre("VERIFICATION_CODE_VALIDITE_MIN", 10);
const TENTATIVES_MAX = nombre("VERIFICATION_TENTATIVES_MAX", 5);
const DELAI_RENVOI_S = nombre("VERIFICATION_DELAI_RENVOI_S", 60);
const MAX_PAR_NUMERO_JOUR = nombre("VERIFICATION_MAX_PAR_NUMERO_JOUR", 5);
const MAX_PAR_IP_HEURE = nombre("VERIFICATION_MAX_PAR_IP_HEURE", 10);
const PREUVE_VALIDITE_MIN = nombre("VERIFICATION_PREUVE_VALIDITE_MIN", 30);
const CONSERVATION_JOURS = 30;

export const OBJETS_VERIFICATION = ["inscription", "connexion", "reinitialisation_mot_de_passe", "changement_telephone"];
export const CANAUX_VERIFICATION = ["sms", "whatsapp", "whatsapp_inverse", "email"];
/** Objets pour lesquels le code peut partir à l'e-mail du compte (canal de secours). */
export const OBJETS_EMAIL = ["connexion", "reinitialisation_mot_de_passe"];

/** « a•••e@gmail.com » : adresse reconnaissable sans être lisible en entier. */
export function masquerEmail(email) {
  const [local, domaine] = String(email).split("@");
  if (!domaine) return "•••";
  const visible = local.length <= 2 ? local.slice(0, 1) : `${local[0]}${"•".repeat(Math.min(local.length - 2, 5))}${local.slice(-1)}`;
  return `${visible}@${domaine}`;
}

/** Adresse e-mail réelle du compte lié à ce numéro, ou null. */
async function emailDuCompte(numero) {
  const u = await prisma.utilisateur.findUnique({
    where: { telephone_connexion: numero },
    select: { utilisateur_id: true, email: true, statut_compte: true },
  });
  if (!u || u.statut_compte === "suspendu" || !adresseEmailValide(u.email)) return null;
  return { utilisateur_id: u.utilisateur_id, email: u.email.trim() };
}

/**
 * Vérification inversée disponible : activée (WHATSAPP_INVERSE_ACTIF=true)
 * et un numéro WhatsApp actif est configuré au back-office.
 */
export async function whatsappInverseActif() {
  if (String(process.env.WHATSAPP_INVERSE_ACTIF ?? "").trim().toLowerCase() !== "true") return false;
  return Boolean(await obtenirNumeroWhatsappActif().catch(() => null));
}

/** Message que l'utilisateur envoie à notre numéro. */
function texteInverse(code) {
  return `Code ${NOM_MARQUE} : ${code}`;
}

// Secret éphémère sans configuration : les codes en cours deviennent
// invalides à chaque redémarrage (l'utilisateur en redemande un), rien de plus.
const SECRET = process.env.VERIFICATION_CODE_SECRET || crypto.randomBytes(32).toString("hex");
if (!process.env.VERIFICATION_CODE_SECRET && process.env.NODE_ENV === "production") {
  console.warn("[verification] VERIFICATION_CODE_SECRET absent : secret éphémère, les codes en cours sont perdus à chaque redémarrage.");
}

const hacher = (telephone, objet, code) =>
  crypto.createHmac("sha256", SECRET).update(`${telephone}:${objet}:${code}`).digest("hex");

const egaux = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

function genererCode() {
  return String(crypto.randomInt(0, 10 ** LONGUEUR)).padStart(LONGUEUR, "0");
}

/** « +2376••••••42 » : numéro reconnaissable sans être lisible en entier. */
export function masquerTelephone(numero) {
  const s = String(numero);
  return `+${s.slice(0, 4)}${"•".repeat(Math.max(s.length - 6, 0))}${s.slice(-2)}`;
}

function normaliser(telephone, pays_iso2) {
  const numero = normaliserNumeroInternational(telephone, pays_iso2);
  if (!numero) throw new ErreurSms("Numéro de téléphone invalide.", 400, "TELEPHONE_INVALIDE");
  return numero;
}

function controlerObjet(objet) {
  if (!OBJETS_VERIFICATION.includes(objet)) {
    throw new ErreurSms(`objet invalide (${OBJETS_VERIFICATION.join(", ")}).`, 400, "OBJET_INVALIDE");
  }
}

function texteCode(code) {
  return `${code} est votre code de vérification ${NOM_MARQUE}. Il expire dans ${VALIDITE_MIN} min. Ne le communiquez à personne.`;
}

/** Envoie le code ; rend { message_sms_id?, envoye } sans jamais lever sur un échec d'envoi. */
async function envoyerCode({ canal, numero, code, compte = null }) {
  // Développement sans WhatsApp ni SMS configuré : code écrit dans la console
  // (VERIFICATION_CODE_CONSOLE=true ; jamais en production).
  if (String(process.env.VERIFICATION_CODE_CONSOLE ?? "").trim().toLowerCase() === "true" && process.env.NODE_ENV !== "production") {
    console.info(`[verification] (VERIFICATION_CODE_CONSOLE, non envoyé) ${canal} +${numero} : code ${code}`);
    return { envoye: true };
  }
  if (canal === "email") return envoyerCodeEmail({ compte, code });
  if (canal === "sms") {
    const r = await envoyerSms({
      destinataire: `+${numero}`,
      texte: texteCode(code),
      texte_journal: texteCode("•".repeat(LONGUEUR)),
      origine: "code_verification",
    });
    return { message_sms_id: r.message_sms_id, envoye: r.statut !== "echec" };
  }

  // WhatsApp : modèle de catégorie « Authentification » approuvé chez Meta
  // (corps {{1}} = code, bouton « Copier le code » = code).
  const r = await envoyerWhatsapp({
    destinataire: `+${numero}`,
    origine: "code_verification",
    modele: {
      nom: process.env.WHATSAPP_MODELE_CODE_VERIFICATION || "code_verification",
      langue: "fr",
      composants: [
        { type: "body", parameters: [{ type: "text", text: code }] },
        { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: code }] },
      ],
    },
  });
  // Le journal WhatsApp ne doit pas garder le code (ni le renvoyer en relance).
  await prisma.messageWhatsapp
    .update({
      where: { message_whatsapp_id: r.message_whatsapp_id },
      data: { contenu: { nom: process.env.WHATSAPP_MODELE_CODE_VERIFICATION || "code_verification", masque: true }, relancable: false },
    })
    .catch(() => {});
  return { envoye: r.statut !== "echec" };
}

/** Contenu de l'e-mail du code (code = « •••••• » pour le journal). */
function contenuEmailCode(code) {
  const sujet = `${code} est votre code ${NOM_MARQUE}`;
  const texte = `${texteCode(code)}\n\nSi vous n'avez rien demandé, ignorez cet e-mail : votre compte reste protégé.`;
  const html = construireEmailHtml({
    titre: "Votre code de vérification",
    preentete: `Code : ${code}`,
    salutation: "Bonjour,",
    paragraphes: [`Voici votre code de vérification ${NOM_MARQUE}. Il expire dans ${VALIDITE_MIN} minutes.`],
    details: [["Code", code]],
    apresBouton: ["Ne le communiquez à personne, même à quelqu'un qui se présente comme membre de notre équipe.",
      "Si vous n'avez rien demandé, ignorez cet e-mail : votre compte reste protégé."],
    pied: "Vous recevez cet e-mail car un code a été demandé pour votre compte.",
  });
  return { sujet, texte, html };
}

async function envoyerCodeEmail({ compte, code }) {
  const r = await envoyerEmail({
    destinataire: compte.email,
    utilisateur_id: compte.utilisateur_id,
    origine: "code_verification",
    ...contenuEmailCode(code),
  });
  // Le journal des e-mails (visible au back-office) ne garde pas le code,
  // et un code ne se renvoie pas en relance (il aura expiré).
  const masque = contenuEmailCode("•".repeat(LONGUEUR));
  await prisma.messageEmail
    .update({ where: { message_email_id: r.message_email_id }, data: { ...masque, relancable: false } })
    .catch(() => {});
  return { envoye: r.statut === "envoye" };
}

/**
 * Envoie un code de vérification au numéro.
 *
 * @param {object} p
 * @param {string} p.telephone        numéro saisi (international, ou local avec `pays_iso2`)
 * @param {string} [p.pays_iso2]      ex. "CM"
 * @param {string} p.objet            inscription | connexion | reinitialisation_mot_de_passe | changement_telephone
 * @param {"sms"|"whatsapp"|"whatsapp_inverse"|"email"} [p.canal]  email : à l'adresse du compte lié au numéro (OBJETS_EMAIL)
 * @param {string} [p.adresse_ip]
 * @returns {Promise<{ telephone_masque: string, canal: string, expire_le: Date, delai_renvoi_s: number }>}
 * @throws {ErreurSms} saisie invalide (400), trop de demandes (429), envoi impossible (502)
 */
export async function demanderCodeVerification({ telephone, pays_iso2 = null, objet, canal = "sms", adresse_ip = null } = {}) {
  controlerObjet(objet);
  if (!CANAUX_VERIFICATION.includes(canal)) throw new ErreurSms("canal invalide (sms, whatsapp, whatsapp_inverse ou email).", 400, "CANAL_INVALIDE");
  const numero = normaliser(telephone, pays_iso2);
  const inverse = canal === "whatsapp_inverse";
  let numeroWhatsapp = null;
  let compte = null;
  if (canal === "email") {
    if (!OBJETS_EMAIL.includes(objet)) {
      throw new ErreurSms("Le code ne peut pas être envoyé par e-mail ici. Choisissez WhatsApp ou le SMS.", 400, "EMAIL_NON_PROPOSE");
    }
    // Même réponse que le numéro soit inconnu ou sans adresse : pas d'indice
    // sur l'existence d'un compte.
    compte = await emailDuCompte(numero);
    if (!compte) {
      throw new ErreurSms("Aucune adresse e-mail n'est enregistrée pour ce numéro. Choisissez WhatsApp ou le SMS.", 400, "EMAIL_INDISPONIBLE");
    }
  } else if (inverse) {
    numeroWhatsapp = (await whatsappInverseActif()) ? await obtenirNumeroWhatsappActif() : null;
    if (!numeroWhatsapp) {
      throw new ErreurSms("La confirmation par WhatsApp n'est pas disponible pour le moment.", 503, "WHATSAPP_INVERSE_INACTIF");
    }
  } else if (!destinationSmsAutorisee(numero)) {
    throw new ErreurSms("La vérification n'est pas encore ouverte pour ce pays.", 400, "PAYS_NON_AUTORISE");
  }

  const maintenant = Date.now();
  const dernier = await prisma.codeVerification.findFirst({
    where: { telephone: numero, objet },
    orderBy: { date_creation: "desc" },
    select: { date_creation: true },
  });
  const ecoule = dernier ? (maintenant - dernier.date_creation.getTime()) / 1000 : Infinity;
  if (ecoule < DELAI_RENVOI_S) {
    const attente = Math.ceil(DELAI_RENVOI_S - ecoule);
    throw Object.assign(new ErreurSms(`Patientez ${attente} s avant de demander un nouveau code.`, 429, "RENVOI_TROP_TOT"), { attente_s: attente });
  }

  const [parNumero, parIp] = await Promise.all([
    prisma.codeVerification.count({ where: { telephone: numero, date_creation: { gte: new Date(maintenant - 86_400_000) } } }),
    adresse_ip
      ? prisma.codeVerification.count({ where: { adresse_ip, date_creation: { gte: new Date(maintenant - 3_600_000) } } })
      : 0,
  ]);
  if (parNumero >= MAX_PAR_NUMERO_JOUR || parIp >= MAX_PAR_IP_HEURE) {
    throw new ErreurSms("Trop de codes demandés. Réessayez plus tard.", 429, "TROP_DE_CODES");
  }

  // Un seul code valable à la fois pour ce numéro et cet objet.
  await prisma.codeVerification.updateMany({
    where: { telephone: numero, objet, verifie_le: null, expire_le: { gt: new Date(maintenant) } },
    data: { expire_le: new Date(maintenant) },
  });

  const code = genererCode();
  const expire_le = new Date(maintenant + VALIDITE_MIN * 60_000);
  const ligne = await prisma.codeVerification.create({
    data: { telephone: numero, objet, canal, code_hache: hacher(numero, objet, code), expire_le, adresse_ip },
  });

  if (inverse) {
    const texte = texteInverse(code);
    return {
      telephone_masque: masquerTelephone(numero),
      canal,
      expire_le,
      delai_renvoi_s: DELAI_RENVOI_S,
      verification_id: ligne.code_verification_id,
      code,
      numero_whatsapp: `+${numeroWhatsapp.numero}`,
      texte_a_envoyer: texte,
      lien_whatsapp: `https://wa.me/${numeroWhatsapp.numero}?text=${encodeURIComponent(texte)}`,
    };
  }

  const envoi = await envoyerCode({ canal, numero, code, compte });
  await prisma.codeVerification.update({
    where: { code_verification_id: ligne.code_verification_id },
    data: { ...(envoi.message_sms_id && { message_sms_id: envoi.message_sms_id }), ...(!envoi.envoye && { expire_le: new Date() }) },
  });
  if (!envoi.envoye) {
    throw new ErreurSms(
      canal === "sms"
        ? "Le SMS n'a pas pu être envoyé. Réessayez dans un instant ou choisissez WhatsApp."
        : canal === "email"
          ? "L'e-mail n'a pas pu être envoyé. Réessayez ou choisissez WhatsApp ou le SMS."
          : "Le message WhatsApp n'a pas pu être envoyé. Réessayez ou choisissez le SMS.",
      502,
      "ENVOI_IMPOSSIBLE"
    );
  }

  return {
    telephone_masque: masquerTelephone(numero),
    canal,
    expire_le,
    delai_renvoi_s: DELAI_RENVOI_S,
    ...(compte && { email_masque: masquerEmail(compte.email) }),
  };
}

/**
 * Contrôle le code saisi.
 * @returns {Promise<{ preuve: string, telephone: string, preuve_expire_le: Date }>}
 * @throws {ErreurSms} code expiré (400), incorrect (400), trop d'essais (429)
 */
export async function verifierCodeVerification({ telephone, pays_iso2 = null, objet, code } = {}) {
  controlerObjet(objet);
  const numero = normaliser(telephone, pays_iso2);
  const saisi = String(code ?? "").replace(/\D/g, "");
  if (saisi.length !== LONGUEUR) throw new ErreurSms(`Le code comporte ${LONGUEUR} chiffres.`, 400, "CODE_INVALIDE");

  // Un code « inversé » est affiché à l'écran : il ne se saisit pas, il
  // s'envoie par WhatsApp (sinon le recopier suffirait).
  const ligne = await prisma.codeVerification.findFirst({
    where: { telephone: numero, objet, canal: { not: "whatsapp_inverse" }, verifie_le: null, expire_le: { gt: new Date() } },
    orderBy: { date_creation: "desc" },
  });
  if (!ligne) throw new ErreurSms("Ce code a expiré. Demandez-en un nouveau.", 400, "CODE_EXPIRE");

  // Essai compté AVANT la comparaison, de façon atomique (essais parallèles).
  const essaisAvant = ligne.tentatives;
  const { count } = await prisma.codeVerification.updateMany({
    where: { code_verification_id: ligne.code_verification_id, tentatives: { lt: TENTATIVES_MAX }, verifie_le: null },
    data: { tentatives: { increment: 1 } },
  });
  if (count === 0) {
    throw new ErreurSms("Trop d'essais. Demandez un nouveau code.", 429, "TROP_DE_TENTATIVES");
  }

  if (!egaux(hacher(numero, objet, saisi), ligne.code_hache)) {
    const restants = TENTATIVES_MAX - essaisAvant - 1;
    throw Object.assign(
      new ErreurSms(restants > 0 ? `Code incorrect. ${restants} essai(s) restant(s).` : "Code incorrect. Demandez un nouveau code.", 400, "CODE_INCORRECT"),
      { tentatives_restantes: Math.max(restants, 0) }
    );
  }

  const verifie_le = new Date();
  await prisma.codeVerification.update({ where: { code_verification_id: ligne.code_verification_id }, data: { verifie_le } });
  return {
    preuve: ligne.code_verification_id,
    telephone: numero,
    preuve_expire_le: new Date(verifie_le.getTime() + PREUVE_VALIDITE_MIN * 60_000),
  };
}

/**
 * À appeler par le service métier : vérifie et CONSOMME la preuve (usage
 * unique). À faire dans la même transaction que l'opération métier si
 * possible (passer `client` = tx).
 * @returns {Promise<string>} le numéro vérifié (international sans « + »)
 * @throws {ErreurSms} preuve invalide, expirée, déjà utilisée ou pour un autre numéro (400)
 */
export async function consommerPreuveTelephone({ preuve, objet, telephone = null, pays_iso2 = null, client = prisma } = {}) {
  controlerObjet(objet);
  const invalide = new ErreurSms("La vérification du numéro a expiré. Recommencez.", 400, "PREUVE_INVALIDE");
  if (typeof preuve !== "string" || !/^[0-9a-f-]{36}$/i.test(preuve)) throw invalide;

  const ligne = await client.codeVerification.findUnique({ where: { code_verification_id: preuve } });
  if (!ligne || ligne.objet !== objet || !ligne.verifie_le) throw invalide;
  if (telephone !== null && normaliserNumeroInternational(telephone, pays_iso2) !== ligne.telephone) throw invalide;

  const { count } = await client.codeVerification.updateMany({
    where: {
      code_verification_id: preuve,
      consomme_le: null,
      verifie_le: { gte: new Date(Date.now() - PREUVE_VALIDITE_MIN * 60_000) },
    },
    data: { consomme_le: new Date() },
  });
  if (count !== 1) throw invalide;
  return ligne.telephone;
}

/**
 * Où en est une vérification inversée ? (sondage de l'application)
 * L'identifiant n'est connu que de celui qui l'a demandée.
 * @returns {Promise<{ statut: "en_attente"|"verifie"|"expiree", preuve?: string, preuve_expire_le?: Date }>}
 */
export async function statutVerificationInverse({ verification_id } = {}) {
  const ligne = typeof verification_id === "string" && /^[0-9a-f-]{36}$/i.test(verification_id)
    ? await prisma.codeVerification.findUnique({ where: { code_verification_id: verification_id } })
    : null;
  if (!ligne || ligne.canal !== "whatsapp_inverse") {
    throw new ErreurSms("Vérification introuvable.", 404, "VERIFICATION_INTROUVABLE");
  }
  if (ligne.verifie_le) {
    if (ligne.consomme_le) return { statut: "expiree" };
    const preuve_expire_le = new Date(ligne.verifie_le.getTime() + PREUVE_VALIDITE_MIN * 60_000);
    if (preuve_expire_le < new Date()) return { statut: "expiree" };
    return { statut: "verifie", preuve: ligne.code_verification_id, preuve_expire_le };
  }
  if (ligne.expire_le < new Date()) return { statut: "expiree" };
  return { statut: "en_attente", expire_le: ligne.expire_le };
}

/**
 * Message WhatsApp ENTRANT (webhook) : valide la vérification inversée en
 * attente de cet expéditeur dont le code figure dans le message.
 * @param {{ de: string, texte: string }} p  `de` = numéro WhatsApp de l'expéditeur
 * @returns {Promise<object|null>} la ligne validée, ou null
 */
export async function traiterMessageEntrantVerification({ de, texte } = {}) {
  // Meta fournit l'expéditeur au format international SANS « + ».
  const brut = String(de ?? "").trim();
  const numero = normaliserNumeroInternational(brut.startsWith("+") ? brut : `+${brut}`);
  if (!numero || typeof texte !== "string") return null;
  const candidats = [...new Set(texte.match(new RegExp(`(?<!\\d)\\d{${LONGUEUR}}(?!\\d)`, "g")) ?? [])];
  if (!candidats.length) return null;

  const enAttente = await prisma.codeVerification.findMany({
    where: { telephone: numero, canal: "whatsapp_inverse", verifie_le: null, expire_le: { gt: new Date() } },
    orderBy: { date_creation: "desc" },
    take: 5,
  });
  for (const ligne of enAttente) {
    if (ligne.tentatives >= TENTATIVES_MAX) continue;
    const trouve = candidats.some((c) => egaux(hacher(numero, ligne.objet, c), ligne.code_hache));
    if (!trouve) continue;
    const { count } = await prisma.codeVerification.updateMany({
      where: { code_verification_id: ligne.code_verification_id, verifie_le: null },
      data: { verifie_le: new Date(), tentatives: { increment: 1 } },
    });
    if (count === 1) return ligne;
  }
  // Message avec des chiffres mais aucun code valable : essai compté.
  if (enAttente.length) {
    await prisma.codeVerification.updateMany({
      where: { code_verification_id: { in: enAttente.map((l) => l.code_verification_id) } },
      data: { tentatives: { increment: 1 } },
    });
  }
  return null;
}

/** Job : supprime les codes de plus de 30 jours. */
export async function purgerCodesVerification() {
  const { count } = await prisma.codeVerification.deleteMany({
    where: { date_creation: { lt: new Date(Date.now() - CONSERVATION_JOURS * 86_400_000) } },
  });
  return count;
}
