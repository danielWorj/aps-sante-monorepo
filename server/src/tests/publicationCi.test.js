// src/tests/publicationCi.test.js
// Jeton de publication de l'APK par le pipeline (POST /apks/publication-ci).
// Lancement : node --test src/tests/publicationCi.test.js

import test from "node:test";
import assert from "node:assert/strict";
import { authentifierPublicationCi } from "../middlewares/publicationCi.middleware.js";

const JETON = "x".repeat(40);

function appeler(autorisation) {
  const res = { statut: 200, status(c) { this.statut = c; return this; }, json(o) { this.corps = o; return this; } };
  let suivant = false;
  authentifierPublicationCi({ headers: autorisation ? { authorization: autorisation } : {} }, res, () => { suivant = true; });
  return { statut: res.statut, suivant };
}

test("sans variable configurée : route coupée (404)", () => {
  delete process.env.JETON_PUBLICATION_APK;
  assert.deepEqual(appeler(`Bearer ${JETON}`), { statut: 404, suivant: false });
});

test("jeton trop court côté serveur : route coupée (404)", () => {
  process.env.JETON_PUBLICATION_APK = "court";
  assert.deepEqual(appeler("Bearer court"), { statut: 404, suivant: false });
});

test("jeton absent ou faux : 401", () => {
  process.env.JETON_PUBLICATION_APK = JETON;
  assert.deepEqual(appeler(undefined), { statut: 401, suivant: false });
  assert.deepEqual(appeler(`Bearer ${"y".repeat(40)}`), { statut: 401, suivant: false });
  assert.deepEqual(appeler(JETON), { statut: 401, suivant: false });
});

test("bon jeton : la requête continue", () => {
  process.env.JETON_PUBLICATION_APK = JETON;
  assert.deepEqual(appeler(`Bearer ${JETON}`), { statut: 200, suivant: true });
});
