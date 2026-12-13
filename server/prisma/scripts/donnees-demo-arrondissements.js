// prisma/scripts/donnees-demo-arrondissements.js
//
// Complète la base de DÉMO (client-express, demo.azasante.com) selon la
// structure pays -> arrondissement -> ville :
//   - crée les arrondissements de chaque pays et y range les villes
//     (existantes ou nouvelles, avec coordonnées) ;
//   - ajoute des médecins, pharmacies, centres de santé, laboratoires et
//     assurances (compagnies + courtiers) dans ces villes, chacun avec son
//     compte (médecin ou responsable) ; certaines villes restent VIDES pour
//     montrer le repli « autres villes du même arrondissement » ;
//   - 2 patients par pays hors Cameroun, 3 annonceurs au Cameroun (une
//     publicité en attente de modération chacun) ;
//   - abonnements de présence offerts 12 mois (origine « geste ») pour que
//     les fiches gardent photo et description.
//
//   node --env-file=.env prisma/scripts/donnees-demo-arrondissements.js [--force]
//   node --env-file=.env prisma/scripts/donnees-demo-arrondissements.js --supprimer [--force]
//
// Repères : e-mails « @demo.apsa.invalid » (comme donnees-demo-cameroun.js),
// PIN 482915. Cameroun : +237 69S 00 05NN. Autres pays : +<indicatif> 6S9NNNNN
// (comptes) et 6S8NNNNN (fiches), S = 1 médecins, 2 patients, 3 pharmacies,
// 4 centres, 5 labos, 6 assurances, 7 annonceurs. Idempotent.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import bcrypt from "bcrypt";
import prisma from "../../src/lib/prisma.js";
import { SALT_ROUNDS } from "../../src/services/compte.service.js";
import { synchroniserCreneauxMedecin } from "../../src/services/agendaCreneau.service.js";
import { creerAccesseurGeospatial } from "../../src/lib/geo.js";
import { normaliserNom, normaliserNumeroOrdre } from "../../src/lib/onmcScraper.js";
import { recalculerStatutsOrdre } from "../../src/services/onmc.service.js";

const ICI = path.dirname(fileURLToPath(import.meta.url));
const IMG = JSON.parse(fs.readFileSync(path.join(ICI, "donnees-demo-cameroun.images.json"), "utf8"));
const DOMAINE = "demo.apsa.invalid";
const PIN = "482915";
const MOT_DE_PASSE = "ApsaDemo2026!";
const MARQUE = "(démo arrondissements)";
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

const sansAccent = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
const slug = (s) => sansAccent(s).replace(/[^a-z0-9]+/g, ".").replace(/^\.|\.$/g, "");
const de = (nom) => (/^[aeiouyhâéèêîôûAEIOUYHÂÉÈÊÎÔÛ]/.test(nom) ? `d'${nom}` : `de ${nom}`);
const pad = (n, l) => String(n).padStart(l, "0");

/* ------------------------------------------------------------------ */
/* Géographie : pays -> arrondissements -> villes                      */
/* ------------------------------------------------------------------ */
// Ville : [nom, lat, lng, plan]. Plan : G généraliste, S spécialiste,
// P pharmacie, C centre de santé, L laboratoire, A compagnie
// d'assurance, K courtier. Plan vide : aucune nouvelle fiche (ville
// existante déjà pourvue, ou ville laissée vide pour le repli).

