// src/tests/nombreMedecinsVillesSpecialites.test.js
// Recherche : nombre de médecins par ville et par spécialité, et tri du plus
// grand au plus petit nombre (égalité : ordre alphabétique).
//   GET /api/referentiels/villes?avec_nombre_medecins=1[&specialite_id=]
//   GET /api/specialites?avec_nombre_medecins=1
// Prisma est SIMULÉ : aucune base requise.
// Lancement : node --experimental-test-module-mocks --test src/tests/nombreMedecinsVillesSpecialites.test.js

import test, { mock } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";

// medecin.controller.js charge les modules JWT et Stripe, qui exigent leurs
// variables d'environnement : valeurs de test (la CI n'a pas de .env).
process.env.STRIPE_SECRET_KEY ??= "sk_test_simule";
const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
process.env.JWT_ACCESS_PRIVATE_KEY = privateKey.export({ type: "pkcs8", format: "pem" });
process.env.JWT_ACCESS_PUBLIC_KEY = publicKey.export({ type: "spki", format: "pem" });
delete process.env.JWT_ACCESS_PRIVATE_KEY_PATH;
delete process.env.JWT_ACCESS_PUBLIC_KEY_PATH;

const PAYS = "11111111-1111-1111-1111-111111111111";
const PEDIATRIE = "22222222-2222-2222-2222-222222222222";
const CARDIO = "33333333-3333-3333-3333-333333333333";
const OPHTALMO = "44444444-4444-4444-4444-444444444444";

// Villes rendues par ordre alphabétique, comme le ferait orderBy nom.
const villes = [
  { ville_id: "v-bafoussam", nom: "Bafoussam", pays_id: PAYS },
  { ville_id: "v-bertoua", nom: "Bertoua", pays_id: PAYS },
  { ville_id: "v-douala", nom: "Douala", pays_id: PAYS },
  { ville_id: "v-yaounde", nom: "Yaoundé", pays_id: PAYS },
];
const specialites = [
  { specialite_id: CARDIO, nom: "Cardiologie" },
  { specialite_id: OPHTALMO, nom: "Ophtalmologie" },
  { specialite_id: PEDIATRIE, nom: "Pédiatrie" },
];
// Médecins activés (le filtre d'activation est vérifié à part).
const medecins = [
  ...Array(3).fill({ ville_exercice_id: "v-douala", specialite_id: CARDIO }),
  { ville_exercice_id: "v-douala", specialite_id: PEDIATRIE },
  ...Array(2).fill({ ville_exercice_id: "v-yaounde", specialite_id: PEDIATRIE }),
  { ville_exercice_id: "v-bafoussam", specialite_id: PEDIATRIE },
];

let dernierWhereMedecins = null;
function grouper(by, where) {
  dernierWhereMedecins = where;
  const lignes = where.specialite_id ? medecins.filter((m) => m.specialite_id === where.specialite_id) : medecins;
  const comptes = new Map();
  for (const m of lignes) comptes.set(m[by], (comptes.get(m[by]) ?? 0) + 1);
  return [...comptes].map(([cle, n]) => ({ [by]: cle, _count: { _all: n } }));
}

const prismaSimule = {
  pays: { findUnique: async ({ where }) => (where.pays_id === PAYS ? { pays_id: PAYS } : null) },
  ville: { findMany: async () => villes.map((v) => ({ ...v })) },
  specialite: { findMany: async () => specialites.map((s) => ({ ...s })) },
  medecin: { groupBy: async ({ by, where }) => grouper(by[0], where) },
};
mock.module("../lib/prisma.js", { defaultExport: prismaSimule });

const { listerVilles } = await import("../controllers/referentiels.controller.js");
const { listerSpecialites } = await import("../controllers/medecin.controller.js");

async function appeler(handler, query) {
  let corps = null;
  let statut = null;
  const res = { status(s) { statut = s; return this; }, json(c) { corps = c; return this; } };
  await handler({ query }, res, (err) => { throw err; });
  return { statut, corps };
}

test("villes : nombre de médecins, trié décroissant puis par nom, 0 compris", async () => {
  const { statut, corps } = await appeler(listerVilles, { pays_id: PAYS, avec_nombre_medecins: "1" });
  assert.equal(statut, 200);
  assert.deepEqual(
    corps.villes.map((v) => [v.nom, v.nombre_medecins]),
    [["Douala", 4], ["Yaoundé", 2], ["Bafoussam", 1], ["Bertoua", 0]],
  );
  // Seuls les médecins activés du pays sont comptés.
  assert.ok(dernierWhereMedecins.AND?.length, "filtre d'activation attendu");
  assert.deepEqual(dernierWhereMedecins.ville_exercice, { pays_id: PAYS });
});

test("villes : avec une spécialité, seuls ses médecins comptent et le tri suit", async () => {
  const { corps } = await appeler(listerVilles, { pays_id: PAYS, avec_nombre_medecins: "1", specialite_id: PEDIATRIE });
  assert.deepEqual(
    corps.villes.map((v) => [v.nom, v.nombre_medecins]),
    [["Yaoundé", 2], ["Bafoussam", 1], ["Douala", 1], ["Bertoua", 0]],
  );
});

test("villes : spécialité mal formée ignorée, sans compteur la réponse est inchangée", async () => {
  const { corps } = await appeler(listerVilles, { pays_id: PAYS, avec_nombre_medecins: "1", specialite_id: "pas-un-uuid" });
  assert.equal(corps.villes[0].nom, "Douala");
  assert.equal(dernierWhereMedecins.specialite_id, undefined);

  const sans = await appeler(listerVilles, { pays_id: PAYS });
  assert.deepEqual(sans.corps.villes.map((v) => v.nom), ["Bafoussam", "Bertoua", "Douala", "Yaoundé"]);
  assert.equal(sans.corps.villes[0].nombre_medecins, undefined);
});

test("spécialités : triées par nombre décroissant, égalité par nom, 0 en fin", async () => {
  // Un pédiatre de plus : Pédiatrie (5) passe devant Cardiologie (3).
  medecins.push({ ville_exercice_id: "v-bertoua", specialite_id: PEDIATRIE });
  try {
    const { corps } = await appeler(listerSpecialites, { avec_nombre_medecins: "1" });
    assert.deepEqual(
      corps.specialites.map((s) => [s.nom, s.nombre_medecins]),
      [["Pédiatrie", 5], ["Cardiologie", 3], ["Ophtalmologie", 0]],
    );
  } finally {
    medecins.pop();
  }
  // Un pédiatre de moins : 3 / 3, égalité départagée par le nom.
  const sauve = medecins.splice(medecins.findIndex((m) => m.specialite_id === PEDIATRIE), 1);
  try {
    const { corps } = await appeler(listerSpecialites, { avec_nombre_medecins: "1" });
    assert.deepEqual(corps.specialites.map((s) => s.nom), ["Cardiologie", "Pédiatrie", "Ophtalmologie"]);
  } finally {
    medecins.push(...sauve);
  }
});

test("spécialités : ?ville_id restreint le décompte à la ville d'exercice (UUID mal formé ignoré)", async () => {
  const VILLE = "55555555-5555-5555-5555-555555555555";
  await appeler(listerSpecialites, { avec_nombre_medecins: "1", pays_id: PAYS, ville_id: VILLE });
  assert.equal(dernierWhereMedecins.ville_exercice_id, VILLE);
  assert.equal(dernierWhereMedecins.pays_exercice_id, PAYS);

  await appeler(listerSpecialites, { avec_nombre_medecins: "1", ville_id: "pas-un-uuid" });
  assert.equal(dernierWhereMedecins.ville_exercice_id, undefined);
});
