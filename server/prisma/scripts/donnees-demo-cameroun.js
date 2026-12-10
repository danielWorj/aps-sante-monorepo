// prisma/scripts/donnees-demo-cameroun.js
//
// (--abonnements : rejoue seulement les abonnements payés des assurances,
// pharmacies et centres de santé.)
//
// Jeu de démonstration « Cameroun » pour la démo (client-express) :
//   - 50 médecins activés (photo, agenda, Ordre « inscrit »), 3 RDV chacun
//     (un RDV physique honoré, puis une téléconsultation ou un RDV physique
//     confirmés et payés, et un RDV physique confirmé à venir) ;
//   - 20 pharmacies, 20 centres de santé, 20 laboratoires, 20 assurances,
//     chacun avec son responsable (compte agent) et ses services ;
//   - 20 patients, 1 superadmin (back-office de démo) ;
//   - 15 publicités (3 par page) sur des forfaits internes non vendables
//     (les publicités payées qui occupaient déjà ces rangs sont annulées) ;
//   - 8 annonces de santé publique (campagnes, dépistages, collectes) ;
//   - abonnements payés pour la majorité des pharmacies, centres, assurances
//     et médecins (16 sur 20, 15 sur 20, 40 sur 50).
//
// 09/12/2026 : lancé aussi en PRODUCTION (azasante.com) à la demande de
// l'utilisateur : aucune donnée réelle avant le lancement de 2027. À
// RETIRER AVANT LE LANCEMENT avec --supprimer. Si un superadmin existe
// déjà, il sert d'annonceur et aucun compte « admin » de démo n'est créé.
//
//   cd server
//   node --env-file=.env prisma/scripts/donnees-demo-cameroun.js [--force]
//   node --env-file=.env prisma/scripts/donnees-demo-cameroun.js --supprimer [--force]
//   (sur la démo, dans le conteneur : NODE_ENV=production, d'où --force)
//
// Repères : e-mails en « @demo.apsa.invalid », numéros +237 69S 00 NNNN
// (S = 1 médecins, 2 patients, 3 pharmacies, 4 centres, 5 labos,
// 6 assurances, 9 administration). Idempotent. Les images sont des URL
// publiques (Pexels, randomuser.me, Wikimedia Commons sous licence libre)
// listées dans donnees-demo-cameroun.images.json.
// Écrit en fin de création la liste des accès dans
// prisma/scripts/acces-demo-cameroun.json (à ne jamais commiter).

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import bcrypt from "bcrypt";
import prisma from "../../src/lib/prisma.js";
import { SALT_ROUNDS } from "../../src/services/compte.service.js";
import { synchroniserCreneauxMedecin, resoudreCreneauReservable, reserverCreneau } from "../../src/services/agendaCreneau.service.js";
import { creerAccesseurGeospatial } from "../../src/lib/geo.js";
import { normaliserNom, normaliserNumeroOrdre } from "../../src/lib/onmcScraper.js";
import { recalculerStatutsOrdre } from "../../src/services/onmc.service.js";
import { recalculerNoteMedecin } from "../../src/services/avisMedecin.service.js";
import { genererCodeConsultation } from "../../src/lib/codeConsultation.js";
import { emettreFactureAbonnement } from "../../src/services/factureAbonnement.service.js";
import { emettreFactureAbonnementPresence } from "../../src/services/factureAbonnementPresence.service.js";

const ICI = path.dirname(fileURLToPath(import.meta.url));
const IMG = JSON.parse(fs.readFileSync(path.join(ICI, "donnees-demo-cameroun.images.json"), "utf8"));
const DOMAINE = "demo.apsa.invalid";
const PIN = "482915";
const MOT_DE_PASSE = "ApsaDemo2026!";
const MARQUE = "(démo Cameroun)";
const DUREE_PUB_JOURS = 90;
const NOM_MARQUE = process.env.NOM_MARQUE || "AZA SANTE";
const NOTE_DEMO = "";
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

// Numéro national 69S00NNNN -> « 237 » + 9 chiffres.
const tel = (serie, n) => `23769${serie}00${String(n).padStart(4, "0")}`;
const affTel = (t) => `+237 ${t.slice(3, 6)} ${t.slice(6, 8)} ${t.slice(8, 10)} ${t.slice(10, 12)}`;
const email = (cle) => `${cle}@${DOMAINE}`;
const sansAccent = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
const slug = (s) => sansAccent(s).replace(/[^a-z0-9]+/g, ".").replace(/^\.|\.$/g, "");

/* ------------------------------------------------------------------ */
/* Référentiel géographique                                           */
/* ------------------------------------------------------------------ */

const VILLES = {
  Douala: { coord: [4.0511, 9.7679], quartiers: ["Akwa", "Bonanjo", "Bonapriso", "Deïdo", "Makepe", "Bonamoussadi", "Kotto", "Logpom", "Ndokoti", "Bonabéri"] },
  Yaoundé: { coord: [3.848, 11.5021], quartiers: ["Bastos", "Mvog-Ada", "Biyem-Assi", "Essos", "Mvan", "Nlongkak", "Emana", "Odza", "Etoudi", "Mimboman"] },
  Bafoussam: { coord: [5.4781, 10.4176], quartiers: ["Tamdja", "Djeleng", "Kouogouo", "Banengo"] },
  Garoua: { coord: [9.3017, 13.3921], quartiers: ["Roumdé Adjia", "Plateau", "Marouaré"] },
  Bamenda: { coord: [5.9631, 10.1591], quartiers: ["Commercial Avenue", "Nkwen", "Up Station"] },
  Limbe: { coord: [4.0186, 9.2043], quartiers: ["Down Beach", "Mile 4", "Bota"] },
  Buea: { coord: [4.1527, 9.241], quartiers: ["Molyko", "Great Soppo", "Bonduma"] },
  Kribi: { coord: [2.9406, 9.91], quartiers: ["Mokolo", "Afan Mabé", "Dombé"] },
  Maroua: { coord: [10.5956, 14.3247], quartiers: ["Domayo", "Kakataré", "Dougoï"] },
  Ngaoundéré: { coord: [7.3277, 13.5847], quartiers: ["Joli Soir", "Baladji", "Sabongari"] },
  Bertoua: { coord: [4.5774, 13.6846], quartiers: ["Tigaza", "Enia", "Kano"] },
  Ebolowa: { coord: [2.9, 11.15], quartiers: ["Angalé", "Nko'ovos", "Mekalat"] },
};
const pres = ([lat, lng], i) => [lat + ((i % 7) - 3) * 0.006, lng + ((i % 5) - 2) * 0.007];
const quartier = (ville, i) => VILLES[ville].quartiers[i % VILLES[ville].quartiers.length];

const plages = (matin, aprem) => [{ debut: matin[0], fin: matin[1] }, ...(aprem ? [{ debut: aprem[0], fin: aprem[1] }] : [])];
const HORAIRES_STANDARD = {
  lundi: plages(["08:00", "13:00"], ["14:00", "20:00"]), mardi: plages(["08:00", "13:00"], ["14:00", "20:00"]),
  mercredi: plages(["08:00", "13:00"], ["14:00", "20:00"]), jeudi: plages(["08:00", "13:00"], ["14:00", "20:00"]),
  vendredi: plages(["08:00", "13:00"], ["14:00", "20:00"]), samedi: plages(["08:00", "14:00"]), dimanche: [],
};
const H24 = Object.fromEntries(["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"].map((j) => [j, [{ debut: "00:00", fin: "24:00" }]]));

/* ------------------------------------------------------------------ */
/* Agenda des médecins                                                */
/* ------------------------------------------------------------------ */

const MATIN = ["08:00", "08:30", "09:00", "09:30", "10:00", "10:30", "11:00", "11:30"];
const APREM = ["14:00", "14:30", "15:00", "15:30", "16:00", "16:30"];
const SOIR = ["17:00", "17:30", "18:00", "18:30"];
const SEMAINE = ["lundi", "mardi", "mercredi", "jeudi", "vendredi"];
const GABARITS = {
  plein: Object.fromEntries([...SEMAINE.map((j) => [j, [...MATIN, ...APREM]]), ["samedi", MATIN]]),
  matins: Object.fromEntries([...SEMAINE.map((j) => [j, MATIN]), ["samedi", MATIN]]),
  apresMidis: Object.fromEntries(SEMAINE.map((j) => [j, [...APREM, ...SOIR]])),
  semaineEtSamedi: Object.fromEntries([...SEMAINE.map((j) => [j, [...MATIN.slice(2), ...APREM.slice(0, 4)]]), ["samedi", [...MATIN, ...APREM]]]),
};
const NOMS_GABARITS = Object.keys(GABARITS);

/* ------------------------------------------------------------------ */
/* Médecins : [prénom, nom, genre]                                    */
/* ------------------------------------------------------------------ */