const GEO = [
  { iso: "CM", ind: "237", region: "centre", arr: [
    ["Mfoundi", [["Yaoundé", 3.848, 11.5021, ""]]],
    ["Wouri", [["Douala", 4.0511, 9.7679, ""]]],
    ["Méfou-et-Afamba", [["Soa", 3.9833, 11.6, "GSPC"], ["Mfou", 3.7167, 11.6333, "SP"], ["Nkolafamba", 3.85, 11.7, ""]]],
    ["Méfou-et-Akono", [["Mbankomo", 3.7833, 11.3833, "G"], ["Ngoumou", 3.5833, 11.3, ""]]],
    ["Fako", [["Buea", 4.1527, 9.241, ""], ["Limbe", 4.0186, 9.2043, ""], ["Tiko", 4.075, 9.36, "GP"], ["Mutengene", 4.0917, 9.3083, ""]]],
    ["Moungo", [["Nkongsamba", 4.95, 9.9333, "GSPCL"], ["Mbanga", 4.5, 9.5667, "G"], ["Loum", 4.7167, 9.7333, ""]]],
    ["Sanaga-Maritime", [["Édéa", 3.8, 10.1333, "GSPCA"]]],
    ["Mifi", [["Bafoussam", 5.4781, 10.4176, ""]]],
    ["Menoua", [["Dschang", 5.45, 10.0667, "GSPCLK"]]],
    ["Mezam", [["Bamenda", 5.9631, 10.1591, ""]]],
    ["Bénoué", [["Garoua", 9.3017, 13.3921, ""]]],
    ["Diamaré", [["Maroua", 10.5956, 14.3247, ""]]],
    ["Vina", [["Ngaoundéré", 7.3277, 13.5847, ""]]],
    ["Lom-et-Djerem", [["Bertoua", 4.5774, 13.6846, ""]]],
    ["Océan", [["Kribi", 2.9406, 9.91, ""]]],
    ["Mvila", [["Ebolowa", 2.9, 11.15, ""]]],
  ] },
  { iso: "CI", ind: "225", region: "ouest", arr: [
    ["Abidjan", [["Abidjan", 5.36, -4.0083, "GSSPPCLAK"], ["Bingerville", 5.355, -3.885, "G"], ["Anyama", 5.4947, -4.0518, ""]]],
    ["Gbêkê", [["Bouaké", 7.6906, -5.0303, "GSPC"], ["Béoumi", 7.6739, -5.5806, ""]]],
    ["Yamoussoukro", [["Yamoussoukro", 6.8276, -5.2893, "GP"]]],
  ] },
  { iso: "SN", ind: "221", region: "ouest", arr: [
    ["Dakar", [["Dakar", 14.7167, -17.4677, "GSSPPCLAK"]]],
    ["Rufisque", [["Rufisque", 14.7167, -17.2667, "GS"], ["Bargny", 14.6981, -17.2222, ""]]],
    ["Thiès", [["Thiès", 14.791, -16.9359, "GPC"], ["Pout", 14.7708, -17.0606, ""]]],
    ["Saint-Louis", [["Saint-Louis", 16.0179, -16.4896, "G"]]],
  ] },
  { iso: "GA", ind: "241", region: "centre", arr: [
    ["Libreville", [["Libreville", 0.4162, 9.4673, "GSSPPCLAK"], ["Owendo", 0.2913, 9.5046, "G"], ["Akanda", 0.5167, 9.4167, ""]]],
    ["Bendjé", [["Port-Gentil", -0.7193, 8.7815, "GPC"]]],
  ] },
  { iso: "CG", ind: "242", region: "centre", arr: [
    ["Brazzaville", [["Brazzaville", -4.2634, 15.2429, "GSSPPCLAK"]]],
    ["Pointe-Noire", [["Pointe-Noire", -4.7692, 11.8664, "GSPC"]]],
    ["Pool", [["Kinkala", -4.3614, 14.7644, "G"], ["Boko", -4.7667, 14.6333, ""]]],
  ] },
  { iso: "CD", ind: "243", region: "centre", arr: [
    ["Kinshasa", [["Kinshasa", -4.3217, 15.3125, "GSSPPCLAK"]]],
    ["Haut-Katanga", [["Lubumbashi", -11.6609, 27.4794, "GSPC"], ["Likasi", -10.9814, 26.7333, ""]]],
    ["Nord-Kivu", [["Goma", -1.6792, 29.2228, "GP"]]],
  ] },
  { iso: "TD", ind: "235", region: "centre", arr: [
    ["N'Djaména", [["N'Djaména", 12.1348, 15.0557, "GSSPPCLAK"]]],
    ["Lac Wey", [["Moundou", 8.5667, 16.0833, "GPC"], ["Krim-Krim", 8.95, 15.95, ""]]],
  ] },
  { iso: "CF", ind: "236", region: "centre", arr: [
    ["Bangui", [["Bangui", 4.3947, 18.5582, "GSSPPCLAK"], ["Bimbo", 4.2567, 18.4158, "G"]]],
    ["Mambéré-Kadéï", [["Berbérati", 4.2612, 15.7922, "GP"], ["Carnot", 4.9408, 15.8775, ""]]],
  ] },
  { iso: "GQ", ind: "240", region: "centre", arr: [
    ["Bioko Norte", [["Malabo", 3.75, 8.7833, "GSSPPCLAK"]]],
    ["Litoral", [["Bata", 1.8639, 9.7658, "GSPC"], ["Mbini", 1.5742, 9.6139, ""]]],
  ] },
  { iso: "NG", ind: "234", region: "anglo", arr: [
    ["Lagos", [["Lagos", 6.5244, 3.3792, "GSSPPCLAK"], ["Ikeja", 6.6018, 3.3515, "G"]]],
    ["Abuja (FCT)", [["Abuja", 9.0765, 7.3986, "GSPC"], ["Gwagwalada", 8.9428, 7.0833, ""]]],
    ["Kano", [["Kano", 12.0022, 8.592, "GP"]]],
  ] },
  { iso: "BJ", ind: "229", region: "ouest", arr: [
    ["Littoral", [["Cotonou", 6.3654, 2.4183, "GSSPPCLAK"]]],
    ["Ouémé", [["Porto-Novo", 6.4969, 2.6289, "GSPC"], ["Sèmè-Kpodji", 6.3667, 2.6167, ""]]],
    ["Atlantique", [["Abomey-Calavi", 6.4485, 2.3557, "G"]]],
  ] },
  { iso: "TG", ind: "228", region: "ouest", arr: [
    ["Golfe", [["Lomé", 6.1725, 1.2314, "GSSPPCLAK"], ["Baguida", 6.1597, 1.3264, ""]]],
    ["Tchaoudjo", [["Sokodé", 8.9833, 1.1333, "GPC"]]],
  ] },
  { iso: "BF", ind: "226", region: "ouest", arr: [
    ["Kadiogo", [["Ouagadougou", 12.3714, -1.5197, "GSSPPCLAK"], ["Saaba", 12.3833, -1.4167, ""]]],
    ["Houet", [["Bobo-Dioulasso", 11.1771, -4.2979, "GSPC"]]],
  ] },
  { iso: "ML", ind: "223", region: "ouest", arr: [
    ["District de Bamako", [["Bamako", 12.6392, -8.0029, "GSSPPCLAK"]]],
    ["Kati", [["Kati", 12.7441, -8.0726, "G"], ["Siby", 12.3833, -8.3333, ""]]],
    ["Sikasso", [["Sikasso", 11.3176, -5.6665, "GPC"]]],
  ] },
  { iso: "NE", ind: "227", region: "ouest", arr: [
    ["Niamey", [["Niamey", 13.5116, 2.1254, "GSSPPCLAK"]]],
    ["Mirriah", [["Zinder", 13.8053, 8.9883, "GPC"], ["Mirriah", 13.7139, 9.15, ""]]],
  ] },
  { iso: "GN", ind: "224", region: "ouest", arr: [
    ["Conakry", [["Conakry", 9.6412, -13.5784, "GSSPPCLAK"]]],
    ["Dubréka", [["Dubréka", 9.7906, -13.5147, "G"], ["Tanéné", 9.9, -13.5, ""]]],
    ["Kankan", [["Kankan", 10.3854, -9.3057, "GPC"]]],
  ] },
  { iso: "GH", ind: "233", region: "anglo", arr: [
    ["Greater Accra", [["Accra", 5.6037, -0.187, "GSSPPCLAK"], ["Tema", 5.6698, -0.0166, "G"]]],
    ["Ashanti", [["Kumasi", 6.6885, -1.6244, "GSPC"], ["Ejisu", 6.7167, -1.4667, ""]]],
  ] },
  { iso: "CV", ind: "238", region: "luso", arr: [
    ["Praia", [["Praia", 14.9331, -23.5133, "GSSPPCLAK"]]],
    ["São Vicente", [["Mindelo", 16.8901, -24.9804, "GPC"]]],
  ] },
  { iso: "GM", ind: "220", region: "anglo", arr: [
    ["Banjul", [["Banjul", 13.4549, -16.579, "GSPCLA"]]],
    ["Kanifing", [["Serekunda", 13.4382, -16.6781, "GSPK"], ["Bakau", 13.4781, -16.6819, ""]]],
  ] },
  { iso: "GW", ind: "245", region: "luso", arr: [
    ["Bissau", [["Bissau", 11.8636, -15.5977, "GSSPPCLAK"], ["Prábis", 11.8, -15.75, ""]]],
  ] },
  { iso: "LR", ind: "231", region: "anglo", arr: [
    ["Montserrado", [["Monrovia", 6.3156, -10.8074, "GSSPPCLAK"], ["Paynesville", 6.2833, -10.7167, "G"]]],
  ] },
  { iso: "MR", ind: "222", region: "ouest", arr: [
    ["Nouakchott", [["Nouakchott", 18.0735, -15.9582, "GSSPPCLAK"]]],
    ["Dakhlet Nouadhibou", [["Nouadhibou", 20.9333, -17.0333, "GPC"]]],
  ] },
  { iso: "SL", ind: "232", region: "anglo", arr: [
    ["Western Area", [["Freetown", 8.4657, -13.2317, "GSSPPCLAK"], ["Waterloo", 8.3389, -13.0708, ""]]],
    ["Bo", [["Bo", 7.9647, -11.7383, "GPC"]]],
  ] },
  { iso: "ST", ind: "239", region: "luso", arr: [
    ["Água Grande", [["São Tomé", 0.3365, 6.7273, "GSSPPCLAK"]]],
    ["Mé-Zóchi", [["Trindade", 0.2967, 6.6814, "G"]]],
  ] },
];

