// src/tests/creneauFenetre.test.js
// Parcours guidé « créneau d'abord » : GET /medecins?creneau_date=&creneau_de=&creneau_a=
// ne garde que les médecins libres dans la fenêtre (heure du médecin).
// Base SIMULÉE : aucune base requise.
// Lancement : node --experimental-test-module-mocks --test src/tests/creneauFenetre.test.js

import test, { mock } from "node:test";
import assert from "node:assert/strict";

const db = { medecin: {}, creneauAgenda: {} };
mock.module("../lib/prisma.js", { defaultExport: db });

const agenda = await import("../services/agendaCreneau.service.js");

const heure = (hhmm) => new Date(`1970-01-01T${hhmm}:00.000Z`);
const caseAgenda = (medecin_id, debut, fin, id = `${medecin_id}-${debut}`) => ({
  creneau_id: id,
  medecin_id,
  date: new Date("2026-12-10T00:00:00.000Z"),
  horaire: { heure_debut: heure(debut), heure_fin: heure(fin) },
});

test("première case libre de chaque médecin dans la fenêtre [de, a[", async () => {
  db.medecin.findMany = async () => [
    { medecin_id: "m1", pays_exercice: { fuseau_horaire: "Africa/Douala" } },
    { medecin_id: "m2", pays_exercice: { fuseau_horaire: "Africa/Douala" } },
    { medecin_id: "m3", pays_exercice: { fuseau_horaire: "Africa/Douala" } },
  ];
  let filtre;
  db.creneauAgenda.findMany = async (args) => {
    filtre = args.where;
    return [
      caseAgenda("m1", "08:30", "09:00"), // avant la fenêtre
      caseAgenda("m1", "09:00", "09:30"), // retenue
      caseAgenda("m1", "09:15", "09:45"), // m1 déjà servi
      caseAgenda("m2", "09:30", "10:00"), // borne haute exclue
      caseAgenda("m3", "09:20", "09:40"), // retenue
    ];
  };

  const res = await agenda.creneauxLibresDansFenetre(["m1", "m2", "m3"], {
    date: "2026-12-10", de: "09:00", a: "09:30", maintenant: new Date("2026-12-01T00:00:00Z"),
  });

  assert.deepEqual([...res.keys()].sort(), ["m1", "m3"]);
  assert.equal(res.get("m1").creneau_id, "m1-09:00");
  // 09:00 à Douala (UTC+1) = 08:00 UTC
  assert.equal(res.get("m1").debut, "2026-12-10T08:00:00.000Z");
  assert.equal(filtre.statut, "disponible");
  assert.equal(filtre.rdv_id, null);
  assert.equal(filtre.date.toISOString(), "2026-12-10T00:00:00.000Z");
});

test("une case déjà passée n'est jamais proposée", async () => {
  db.medecin.findMany = async () => [{ medecin_id: "m1", pays_exercice: { fuseau_horaire: "Africa/Douala" } }];
  db.creneauAgenda.findMany = async () => [caseAgenda("m1", "09:00", "09:30")];
  const res = await agenda.creneauxLibresDansFenetre(["m1"], {
    date: "2026-12-10", de: "09:00", a: "10:00", maintenant: new Date("2026-12-10T08:30:00Z"),
  });
  assert.equal(res.size, 0);
});

test("liste vide : aucune requête", async () => {
  db.creneauAgenda.findMany = async () => { throw new Error("ne doit pas être appelé"); };
  const res = await agenda.creneauxLibresDansFenetre([], { date: "2026-12-10", de: "09:00", a: "10:00" });
  assert.equal(res.size, 0);
});