const FEMMES = [
  "Aïcha Bello", "Brigitte Ngo Biyong", "Carine Ebodé", "Danielle Ekotto", "Estelle Nkeng", "Flore Tchakounté",
  "Gisèle Ngo Ndjock", "Hortense Abena", "Inès Mvondo", "Josiane Fouda", "Laure Ateba", "Mireille Kouam",
  "Nadine Ndzana", "Odile Manga", "Pélagie Tchinda", "Rosine Ngassa", "Solange Owona", "Thérèse Bikoro",
  "Ursule Moukoko", "Viviane Djeumo", "Yvette Nana", "Clarisse Tagne", "Patricia Ebongué", "Sylvie Nlend",
  "Annick Wandji", "Hadiza Oumarou",
];
const HOMMES = [
  "Alain Etoundi", "Bertrand Tchatchoua", "Cyrille Mbida", "Didier Nguema", "Emmanuel Fotsing", "Franck Kenmogne",
  "Georges Ewodo", "Hamadou Bouba", "Ibrahim Moussa", "Jacques Ondoa", "Landry Ngoupayou", "Martin Abessolo",
  "Narcisse Kemajou", "Olivier Mballa", "Pascal Tsafack", "Rodrigue Nkwenti", "Serge Ekambi", "Thierry Mvogo",
  "Valentin Fokou", "Wilfried Ndongo", "Arnaud Simo", "Christian Ayissi", "Blaise Njoya", "Achille Mefire",
];
const SPECIALITES = [
  ["Médecine générale", 10000], ["Pédiatrie", 15000], ["Gynécologie", 20000], ["Cardiologie", 25000],
  ["Dermatologie", 15000], ["Ophtalmologie", 15000], ["ORL", 15000], ["Dentiste", 12000],
  ["Neurologie", 25000], ["Psychiatrie", 20000], ["Gastro-entérologie", 25000], ["Rhumatologie", 20000],
];
const VILLES_MEDECINS = ["Douala", "Yaoundé", "Douala", "Yaoundé", "Bafoussam", "Douala", "Yaoundé", "Garoua", "Bamenda", "Buea", "Douala", "Yaoundé", "Limbe", "Kribi", "Maroua", "Ngaoundéré", "Bertoua", "Ebolowa"];
const BIOS = {
  "Médecine générale": "Prise en charge du paludisme, de la fièvre typhoïde, de l'hypertension et du diabète. Bilans de santé et certificats médicaux.",
  Pédiatrie: "Suivi du nourrisson et de l'enfant, calendrier vaccinal (PEV), malnutrition, paludisme de l'enfant et drépanocytose.",
  Gynécologie: "Consultations prénatales (CPN), échographie obstétricale, planning familial, dépistage du cancer du col.",
  Cardiologie: "Hypertension artérielle, électrocardiogramme (ECG), échocardiographie, suivi des insuffisants cardiaques.",
  Dermatologie: "Mycoses, eczéma, acné, taches pigmentaires et soins de la peau adaptés au climat tropical.",
  Ophtalmologie: "Examen de la vue, prescription de lunettes, glaucome, cataracte et conjonctivites.",
  ORL: "Otites, sinusites, angines à répétition, troubles de l'audition et ronflements.",
  Dentiste: "Soins des caries, détartrage, extractions, prothèses et blanchiment.",
  Neurologie: "Céphalées, épilepsie, suites d'AVC, neuropathies et troubles du sommeil.",
  Psychiatrie: "Dépression, anxiété, troubles du sommeil, addictions et accompagnement psychologique.",
  "Gastro-entérologie": "Ulcères, reflux, hépatites B et C, troubles digestifs et endoscopies.",
  Rhumatologie: "Arthrose, goutte, douleurs du dos, rhumatismes et ostéoporose.",
};

function construireMedecins() {
  const liste = [];
  let f = 0, h = 0;
  for (let n = 1; n <= 50; n += 1) {
    const femme = n % 2 === 1 ? f < FEMMES.length : h >= HOMMES.length;
    const [prenom, ...reste] = (femme ? FEMMES[f] : HOMMES[h]).split(" ");
    const photo = femme ? IMG.medecinsF[f++] : IMG.medecinsH[h++];
    const [specialite, tarif] = SPECIALITES[(n - 1) % SPECIALITES.length];
    const ville = VILLES_MEDECINS[(n - 1) % VILLES_MEDECINS.length];
    liste.push({
      n, prenom, nom: reste.join(" "), femme, photo, specialite, ville,
      tarif: tarif + ((n % 3) - 1) * 2000,
      video: n % 5 !== 0, // 40 sur 50 font aussi de la vidéo
      gabarit: NOMS_GABARITS[n % NOMS_GABARITS.length],
    });
  }
  return liste;
}

const PATIENTS = [
  "Jean-Pierre Biya Ndongo", "Marie-Claire Essomba", "Paul Mbarga", "Christine Ngono", "Samuel Eto'o Mbia", "Rachel Tchoumi",
  "Joseph Kamdem", "Félicité Abomo", "Hervé Nguimfack", "Esther Mengue", "André Fokam", "Bernadette Edimo",
  "Lucien Tchuente", "Victorine Ayissi", "Roger Mboua", "Sandrine Ngah", "Michel Feudjio", "Agathe Ebanda",
  "Kevin Nanga", "Grâce Manyaka",
];

/* ------------------------------------------------------------------ */
/* Établissements                                                     */
/* ------------------------------------------------------------------ */

// [nom, ville, garde 24 h ?]
const PHARMACIES = [
  ["Pharmacie du Wouri", "Douala", true], ["Pharmacie Bonamoussadi", "Douala"], ["Pharmacie de Bastos", "Yaoundé", true],
  ["Pharmacie Mvog-Mbi", "Yaoundé"], ["Pharmacie du Marché Central", "Douala"], ["Pharmacie de la Réunification", "Yaoundé"],
  ["Pharmacie Makepe Plus", "Douala"], ["Pharmacie des Cocotiers", "Douala"], ["Pharmacie Sainte-Rita", "Yaoundé"],
  ["Pharmacie Biyem-Assi", "Yaoundé"], ["Pharmacie du Lac", "Yaoundé"], ["Pharmacie de l'Unité", "Bafoussam"],
  ["Pharmacie Mount Fako", "Buea"], ["Pharmacie de la Bénoué", "Garoua"], ["Pharmacie du Sahel", "Maroua"],
  ["Pharmacie Commercial Avenue", "Bamenda"], ["Pharmacie Océane", "Kribi"], ["Pharmacie Down Beach", "Limbe"],
  ["Pharmacie de l'Adamaoua", "Ngaoundéré"], ["Pharmacie du Soleil Levant", "Bertoua"],
];
const SERVICES_PHARMACIE = [
  "Garde de nuit et week-end", "Conseil pharmaceutique", "Prise de tension et glycémie", "Tests de dépistage du paludisme (TDR)",
  "Livraison à domicile", "Paiement Orange Money et MTN MoMo", "Produits de parapharmacie", "Matériel médical et orthopédie",
  "Laits infantiles et produits bébé", "Préparations magistrales",
];

// [nom, ville, type, urgences 24 h ?]
const STRUCTURES = [
  ["Clinique de l'Espérance", "Douala", "clinique", true], ["Polyclinique Bonanjo", "Douala", "clinique", true],
  ["Centre médical La Grâce", "Yaoundé", "centre_medical", true], ["Clinique Sainte-Monique", "Yaoundé", "clinique"],
  ["Centre hospitalier Les Manguiers", "Yaoundé", "hopital", true], ["Clinique du Plateau Bastos", "Yaoundé", "clinique"],
  ["Centre de santé Emmanuel", "Bafoussam", "centre_medical"], ["Clinique Mère et Enfant Akwa", "Douala", "clinique", true],
  ["Centre médical Le Bon Samaritain", "Bamenda", "centre_medical"], ["Dispensaire Saint-Luc", "Garoua", "dispensaire"],
  ["Clinique La Rosière", "Limbe", "clinique"], ["Centre médical Bethesda", "Buea", "centre_medical", true],
  ["Polyclinique du Golfe", "Kribi", "clinique"], ["Centre de santé Al-Amine", "Maroua", "centre_medical"],
  ["Clinique des Monts", "Ngaoundéré", "clinique"], ["Centre médical Horizon Santé", "Yaoundé", "centre_medical"],
  ["Clinique Bien-Être Kotto", "Douala", "clinique"], ["Centre médical Les Palmiers d'Essos", "Yaoundé", "centre_medical"],
  ["Hôpital privé Saint-Joseph Deïdo", "Douala", "hopital", true], ["Dispensaire Notre-Dame de l'Est", "Bertoua", "dispensaire"],
];
// [nom, catégorie, prix FCFA]
const PRESTATIONS = [
  ["Consultation de médecine générale", "Consultations", 5000], ["Consultation pédiatrique", "Consultations", 7000],
  ["Consultation prénatale (CPN)", "Maternité", 5000], ["Accouchement par voie basse", "Maternité", 60000],
  ["Échographie obstétricale", "Imagerie", 15000], ["Échographie abdominale", "Imagerie", 20000],
  ["Vaccination (PEV et voyageurs)", "Prévention", 3000], ["Test de dépistage du paludisme (TDR)", "Laboratoire", 1500],
  ["Hospitalisation (par jour)", "Hospitalisation", 15000], ["Petite chirurgie", "Chirurgie", 25000],
  ["Soins infirmiers et pansements", "Soins", 2000], ["Kinésithérapie (séance)", "Rééducation", 10000],
  ["Soins dentaires", "Dentaire", 10000], ["Électrocardiogramme (ECG)", "Cardiologie", 10000],
];