/* ------------------------------------------------------------------ */
/* Noms                                                               */
/* ------------------------------------------------------------------ */

const PRENOMS = {
  centre: {
    F: ["Aurélie", "Christelle", "Danielle", "Edwige", "Francine", "Gladys", "Huguette", "Irène", "Joëlle", "Larissa", "Michèle", "Nadège", "Prisca", "Raïssa", "Sandrine", "Brigitte"],
    H: ["Arsène", "Blaise", "Cédric", "Davy", "Éric", "Fabrice", "Guy", "Hervé", "Ismaël", "Jean-Claude", "Landry", "Marcel", "Nestor", "Patrick", "Rostand", "Steve"],
  },
  ouest: {
    F: ["Aminata", "Awa", "Fatoumata", "Mariam", "Aïssatou", "Adjoua", "Akissi", "Ramatou", "Salimata", "Kadiatou", "Nafissatou", "Rokia", "Bintou", "Clémentine", "Djénéba", "Estelle"],
    H: ["Abdoulaye", "Moussa", "Ibrahima", "Mamadou", "Ousmane", "Seydou", "Kouassi", "Yao", "Koffi", "Souleymane", "Boubacar", "Cheikh", "Issa", "Lamine", "Modibo", "Serge"],
  },
  anglo: {
    F: ["Adaeze", "Amina", "Abena", "Akosua", "Blessing", "Chiamaka", "Efua", "Fatmata", "Grace", "Isatou", "Ngozi", "Yetunde", "Mariama", "Comfort", "Hawa", "Joy"],
    H: ["Chinedu", "Emeka", "Kwame", "Kofi", "Tunde", "Musa", "Yaw", "Ebrima", "Samuel", "Mohamed", "Joseph", "Ibrahim", "Kwabena", "Olumide", "Lamin", "Daniel"],
  },
  luso: {
    F: ["Ana", "Carla", "Djamila", "Elisa", "Fátima", "Helena", "Ivone", "Joana", "Lúcia", "Maria", "Nilza", "Odete", "Patrícia", "Rosa", "Sandra", "Teresa"],
    H: ["Adilson", "Bruno", "Carlos", "Domingos", "Edson", "Fernando", "Gilson", "Hélder", "Jorge", "Luís", "Manuel", "Nuno", "Paulo", "Rui", "Silvino", "Valdir"],
  },
};
const NOMS = {
  CM: ["Atangana", "Ndjock", "Tchoupo", "Essama", "Nkoulou", "Biloa", "Eyenga", "Tsala", "Kameni", "Djoumessi", "Mbassi", "Ngono"],
  CI: ["Kouassi", "Koné", "Traoré", "Yao", "Konan", "Bamba", "Ouattara", "N'Guessan", "Coulibaly", "Kouadio"],
  SN: ["Diop", "Ndiaye", "Fall", "Sow", "Gueye", "Faye", "Diallo", "Sarr", "Ba", "Cissé"],
  GA: ["Mba", "Nguema", "Ondo", "Obame", "Mintsa", "Moussavou", "Ndong", "Koumba", "Mabika", "Nzé"],
  CG: ["Mabiala", "Moukala", "Nkounkou", "Okemba", "Ngoma", "Mboungou", "Massamba", "Loubaki", "Itoua", "Ibara"],
  CD: ["Mukendi", "Kabongo", "Tshibangu", "Mbuyi", "Ilunga", "Lukusa", "Kasongo", "Mwamba", "Nzuzi", "Mputu"],
  TD: ["Mahamat", "Abakar", "Ngaro", "Djimet", "Haroun", "Nadjilem", "Allamine", "Toïdé", "Ngarmadji", "Béchir"],
  CF: ["Ngaba", "Yakité", "Gbazi", "Ndomaté", "Zanga", "Sélembi", "Mbaïkoua", "Namsona", "Kossi", "Yangba"],
  GQ: ["Nsue", "Esono", "Mangue", "Abeso", "Nchama", "Edu", "Ela", "Mba Nzang", "Ondo", "Bacale"],
  NG: ["Okafor", "Adeyemi", "Bello", "Okonkwo", "Abubakar", "Eze", "Adebayo", "Nwosu", "Ibrahim", "Ogunleye"],
  BJ: ["Hounkpatin", "Adjovi", "Dossou", "Agossou", "Zinsou", "Ahouansou", "Gbaguidi", "Tossou", "Akpovi", "Houessou"],
  TG: ["Agbeko", "Amouzou", "Kodjo", "Mensah", "Lawson", "Adjoh", "Tchalla", "Afanou", "Kponton", "Akakpo"],
  BF: ["Ouédraogo", "Sawadogo", "Kaboré", "Zongo", "Ilboudo", "Kafando", "Sanou", "Zoungrana", "Bationo", "Nikiéma"],
  ML: ["Traoré", "Keïta", "Coulibaly", "Diarra", "Konaté", "Sidibé", "Touré", "Dembélé", "Sangaré", "Maïga"],
  NE: ["Abdou", "Hamani", "Seyni", "Mahamadou", "Garba", "Souley", "Idrissa", "Oumarou", "Boubacar", "Moussa"],
  GN: ["Diallo", "Camara", "Bah", "Barry", "Condé", "Soumah", "Sylla", "Keïta", "Kourouma", "Touré"],
  GH: ["Mensah", "Boateng", "Owusu", "Asante", "Appiah", "Osei", "Darko", "Agyeman", "Ofori", "Amponsah"],
  CV: ["Tavares", "Lopes", "Monteiro", "Fernandes", "Semedo", "Gomes", "Silva", "Varela", "Moreira", "Rodrigues"],
  GM: ["Jallow", "Ceesay", "Touray", "Njie", "Sanneh", "Jobe", "Bah", "Camara", "Darboe", "Sowe"],
  GW: ["Sanhá", "Baldé", "Mendes", "Có", "Djaló", "Correia", "Té", "Cassamá", "Fernandes", "Gomes"],
  LR: ["Johnson", "Kollie", "Flomo", "Doe", "Kamara", "Toe", "Wesseh", "Nyan", "Gbessay", "Mulbah"],
  MR: ["Ba", "Sall", "Kane", "Wane", "Sy", "Diagana", "Camara", "Sow", "Ly", "Niang"],
  SL: ["Kamara", "Sesay", "Koroma", "Bangura", "Conteh", "Kargbo", "Turay", "Mansaray", "Jalloh", "Kanu"],
  ST: ["Costa", "Neto", "Pires", "Bragança", "Espírito Santo", "Lima", "Vaz", "Carvalho", "Quaresma", "Afonso"],
};

