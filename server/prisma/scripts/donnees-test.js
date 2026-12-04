// prisma/scripts/donnees-test.js
//
// Fausses données pour tester l'application (site, application simplifiée,
// mobile) : médecins réservables avec agenda, patients, pharmacies, centres
// de santé, laboratoires, assurances, spécialités manquantes.
//
//   cd server
//   node --env-file=.env prisma/scripts/donnees-test.js             # créer / compléter
//   node --env-file=.env prisma/scripts/donnees-test.js --supprimer # tout retirer
//   (ou : npm run donnees-test / npm run donnees-test:supprimer)
//
// Repères : tous les comptes de test ont une adresse en « @test.apsa.invalid »
// et un numéro +237 690 00 00 xx (--supprimer retire aussi tout compte créé
// à la main avec un numéro de cette série) ; les établissements de test ont un e-mail ou
// un téléphone de cette série. Idempotent : relancer ne crée pas de doublon.
// Refusé si NODE_ENV=production, sauf --force (base de démo uniquement).
//
// Connexion de tous les comptes de test : leur numéro + code PIN 482915.

import bcrypt from "bcrypt";
import prisma from "../../src/lib/prisma.js";
import { SALT_ROUNDS } from "../../src/services/compte.service.js";
import { synchroniserCreneauxMedecin } from "../../src/services/agendaCreneau.service.js";
import { creerAccesseurGeospatial } from "../../src/lib/geo.js";
import { normaliserNom, normaliserNumeroOrdre } from "../../src/lib/onmcScraper.js";
import { recalculerStatutsOrdre } from "../../src/services/onmc.service.js";
import { recalculerNoteMedecin } from "../../src/services/avisMedecin.service.js";

const DOMAINE = "test.apsa.invalid";
const PIN = "482915";
const PREFIXE_TEL = "2376900000"; // + 2 chiffres
const args = new Set(process.argv.slice(2));

if (process.env.NODE_ENV === "production" && !args.has("--force")) {
  console.error("NODE_ENV=production : refusé. Ajoutez --force uniquement sur une base de démo.");
  process.exit(1);
}

const geo = {
  medecin: creerAccesseurGeospatial({ table: "medecin", colonne: "geolocalisation", clePrimaire: "medecin_id" }),
  pharmacie: creerAccesseurGeospatial({ table: "pharmacie", colonne: "geolocalisation", clePrimaire: "pharmacie_id" }),
  structure: creerAccesseurGeospatial({ table: "structure_sante", colonne: "geolocalisation", clePrimaire: "structure_id" }),
  laboratoire: creerAccesseurGeospatial({ table: "laboratoire", colonne: "geolocalisation", clePrimaire: "laboratoire_id" }),
  assurance: creerAccesseurGeospatial({ table: "service_assurance", colonne: "geolocalisation", clePrimaire: "service_assurance_id" }),
};

const tel = (n) => `${PREFIXE_TEL}${String(n).padStart(2, "0")}`;
const email = (cle) => `${cle}@${DOMAINE}`;
const image = (texte) => `https://placehold.co/800x500/16996C/FFFFFF/png?text=${encodeURIComponent(texte)}`;

// Centres-villes (pour la carte et « autour de moi »), légèrement décalés par fiche.
const COORD = {
  Douala: [4.0511, 9.7679], Yaounde: [3.848, 11.5021], Bafoussam: [5.4781, 10.4176],
  Libreville: [0.4162, 9.4673], Abidjan: [5.36, -4.0083],
};
const pres = ([lat, lng], i) => [lat + ((i % 5) - 2) * 0.004, lng + ((i % 3) - 1) * 0.005];

