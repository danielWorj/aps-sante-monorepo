// src/tests/delaiDemandeMedecin.test.js
// Page /medecin (13/12/2026) : délais du parcours « confirmation par le
// médecin avant paiement » (lib/delaiConfirmation.js, fonctions pures).
// Lancement : node --test src/tests/delaiDemandeMedecin.test.js

import test from "node:test";
import assert from "node:assert/strict";
import {
  delaiPaiementHeures,
  echeanceConfirmation,
  echeanceDemandeMedecin,
  phaseDemandeMedecin,
} from "../lib/delaiConfirmation.js";

const H = 3_600_000;
const T0 = new Date("2026-12-14T08:00:00Z");
const dans = (h) => new Date(T0.getTime() + h * H);

test("délai de paiement T selon le temps restant avant le RDV", () => {
  assert.equal(delaiPaiementHeures(dans(1), T0), 2);
  assert.equal(delaiPaiementHeures(dans(5.9), T0), 2);
  assert.equal(delaiPaiementHeures(dans(6), T0), 6);
  assert.equal(delaiPaiementHeures(dans(11), T0), 6);
  assert.equal(delaiPaiementHeures(dans(12), T0), 8);
  assert.equal(delaiPaiementHeures(dans(23), T0), 8);
  assert.equal(delaiPaiementHeures(dans(24), T0), 12);
  assert.equal(delaiPaiementHeures(dans(47), T0), 12);
  assert.equal(delaiPaiementHeures(dans(48), T0), 24);
  assert.equal(delaiPaiementHeures(dans(200), T0), 24);
});

test("phase identité : 30 min après la création, bornée par le RDV", () => {
  const rdv = { confirmation_medecin_requise: true, date_creation: T0, date_creneau: dans(72) };
  assert.equal(phaseDemandeMedecin(rdv), "identite");
  assert.equal(echeanceConfirmation(rdv).getTime(), T0.getTime() + 30 * 60_000);
  const proche = { ...rdv, date_creneau: dans(0.25) };
  assert.equal(echeanceDemandeMedecin(proche).getTime(), dans(0.25).getTime());
});

test("phase médecin : 4 h après l'OTP, bornée par le RDV", () => {
  const rdv = { confirmation_medecin_requise: true, date_creation: T0, identite_verifiee_le: dans(0.1), date_creneau: dans(72) };
  assert.equal(phaseDemandeMedecin(rdv), "medecin");
  assert.equal(echeanceConfirmation(rdv).getTime(), dans(4.1).getTime());
  assert.equal(echeanceDemandeMedecin({ ...rdv, date_creneau: dans(2) }).getTime(), dans(2).getTime());
});

test("phase paiement : T après la confirmation, au plus 24 h, bornée par le RDV", () => {
  const rdv = {
    confirmation_medecin_requise: true, date_creation: T0, identite_verifiee_le: T0,
    confirme_medecin_le: dans(1), delai_confirmation_heures: 12, date_creneau: dans(40),
  };
  assert.equal(phaseDemandeMedecin(rdv), "paiement");
  assert.equal(echeanceConfirmation(rdv).getTime(), dans(13).getTime());
  assert.equal(echeanceDemandeMedecin({ ...rdv, delai_confirmation_heures: 99 }).getTime(), dans(25).getTime());
  assert.equal(echeanceDemandeMedecin({ ...rdv, delai_confirmation_heures: 2, date_creneau: dans(2) }).getTime(), dans(2).getTime());
});

test("un RDV classique garde son délai du pays", () => {
  const rdv = { date_creation: T0, date_creneau: dans(72), delai_confirmation_heures: 4 };
  assert.equal(echeanceConfirmation(rdv).getTime(), dans(4).getTime());
});