const LABORATOIRES = [
  ["Laboratoire Bio-Excellence", "Douala"], ["Labo Santé Plus Akwa", "Douala"], ["Laboratoire Les Analystes Réunis", "Yaoundé"],
  ["Laboratoire biomédical de Bastos", "Yaoundé"], ["Labo Diagnostic Express", "Douala"], ["Laboratoire médical La Référence", "Yaoundé"],
  ["BioLab Bafoussam", "Bafoussam"], ["Laboratoire du Mont Cameroun", "Buea"], ["Laboratoire Sahel Diagnostic", "Maroua"],
  ["Labo Bénoué Analyses", "Garoua"], ["Laboratoire Grassfields", "Bamenda"], ["Laboratoire Océan Bio", "Kribi"],
  ["Labo Fako Médical", "Limbe"], ["Laboratoire Adamaoua Bio", "Ngaoundéré"], ["Laboratoire de l'Est", "Bertoua"],
  ["Laboratoire Biyem-Assi Analyses", "Yaoundé"], ["Labo Précision Makepe", "Douala"], ["Laboratoire Génome Santé", "Douala"],
  ["Laboratoire Vita Bio Essos", "Yaoundé"], ["Labo Ndokoti Diagnostic", "Douala"],
];
// [nom, catégorie, prix, délai, préparation]
const EXAMENS = [
  ["Numération formule sanguine (NFS)", "Hématologie", 5000, "Le jour même", null],
  ["Goutte épaisse (paludisme)", "Parasitologie", 2000, "1 heure", null],
  ["Test de diagnostic rapide du paludisme", "Parasitologie", 1500, "30 minutes", null],
  ["Glycémie à jeun", "Biochimie", 1500, "1 heure", "À jeun depuis 8 heures."],
  ["Hémoglobine glyquée (HbA1c)", "Biochimie", 8000, "24 heures", null],
  ["Sérodiagnostic de Widal (typhoïde)", "Sérologie", 4000, "Le jour même", null],
  ["Sérologie VIH", "Sérologie", 3000, "Le jour même", null],
  ["Antigène HBs (hépatite B)", "Sérologie", 5000, "Le jour même", null],
  ["Test de grossesse (bêta-HCG)", "Hormonologie", 3500, "2 heures", null],
  ["Bilan lipidique complet", "Biochimie", 12000, "24 heures", "À jeun depuis 12 heures."],
  ["Créatinine et urée", "Biochimie", 4000, "Le jour même", null],
  ["Groupe sanguin et rhésus", "Hématologie", 2500, "1 heure", null],
  ["Examen cytobactériologique des urines (ECBU)", "Bactériologie", 6000, "48 heures", "Premières urines du matin."],
  ["Selles KOAP", "Parasitologie", 3000, "24 heures", null],
  ["PSA total", "Hormonologie", 10000, "48 heures", null],
  ["Bilan prénatal complet", "Bilans", 25000, "48 heures", null],
  ["Électrophorèse de l'hémoglobine (drépanocytose)", "Hématologie", 12000, "72 heures", null],
];

// [nom, ville, type]
const ASSURANCES = [
  ["Mboa Assurances Santé", "Douala", "compagnie"], ["Sanaga Assur", "Yaoundé", "compagnie"],
  ["Wouri Mutuelle Santé", "Douala", "compagnie"], ["Kamer Prévoyance", "Yaoundé", "compagnie"],
  ["Équateur Assurances", "Douala", "compagnie"], ["Littoral Garantie Santé", "Douala", "compagnie"],
  ["Afrik Santé Assurance", "Yaoundé", "compagnie"], ["Mont Cameroun Assurances", "Buea", "compagnie"],
  ["Bénoué Courtage", "Garoua", "courtier"], ["Grassfields Insurance Brokers", "Bamenda", "courtier"],
  ["Sahel Mutuelle Assurances", "Maroua", "compagnie"], ["Prévoyance Familiale du Cameroun", "Yaoundé", "compagnie"],
  ["Unité Santé Assurance", "Bafoussam", "compagnie"], ["Horizon Courtage", "Douala", "courtier"],
  ["Océan Assur Kribi", "Kribi", "courtier"], ["Zénith Assurances Santé", "Douala", "compagnie"],
  ["Baobab Courtage", "Yaoundé", "courtier"], ["Étoile Assurances", "Douala", "compagnie"],
  ["Bastos Conseil Assurances", "Yaoundé", "courtier"], ["Adamaoua Assurances", "Ngaoundéré", "compagnie"],
];
// [titre, public, description, options]
const ACTIVITES = [
  ["Assurance santé famille", "Familles", "Couverture des soins de toute la famille dans les cliniques et pharmacies partenaires.",
    [["Formule Essentielle", "Hospitalisation 80 %, consultations 70 %, plafond 1 500 000 FCFA par an."], ["Formule Confort", "Hospitalisation 100 %, optique et dentaire, plafond 5 000 000 FCFA par an."]]],
  ["Santé entreprise (groupe)", "Entreprises et PME", "Contrat collectif pour les salariés et leurs ayants droit, gestion du tiers payant.",
    [["Groupe Standard", "À partir de 10 salariés, tiers payant en pharmacie."], ["Groupe Premium", "Évacuation sanitaire et bilan annuel inclus."]]],
  ["Assurance maternité", "Femmes enceintes", "CPN, échographies, accouchement et suivi du nouveau-né.",
    [["Pack Naissance", "Accouchement normal ou césarienne pris en charge à 90 %."]]],
  ["Assurance scolaire et étudiante", "Élèves et étudiants", "Accidents, consultations et hospitalisation pendant l'année scolaire.",
    [["Formule Campus", "Consultations illimitées au centre médical partenaire."]]],
  ["Assurance seniors", "Personnes de plus de 60 ans", "Suivi des maladies chroniques : hypertension, diabète, arthrose.",
    [["Formule Sérénité", "Médicaments chroniques remboursés à 80 %."]]],
];

/* ------------------------------------------------------------------ */
/* Publicités : [page, titre, image, description, annonceur, contact] */
/* ------------------------------------------------------------------ */

const PUBS = [
  ["PAGE_ACCUEIL", "Consultez un médecin en vidéo, sans vous déplacer", "teleconsultation", "Plus de 40 médecins camerounais disponibles en téléconsultation. Prenez rendez-vous en quelques clics et payez par Orange Money ou MTN MoMo.", null],
  ["PAGE_ACCUEIL", "Vaccination des enfants : protégez-les dès la naissance", "vaccination", "BCG, polio, pentavalent, rougeole : les vaccins du PEV sont gratuits dans les centres de santé. Pensez au carnet de vaccination.", ["structure", 2]],
  ["PAGE_ACCUEIL", "Mboa Assurances Santé : toute la famille couverte", "famille1", "Formule Essentielle dès 9 900 FCFA par mois et par famille. Tiers payant dans plus de 200 pharmacies au Cameroun.", ["assurance", 0]],
  ["PAGE_MEDECIN", "Suivi de grossesse : faites vos 8 consultations prénatales", "prenatal", "Nos gynécologues vous accompagnent de la première échographie à l'accouchement.", ["structure", 7]],
  ["PAGE_MEDECIN", "Bilan de santé complet à 25 000 FCFA", "bilan", "Consultation, NFS, glycémie, bilan lipidique et ECG en une matinée à la Clinique de l'Espérance.", ["structure", 0]],
  ["PAGE_MEDECIN", "Paludisme : une fièvre, un test", "mere", "Au moindre accès de fièvre, faites un test de diagnostic rapide. Dormez sous moustiquaire imprégnée.", null],
  ["PAGE_PHARMACIE", "Pharmacie du Wouri : ouverte 24 h/24, 7 j/7", "pharmacie24", "Garde permanente à Akwa, conseil pharmaceutique et paiement mobile.", ["pharmacie", 0]],
  ["PAGE_PHARMACIE", "Campagne polio : deux gouttes, deux fois", "polio", "Faites vacciner tous les enfants de 0 à 5 ans lors des journées nationales de vaccination.", null],
  ["PAGE_PHARMACIE", "Pharmacie de Bastos : vos médicaments livrés chez vous", "livraison", "Commandez par WhatsApp, recevez en moins de 2 heures à Yaoundé.", ["pharmacie", 2]],
  ["PAGE_STRUCTURE_SANTE", "Pesée et suivi gratuits des bébés chaque mercredi", "pesee", "Clinique Mère et Enfant Akwa : pesée, vaccination et conseils nutritionnels.", ["structure", 7]],
  ["PAGE_STRUCTURE_SANTE", "Accoucher en toute sérénité", "accouchement", "Maternité équipée, sages-femmes disponibles jour et nuit à la Polyclinique Bonanjo.", ["structure", 1]],
  ["PAGE_STRUCTURE_SANTE", "Urgences 24 h/24 au Centre médical La Grâce", "urgences", "Service d'urgence, ambulance et laboratoire ouverts en permanence à Yaoundé.", ["structure", 2]],
  ["PAGE_ASSURANCES", "Kamer Prévoyance : la santé de vos proches assurée", "famille2", "Formule famille dès 9 900 FCFA par mois, sans questionnaire médical jusqu'à 45 ans.", ["assurance", 3]],
  ["PAGE_ASSURANCES", "Sanaga Assur : votre santé, notre engagement", "pere", "Hospitalisation prise en charge à 100 % dans nos cliniques partenaires.", ["assurance", 1]],
  ["PAGE_ASSURANCES", "Comparez les assurances santé du Cameroun", "famille3", "Compagnies et courtiers agréés, formules et garanties : trouvez la couverture adaptée à votre budget.", null],
];

/* ------------------------------------------------------------------ */
/* Annonces : [libellé, courte description, description, image, jours] */
/* ------------------------------------------------------------------ */

