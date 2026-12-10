// src/tests/inscriptionPinWhatsapp.test.js
// POST /api/auth/register-express avec pin_par_whatsapp (prise de RDV depuis
// la page Médecins mobile) : pas de PIN choisi, PIN PROVISOIRE généré et
// envoyé sur WhatsApp ; preuve du numéro exigée quand la vérification est
// active, consommée si elle est fournie.
// Prisma et les services sont SIMULÉS : aucune base requise.
// Lancement : node --experimental-test-module-mocks --test src/tests/inscriptionPinWhatsapp.test.js

import test, { mock, beforeEach } from "node:test";
import assert from "node:assert/strict";

const PAYS = "11111111-1111-1111-1111-111111111111";
const etat = { verificationActive: false, statutEnvoi: "envoye" };
const appels = { donneesPin: [], preuves: [], envois: [], crees: [], sessions: [] };

class ErreurPin extends Error {
  constructor(message, status = 400, code = "PIN") { super(message); this.status = status; this.code = code; }
}

mock.module("../lib/prisma.js", {
  defaultExport: {
    pays: { findUnique: async ({ where }) => (where.pays_id === PAYS ? { pays_id: PAYS, code_iso2: "CM" } : null) },
    role: { findUnique: async () => ({ role_id: "role-patient", libelle: "patient" }) },
    utilisateur: { findUnique: async () => null },
    $transaction: async (fn) => fn({
      utilisateur: {
        create: async ({ data }) => {
          appels.crees.push(data);
          return { ...data, utilisateur_id: "u-1", role: { libelle: "patient" } };
        },
      },
      patient: { create: async () => ({ patient_id: "p-1" }) },
    }),
  },
});
mock.module("../services/pin.service.js", {
  namedExports: {
    ErreurPin,
    genererPinProvisoire: () => "482913",
    verificationTelephoneActive: () => etat.verificationActive,
    donneesPinCreation: async (args) => {
      appels.donneesPin.push(args);
      return { telephone_connexion: "237690123456", telephone_verifie: false, pin_hash: `hash:${args.pin}`, pin_provisoire: args.provisoire };
    },
    exigerPreuve: async (preuve, objet, numero) => {
      if (!preuve) throw new ErreurPin("Confirmez d'abord votre numéro avec le code reçu.", 400, "PREUVE_TELEPHONE_REQUISE");
      appels.preuves.push({ preuve, objet, numero });
    },
  },
});
mock.module("../services/pinWhatsapp.service.js", {
  namedExports: {
    envoyerPinCompteWhatsapp: async (u, pin, iso) => { appels.envois.push({ u, pin, iso }); return { statut: etat.statutEnvoi }; },
  },
});
mock.module("../services/appareilConfiance.service.js", { namedExports: { faireConfianceAppareilRequete: async () => {} } });
mock.module("../services/compte.service.js", {
  namedExports: { EMAIL_REGEX: /^[^\s@]+@[^\s@]+\.[^\s@]+$/, normaliserEmail: (e) => String(e).trim().toLowerCase(), SALT_ROUNDS: 4 },
});
mock.module("../services/documentLegal.service.js", {
  namedExports: {
    MESSAGE_CGU_REFUSEES: "Acceptez les conditions.",
    cguRefusees: (corps) => corps.accepte_cgu !== true,
    enregistrerAcceptationsLegales: async () => {},
  },
});
mock.module("../controllers/pin.controller.js", {
  namedExports: {
    reponseSession: async (_req, res, utilisateur, message, options = {}) => {
      appels.sessions.push({ utilisateur, message, options });
      return res.status(200).json({ message, access_token: "jeton", ...(options.extra ?? {}) });
    },
    repondreErreurPin: (err, res) => res.status(err.status ?? 500).json({ message: err.message, code: err.code }),
  },
});

const { inscrireExpress } = await import("../controllers/inscriptionExpress.controller.js");

async function inscrire(corps) {
  let statut = null;
  let reponse = null;
  const res = { status(s) { statut = s; return this; }, json(c) { reponse = c; return this; }, cookie() { return this; } };
  await inscrireExpress({ body: corps, headers: {} }, res, (err) => { throw err; });
  return { statut, reponse };
}

const base = { prenom: "Aminata", nom: "Ngono", telephone: "690123456", pays_id: PAYS, accepte_cgu: true };

beforeEach(() => {
  etat.verificationActive = false;
  etat.statutEnvoi = "envoye";
  for (const k of Object.keys(appels)) appels[k].length = 0;
});

test("pin_par_whatsapp : PIN provisoire généré, compte provisoire, PIN envoyé sur WhatsApp", async () => {
  const { statut, reponse } = await inscrire({ ...base, pin_par_whatsapp: true });
  assert.equal(statut, 200);
  assert.equal(appels.donneesPin[0].pin, "482913");
  assert.equal(appels.donneesPin[0].provisoire, true);
  assert.equal(appels.crees[0].pin_provisoire, true);
  assert.equal(appels.envois.length, 1);
  assert.equal(appels.envois[0].pin, "482913");
  assert.equal(appels.envois[0].iso, "CM");
  assert.equal(reponse.pin_envoye, true);
  assert.equal(reponse.access_token, "jeton");
  assert.equal(appels.preuves.length, 0, "vérification coupée et aucune preuve : rien à consommer");
});

test("pin_par_whatsapp : vérification active => preuve exigée", async () => {
  etat.verificationActive = true;
  const { statut, reponse } = await inscrire({ ...base, pin_par_whatsapp: true });
  assert.equal(statut, 400);
  assert.equal(reponse.code, "PREUVE_TELEPHONE_REQUISE");
  assert.equal(appels.crees.length, 0);
  assert.equal(appels.envois.length, 0);
});

test("pin_par_whatsapp : preuve fournie => consommée, numéro vérifié", async () => {
  const { statut } = await inscrire({ ...base, pin_par_whatsapp: true, preuve_telephone: "preuve-1" });
  assert.equal(statut, 200);
  assert.deepEqual(appels.preuves[0], { preuve: "preuve-1", objet: "inscription", numero: "237690123456" });
  assert.equal(appels.crees[0].telephone_verifie, true);
});

test("pin_par_whatsapp : envoi WhatsApp en échec => compte créé, pin_envoye false", async () => {
  etat.statutEnvoi = "echec";
  const { statut, reponse } = await inscrire({ ...base, pin_par_whatsapp: true });
  assert.equal(statut, 200);
  assert.equal(reponse.pin_envoye, false);
});

test("sans pin_par_whatsapp : PIN toujours obligatoire, aucun envoi WhatsApp", async () => {
  const sans = await inscrire({ ...base });
  assert.equal(sans.statut, 400);
  const avec = await inscrire({ ...base, pin: "731946" });
  assert.equal(avec.statut, 200);
  assert.equal(appels.donneesPin.at(-1).provisoire, false);
  assert.equal(appels.envois.length, 0);
  assert.equal(avec.reponse.pin_envoye, undefined);
});