function generateurNoms(iso, region) {
  let i = 0;
  const noms = NOMS[iso];
  const p = PRENOMS[region];
  return () => {
    const femme = i % 2 === 0;
    const k = Math.floor(i / 2);
    const prenom = (femme ? p.F : p.H)[(k * 5 + iso.charCodeAt(0)) % 16];
    const nom = noms[(i * 3 + iso.charCodeAt(1)) % noms.length];
    i += 1;
    return { prenom, nom, femme };
  };
}

// Raison sociale selon la langue.
const LANGUE = { anglo: "en", luso: "pt" };
const NOMS_FICHES = {
  fr: {
    P: [(v) => `Pharmacie centrale ${de(v)}`, (v) => `Pharmacie du Marché ${de(v)}`, (v) => `Pharmacie La Providence ${de(v)}`],
    C: [(v) => `Clinique Les Flamboyants ${de(v)}`, (v, a) => `Centre médical Espoir ${a}`, (v) => `Centre de santé Bon Secours ${de(v)}`],
    L: [(v) => `Laboratoire d'analyses ${de(v)}`],
    A: [(v) => `Assurances Santé ${v}`],
    K: [(v, a) => `Cabinet de courtage ${a}`],
  },
  en: {
    P: [(v) => `${v} Central Pharmacy`, (v) => `Goodwill Pharmacy ${v}`, (v) => `${v} Market Pharmacy`],
    C: [(v) => `${v} Medical Centre`, (v, a) => `${a} Family Clinic`, (v) => `Hope Clinic ${v}`],
    L: [(v) => `${v} Diagnostic Laboratory`],
    A: [(v) => `${v} Health Insurance`],
    K: [(v, a) => `${a} Insurance Brokers`],
  },
  pt: {
    P: [(v) => `Farmácia Central ${v}`, (v) => `Farmácia do Mercado ${v}`, (v) => `Farmácia Esperança ${v}`],
    C: [(v) => `Clínica ${v} Saúde`, (v, a) => `Centro Médico ${a}`, (v) => `Clínica Boa Esperança ${v}`],
    L: [(v) => `Laboratório de Análises ${v}`],
    A: [(v) => `Seguros Saúde ${v}`],
    K: [(v, a) => `Corretora de Seguros ${a}`],
  },
};

const SPECIALITES = [
  ["Pédiatrie", 15000], ["Gynécologie", 20000], ["Cardiologie", 25000], ["Dentiste", 12000],
  ["Dermatologie", 15000], ["Ophtalmologie", 15000], ["ORL", 15000], ["Neurologie", 25000],
];
const GENERALISTE = ["Médecine générale", 10000];
const BIOS = {
  "Médecine générale": "Paludisme, fièvre typhoïde, hypertension et diabète. Bilans de santé et certificats médicaux.",
  Pédiatrie: "Suivi du nourrisson et de l'enfant, vaccinations, malnutrition, paludisme de l'enfant et drépanocytose.",
  Gynécologie: "Consultations prénatales, échographie obstétricale, planning familial, dépistage du cancer du col.",
  Cardiologie: "Hypertension artérielle, électrocardiogramme, échocardiographie, suivi des insuffisants cardiaques.",
  Dentiste: "Soins des caries, détartrage, extractions, prothèses et blanchiment.",
  Dermatologie: "Mycoses, eczéma, acné, taches pigmentaires et soins de la peau adaptés au climat tropical.",
  Ophtalmologie: "Examen de la vue, prescription de lunettes, glaucome, cataracte et conjonctivites.",
  ORL: "Otites, sinusites, angines à répétition, troubles de l'audition et ronflements.",
  Neurologie: "Céphalées, épilepsie, suites d'AVC, neuropathies et troubles du sommeil.",
};
// Tarifs en FCFA ; autres devises : même ordre de grandeur converti.
const COEF_DEVISE = { XAF: 1, XOF: 1, CDF: 4.5, NGN: 2.5, GHS: 0.02, GNF: 14, GMD: 0.11, LRD: 0.3, MRU: 0.065, SLE: 0.037, CVE: 0.17, STN: 0.037 };

const MATIN = ["08:00", "08:30", "09:00", "09:30", "10:00", "10:30", "11:00", "11:30"];
const APREM = ["14:00", "14:30", "15:00", "15:30", "16:00", "16:30"];
const SEMAINE = ["lundi", "mardi", "mercredi", "jeudi", "vendredi"];
const GABARITS = [
  Object.fromEntries([...SEMAINE.map((j) => [j, [...MATIN, ...APREM]]), ["samedi", MATIN]]),
  Object.fromEntries([...SEMAINE.map((j) => [j, MATIN]), ["samedi", MATIN]]),
  Object.fromEntries(SEMAINE.map((j) => [j, APREM])),
];
const plages = (matin, aprem) => [{ debut: matin[0], fin: matin[1] }, ...(aprem ? [{ debut: aprem[0], fin: aprem[1] }] : [])];
const HORAIRES = Object.fromEntries([...SEMAINE.map((j) => [j, plages(["08:00", "13:00"], ["14:00", "19:00"])]), ["samedi", plages(["08:00", "13:00"])], ["dimanche", []]]);
const PRESTATIONS = [
  ["Consultation de médecine générale", "Consultations", 5000], ["Consultation pédiatrique", "Consultations", 7000],
  ["Consultation prénatale (CPN)", "Maternité", 5000], ["Échographie obstétricale", "Imagerie", 15000],
  ["Vaccination", "Prévention", 3000], ["Test de dépistage du paludisme (TDR)", "Laboratoire", 1500],
  ["Hospitalisation (par jour)", "Hospitalisation", 15000], ["Soins infirmiers et pansements", "Soins", 2000],
];
const EXAMENS = [
  ["Numération formule sanguine (NFS)", "Hématologie", 5000, "Le jour même", null],
  ["Goutte épaisse (paludisme)", "Parasitologie", 2000, "1 heure", null],
  ["Glycémie à jeun", "Biochimie", 1500, "1 heure", "À jeun depuis 8 heures."],
  ["Sérologie VIH", "Sérologie", 3000, "Le jour même", null],
  ["Antigène HBs (hépatite B)", "Sérologie", 5000, "Le jour même", null],
  ["Bilan lipidique complet", "Biochimie", 12000, "24 heures", "À jeun depuis 12 heures."],
  ["Examen cytobactériologique des urines (ECBU)", "Bactériologie", 6000, "48 heures", "Premières urines du matin."],
];

