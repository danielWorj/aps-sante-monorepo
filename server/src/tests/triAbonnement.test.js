// src/tests/triAbonnement.test.js
// Annuaires : fiches abonnées (payées) d'abord, du niveau le plus haut au
// plus bas, ordre d'origine conservé à rang égal.
// Lancement : node --test src/tests/triAbonnement.test.js

import test from "node:test";
import assert from "node:assert/strict";

import { rangPaye, trierPayantsDabord } from "../lib/triAbonnement.js";

test("rangPaye : seul un abonnement actif compte", () => {
  assert.equal(rangPaye({ statut_abonnement: "actif", niveau_rang: 2 }), 2);
  assert.equal(rangPaye({ statut_abonnement: "actif" }), 1);
  for (const statut of ["aucun", "grace", "gratuite", "non_requis"]) {
    assert.equal(rangPaye({ statut_abonnement: statut, niveau_rang: 3 }), 0, statut);
  }
  assert.equal(rangPaye(undefined), 0);
});

test("trierPayantsDabord : rang décroissant, tri stable", () => {
  const fiches = [
    { nom: "A", rang: 0 }, { nom: "B", rang: 1 }, { nom: "C", rang: 0 },
    { nom: "D", rang: 2 }, { nom: "E", rang: 1 }, { nom: "F", rang: 0 },
  ];
  const triees = trierPayantsDabord(fiches, (f) => f.rang);
  assert.deepEqual(triees.map((f) => f.nom), ["D", "B", "E", "A", "C", "F"]);
  assert.deepEqual(fiches.map((f) => f.nom), ["A", "B", "C", "D", "E", "F"], "liste d'origine intacte");
});
