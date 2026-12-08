// src/tests/consultationUrgente.test.js
// Consultation urgente : fenêtre du moment choisi, classement des 4 médecins
// (note pondérée, sans avis en dernier recours), envoi (une urgence en cours
// à la fois, médecin encore libre), acceptation / proposition par l'admin
// (RDV physique « cree », délai 24 h, lien), refus d'une proposition,
// statut suivi par le RDV.
// Base SIMULÉE : aucune base requise.
// Lancement : node --experimental-test-module-mocks --test src/tests/consultationUrgente.test.js

import test, { mock, beforeEach } from "node:test";
import assert from "node:assert/strict";

const db = {};
mock.module("../lib/prisma.js", { defaultExport: db });
mock.module("../lib/cloudinaryService.js", { namedExports: { construireUrl: (u) => `https://img/${u}` } });
mock.module("../lib/droitsPresence.js", {
  namedExports: {
    resoudreDroitsPresenceEnLot: async (_t, ids) => new Map(ids.map((id) => [id, { droits: { prise_rdv_en_ligne: id !== "med-ferme" } }])),
  },
});

const creneauxLibres = new Map();
const reservations = [];
const liberations = [];
class ErreurCreneau extends Error {}
mock.module("../services/agendaCreneau.service.js", {
  namedExports: {
    ErreurCreneau,
    creneauxLibresDansFenetre: async (ids) => new Map(ids.filter((id) => creneauxLibres.has(id)).map((id) => [id, creneauxLibres.get(id)])),
    reserverCreneau: async (_tx, creneau_id, rdv_id) => reservations.push({ creneau_id, rdv_id }),
    libererCreneauxDuRdv: async (rdv_id) => liberations.push(rdv_id),
  },
});

const etat = { medecinOccupe: false };
class ErreurOffre extends Error {
  constructor(message, status = 409) {
    super(message);
    this.name = "ErreurOffre";
    this.status = status;
  }
}
mock.module("../services/offreRdv.service.js", {
  namedExports: {
    verifierMedecinLibre: async (_id, instant) => {
      if (etat.medecinOccupe) throw new ErreurOffre("Ce médecin n'est plus disponible à l'heure demandée.");
      return { creneau_id: `case-${instant.toISOString()}` };
    },
  },
});

const notifications = [];
mock.module("../services/notification.service.js", {
  namedExports: { creerNotifications: async (l) => { notifications.push(...l); return { count: l.length }; } },
});
const whatsapps = [];
mock.module("../services/modeleMessageWhatsapp.service.js", {
  namedExports: { envoyerMessageModele: async (m) => { whatsapps.push(m); return { statut: "envoye", message_whatsapp_id: `msg-${whatsapps.length}` }; } },
});

const svc = await import("../services/consultationUrgente.service.js");

const FUSEAU = "Africa/Douala"; // UTC+1
const MAINTENANT = new Date("2026-12-09T09:00:00Z"); // 10:00 à Douala
const H = 3_600_000;

const VILLE = {
  ville_id: "ville-dla",
  nom: "Douala",
  pays_id: "pays-cm",
  pays: { pays_id: "pays-cm", nom: "Cameroun", code_iso2: "CM", fuseau_horaire: FUSEAU },
};

function medecin(id, { note = null, avis = 0, specialite_id = "spe-gen" } = {}) {
  return {
    medecin_id: id,
    utilisateur_id: `u-${id}`,
    specialite_id,
    pays_exercice_id: "pays-cm",
    ville_exercice_id: "ville-dla",
    tarif_indicatif: 15000,
    photo_url: null,
    note_moyenne: note,
    nombre_avis: avis,
    statut_ordre: "inscrit",
    utilisateur: { nom: id.toUpperCase(), prenom: "Doc", telephone: "+237690000000" },
    specialite: { specialite_id, nom: "Médecine générale" },
    ville_exercice: { ville_id: "ville-dla", nom: "Douala" },
    pays_exercice: { fuseau_horaire: FUSEAU, code_iso2: "CM", devise: { libelle: "FCFA" } },
  };
}