const ANNONCES = [
  ["Dépistage gratuit du diabète et de l'hypertension à Douala",
    "Glycémie, tension et conseils nutritionnels offerts du lundi au samedi, de 8 h à 15 h.",
    "Les centres de santé partenaires de Douala (Akwa, Bonamoussadi, Makepe, Kotto) organisent une semaine de dépistage gratuit du diabète et de l'hypertension artérielle. Venez à jeun pour la glycémie, apportez votre carnet de santé. Les personnes dépistées sont orientées vers un médecin le jour même.",
    IMG.structure[3], 30],
  ["Journées nationales de vaccination contre la poliomyélite",
    "Tous les enfants de 0 à 5 ans doivent recevoir deux gouttes, même s'ils ont déjà été vaccinés.",
    "Les équipes de vaccination passent de porte en porte dans les dix régions du Cameroun et sont présentes dans les centres de santé, marchés et écoles. Le vaccin est gratuit. Gardez votre carnet de vaccination et faites marquer le doigt de l'enfant.",
    IMG.pub.polio, 21],
  ["Octobre rose et Movember toute l'année : dépistage des cancers",
    "Examen des seins, frottis du col et dosage PSA à prix réduit dans les cliniques partenaires.",
    "Le cancer du sein, du col de l'utérus et de la prostate se soignent mieux lorsqu'ils sont détectés tôt. À Yaoundé, Douala, Bafoussam et Garoua, les cliniques partenaires proposent des consultations de dépistage à tarif réduit. Prenez rendez-vous avec un gynécologue ou un médecin généraliste depuis l'application.",
    IMG.pub.prenatal, 60],
  ["Grande collecte de sang à Yaoundé",
    "Un don de sang peut sauver trois vies. Rendez-vous samedi au Boulevard du 20 Mai, de 8 h à 16 h.",
    "Les besoins en sang sont importants dans les maternités et les services d'urgence. Toute personne de 18 à 60 ans, pesant plus de 50 kg et en bonne santé, peut donner. Pensez à bien manger avant le don et à apporter votre carte nationale d'identité. Une collation est offerte à chaque donneur.",
    IMG.laboratoire[6], 14],
  ["Distribution de moustiquaires imprégnées dans les ménages",
    "Dormez chaque nuit sous moustiquaire : c'est la meilleure protection contre le paludisme.",
    "Les relais communautaires distribuent gratuitement des moustiquaires imprégnées d'insecticide à longue durée dans le Littoral, le Centre et l'Extrême-Nord. Une moustiquaire pour deux personnes. Au moindre accès de fièvre, faites un test de diagnostic rapide en pharmacie ou au centre de santé.",
    IMG.pub.mere, 45],
  ["Semaine de la santé bucco-dentaire",
    "Contrôle dentaire et détartrage à prix réduit chez les dentistes partenaires.",
    "Une carie non soignée peut entraîner douleurs et infections. Pendant toute la semaine, les dentistes partenaires de Douala, Yaoundé et Buea proposent un contrôle gratuit et un détartrage à tarif réduit. Brossez-vous les dents deux fois par jour et limitez les boissons sucrées.",
    IMG.structure[18], 21],
  ["Caravane médicale gratuite dans le Nord et l'Extrême-Nord",
    "Consultations, médicaments essentiels et vaccinations à Garoua, Maroua et dans les villages voisins.",
    "Une équipe de médecins, sages-femmes et infirmiers sillonne les départements de la Bénoué, du Diamaré et du Mayo-Tsanaga pendant trois semaines. Consultations générales, suivi des femmes enceintes, vaccination des enfants et sensibilisation à l'hygiène de l'eau. Le programme détaillé est affiché dans les centres de santé.",
    IMG.structure[9], 30],
  ["Consultations ophtalmologiques à prix réduit",
    "Examen de la vue, dépistage du glaucome et lunettes à prix solidaire.",
    "Les ophtalmologues partenaires reçoivent les patients sur rendez-vous pour un examen complet de la vue. Les enfants scolarisés et les personnes de plus de 60 ans bénéficient d'une réduction supplémentaire. Prenez rendez-vous depuis l'application AZA SANTE.",
    IMG.structure[13], 30],
];

/* ------------------------------------------------------------------ */

const acces = []; // pour le PDF : { categorie, nom, etablissement, telephone, email, ... }

async function referentiels() {
  const pays = await prisma.pays.findFirst({ where: { code_iso2: "CM" } });
  if (!pays) throw new Error("Pays CM absent : chargez d'abord les référentiels.");
  const villes = await prisma.ville.findMany({ where: { pays_id: pays.pays_id } });
  const villeCache = {};
  const ville = async (nom) => {
    if (villeCache[nom]) return villeCache[nom];
    const cle = sansAccent(nom).slice(0, 5);
    let v = villes.find((x) => sansAccent(x.nom).startsWith(cle));
    if (!v) { v = await prisma.ville.create({ data: { nom, pays_id: pays.pays_id } }); villes.push(v); }
    villeCache[nom] = v;
    return v;
  };
  const existantes = await prisma.specialite.findMany();
  const specialites = {};
  for (const [nom] of SPECIALITES) {
    specialites[nom] = existantes.find((x) => sansAccent(x.nom) === sansAccent(nom))
      ?? existantes.find((x) => sansAccent(x.nom).startsWith(sansAccent(nom).slice(0, 6)))
      ?? (await prisma.specialite.create({ data: { nom } }));
  }
  const horaires = new Map((await prisma.horaire.findMany()).map((h) => [h.heure_debut.toISOString().slice(11, 16), h]));
  const roles = Object.fromEntries((await prisma.role.findMany()).map((r) => [r.libelle, r]));
  return { pays, ville, specialites, horaires, roles };
}

let hashPin, hashMdp;
async function compte({ serie, n, prenom, nom, role, pays_id, categorie, etablissement, fonction, cleEmail }) {
  const telephone_connexion = tel(serie, n);
  const adresse = email(cleEmail ?? `${slug(prenom)}.${slug(nom)}.${serie}${n}`);
  let utilisateur = await prisma.utilisateur.findUnique({ where: { telephone_connexion } });
  if (!utilisateur) {
    utilisateur = await prisma.utilisateur.create({
      data: {
        nom, prenom, email: adresse, telephone: `+${telephone_connexion}`,
        mot_de_passe_hash: hashMdp, role_id: role.role_id, pays_id, statut_compte: "actif",
        telephone_connexion, telephone_verifie: true, pin_hash: hashPin, pin_provisoire: false,
      },
    });
  }
  acces.push({ categorie, nom: `${prenom} ${nom}`, etablissement: etablissement ?? "", fonction: fonction ?? "", telephone: affTel(telephone_connexion), email: utilisateur.email });
  return utilisateur;
}

const debutJour = (decalage, heure, minute = 0) => {
  // Heure murale du Cameroun (UTC+1) -> instant UTC.
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + decalage);
  d.setUTCHours(heure - 1, minute, 0, 0);
  return d;
};

async function codeUnique() {
  let code = genererCodeConsultation();
  while (await prisma.rendezVous.findUnique({ where: { code_unique: code }, select: { rdv_id: true } })) code = genererCodeConsultation();
  return code;
}

async function creerRdv({ medecin, patient, type, statut, date, creneau, lieu, motif, tarif, passe }) {
  const code_unique = await codeUnique();
  return prisma.$transaction(async (tx) => {
    const rdv = await tx.rendezVous.create({
      data: {
        patient_id: patient.patient_id, medecin_id: medecin.medecin_id, type_rdv: type, date_creneau: date, statut,
        motif, code_unique, qr_token_secret: crypto.randomBytes(32).toString("hex"),
        delai_confirmation_heures: 4, accepte_le: passe ? new Date(date.getTime() - 86_400_000) : new Date(),
        lieu_rdv: type === "physique" ? lieu : null,
        ...(passe ? {
          medecin_present_le: date, patient_present_le: new Date(date.getTime() + 5 * 60_000),
          termine_le: new Date(date.getTime() + 30 * 60_000),
        } : {}),
      },
    });
    if (creneau) await reserverCreneau(tx, creneau.creneau_id, rdv.rdv_id);
    const transaction = await tx.transactionPaiement.create({
      data: {
        montant: tarif, devise: "xaf", statut: "reussie", fournisseur: "campay",
        campay_reference: `DEMO-${code_unique}`, campay_operator: rdv.code_unique.charCodeAt(0) % 2 ? "MTN" : "ORANGE",
        numero_payeur: null, rdv_id_cible: rdv.rdv_id, montant_honoraires: tarif,
      },
    });
    await tx.compteEscrow.create({
      data: { rdv_id: rdv.rdv_id, transaction_id: transaction.transaction_id, montant: tarif, statut: passe ? "libere" : "sequestre" },
    });
    return rdv;
  });
}

const MOTIFS = ["Fièvre et maux de tête depuis trois jours", "Contrôle de tension", "Douleurs abdominales", "Suivi de traitement",
  "Toux persistante", "Bilan de santé annuel", "Renouvellement d'ordonnance", "Fatigue et vertiges", "Suivi de grossesse", "Éruption cutanée"];
const AVIS = [
  [5, "Docteur très à l'écoute, il a pris le temps de tout m'expliquer. Je recommande vivement."],
  [5, "Rendez-vous à l'heure et consultation sérieuse. Le paiement par MoMo est très pratique."],
  [4, "Bon accueil au cabinet, un peu d'attente mais un médecin compétent."],
  [5, "Ma fille a été soignée rapidement, merci docteur !"],
  [4, "Explications claires et ordonnance reçue le jour même."],
  [5, "Excellente prise en charge, je reviendrai sans hésiter."],
];

