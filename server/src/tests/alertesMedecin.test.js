// src/tests/alertesMedecin.test.js
// Alertes de l'espace médecin (maquette mobile/modifications-client-express.html) :
//   - rappel « disponibilités vides » (services/agendaVide.service.js) ;
//   - alarme des demandes à confirmer (services/alarmeMedecin.service.js).
// Prisma est SIMULÉ par un faux client passé en paramètre : aucune base requise.
// Lancement : node --experimental-test-module-mocks --test src/tests/alertesMedecin.test.js

import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";

// Les modules importés chargent la configuration JWT et Stripe : valeurs de
// test (la CI n'a pas de .env).
process.env.STRIPE_SECRET_KEY ??= "sk_test_simule";
const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
process.env.JWT_ACCESS_PRIVATE_KEY = privateKey.export({ type: "pkcs8", format: "pem" });
process.env.JWT_ACCESS_PUBLIC_KEY = publicKey.export({ type: "spki", format: "pem" });
delete process.env.JWT_ACCESS_PRIVATE_KEY_PATH;
delete process.env.JWT_ACCESS_PUBLIC_KEY_PATH;

const { decisionRappel, plageAgenda, etatAgendaMedecin } = await import("../services/agendaVide.service.js");
const { analyserElements, listerAlarmesMedecin, ajournerAlarmes, RELANCE_MINUTES } = await import("../services/alarmeMedecin.service.js");

const JOUR = 86_400_000;
const MAINTENANT = new Date("2026-12-13T09:00:00Z");
const UUID_A = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const UUID_B = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";

/* --------------------------- agenda vide --------------------------- */

test("agenda vide : premier rappel quand aucun créneau libre", () => {
  assert.equal(decisionRappel({ creneauxLibres: 0, dernierRappel: null, maintenant: MAINTENANT }), "rappeler");
});

test("agenda vide : pas de second rappel avant 7 jours", () => {
  const il_y_a_3_jours = new Date(MAINTENANT.getTime() - 3 * JOUR);
  assert.equal(decisionRappel({ creneauxLibres: 0, dernierRappel: il_y_a_3_jours, maintenant: MAINTENANT }), "rien");
  const il_y_a_7_jours = new Date(MAINTENANT.getTime() - 7 * JOUR);
  assert.equal(decisionRappel({ creneauxLibres: 0, dernierRappel: il_y_a_7_jours, maintenant: MAINTENANT }), "rappeler");
});

test("agenda vide : des créneaux libres remettent le compteur à zéro", () => {
  assert.equal(decisionRappel({ creneauxLibres: 4, dernierRappel: MAINTENANT, maintenant: MAINTENANT }), "reinitialiser");
  assert.equal(decisionRappel({ creneauxLibres: 4, dernierRappel: null, maintenant: MAINTENANT }), "rien");
});

test("agenda vide : plage = aujourd'hui (date UTC) + 7 jours", () => {
  const { debut, fin } = plageAgenda(MAINTENANT);
  assert.equal(debut.toISOString(), "2026-12-13T00:00:00.000Z");
  assert.equal(fin.toISOString(), "2026-12-20T00:00:00.000Z");
});

test("agenda vide : état du bandeau", async () => {
  let where;
  const db = { creneauAgenda: { count: async (a) => { where = a.where; return 0; } } };
  const etat = await etatAgendaMedecin(UUID_A, MAINTENANT, db);
  assert.deepEqual(etat, { vide: true, jours: 7, creneaux_libres: 0 });
  assert.equal(where.statut, "disponible");
  assert.equal(where.medecin_id, UUID_A);
});

/* ------------------------------ alarme ----------------------------- */

test("alarme : validation des éléments à ajourner", () => {
  assert.deepEqual(analyserElements([{ type: "rdv", id: UUID_A }, { type: "demande_directe", id: UUID_B }]), { rdv: [UUID_A], directes: [UUID_B] });
  assert.ok(analyserElements([]).erreur);
  assert.ok(analyserElements([{ type: "rdv", id: "pas-un-uuid" }]).erreur);
  assert.ok(analyserElements([{ type: "autre", id: UUID_A }]).erreur);
});

function fauxDb({ medecin = { medecin_id: UUID_A }, rdvs = [], directes = [] } = {}) {
  const appels = { rdvWhere: null, offreWhere: null, majRdv: null, majOffre: null };
  return {
    appels,
    medecin: { findUnique: async () => medecin },
    rendezVous: {
      findMany: async (a) => { appels.rdvWhere = a.where; return rdvs; },
      updateMany: async (a) => { appels.majRdv = a; return { count: a.where.rdv_id.in.length }; },
    },
    offreRdv: {
      findMany: async (a) => { appels.offreWhere = a.where; return directes; },
      updateMany: async (a) => { appels.majOffre = a; return { count: a.where.offre_id.in.length }; },
    },
  };
}

test("alarme : compte non médecin -> null", async () => {
  assert.equal(await listerAlarmesMedecin("u", MAINTENANT, fauxDb({ medecin: null })), null);
});

test("alarme : RDV physiques payés non acceptés et demandes directes, le plus urgent d'abord", async () => {
  const db = fauxDb({
    rdvs: [{ rdv_id: UUID_A, date_creneau: new Date("2026-12-16T09:30:00Z"), type_rdv: "physique", patient: { utilisateur: { prenom: "Marie", nom: "Tchoua" } } }],
    directes: [{ offre_id: UUID_B, date_souhaitee: new Date("2026-12-14T10:00:00Z"), type_rdv: "physique", echeance_reponse_medecin: new Date("2026-12-14T08:00:00Z"), patient: null }],
  });
  const r = await listerAlarmesMedecin("u", MAINTENANT, db);
  assert.equal(r.alarmes.length, 2);
  assert.equal(r.alarmes[0].type, "demande_directe");
  assert.equal(r.alarmes[0].patient, "Un patient");
  assert.equal(r.alarmes[1].patient, "Marie Tchoua");
  assert.equal(r.duree_sonnerie_s, 60);
  assert.equal(r.relance_minutes, 30);
  // RDV physique payé non accepté, ou demande de la page /medecin à confirmer
  // (« cree » avec OTP validé) ; jamais un autre RDV non payé.
  const [paye, demande] = db.appels.rdvWhere.OR;
  assert.deepEqual(paye, { statut: "confirme", type_rdv: "physique", accepte_le: null });
  assert.equal(demande.statut, "cree");
  assert.equal(demande.confirmation_medecin_requise, true);
  assert.equal(demande.confirme_medecin_le, null);
  assert.equal(db.appels.offreWhere.statut, "en_attente_medecin");
  // Sonne si jamais ajourné ou si la relance est échue.
  assert.deepEqual(db.appels.rdvWhere.AND, [{ OR: [{ alarme_relance_le: null }, { alarme_relance_le: { lte: MAINTENANT } }] }]);
});

test("alarme : ajourner repousse de 30 min, seulement les éléments du médecin", async () => {
  const db = fauxDb();
  const r = await ajournerAlarmes("u", { rdv: [UUID_A], directes: [UUID_B] }, MAINTENANT, db);
  assert.equal(r.ajournes, 2);
  assert.equal(r.relance_le.getTime(), MAINTENANT.getTime() + RELANCE_MINUTES * 60_000);
  assert.equal(db.appels.majRdv.where.medecin_id, UUID_A);
  assert.equal(db.appels.majOffre.where.medecin_cible_id, UUID_A);
});