let medecins;
let urgences;
let rdvs;

function avecRelations(u) {
  const parId = new Map(medecins.map((m) => [m.medecin_id, m]));
  return {
    ...u,
    specialite: { specialite_id: u.specialite_id, nom: "Médecine générale" },
    ville: { ville_id: u.ville_id, nom: "Douala" },
    pays: VILLE.pays,
    patient: {
      patient_id: u.patient_id,
      utilisateur: { utilisateur_id: "u-pat", nom: "Atangana", prenom: "Marie", telephone: "+237677123456", pin_hash: null },
    },
    medecin_choisi: u.medecin_choisi_id ? parId.get(u.medecin_choisi_id) : null,
    medecin_retenu: u.medecin_retenu_id ? parId.get(u.medecin_retenu_id) : null,
    rendez_vous: u.rdv_id ? rdvs.find((r) => r.rdv_id === u.rdv_id) ?? null : null,
  };
}

function correspond(u, where = {}) {
  return Object.entries(where).every(([k, v]) => {
    if (v && typeof v === "object" && Array.isArray(v.in)) return v.in.includes(u[k]);
    if (v instanceof Date) return u[k]?.getTime?.() === v.getTime();
    return u[k] === v;
  });
}

beforeEach(() => {
  notifications.length = 0;
  whatsapps.length = 0;
  reservations.length = 0;
  liberations.length = 0;
  creneauxLibres.clear();
  etat.medecinOccupe = false;
  medecins = [];
  urgences = [];
  rdvs = [];
  let numero = 141;
  Object.assign(db, {
    ville: { findUnique: async () => VILLE },
    specialite: { findUnique: async ({ where }) => ({ specialite_id: where.specialite_id }) },
    utilisateur: { findUnique: async () => ({ prenom: "Awa", nom: "Admin" }) },
    medecin: {
      findMany: async ({ where }) => medecins.filter((m) => !where.specialite_id || m.specialite_id === where.specialite_id),
      findFirst: async ({ where }) => medecins.find((m) => m.medecin_id === where.medecin_id) ?? null,
    },
    rendezVous: {
      findUnique: async () => null,
      create: async ({ data }) => {
        const rdv = { rdv_id: `rdv-${rdvs.length + 1}`, date_creation: MAINTENANT, ...data };
        rdvs.push(rdv);
        return rdv;
      },
      updateMany: async ({ where, data }) => {
        const r = rdvs.find((x) => x.rdv_id === where.rdv_id && x.statut === where.statut);
        if (!r) return { count: 0 };
        Object.assign(r, data);
        return { count: 1 };
      },
    },
    consultationUrgente: {
      findFirst: async ({ where }) => {
        const u = urgences.find((x) => correspond(x, where));
        return u ? avecRelations(u) : null;
      },
      findUnique: async ({ where }) => {
        const u = urgences.find((x) => correspond(x, where));
        return u ? avecRelations(u) : null;
      },
      create: async ({ data }) => {
        const u = { urgence_id: `urg-${urgences.length + 1}`, numero: ++numero, statut: "nouvelle", date_creation: MAINTENANT, date_maj: MAINTENANT, ...data };
        urgences.push(u);
        return avecRelations(u);
      },
      update: async ({ where, data }) => {
        const u = urgences.find((x) => x.urgence_id === where.urgence_id);
        Object.assign(u, data);
        return avecRelations(u);
      },
      updateMany: async ({ where, data }) => {
        const u = urgences.find((x) => correspond(x, where));
        if (!u) return { count: 0 };
        Object.assign(u, data);
        return { count: 1 };
      },
    },
    $transaction: async (fn) => fn(db),
  });
});

/* ------------------------- Fenêtre du moment ------------------------- */

test("fenêtre : dès que possible = aujourd'hui à partir de maintenant", () => {
  const f = svc.fenetreDuMoment("asap", {}, FUSEAU, MAINTENANT);
  assert.equal(f.date, "2026-12-09");
  assert.equal(f.debut.getTime(), MAINTENANT.getTime());
});

