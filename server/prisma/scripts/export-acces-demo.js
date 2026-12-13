// prisma/scripts/export-acces-demo.js
//
// Liste des accès de la base de démo (comptes de démo et de test), pour le
// PDF des accès. Chaque compte est vérifié : PIN 482915 et mot de passe
// ApsaDemo2026! testés contre les empreintes en base. Les comptes réels
// (autres domaines) ne sont pas exportés.
//
//   node --env-file=.env prisma/scripts/export-acces-demo.js > acces.json

import bcrypt from "bcrypt";
import prisma from "../../src/lib/prisma.js";

const PIN = "482915";
const MOT_DE_PASSE = "ApsaDemo2026!";

const users = await prisma.utilisateur.findMany({
  where: { OR: [{ email: { endsWith: "@demo.apsa.invalid" } }, { email: { endsWith: "@test.apsa.invalid" } }] },
  include: {
    role: true, pays: true,
    medecin: { include: { specialite: true, ville_exercice: { include: { arrondissement: true } } } },
    agents_pharmacie: { include: { pharmacie: { include: { ville: { include: { arrondissement: true } } } } } },
    agents_structure_sante: { include: { structure: { include: { ville: { include: { arrondissement: true } } } } } },
    agents_laboratoire: { include: { laboratoire: { include: { ville: { include: { arrondissement: true } } } } } },
    agents_assurance: { include: { service_assurance: { include: { ville: { include: { arrondissement: true } } } } } },
    publicites: { select: { titre: true, statut: true } },
  },
});

const lieu = (v) => (v ? { ville: v.nom, arrondissement: v.arrondissement?.nom ?? "" } : { ville: "", arrondissement: "" });
const sortie = [];
for (const u of users) {
  const pinOk = u.pin_hash ? await bcrypt.compare(PIN, u.pin_hash) : false;
  const mdpOk = u.mot_de_passe_hash ? await bcrypt.compare(MOT_DE_PASSE, u.mot_de_passe_hash) : false;
  let categorie = u.role.libelle, etablissement = "", detail = "", l = { ville: "", arrondissement: "" };
  if (u.medecin) {
    detail = u.medecin.specialite?.nom ?? "";
    l = lieu(u.medecin.ville_exercice);
  }
  const agent = u.agents_pharmacie[0]?.pharmacie ?? u.agents_structure_sante[0]?.structure ?? u.agents_laboratoire[0]?.laboratoire ?? u.agents_assurance[0]?.service_assurance;
  if (agent) { etablissement = agent.nom; l = lieu(agent.ville); }
  if (u.agents_assurance[0]) detail = u.agents_assurance[0].service_assurance.type_acteur;
  if (u.publicites.length) categorie = u.role.libelle === "superadmin" ? "superadmin" : "annonceur";
  sortie.push({
    categorie, role: u.role.libelle, nom: `${u.prenom ?? ""} ${u.nom ?? ""}`.trim(), pays: u.pays?.nom ?? "", code_pays: u.pays?.code_iso2 ?? "",
    telephone: u.telephone_connexion ? `+${u.telephone_connexion}` : "", email: u.email, pin_ok: pinOk, mdp_ok: mdpOk,
    etablissement, detail, ...l, publicites: u.publicites.map((p) => `${p.titre} (${p.statut})`).join(" ; "),
  });
}
process.stdout.write(JSON.stringify(sortie));
await prisma.$disconnect();