// Semaines types : tranches de 30 min (Horaire), par jour.
const MATIN = ["08:00", "08:30", "09:00", "09:30", "10:00", "10:30", "11:00", "11:30"];
const APREM = ["14:00", "14:30", "15:00", "15:30", "16:00", "16:30"];
const SOIR = ["17:00", "17:30", "18:00", "18:30"];
const SEMAINE = ["lundi", "mardi", "mercredi", "jeudi", "vendredi"];
const GABARITS = {
  plein: Object.fromEntries([...SEMAINE.map((j) => [j, [...MATIN, ...APREM]]), ["samedi", MATIN]]),
  matins: Object.fromEntries(SEMAINE.map((j) => [j, MATIN])),
  apresMidis: Object.fromEntries([...SEMAINE.map((j) => [j, [...APREM, ...SOIR]])]),
  weekend: { samedi: [...MATIN, ...APREM], dimanche: MATIN },
  aucun: {}, // médecin sans créneau : « demande directe »
};

const SPECIALITES = ["Médecine générale", "Pédiatrie", "Gynécologie", "Dermatologie", "Ophtalmologie", "ORL", "Cardiologie", "Dentiste"];

// [n°, prénom, nom, spécialité, ville, pays, tarif, vidéo, gabarit, Ordre]
const MEDECINS = [
  [1, "Aline", "Mbarga", "Médecine générale", "Douala", "CM", 10000, true, "plein", "inscrit"],
  [2, "Paul", "Ngono", "Médecine générale", "Yaounde", "CM", 8000, false, "matins", "inscrit"],
  [3, "Christelle", "Fotso", "Pédiatrie", "Douala", "CM", 15000, true, "apresMidis", "inscrit"],
  [4, "Hervé", "Kamga", "Pédiatrie", "Bafoussam", "CM", 12000, false, "plein", "inscrit"],
  [5, "Sandrine", "Ewane", "Gynécologie", "Douala", "CM", 20000, true, "matins", "inscrit"],
  [6, "Joseph", "Atangana", "Gynécologie", "Yaounde", "CM", 18000, false, "weekend", "inscrit"],
  [7, "Marie", "Nkoulou", "Dermatologie", "Douala", "CM", 15000, true, "apresMidis", "inscrit"],
  [8, "Eric", "Tchoupo", "Ophtalmologie", "Yaounde", "CM", 15000, false, "plein", "inscrit"],
  [9, "Brigitte", "Onana", "ORL", "Douala", "CM", 15000, false, "aucun", "inscrit"],
  [10, "Samuel", "Essomba", "Cardiologie", "Yaounde", "CM", 25000, true, "matins", "inscrit"],
  [11, "Nadège", "Djoumessi", "Dentiste", "Douala", "CM", 12000, false, "plein", "non_inscrit"],
  [12, "Patrick", "Nzé", "Médecine générale", "Libreville", "GA", 15000, true, "plein", "non_verifie"],
  [13, "Awa", "Koné", "Médecine générale", "Abidjan", "CI", 10000, true, "plein", "non_verifie"],
  [14, "Yves", "Bilong", "Médecine générale", "Douala", "CM", 7000, false, "weekend", "inscrit"],
];

// [n°, prénom, nom, e-mail réel ?]
const PATIENTS = [[51, "Jean", "Test"], [52, "Grace", "Essai", true], [53, "Moussa", "Demo"]];
// Avis publiés (accueil, page /avis, fiches) : [patient n, médecin n, note, commentaire, critères].
const AVIS = [
  [51, 1, 5, "Médecin très à l'écoute, il a pris le temps de tout m'expliquer. Rendez-vous à l'heure, je recommande.", [5, 5, 5]],
  [52, 2, 5, "Consultation en vidéo depuis chez moi, simple et rapide. J'ai reçu mon ordonnance le jour même.", [5, 4, 5]],
  [53, 3, 4, "Bon accueil au cabinet et des explications claires. Un peu d'attente, mais ça valait la peine.", [3, 5, 4]],
  [51, 4, 5, "Trouvé un pédiatre disponible le samedi pour mon fils. Merci pour la rapidité !", [5, 5, 5]],
  [52, 5, 4, "Docteur sérieux et rassurant. La prise de rendez-vous en ligne m'a évité de me déplacer pour rien.", [4, 5, 4]],
  [53, 6, 5, "Excellent suivi après la consultation. Je reviendrai sans hésiter.", [5, 5, 5]],
];