test("fenêtre : matin déjà passé à 13:00 -> refus", () => {
  assert.throws(
    () => svc.fenetreDuMoment("matin", {}, FUSEAU, new Date("2026-12-09T12:00:00Z")),
    (e) => e.code === "MOMENT_PASSE"
  );
});

test("fenêtre : après-midi commence à 12:00 heure de Douala", () => {
  const f = svc.fenetreDuMoment("aprem", {}, FUSEAU, MAINTENANT);
  assert.deepEqual([f.de, f.a], ["12:00", "17:00"]);
  assert.equal(f.debut.toISOString(), "2026-12-09T11:00:00.000Z");
});

test("fenêtre : jour + heure précis = une heure à partir de l'heure choisie", () => {
  const f = svc.fenetreDuMoment("precis", { jour: "2026-12-10", heure: "15:30" }, FUSEAU, MAINTENANT);
  assert.deepEqual([f.date, f.de, f.a], ["2026-12-10", "15:30", "16:30"]);
  assert.throws(() => svc.fenetreDuMoment("precis", { jour: "2026-12-09", heure: "08:00" }, FUSEAU, MAINTENANT));
  assert.throws(() => svc.fenetreDuMoment("inconnu", {}, FUSEAU, MAINTENANT));
});

test("fenêtre : demain = journée du lendemain", () => {
  const f = svc.fenetreDuMoment("demain", {}, FUSEAU, MAINTENANT);
  assert.equal(f.date, "2026-12-10");
});

/* ---------------------------- Classement ---------------------------- */

test("classement : note pondérée par le nombre d'avis, sans avis en dernier, 4 au plus", () => {
  const c = (id, note, avis, h) => ({ medecin_id: id, note_moyenne: note, nombre_avis: avis, creneau: { debut: `2026-12-09T${h}:00:00Z` } });
  const classes = svc.classerMedecins([
    c("sans-avis-tot", null, 0, "10"),
    c("deux-avis-5", 5, 2, "11"),
    c("quarante-avis-4.7", 4.7, 40, "12"),
    c("sans-avis-tard", null, 0, "15"),
    c("dix-avis-3", 3, 10, "09"),
  ]);
  assert.deepEqual(
    classes.map((m) => m.medecin_id),
    ["quarante-avis-4.7", "deux-avis-5", "dix-avis-3", "sans-avis-tot"]
  );
});

test("médecins disponibles : seulement ceux qui ont une case libre et la prise de RDV ouverte", async () => {
  medecins = [medecin("med-a", { note: 4.5, avis: 12 }), medecin("med-b"), medecin("med-ferme", { note: 5, avis: 50 }), medecin("med-c", { note: 4.9, avis: 30 })];
  creneauxLibres.set("med-a", { creneau_id: "c-a", debut: "2026-12-09T10:00:00.000Z", fin: "2026-12-09T10:30:00.000Z" });
  creneauxLibres.set("med-b", { creneau_id: "c-b", debut: "2026-12-09T11:00:00.000Z" });
  creneauxLibres.set("med-ferme", { creneau_id: "c-f", debut: "2026-12-09T11:00:00.000Z" });
  const r = await svc.medecinsDisponibles({ specialite_id: "spe-gen", ville_id: "ville-dla", moment: "asap" }, MAINTENANT);
  assert.deepEqual(r.medecins.map((m) => m.medecin_id), ["med-a", "med-b"]);
  assert.equal(r.medecins[0].creneau.creneau_id, "c-a");
  assert.equal(r.medecins[0].tarif_indicatif, 15000);
  assert.equal(r.medecins[0].telephone, undefined, "le téléphone du médecin n'est jamais montré au patient");
});

/* ------------------------------ Envoi ------------------------------ */