async function creer() {
  const ref = await referentiels();
  hashPin = await bcrypt.hash(PIN, SALT_ROUNDS);
  hashMdp = await bcrypt.hash(MOT_DE_PASSE, SALT_ROUNDS);
  const cm = ref.pays.pays_id;
  const bilan = { medecins: 0, rdv: 0, patients: 0, pharmacies: 0, structures: 0, laboratoires: 0, assurances: 0, publicites: 0 };

  // Administration de la démo.
  // Un superadmin réel existe (production) : il sert d'annonceur, aucun compte
  // d'administration au mot de passe connu n'est créé.
  const admin = await prisma.utilisateur.findFirst({ where: { role_id: ref.roles.superadmin.role_id, NOT: { email: { endsWith: `@${DOMAINE}` } } }, orderBy: { email: "asc" } })
    ?? await compte({ serie: 9, n: 1, prenom: "Admin", nom: "Démo", role: ref.roles.superadmin, pays_id: cm, categorie: "Administration", fonction: "Superadmin (back-office)", cleEmail: "admin" });

  // Patients.
  const patients = [];
  for (const [i, complet] of PATIENTS.entries()) {
    const [prenom, ...reste] = complet.split(" ");
    const u = await compte({ serie: 2, n: i + 1, prenom, nom: reste.join(" "), role: ref.roles.patient, pays_id: cm, categorie: "Patients" });
    let p = await prisma.patient.findUnique({ where: { utilisateur_id: u.utilisateur_id } });
    if (!p) { p = await prisma.patient.create({ data: { utilisateur_id: u.utilisateur_id, date_naissance: new Date(Date.UTC(1965 + (i * 3) % 40, i % 12, 1 + i)) } }); bilan.patients += 1; }
    patients.push({ ...p, utilisateur: u });
  }

  // Établissements (avant les médecins : adresses de cabinet).
  const fiche = async (modele, cleGeo, cle, data, villeNom, i) => {
    let f = await prisma[modele].findFirst({ where: { telephone: data.telephone } });
    if (f) return { fiche: f, cree: false };
    f = await prisma[modele].create({ data });
    const [lat, lng] = pres(VILLES[villeNom].coord, i);
    await geo[cleGeo].appliquer(f[cle], lat, lng);
    return { fiche: f, cree: true };
  };
  const RESPONSABLES = ["Paulette Ekwalla", "Gaston Nyemb", "Monique Ndoumbè", "Ernest Takam", "Chantal Ewané", "Robert Tamba",
    "Juliette Mbappé Eboa", "Alphonse Ngando", "Henriette Mpondo", "Benoît Kouotou", "Cécile Nkolo", "Daniel Fotso",
    "Yolande Metomo", "Ferdinand Kamga", "Madeleine Bisseck", "Prosper Wamba", "Albertine Zé", "Emile Kana",
    "Marguerite Mfou", "Norbert Djomo"];
  const responsable = (i, decal) => RESPONSABLES[(i + decal) % RESPONSABLES.length].split(" ");

  const etabs = { pharmacie: [], structure: [], laboratoire: [], assurance: [] };

  for (const [i, [nom, v, garde]] of PHARMACIES.entries()) {
    const ville = await ref.ville(v);
    const q = quartier(v, i);
    const telFiche = `+${tel(3, 100 + i + 1)}`;
    const services = [SERVICES_PHARMACIE[i % 10], SERVICES_PHARMACIE[(i + 3) % 10], SERVICES_PHARMACIE[(i + 5) % 10], SERVICES_PHARMACIE[(i + 7) % 10]];
    const { fiche: ph, cree } = await fiche("pharmacie", "pharmacie", "pharmacie_id", {
      nom, pays_id: cm, ville_id: ville.ville_id, telephone: telFiche, statut_verification: "publie",
      date_premiere_publication: new Date(), numero_ordre_titulaire: `ONPC-DEMO-${String(i + 1).padStart(3, "0")}`,
      image_nom: IMG.pharmacie[i], piece_identite_nom: "demo/piece", document_agrement_nom: "demo/agrement",
      adresse: `${q}, ${ville.nom}`, email: email(`contact.${slug(nom)}`),
      horaires: garde ? H24 : HORAIRES_STANDARD, horaires_note: garde ? "Ouverte 24 h/24, 7 j/7" : "Garde selon le tableau de l'Ordre",
      description_enrichie: `Officine située à ${q} (${ville.nom}). Large gamme de médicaments génériques et de spécialités, conseils personnalisés et paiement par Mobile Money.${NOTE_DEMO}`,
      services_particuliers: services.join("\n"),
    }, v, i);
    bilan.pharmacies += cree ? 1 : 0;
    const [p, n] = responsable(i, 0);
    const u = await compte({ serie: 3, n: i + 1, prenom: p, nom: n, role: ref.roles.agent_pharmacie, pays_id: cm, categorie: "Pharmacies", etablissement: nom, fonction: "Pharmacien titulaire" });
    await prisma.agentPharmacie.upsert({ where: { utilisateur_id_pharmacie_id: { utilisateur_id: u.utilisateur_id, pharmacie_id: ph.pharmacie_id } }, update: {}, create: { utilisateur_id: u.utilisateur_id, pharmacie_id: ph.pharmacie_id, fonction: "Pharmacien titulaire" } });
    etabs.pharmacie.push(ph);
  }

  for (const [i, [nom, v, type, urgences]] of STRUCTURES.entries()) {
    const ville = await ref.ville(v);
    const q = quartier(v, i + 2);
    const { fiche: st, cree } = await fiche("structureSante", "structure", "structure_id", {
      nom, pays_id: cm, ville_id: ville.ville_id, telephone: `+${tel(4, 100 + i + 1)}`, statut_verification: "publie",
      date_premiere_publication: new Date(), type_structure: type,
      image_nom: IMG.structure[i], piece_identite_nom: "demo/piece", document_agrement_nom: "demo/agrement",
      adresse: `${q}, ${ville.nom}`, email: email(`contact.${slug(nom)}`),
      horaires: urgences ? H24 : HORAIRES_STANDARD, urgences_24h: Boolean(urgences),
      horaires_note: urgences ? "Urgences ouvertes 24 h/24" : null,
      description_enrichie: `${nom} accueille les patients à ${q} (${ville.nom}) : consultations, maternité, imagerie et laboratoire. Prise en charge des assurés des principales compagnies.${NOTE_DEMO}`,
      presentation_equipe: "Une équipe de médecins généralistes et spécialistes, sages-femmes, infirmiers diplômés d'État et techniciens de laboratoire.",
    }, v, i);
    bilan.structures += cree ? 1 : 0;
    if (cree) {
      const choix = PRESTATIONS.filter((_, k) => (k + i) % 3 !== 0);
      await prisma.prestationStructure.createMany({ data: choix.map(([pn, categorie, prix]) => ({ structure_id: st.structure_id, nom: pn, categorie, prix: prix + (i % 4) * 500 })) });
    }
    const [p, n] = responsable(i, 5);
    const u = await compte({ serie: 4, n: i + 1, prenom: p, nom: n, role: ref.roles.agent_structure_sante, pays_id: cm, categorie: "Centres de santé", etablissement: nom, fonction: "Directeur / Directrice" });
    await prisma.agentStructureSante.upsert({ where: { utilisateur_id_structure_id: { utilisateur_id: u.utilisateur_id, structure_id: st.structure_id } }, update: {}, create: { utilisateur_id: u.utilisateur_id, structure_id: st.structure_id, fonction: "Directeur" } });
    etabs.structure.push(st);
  }

  for (const [i, [nom, v]] of LABORATOIRES.entries()) {
    const ville = await ref.ville(v);
    const q = quartier(v, i + 4);
    const { fiche: lab, cree } = await fiche("laboratoire", "laboratoire", "laboratoire_id", {
      nom, pays_id: cm, ville_id: ville.ville_id, telephone: `+${tel(5, 100 + i + 1)}`, statut_verification: "publie",
      date_premiere_publication: new Date(), localisation: `${q}, ${ville.nom}`, email: email(`contact.${slug(nom)}`),
      agrement: `MINSANTE-LAB-DEMO-${String(i + 1).padStart(3, "0")}`,
      description: `Laboratoire d'analyses médicales à ${q} (${ville.nom}) : hématologie, biochimie, sérologie, parasitologie. Prélèvements à domicile sur rendez-vous, résultats par WhatsApp.${NOTE_DEMO}`,
      image_nom: IMG.laboratoire[i], piece_identite_nom: "demo/piece", document_agrement_nom: "demo/agrement",
    }, v, i);
    bilan.laboratoires += cree ? 1 : 0;
    if (cree) {
      const choix = EXAMENS.filter((_, k) => (k + i) % 4 !== 0);
      await prisma.examenLaboratoire.createMany({ data: choix.map(([en, categorie, prix, delai_resultat, preparation]) => ({ laboratoire_id: lab.laboratoire_id, nom: en, categorie, prix: prix + (i % 3) * 500, delai_resultat, preparation })) });
    }
    const [p, n] = responsable(i, 10);
    const u = await compte({ serie: 5, n: i + 1, prenom: p, nom: n, role: ref.roles.agent_laboratoire, pays_id: cm, categorie: "Laboratoires", etablissement: nom, fonction: "Biologiste responsable" });
    await prisma.agentLaboratoire.upsert({ where: { utilisateur_id_laboratoire_id: { utilisateur_id: u.utilisateur_id, laboratoire_id: lab.laboratoire_id } }, update: {}, create: { utilisateur_id: u.utilisateur_id, laboratoire_id: lab.laboratoire_id, fonction: "Biologiste responsable" } });
    etabs.laboratoire.push(lab);
  }

  for (const [i, [nom, v, type]] of ASSURANCES.entries()) {
    const ville = await ref.ville(v);
    const { fiche: as, cree } = await fiche("serviceAssurance", "assurance", "service_assurance_id", {
      nom, pays_id: cm, ville_id: ville.ville_id, telephone: `+${tel(6, 100 + i + 1)}`, statut_verification: "publie",
      file_url: IMG.assurance[i], email: email(`contact.${slug(nom)}`), agrement: `CIMA-DEMO-${String(i + 1).padStart(3, "0")}`, type_acteur: type,
      description: type === "courtier"
        ? `Courtier en assurances agréé basé à ${ville.nom} : nous comparons pour vous les offres santé des compagnies du marché camerounais et gérons vos sinistres.${NOTE_DEMO}`
        : `Compagnie d'assurance santé basée à ${ville.nom} : formules individuelles, familiales et entreprises, tiers payant dans les pharmacies et cliniques partenaires.${NOTE_DEMO}`,
    }, v, i);
    bilan.assurances += cree ? 1 : 0;
    if (cree) {
      for (const [k, [titre, public_cible, description, options]] of ACTIVITES.entries()) {
        if ((k + i) % 5 === 4) continue;
        const act = await prisma.activite.create({ data: { service_assurance_id: as.service_assurance_id, titre, public_cible, description } });
        await prisma.optionActivite.createMany({ data: options.map(([libelle, d]) => ({ activite_id: act.activite_id, libelle, description: d })) });
      }
    }
    const [p, n] = responsable(i, 15);
    const u = await compte({ serie: 6, n: i + 1, prenom: p, nom: n, role: ref.roles.agent_assurance, pays_id: cm, categorie: "Assurances", etablissement: nom, fonction: type === "courtier" ? "Gérant du cabinet" : "Directeur commercial" });
    await prisma.agentAssurance.upsert({ where: { utilisateur_id_service_assurance_id: { utilisateur_id: u.utilisateur_id, service_assurance_id: as.service_assurance_id } }, update: {}, create: { utilisateur_id: u.utilisateur_id, service_assurance_id: as.service_assurance_id, fonction: "Responsable" } });
    etabs.assurance.push(as);
  }

  // Médecins, agenda, RDV, avis.
  const medecinsCrees = [];
  for (const m of construireMedecins()) {
    const ville = await ref.ville(m.ville);
    const u = await compte({ serie: 1, n: m.n, prenom: m.prenom, nom: m.nom, role: ref.roles.medecin, pays_id: cm, categorie: "Médecins", etablissement: `${m.specialite} — ${ville.nom}`, fonction: m.video ? "Cabinet + vidéo" : "Cabinet" });
    const q = quartier(m.ville, m.n);
    const numero_ordre = `DEMO-${String(m.n).padStart(4, "0")}`;
    let medecin = await prisma.medecin.findUnique({ where: { utilisateur_id: u.utilisateur_id } });
    if (!medecin) {
      medecin = await prisma.medecin.create({
        data: {
          utilisateur_id: u.utilisateur_id, specialite_id: ref.specialites[m.specialite].specialite_id, numero_ordre,
          statut_verification: "publie", date_premiere_publication: new Date(), statut_ordre: "inscrit",
          pays_exercice_id: cm, ville_exercice_id: ville.ville_id, teleconsultation_activee: m.video, tarif_indicatif: m.tarif,
          photo_url: m.photo,
          biographie: `${m.femme ? "Docteure" : "Docteur"} en ${m.specialite.toLowerCase()}, cabinet à ${q} (${ville.nom}). ${BIOS[m.specialite]} Consultations ${m.video ? "au cabinet et en vidéo" : "au cabinet"}, en français et en anglais.`,
          cni_url: "demo/cni", attestation_url: "demo/attestation",
        },
      });
      await prisma.portefeuilleMedecin.create({ data: { medecin_id: medecin.medecin_id } }).catch(() => {});
      const [lat, lng] = pres(VILLES[m.ville].coord, m.n);
      await geo.medecin.appliquer(medecin.medecin_id, lat, lng);
      const dispos = Object.entries(GABARITS[m.gabarit]).flatMap(([jour, heures]) =>
        heures.map((h) => ref.horaires.get(h)).filter(Boolean).map((h) => ({ medecin_id: medecin.medecin_id, horaire_id: h.horaire_id, jour_semaine: jour })));
      if (dispos.length) await prisma.disponibiliteMedecin.createMany({ data: dispos, skipDuplicates: true });
      bilan.medecins += 1;
    }
    await synchroniserCreneauxMedecin(medecin.medecin_id);
    medecinsCrees.push({ ...m, medecin, ville, q, numero_ordre });

    if (await prisma.rendezVous.count({ where: { medecin_id: medecin.medecin_id } })) continue;
    const lieu = `Cabinet du Dr ${m.nom}, ${q}, ${ville.nom}`;
    const pA = patients[(m.n * 3) % patients.length];
    const pB = patients[(m.n * 3 + 1) % patients.length];
    const pC = patients[(m.n * 3 + 2) % patients.length];
    // Cases libres à venir (à partir de demain) : deux cases distinctes.
    const libres = await prisma.creneauAgenda.findMany({
      where: { medecin_id: medecin.medecin_id, statut: "disponible", rdv_id: null, date: { gt: new Date() } },
      orderBy: [{ date: "asc" }], include: { horaire: true }, take: 40,
    });
    const futurs = [];
    for (const c of libres.slice((m.n % 5) * 2)) {
      try {
        const r = await resoudreCreneauReservable({ medecin_id: medecin.medecin_id, creneau_id: c.creneau_id });
        if (!futurs.some((x) => x.creneau.date.getTime() === c.date.getTime())) futurs.push(r);
      } catch { /* case passée ou prise */ }
      if (futurs.length === 2) break;
    }
    // 1) RDV physique honoré (passé) : ouvre la téléconsultation à ce patient.
    const passe = await creerRdv({ medecin, patient: pA, type: "physique", statut: "honore", date: debutJour(-(3 + (m.n % 12)), 9 + (m.n % 6)), lieu, motif: MOTIFS[m.n % 10], tarif: m.tarif, passe: true });
    bilan.rdv += 1;
    // 2) Téléconsultation (même patient) ou RDV physique, confirmé et payé.
    if (futurs[0]) {
      await creerRdv({ medecin, patient: m.video ? pA : pB, type: m.video ? "teleconsultation" : "physique", statut: "confirme", date: futurs[0].debut, creneau: futurs[0].creneau, lieu, motif: m.video ? "Suivi après consultation au cabinet" : MOTIFS[(m.n + 3) % 10], tarif: m.tarif });
      bilan.rdv += 1;
    }
    // 3) RDV physique confirmé et payé.
    if (futurs[1]) {
      await creerRdv({ medecin, patient: m.video ? pB : pC, type: "physique", statut: "confirme", date: futurs[1].debut, creneau: futurs[1].creneau, lieu, motif: MOTIFS[(m.n + 6) % 10], tarif: m.tarif });
      bilan.rdv += 1;
    }
    // Avis vérifié sur le RDV honoré (3 médecins sur 4).
    if (m.n % 4 !== 0) {
      const [note, commentaire] = AVIS[m.n % AVIS.length];
      await prisma.avisMedecin.create({
        data: {
          utilisateur_id: pA.utilisateur.utilisateur_id, medecin_id: medecin.medecin_id, rdv_id: passe.rdv_id, note, commentaire,
          note_ponctualite: note, note_ecoute: 5, note_explications: note, recommande: true,
          statut_moderation: "publie", date_moderation: new Date(), date_creation: new Date(passe.date_creneau.getTime() + 86_400_000),
        },
      });
      await recalculerNoteMedecin(medecin.medecin_id);
    }
  }

  // Ordre des médecins : copie locale du registre ONMC.
  for (const { prenom, nom, numero_ordre } of medecinsCrees) {
    const numero_normalise = normaliserNumeroOrdre(numero_ordre);
    if (await prisma.onmcMedecin.findFirst({ where: { numero_normalise } })) continue;
    const nom_complet = `${nom.toUpperCase()} ${prenom}`;
    await prisma.onmcMedecin.create({ data: { numero_ordre, numero_normalise, nom_complet, nom_normalise: normaliserNom(nom_complet).slice(0, 255), qualite: `Médecin ${MARQUE}`, date_synchronisation: new Date() } });
  }
  await recalculerStatutsOrdre();

  // Publicités : forfait interne non vendable par emplacement, 3 rangs.
  const aujourdhui = new Date(); aujourdhui.setUTCHours(0, 0, 0, 0);
  const fin = new Date(aujourdhui.getTime() + DUREE_PUB_JOURS * 86_400_000);
  const rangs = {};
  const forfaitsDemo = (await prisma.forfaitPublicitaire.findMany({ where: { libelle: { contains: MARQUE } }, select: { forfait_publicitaire_id: true } })).map((f) => f.forfait_publicitaire_id);
  for (const [page, titre, cleImage, description, annonceur] of PUBS) {
    const emplacement = await prisma.emplacementPublicitaire.findFirst({ where: { OR: [{ code: page }, { pages: { has: page } }] } })
      ?? await prisma.emplacementPublicitaire.create({ data: { code: page, libelle: page, description: MARQUE, pages: [page], nombre_places: 3, actif: true } });
    rangs[page] = (rangs[page] ?? 0) + 1;
    if (await prisma.publicite.findFirst({ where: { titre, emplacement_publicitaire_id: emplacement.emplacement_publicitaire_id } })) continue;
    // Rang déjà occupé sur la période par une autre publicité payée : annulée.
    const annulees = await prisma.publicite.updateMany({
      where: {
        emplacement_publicitaire_id: emplacement.emplacement_publicitaire_id, pays_id: cm, rang: rangs[page], statut: "payee",
        date_fin: { gt: aujourdhui }, date_debut: { lt: fin }, NOT: { forfait_publicitaire_id: { in: forfaitsDemo } },
      },
      data: { statut: "annulee" },
    });
    bilan.publicites_annulees = (bilan.publicites_annulees ?? 0) + annulees.count;
    const libelleForfait = `Diffusion démo (interne) ${MARQUE}`;
    const forfait = await prisma.forfaitPublicitaire.findFirst({ where: { emplacement_publicitaire_id: emplacement.emplacement_publicitaire_id, libelle: libelleForfait } })
      ?? await prisma.forfaitPublicitaire.create({ data: { emplacement_publicitaire_id: emplacement.emplacement_publicitaire_id, libelle: libelleForfait, prix: 0, duree_jours: DUREE_PUB_JOURS, rang: 1, pays_id: cm, actif: false } });
    const etab = annonceur ? etabs[annonceur[0]][annonceur[1]] : null;
    const image = IMG.pub[cleImage];
    const credit = IMG.credits[image] ? `\n\nPhoto : ${IMG.credits[image]} (Wikimedia Commons).` : "\n\nPhoto : Pexels.";
    await prisma.publicite.create({
      data: {
        forfait_publicitaire_id: forfait.forfait_publicitaire_id, emplacement_publicitaire_id: emplacement.emplacement_publicitaire_id,
        utilisateur_id: admin.utilisateur_id, pays_id: cm, titre, visuel_url: image, date_debut: aujourdhui, date_fin: fin,
        statut_moderation: "validee", statut: "payee", rang: rangs[page], description: `${description}${credit}`,
        telephone_contact: etab?.telephone ?? null, email_contact: etab?.email ?? null,
        localisation: etab ? (etab.adresse ?? etab.localisation ?? null) : null,
        annonceur_nom: NOM_MARQUE, annonceur_entreprise: etab?.nom ?? NOM_MARQUE, date_moderation: new Date(), date_paiement: new Date(), montant: 0, devise: "XAF",
        moderateur_id: admin.utilisateur_id,
      },
    });
    forfaitsDemo.push(forfait.forfait_publicitaire_id);
    bilan.publicites += 1;
  }

  // Annonces de santé publique.
  for (const [libelle, courte_description, description, cleImage, jour_validite] of ANNONCES) {
    if (await prisma.annonce.findFirst({ where: { libelle } })) continue;
    await prisma.annonce.create({ data: { libelle, courte_description, description, file_url: cleImage, jour_validite, statut: true } });
    bilan.annonces = (bilan.annonces ?? 0) + 1;
  }

  bilan.abonnements_assurance = await abonnerAssurances(etabs.assurance, cm);
  bilan.abonnements_presence = await abonnerPresence(cm);

  fs.writeFileSync(path.join(ICI, "acces-demo-cameroun.json"), JSON.stringify({ pin: PIN, mot_de_passe: MOT_DE_PASSE, acces }, null, 1));
  console.log("Démo Cameroun :", bilan);
  console.log(`${acces.length} accès écrits dans prisma/scripts/acces-demo-cameroun.json (PIN ${PIN}).`);
}

