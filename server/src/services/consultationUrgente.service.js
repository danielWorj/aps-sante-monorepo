// src/services/consultationUrgente.service.js
// CONSULTATION URGENTE — règles métier (voir le modèle ConsultationUrgente
// dans prisma/schema.prisma).
//
// 1. Le patient choisit spécialité, ville et moment (dès que possible,
//    aujourd'hui matin / après-midi / soir, demain, jour + heure précis).
// 2. On lui montre les 4 médecins les MIEUX NOTÉS de la spécialité et de la
//    ville qui ont une case d'agenda libre dans la fenêtre : note bayésienne
//    (pondérée par le nombre d'avis) ; les médecins sans avis viennent en
//    dernier recours, par disponibilité la plus proche. Moins de 4 libres :
//    on montre ceux qui le sont ; aucun : l'urgence part sans médecin.
// 3. Il choisit un médecin et envoie : l'urgence arrive au back-office du
//    pays (sonnerie). Un admin la prend en charge et appelle le médecin hors
//    application, puis :
//      - accepte (médecin choisi d'accord) ou propose un autre médecin : un
//        RDV PHYSIQUE « cree » est créé (délai de confirmation 24 h, borné par
//        l'heure du RDV), le créneau est réservé, le patient reçoit le lien
//        de paiement par WhatsApp (et dans l'application pour une proposition) ;
//      - refuse : aucun médecin, le patient est prévenu.
// 4. Paiement, facture, expiration et libération du créneau : ceux de tout
//    RDV. Le statut de l'urgence suit son RDV (payée, expirée, annulée).
//
// Tarif : tarif indicatif du médecin, sans majoration. L'admin ne voit aucun
// motif médical (il n'en est pas demandé).

import crypto from "crypto";
import prisma from "../lib/prisma.js";
import { construireUrl } from "../lib/cloudinaryService.js";
import { genererCodeConsultation } from "../lib/codeConsultation.js";
import { echeanceConfirmation } from "../lib/delaiConfirmation.js";
import { filtreMedecinsActives } from "../lib/activationMedecin.js";
import { resoudreDroitsPresenceEnLot } from "../lib/droitsPresence.js";
import { NOM_MARQUE } from "../lib/marque.js";
import { normaliserNumeroInternational } from "../lib/telephone.js";
import {
  fuseauOuDefaut,
  heureMuraleDepuisInstant,
  instantDepuisHeureMurale,
} from "../lib/fuseauHoraire.js";
import {
  ErreurCreneau,
  creneauxLibresDansFenetre,
  libererCreneauxDuRdv,
  reserverCreneau,
} from "./agendaCreneau.service.js";
import { verifierMedecinLibre } from "./offreRdv.service.js";
import { creerNotifications } from "./notification.service.js";
import { envoyerMessageModele } from "./modeleMessageWhatsapp.service.js";
import { estViolationCreneauActif, MESSAGE_CRENEAU_PRIS } from "../utils/erreursPrisma.js";

export const MOMENTS = ["asap", "matin", "aprem", "soir", "demain", "precis"];
export const STATUTS_URGENCE = ["nouvelle", "en_cours", "lien_envoye", "proposee", "payee", "refusee", "annulee", "expiree"];
// Urgence encore en cours de traitement (une seule à la fois par patient).
export const STATUTS_EN_COURS = ["nouvelle", "en_cours", "lien_envoye", "proposee"];
// RDV créé, lien de paiement envoyé.
const STATUTS_LIEN = ["lien_envoye", "proposee"];

export const NB_MEDECINS_AFFICHES = 4;
// Délai de paiement du lien (heures) : figé sur le RDV (delai_confirmation_heures).
export const DELAI_LIEN_HEURES = 24;
// Note bayésienne : poids d'un « a priori » de M avis à la note C.
const POIDS_A_PRIORI = 5;
const NOTE_A_PRIORI = 4;
// Jour + heure précis : au plus tant de jours à l'avance.
const HORIZON_PRECIS_JOURS = 14;
const LONGUEUR_MAX_MOTIF = 500;

const MS_PAR_MINUTE = 60_000;
const MS_PAR_JOUR = 86_400_000;

// Écrans des clients web ouverts au clic sur une notification (`donnees.lien`).
const LIEN_RDV_PATIENT = "/portail/patient-rdv";

const FENETRES = {
  matin: ["00:00", "12:00"],
  aprem: ["12:00", "17:00"],
  soir: ["17:00", "23:59"],
};

/** Refus métier attendu : traduit en réponse HTTP par le contrôleur. */
export class ErreurUrgence extends Error {
  constructor(message, status = 409, code = undefined) {
    super(message);
    this.name = "ErreurUrgence";
    this.status = status;
    this.code = code;
  }
}

const deux = (n) => String(n).padStart(2, "0");
const RE_JOUR = /^(\d{4})-(\d{2})-(\d{2})$/;
const RE_HEURE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** « U-0142 » */
export function numeroLisible(numero) {
  return `U-${String(numero ?? 0).padStart(4, "0")}`;
}

/** Empreinte stockée d'un jeton de lien (le jeton lui-même n'est jamais stocké). */
export function empreinteJeton(jeton) {
  return crypto.createHash("sha256").update(String(jeton)).digest("hex");
}

function urlSite() {
  return (process.env.FRONTEND_URL || "http://localhost:5173").replace(/\/+$/, "");
}

/** Lien personnel de paiement envoyé au patient. */
export function lienPaiement(jeton) {
  return `${urlSite()}/urgence/${jeton}`;
}

/* -------------------------------------------------------------------
 * Fenêtre horaire et classement
 * ------------------------------------------------------------------- */

function jourMural(instant, fuseau, decalageJours = 0) {
  const m = heureMuraleDepuisInstant(new Date(instant.getTime() + decalageJours * MS_PAR_JOUR), fuseau);
  return `${m.annee}-${deux(m.mois)}-${deux(m.jour)}`;
}

/**
 * Fenêtre de recherche (heure murale du pays de la ville) pour un moment :
 * { date: AAAA-MM-JJ, de: HH:MM, a: HH:MM (exclu), debut: Date }.
 * `debut` est l'instant retenu quand aucun médecin n'est choisi.
 * @throws {ErreurUrgence} 400 moment, jour ou heure invalides
 */