test("envoi : urgence créée avec le médecin choisi et son créneau, WhatsApp d'accusé", async () => {
  medecins = [medecin("med-a", { note: 4.5, avis: 12 })];
  creneauxLibres.set("med-a", { creneau_id: "c-a", debut: "2026-12-09T10:00:00.000Z" });
  const u = await svc.creerConsultationUrgente(
    { patient_id: "pat-1" },
    { specialite_id: "spe-gen", ville_id: "ville-dla", moment: "asap", medecin_id: "med-a" },
    MAINTENANT
  );
  assert.equal(u.statut, "nouvelle");
  assert.equal(u.numero, "U-0142");
  assert.equal(urgences[0].date_souhaitee.toISOString(), "2026-12-09T10:00:00.000Z");
  assert.equal(urgences[0].medecins_affiches.length, 1);
  assert.equal(whatsapps[0].code, "urgence_recue");
});

test("envoi : aucun médecin libre -> l'urgence part quand même sans médecin", async () => {
  const u = await svc.creerConsultationUrgente(
    { patient_id: "pat-1" },
    { specialite_id: "spe-gen", ville_id: "ville-dla", moment: "asap" },
    MAINTENANT
  );
  assert.equal(u.medecin_choisi, null);
  assert.deepEqual(urgences[0].medecins_affiches, []);
});

test("envoi : médecin qui n'est plus libre -> 409, et une seule urgence en cours par patient", async () => {
  await assert.rejects(
    svc.creerConsultationUrgente({ patient_id: "pat-1" }, { specialite_id: "spe-gen", ville_id: "ville-dla", moment: "asap", medecin_id: "med-x" }, MAINTENANT),
    (e) => e.code === "MEDECIN_INDISPONIBLE"
  );
  await svc.creerConsultationUrgente({ patient_id: "pat-1" }, { specialite_id: "spe-gen", ville_id: "ville-dla", moment: "asap" }, MAINTENANT);
  await assert.rejects(
    svc.creerConsultationUrgente({ patient_id: "pat-1" }, { specialite_id: "spe-gen", ville_id: "ville-dla", moment: "asap" }, MAINTENANT),
    (e) => e.code === "URGENCE_EN_COURS"
  );
});

/* -------------------------- Back-office --------------------------- */

async function urgenceAvecDeuxMedecins() {
  medecins = [medecin("med-a", { note: 4.5, avis: 12 }), medecin("med-b", { note: 4, avis: 3 })];
  creneauxLibres.set("med-a", { creneau_id: "c-a", debut: "2026-12-09T13:00:00.000Z" });
  creneauxLibres.set("med-b", { creneau_id: "c-b", debut: "2026-12-09T14:00:00.000Z" });
  await svc.creerConsultationUrgente(
    { patient_id: "pat-1" },
    { specialite_id: "spe-gen", ville_id: "ville-dla", moment: "asap", medecin_id: "med-a" },
    MAINTENANT
  );
  return urgences[0].urgence_id;
}

const ADMIN = { utilisateur_id: "u-admin", role: "admin" };

test("prise en charge : un seul admin à la fois (sauf reprise forcée)", async () => {
  const id = await urgenceAvecDeuxMedecins();
  await svc.prendreEnCharge(id, ADMIN, {}, MAINTENANT);
  assert.equal(urgences[0].statut, "en_cours");
  assert.equal(urgences[0].pris_en_charge_par, "Awa Admin");
  await assert.rejects(svc.prendreEnCharge(id, { utilisateur_id: "u-autre" }, {}, MAINTENANT), (e) => e.code === "DEJA_PRISE");
});

test("urgence acceptée : RDV physique « cree », délai 24 h, case réservée, lien WhatsApp", async () => {
  const id = await urgenceAvecDeuxMedecins();
  whatsapps.length = 0;
  const { urgence, lien } = await svc.attribuerMedecin(id, ADMIN, {}, MAINTENANT);
  assert.equal(urgence.statut, "lien_envoye");
  assert.equal(rdvs.length, 1);
  assert.equal(rdvs[0].type_rdv, "physique");
  assert.equal(rdvs[0].statut, "cree");
  assert.equal(rdvs[0].medecin_id, "med-a");
  assert.equal(rdvs[0].delai_confirmation_heures, 24);
  assert.equal(rdvs[0].date_creneau.toISOString(), "2026-12-09T13:00:00.000Z");
  assert.equal(reservations[0].rdv_id, rdvs[0].rdv_id);
  // Échéance = min(création + 24 h, heure du RDV) : ici l'heure du RDV.
  assert.equal(urgences[0].jeton_expire_le.toISOString(), "2026-12-09T13:00:00.000Z");
  assert.match(lien, /\/urgence\/[A-Za-z0-9_-]{20,}$/);
  const jeton = lien.split("/").pop();
  assert.equal(urgences[0].jeton_hash, svc.empreinteJeton(jeton), "seule l'empreinte du jeton est stockée");
  assert.equal(whatsapps[0].code, "urgence_acceptee");
  assert.equal(whatsapps[0].variables.lien, lien);
  assert.equal(notifications[0].type, "consultation_urgente_acceptee");
});