/* ------------------------------------------------------------------ */
/* Abonnements des assurances                                         */
/* ------------------------------------------------------------------ */

// Sans abonnement valide, la fiche publique d'une assurance se réduit au nom
// et à la ville (filtrerFiche, assurance.controller.js) : 15 sur 20 sont
// abonnées et ont payé (premium un sur deux, sinon enrichie), pour 12 mois.
const NIVEAUX_ASSURANCE = [
  { code: "enrichie", libelle: "Présence enrichie", rang: 1, prix: 15000,
    droits: { siege_complet: true, afficher_activites: true, afficher_agences: true, formulaire_contact: true, suivi_demandes: true,
      video_presentation: false, stats_completes: false, vitrine_premium: false, export_stats: false, max_agences: 3, max_photos: 5, max_gestionnaires: 2 } },
  { code: "premium", libelle: "Présence premium", rang: 2, prix: 35000,
    droits: { siege_complet: true, afficher_activites: true, afficher_agences: true, formulaire_contact: true, suivi_demandes: true,
      video_presentation: true, stats_completes: true, vitrine_premium: true, export_stats: true, max_agences: null, max_photos: 20, max_gestionnaires: 5 } },
];
const NB_ASSURANCES_ABONNEES = 15;

async function abonnerAssurances(assurances, pays_id) {
  const niveaux = {};
  for (const n of NIVEAUX_ASSURANCE) {
    niveaux[n.code] = await prisma.niveauAbonnementAssurance.findUnique({ where: { code: n.code } })
      ?? await prisma.niveauAbonnementAssurance.create({ data: { code: n.code, libelle: n.libelle, rang: n.rang, actif: true, ...n.droits } });
    const tarif = await prisma.tarifAbonnementAssurance.findFirst({ where: { niveau_id: niveaux[n.code].niveau_id, pays_id, actif: true } });
    if (!tarif) await prisma.tarifAbonnementAssurance.create({ data: { niveau_id: niveaux[n.code].niveau_id, pays_id, devise: "xaf", prix_mensuel: n.prix, actif: true } });
  }
  const geoAgence = creerAccesseurGeospatial({ table: "agence", colonne: "gps", clePrimaire: "agence_id" });
  const debut = new Date(); debut.setUTCHours(0, 0, 0, 0); debut.setUTCDate(debut.getUTCDate() - 20);
  const fin = new Date(debut); fin.setUTCMonth(fin.getUTCMonth() + 12);
  let n = 0;
  for (const [i, as] of assurances.entries()) {
    if (await prisma.abonnementAssurance.findFirst({ where: { service_assurance_id: as.service_assurance_id, statut: "actif" } })) continue;
    // Les autres : 3 mois « enrichie » offerts (geste commercial, sans
    // paiement), pour que leur fiche garde photo et description.
    if (i >= NB_ASSURANCES_ABONNEES) {
      const def = NIVEAUX_ASSURANCE[0];
      const finGeste = new Date(debut); finGeste.setUTCMonth(finGeste.getUTCMonth() + 3);
      await prisma.abonnementAssurance.create({
        data: {
          service_assurance_id: as.service_assurance_id, niveau_id: niveaux[def.code].niveau_id, duree_mois: 3, prix_mensuel_applique: def.prix,
          remise_pourcent: 100, montant_total: 0, devise: "xaf", date_debut: debut, date_fin: finGeste, statut: "actif",
          origine: "geste", motif: `Période d'essai offerte ${MARQUE}`,
        },
      });
      continue;
    }
    const def = NIVEAUX_ASSURANCE.find((x) => x.code === (i % 2 === 0 ? "premium" : "enrichie"));
    const niveau = niveaux[def.code];
    const montant = def.prix * 12 * 0.9; // remise de 10 % sur 12 mois
    await prisma.$transaction(async (tx) => {
      const transaction = await tx.transactionPaiement.create({
        data: { montant, devise: "xaf", statut: "reussie", fournisseur: "campay", campay_reference: `DEMO-ABO-${as.service_assurance_id.slice(0, 8)}`, campay_operator: i % 2 ? "MTN" : "ORANGE", abonnement_assurance_id_cible: null },
      });
      const abo = await tx.abonnementAssurance.create({
        data: {
          service_assurance_id: as.service_assurance_id, niveau_id: niveau.niveau_id, duree_mois: 12, prix_mensuel_applique: def.prix,
          remise_pourcent: 10, montant_total: montant, devise: "xaf", date_debut: debut, date_fin: fin, statut: "actif",
          transaction_id: transaction.transaction_id, origine: "self_service", motif: MARQUE,
        },
      });
      await tx.transactionPaiement.update({ where: { transaction_id: transaction.transaction_id }, data: { abonnement_assurance_id_cible: abo.abonnement_id } });
      await emettreFactureAbonnement(tx, abo.abonnement_id, transaction);
    });
    // Agences (siège + 1 ou 2 agences) et photos de la médiathèque.
    const villes = ["Douala", "Yaoundé", "Bafoussam", "Garoua", "Bamenda", "Kribi"];
    const nbAgences = def.code === "premium" ? 3 : 2;
    for (let k = 0; k < nbAgences; k += 1) {
      const v = villes[(i + k) % villes.length];
      const q = quartier(v, i + k);
      const agence = await prisma.agence.create({
        data: { service_assurance_id: as.service_assurance_id, libelle: `${k === 0 ? "Siège" : "Agence"} de ${v} — ${q}`, localisation: `${q}, ${v}`, contact: `+${tel(6, 300 + i * 5 + k)}` },
      });
      const [lat, lng] = pres(VILLES[v].coord, i + k + 3);
      await geoAgence.appliquer(agence.agence_id, lat, lng);
    }
    const photos = [IMG.assurance[(i + 5) % IMG.assurance.length], IMG.assurance[(i + 11) % IMG.assurance.length], IMG.assurance[(i + 17) % IMG.assurance.length]];
    await prisma.mediaAssurance.createMany({
      data: photos.map((fichier_nom, ordre) => ({ service_assurance_id: as.service_assurance_id, type: "image", fichier_nom, titre: ["Notre accueil", "Nos conseillers", "Nos bureaux"][ordre], ordre })),
    });
    n += 1;
  }
  return n;
}