// Emplacements publicitaires (sliders des pages) : sans eux, chaque page
// appelle /publicites/par-page/<code> et reçoit un 404.
const EMPLACEMENTS = [
  ["PAGE_ACCUEIL", "Accueil"], ["PAGE_MEDECIN", "Page Médecins"], ["PAGE_PHARMACIE", "Page Pharmacies"],
  ["PAGE_STRUCTURE_SANTE", "Page Centres de santé"], ["PAGE_ASSURANCES", "Page Assurances"],
];
const MARQUE_TEST = "(données de test)";

const PHARMACIES = [
  ["Pharmacie du Port", "Douala", 61], ["Pharmacie Akwa Centre", "Douala", 62], ["Pharmacie de la Poste", "Yaounde", 63],
];
const STRUCTURES = [
  ["Clinique Les Palmiers", "Douala", "clinique", 71], ["Centre médical Mvog-Ada", "Yaounde", "centre_medical", 72],
];
const LABORATOIRES = [["Laboratoire BioSanté", "Douala", 81], ["Labo Analyses Plus", "Yaounde", 82]];
const ASSURANCES = [["Assur Santé Plus", "Douala", "compagnie", 91], ["Courtage Mutuelle Pro", "Yaounde", "courtier", 92]];

/* ------------------------------------------------------------------ */

const sansAccent = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

async function referentiels() {
  const pays = Object.fromEntries((await prisma.pays.findMany()).map((p) => [p.code_iso2, p]));
  for (const c of ["CM", "GA", "CI"]) if (!pays[c]) throw new Error(`Pays ${c} absent : chargez d'abord les référentiels.`);
  const villes = await prisma.ville.findMany();
  const ville = async (nom, codePays) => {
    const p = pays[codePays];
    const cle = sansAccent(nom).slice(0, 5);
    const trouvee = villes.find((v) => v.pays_id === p.pays_id && sansAccent(v.nom).startsWith(cle));
    if (trouvee) return trouvee;
    const creee = await prisma.ville.create({ data: { nom: nom === "Yaounde" ? "Yaoundé" : nom, pays_id: p.pays_id } });
    villes.push(creee);
    return creee;
  };
  const specialites = {};
  for (const nom of SPECIALITES) {
    const existantes = await prisma.specialite.findMany();
    const s = existantes.find((x) => sansAccent(x.nom) === sansAccent(nom))
      ?? existantes.find((x) => sansAccent(x.nom).startsWith(sansAccent(nom).slice(0, 6)))
      ?? (await prisma.specialite.create({ data: { nom } }));
    specialites[nom] = s;
  }
  const horaires = new Map((await prisma.horaire.findMany()).map((h) => [h.heure_debut.toISOString().slice(11, 16), h]));
  const roles = Object.fromEntries((await prisma.role.findMany()).map((r) => [r.libelle, r]));
  return { pays, ville, specialites, horaires, roles };
}

async function compte({ n, prenom, nom, role, pays_id, emailReel = false }) {
  const telephone_connexion = tel(n);
  const existant = await prisma.utilisateur.findUnique({ where: { telephone_connexion } });
  if (existant) return { utilisateur: existant, cree: false };
  const pin_hash = await bcrypt.hash(PIN, SALT_ROUNDS);
  const utilisateur = await prisma.utilisateur.create({
    data: {
      nom, prenom,
      email: emailReel ? email(`${sansAccent(prenom)}.${sansAccent(nom)}`) : email(`t${telephone_connexion}`),
      telephone: `+${telephone_connexion}`,
      mot_de_passe_hash: await bcrypt.hash(`test-${telephone_connexion}`, SALT_ROUNDS),
      role_id: role.role_id, pays_id, statut_compte: "actif",
      telephone_connexion, telephone_verifie: true, pin_hash, pin_provisoire: false,
    },
  });
  return { utilisateur, cree: true };
}