/* ------------------------------------------------------------------ */
/* Numéros                                                            */
/* ------------------------------------------------------------------ */

// Comptes : Cameroun 23769S0005NN ; ailleurs <ind>6S9NNNNN.
const telCompte = (pays, serie, n) => (pays.iso === "CM" ? `23769${serie}00${pad(500 + n, 4)}` : `${pays.ind}6${serie}9${pad(n, 5)}`);
const telFiche = (pays, serie, n) => (pays.iso === "CM" ? `23769${serie}00${pad(700 + n, 4)}` : `${pays.ind}6${serie}8${pad(n, 5)}`);

/* ------------------------------------------------------------------ */

let hashPin, hashMdp, roles, horaires, specialites, niveauxPresence;

async function compte({ pays, paysId, serie, n, prenom, nom, role }) {
  const telephone_connexion = telCompte(pays, serie, n);
  let u = await prisma.utilisateur.findUnique({ where: { telephone_connexion } });
  if (!u) {
    u = await prisma.utilisateur.create({
      data: {
        nom, prenom, email: `${slug(prenom)}.${slug(nom)}.${pays.iso.toLowerCase()}${serie}${n}@${DOMAINE}`, telephone: `+${telephone_connexion}`,
        mot_de_passe_hash: hashMdp, role_id: roles[role].role_id, pays_id: paysId, statut_compte: "actif",
        telephone_connexion, telephone_verifie: true, pin_hash: hashPin, pin_provisoire: false,
      },
    });
  }
  return u;
}

async function specialite(nom) {
  if (specialites[nom]) return specialites[nom];
  const toutes = await prisma.specialite.findMany();
  specialites[nom] = toutes.find((x) => sansAccent(x.nom) === sansAccent(nom))
    ?? toutes.find((x) => sansAccent(x.nom).startsWith(sansAccent(nom).slice(0, 6)))
    ?? (await prisma.specialite.create({ data: { nom } }));
  return specialites[nom];
}

const pres = ([lat, lng], i) => [lat + ((i % 7) - 3) * 0.004, lng + ((i % 5) - 2) * 0.005];

async function abonnerPresence(type, cle, id, devise) {
  if (await prisma.abonnementPresence.findFirst({ where: { type_acteur: type, [cle]: id, statut: "actif" } })) return;
  const niveaux = niveauxPresence[type];
  if (!niveaux?.length) return;
  const debut = new Date(); debut.setUTCHours(0, 0, 0, 0); debut.setUTCDate(debut.getUTCDate() - 5);
  const fin = new Date(debut); fin.setUTCMonth(fin.getUTCMonth() + 12);
  await prisma.abonnementPresence.create({
    data: {
      type_acteur: type, [cle]: id, niveau_id: niveaux[niveaux.length - 1].niveau_id, duree_mois: 12, prix_mensuel_applique: 0,
      remise_pourcent: 100, montant_total: 0, devise: devise.toLowerCase(), date_debut: debut, date_fin: fin, statut: "actif",
      origine: "geste", motif: MARQUE,
    },
  });
}

