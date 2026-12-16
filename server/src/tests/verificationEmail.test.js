// src/tests/verificationEmail.test.js
//
// Code de vérification par e-mail (canal de secours) : envoyé à l'adresse
// du compte lié au numéro, jamais journalisé en clair, refusé sans compte,
// sans vraie adresse ou pour un objet où le compte n'existe pas encore.
//
// Lancement : node --experimental-test-module-mocks --test src/tests/verificationEmail.test.js
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";

const base = { codes: [], comptes: {}, emails: [], journal: {}, statutEnvoi: "envoye" };

const correspondChamp = (valeur, cond) => {
  if (cond === null) return valeur === null || valeur === undefined;
  if (cond && typeof cond === "object" && !(cond instanceof Date)) {
    if ("not" in cond) return valeur !== cond.not;
    if ("gt" in cond && !(valeur > cond.gt)) return false;
    if ("gte" in cond && !(valeur >= cond.gte)) return false;
    if ("lt" in cond && !(valeur < cond.lt)) return false;
    return true;
  }
  return valeur === cond;
};
const correspond = (l, where = {}) => Object.entries(where).every(([k, v]) => correspondChamp(l[k], v));
const appliquer = (l, data) => {
  for (const [k, v] of Object.entries(data)) l[k] = v && typeof v === "object" && "increment" in v ? l[k] + v.increment : v;
  return l;
};

mock.module("../lib/prisma.js", {
  defaultExport: {
    utilisateur: { findUnique: async ({ where }) => base.comptes[where.telephone_connexion] ?? null },
    codeVerification: {
      findFirst: async ({ where }) => base.codes.filter((l) => correspond(l, where)).sort((a, b) => b.date_creation - a.date_creation)[0] ?? null,
      count: async ({ where }) => base.codes.filter((l) => correspond(l, where)).length,
      create: async ({ data }) => {
        const l = { code_verification_id: crypto.randomUUID(), tentatives: 0, verifie_le: null, consomme_le: null, date_creation: new Date(), ...data };
        base.codes.push(l);
        return l;
      },
      update: async ({ where, data }) => appliquer(base.codes.find((l) => correspond(l, where)), data),
      updateMany: async ({ where, data }) => {
        const c = base.codes.filter((l) => correspond(l, where));
        c.forEach((l) => appliquer(l, data));
        return { count: c.length };
      },
    },
    messageEmail: { update: async ({ where, data }) => Object.assign(base.journal[where.message_email_id], data) },
  },
});
mock.module("../services/whatsapp.service.js", { namedExports: { envoyerWhatsapp: async () => ({ statut: "envoye" }) } });
mock.module("../services/email.service.js", {
  namedExports: {
    adresseEmailValide: (v) => typeof v === "string" && v.includes("@") && !v.endsWith(".invalid"),
    construireEmailHtml: ({ details }) => `<p>${details.map(([, v]) => v).join("")}</p>`,
    envoyerEmail: async (p) => {
      const message_email_id = crypto.randomUUID();
      base.emails.push(p);
      base.journal[message_email_id] = { ...p };
      return { message_email_id, statut: base.statutEnvoi };
    },
  },
});

delete process.env.VERIFICATION_CODE_CONSOLE;
const verif = await import("../services/verificationTelephone.service.js");

function reinitialiser() {
  base.codes.length = 0;
  base.emails.length = 0;
  base.journal = {};
  base.statutEnvoi = "envoye";
  base.comptes = {
    "237690000001": { utilisateur_id: "u1", email: "awa.mballa@gmail.com", statut_compte: "actif" },
    "237690000002": { utilisateur_id: "u2", email: "237690000002@sans-email.invalid", statut_compte: "actif" },
    "237690000003": { utilisateur_id: "u3", email: "x@y.cm", statut_compte: "suspendu" },
  };
}

test("e-mail : code envoyé à l'adresse du compte, masqué au journal, vérifiable", async () => {
  reinitialiser();
  const r = await verif.demanderCodeVerification({ telephone: "690000001", pays_iso2: "CM", objet: "reinitialisation_mot_de_passe", canal: "email" });
  assert.equal(r.canal, "email");
  assert.equal(r.email_masque, "a•••••a@gmail.com");
  assert.equal(base.emails.length, 1);
  assert.equal(base.emails[0].destinataire, "awa.mballa@gmail.com");
  assert.equal(base.emails[0].utilisateur_id, "u1");
  const code = base.emails[0].sujet.match(/^(\d{6})/)[1];

  const journal = Object.values(base.journal)[0];
  for (const champ of ["sujet", "texte", "html"]) assert.ok(!journal[champ].includes(code), `${champ} ne doit pas garder le code`);
  assert.equal(journal.relancable, false);

  const ok = await verif.verifierCodeVerification({ telephone: "+237690000001", objet: "reinitialisation_mot_de_passe", code });
  assert.equal(ok.telephone, "237690000001");
});

test("e-mail : refusé sans compte, sans vraie adresse ou compte suspendu (même message)", async () => {
  reinitialiser();
  for (const telephone of ["+237690000009", "+237690000002", "+237690000003"]) {
    await assert.rejects(verif.demanderCodeVerification({ telephone, objet: "connexion", canal: "email" }), (e) => e.code === "EMAIL_INDISPONIBLE" && e.status === 400);
  }
  assert.equal(base.emails.length, 0);
  assert.equal(base.codes.length, 0);
});

test("e-mail : pas pour l'inscription ni le changement de numéro", async () => {
  reinitialiser();
  for (const objet of ["inscription", "changement_telephone"]) {
    await assert.rejects(verif.demanderCodeVerification({ telephone: "+237690000001", objet, canal: "email" }), (e) => e.code === "EMAIL_NON_PROPOSE");
  }
  assert.equal(base.emails.length, 0);
});

test("e-mail non parti : ENVOI_IMPOSSIBLE et code annulé", async () => {
  reinitialiser();
  base.statutEnvoi = "echec";
  await assert.rejects(verif.demanderCodeVerification({ telephone: "+237690000001", objet: "connexion", canal: "email" }), (e) => e.code === "ENVOI_IMPOSSIBLE" && e.status === 502);
  assert.ok(base.codes[0].expire_le <= new Date());
});

test("masquerEmail", () => {
  assert.equal(verif.masquerEmail("ab@x.cm"), "a@x.cm");
  assert.equal(verif.masquerEmail("jean@x.cm"), "j••n@x.cm");
});