async function creer() {
  const ref = await referentiels();
  const bilan = { medecins: 0, creneaux: 0, patients: 0, etablissements: 0 };

  for (const [n, prenom, nom, spe, villeNom, codePays, tarif, video, gabarit, ordre] of MEDECINS) {
    const pays = ref.pays[codePays];
    const ville = await ref.ville(villeNom, codePays);
    const { utilisateur, cree } = await compte({ n, prenom, nom, role: ref.roles.medecin, pays_id: pays.pays_id });
    let medecin = await prisma.medecin.findUnique({ where: { utilisateur_id: utilisateur.utilisateur_id } });
    if (!medecin) {
      medecin = await prisma.medecin.create({
        data: {
          utilisateur_id: utilisateur.utilisateur_id,
          specialite_id: ref.specialites[spe].specialite_id,
          numero_ordre: `TEST-${String(n).padStart(4, "0")}`,
          statut_verification: "publie",
          date_premiere_publication: new Date(),
          statut_ordre: ordre,
          pays_exercice_id: pays.pays_id,
          ville_exercice_id: ville.ville_id,
          teleconsultation_activee: video,
          tarif_indicatif: tarif,
          biographie: `${spe} à ${ville.nom}. Consultations ${video ? "au cabinet et en vidéo" : "au cabinet"}. (Compte de test)`,
          cni_url: "test/cni", attestation_url: "test/attestation",
        },
      });
      await prisma.portefeuilleMedecin.create({ data: { medecin_id: medecin.medecin_id } }).catch(() => {});
      const [lat, lng] = pres(COORD[villeNom], n);
      await geo.medecin.appliquer(medecin.medecin_id, lat, lng);
      // Semaine type -> disponibilités, puis publication des créneaux.
      const dispos = Object.entries(GABARITS[gabarit]).flatMap(([jour, heures]) =>
        heures.map((h) => ref.horaires.get(h)).filter(Boolean).map((h) => ({
          medecin_id: medecin.medecin_id, horaire_id: h.horaire_id, jour_semaine: jour,
        })));
      if (dispos.length) await prisma.disponibiliteMedecin.createMany({ data: dispos, skipDuplicates: true });
      bilan.medecins += cree ? 1 : 0;
    }
    const { crees } = await synchroniserCreneauxMedecin(medecin.medecin_id);
    bilan.creneaux += crees;
  }

  for (const [n, prenom, nom, emailReel] of PATIENTS) {
    const { utilisateur, cree } = await compte({ n, prenom, nom, role: ref.roles.patient, pays_id: ref.pays.CM.pays_id, emailReel });
    const patient = await prisma.patient.findUnique({ where: { utilisateur_id: utilisateur.utilisateur_id } });
    if (!patient) await prisma.patient.create({ data: { utilisateur_id: utilisateur.utilisateur_id, date_naissance: n === 52 ? new Date("1990-05-14") : null } });
    bilan.patients += cree ? 1 : 0;
  }

  // Avis publiés, puis notes moyennes des médecins concernés.
  bilan.avis = 0;
  const parTel = async (n) => prisma.utilisateur.findUnique({ where: { telephone_connexion: tel(n) }, select: { utilisateur_id: true } });
  for (const [i, [np, nm, note, commentaire, [ponct, ecoute, expl]]] of AVIS.entries()) {
    const auteur = await parTel(np);
    const docteur = await parTel(nm);
    const medecin = docteur && await prisma.medecin.findUnique({ where: { utilisateur_id: docteur.utilisateur_id }, select: { medecin_id: true } });
    if (!auteur || !medecin) continue;
    const existe = await prisma.avisMedecin.findFirst({ where: { utilisateur_id: auteur.utilisateur_id, medecin_id: medecin.medecin_id } });
    if (existe) continue;
    await prisma.avisMedecin.create({
      data: {
        utilisateur_id: auteur.utilisateur_id, medecin_id: medecin.medecin_id, note, commentaire,
        note_ponctualite: ponct, note_ecoute: ecoute, note_explications: expl, recommande: note >= 4,
        statut_moderation: "publie", date_moderation: new Date(),
        date_creation: new Date(Date.now() - (i + 1) * 3 * 86_400_000),
      },
    });
    await recalculerNoteMedecin(medecin.medecin_id);
    bilan.avis += 1;
  }

  const etablissement = async (modele, cleGeo, cleUnique, data, villeNom, i) => {
    const existe = await prisma[modele].findFirst({ where: { telephone: data.telephone } });
    if (existe) return;
    const fiche = await prisma[modele].create({ data });
    const [lat, lng] = pres(COORD[villeNom], i);
    await geo[cleGeo].appliquer(fiche[cleUnique], lat, lng);
    bilan.etablissements += 1;
  };
  const cm = ref.pays.CM.pays_id;
  for (const [i, [nom, v, n]] of PHARMACIES.entries()) {
    const ville = await ref.ville(v, "CM");
    await etablissement("pharmacie", "pharmacie", "pharmacie_id", {
      nom, pays_id: cm, ville_id: ville.ville_id, telephone: `+${tel(n)}`, statut_verification: "publie",
      date_premiere_publication: new Date(), numero_ordre_titulaire: `TEST-PH-${n}`,
      image_nom: image(nom), piece_identite_nom: "test/piece", document_agrement_nom: "test/agrement",
      adresse: `${ville.nom}, quartier de test`,
    }, v, i);
  }
  for (const [i, [nom, v, type, n]] of STRUCTURES.entries()) {
    const ville = await ref.ville(v, "CM");
    await etablissement("structureSante", "structure", "structure_id", {
      nom, pays_id: cm, ville_id: ville.ville_id, telephone: `+${tel(n)}`, statut_verification: "publie",
      date_premiere_publication: new Date(), type_structure: type,
      image_nom: image(nom), piece_identite_nom: "test/piece", document_agrement_nom: "test/agrement",
      adresse: `${ville.nom}, quartier de test`,
    }, v, i);
  }
  for (const [i, [nom, v, n]] of LABORATOIRES.entries()) {
    const ville = await ref.ville(v, "CM");
    await etablissement("laboratoire", "laboratoire", "laboratoire_id", {
      nom, pays_id: cm, ville_id: ville.ville_id, telephone: `+${tel(n)}`, statut_verification: "publie",
      date_premiere_publication: new Date(), localisation: `${ville.nom}, quartier de test`,
      email: email(`labo${n}`), agrement: `TEST-LAB-${n}`,
      image_nom: image(nom), piece_identite_nom: "test/piece", document_agrement_nom: "test/agrement",
    }, v, i);
  }
  for (const [i, [nom, v, type, n]] of ASSURANCES.entries()) {
    const ville = await ref.ville(v, "CM");
    await etablissement("serviceAssurance", "assurance", "service_assurance_id", {
      nom, pays_id: cm, ville_id: ville.ville_id, telephone: `+${tel(n)}`, statut_verification: "publie",
      file_url: image(nom), email: email(`assurance${n}`), agrement: `TEST-AS-${n}`, type_acteur: type,
    }, v, i);
  }

  // Tableau de l'Ordre : le statut est recalculé (au démarrage du serveur,
  // chaque semaine) depuis la copie locale du registre ONMC. Les médecins de
  // test « inscrits » y sont ajoutés, sinon leur numéro fictif les ferait
  // afficher « N'est pas dans l'Ordre ». Une synchronisation complète du
  // registre remplace cette copie : relancer alors ce script.
  for (const [n, prenom, nom, , , codePays, , , , ordre] of MEDECINS) {
    if (codePays !== "CM" || ordre !== "inscrit") continue;
    const numero_ordre = `TEST-${String(n).padStart(4, "0")}`;
    const numero_normalise = normaliserNumeroOrdre(numero_ordre);
    if (await prisma.onmcMedecin.findFirst({ where: { numero_normalise } })) continue;
    const nom_complet = `${nom.toUpperCase()} ${prenom}`;
    await prisma.onmcMedecin.create({
      data: {
        numero_ordre, numero_normalise, nom_complet, nom_normalise: normaliserNom(nom_complet).slice(0, 255),
        qualite: `Médecin ${MARQUE_TEST}`, date_synchronisation: new Date(),
      },
    });
  }
  await recalculerStatutsOrdre();

  for (const [code, libelle] of EMPLACEMENTS) {
    const existe = await prisma.emplacementPublicitaire.findFirst({ where: { OR: [{ code }, { pages: { has: code } }] } });
    if (!existe) {
      await prisma.emplacementPublicitaire.create({
        data: { code, libelle, description: MARQUE_TEST, pages: [code], nombre_places: 3, actif: true },
      });
    }
  }

  console.log("Données de test :", bilan);
  console.log(`Connexion : numéro +237 690 00 00 01 à 14 (médecins), 51 à 53 (patients) ; code PIN ${PIN}.`);
}