async function creer() {
  hashPin = await bcrypt.hash(PIN, SALT_ROUNDS);
  hashMdp = await bcrypt.hash(MOT_DE_PASSE, SALT_ROUNDS);
  roles = Object.fromEntries((await prisma.role.findMany()).map((r) => [r.libelle, r]));
  horaires = new Map((await prisma.horaire.findMany()).map((h) => [h.heure_debut.toISOString().slice(11, 16), h]));
  specialites = {};
  niveauxPresence = {};
  for (const t of ["pharmacie", "structure", "medecin"]) niveauxPresence[t] = await prisma.niveauAbonnementPresence.findMany({ where: { type_acteur: t }, orderBy: { rang: "asc" } });
  const niveauAssurance = await prisma.niveauAbonnementAssurance.findUnique({ where: { code: "enrichie" } });

  const bilan = { arrondissements: 0, villes_creees: 0, villes_rangees: 0, medecins: 0, pharmacies: 0, structures: 0, laboratoires: 0, assurances: 0, patients: 0, annonceurs: 0 };
  const img = { F: 0, H: 0, P: 0, C: 0, L: 0, A: 0 };
  const onmc = [];

  for (const p of GEO) {
    const pays = await prisma.pays.findFirst({ where: { code_iso2: p.iso }, include: { devise: true } });
    if (!pays) { console.warn(`Pays ${p.iso} absent : ignoré.`); continue; }
    const devise = /\(([A-Z]{3})\)/.exec(pays.devise.libelle)?.[1] ?? "XAF";
    const coef = COEF_DEVISE[devise] ?? 1;
    const arrondi = (x) => { const v = x * coef; const pas = v >= 1000 ? 500 : v >= 100 ? 10 : 1; return Math.max(pas, Math.round(v / pas) * pas); };
    const langue = LANGUE[p.region] ?? "fr";
    const nomSuivant = generateurNoms(p.iso, p.region);
    const villesPays = await prisma.ville.findMany({ where: { pays_id: pays.pays_id } });
    const n = { G: 0, S: 0, P: 0, C: 0, L: 0, A: 0, K: 0, med: 0 };

    for (const [nomArr, villes] of p.arr) {
      let arr = await prisma.arrondissement.findUnique({ where: { pays_id_nom: { pays_id: pays.pays_id, nom: nomArr } } });
      if (!arr) { arr = await prisma.arrondissement.create({ data: { pays_id: pays.pays_id, nom: nomArr } }); bilan.arrondissements += 1; }

      for (const [nomVille, lat, lng, plan] of villes) {
        let ville = villesPays.find((v) => sansAccent(v.nom) === sansAccent(nomVille));
        if (!ville) {
          ville = await prisma.ville.create({ data: { pays_id: pays.pays_id, nom: nomVille, latitude: lat, longitude: lng, arrondissement_id: arr.arrondissement_id } });
          villesPays.push(ville);
          bilan.villes_creees += 1;
        } else if (ville.arrondissement_id !== arr.arrondissement_id || ville.latitude == null) {
          ville = await prisma.ville.update({
            where: { ville_id: ville.ville_id },
            data: { arrondissement_id: arr.arrondissement_id, ...(ville.latitude == null ? { latitude: lat, longitude: lng } : {}) },
          });
          bilan.villes_rangees += 1;
        }

        for (const code of plan) {
          const k = n.med + n.P + n.C + n.L + n.A + n.K;
          const [plat, plng] = pres([lat, lng], k);

          if (code === "G" || code === "S") {
            n.med += 1;
            const [spec, tarifBase] = code === "G" ? GENERALISTE : SPECIALITES[n.S++ % SPECIALITES.length];
            const { prenom, nom, femme } = nomSuivant();
            const u = await compte({ pays: p, paysId: pays.pays_id, serie: 1, n: n.med, prenom, nom, role: "medecin" });
            let medecin = await prisma.medecin.findUnique({ where: { utilisateur_id: u.utilisateur_id } });
            if (!medecin) {
              const numero_ordre = p.iso === "CM" ? `DEMO-${pad(500 + n.med, 4)}` : `DEMO-${p.iso}-${pad(n.med, 3)}`;
              const video = n.med % 4 !== 0;
              medecin = await prisma.medecin.create({
                data: {
                  utilisateur_id: u.utilisateur_id, specialite_id: (await specialite(spec)).specialite_id, numero_ordre,
                  statut_verification: "publie", date_premiere_publication: new Date(),
                  pays_exercice_id: pays.pays_id, ville_exercice_id: ville.ville_id, teleconsultation_activee: video,
                  tarif_indicatif: arrondi(tarifBase + ((n.med % 3) - 1) * 2000),
                  photo_url: femme ? IMG.medecinsF[(img.F++ * 7) % IMG.medecinsF.length] : IMG.medecinsH[(img.H++ * 7) % IMG.medecinsH.length],
                  biographie: `${femme ? "Docteure" : "Docteur"} en ${spec.toLowerCase()}, cabinet à ${ville.nom} (${nomArr}). ${BIOS[spec]} Consultations ${video ? "au cabinet et en vidéo" : "au cabinet"}.`,
                  cni_url: "demo/cni", attestation_url: "demo/attestation",
                },
              });
              await prisma.portefeuilleMedecin.create({ data: { medecin_id: medecin.medecin_id } }).catch(() => {});
              await geo.medecin.appliquer(medecin.medecin_id, plat, plng);
              const dispos = Object.entries(GABARITS[n.med % GABARITS.length]).flatMap(([jour, heures]) =>
                heures.map((h) => horaires.get(h)).filter(Boolean).map((h) => ({ medecin_id: medecin.medecin_id, horaire_id: h.horaire_id, jour_semaine: jour })));
              if (dispos.length) await prisma.disponibiliteMedecin.createMany({ data: dispos, skipDuplicates: true });
              if (p.iso === "CM") onmc.push({ prenom, nom, numero_ordre });
              bilan.medecins += 1;
            }
            await synchroniserCreneauxMedecin(medecin.medecin_id);
            await abonnerPresence("medecin", "medecin_id", medecin.medecin_id, devise);
            continue;
          }

          const idx = (n[code] += 1);
          const nomFiche = NOMS_FICHES[langue][code][(idx - 1) % NOMS_FICHES[langue][code].length](ville.nom, nomArr);
          const serie = { P: 3, C: 4, L: 5, A: 6, K: 6 }[code];
          const numFiche = code === "K" ? 50 + idx : idx;
          const telephone = `+${telFiche(p, serie, numFiche)}`;
          const contact = `contact.${slug(nomFiche)}.${p.iso.toLowerCase()}@${DOMAINE}`;
          const resp = nomSuivant();
          const u = await compte({ pays: p, paysId: pays.pays_id, serie, n: numFiche, prenom: resp.prenom, nom: resp.nom, role: { P: "agent_pharmacie", C: "agent_structure_sante", L: "agent_laboratoire", A: "agent_assurance", K: "agent_assurance" }[code] });
          const base = { nom: nomFiche, pays_id: pays.pays_id, ville_id: ville.ville_id, telephone, statut_verification: "publie" };

          if (code === "P") {
            let f = await prisma.pharmacie.findFirst({ where: { telephone } });
            if (!f) {
              f = await prisma.pharmacie.create({
                data: {
                  ...base, date_premiere_publication: new Date(), numero_ordre_titulaire: `ORDRE-DEMO-${p.iso}-${pad(idx, 3)}`,
                  image_nom: IMG.pharmacie[img.P++ % IMG.pharmacie.length], piece_identite_nom: "demo/piece", document_agrement_nom: "demo/agrement",
                  adresse: `Centre-ville, ${ville.nom}`, email: contact, horaires: HORAIRES, horaires_note: "Garde selon le tableau de l'Ordre",
                  description_enrichie: `Officine du centre de ${ville.nom} (${nomArr}) : médicaments génériques et spécialités, conseil pharmaceutique, paiement par Mobile Money.`,
                  services_particuliers: "Conseil pharmaceutique\nPrise de tension et glycémie\nTests de dépistage du paludisme (TDR)\nLivraison à domicile",
                },
              });
              await geo.pharmacie.appliquer(f.pharmacie_id, plat, plng);
              bilan.pharmacies += 1;
            }
            await prisma.agentPharmacie.upsert({ where: { utilisateur_id_pharmacie_id: { utilisateur_id: u.utilisateur_id, pharmacie_id: f.pharmacie_id } }, update: {}, create: { utilisateur_id: u.utilisateur_id, pharmacie_id: f.pharmacie_id, fonction: "Pharmacien titulaire" } });
            await abonnerPresence("pharmacie", "pharmacie_id", f.pharmacie_id, devise);
          } else if (code === "C") {
            let f = await prisma.structureSante.findFirst({ where: { telephone } });
            if (!f) {
              f = await prisma.structureSante.create({
                data: {
                  ...base, date_premiere_publication: new Date(), type_structure: idx % 2 ? "clinique" : "centre_medical",
                  image_nom: IMG.structure[img.C++ % IMG.structure.length], piece_identite_nom: "demo/piece", document_agrement_nom: "demo/agrement",
                  adresse: `Quartier administratif, ${ville.nom}`, email: contact, horaires: HORAIRES, urgences_24h: idx === 1,
                  horaires_note: idx === 1 ? "Urgences ouvertes 24 h/24" : null,
                  description_enrichie: `${nomFiche} accueille les patients de ${ville.nom} et des environs (${nomArr}) : consultations, maternité, imagerie et laboratoire.`,
                  presentation_equipe: "Médecins généralistes et spécialistes, sages-femmes, infirmiers diplômés d'État et techniciens de laboratoire.",
                },
              });
              await geo.structure.appliquer(f.structure_id, plat, plng);
              await prisma.prestationStructure.createMany({ data: PRESTATIONS.map(([pn, categorie, prix]) => ({ structure_id: f.structure_id, nom: pn, categorie, prix: arrondi(prix) })) });
              bilan.structures += 1;
            }
            await prisma.agentStructureSante.upsert({ where: { utilisateur_id_structure_id: { utilisateur_id: u.utilisateur_id, structure_id: f.structure_id } }, update: {}, create: { utilisateur_id: u.utilisateur_id, structure_id: f.structure_id, fonction: "Directeur" } });
            await abonnerPresence("structure", "structure_id", f.structure_id, devise);
          } else if (code === "L") {
            let f = await prisma.laboratoire.findFirst({ where: { telephone } });
            if (!f) {
              f = await prisma.laboratoire.create({
                data: {
                  ...base, date_premiere_publication: new Date(), localisation: `Centre-ville, ${ville.nom}`, email: contact,
                  agrement: `LAB-DEMO-${p.iso}-${pad(idx, 3)}`,
                  description: `Laboratoire d'analyses médicales à ${ville.nom} : hématologie, biochimie, sérologie, parasitologie. Résultats par WhatsApp.`,
                  image_nom: IMG.laboratoire[img.L++ % IMG.laboratoire.length], piece_identite_nom: "demo/piece", document_agrement_nom: "demo/agrement",
                },
              });
              await geo.laboratoire.appliquer(f.laboratoire_id, plat, plng);
              await prisma.examenLaboratoire.createMany({ data: EXAMENS.map(([en, categorie, prix, delai_resultat, preparation]) => ({ laboratoire_id: f.laboratoire_id, nom: en, categorie, prix: arrondi(prix), delai_resultat, preparation })) });
              bilan.laboratoires += 1;
            }
            await prisma.agentLaboratoire.upsert({ where: { utilisateur_id_laboratoire_id: { utilisateur_id: u.utilisateur_id, laboratoire_id: f.laboratoire_id } }, update: {}, create: { utilisateur_id: u.utilisateur_id, laboratoire_id: f.laboratoire_id, fonction: "Biologiste responsable" } });
          } else {
            const courtier = code === "K";
            let f = await prisma.serviceAssurance.findFirst({ where: { telephone } });
            if (!f) {
              f = await prisma.serviceAssurance.create({
                data: {
                  ...base, file_url: IMG.assurance[img.A++ % IMG.assurance.length], email: contact, agrement: `AGR-DEMO-${p.iso}-${pad(numFiche, 3)}`,
                  type_acteur: courtier ? "courtier" : "compagnie",
                  description: courtier
                    ? `Courtier en assurances basé à ${ville.nom} : nous comparons les offres santé du marché et gérons vos sinistres.`
                    : `Compagnie d'assurance santé basée à ${ville.nom} : formules individuelles, familiales et entreprises, tiers payant chez les partenaires.`,
                },
              });
              await geo.assurance.appliquer(f.service_assurance_id, plat, plng);
              const act = await prisma.activite.create({ data: { service_assurance_id: f.service_assurance_id, titre: "Assurance santé famille", public_cible: "Familles", description: "Couverture des soins de toute la famille dans les cliniques et pharmacies partenaires." } });
              await prisma.optionActivite.createMany({ data: [{ activite_id: act.activite_id, libelle: "Formule Essentielle", description: "Hospitalisation 80 %, consultations 70 %." }, { activite_id: act.activite_id, libelle: "Formule Confort", description: "Hospitalisation 100 %, optique et dentaire." }] });
              if (niveauAssurance) {
                const debut = new Date(); debut.setUTCHours(0, 0, 0, 0);
                const fin = new Date(debut); fin.setUTCMonth(fin.getUTCMonth() + 12);
                await prisma.abonnementAssurance.create({
                  data: {
                    service_assurance_id: f.service_assurance_id, niveau_id: niveauAssurance.niveau_id, duree_mois: 12, prix_mensuel_applique: 0,
                    remise_pourcent: 100, montant_total: 0, devise: devise.toLowerCase(), date_debut: debut, date_fin: fin, statut: "actif", origine: "geste", motif: MARQUE,
                  },
                });
              }
              bilan.assurances += 1;
            }
            await prisma.agentAssurance.upsert({ where: { utilisateur_id_service_assurance_id: { utilisateur_id: u.utilisateur_id, service_assurance_id: f.service_assurance_id } }, update: {}, create: { utilisateur_id: u.utilisateur_id, service_assurance_id: f.service_assurance_id, fonction: courtier ? "Gérant du cabinet" : "Directeur commercial" } });
          }
        }
      }
    }

    // Patients (hors Cameroun : le jeu Cameroun en a déjà 20).
    if (p.iso !== "CM") {
      for (let i = 1; i <= 2; i += 1) {
        const { prenom, nom } = nomSuivant();
        const u = await compte({ pays: p, paysId: pays.pays_id, serie: 2, n: i, prenom, nom, role: "patient" });
        if (!(await prisma.patient.findUnique({ where: { utilisateur_id: u.utilisateur_id } }))) {
          await prisma.patient.create({ data: { utilisateur_id: u.utilisateur_id, date_naissance: new Date(Date.UTC(1975 + i * 7, i * 3, 10 + i)) } });
          bilan.patients += 1;
        }
      }
    } else {
      bilan.annonceurs = await annonceurs(p, pays);
    }
  }

  for (const { prenom, nom, numero_ordre } of onmc) {
    const numero_normalise = normaliserNumeroOrdre(numero_ordre);
    if (await prisma.onmcMedecin.findFirst({ where: { numero_normalise } })) continue;
    const nom_complet = `${nom.toUpperCase()} ${prenom}`;
    await prisma.onmcMedecin.create({ data: { numero_ordre, numero_normalise, nom_complet, nom_normalise: normaliserNom(nom_complet).slice(0, 255), qualite: `Médecin ${MARQUE}`, date_synchronisation: new Date() } });
  }
  await recalculerStatutsOrdre();
  console.log("Démo arrondissements :", bilan);
}