/* ------------------------------------------------------------------ */
/* Abonnements de présence des pharmacies et centres de santé          */
/* ------------------------------------------------------------------ */

// Sans abonnement, une pharmacie ou un centre n'a que la présence « basique »
// (droitsPresence.js) : ni photo, ni téléphone, ni description — le site
// affiche alors son image par défaut, la même pour toutes. Les fiches
// du jeu publiées au Cameroun sont abonnées 12 mois, 4 sur 5 (payé, facture émise ; médecins compris). Les
// anciennes fiches de donnees-test.js (image placehold.co) reçoivent une photo.
const TARIFS_PRESENCE = { "pharmacie:standard": 10000, "structure:premium": 20000, "structure:corporate": 45000, "medecin:standard": 5000, "medecin:premium": 15000 };
const PHOTOS_ANCIENNES_FICHES = {
  pharmacie: [
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/9/96/Pharmacie_Cameroun_12.jpg/960px-Pharmacie_Cameroun_12.jpg",
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/7/7a/Commercialisation_plantes_et_m%C3%A9d%C3%A9cine_traditionnelle_au_Cameroun_09.jpg/960px-Commercialisation_plantes_et_m%C3%A9d%C3%A9cine_traditionnelle_au_Cameroun_09.jpg"
  ],
  structure: [
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/3/33/Ophthalmology_service_Hospital_Cameroon_16.jpg/960px-Ophthalmology_service_Hospital_Cameroon_16.jpg",
    "https://commons.wikimedia.org/wiki/Special:FilePath/Appareils_de_R%C3%A9%C3%A9ducation_-_Kin%C3%A9sith%C3%A9rapie_Hopital_Laquinitinie_Cameroun_02.jpg?width=960",
  ],
};