export function fenetreDuMoment(moment, { jour, heure } = {}, fuseau, maintenant = new Date()) {
  if (!MOMENTS.includes(moment)) {
    throw new ErreurUrgence(`moment invalide. Valeurs acceptées : ${MOMENTS.join(", ")}.`, 400);
  }
  const aujourdHui = jourMural(maintenant, fuseau);
  const instantDe = (date, hhmm) => {
    const [a, m, j] = date.split("-").map(Number);
    const [h, mi] = hhmm.split(":").map(Number);
    return instantDepuisHeureMurale({ annee: a, mois: m, jour: j, heures: h, minutes: mi }, fuseau);
  };
  const auPlusTot = (d) => (d.getTime() < maintenant.getTime() ? new Date(maintenant) : d);

  if (moment === "asap") {
    return { date: aujourdHui, de: "00:00", a: "23:59", debut: new Date(maintenant) };
  }
  if (FENETRES[moment]) {
    const [de, a] = FENETRES[moment];
    if (instantDe(aujourdHui, a).getTime() <= maintenant.getTime()) {
      throw new ErreurUrgence("Ce moment de la journée est déjà passé : choisissez un autre moment.", 400, "MOMENT_PASSE");
    }
    return { date: aujourdHui, de, a, debut: auPlusTot(instantDe(aujourdHui, de)) };
  }
  if (moment === "demain") {
    const date = jourMural(maintenant, fuseau, 1);
    return { date, de: "00:00", a: "23:59", debut: instantDe(date, "08:00") };
  }
  // precis
  const j = typeof jour === "string" ? RE_JOUR.exec(jour) : null;
  const h = typeof heure === "string" ? RE_HEURE.exec(heure) : null;
  if (!j || !h) throw new ErreurUrgence("jour (AAAA-MM-JJ) et heure (HH:mm) requis pour un moment précis.", 400);
  const debut = instantDe(jour, heure);
  if (debut.getTime() <= maintenant.getTime()) {
    throw new ErreurUrgence("Cette heure est déjà passée : choisissez une heure à venir.", 400, "MOMENT_PASSE");
  }
  if (debut.getTime() > maintenant.getTime() + HORIZON_PRECIS_JOURS * MS_PAR_JOUR) {
    throw new ErreurUrgence(`Choisissez un jour dans les ${HORIZON_PRECIS_JOURS} prochains jours.`, 400);
  }
  // Une heure à partir de l'heure choisie (sans déborder sur le lendemain).
  const minutes = Number(h[1]) * 60 + Number(h[2]) + 60;
  const a = minutes >= 24 * 60 ? "23:59" : `${deux(Math.floor(minutes / 60))}:${deux(minutes % 60)}`;
  return { date: jour, de: heure, a, debut };
}

/** Note pondérée par le nombre d'avis (moyenne bayésienne), ou null sans avis. */
export function noteBayesienne(moyenne, nombre) {
  const n = Number(nombre) || 0;
  if (n <= 0 || moyenne === null || moyenne === undefined) return null;
  return (n * Number(moyenne) + POIDS_A_PRIORI * NOTE_A_PRIORI) / (n + POIDS_A_PRIORI);
}

/**
 * Classe les candidats (médecin + créneau libre) : notés d'abord (note
 * bayésienne décroissante, puis créneau le plus proche), sans avis ensuite
 * (créneau le plus proche). Garde les `limite` premiers.
 */
export function classerMedecins(candidats, limite = NB_MEDECINS_AFFICHES) {
  const debut = (c) => Date.parse(c.creneau?.debut) || Infinity;
  return [...candidats]
    .map((c) => ({ c, note: noteBayesienne(c.note_moyenne, c.nombre_avis) }))
    .sort((x, y) => {
      if ((x.note === null) !== (y.note === null)) return x.note === null ? 1 : -1;
      if (x.note !== null && y.note !== x.note) return y.note - x.note;
      return debut(x.c) - debut(y.c);
    })
    .slice(0, limite)
    .map(({ c }) => c);
}

/* -------------------------------------------------------------------
 * Projections
 * ------------------------------------------------------------------- */

const SELECTION_MEDECIN = {
  medecin_id: true,
  utilisateur_id: true,
  specialite_id: true,
  pays_exercice_id: true,
  ville_exercice_id: true,
  tarif_indicatif: true,
  photo_url: true,
  note_moyenne: true,
  nombre_avis: true,
  statut_ordre: true,
  utilisateur: { select: { nom: true, prenom: true, telephone: true } },
  specialite: { select: { specialite_id: true, nom: true } },
  ville_exercice: { select: { ville_id: true, nom: true } },
  pays_exercice: { select: { fuseau_horaire: true, code_iso2: true, devise: { select: { libelle: true } } } },
};

function photo(nom) {
  if (!nom) return null;
  try {
    return construireUrl(nom);
  } catch {
    return null;
  }
}

/** « Dr Prénom Nom » */
export function nomMedecin(m) {
  const u = m?.utilisateur;
  const nom = [u?.prenom, u?.nom].filter(Boolean).join(" ").trim();
  return nom ? `Dr ${nom}` : "Le médecin";
}

/** Fiche publique d'un médecin proposé (jamais son téléphone). */
function medecinPublic(m, creneau = null) {
  if (!m) return null;
  return {
    medecin_id: m.medecin_id,
    nom: m.utilisateur?.nom ?? "",
    prenom: m.utilisateur?.prenom ?? "",
    nom_complet: nomMedecin(m),
    photo_url: photo(m.photo_url),
    specialite: m.specialite ?? null,
    ville: m.ville_exercice ?? null,
    tarif_indicatif: m.tarif_indicatif === null || m.tarif_indicatif === undefined ? null : Number(m.tarif_indicatif),
    devise: m.pays_exercice?.devise?.libelle ?? null,
    note_moyenne: m.note_moyenne === null || m.note_moyenne === undefined ? null : Number(m.note_moyenne),
    nombre_avis: m.nombre_avis ?? 0,
    statut_ordre: m.statut_ordre ?? null,
    creneau: creneau ? { creneau_id: creneau.creneau_id ?? null, debut: creneau.debut, fin: creneau.fin ?? null } : null,
  };
}

/** Vue back-office d'un médecin : + téléphone pour l'appeler. */
function medecinAdmin(m, creneau = null) {
  const pub = medecinPublic(m, creneau);
  return pub && { ...pub, telephone: m.utilisateur?.telephone ?? null };
}