test("médecin indisponible : l'admin propose un autre médecin affiché (application + WhatsApp)", async () => {
  const id = await urgenceAvecDeuxMedecins();
  whatsapps.length = 0;
  const { urgence } = await svc.attribuerMedecin(id, ADMIN, { medecin_id: "med-b" }, MAINTENANT);
  assert.equal(urgence.statut, "proposee");
  assert.equal(rdvs[0].medecin_id, "med-b");
  assert.equal(rdvs[0].date_creneau.toISOString(), "2026-12-09T14:00:00.000Z");
  assert.equal(notifications[0].type, "consultation_urgente_proposee");
  assert.equal(whatsapps[0].code, "urgence_proposee");
});

test("médecin pris entre-temps : 409 et aucun RDV", async () => {
  const id = await urgenceAvecDeuxMedecins();
  etat.medecinOccupe = true;
  await assert.rejects(svc.attribuerMedecin(id, ADMIN, {}, MAINTENANT), (e) => e.code === "MEDECIN_INDISPONIBLE");
  assert.equal(rdvs.length, 0);
});

test("médecin hors liste sans heure convenue : l'heure est exigée", async () => {
  const id = await urgenceAvecDeuxMedecins();
  medecins.push(medecin("med-z"));
  await assert.rejects(svc.attribuerMedecin(id, ADMIN, { medecin_id: "med-z" }, MAINTENANT), (e) => e.code === "HEURE_REQUISE");
  const { urgence } = await svc.attribuerMedecin(id, ADMIN, { medecin_id: "med-z", jour: "2026-12-09", heure: "16:00" }, MAINTENANT);
  assert.equal(urgence.statut, "proposee");
  assert.equal(rdvs[0].date_creneau.toISOString(), "2026-12-09T15:00:00.000Z");
});

test("refus de la proposition par le patient : RDV annulé, créneau libéré, urgence rendue à l'équipe", async () => {
  const id = await urgenceAvecDeuxMedecins();
  const { lien } = await svc.attribuerMedecin(id, ADMIN, { medecin_id: "med-b" }, MAINTENANT);
  await svc.refuserProposition({ jeton: lien.split("/").pop() }, MAINTENANT);
  assert.equal(rdvs[0].statut, "annule");
  assert.equal(rdvs[0].annule_par, "patient");
  assert.deepEqual(liberations, [rdvs[0].rdv_id]);
  assert.equal(urgences[0].statut, "nouvelle");
  assert.equal(urgences[0].jeton_hash, null);
});

test("refus par l'équipe : patient prévenu, RDV en attente annulé", async () => {
  const id = await urgenceAvecDeuxMedecins();
  await svc.refuserUrgence(id, ADMIN, { motif: "aucun médecin joignable" }, MAINTENANT);
  assert.equal(urgences[0].statut, "refusee");
  assert.equal(notifications.at(-1).type, "consultation_urgente_refusee");
  assert.equal(whatsapps.at(-1).code, "urgence_refusee");
});

/* ------------------------ Statut suivi par le RDV ------------------------ */