/* ------------------------------------------------------------------ */
/* Annonceurs (Cameroun) : une publicité en attente de modération      */
/* ------------------------------------------------------------------ */

const ANNONCEURS = [
  ["Rodrigue", "Fotso", "Boulangerie Le Bon Pain", "PAGE_ACCUEIL", "Pain complet et céréales : bon pour le cœur", "Nos pains aux céréales sont préparés chaque matin à Douala. Livraison dans les cliniques et entreprises."],
  ["Mireille", "Ngo Mbock", "Optique Vision Claire", "PAGE_MEDECIN", "Vos lunettes en 48 h à Yaoundé", "Examen de la vue offert pour l'achat d'une monture. Verres adaptés à votre ordonnance."],
  ["Thierry", "Ekwalla", "Eau minérale Source Mboa", "PAGE_PHARMACIE", "Buvez de l'eau saine chaque jour", "Eau minérale embouteillée au Cameroun, contrôlée chaque semaine par un laboratoire agréé."],
];

async function annonceurs(p, pays) {
  let n = 0;
  const debut = new Date(Date.UTC(2027, 2, 15));
  const fin = new Date(Date.UTC(2027, 3, 14));
  for (const [i, [prenom, nom, entreprise, page, titre, description]] of ANNONCEURS.entries()) {
    const u = await compte({ pays: p, paysId: pays.pays_id, serie: 7, n: i + 1, prenom, nom, role: "patient" });
    if (!(await prisma.patient.findUnique({ where: { utilisateur_id: u.utilisateur_id } }))) {
      await prisma.patient.create({ data: { utilisateur_id: u.utilisateur_id, date_naissance: new Date(Date.UTC(1980 + i, 4, 12)) } });
    }
    if (await prisma.publicite.findFirst({ where: { utilisateur_id: u.utilisateur_id } })) { n += 1; continue; }
    const emplacement = await prisma.emplacementPublicitaire.findFirst({ where: { OR: [{ code: page }, { pages: { has: page } }] } });
    if (!emplacement) continue;
    const forfait = await prisma.forfaitPublicitaire.findFirst({ where: { emplacement_publicitaire_id: emplacement.emplacement_publicitaire_id, pays_id: pays.pays_id, actif: true }, orderBy: { rang: "desc" } })
      ?? await prisma.forfaitPublicitaire.findFirst({ where: { emplacement_publicitaire_id: emplacement.emplacement_publicitaire_id, pays_id: pays.pays_id } });
    if (!forfait) continue;
    await prisma.publicite.create({
      data: {
        forfait_publicitaire_id: forfait.forfait_publicitaire_id, emplacement_publicitaire_id: emplacement.emplacement_publicitaire_id,
        utilisateur_id: u.utilisateur_id, pays_id: pays.pays_id, titre, visuel_url: IMG.pub[Object.keys(IMG.pub)[(i * 4) % Object.keys(IMG.pub).length]],
        date_debut: debut, date_fin: fin, statut_moderation: "en_attente", statut: "en_moderation", rang: forfait.rang ?? 1,
        description, annonceur_nom: `${prenom} ${nom}`, annonceur_entreprise: entreprise, annonceur_telephone: u.telephone, annonceur_email: u.email,
        canal_notification: "whatsapp",
      },
    });
    n += 1;
  }
  return n;
}

