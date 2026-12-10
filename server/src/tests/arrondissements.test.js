// src/tests/arrondissements.test.js
// Arrondissements (regroupement de villes) et détection de la ville :
//   POST/PUT /api/referentiels/villes  (arrondissement_nom / arrondissement_id)
//   GET /api/referentiels/villes?arrondissement_id=
//   GET /api/referentiels/arrondissements?pays_id=
//   GET /api/referentiels/villes/detecter?lat=&lng=
//   ?arrondissement_id= des annuaires (lib/filtreArrondissement.js)
// Prisma est SIMULÉ : aucune base requise.
// Lancement : node --experimental-test-module-mocks --test src/tests/arrondissements.test.js

import test, { mock } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";

// Les contrôleurs chargés plus bas importent les modules JWT et Stripe, qui
// exigent leurs variables d'environnement : valeurs de test (la CI n'a pas de .env).
process.env.STRIPE_SECRET_KEY ??= "sk_test_simule";
const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
process.env.JWT_ACCESS_PRIVATE_KEY = privateKey.export({ type: "pkcs8", format: "pem" });
process.env.JWT_ACCESS_PUBLIC_KEY = publicKey.export({ type: "spki", format: "pem" });
delete process.env.JWT_ACCESS_PRIVATE_KEY_PATH;
delete process.env.JWT_ACCESS_PUBLIC_KEY_PATH;

const CM = "11111111-1111-1111-1111-111111111111";
const AUTRE_PAYS = "99999999-9999-9999-9999-999999999999";
const ARR_MFOUNDI = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";

let arrondissements;
let villes;
let dernierWhereVilles;

function reinitialiser() {
  arrondissements = [{ arrondissement_id: ARR_MFOUNDI, pays_id: CM, nom: "Mfoundi" }];
  villes = [
    // Coordonnées Google (centre-ville) : Yaoundé et Douala.
    { ville_id: "v-yaounde", nom: "Yaoundé", pays_id: CM, latitude: 3.848, longitude: 11.502, arrondissement_id: ARR_MFOUNDI },
    { ville_id: "v-douala", nom: "Douala", pays_id: CM, latitude: 4.051, longitude: 9.768, arrondissement_id: null },
    // Ville saisie à la main : pas de coordonnées.
    { ville_id: "v-kribi", nom: "Kribi", pays_id: CM, latitude: null, longitude: null, arrondissement_id: null },
  ];
  dernierWhereVilles = null;
}
reinitialiser();

const avecArrondissement = (v) => ({ ...v, arrondissement: arrondissements.find((a) => a.arrondissement_id === v.arrondissement_id) ?? null });
const memeNom = (a, b) => a.toLowerCase() === b.toLowerCase();

const prismaSimule = {
  pays: {
    findUnique: async ({ where }) => {
      if (where.pays_id) return [CM, AUTRE_PAYS].includes(where.pays_id) ? { pays_id: where.pays_id } : null;
      if (where.code_iso2) return where.code_iso2 === "CM" ? { pays_id: CM, code_iso2: "CM", nom: "Cameroun" } : null;
      return null;
    },
  },
  arrondissement: {
    findUnique: async ({ where }) => arrondissements.find((a) => a.arrondissement_id === where.arrondissement_id) ?? null,
    findFirst: async ({ where }) =>
      arrondissements.find((a) => a.pays_id === where.pays_id && memeNom(a.nom, where.nom.equals)
        && (!where.NOT || a.arrondissement_id !== where.NOT.arrondissement_id)) ?? null,
    create: async ({ data }) => {
      const a = { arrondissement_id: `bbbbbbbb-bbbb-bbbb-bbbb-00000000000${arrondissements.length}`, ...data };
      arrondissements.push(a);
      return a;
    },
    findMany: async ({ where }) =>
      arrondissements
        .filter((a) => !where.pays_id || a.pays_id === where.pays_id)
        .map((a) => ({ ...a, _count: { villes: villes.filter((v) => v.arrondissement_id === a.arrondissement_id).length } })),
  },
  ville: {
    findMany: async ({ where }) => {
      dernierWhereVilles = where;
      return villes
        .filter((v) => (!where?.pays_id || v.pays_id === where.pays_id) && (!where?.arrondissement_id || v.arrondissement_id === where.arrondissement_id))
        .map(avecArrondissement);
    },
    findUnique: async ({ where }) => villes.find((v) => v.ville_id === where.ville_id) ?? null,
    create: async ({ data }) => {
      const v = { ville_id: `v-${villes.length}`, latitude: null, longitude: null, arrondissement_id: null, ...data };
      villes.push(v);
      return avecArrondissement(v);
    },
    update: async ({ where, data }) => {
      const v = villes.find((x) => x.ville_id === where.ville_id);
      Object.assign(v, data);
      return avecArrondissement(v);
    },
  },
};
mock.module("../lib/prisma.js", { defaultExport: prismaSimule });

const {
  creerVille,
  modifierVille,
  listerVilles,
  listerArrondissements,
  detecterVilleParPosition,
} = await import("../controllers/referentiels.controller.js");
const { lireFiltreArrondissement } = await import("../lib/filtreArrondissement.js");