/** Heure murale lisible d'un instant (« mar. 9 déc. à 14:30 »). */
export function dateLisible(instant, fuseau) {
  try {
    return new Intl.DateTimeFormat("fr-FR", {
      timeZone: fuseauOuDefaut(fuseau),
      weekday: "short",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(instant)).replace(/ (\d{2}:\d{2})$/, " à $1");
  } catch {
    return new Date(instant).toISOString();
  }
}

/**
 * Statut EFFECTIF d'une urgence : celui stocké, corrigé par l'état du RDV
 * (payé, expiré, annulé avant paiement) — le RDV fait foi.
 */
export function statutEffectif(u) {
  const rdv = u.rendez_vous;
  if (!rdv || !STATUTS_LIEN.includes(u.statut)) return u.statut;
  if (rdv.statut === "annule") {
    return rdv.motif_annulation === "delai_confirmation_expire" ? "expiree" : "annulee";
  }
  if (rdv.statut !== "cree") return "payee";
  return u.statut;
}

/* -------------------------------------------------------------------
 * Médecins disponibles
 * ------------------------------------------------------------------- */

async function chargerVille(ville_id) {
  const ville = await prisma.ville.findUnique({
    where: { ville_id: String(ville_id) },
    select: {
      ville_id: true,
      nom: true,
      pays_id: true,
      pays: { select: { pays_id: true, nom: true, code_iso2: true, fuseau_horaire: true } },
    },
  });
  if (!ville) throw new ErreurUrgence("Ville introuvable.", 404);
  return ville;
}

/**
 * Les médecins à proposer au patient (4 au plus) pour cette spécialité, cette
 * ville et ce moment, chacun avec la case d'agenda libre retenue.
 * `medecin_id` (parcours ouvert depuis la fiche d'un médecin) : ce médecin,
 * s'il est libre, est renvoyé à part dans `medecin_demande` (null sinon),
 * qu'il figure ou non parmi les 4.
 * @returns {Promise<{ medecins: object[], medecin_demande?: object|null, fenetre: object, fuseau: string }>}
 */
export async function medecinsDisponibles({ specialite_id, ville_id, moment, jour, heure, medecin_id }, maintenant = new Date()) {
  if (!specialite_id || !ville_id) throw new ErreurUrgence("Choisissez la spécialité et la ville.", 400);
  const ville = await chargerVille(ville_id);
  const fuseau = fuseauOuDefaut(ville.pays?.fuseau_horaire);
  const fenetre = fenetreDuMoment(moment, { jour, heure }, fuseau, maintenant);

  const medecins = await prisma.medecin.findMany({
    where: {
      specialite_id: String(specialite_id),
      ville_exercice_id: ville.ville_id,
      AND: [filtreMedecinsActives()],
    },
    select: SELECTION_MEDECIN,
  });
  const avecDemande = (r) => (medecin_id ? { ...r, medecin_demande: null } : r);
  if (!medecins.length) return avecDemande({ medecins: [], fenetre: projeterFenetre(fenetre), fuseau });

  // Prise de RDV en ligne fermée par l'abonnement de présence : écarté.
  const droits = await resoudreDroitsPresenceEnLot("medecin", medecins.map((m) => m.medecin_id));
  const reservables = medecins.filter((m) => droits.get(m.medecin_id)?.droits?.prise_rdv_en_ligne !== false);
  const creneaux = await creneauxLibresDansFenetre(
    reservables.map((m) => m.medecin_id),
    { date: fenetre.date, de: fenetre.de, a: fenetre.a, maintenant }
  );
  const candidats = reservables
    .filter((m) => creneaux.has(m.medecin_id))
    .map((m) => ({ ...m, creneau: creneaux.get(m.medecin_id) }));

  const resultat = {
    medecins: classerMedecins(candidats).map((m) => medecinPublic(m, m.creneau)),
    fenetre: projeterFenetre(fenetre),
    fuseau,
  };
  if (medecin_id) {
    const demande = candidats.find((m) => m.medecin_id === String(medecin_id));
    resultat.medecin_demande = demande ? medecinPublic(demande, demande.creneau) : null;
  }
  return resultat;
}

function projeterFenetre(f) {
  return { date: f.date, de: f.de, a: f.a, debut: f.debut.toISOString() };
}

/* -------------------------------------------------------------------
 * Patient : envoi, suivi, lien de paiement
 * ------------------------------------------------------------------- */

function entreeJournal(action, par, detail = null, maintenant = new Date()) {
  return { le: maintenant.toISOString(), par, action, ...(detail ? { detail } : {}) };
}

function journalDe(u) {
  return Array.isArray(u?.journal) ? u.journal : [];
}

const INCLUSION_URGENCE = {
  specialite: { select: { specialite_id: true, nom: true } },
  ville: { select: { ville_id: true, nom: true } },
  pays: { select: { pays_id: true, nom: true, code_iso2: true, fuseau_horaire: true } },
  patient: {
    select: {
      patient_id: true,
      utilisateur: { select: { utilisateur_id: true, nom: true, prenom: true, telephone: true, pin_hash: true, pin_provisoire: true } },
    },
  },
  medecin_choisi: { select: SELECTION_MEDECIN },
  medecin_retenu: { select: SELECTION_MEDECIN },
  rendez_vous: {
    select: {
      rdv_id: true,
      statut: true,
      date_creneau: true,
      date_creation: true,
      delai_confirmation_heures: true,
      motif_annulation: true,
      lieu_rdv: true,
    },
  },
};

/** Vue patient d'une urgence (sans journal ni téléphone du médecin). */
export function projeterPourPatient(u) {
  const fuseau = fuseauOuDefaut(u.pays?.fuseau_horaire);
  const rdv = u.rendez_vous;
  return {
    urgence_id: u.urgence_id,
    numero: numeroLisible(u.numero),
    statut: statutEffectif(u),
    moment: u.moment,
    date_souhaitee: u.date_souhaitee,
    specialite: u.specialite ?? null,
    ville: u.ville ?? null,
    pays: u.pays ? { pays_id: u.pays.pays_id, nom: u.pays.nom } : null,
    fuseau,
    medecin_choisi: medecinPublic(u.medecin_choisi),
    medecin: medecinPublic(u.medecin_retenu),
    proposee: Boolean(u.medecin_retenu_id && u.medecin_retenu_id !== u.medecin_choisi_id),
    rdv: rdv
      ? {
          rdv_id: rdv.rdv_id,
          statut: rdv.statut,
          date_creneau: rdv.date_creneau,
          lieu_rdv: rdv.lieu_rdv ?? null,
          echeance_paiement: rdv.statut === "cree" ? echeanceConfirmation(rdv, DELAI_LIEN_HEURES) : null,
        }
      : null,
    motif_refus: u.motif_refus ?? null,
    date_creation: u.date_creation,
  };
}

/**
 * Envoi d'une urgence par un patient (compte déjà identifié : connecté, ou
 * créé / retrouvé par le contrôleur à partir du nom et du numéro).
 * @param {{ patient_id: string }} patient
 * @param {{ specialite_id, ville_id, moment, jour?, heure?, medecin_id? }} demande
 */
export async function creerConsultationUrgente(patient, demande, maintenant = new Date()) {
  const enCours = await prisma.consultationUrgente.findFirst({
    where: { patient_id: patient.patient_id, statut: { in: STATUTS_EN_COURS } },
    include: { rendez_vous: { select: { statut: true, motif_annulation: true } } },
  });
  if (enCours && STATUTS_EN_COURS.includes(statutEffectif(enCours))) {
    throw new ErreurUrgence(
      `Vous avez déjà une consultation urgente en cours (${numeroLisible(enCours.numero)}) : l'équipe ${NOM_MARQUE} vous contacte sur WhatsApp.`,
      409,
      "URGENCE_EN_COURS"
    );
  }

  const ville = await chargerVille(demande.ville_id);
  const specialite = await prisma.specialite.findUnique({
    where: { specialite_id: String(demande.specialite_id || "") },
    select: { specialite_id: true },
  });
  if (!specialite) throw new ErreurUrgence("Spécialité introuvable.", 404);

  const dispo = await medecinsDisponibles(
    {
      specialite_id: specialite.specialite_id,
      ville_id: ville.ville_id,
      moment: demande.moment,
      jour: demande.jour,
      heure: demande.heure,
      medecin_id: demande.medecin_id || undefined,
    },
    maintenant
  );
  const { fenetre } = dispo;
  let { medecins } = dispo;

  let choisi = null;
  if (demande.medecin_id) {
    choisi = dispo.medecin_demande ?? null;
    if (!choisi) {
      throw new ErreurUrgence(
        "Ce médecin n'a plus de créneau libre à ce moment : choisissez un autre moment ou un autre médecin.",
        409,
        "MEDECIN_INDISPONIBLE"
      );
    }
    // Parcours depuis la fiche : le médecin demandé d'abord, puis les mieux
    // notés libres (l'équipe peut proposer l'un d'eux s'il est indisponible).
    medecins = [choisi, ...medecins.filter((m) => m.medecin_id !== choisi.medecin_id)].slice(0, NB_MEDECINS_AFFICHES);
  }

  const cree = await prisma.consultationUrgente.create({
    data: {
      patient_id: patient.patient_id,
      pays_id: ville.pays_id,
      specialite_id: specialite.specialite_id,
      ville_id: ville.ville_id,
      moment: demande.moment,
      date_souhaitee: choisi?.creneau?.debut ? new Date(choisi.creneau.debut) : new Date(fenetre.debut),
      medecins_affiches: medecins.map((m) => ({
        medecin_id: m.medecin_id,
        debut: m.creneau?.debut ?? null,
        fin: m.creneau?.fin ?? null,
        creneau_id: m.creneau?.creneau_id ?? null,
      })),
      medecin_choisi_id: choisi?.medecin_id ?? null,
      journal: [entreeJournal("creee", "patient", choisi ? null : "Aucun médecin choisi", maintenant)],
    },
    include: INCLUSION_URGENCE,
  });

  await envoyerWhatsappPatient(cree, "urgence_recue", {}, `urgence_recue:${cree.urgence_id}`);
  return projeterPourPatient(cree);
}

/** Urgences du patient connecté, les plus récentes d'abord. */
export async function listerUrgencesPatient(patient) {
  const liste = await prisma.consultationUrgente.findMany({
    where: { patient_id: patient.patient_id },
    orderBy: { date_creation: "desc" },
    take: 20,
    include: INCLUSION_URGENCE,
  });
  return liste.map(projeterPourPatient);
}

async function urgenceParJeton(jeton, maintenant = new Date()) {
  if (typeof jeton !== "string" || jeton.length < 20 || jeton.length > 100) {
    throw new ErreurUrgence("Lien invalide.", 404, "LIEN_INVALIDE");
  }
  const u = await prisma.consultationUrgente.findUnique({
    where: { jeton_hash: empreinteJeton(jeton) },
    include: INCLUSION_URGENCE,
  });
  if (!u) throw new ErreurUrgence("Ce lien n'est pas valide ou a été remplacé par un lien plus récent.", 404, "LIEN_INVALIDE");
  const statut = statutEffectif(u);
  // Une urgence payée reste consultable (confirmation, facture) ; sinon le
  // lien vaut jusqu'à son échéance.
  if (statut !== "payee" && u.jeton_expire_le && u.jeton_expire_le.getTime() <= maintenant.getTime()) {
    throw new ErreurUrgence("Ce lien a expiré : le rendez-vous n'a pas été payé à temps.", 410, "LIEN_EXPIRE");
  }
  return u;
}

/**
 * Compte dont le patient n'a pas encore choisi son PIN : sans PIN, ou avec le
 * PIN provisoire envoyé sur WhatsApp à la création du compte.
 */
function pinNonChoisi(utilisateur) {
  return !utilisateur?.pin_hash || Boolean(utilisateur?.pin_provisoire);
}

/**
 * Page ouverte par le lien WhatsApp : résumé de l'urgence et indication sur
 * le compte (PIN choisi ou non) pour ouvrir la session.
 */
export async function consulterParJeton(jeton, maintenant = new Date()) {
  const u = await urgenceParJeton(jeton, maintenant);
  return {
    urgence: projeterPourPatient(u),
    compte: {
      prenom: u.patient?.utilisateur?.prenom ?? "",
      // PIN personnel déjà choisi : connexion normale (numéro + PIN).
      a_un_pin: !pinNonChoisi(u.patient?.utilisateur),
    },
  };
}

/**
 * Compte à connecter par le lien, pour payer : seulement tant que le patient
 * n'a pas choisi son PIN (PIN provisoire reçu sur le même WhatsApp que le
 * lien). Ensuite, il se connecte normalement avec son numéro et son PIN.
 * @returns {Promise<object>} utilisateur (avec `role`)
 */
export async function utilisateurPourSessionParJeton(jeton, maintenant = new Date()) {
  const u = await urgenceParJeton(jeton, maintenant);
  const utilisateur = await prisma.utilisateur.findUnique({
    where: { utilisateur_id: u.patient.utilisateur.utilisateur_id },
    include: { role: true },
  });
  if (!utilisateur || utilisateur.statut_compte !== "actif") {
    throw new ErreurUrgence("Ce compte n'est pas actif : contactez le support.", 403, "COMPTE_INACTIF");
  }
  if (!pinNonChoisi(utilisateur)) {
    throw new ErreurUrgence("Connectez-vous avec votre numéro et votre code PIN pour payer.", 409, "PIN_REQUIS");
  }
  return utilisateur;
}

/**
 * Le patient refuse le médecin proposé (lien ou espace patient) : le RDV non
 * payé est annulé, le créneau libéré, et l'urgence revient à l'équipe.
 */
export async function refuserProposition({ jeton = null, patient = null, urgence_id = null }, maintenant = new Date()) {
  const u = jeton
    ? await urgenceParJeton(jeton, maintenant)
    : await prisma.consultationUrgente.findFirst({
        where: { urgence_id: String(urgence_id || ""), patient_id: patient?.patient_id ?? "-" },
        include: INCLUSION_URGENCE,
      });
  if (!u) throw new ErreurUrgence("Consultation urgente introuvable.", 404);
  if (statutEffectif(u) !== "proposee") {
    throw new ErreurUrgence("Il n'y a pas de proposition en attente pour cette urgence.", 409, "PAS_DE_PROPOSITION");
  }

  await prisma.$transaction(async (tx) => {
    if (u.rdv_id) await annulerRdvNonPaye(tx, u.rdv_id, "patient", "Proposition de consultation urgente refusée par le patient.", maintenant);
    await tx.consultationUrgente.update({
      where: { urgence_id: u.urgence_id },
      data: {
        statut: "nouvelle",
        rdv_id: null,
        medecin_retenu_id: null,
        jeton_hash: null,
        jeton_expire_le: null,
        pris_en_charge_par_id: null,
        pris_en_charge_par: null,
        pris_en_charge_le: null,
        journal: [...journalDe(u), entreeJournal("proposition_refusee", "patient", nomMedecin(u.medecin_retenu), maintenant)],
      },
    });
  });
  return { message: "Proposition refusée : l'équipe recherche un autre médecin et vous recontacte sur WhatsApp." };
}

/** Annule un RDV « cree » (non payé) et libère sa case d'agenda. */
async function annulerRdvNonPaye(tx, rdv_id, partie, commentaire, maintenant) {
  const { count } = await tx.rendezVous.updateMany({
    where: { rdv_id, statut: "cree" },
    data: {
      statut: "annule",
      motif_annulation: "autre",
      commentaire_annulation: commentaire,
      date_annulation: maintenant,
      annule_par: partie,
    },
  });
  if (count === 1) await libererCreneauxDuRdv(rdv_id, tx);
  return count === 1;
}

/* -------------------------------------------------------------------
 * Back-office
 * ------------------------------------------------------------------- */

/** Vue back-office d'une urgence. */
export function projeterPourAdmin(u, { detail = false, medecinsAffiches = null } = {}) {
  const base = projeterPourPatient(u);
  const pu = u.patient?.utilisateur;
  return {
    ...base,
    patient: {
      patient_id: u.patient?.patient_id ?? null,
      nom: pu?.nom ?? "",
      prenom: pu?.prenom ?? "",
      telephone: pu?.telephone ?? null,
    },
    medecin_choisi: medecinAdmin(u.medecin_choisi),
    medecin: medecinAdmin(u.medecin_retenu),
    pris_en_charge_par: u.pris_en_charge_par ?? null,
    pris_en_charge_par_id: u.pris_en_charge_par_id ?? null,
    pris_en_charge_le: u.pris_en_charge_le ?? null,
    traitee_le: u.traitee_le ?? null,
    nb_medecins_affiches: Array.isArray(u.medecins_affiches) ? u.medecins_affiches.length : 0,
    ...(detail ? { journal: journalDe(u), medecins_affiches: medecinsAffiches ?? [] } : {}),
  };
}

/**
 * Aligne le statut stocké sur le statut effectif (RDV payé, expiré ou annulé
 * depuis) : les compteurs et filtres du back-office restent justes.
 */
async function synchroniserStatuts(liste) {
  const ecarts = liste.filter((u) => statutEffectif(u) !== u.statut);
  for (const u of ecarts) {
    const statut = statutEffectif(u);
    // eslint-disable-next-line no-await-in-loop
    await prisma.consultationUrgente.updateMany({
      where: { urgence_id: u.urgence_id, statut: u.statut },
      data: { statut, journal: [...journalDe(u), entreeJournal(statut === "payee" ? "payee" : statut, "systeme")] },
    });
    u.statut = statut;
  }
}

/**
 * Liste du back-office (périmètre pays posé par l'extension Prisma), plus
 * récentes d'abord. `statut` : un statut, ou « a_traiter » (nouvelle +
 * en_cours), « attente_paiement » (lien_envoye + proposee), « closes ».
 */
export async function listerUrgencesAdmin({ statut, page = 1, limite = 30 } = {}) {
  // Rattrapage des statuts suivis par le RDV (une seule requête ciblée).
  const aSuivre = await prisma.consultationUrgente.findMany({
    where: { statut: { in: STATUTS_LIEN } },
    include: { rendez_vous: { select: { statut: true, motif_annulation: true } } },
  });
  await synchroniserStatuts(aSuivre);

  const groupes = {
    a_traiter: ["nouvelle", "en_cours"],
    attente_paiement: STATUTS_LIEN,
    closes: ["payee", "refusee", "annulee", "expiree"],
  };
  const where = {};
  if (statut && groupes[statut]) where.statut = { in: groupes[statut] };
  else if (statut && STATUTS_URGENCE.includes(statut)) where.statut = statut;

  const taille = Math.min(Math.max(Number.parseInt(limite, 10) || 30, 1), 100);
  const numPage = Math.max(Number.parseInt(page, 10) || 1, 1);
  const [total, liste] = await Promise.all([
    prisma.consultationUrgente.count({ where }),
    prisma.consultationUrgente.findMany({
      where,
      orderBy: [{ date_creation: "desc" }],
      skip: (numPage - 1) * taille,
      take: taille,
      include: INCLUSION_URGENCE,
    }),
  ]);
  return { total, page: numPage, limite: taille, urgences: liste.map((u) => projeterPourAdmin(u)) };
}

/**
 * Compteurs du back-office (sondés toutes les quelques secondes : la
 * sonnerie retentit tant qu'il reste des urgences « nouvelle »).
 */
export async function compteursAdmin(maintenant = new Date()) {
  const debutJour = new Date(maintenant.getTime() - MS_PAR_JOUR);
  const [nouvelles, enCours, attente, payees, closes, plusRecente] = await Promise.all([
    prisma.consultationUrgente.count({ where: { statut: "nouvelle" } }),
    prisma.consultationUrgente.count({ where: { statut: "en_cours" } }),
    prisma.consultationUrgente.count({ where: { statut: { in: STATUTS_LIEN } } }),
    prisma.consultationUrgente.count({ where: { statut: "payee", date_maj: { gte: debutJour } } }),
    prisma.consultationUrgente.count({ where: { statut: { in: ["refusee", "annulee", "expiree"] }, date_maj: { gte: debutJour } } }),
    prisma.consultationUrgente.findFirst({
      where: { statut: "nouvelle" },
      orderBy: { date_creation: "desc" },
      include: INCLUSION_URGENCE,
    }),
  ]);
  return {
    nouvelles,
    a_traiter: nouvelles + enCours,
    attente_paiement: attente,
    payees_24h: payees,
    closes_24h: closes,
    plus_recente: plusRecente ? projeterPourAdmin(plusRecente) : null,
  };
}

async function chargerUrgence(urgence_id) {
  const u = await prisma.consultationUrgente.findUnique({
    where: { urgence_id: String(urgence_id || "") },
    include: INCLUSION_URGENCE,
  });
  if (!u) throw new ErreurUrgence("Consultation urgente introuvable.", 404);
  if (statutEffectif(u) !== u.statut) {
    await synchroniserStatuts([u]);
    return chargerUrgence(urgence_id);
  }
  return u;
}

/**
 * Détail back-office : + journal et médecins affichés au patient (avec leur
 * téléphone et l'information « encore libre » sur leur créneau).
 */
export async function detailUrgenceAdmin(urgence_id) {
  const u = await chargerUrgence(urgence_id);
  const affiches = Array.isArray(u.medecins_affiches) ? u.medecins_affiches : [];
  const medecins = affiches.length
    ? await prisma.medecin.findMany({ where: { medecin_id: { in: affiches.map((a) => a.medecin_id) } }, select: SELECTION_MEDECIN })
    : [];
  const parId = new Map(medecins.map((m) => [m.medecin_id, m]));
  const medecinsAffiches = [];
  for (const a of affiches) {
    const m = parId.get(a.medecin_id);
    if (!m) continue;
    let libre = false;
    if (a.debut && Date.parse(a.debut) > Date.now()) {
      try {
        // eslint-disable-next-line no-await-in-loop
        await verifierMedecinLibre(m.medecin_id, new Date(a.debut));
        libre = true;
      } catch {
        libre = false;
      }
    }
    medecinsAffiches.push({ ...medecinAdmin(m, a), choisi: m.medecin_id === u.medecin_choisi_id, encore_libre: libre });
  }
  return projeterPourAdmin(u, { detail: true, medecinsAffiches });
}

/**
 * Autres médecins de la spécialité et du pays (même ville d'abord) pour une
 * urgence partie sans médecin, ou quand les médecins affichés sont tous
 * indisponibles. Chacun avec son prochain créneau libre dans la fenêtre.
 */
export async function autresMedecinsAdmin(urgence_id, maintenant = new Date()) {
  const u = await chargerUrgence(urgence_id);
  const medecins = await prisma.medecin.findMany({
    where: { specialite_id: u.specialite_id, pays_exercice_id: u.pays_id, AND: [filtreMedecinsActives()] },
    select: SELECTION_MEDECIN,
    take: 200,
  });
  const fuseau = fuseauOuDefaut(u.pays?.fuseau_horaire);
  const date = jourMural(u.date_souhaitee, fuseau);
  const creneaux = await creneauxLibresDansFenetre(medecins.map((m) => m.medecin_id), {
    date,
    de: "00:00",
    a: "23:59",
    maintenant,
  });
  const liste = medecins
    .map((m) => ({ ...medecinAdmin(m, creneaux.get(m.medecin_id) ?? null), meme_ville: m.ville_exercice_id === u.ville_id }))
    .sort((a, b) => {
      if (a.meme_ville !== b.meme_ville) return a.meme_ville ? -1 : 1;
      if (Boolean(a.creneau) !== Boolean(b.creneau)) return a.creneau ? -1 : 1;
      const na = noteBayesienne(a.note_moyenne, a.nombre_avis) ?? 0;
      const nb = noteBayesienne(b.note_moyenne, b.nombre_avis) ?? 0;
      return nb - na;
    });
  return { medecins: liste };
}

async function nomAdmin(admin) {
  const u = await prisma.utilisateur.findUnique({
    where: { utilisateur_id: admin.utilisateur_id },
    select: { prenom: true, nom: true },
  });
  return [u?.prenom, u?.nom].filter(Boolean).join(" ").trim() || "Admin";
}

/**
 * Prise en charge par un admin (évite que deux admins appellent le même
 * médecin). Une urgence déjà prise par un autre admin ne se reprend qu'avec
 * `forcer`.
 */
export async function prendreEnCharge(urgence_id, admin, { forcer = false } = {}, maintenant = new Date()) {
  const u = await chargerUrgence(urgence_id);
  if (!["nouvelle", "en_cours"].includes(u.statut)) {
    throw new ErreurUrgence("Cette urgence est déjà traitée.", 409, "DEJA_TRAITEE");
  }
  if (u.statut === "en_cours" && u.pris_en_charge_par_id && u.pris_en_charge_par_id !== admin.utilisateur_id && !forcer) {
    throw new ErreurUrgence(`Déjà prise en charge par ${u.pris_en_charge_par || "un autre admin"}.`, 409, "DEJA_PRISE");
  }
  const nom = await nomAdmin(admin);
  const { count } = await prisma.consultationUrgente.updateMany({
    where: { urgence_id: u.urgence_id, statut: u.statut, date_maj: u.date_maj },
    data: {
      statut: "en_cours",
      pris_en_charge_par_id: admin.utilisateur_id,
      pris_en_charge_par: nom,
      pris_en_charge_le: maintenant,
      journal: [...journalDe(u), entreeJournal("prise_en_charge", nom, null, maintenant)],
    },
  });
  if (count !== 1) throw new ErreurUrgence("Cette urgence vient d'être modifiée : rechargez-la.", 409, "MODIFIEE");
  return detailUrgenceAdmin(u.urgence_id);
}

function instantConvenu({ jour, heure }, fuseau) {
  const j = typeof jour === "string" ? RE_JOUR.exec(jour) : null;
  const h = typeof heure === "string" ? RE_HEURE.exec(heure) : null;
  if (!j || !h) throw new ErreurUrgence("Heure convenue invalide (jour AAAA-MM-JJ et heure HH:mm).", 400);
  return instantDepuisHeureMurale(
    { annee: Number(j[1]), mois: Number(j[2]), jour: Number(j[3]), heures: Number(h[1]), minutes: Number(h[2]) },
    fuseau
  );
}

async function genererCodeUnique(tx) {
  for (;;) {
    const code = genererCodeConsultation();
    // eslint-disable-next-line no-await-in-loop
    const existe = await tx.rendezVous.findUnique({ where: { code_unique: code }, select: { rdv_id: true } });
    if (!existe) return code;
  }
}

/**
 * « Urgence acceptée » (médecin choisi) ou « Proposer ce médecin » (autre
 * médecin) : RDV physique « cree » chez ce médecin, case réservée, lien de
 * paiement personnel (24 h, borné par l'heure du RDV) envoyé au patient.
 * L'heure est celle du créneau affiché au patient pour ce médecin, ou
 * l'heure convenue au téléphone (`jour` + `heure`, heure murale du pays).
 * @returns {Promise<{ urgence: object, lien: string }>}
 */
export async function attribuerMedecin(urgence_id, admin, { medecin_id, jour, heure } = {}, maintenant = new Date()) {
  const u = await chargerUrgence(urgence_id);
  if (!["nouvelle", "en_cours"].includes(u.statut)) {
    throw new ErreurUrgence("Cette urgence est déjà traitée.", 409, "DEJA_TRAITEE");
  }
  if (u.statut === "en_cours" && u.pris_en_charge_par_id && u.pris_en_charge_par_id !== admin.utilisateur_id) {
    throw new ErreurUrgence(`Prise en charge par ${u.pris_en_charge_par || "un autre admin"} : reprenez-la d'abord.`, 409, "DEJA_PRISE");
  }
  const cible = medecin_id || u.medecin_choisi_id;
  if (!cible) throw new ErreurUrgence("Choisissez le médecin à proposer au patient.", 400);

  const medecin = await prisma.medecin.findFirst({
    where: { medecin_id: String(cible), AND: [filtreMedecinsActives()] },
    select: SELECTION_MEDECIN,
  });
  if (!medecin) throw new ErreurUrgence("Médecin introuvable ou fiche hors ligne.", 404);
  if (medecin.specialite_id !== u.specialite_id || medecin.pays_exercice_id !== u.pays_id) {
    throw new ErreurUrgence("Ce médecin n'exerce pas la spécialité demandée dans ce pays.", 400);
  }

  const fuseau = fuseauOuDefaut(u.pays?.fuseau_horaire);
  let instant;
  if (jour || heure) {
    instant = instantConvenu({ jour, heure }, fuseau);
  } else {
    const affiche = (Array.isArray(u.medecins_affiches) ? u.medecins_affiches : []).find((a) => a.medecin_id === medecin.medecin_id);
    if (!affiche?.debut) {
      throw new ErreurUrgence("Indiquez l'heure convenue avec le médecin.", 400, "HEURE_REQUISE");
    }
    instant = new Date(affiche.debut);
  }
  if (instant.getTime() <= maintenant.getTime() + 5 * MS_PAR_MINUTE) {
    throw new ErreurUrgence("Cette heure est passée ou trop proche : indiquez l'heure convenue avec le médecin.", 400, "HEURE_PASSEE");
  }

  const choisi = medecin.medecin_id === u.medecin_choisi_id;
  const statut = choisi ? "lien_envoye" : "proposee";
  const jeton = crypto.randomBytes(24).toString("base64url");
  const nom = await nomAdmin(admin);

  let urgence;
  try {
    urgence = await prisma.$transaction(async (tx) => {
      const caseLibre = await verifierMedecinLibre(medecin.medecin_id, instant, {}, tx);
      const rdv = await tx.rendezVous.create({
        data: {
          patient_id: u.patient_id,
          medecin_id: medecin.medecin_id,
          type_rdv: "physique",
          date_creneau: instant,
          statut: "cree",
          motif: `Consultation urgente ${numeroLisible(u.numero)}`,
          code_unique: await genererCodeUnique(tx),
          qr_token_secret: crypto.randomBytes(32).toString("hex"),
          delai_confirmation_heures: DELAI_LIEN_HEURES,
        },
      });
      if (caseLibre) await reserverCreneau(tx, caseLibre.creneau_id, rdv.rdv_id);
      return tx.consultationUrgente.update({
        where: { urgence_id: u.urgence_id },
        data: {
          statut,
          medecin_retenu_id: medecin.medecin_id,
          rdv_id: rdv.rdv_id,
          jeton_hash: empreinteJeton(jeton),
          jeton_expire_le: echeanceConfirmation(rdv, DELAI_LIEN_HEURES),
          traitee_le: maintenant,
          pris_en_charge_par_id: u.pris_en_charge_par_id ?? admin.utilisateur_id,
          pris_en_charge_par: u.pris_en_charge_par ?? nom,
          pris_en_charge_le: u.pris_en_charge_le ?? maintenant,
          journal: [
            ...journalDe(u),
            entreeJournal(choisi ? "acceptee" : "medecin_propose", nom, `${nomMedecin(medecin)} — ${dateLisible(instant, fuseau)}`, maintenant),
          ],
        },
        include: INCLUSION_URGENCE,
      });
    });
  } catch (err) {
    if (err?.name === "ErreurOffre" || err instanceof ErreurCreneau) {
      throw new ErreurUrgence(err.message, err.status || 409, "MEDECIN_INDISPONIBLE");
    }
    if (estViolationCreneauActif(err)) throw new ErreurUrgence(MESSAGE_CRENEAU_PRIS, 409, "MEDECIN_INDISPONIBLE");
    throw err;
  }

  const lien = lienPaiement(jeton);
  await informerPatientAttribution(urgence, lien);
  return { urgence: projeterPourAdmin(urgence, { detail: true, medecinsAffiches: [] }), lien };
}

function variablesMessage(u, extra = {}) {
  const fuseau = fuseauOuDefaut(u.pays?.fuseau_horaire);
  const medecin = u.medecin_retenu;
  const tarif = medecin?.tarif_indicatif === null || medecin?.tarif_indicatif === undefined
    ? ""
    : `${Number(medecin.tarif_indicatif).toLocaleString("fr-FR")} ${medecin.pays_exercice?.devise?.libelle ?? ""}`.trim();
  return {
    patient: u.patient?.utilisateur?.prenom || u.patient?.utilisateur?.nom || "",
    numero: numeroLisible(u.numero),
    specialite: u.specialite?.nom ?? "",
    ville: u.ville?.nom ?? "",
    medecin: medecin ? nomMedecin(medecin) : "",
    medecin_choisi: u.medecin_choisi ? nomMedecin(u.medecin_choisi) : "",
    date: u.rendez_vous?.date_creneau ? dateLisible(u.rendez_vous.date_creneau, fuseau) : dateLisible(u.date_souhaitee, fuseau),
    tarif,
    echeance: u.jeton_expire_le ? dateLisible(u.jeton_expire_le, fuseau) : "",
    marque: NOM_MARQUE,
    ...extra,
  };
}

/** WhatsApp au patient (modèle éditable au back-office). Jamais bloquant. */
async function envoyerWhatsappPatient(u, code, extra, cle) {
  const pu = u.patient?.utilisateur;
  if (!pu?.telephone) return { statut: "ignore" };
  const numero = normaliserNumeroInternational(pu.telephone, u.pays?.code_iso2);
  if (!numero) return { statut: "ignore" };
  try {
    return await envoyerMessageModele({
      code,
      variables: variablesMessage(u, extra),
      destinataire: `+${numero}`,
      cle,
      utilisateur_id: pu.utilisateur_id,
    });
  } catch (err) {
    console.error(`[consultation-urgente] WhatsApp ${code} impossible (${u.urgence_id}) :`, err.message);
    return { statut: "echec" };
  }
}

/**
 * Envoie le PIN provisoire d'un compte créé avec l'urgence (message séparé du
 * lien de paiement). Le journal WhatsApp ne garde pas le PIN et le message
 * n'est jamais relancé. Ne lève jamais.
 * @param {{ utilisateur_id: string, prenom: string, telephone: string }} utilisateur
 * @param {string} pin
 * @param {string|null} [pays_iso2]
 */
export async function envoyerPinProvisoireUrgence(utilisateur, pin, pays_iso2 = null) {
  const numero = normaliserNumeroInternational(utilisateur.telephone, pays_iso2);
  if (!numero) return { statut: "ignore" };
  try {
    const r = await envoyerMessageModele({
      code: "urgence_pin",
      variables: { patient: utilisateur.prenom || "", pin, marque: NOM_MARQUE },
      destinataire: `+${numero}`,
      cle: `urgence_pin:${utilisateur.utilisateur_id}`,
      utilisateur_id: utilisateur.utilisateur_id,
    });
    if (r?.message_whatsapp_id) {
      await prisma.messageWhatsapp
        .update({
          where: { message_whatsapp_id: r.message_whatsapp_id },
          data: { contenu: { modele: "urgence_pin", masque: true }, relancable: false },
        })
        .catch(() => {});
    }
    return r;
  } catch (err) {
    console.error(`[consultation-urgente] WhatsApp urgence_pin impossible (${utilisateur.utilisateur_id}) :`, err.message);
    return { statut: "echec" };
  }
}

async function notifierPatient(u, { type, titre, message, cle }) {
  const destinataire = u.patient?.utilisateur?.utilisateur_id;
  if (!destinataire) return;
  try {
    await creerNotifications([
      {
        utilisateur_id: destinataire,
        type,
        rdv_id: u.rdv_id ?? null,
        titre,
        message,
        donnees: {
          urgence_id: u.urgence_id,
          numero: numeroLisible(u.numero),
          lien: LIEN_RDV_PATIENT,
          ...(u.rendez_vous?.date_creneau ? { date_creneau: new Date(u.rendez_vous.date_creneau).toISOString() } : {}),
        },
        cle,
      },
    ]);
  } catch (err) {
    console.error(`[consultation-urgente] Notification ${type} impossible (${u.urgence_id}) :`, err.message);
  }
}

async function informerPatientAttribution(u, lien) {
  const v = variablesMessage(u);
  const propose = u.statut === "proposee";
  await notifierPatient(u, {
    type: propose ? "consultation_urgente_proposee" : "consultation_urgente_acceptee",
    titre: propose ? "Un autre médecin vous est proposé" : "Votre consultation urgente est acceptée",
    message: propose
      ? `${v.medecin_choisi || "Le médecin choisi"} n'est pas disponible. ${v.medecin} peut vous recevoir (${v.date}). Payez avant ${v.echeance} pour confirmer, ou refusez la proposition.`
      : `${v.medecin} accepte de vous recevoir (${v.date}). Payez avant ${v.echeance} pour confirmer le rendez-vous.`,
    cle: `${propose ? "urgence_proposee" : "urgence_acceptee"}:${u.urgence_id}:${u.rdv_id}`,
  });
  await envoyerWhatsappPatient(u, propose ? "urgence_proposee" : "urgence_acceptee", { lien }, `urgence_lien:${u.urgence_id}:${u.rdv_id}`);
}

/**
 * Renvoie le lien de paiement (nouveau jeton : l'ancien lien ne marche plus).
 * L'échéance reste celle du RDV.
 */
export async function renvoyerLien(urgence_id, admin, maintenant = new Date()) {
  const u = await chargerUrgence(urgence_id);
  if (!STATUTS_LIEN.includes(u.statut) || u.rendez_vous?.statut !== "cree") {
    throw new ErreurUrgence("Aucun lien de paiement en attente pour cette urgence.", 409, "PAS_DE_LIEN");
  }
  const jeton = crypto.randomBytes(24).toString("base64url");
  const nom = await nomAdmin(admin);
  const maj = await prisma.consultationUrgente.update({
    where: { urgence_id: u.urgence_id },
    data: {
      jeton_hash: empreinteJeton(jeton),
      journal: [...journalDe(u), entreeJournal("lien_renvoye", nom, null, maintenant)],
    },
    include: INCLUSION_URGENCE,
  });
  const lien = lienPaiement(jeton);
  await envoyerWhatsappPatient(
    maj,
    maj.statut === "proposee" ? "urgence_proposee" : "urgence_acceptee",
    { lien },
    `urgence_lien:${maj.urgence_id}:${maj.rdv_id}:${maintenant.getTime()}`
  );
  return { urgence: await detailUrgenceAdmin(maj.urgence_id), lien };
}

/** Refus par l'équipe (aucun médecin disponible) : le patient est prévenu. */
export async function refuserUrgence(urgence_id, admin, { motif } = {}, maintenant = new Date()) {
  const u = await chargerUrgence(urgence_id);
  if (!STATUTS_EN_COURS.includes(u.statut)) throw new ErreurUrgence("Cette urgence est déjà close.", 409, "DEJA_TRAITEE");
  const texte = typeof motif === "string" ? motif.trim().slice(0, LONGUEUR_MAX_MOTIF) : "";
  const nom = await nomAdmin(admin);
  const maj = await prisma.$transaction(async (tx) => {
    if (u.rdv_id) await annulerRdvNonPaye(tx, u.rdv_id, "medecin", "Consultation urgente refusée par l'équipe.", maintenant);
    return tx.consultationUrgente.update({
      where: { urgence_id: u.urgence_id },
      data: {
        statut: "refusee",
        motif_refus: texte || null,
        jeton_hash: null,
        jeton_expire_le: null,
        traitee_le: maintenant,
        journal: [...journalDe(u), entreeJournal("refusee", nom, texte || null, maintenant)],
      },
      include: INCLUSION_URGENCE,
    });
  });
  const motifPatient = texte || "aucun médecin n'est disponible à ce moment";
  await notifierPatient(maj, {
    type: "consultation_urgente_refusee",
    titre: "Consultation urgente : aucun médecin disponible",
    message: `Nous n'avons pas pu organiser votre consultation urgente ${numeroLisible(maj.numero)} : ${motifPatient}. En cas d'urgence vitale, appelez les secours.`,
    cle: `urgence_refusee:${maj.urgence_id}`,
  });
  await envoyerWhatsappPatient(maj, "urgence_refusee", { motif: motifPatient }, `urgence_refusee:${maj.urgence_id}`);
  return detailUrgenceAdmin(maj.urgence_id);
}

/* -------------------------------------------------------------------
 * Branchements sur le cycle du RDV
 * ------------------------------------------------------------------- */

/**
 * Paiement confirmé (finalisationPaiement) : l'urgence passe « payee », le
 * patient reçoit la confirmation (application + WhatsApp, avec le lien vers
 * sa facture). Sans effet pour un RDV qui ne vient pas d'une urgence.
 */
export async function apresPaiementRdv(rdv_id, maintenant = new Date()) {
  const u = await prisma.consultationUrgente.findUnique({ where: { rdv_id }, include: INCLUSION_URGENCE });
  if (!u) return false;
  if (u.statut !== "payee") {
    await prisma.consultationUrgente.update({
      where: { urgence_id: u.urgence_id },
      data: { statut: "payee", journal: [...journalDe(u), entreeJournal("payee", "patient", null, maintenant)] },
    });
  }
  const v = variablesMessage(u);
  await notifierPatient(u, {
    type: "consultation_urgente_payee",
    titre: "Rendez-vous urgent confirmé",
    message: `Paiement reçu : votre rendez-vous avec ${v.medecin} (${v.date}) est confirmé. Votre facture est disponible dans vos rendez-vous ; le médecin vous indiquera le lieu de consultation.`,
    cle: `urgence_payee:${u.urgence_id}`,
  });
  await envoyerWhatsappPatient(u, "urgence_payee", { lien_facture: `${urlSite()}${LIEN_RDV_PATIENT}` }, `urgence_payee:${u.urgence_id}`);
  return true;
}

/** RDV d'une urgence annulé avant paiement (délai expiré) : statut suivi. */
export async function apresAnnulationRdv(rdv_id, { expire = false } = {}, maintenant = new Date()) {
  const u = await prisma.consultationUrgente.findUnique({ where: { rdv_id } });
  if (!u || !STATUTS_LIEN.includes(u.statut)) return false;
  const statut = expire ? "expiree" : "annulee";
  await prisma.consultationUrgente.updateMany({
    where: { urgence_id: u.urgence_id, statut: u.statut },
    data: { statut, jeton_hash: null, journal: [...journalDe(u), entreeJournal(statut, "systeme", null, maintenant)] },
  });
  return true;
}