async function abonnerPresence(pays_id) {
  const debut = new Date(); debut.setUTCHours(0, 0, 0, 0); debut.setUTCDate(debut.getUTCDate() - 15);
  const fin = new Date(debut); fin.setUTCMonth(fin.getUTCMonth() + 12);
  const bilan = { pharmacie: 0, structure: 0, medecin: 0 };
  for (const [type, modele, cle] of [["pharmacie", "pharmacie", "pharmacie_id"], ["structure", "structureSante", "structure_id"], ["medecin", "medecin", "medecin_id"]]) {
    const niveaux = await prisma.niveauAbonnementPresence.findMany({ where: { type_acteur: type }, orderBy: { rang: "asc" } });
    if (!niveaux.length) { console.warn(`Aucun niveau de présence pour ${type} : étape ignorée.`); continue; }
    for (const n of niveaux) {
      const prix = TARIFS_PRESENCE[`${type}:${n.code}`] ?? 15000 * n.rang;
      const existe = await prisma.tarifAbonnementPresence.findUnique({ where: { niveau_id_pays_id: { niveau_id: n.niveau_id, pays_id } } });
      if (!existe) await prisma.tarifAbonnementPresence.create({ data: { niveau_id: n.niveau_id, pays_id, devise: "xaf", prix_mensuel: prix, actif: true } });
    }
    // Fiches du jeu de démo seulement ; la majorité est abonnée (4 sur 5).
    const fiches = type === "medecin"
      ? await prisma.medecin.findMany({ where: { pays_exercice_id: pays_id, statut_verification: "publie", utilisateur: { email: { endsWith: `@${DOMAINE}` } } }, orderBy: { numero_ordre: "asc" } })
      : await prisma[modele].findMany({ where: { pays_id, statut_verification: "publie", email: { endsWith: `@${DOMAINE}` } }, orderBy: { nom: "asc" } });
    let ancienne = 0;
    for (const [i, f] of fiches.entries()) {
      if (i % 5 === 4) continue;
      if (f.image_nom?.includes("placehold.co")) {
        const photos = PHOTOS_ANCIENNES_FICHES[type];
        await prisma[modele].update({ where: { [cle]: f[cle] }, data: { image_nom: photos[ancienne++ % photos.length] } });
      }
      if (await prisma.abonnementPresence.findFirst({ where: { type_acteur: type, [cle]: f[cle], statut: "actif" } })) continue;
      // Centres et médecins : le niveau le plus haut pour un sur trois.
      const niveau = type !== "pharmacie" && niveaux.length > 1 && i % 3 === 0 ? niveaux[niveaux.length - 1] : niveaux[0];
      const prix = TARIFS_PRESENCE[`${type}:${niveau.code}`] ?? 15000 * niveau.rang;
      const montant = prix * 12 * 0.9;
      await prisma.$transaction(async (tx) => {
        const transaction = await tx.transactionPaiement.create({
          data: { montant, devise: "xaf", statut: "reussie", fournisseur: "campay", campay_reference: `DEMO-PRES-${f[cle].slice(0, 8)}`, campay_operator: i % 2 ? "MTN" : "ORANGE" },
        });
        const abo = await tx.abonnementPresence.create({
          data: {
            type_acteur: type, [cle]: f[cle], niveau_id: niveau.niveau_id, duree_mois: 12, prix_mensuel_applique: prix, remise_pourcent: 10,
            montant_total: montant, devise: "xaf", date_debut: debut, date_fin: fin, statut: "actif",
            transaction_id: transaction.transaction_id, origine: "self_service", motif: MARQUE,
          },
        });
        await tx.transactionPaiement.update({ where: { transaction_id: transaction.transaction_id }, data: { abonnement_presence_id_cible: abo.abonnement_id } });
        await emettreFactureAbonnementPresence(tx, abo.abonnement_id, transaction);
      });
      bilan[type] += 1;
    }
  }
  return bilan;
}

async function supprimer() {
  const utilisateurs = await prisma.utilisateur.findMany({ where: { email: { endsWith: `@${DOMAINE}` } }, select: { utilisateur_id: true } });
  const ids = utilisateurs.map((u) => u.utilisateur_id);
  const medecins = (await prisma.medecin.findMany({ where: { utilisateur_id: { in: ids } }, select: { medecin_id: true } })).map((m) => m.medecin_id);
  const patients = (await prisma.patient.findMany({ where: { utilisateur_id: { in: ids } }, select: { patient_id: true } })).map((p) => p.patient_id);
  const rdvs = (await prisma.rendezVous.findMany({ where: { OR: [{ medecin_id: { in: medecins } }, { patient_id: { in: patients } }] }, select: { rdv_id: true } })).map((r) => r.rdv_id);
  const tels = (serie) => Array.from({ length: 200 }, (_, k) => `+${tel(serie, k)}`);
  const fiches = {
    pharmacie: (await prisma.pharmacie.findMany({ where: { telephone: { in: tels(3) } }, select: { pharmacie_id: true } })).map((x) => x.pharmacie_id),
    structure: (await prisma.structureSante.findMany({ where: { telephone: { in: tels(4) } }, select: { structure_id: true } })).map((x) => x.structure_id),
    laboratoire: (await prisma.laboratoire.findMany({ where: { telephone: { in: tels(5) } }, select: { laboratoire_id: true } })).map((x) => x.laboratoire_id),
    assurance: (await prisma.serviceAssurance.findMany({ where: { telephone: { in: tels(6) } }, select: { service_assurance_id: true } })).map((x) => x.service_assurance_id),
  };
  const activites = (await prisma.activite.findMany({ where: { service_assurance_id: { in: fiches.assurance } }, select: { activite_id: true } })).map((a) => a.activite_id);
  const abos = await prisma.abonnementAssurance.findMany({ where: { service_assurance_id: { in: fiches.assurance } }, select: { abonnement_id: true, transaction_id: true } });
  const abosIds = abos.map((a) => a.abonnement_id);
  const abosTx = abos.map((a) => a.transaction_id).filter(Boolean);
  const abosPres = await prisma.abonnementPresence.findMany({ where: { motif: MARQUE }, select: { abonnement_id: true, transaction_id: true } });
  await prisma.$transaction([
    prisma.factureAbonnementPresence.deleteMany({ where: { abonnement_id: { in: abosPres.map((a) => a.abonnement_id) } } }),
    prisma.abonnementPresence.deleteMany({ where: { abonnement_id: { in: abosPres.map((a) => a.abonnement_id) } } }),
    prisma.transactionPaiement.deleteMany({ where: { transaction_id: { in: abosPres.map((a) => a.transaction_id).filter(Boolean) } } }),
  ]);
  await prisma.$transaction([
    prisma.factureAbonnementAssurance.deleteMany({ where: { abonnement_id: { in: abosIds } } }),
    prisma.abonnementAssurance.deleteMany({ where: { abonnement_id: { in: abosIds } } }),
    prisma.transactionPaiement.deleteMany({ where: { transaction_id: { in: abosTx } } }),
    prisma.agence.deleteMany({ where: { service_assurance_id: { in: fiches.assurance } } }),
    prisma.mediaAssurance.deleteMany({ where: { service_assurance_id: { in: fiches.assurance } } }),
  ]);
  const forfaits = (await prisma.forfaitPublicitaire.findMany({ where: { libelle: { contains: MARQUE } }, select: { forfait_publicitaire_id: true } })).map((f) => f.forfait_publicitaire_id);
  await prisma.$transaction([
    prisma.publicite.deleteMany({ where: { forfait_publicitaire_id: { in: forfaits } } }),
    prisma.forfaitPublicitaire.deleteMany({ where: { forfait_publicitaire_id: { in: forfaits } } }),
    prisma.notification.deleteMany({ where: { OR: [{ utilisateur_id: { in: ids } }, { rdv_id: { in: rdvs } }] } }),
    prisma.avisMedecin.deleteMany({ where: { OR: [{ medecin_id: { in: medecins } }, { utilisateur_id: { in: ids } }] } }),
    prisma.compteEscrow.deleteMany({ where: { rdv_id: { in: rdvs } } }),
    prisma.transactionPaiement.deleteMany({ where: { rdv_id_cible: { in: rdvs } } }),
    prisma.creneauAgenda.deleteMany({ where: { medecin_id: { in: medecins } } }),
    prisma.rendezVous.deleteMany({ where: { rdv_id: { in: rdvs } } }),
    prisma.disponibiliteMedecin.deleteMany({ where: { medecin_id: { in: medecins } } }),
    prisma.portefeuilleMedecin.deleteMany({ where: { medecin_id: { in: medecins } } }),
    prisma.medecin.deleteMany({ where: { medecin_id: { in: medecins } } }),
    prisma.patient.deleteMany({ where: { patient_id: { in: patients } } }),
    prisma.agentPharmacie.deleteMany({ where: { utilisateur_id: { in: ids } } }),
    prisma.agentStructureSante.deleteMany({ where: { utilisateur_id: { in: ids } } }),
    prisma.agentLaboratoire.deleteMany({ where: { utilisateur_id: { in: ids } } }),
    prisma.agentAssurance.deleteMany({ where: { utilisateur_id: { in: ids } } }),
    prisma.optionActivite.deleteMany({ where: { activite_id: { in: activites } } }),
    prisma.activite.deleteMany({ where: { activite_id: { in: activites } } }),
    prisma.pharmacie.deleteMany({ where: { pharmacie_id: { in: fiches.pharmacie } } }),
    prisma.structureSante.deleteMany({ where: { structure_id: { in: fiches.structure } } }),
    prisma.laboratoire.deleteMany({ where: { laboratoire_id: { in: fiches.laboratoire } } }),
    prisma.serviceAssurance.deleteMany({ where: { service_assurance_id: { in: fiches.assurance } } }),
    prisma.refreshToken.deleteMany({ where: { utilisateur_id: { in: ids } } }),
    prisma.utilisateur.deleteMany({ where: { utilisateur_id: { in: ids } } }),
    prisma.onmcMedecin.deleteMany({ where: { numero_ordre: { startsWith: "DEMO-" } } }),
    prisma.annonce.deleteMany({ where: { libelle: { in: ANNONCES.map((a) => a[0]) } } }),
  ]);
  console.log(`Supprimé : ${ids.length} comptes, ${rdvs.length} RDV, établissements et publicités de la démo Cameroun.`);
}

try {
  if (args.has("--supprimer")) await supprimer();
  else if (args.has("--abonnements")) {
    const pays = await prisma.pays.findFirst({ where: { code_iso2: "CM" } });
    const assurances = await prisma.serviceAssurance.findMany({ where: { email: { endsWith: `@${DOMAINE}` } }, orderBy: { telephone: "asc" } });
    console.log("Abonnements d'assurance créés :", await abonnerAssurances(assurances, pays.pays_id));
    console.log("Abonnements de présence créés :", await abonnerPresence(pays.pays_id));
  } else await creer();
} catch (err) {
  console.error("Échec :", err);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