async function appeler(handler, { query = {}, body = {}, params = {} } = {}) {
  let corps = null;
  let statut = null;
  const res = { status(s) { statut = s; return this; }, json(c) { corps = c; return this; } };
  await handler({ query, body, params }, res, (err) => { throw err; });
  return { statut, corps };
}

test("création de ville : arrondissement_nom existant réutilisé (casse ignorée)", async () => {
  reinitialiser();
  const { statut, corps } = await appeler(creerVille, { body: { pays_id: CM, nom: "Soa", arrondissement_nom: "  mfoundi " } });
  assert.equal(statut, 201);
  assert.equal(corps.ville.arrondissement_id, ARR_MFOUNDI);
  assert.equal(arrondissements.length, 1, "aucun doublon créé");
});

test("création de ville : arrondissement_nom inconnu créé dans le pays", async () => {
  reinitialiser();
  const { statut, corps } = await appeler(creerVille, { body: { pays_id: CM, nom: "Mbankomo", arrondissement_nom: "Méfou-et-Akono" } });
  assert.equal(statut, 201);
  assert.equal(arrondissements.length, 2);
  assert.equal(corps.ville.arrondissement.nom, "Méfou-et-Akono");
  assert.equal(corps.ville.arrondissement.pays_id, CM);
});

test("modification : arrondissement d'un autre pays refusé, chaîne vide = retiré", async () => {
  reinitialiser();
  arrondissements.push({ arrondissement_id: "cccccccc-cccc-cccc-cccc-cccccccccccc", pays_id: AUTRE_PAYS, nom: "Ailleurs" });
  const refus = await appeler(modifierVille, { params: { id: "v-douala" }, body: { arrondissement_id: "cccccccc-cccc-cccc-cccc-cccccccccccc" } });
  assert.equal(refus.statut, 400);

  const retrait = await appeler(modifierVille, { params: { id: "v-yaounde" }, body: { arrondissement_nom: "" } });
  assert.equal(retrait.statut, 200);
  assert.equal(retrait.corps.ville.arrondissement_id, null);
});

test("modification sans champ arrondissement : rattachement inchangé", async () => {
  reinitialiser();
  const { corps } = await appeler(modifierVille, { params: { id: "v-yaounde" }, body: { nom: "Yaoundé" } });
  assert.equal(corps.ville.arrondissement_id, ARR_MFOUNDI);
});

test("liste des villes : filtre arrondissement_id et arrondissement renvoyé", async () => {
  reinitialiser();
  const { corps } = await appeler(listerVilles, { query: { pays_id: CM, arrondissement_id: ARR_MFOUNDI } });
  assert.deepEqual(corps.villes.map((v) => v.nom), ["Yaoundé"]);
  assert.equal(corps.villes[0].arrondissement.nom, "Mfoundi");

  await appeler(listerVilles, { query: { arrondissement_id: "pas-un-uuid" } });
  assert.equal(dernierWhereVilles.arrondissement_id, undefined, "UUID mal formé ignoré");
});

test("liste des arrondissements : nombre de villes", async () => {
  reinitialiser();
  const { corps } = await appeler(listerArrondissements, { query: { pays_id: CM } });
  assert.deepEqual(corps.arrondissements, [{ arrondissement_id: ARR_MFOUNDI, pays_id: CM, nom: "Mfoundi", nombre_villes: 1 }]);
});

test("détection : ville connue la plus proche (coordonnées)", async () => {
  reinitialiser();
  // Quartier Bastos, Yaoundé.
  const { statut, corps } = await appeler(detecterVilleParPosition, { query: { lat: "3.89", lng: "11.51" } });
  assert.equal(statut, 200);
  assert.equal(corps.ville.nom, "Yaoundé");
  assert.equal(corps.ville.arrondissement.nom, "Mfoundi");
});

test("détection : repli sur le nom quand la ville n'a pas de coordonnées", async () => {
  reinitialiser();
  // Kribi (aucune ville du référentiel avec coordonnées à moins de 40 km).
  const { statut, corps } = await appeler(detecterVilleParPosition, { query: { lat: "2.94", lng: "9.91" } });
  assert.equal(statut, 200);
  assert.equal(corps.ville.nom, "Kribi");
});

test("détection : paramètres invalides et position hors périmètre", async () => {
  reinitialiser();
  assert.equal((await appeler(detecterVilleParPosition, { query: { lat: "abc", lng: "1" } })).statut, 400);
  // Paris : pays hors périmètre.
  assert.equal((await appeler(detecterVilleParPosition, { query: { lat: "48.85", lng: "2.35" } })).statut, 404);
});

test("filtre des annuaires : relation vers la ville, UUID vérifié", () => {
  assert.deepEqual(lireFiltreArrondissement({}), { where: {} });
  assert.deepEqual(lireFiltreArrondissement({ arrondissement_id: ARR_MFOUNDI }), { where: { ville: { arrondissement_id: ARR_MFOUNDI } } });
  assert.deepEqual(
    lireFiltreArrondissement({ arrondissement_id: ARR_MFOUNDI }, "ville_exercice"),
    { where: { ville_exercice: { arrondissement_id: ARR_MFOUNDI } } },
  );
  assert.ok(lireFiltreArrondissement({ arrondissement_id: "x" }).erreur);
});