async function supprimer() {
  const utilisateurs = await prisma.utilisateur.findMany({
    // Comptes du script, et comptes créés pendant les essais avec un numéro
    // de la série de test (ex. inscription patient courte).
    where: { OR: [{ email: { endsWith: `@${DOMAINE}` } }, { telephone_connexion: { startsWith: PREFIXE_TEL } }] },
    select: { utilisateur_id: true },
  });
  const ids = utilisateurs.map((u) => u.utilisateur_id);
  const medecins = (await prisma.medecin.findMany({ where: { utilisateur_id: { in: ids } }, select: { medecin_id: true } }))
    .map((m) => m.medecin_id);
  const patients = (await prisma.patient.findMany({ where: { utilisateur_id: { in: ids } }, select: { patient_id: true } }))
    .map((p) => p.patient_id);
  const rdv = await prisma.rendezVous.count({ where: { OR: [{ medecin_id: { in: medecins } }, { patient_id: { in: patients } }] } });
  if (rdv > 0 && !args.has("--force")) {
    console.error(`${rdv} rendez-vous impliquent des comptes de test : suppression annulée (relancez avec --force après les avoir annulés/supprimés).`);
    process.exit(1);
  }
  const tels = [...Array(100).keys()].map((n) => `+${tel(n)}`);
  await prisma.$transaction([
    prisma.avisMedecin.deleteMany({ where: { OR: [{ medecin_id: { in: medecins } }, { utilisateur_id: { in: ids } }] } }),
    prisma.creneauAgenda.deleteMany({ where: { medecin_id: { in: medecins } } }),
    prisma.disponibiliteMedecin.deleteMany({ where: { medecin_id: { in: medecins } } }),
    prisma.portefeuilleMedecin.deleteMany({ where: { medecin_id: { in: medecins } } }),
    prisma.medecin.deleteMany({ where: { medecin_id: { in: medecins } } }),
    prisma.patient.deleteMany({ where: { patient_id: { in: patients } } }),
    prisma.refreshToken.deleteMany({ where: { utilisateur_id: { in: ids } } }),
    prisma.utilisateur.deleteMany({ where: { utilisateur_id: { in: ids } } }),
    prisma.pharmacie.deleteMany({ where: { telephone: { in: tels } } }),
    prisma.structureSante.deleteMany({ where: { telephone: { in: tels } } }),
    prisma.laboratoire.deleteMany({ where: { telephone: { in: tels } } }),
    prisma.serviceAssurance.deleteMany({ where: { telephone: { in: tels } } }),
    prisma.onmcMedecin.deleteMany({ where: { numero_ordre: { startsWith: "TEST-" } } }),
    // Emplacements créés par ce script, seulement s'ils sont restés vides.
    prisma.emplacementPublicitaire.deleteMany({
      where: { description: MARQUE_TEST, forfaits: { none: {} }, publicites: { none: {} } },
    }),
  ]);
  console.log(`Supprimé : ${ids.length} comptes de test (${medecins.length} médecins, ${patients.length} patients) et les établissements de test.`);
}

try {
  await (args.has("--supprimer") ? supprimer() : creer());
} catch (err) {
  console.error("Échec :", err.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