test("statut effectif : payé, expiré ou annulé selon le RDV", () => {
  const u = (statutRdv, motif = null) => ({ statut: "lien_envoye", rendez_vous: { statut: statutRdv, motif_annulation: motif } });
  assert.equal(svc.statutEffectif(u("cree")), "lien_envoye");
  assert.equal(svc.statutEffectif(u("confirme")), "payee");
  assert.equal(svc.statutEffectif(u("annule", "delai_confirmation_expire")), "expiree");
  assert.equal(svc.statutEffectif(u("annule", "autre")), "annulee");
  assert.equal(svc.statutEffectif({ statut: "refusee", rendez_vous: null }), "refusee");
});

test("paiement confirmé : urgence payée, confirmation in-app + WhatsApp avec la facture", async () => {
  const id = await urgenceAvecDeuxMedecins();
  await svc.attribuerMedecin(id, ADMIN, {}, MAINTENANT);
  whatsapps.length = 0;
  notifications.length = 0;
  assert.equal(await svc.apresPaiementRdv(rdvs[0].rdv_id, MAINTENANT), true);
  assert.equal(urgences[0].statut, "payee");
  assert.equal(notifications[0].type, "consultation_urgente_payee");
  assert.equal(whatsapps[0].code, "urgence_payee");
  assert.equal(await svc.apresPaiementRdv("rdv-sans-urgence", MAINTENANT), false);
});

test("depuis la fiche : le médecin demandé, même hors des 4 mieux notés, passe en tête s'il est libre", async () => {
  medecins = ["m1", "m2", "m3", "m4"].map((id) => medecin(id, { note: 4.9, avis: 100 }));
  medecins.push(medecin("med-fiche"));
  for (const m of medecins) creneauxLibres.set(m.medecin_id, { creneau_id: `c-${m.medecin_id}`, debut: "2026-12-09T13:00:00.000Z" });
  const r = await svc.medecinsDisponibles({ specialite_id: "spe-gen", ville_id: "ville-dla", moment: "asap", medecin_id: "med-fiche" }, MAINTENANT);
  assert.equal(r.medecins.some((m) => m.medecin_id === "med-fiche"), false);
  assert.equal(r.medecin_demande.medecin_id, "med-fiche");
  await svc.creerConsultationUrgente(
    { patient_id: "pat-1" },
    { specialite_id: "spe-gen", ville_id: "ville-dla", moment: "asap", medecin_id: "med-fiche" },
    MAINTENANT
  );
  assert.deepEqual(urgences[0].medecins_affiches.map((m) => m.medecin_id), ["med-fiche", "m1", "m2", "m3"]);
  assert.equal(urgences[0].medecin_choisi_id, "med-fiche");
});

test("PIN provisoire : envoyé sur WhatsApp, absent du journal, jamais relancé", async () => {
  const journal = [];
  db.messageWhatsapp = { update: async (q) => { journal.push(q); return {}; } };
  await svc.envoyerPinProvisoireUrgence({ utilisateur_id: "u-pat", prenom: "Marie", telephone: "+237677123456" }, "482915", "CM");
  assert.equal(whatsapps[0].code, "urgence_pin");
  assert.equal(whatsapps[0].variables.pin, "482915");
  assert.equal(whatsapps[0].destinataire, "+237677123456");
  assert.equal(journal[0].where.message_whatsapp_id, "msg-1");
  assert.equal(JSON.stringify(journal[0].data.contenu).includes("482915"), false, "le PIN n'est pas gardé");
  assert.equal(journal[0].data.relancable, false);
});

test("lien de paiement : session ouverte tant que le PIN est provisoire, refusée après le choix du PIN", async () => {
  const id = await urgenceAvecDeuxMedecins();
  const { lien } = await svc.attribuerMedecin(id, ADMIN, {}, MAINTENANT);
  const jeton = lien.split("/").pop();
  const compte = { utilisateur_id: "u-pat", statut_compte: "actif", pin_hash: "hash", pin_provisoire: true, role: { libelle: "patient" } };
  db.utilisateur = { findUnique: async () => compte };
  assert.equal((await svc.utilisateurPourSessionParJeton(jeton, MAINTENANT)).utilisateur_id, "u-pat");
  compte.pin_provisoire = false;
  await assert.rejects(svc.utilisateurPourSessionParJeton(jeton, MAINTENANT), (e) => e.code === "PIN_REQUIS");
});