/* ------------------------------------------------------------------ */

async function supprimer() {
  const prefixes = GEO.filter((p) => p.iso !== "CM").map((p) => p.ind);
  const estNouveau = (t) => (t.startsWith("237") ? /^23769\d00(5|7)\d\d$/.test(t) : prefixes.some((ind) => new RegExp(`^${ind}6\\d[89]\\d{5}$`).test(t)));
  const users = (await prisma.utilisateur.findMany({ where: { email: { endsWith: `@${DOMAINE}` } }, select: { utilisateur_id: true, telephone_connexion: true } }))
    .filter((u) => u.telephone_connexion && estNouveau(u.telephone_connexion));
  const ids = users.map((u) => u.utilisateur_id);
  const medecins = (await prisma.medecin.findMany({ where: { utilisateur_id: { in: ids } }, select: { medecin_id: true } })).map((m) => m.medecin_id);
  const fiche = async (modele, cle) => (await prisma[modele].findMany({ where: { email: { startsWith: "contact." } }, select: { [cle]: true, telephone: true } }))
    .filter((f) => estNouveau(f.telephone.replace(/^\+/, ""))).map((f) => f[cle]);
  const ph = await fiche("pharmacie", "pharmacie_id");
  const st = await fiche("structureSante", "structure_id");
  const lab = await fiche("laboratoire", "laboratoire_id");
  const as = await fiche("serviceAssurance", "service_assurance_id");
  const activites = (await prisma.activite.findMany({ where: { service_assurance_id: { in: as } }, select: { activite_id: true } })).map((a) => a.activite_id);
  await prisma.$transaction([
    prisma.publicite.deleteMany({ where: { utilisateur_id: { in: ids } } }),
    prisma.abonnementPresence.deleteMany({ where: { motif: MARQUE } }),
    prisma.abonnementAssurance.deleteMany({ where: { motif: MARQUE } }),
    prisma.creneauAgenda.deleteMany({ where: { medecin_id: { in: medecins } } }),
    prisma.disponibiliteMedecin.deleteMany({ where: { medecin_id: { in: medecins } } }),
    prisma.portefeuilleMedecin.deleteMany({ where: { medecin_id: { in: medecins } } }),
    prisma.medecin.deleteMany({ where: { medecin_id: { in: medecins } } }),
    prisma.patient.deleteMany({ where: { utilisateur_id: { in: ids } } }),
    prisma.agentPharmacie.deleteMany({ where: { utilisateur_id: { in: ids } } }),
    prisma.agentStructureSante.deleteMany({ where: { utilisateur_id: { in: ids } } }),
    prisma.agentLaboratoire.deleteMany({ where: { utilisateur_id: { in: ids } } }),
    prisma.agentAssurance.deleteMany({ where: { utilisateur_id: { in: ids } } }),
    prisma.optionActivite.deleteMany({ where: { activite_id: { in: activites } } }),
    prisma.activite.deleteMany({ where: { activite_id: { in: activites } } }),
    prisma.prestationStructure.deleteMany({ where: { structure_id: { in: st } } }),
    prisma.examenLaboratoire.deleteMany({ where: { laboratoire_id: { in: lab } } }),
    prisma.pharmacie.deleteMany({ where: { pharmacie_id: { in: ph } } }),
    prisma.structureSante.deleteMany({ where: { structure_id: { in: st } } }),
    prisma.laboratoire.deleteMany({ where: { laboratoire_id: { in: lab } } }),
    prisma.serviceAssurance.deleteMany({ where: { service_assurance_id: { in: as } } }),
    prisma.refreshToken.deleteMany({ where: { utilisateur_id: { in: ids } } }),
    prisma.utilisateur.deleteMany({ where: { utilisateur_id: { in: ids } } }),
    prisma.onmcMedecin.deleteMany({ where: { qualite: `Médecin ${MARQUE}` } }),
  ]);
  console.log(`Supprimé : ${ids.length} comptes, ${medecins.length} médecins, ${ph.length + st.length + lab.length + as.length} fiches. Arrondissements et villes conservés.`);
}

try {
  if (args.has("--supprimer")) await supprimer();
  else await creer();
} catch (err) {
  console.error("Échec :", err);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
