// src/pages/recherche/RechercheGuidee.jsx
//
// Recherche guidée « une question par écran » (maquettes validées :
// mobile/redesign-responsive-view.html, puis mobile/new-onboarding-web.html).
// Ouverte depuis l'onboarding (« Je recherche un professionnel »), sur tous
// les écrans.
//
//   /recherche               « Voici la liste des professionnels : » : menus
//                            déroulants SANTÉ / ASSURANCE (fermés au départ,
//                            un seul ouvert à la fois).
//   /recherche/:parcours?e=  une étape par adresse : le bouton Retour du
//                            navigateur revient à la question précédente.
//
// Parcours de l'annuaire (generalistes, specialistes, centres, pharmacies,
// compagnies, courtiers, agents) : Ville (détectée automatiquement, comme le
// pays ; si la détection échoue, pop-up pays + ville, ModaleLieu) [->
// Spécialité pour les spécialistes] -> liste (barre de recherche + liste,
// sans rappel du lieu). Si la ville choisie n'a aucun professionnel, la liste
// montre ceux des autres villes du même ARRONDISSEMENT (bandeau
// d'information), et chaque carte affiche sa ville.
// Médecins (généralistes, spécialistes) : après les questions, les écrans de
// la page Médecins mobile (pages/medecins) : liste avec cartes « Profil » /
// « Prendre un rendez-vous », profil sur place, prise de RDV.
// Laboratoires : parcours labos (examen, lieu, liste). Les parcours rdv et
// medecins restent ouverts par leur adresse.
// Maquette : mobile/modifications-client-express.html.
//
// Les réponses vivent en sessionStorage (par parcours) : on peut ouvrir une
// fiche (profil médecin, pharmacie…) et revenir sans tout ressaisir.
//
// Parcours « Prendre rendez-vous » : le patient choisit le jour et l'heure
// AVANT le médecin (GET /medecins?creneau_date=&creneau_de=&creneau_a= ne
// renvoie que les médecins libres, avec `creneau_propose`). Il réserve ce
// créneau (POST /rendez-vous), en créant son compte express si besoin
// (InscriptionPatientExpress : prénom, nom, numéro, PIN), puis paie avec les
// composants existants (facture serveur, Stripe / Mobile Money) ; la page
// /paiement/succes affiche la confirmation et la facture à télécharger.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';

import './recherche.css';
import '../medecins/parcours-medecins.css';
import { Choix, EnTete, Illustration, Photo, Squelettes } from './briques';
import { useRetour } from './useRetour';
import { useAuth } from '../../context/AuthContext';
import { usePays } from '../../context/PaysContext';
import { listerVilles } from '../../services/geoService';
import { detecterVilleUtilisateur } from '../../lib/geoloc';
import PastilleMedecins from '../../components/ui/PastilleMedecins';
import { useGeolocation } from '../../hooks/useGeolocation';
import { creerRendezVous, listerMedecins, listerSpecialites, MOTIF_RENDEZ_VOUS_LONGUEUR_MAX } from '../../services/medecinService';
import { listerGardesPharmacie, listerPharmacies } from '../../services/pharmacieService';
import { listerCentresSante, TYPES_STRUCTURE } from '../../services/structureSanteService';
import { listerLaboratoires } from '../../services/laboratoireService';
import { listerServicesAssurance } from '../../services/assuranceService';
import { dateHeureLisible, estCreneauPerdu } from '../../utils/creneaux';
import InscriptionPatientExpress from '../../components/patient/InscriptionPatientExpress';
import ChoixMoyenPaiement from '../../components/paiement/ChoixMoyenPaiement';
import PaiementMobileMoney from '../../components/paiement/PaiementMobileMoney';
import ModaleLieu from '../../components/geoloc/ModaleLieu';
import { resumeVille } from '../../components/geoloc/resumeVille';
import { EcranListe } from '../medecins/ParcoursMedecins';
import { useSpecialitesVille } from '../medecins/specialitesVille';
import ProfilEtape from '../medecins/ProfilEtape';
import { CreneauEtape, EnvoyeEtape, InfosEtape, OtpEtape, TypeEtape } from '../medecins/EtapesRdv';
import { resumeMedecin as resumeMedecinRdv } from '../medecins/outils';

const PAR_PAGE = 3;
const RAYON_KM = 20;

/* =====================================================================
 * Définition des parcours
 * ===================================================================== */
const PARCOURS = {
  rdv: {
    libelle: 'Prendre rendez-vous', sous: 'Choisir le créneau, puis le médecin', icone: 'fa-calendar-check', teinte: 'vert',
    etapes: (r) => ['qui', 'type', 'spec', ...(r.type === 'teleconsultation' ? [] : ['ou']), 'quand', 'resultats', 'infos', 'paiement'],
    questions: ['qui', 'type', 'spec', 'ou', 'quand'],
  },
  medecins: {
    libelle: 'Trouver un médecin', sous: 'Annuaire des médecins', icone: 'fa-user-doctor', teinte: 'violet',
    etapes: (r) => ['spec', 'mode', ...(r.mode === 'teleconsultation' ? [] : ['ou']), 'resultats'],
    questions: ['spec', 'mode', 'ou'],
  },
  labos: {
    libelle: 'Laboratoires', sous: "Examens et analyses médicales", icone: 'fa-flask', teinte: 'violet',
    etapes: () => ['examen', 'ou', 'resultats'],
    questions: ['examen', 'ou'],
  },
  // ----- Annuaire (liste des professionnels) : ville, puis liste -----
  // Médecins : la liste et la suite (profil, rendez-vous) sont les écrans de
  // la page Médecins mobile.
  generalistes: {
    libelle: 'Médecins généralistes', unite: ['médecin généraliste', 'médecins généralistes'],
    sous: 'Rendez-vous, consultation en cabinet, téléconsultation, suivi…', icone: 'fa-stethoscope', teinte: 'vert', annuaire: true,
    medecin: true, choix: 'generaliste',
    etapes: (r) => ['ville', 'resultats', ...etapesRdvMedecin(r)],
    questions: ['ville'],
  },
  specialistes: {
    libelle: 'Médecins spécialistes', unite: ['médecin spécialiste', 'médecins spécialistes'],
    sous: 'Rendez-vous, consultation en cabinet, téléconsultation, suivi…', icone: 'fa-user-doctor', teinte: 'corail', annuaire: true,
    medecin: true, choix: 'specialiste',
    etapes: (r) => ['ville', 'spec', 'resultats', ...etapesRdvMedecin(r)],
    questions: ['ville', 'spec'],
  },
  centres: {
    libelle: 'Centres de santé', unite: ['centre de santé', 'centres de santé'],
    sous: 'Hôpitaux, cliniques, centres médicaux…', icone: 'fa-hospital', teinte: 'bleu', annuaire: true,
    etapes: () => ['ville', 'resultats'],
    questions: ['ville'],
  },
  pharmacies: {
    libelle: 'Pharmacies', unite: ['pharmacie', 'pharmacies'],
    sous: 'De garde, proches de chez vous…', icone: 'fa-prescription-bottle-medical', teinte: 'vert', annuaire: true,
    etapes: () => ['ville', 'resultats'],
    questions: ['ville'],
  },
  compagnies: {
    libelle: "Compagnies d'assurances", unite: ["compagnie d'assurances", "compagnies d'assurances"],
    sous: 'Tous produits (santé, vie…)', icone: 'fa-shield-heart', teinte: 'bleu', annuaire: true, typeActeur: 'compagnie',
    etapes: () => ['ville', 'resultats'],
    questions: ['ville'],
  },
  courtiers: {
    libelle: 'Courtiers', unite: ['courtier', 'courtiers'],
    icone: 'fa-handshake', teinte: 'ambre', annuaire: true, typeActeur: 'courtier',
    etapes: () => ['ville', 'resultats'],
    questions: ['ville'],
  },
  agents: {
    libelle: 'Agents généraux', unite: ['agent général', 'agents généraux'],
    icone: 'fa-user-tie', teinte: 'violet', annuaire: true, typeActeur: 'agent_general',
    etapes: () => ['ville', 'resultats'],
    questions: ['ville'],
  },
};

// Étapes de la prise de RDV après la liste des médecins (écrans de
// pages/medecins) ; « Consultation » seulement si le médecin fait de la vidéo.
// Demande sans paiement (décisions du 13/12/2026) : code WhatsApp si le
// patient n'était pas connecté, puis « demande envoyée ». Le paiement se fait
// après la confirmation du médecin (lien WhatsApp, page /rdv/:id/paiement).
function etapesDemande(r) {
  return [...(r.demande?.otp ? ['otp'] : []), 'envoye'];
}
const ETAPES_RDV_MEDECIN = ['profil', 'type', 'creneau', 'infos', 'otp', 'envoye'];
function etapesRdvMedecin(r) {
  return ['profil', ...(r.medecin?.visio ? ['type'] : []), 'creneau', 'infos', ...etapesDemande(r)];
}

// Entrées du menu qui ne sont pas des parcours : « Bientôt » (pas encore de
// fiche côté serveur) ou lien vers une page existante.
const ENTREES_MENU = {
  auxiliaires: { libelle: 'Auxiliaires de santé', sous: 'Sages-femmes, kinés, infirmiers…', icone: 'fa-syringe', teinte: 'violet', bientot: true },
  laboratoires: { libelle: 'Laboratoires', sous: 'Analyses médicales, prélèvements, bilans de santé…', icone: 'fa-flask-vial', teinte: 'violet', to: '/recherche/labos', nombre: 'labos' },
  autres: {
    libelle: 'Autres services', sous: "Centres d'hémodialyse, centres de transfusion sanguine, opticiens, évacuations sanitaires…",
    icone: 'fa-hand-holding-medical', teinte: 'ambre', bientot: true,
  },
  connexes: { libelle: 'Services connexes', sous: 'Ambulances, pompiers, urgences, SAMU…', icone: 'fa-truck-medical', teinte: 'corail', to: '/urgences' },
};

// Menus déroulants de « Voici la liste des professionnels : ».
const CATEGORIES = [
  { cle: 'sante', libelle: 'Santé', sous: 'Médecins, centres, pharmacies, laboratoires…', icone: 'fa-heart-pulse', teinte: 'vert',
    services: ['generalistes', 'specialistes', 'auxiliaires', 'centres', 'pharmacies', 'laboratoires', 'autres', 'connexes'] },
  { cle: 'assurance', libelle: 'Assurances', sous: 'Compagnies, courtiers, agents généraux…', icone: 'fa-shield-heart', teinte: 'bleu',
    services: ['compagnies', 'courtiers', 'agents'] },
];

const NOMS_ETAPES = {
  qui: 'Pour qui', type: 'Consultation', spec: 'Spécialité', ou: 'Lieu', quand: 'Créneau', resultats: 'Résultats',
  infos: 'Vos informations', paiement: 'Paiement', otp: 'Code WhatsApp', envoye: 'Demande envoyée', mode: 'Consultation', examen: 'Examen', ville: 'Ville',
  profil: 'Profil du médecin', creneau: 'Créneau',
};

// Texte sans accents ni majuscules (barres de recherche).
const sansAccents = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// Spécialité des médecins généralistes (référentiel : « Médecine générale »).
const GENERALISTE = /m[ée]decine\s+g[ée]n[ée]rale|g[ée]n[ée]raliste/i;

// Icône + teinte d'une spécialité, d'après son nom (les spécialités viennent de l'API).
const ICONES_SPECIALITE = [
  [/g[ée]n[ée]ral/i, 'fa-stethoscope', 'vert'],
  [/p[ée]diat/i, 'fa-baby', 'ambre'],
  [/gyn[ée]co|obst[ée]t/i, 'fa-person-pregnant', 'corail'],
  [/cardio/i, 'fa-heart-pulse', 'corail'],
  [/dent|stomato/i, 'fa-tooth', 'bleu'],
  [/ophtalm/i, 'fa-eye', 'violet'],
  [/dermato/i, 'fa-hand-dots', 'ambre'],
  [/neuro/i, 'fa-brain', 'violet'],
  [/rhumato|ortho|traumato/i, 'fa-bone', 'bleu'],
  [/o\.?r\.?l|oto/i, 'fa-ear-listen', 'vert'],
  [/psy/i, 'fa-head-side-virus', 'violet'],
  [/uro|n[ée]phro/i, 'fa-droplet', 'bleu'],
];
const iconeSpecialite = (nom) => ICONES_SPECIALITE.find(([re]) => re.test(nom || '')) ?? [null, 'fa-user-doctor', 'gris'];

// Examens courants (le serveur filtre les labos par nom d'examen, « contient »).
const EXAMENS = [
  { terme: 'Glycémie', icone: 'fa-droplet', teinte: 'ambre' },
  { terme: 'NFS', libelle: 'NFS (numération)', icone: 'fa-vial', teinte: 'corail' },
  { terme: 'Paludisme', icone: 'fa-mosquito', teinte: 'vert' },
  { terme: 'Grossesse', libelle: 'Test de grossesse', icone: 'fa-person-pregnant', teinte: 'corail' },
  { terme: 'Cholestérol', icone: 'fa-heart-pulse', teinte: 'violet' },
  { terme: 'Urine', libelle: "Analyse d'urine", icone: 'fa-flask', teinte: 'bleu' },
  { terme: 'VIH', libelle: 'Sérologie VIH', icone: 'fa-shield-virus', teinte: 'vert' },
  { terme: 'Groupe sanguin', icone: 'fa-droplet', teinte: 'corail' },
  { terme: 'Hépatite', icone: 'fa-virus', teinte: 'ambre' },
];

const MOMENTS = [
  { id: 'matin', libelle: 'Matin', icone: 'fa-sun', heures: ['07:00', '07:30', '08:00', '08:30', '09:00', '09:30', '10:00', '10:30', '11:00', '11:30'] },
  { id: 'aprem', libelle: 'Après-midi', icone: 'fa-cloud-sun', heures: ['12:00', '12:30', '13:00', '13:30', '14:00', '14:30', '15:00', '15:30', '16:00', '16:30'] },
  { id: 'soir', libelle: 'Soirée', icone: 'fa-moon', heures: ['17:00', '17:30', '18:00', '18:30', '19:00', '19:30', '20:00', '20:30'] },
];

/* =====================================================================
 * Outils
 * ===================================================================== */
const pad = (n) => String(n).padStart(2, '0');
const isoJour = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const plus30 = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  const t = Math.min(h * 60 + m + 30, 23 * 60 + 59);
  return `${pad(Math.floor(t / 60))}:${pad(t % 60)}`;
};
const montant = (v) => `${Number(v).toLocaleString('fr-FR').replace(/\s/g, ' ')} FCFA`;
const aUnTarif = (v) => v !== null && v !== undefined && v !== '' && Number(v) > 0;
const nomVille = (x) => x?.ville?.nom ?? (typeof x?.ville === 'string' ? x.ville : '') ?? '';
const nomMedecin = (m) => `Dr ${m?.utilisateur?.prenom ?? ''} ${m?.utilisateur?.nom ?? ''}`.replace(/\s+/g, ' ').trim();
const libelleJour = (iso) => {
  if (!iso) return '';
  const d = new Date(`${iso}T00:00:00`);
  const auj = isoJour(new Date());
  const dem = isoJour(new Date(Date.now() + 86_400_000));
  if (iso === auj) return "Aujourd'hui";
  if (iso === dem) return 'Demain';
  return new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' }).format(d);
};

function lireReponses(cle) {
  try { return JSON.parse(sessionStorage.getItem(cle)) || {}; } catch { return {}; }
}

// Spécialités du pays avec leur nombre de médecins activés : une requête
// par pays, partagée par la liste, la question Ville et la question Spécialité.
const specialitesParPays = new Map();
function specialitesDuPays(paysId) {
  const cle = paysId || '';
  if (!specialitesParPays.has(cle)) {
    specialitesParPays.set(cle, listerSpecialites(undefined, { avecNombreMedecins: true, paysId })
      .then((l) => l || [])
      .catch((err) => { specialitesParPays.delete(cle); throw err; }));
  }
  return specialitesParPays.get(cle);
}
const generalisteDe = (specialites) => specialites.find((s) => GENERALISTE.test(s.nom || '')) ?? null;
const idGeneraliste = async (paysId) => generalisteDe(await specialitesDuPays(paysId))?.specialite_id ?? null;

// Ville d'une fiche (médecin : ville d'exercice).
const idVilleDe = (x) => x?.ville_exercice_id ?? x?.ville_exercice?.ville_id ?? x?.ville_id ?? x?.ville?.ville_id ?? null;
const nomVilleDe = (x) => x?.ville_exercice?.nom ?? nomVille(x);
const accorder = (n, [un, plusieurs]) => (n > 1 ? plusieurs : un);

/* =====================================================================
 * Écran « Voici la liste des professionnels : »
 * ===================================================================== */
// Nombre de fiches par service du pays, chargé à l'ouverture d'un menu.
function useNombresServices(paysId, categorie) {
  const [nombres, setNombres] = useState({});
  useEffect(() => {
    if (!categorie || !paysId) return undefined;
    let annule = false;
    const maj = (m) => { if (!annule) setNombres((n) => ({ ...n, [paysId]: { ...n[paysId], ...m } })); };
    const ignorer = () => {};
    if (categorie === 'sante') {
      specialitesDuPays(paysId).then((l) => {
        const total = l.reduce((n, s) => n + (Number(s.nombre_medecins) || 0), 0);
        const generalistes = Number(generalisteDe(l)?.nombre_medecins) || 0;
        maj({ generalistes, specialistes: total - generalistes });
      }).catch(ignorer);
      listerCentresSante({ pays_id: paysId })
        .then((l) => maj({ centres: (l || []).filter((c) => c.type_structure !== 'laboratoire').length })).catch(ignorer);
      listerPharmacies({ pays_id: paysId }).then((d) => maj({ pharmacies: (d?.pharmacies || []).length })).catch(ignorer);
      listerLaboratoires({ pays_id: paysId }).then((l) => maj({ labos: (Array.isArray(l) ? l : l?.laboratoires || []).length })).catch(ignorer);
    } else {
      listerServicesAssurance({ pays_id: paysId }).then((d) => {
        const l = d?.services_assurance || [];
        const compter = (type) => l.filter((x) => x.type_acteur === type).length;
        maj({ compagnies: compter('compagnie'), courtiers: compter('courtier'), agents: compter('agent_general') });
      }).catch(ignorer);
    }
    return () => { annule = true; };
  }, [paysId, categorie]);
  return nombres[paysId] || {};
}

function Hub() {
  const retour = useRetour('/');
  const { paysId } = usePays();
  // Menus fermés au départ ; en ouvrir un referme l'autre.
  const [ouvert, setOuvert] = useState(null);
  const nombres = useNombresServices(paysId, ouvert);
  return (
    <div className="rg">
      <div className="rg-app">
        <EnTete onRetour={retour} texte="Choix de la recherche" />
        <section className="rg-view">
          <Illustration nom="hub" petite />
          <p className="rg-hello">Bonjour</p>
          <h1 className="rg-q">Voici la liste des professionnels :</h1>
          <p className="rg-sub">Ouvrez une catégorie, puis choisissez le professionnel recherché.</p>
          {CATEGORIES.map((c) => {
            const estOuvert = ouvert === c.cle;
            return (
              <div key={c.cle} className={`rg-dd ${estOuvert ? 'is-open' : ''}`}>
                <button type="button" className="rg-choice" aria-expanded={estOuvert} aria-controls={`rg-dd-${c.cle}`}
                  onClick={() => setOuvert((o) => (o === c.cle ? null : c.cle))}>
                  <span className={`rg-ic rg-t-${c.teinte}`}><i className={`fa-solid ${c.icone}`} /></span>
                  <span><b>{c.libelle}</b><small>{c.sous}</small></span>
                  <i className="fa-solid fa-chevron-down rg-chev" />
                </button>
                <div className="rg-dd-corps" id={`rg-dd-${c.cle}`} inert={!estOuvert}>
                  <div>
                    <div className="rg-dd-liste">
                      {c.services.map((cle) => {
                        const s = ENTREES_MENU[cle] ?? PARCOURS[cle];
                        const n = nombres[s.nombre ?? cle];
                        return (
                          <Choix key={cle} petit icone={s.icone} teinte={s.teinte} titre={s.libelle} sous={s.sous}
                            bientot={s.bientot} to={s.bientot ? undefined : (s.to ?? `/recherche/${cle}`)}
                            fin={n === undefined ? null : <PastilleMedecins nombre={n} compact className="rg-nb-med" />} />
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
          <div className="rg-spacer" />
          <Link to="/home" className="rg-link">Passer et aller au site</Link>
        </section>
      </div>
    </div>
  );
}

/* =====================================================================
 * Un parcours
 * ===================================================================== */
function Parcours({ cle }) {
  const def = PARCOURS[cle];
  const cleStockage = `rg:${cle}`;
  const [rep, setRep] = useState(() => lireReponses(cleStockage));
  const [params, setParams] = useSearchParams();
  const retour = useRetour('/recherche');
  const { paysId } = usePays();

  useEffect(() => {
    try { sessionStorage.setItem(cleStockage, JSON.stringify(rep)); } catch { /* navigation privée */ }
  }, [cleStockage, rep]);

  const medecin = Boolean(def.medecin);
  const etapes = def.etapes(rep);
  const demandee = params.get('e');
  let etape = etapes.includes(demandee) ? demandee : etapes[0];
  // Médecins : étape ramenée à une étape possible avec les réponses actuelles.
  if (medecin) {
    const apresListe = ETAPES_RDV_MEDECIN.includes(etape);
    if (etape !== 'ville' && !rep.ville?.ville_id) etape = 'ville';
    else if (cle === 'specialistes' && etape !== 'ville' && etape !== 'spec' && !rep.spec) etape = 'spec';
    else if (['otp', 'envoye'].includes(etape) && !rep.demande?.rdv_id) etape = 'creneau';
    else if (apresListe && !rep.medecin?.medecin_id) etape = 'resultats';
    else if (etape === 'infos' && !rep.creneau) etape = 'creneau';
  }
  const questions = etapes.filter((e) => def.questions.includes(e));
  const estQuestion = questions.includes(etape);

  const aller = (e, { remplacer = false } = {}) => {
    setParams({ e }, { replace: remplacer });
    window.scrollTo(0, 0);
  };

  // Répond à la question en cours puis passe à l'étape suivante (calculée
  // avec la nouvelle réponse : « Téléconsultation » saute la question « Où »).
  const repondre = (maj, { suivant = true } = {}) => {
    const nouvelles = { ...rep, ...maj, page: 0 };
    setRep(nouvelles);
    if (!suivant) return;
    const liste = def.etapes(nouvelles);
    const prochaine = liste[liste.indexOf(etape) + 1];
    if (prochaine) setTimeout(() => aller(prochaine), 160);
  };

  const maj = (m) => setRep((r) => ({ ...r, ...m }));

  let texte;
  if (estQuestion) texte = `Question ${questions.indexOf(etape) + 1} sur ${questions.length}`;
  else texte = etape === 'resultats' ? 'Résultats' : 'Réservation';
  let largeur = Math.round(((etapes.indexOf(etape) + 1) / etapes.length) * 100);

  // Médecins : écrans de la page Médecins mobile, avec leurs noms d'étapes
  // (« lieu » = la question Ville, « liste » = les résultats).
  const specialites = useSpecialitesVille(paysId, medecin ? rep.ville?.ville_id : null);
  if (medecin) {
    const recherche = etapes.slice(0, etapes.indexOf('resultats') + 1);
    const rdv = etapes.filter((e) => e !== 'profil' && ETAPES_RDV_MEDECIN.includes(e));
    if (recherche.includes(etape)) largeur = Math.round(((recherche.indexOf(etape) + 1) / recherche.length) * 100);
    else if (etape === 'profil') { texte = 'Profil'; largeur = 100; } else {
      texte = `Rendez-vous · ${rdv.indexOf(etape) + 1} sur ${rdv.length}`;
      largeur = Math.round(((rdv.indexOf(etape) + 1) / rdv.length) * 100);
    }
  }
  const ALIAS = { lieu: 'ville', liste: 'resultats' };
  const allerMedecin = (e, o) => aller(ALIAS[e] ?? e, o);
  const repMedecin = medecin ? { ...rep, choix: def.choix } : rep;
  const demarrerRdv = (m, origine) => {
    const choisi = resumeMedecinRdv(m);
    maj({ medecin: choisi, origine, type: choisi.visio ? null : 'physique', jour: null, creneau: null, demande: null, erreurCreneau: null });
    // L'étape « Consultation » n'existe qu'avec la nouvelle réponse : adresse posée directement.
    setParams({ e: choisi.visio ? 'type' : 'creneau' });
    window.scrollTo(0, 0);
  };
  const ouvrirProfil = (m) => { maj({ medecin: resumeMedecinRdv(m) }); aller('profil'); };
  const propsMedecin = { rep: repMedecin, maj, aller: allerMedecin, specialites };
  const ecransMedecin = medecin ? {
    resultats: <EcranListe {...propsMedecin} ouvrirProfil={ouvrirProfil} demarrerRdv={demarrerRdv} />,
    profil: <ProfilEtape {...propsMedecin} demarrerRdv={demarrerRdv} />,
    type: <TypeEtape {...propsMedecin} />,
    creneau: <CreneauEtape {...propsMedecin} />,
    infos: <InfosEtape {...propsMedecin} />,
    otp: <OtpEtape {...propsMedecin} />,
    envoye: <EnvoyeEtape {...propsMedecin} />,
  } : {};

  const ecran = ecransMedecin[etape] ?? {
    qui: <QuestionQui rep={rep} repondre={repondre} aller={aller} maj={maj} />,
    type: <QuestionType rep={rep} repondre={repondre} />,
    spec: <QuestionSpecialite rep={rep} repondre={repondre} parcours={cle} />,
    ou: <QuestionOu rep={rep} repondre={repondre} parcours={cle} />,
    ville: <QuestionVille rep={rep} repondre={repondre} parcours={cle} />,
    quand: <QuestionQuand rep={rep} maj={maj} aller={aller} />,
    mode: <QuestionMode rep={rep} repondre={repondre} />,
    examen: <QuestionExamen rep={rep} repondre={repondre} />,
    resultats: <Resultats cle={cle} rep={rep} maj={maj} aller={aller} />,
    infos: <InfosPatient rep={rep} maj={maj} aller={aller} />,
    paiement: <Paiement rep={rep} aller={aller} />,
  }[etape];

  return (
    <div className={medecin ? 'rg mm' : 'rg'}>
      <div className="rg-app">
        <div className="rg-top">
          <button type="button" className="rg-icon-btn" aria-label="Retour" onClick={retour}><i className="fa-solid fa-chevron-left" /></button>
          <div className="rg-prog">
            <div className="rg-prog-lbl"><span>{texte}</span><span>{etape === 'resultats' ? def.libelle : NOMS_ETAPES[etape]}</span></div>
            <div className="rg-bar"><i style={{ width: `${largeur}%` }} /></div>
          </div>
          <Link to="/recherche" className="rg-icon-btn" aria-label="Changer de recherche"><i className="fa-solid fa-xmark" /></Link>
        </div>
        <section className="rg-view" key={etape}>{ecran}</section>
        {estQuestion && (
          <Link to="/home" className="rg-fab" aria-label="Passer et aller au site" title="Passer et aller au site">
            <i className="fa-solid fa-angles-right" />
          </Link>
        )}
      </div>
    </div>
  );
}

/* =====================================================================
 * Questions
 * ===================================================================== */
function QuestionQui({ rep, repondre, aller, maj }) {
  // « Reprendre ma dernière recherche » : réponses du dernier RDV cherché.
  const derniere = rep.spec && rep.jour && rep.heure;
  return (
    <>
      <Illustration nom="qui" />
      <h1 className="rg-q">Pour qui est ce rendez-vous ?</h1>
      <p className="rg-sub">Vous pourrez changer plus tard.</p>
      <div className="rg-choices">
        <Choix icone="fa-user" titre="Pour moi" sous="Avec les infos de mon compte" selectionne={rep.qui === 'moi'} onClick={() => repondre({ qui: 'moi' })} />
        <Choix icone="fa-user-group" teinte="corail" titre="Pour un proche" sous="Enfant, parent, conjoint…" selectionne={rep.qui === 'proche'} onClick={() => repondre({ qui: 'proche' })} />
      </div>
      <div className="rg-spacer" />
      {derniere && (
        <button type="button" className="rg-cta is-ghost" onClick={() => { maj({ qui: rep.qui || 'moi', page: 0 }); aller('resultats'); }}>
          <i className="fa-solid fa-clock-rotate-left" /> Reprendre ma dernière recherche
        </button>
      )}
    </>
  );
}

function QuestionType({ rep, repondre }) {
  return (
    <>
      <Illustration nom="type" />
      <h1 className="rg-q">Comment voulez-vous consulter ?</h1>
      <p className="rg-sub">La téléconsultation se fait en vidéo, avec un médecin que vous avez déjà vu au cabinet.</p>
      <div className="rg-choices">
        <Choix icone="fa-house-medical" titre="Au cabinet" sous="Je me déplace chez le médecin" selectionne={rep.type === 'physique'} onClick={() => repondre({ type: 'physique' })} />
        <Choix icone="fa-video" teinte="violet" titre="Téléconsultation" sous="En vidéo, sans me déplacer" selectionne={rep.type === 'teleconsultation'} onClick={() => repondre({ type: 'teleconsultation' })} />
      </div>
    </>
  );
}

function QuestionMode({ rep, repondre }) {
  return (
    <>
      <Illustration nom="type" />
      <h1 className="rg-q">Comment voulez-vous consulter ?</h1>
      <p className="rg-sub">On affiche les médecins qui proposent ce mode.</p>
      <div className="rg-choices">
        <Choix icone="fa-house-medical" titre="Au cabinet" sous="Je me déplace chez le médecin" selectionne={rep.mode === 'physique'} onClick={() => repondre({ mode: 'physique' })} />
        <Choix icone="fa-video" teinte="violet" titre="Téléconsultation" sous="En vidéo, sans me déplacer" selectionne={rep.mode === 'teleconsultation'} onClick={() => repondre({ mode: 'teleconsultation' })} />
        <Choix icone="fa-table-cells-large" teinte="ambre" titre="Peu importe" sous="Voir tous les médecins" selectionne={rep.mode === 'tous'} onClick={() => repondre({ mode: 'tous' })} />
      </div>
    </>
  );
}

function QuestionSpecialite({ rep, repondre, parcours }) {
  const { paysId } = usePays();
  // Parcours « Médecins spécialistes » : la médecine générale est écartée.
  const specialistes = parcours === 'specialistes';
  const [reponse, setReponse] = useState(null);
  const [filtre, setFiltre] = useState('');
  useEffect(() => {
    let annule = false;
    // Nombre de médecins activés par spécialité (pays détecté), 0 compris.
    specialitesDuPays(paysId)
      .then((l) => { if (!annule) setReponse(l); })
      .catch(() => { if (!annule) setReponse([]); });
    return () => { annule = true; };
  }, [paysId]);
  const specialites = useMemo(
    () => (reponse && specialistes ? reponse.filter((s) => !GENERALISTE.test(s.nom || '')) : reponse),
    [reponse, specialistes],
  );
  const total = useMemo(
    () => (specialites || []).reduce((n, s) => n + (Number(s.nombre_medecins) || 0), 0),
    [specialites],
  );

  // Liste triée par le serveur : la spécialité qui a le plus de médecins
  // d'abord. Sans saisie : les 9 premières ; avec saisie : toutes celles qui
  // correspondent, dans le même ordre.
  const affichees = useMemo(() => {
    const liste = specialites || [];
    const f = filtre.trim().toLowerCase();
    if (f) return liste.filter((s) => s.nom?.toLowerCase().includes(f)).slice(0, 18);
    return liste.slice(0, 9);
  }, [specialites, filtre]);

  return (
    <>
      {specialistes ? (
        <>
          <h1 className="rg-q">Quelle spécialité ?</h1>
          <p className="rg-sub">Médecins spécialistes{rep.ville?.nom ? ` à ${rep.ville.nom}` : ''}. La spécialité qui compte le plus de médecins d&apos;abord.</p>
        </>
      ) : (
        <>
          <h1 className="rg-q">Quel médecin cherchez-vous ?</h1>
          <p className="rg-sub">Choisissez une spécialité, ou tapez son nom.</p>
        </>
      )}
      <label className="rg-search"><i className="fa-solid fa-magnifying-glass" /><input placeholder="Ex. : pédiatre, dentiste, cardiologue…" value={filtre} onChange={(e) => setFiltre(e.target.value)} /></label>
      {/* Au-dessus de la grille : toutes les spécialités confondues. */}
      <button type="button" className={`rg-tous ${rep.spec && rep.spec.id === null ? 'is-sel' : ''}`} onClick={() => repondre({ spec: { id: null, nom: 'Toutes spécialités' } })}>
        <span>Toutes les spécialités</span>
        {specialites !== null && <PastilleMedecins nombre={total} compact />}
        <i className="fa-solid fa-chevron-right" />
      </button>
      {specialites === null ? <p className="rg-muted">Chargement des spécialités…</p> : (
        <div className="rg-grid3">
          {affichees.map((s) => {
            const [, icone, teinte] = iconeSpecialite(s.nom);
            return (
              <button type="button" key={s.specialite_id} className={`rg-tile ${rep.spec?.id === s.specialite_id ? 'is-sel' : ''}`}
                onClick={() => repondre({ spec: { id: s.specialite_id, nom: s.nom } })}>
                <span className={`rg-ic rg-t-${teinte}`}><i className={`fa-solid ${icone}`} /></span>{s.nom}
                <PastilleMedecins nombre={s.nombre_medecins} compact />
              </button>
            );
          })}
          {!affichees.length && <p className="rg-muted" style={{ gridColumn: '1 / -1' }}>Aucune spécialité ne correspond.</p>}
        </div>
      )}
    </>
  );
}

function QuestionOu({ rep, repondre, parcours }) {
  const { villes: villesPays, pays, paysId } = usePays();
  // Parcours médecin : villes avec leur nombre de médecins (de la spécialité
  // choisie, s'il y en a une), la plus fournie d'abord. Repli : villes du pays.
  const compter = parcours === 'rdv' || parcours === 'medecins';
  const specId = rep.spec?.id || undefined;
  // Réponse rangée avec sa clé (pays + spécialité) : une réponse d'une
  // autre combinaison n'est jamais affichée.
  const cleVilles = compter && paysId ? `${paysId}|${specId ?? ''}` : null;
  const [reponseVilles, setReponseVilles] = useState({ cle: null, villes: null });
  useEffect(() => {
    if (!cleVilles) return undefined;
    let annule = false;
    listerVilles(paysId, { avecNombreMedecins: true, specialiteId: specId })
      .then((d) => { if (!annule) setReponseVilles({ cle: cleVilles, villes: d.villes || [] }); })
      .catch(() => { if (!annule) setReponseVilles({ cle: cleVilles, villes: null }); });
    return () => { annule = true; };
  }, [cleVilles, paysId, specId]);
  const villesComptees = reponseVilles.cle === cleVilles ? reponseVilles.villes : null;
  const villes = villesComptees ?? villesPays;
  const { position, loading, error, demanderPosition } = useGeolocation();
  // « Autour de moi » demandé : dès que la position arrive, on répond.
  const demande = useRef(false);
  const [filtre, setFiltre] = useState('');

  useEffect(() => {
    if (demande.current && position) {
      demande.current = false;
      repondre({ ou: { mode: 'gps', lat: position.latitude, lng: position.longitude, libelle: 'Autour de moi' } });
    }
  }, [position, repondre]);

  const liste = useMemo(() => {
    const f = filtre.trim().toLowerCase();
    return (villes || []).filter((v) => !f || v.nom?.toLowerCase().includes(f)).slice(0, f ? 12 : 6);
  }, [villes, filtre]);

  const quoi = { rdv: 'les médecins', medecins: 'les médecins', centres: 'les établissements', pharmacies: 'les pharmacies', labos: 'les laboratoires' }[parcours];
  return (
    <>
      <Illustration nom="ou" />
      <h1 className="rg-q">Où cherchez-vous ?</h1>
      <p className="rg-sub">On vous propose {quoi} les plus proches.</p>
      <button type="button" className={`rg-choice ${rep.ou?.mode === 'gps' ? 'is-sel' : ''}`} style={{ borderColor: 'var(--rg-g3)', background: 'var(--rg-g0)' }}
        onClick={() => { demande.current = true; if (position) repondre({ ou: { mode: 'gps', lat: position.latitude, lng: position.longitude, libelle: 'Autour de moi' } }); else demanderPosition(); }} disabled={loading}>
        <span className="rg-ic rg-t-plein"><i className={`fa-solid ${loading ? 'fa-spinner fa-spin' : 'fa-location-crosshairs'}`} /></span>
        <span><b>Autour de moi</b><small>{loading ? 'Localisation en cours…' : 'Utiliser ma position'}</small></span>
        <i className="fa-solid fa-chevron-right rg-chev" />
      </button>
      {error && !loading && <div className="rg-note-err">{error}</div>}
      <div className="rg-lbl">Ou choisir une ville{pays?.nom ? ` (${pays.nom})` : ''}</div>
      {(villes || []).length > 6 && (
        <label className="rg-search"><i className="fa-solid fa-magnifying-glass" /><input placeholder="Rechercher une ville" value={filtre} onChange={(e) => setFiltre(e.target.value)} /></label>
      )}
      <div className="rg-choices">
        {liste.map((v) => (
          <Choix key={v.ville_id} petit icone="fa-location-dot" teinte="gris" titre={v.nom} selectionne={rep.ou?.ville_id === v.ville_id}
            nombre={villesComptees ? v.nombre_medecins : undefined}
            onClick={() => repondre({ ou: { mode: 'ville', ville_id: v.ville_id, libelle: v.nom } })} />
        ))}
        {!liste.length && <p className="rg-muted">{pays ? 'Aucune ville trouvée.' : 'Pays non détecté : utilisez « Autour de moi ».'}</p>}
      </div>
    </>
  );
}

function QuestionQuand({ rep, maj, aller }) {
  const jours = useMemo(() => Array.from({ length: 14 }, (_, i) => {
    const d = new Date(); d.setDate(d.getDate() + i);
    const court = i === 0 ? 'Auj.' : i === 1 ? 'Demain' : new Intl.DateTimeFormat('fr-FR', { weekday: 'short' }).format(d);
    return { iso: isoJour(d), court, num: d.getDate() };
  }), []);
  const moment = MOMENTS.find((m) => m.id === (rep.moment || 'matin'));
  const maintenant = new Date();
  const estAujourdhui = rep.jour === isoJour(maintenant);
  const passee = (h) => estAujourdhui && h <= `${pad(maintenant.getHours())}:${pad(maintenant.getMinutes())}`;

  return (
    <>
      <h1 className="rg-q">Quand êtes-vous disponible ?</h1>
      <p className="rg-sub">On vous montrera seulement les médecins libres à ce moment-là.</p>
      <div className="rg-lbl" style={{ marginTop: 4 }}>Jour</div>
      <div className="rg-chips">
        {jours.map((j) => (
          <button type="button" key={j.iso} className={`rg-day ${rep.jour === j.iso ? 'is-sel' : ''}`} onClick={() => maj({ jour: j.iso, heure: passee(rep.heure) ? null : rep.heure })}>
            <small>{j.court}</small><b>{j.num}</b>
          </button>
        ))}
      </div>
      <div className="rg-lbl">Moment</div>
      <div className="rg-seg">
        {MOMENTS.map((m) => (
          <button type="button" key={m.id} className={moment.id === m.id ? 'is-sel' : ''} onClick={() => maj({ moment: m.id, heure: null })}>
            <i className={`fa-solid ${m.icone}`} />{m.libelle}
          </button>
        ))}
      </div>
      <div className="rg-lbl">Heure</div>
      <div className="rg-hours">
        {moment.heures.map((h) => (
          <button type="button" key={h} className={`rg-hour ${rep.heure === h ? 'is-sel' : ''}`} disabled={passee(h)} onClick={() => maj({ heure: h })}>{h}</button>
        ))}
      </div>
      <div className="rg-spacer" />
      <button type="button" className="rg-cta" disabled={!rep.jour || !rep.heure} onClick={() => { maj({ page: 0 }); aller('resultats'); }}>
        <i className="fa-solid fa-magnifying-glass" /> Voir les médecins disponibles
      </button>
    </>
  );
}

// Annuaire : « Dans quelle ville ? ». La ville est détectée automatiquement
// à partir de la position (GET /referentiels/villes/detecter), comme le pays ;
// les autres villes du pays restent proposées (médecins : avec leur nombre).
function QuestionVille({ rep, repondre, parcours }) {
  const def = PARCOURS[parcours];
  const { villes: villesPays, pays, paysId } = usePays();
  const [filtre, setFiltre] = useState('');

  // ---- détection de la ville ----
  const [detection, setDetection] = useState({ etat: 'en_cours', ville: null });
  const [essai, setEssai] = useState(0);
  useEffect(() => {
    let annule = false;
    detecterVilleUtilisateur({ forcer: essai > 0 }).then((v) => {
      if (!annule) setDetection(v ? { etat: 'ok', ville: v } : { etat: 'ko', ville: null });
    });
    return () => { annule = true; };
  }, [essai]);
  // Ville d'un autre pays que celui choisi : ignorée.
  const detectee = detection.etat === 'ok' && (!paysId || detection.ville.pays_id === paysId) ? detection.ville : null;
  const etatDetection = detection.etat === 'ok' && !detectee ? 'ko' : detection.etat;
  const reessayer = () => { setDetection({ etat: 'en_cours', ville: null }); setEssai((e) => e + 1); };

  // ---- villes avec leur nombre de médecins (généralistes / spécialistes) ----
  const medecins = parcours === 'generalistes' || parcours === 'specialistes';
  const cleVilles = medecins && paysId ? `${paysId}|${parcours}` : null;
  const [reponseVilles, setReponseVilles] = useState({ cle: null, villes: null });
  useEffect(() => {
    if (!cleVilles) return undefined;
    let annule = false;
    idGeneraliste(paysId)
      .then((gen) => {
        if (parcours === 'generalistes' && !gen) return { villes: null };
        return listerVilles(paysId, {
          avecNombreMedecins: true,
          ...(parcours === 'generalistes' ? { specialiteId: gen } : { exclureSpecialiteId: gen || undefined }),
        });
      })
      .then((d) => { if (!annule) setReponseVilles({ cle: cleVilles, villes: d.villes || null }); })
      .catch(() => { if (!annule) setReponseVilles({ cle: cleVilles, villes: null }); });
    return () => { annule = true; };
  }, [cleVilles, paysId, parcours]);
  const villesComptees = reponseVilles.cle === cleVilles ? reponseVilles.villes : null;
  const villes = useMemo(() => villesComptees ?? villesPays ?? [], [villesComptees, villesPays]);
  const nombre = (v) => (villesComptees ? Number(villesComptees.find((x) => x.ville_id === v.ville_id)?.nombre_medecins) || 0 : undefined);

  const choisir = (v) => repondre({ ville: resumeVille({ ...v, pays_id: v.pays_id ?? paysId }) });
  // Détection impossible : pays + ville au choix dans le pop-up (comme la page Médecins).
  const [modale, setModale] = useState(false);

  const liste = useMemo(() => {
    const f = filtre.trim().toLowerCase();
    return villes
      .filter((v) => (!f || v.nom?.toLowerCase().includes(f)) && (f || v.ville_id !== detectee?.ville_id))
      .slice(0, f ? 12 : 8);
  }, [villes, filtre, detectee]);

  const quoi = def.unite[1];
  return (
    <>
      <Illustration nom="ou" />
      <h1 className="rg-q">Dans quelle ville ?</h1>
      <p className="rg-sub">
        {etatDetection === 'ko'
          ? `Position indisponible : choisissez la ville où chercher les ${quoi}.`
          : `Votre ville est détectée automatiquement, comme votre pays. On vous montre les ${quoi} de cette ville.`}
      </p>
      {etatDetection === 'en_cours' && (
        <div className="rg-choice rg-detect" aria-live="polite">
          <span className="rg-ic rg-t-plein"><i className="fa-solid fa-spinner fa-spin" /></span>
          <span><b>Détection de votre ville…</b><small>À partir de votre position</small></span>
        </div>
      )}
      {etatDetection === 'ok' && (
        <Choix className="rg-detect" icone="fa-location-crosshairs" teinte="plein" titre={detectee.nom}
          sous={`Ville détectée${pays?.nom ? ` · ${pays.nom}` : ''}`} selectionne={rep.ville?.ville_id === detectee.ville_id}
          nombre={nombre(detectee)} onClick={() => choisir(detectee)} />
      )}
      {etatDetection === 'ko' && (
        <>
          <button type="button" className="rg-choice rg-detect is-ko" onClick={reessayer}>
            <span className="rg-ic"><i className="fa-solid fa-location-crosshairs" /></span>
            <span><b>Ville non détectée</b><small>{pays?.nom ? `Pays détecté : ${pays.nom} · ` : ''}toucher pour réessayer</small></span>
          </button>
          <button type="button" className="rg-cta rg-choix-manuel" onClick={() => setModale(true)}>
            <i className="fa-solid fa-earth-africa" /> Choisir mon pays et ma ville
          </button>
        </>
      )}
      {modale && (
        <ModaleLieu ville={rep.ville} compterMedecins={medecins}
          onFermer={() => setModale(false)}
          onValider={(v) => { setModale(false); if (v) repondre({ ville: v }); }} />
      )}
      <div className="rg-lbl">Ou choisir une autre ville{pays?.nom ? ` (${pays.nom})` : ''}</div>
      <label className="rg-search"><i className="fa-solid fa-magnifying-glass" /><input placeholder="Rechercher une ville" value={filtre} onChange={(e) => setFiltre(e.target.value)} /></label>
      <div className="rg-choices">
        {liste.map((v) => (
          <Choix key={v.ville_id} petit icone="fa-location-dot" teinte="gris" titre={v.nom} selectionne={rep.ville?.ville_id === v.ville_id}
            nombre={nombre(v)} onClick={() => choisir(v)} />
        ))}
        {!liste.length && <p className="rg-muted">{pays ? 'Aucune ville trouvée.' : 'Pays non détecté.'}</p>}
      </div>
    </>
  );
}

function QuestionExamen({ rep, repondre }) {
  const [saisie, setSaisie] = useState('');
  const f = saisie.trim().toLowerCase();
  const liste = EXAMENS.filter((e) => !f || (e.libelle || e.terme).toLowerCase().includes(f));
  return (
    <>
      <h1 className="rg-q">Quel examen devez-vous faire ?</h1>
      <p className="rg-sub">On affiche les laboratoires qui le proposent.</p>
      <form className="rg-search" onSubmit={(e) => { e.preventDefault(); if (saisie.trim()) repondre({ examen: { terme: saisie.trim(), libelle: saisie.trim() } }); }}>
        <i className="fa-solid fa-magnifying-glass" />
        <input placeholder="Ex. : NFS, glycémie, paludisme…" value={saisie} onChange={(e) => setSaisie(e.target.value)} enterKeyHint="search" />
        {saisie.trim() && <button type="submit" className="rg-btn-sm is-ghost">Chercher</button>}
      </form>
      <div className="rg-grid3">
        {liste.map((e) => (
          <button type="button" key={e.terme} className={`rg-tile ${rep.examen?.terme === e.terme ? 'is-sel' : ''}`} onClick={() => repondre({ examen: { terme: e.terme, libelle: e.libelle || e.terme } })}>
            <span className={`rg-ic rg-t-${e.teinte}`}><i className={`fa-solid ${e.icone}`} /></span>{e.libelle || e.terme}
          </button>
        ))}
      </div>
      <button type="button" className="rg-link" style={{ marginTop: 6 }} onClick={() => repondre({ examen: { terme: null, libelle: 'Tous les examens' } })}>
        Je ne sais pas encore, voir les laboratoires
      </button>
    </>
  );
}

/* =====================================================================
 * Résultats
 * ===================================================================== */
// Filtres de lieu communs : position (lat/lng) ou ville.
function filtresLieu(ou, { cleVille = 'ville_id' } = {}) {
  if (ou?.mode === 'gps') return { lat: ou.lat, lng: ou.lng, rayon_km: RAYON_KM };
  if (ou?.mode === 'ville') return { [cleVille]: ou.ville_id };
  return {};
}

async function chercher(cle, rep, paysId) {
  const teleOnly = (cle === 'rdv' && rep.type === 'teleconsultation') || (cle === 'medecins' && rep.mode === 'teleconsultation');
  if (cle === 'rdv' || cle === 'medecins') {
    const filtres = {
      specialite_id: rep.spec?.id || undefined,
      ...(teleOnly ? { pays_exercice_id: paysId || undefined } : filtresLieu(rep.ou, { cleVille: 'ville_exercice_id' })),
      ...(cle === 'rdv' && rep.jour && rep.heure ? { creneau_date: rep.jour, creneau_de: rep.heure, creneau_a: plus30(rep.heure) } : {}),
    };
    if (rep.ou?.mode !== 'gps' && !filtres.ville_exercice_id && paysId) filtres.pays_exercice_id = paysId;
    const liste = (await listerMedecins(filtres)) || [];
    return teleOnly ? liste.filter((m) => m.teleconsultation_activee) : liste;
  }
  if (cle === 'labos') {
    const lieu = filtresLieu(rep.ou);
    return listerLaboratoires({ pays_id: lieu.lat ? undefined : paysId || undefined, ...lieu, examen: rep.examen?.terme || undefined });
  }
  if (PARCOURS[cle]?.annuaire) return chercherAvecRepli(cle, rep, paysId);
  return [];
}

// Annuaire : fiches d'un lieu, `lieu` = { ville_id } ou { arrondissement_id }.
async function chercherAnnuaire(cle, rep, paysId, lieu) {
  const pays = paysId || undefined;
  if (cle === 'generalistes' || cle === 'specialistes') {
    const gen = await idGeneraliste(paysId);
    if (cle === 'generalistes' && !gen) return [];
    const filtres = {
      pays_exercice_id: pays,
      ...(lieu.ville_id ? { ville_exercice_id: lieu.ville_id } : { arrondissement_id: lieu.arrondissement_id }),
    };
    if (cle === 'generalistes') filtres.specialite_id = gen;
    else if (rep.spec?.id) filtres.specialite_id = rep.spec.id;
    else if (gen) filtres.exclure_specialite_id = gen;
    return (await listerMedecins(filtres)) || [];
  }
  if (cle === 'pharmacies') {
    // Les pharmacies de garde (tour en cours) passent en premier.
    const [data, gardes] = await Promise.all([
      listerPharmacies({ pays_id: pays, ...lieu }),
      listerGardesPharmacie({ ville_id: lieu.ville_id, date: new Date().toISOString() }).catch(() => ({ gardes: [] })),
    ]);
    const ids = new Set((gardes?.gardes || []).map((g) => g.pharmacie_id));
    return (data?.pharmacies || [])
      .map((p) => ({ ...p, _garde: ids.has(p.pharmacie_id) }))
      .sort((a, b) => Number(b._garde) - Number(a._garde));
  }
  if (cle === 'centres') {
    const liste = await listerCentresSante({ pays_id: pays, ...lieu });
    return (liste || []).filter((c) => c.type_structure !== 'laboratoire');
  }
  const data = await listerServicesAssurance({ pays_id: pays, type_acteur: PARCOURS[cle].typeActeur, ...lieu });
  return data?.services_assurance || [];
}

// Ville choisie d'abord ; si elle n'a aucune fiche, celles des AUTRES villes
// du même arrondissement (repli), rangées par ville.
async function chercherAvecRepli(cle, rep, paysId) {
  const ville = rep.ville;
  if (!ville?.ville_id) return { liste: [], repli: false };
  const liste = await chercherAnnuaire(cle, rep, paysId, { ville_id: ville.ville_id });
  if (liste.length || !ville.arrondissement_id) return { liste, repli: false };
  const voisines = (await chercherAnnuaire(cle, rep, paysId, { arrondissement_id: ville.arrondissement_id }))
    .filter((x) => idVilleDe(x) !== ville.ville_id)
    .sort((a, b) => nomVilleDe(a).localeCompare(nomVilleDe(b), 'fr'));
  return { liste: voisines, repli: voisines.length > 0 };
}

function Resultats({ cle, rep, maj, aller }) {
  const { paysId } = usePays();
  const navigate = useNavigate();
  const def = PARCOURS[cle];
  const signature = JSON.stringify([cle, paysId, rep.spec, rep.ou, rep.ville, rep.type, rep.mode, rep.jour, rep.heure, rep.examen]);
  // Résultat de la dernière recherche terminée ; « en cours » tant qu'il ne
  // correspond pas aux réponses actuelles.
  const [etat, setEtat] = useState({ signature: null, liste: [], repli: false, erreur: null });

  useEffect(() => {
    let annule = false;
    chercher(cle, rep, paysId)
      .then((r) => {
        // Annuaire : { liste, repli } ; autres parcours : la liste seule.
        const { liste: l, repli: r2 } = Array.isArray(r) || !r ? { liste: r || [], repli: false } : r;
        if (!annule) setEtat({ signature, liste: l, repli: r2, erreur: null });
      })
      .catch((err) => { if (!annule) setEtat({ signature, liste: [], repli: false, erreur: err?.message || 'La recherche a échoué. Réessayez.' }); });
    return () => { annule = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- relance quand les réponses utiles changent
  }, [signature]);

  // Annuaires (et laboratoires) : barre de recherche + liste, sans rappel du
  // lieu (choisi avant). Filtre sur le nom, la ville et l'adresse.
  const simple = Boolean(def.annuaire) || cle === 'labos';
  const [filtre, setFiltre] = useState('');
  const chargement = etat.signature !== signature;
  const liste = useMemo(() => (chargement ? [] : etat.liste), [chargement, etat.liste]);
  const repli = !chargement && etat.repli;
  const erreur = chargement ? null : etat.erreur;
  const terme = sansAccents(filtre.trim());
  const filtres = useMemo(
    () => (terme ? liste.filter((x) => sansAccents(`${x.nom ?? nomMedecin(x)} ${nomVilleDe(x)} ${x.adresse ?? ''}`).includes(terme)) : liste),
    [liste, terme],
  );
  const pages = Math.max(1, Math.ceil(filtres.length / PAR_PAGE));
  const page = Math.min(rep.page || 0, pages - 1);
  const visibles = filtres.slice(page * PAR_PAGE, page * PAR_PAGE + PAR_PAGE);
  const n = liste.length;
  const chercherTexte = (t) => { setFiltre(t); if (rep.page) maj({ page: 0 }); };

  const nomVilleChoisie = rep.ville?.nom || '';
  const titres = {
    rdv: `${n} médecin${n > 1 ? 's' : ''} disponible${n > 1 ? 's' : ''}`,
    medecins: `${n} médecin${n > 1 ? 's' : ''}`,
    labos: `${n} laboratoire${n > 1 ? 's' : ''}`,
  };
  // Annuaire : « 3 pharmacies à Yaoundé », ou « près de » en repli.
  const titre = def.annuaire ? `${n} ${accorder(n, def.unite)} ${repli ? 'près de' : 'à'} ${nomVilleChoisie}` : titres[cle];

  const lieuPuce = rep.ou ? ['fa-location-dot', rep.ou.libelle, 'ou'] : null;
  // [icône, texte, étape à rouvrir] ; étape null : retour à la liste des professionnels.
  const puces = def.annuaire
    ? [[def.icone, def.libelle, null], ['fa-location-dot', nomVilleChoisie || 'Ville', 'ville'],
      cle === 'specialistes' ? ['fa-stethoscope', rep.spec?.nom || 'Toutes spécialités', 'spec'] : null].filter(Boolean)
    : {
      rdv: [['fa-user', rep.qui === 'proche' ? 'Pour un proche' : 'Pour moi', 'qui'],
        [rep.type === 'teleconsultation' ? 'fa-video' : 'fa-house-medical', rep.type === 'teleconsultation' ? 'Téléconsultation' : 'Au cabinet', 'type'],
        ['fa-stethoscope', rep.spec?.nom || 'Toutes spécialités', 'spec'], rep.type === 'teleconsultation' ? null : lieuPuce,
        ['fa-calendar', `${libelleJour(rep.jour)} · ${rep.heure || ''}`, 'quand']],
      medecins: [['fa-stethoscope', rep.spec?.nom || 'Toutes spécialités', 'spec'],
        [rep.mode === 'teleconsultation' ? 'fa-video' : 'fa-house-medical', { physique: 'Au cabinet', teleconsultation: 'Téléconsultation' }[rep.mode] || 'Peu importe', 'mode'],
        rep.mode === 'teleconsultation' ? null : lieuPuce],
      labos: [['fa-flask', rep.examen?.libelle || 'Tous les examens', 'examen'], lieuPuce],
    }[cle].filter(Boolean);

  // Question à élargir quand rien ne correspond.
  const aElargir = { rdv: 'quand', medecins: 'spec', labos: 'examen' }[cle] ?? 'ville';
  // Repli : villes dont viennent les fiches affichées.
  const villesRepli = repli ? [...new Set(liste.map(nomVilleDe).filter(Boolean))] : [];

  let messageVide = 'Aucun résultat avec ces critères.';
  if (cle === 'rdv') messageVide = 'Aucun médecin n\'est libre à ce moment-là.';
  else if (def.annuaire) {
    messageVide = rep.ville?.arrondissement_id
      ? `Aucun professionnel à ${nomVilleChoisie} ni dans les villes du même arrondissement.`
      : `Aucun professionnel à ${nomVilleChoisie} pour le moment.`;
  }
  let libelleElargir = 'Élargir la recherche';
  if (cle === 'rdv') libelleElargir = 'Choisir une autre heure';
  else if (def.annuaire) libelleElargir = 'Choisir une autre ville';

  return (
    <>
      <h1 className="rg-q is-sm">{chargement ? 'Recherche en cours…' : titre}</h1>
      {simple ? (
        <label className="rg-search mm-search-big">
          <i className="fa-solid fa-magnifying-glass" />
          <input type="search" placeholder="Rechercher par nom ou par ville…" aria-label="Rechercher dans la liste"
            value={filtre} onChange={(e) => chercherTexte(e.target.value)} enterKeyHint="search" />
          {filtre && <button type="button" className="mm-search-x" aria-label="Effacer la recherche" onClick={() => chercherTexte('')}><i className="fa-solid fa-xmark" /></button>}
        </label>
      ) : (
        <>
          <p className="rg-sub" style={{ marginBottom: 10 }}>Touchez une puce pour la modifier.</p>
          <div className="rg-summary">
            {puces.map(([icone, texte, etape]) => (
              <button type="button" key={etape ?? 'liste'} onClick={() => (etape ? aller(etape) : navigate('/recherche'))}>
                <i className={`fa-solid ${icone}`} /><span>{texte}</span>
              </button>
            ))}
          </div>
        </>
      )}

      {repli && (
        <div className="rg-repli" role="status">
          <i className="fa-solid fa-circle-info" />
          <span>
            <b>Aucun professionnel à {nomVilleChoisie} pour le moment.</b>
            Voici ceux des villes du même arrondissement : {villesRepli.join(', ')}.
          </span>
        </div>
      )}
      {erreur && <div className="rg-note-err">{erreur}</div>}
      {chargement ? <Squelettes /> : (
        <>
          {!n && !erreur && (
            <div className="rg-noresult">
              {messageVide}
              <button type="button" className="rg-cta is-ghost" onClick={() => aller(aElargir)}>{libelleElargir}</button>
            </div>
          )}
          {n > 0 && !filtres.length && (
            <div className="rg-noresult">
              Aucun résultat pour « {filtre.trim()} ».
              <button type="button" className="rg-cta is-ghost" onClick={() => chercherTexte('')}>Effacer la recherche</button>
            </div>
          )}
          {visibles.map((item) => (
            <Carte key={item.medecin_id || item.pharmacie_id || item.structure_id || item.laboratoire_id || item.service_assurance_id}
              cle={cle} item={item} rep={rep} maj={maj} aller={aller} repli={repli} />
          ))}
          {pages > 1 && (
            <div className="rg-pager">
              <button type="button" disabled={page === 0} onClick={() => { maj({ page: page - 1 }); window.scrollTo(0, 0); }} aria-label="Page précédente"><i className="fa-solid fa-chevron-left" /></button>
              {Array.from({ length: pages }, (_, p) => (
                <button type="button" key={p} className={p === page ? 'is-sel' : ''} onClick={() => { maj({ page: p }); window.scrollTo(0, 0); }}>{p + 1}</button>
              ))}
              <button type="button" disabled={page === pages - 1} onClick={() => { maj({ page: page + 1 }); window.scrollTo(0, 0); }} aria-label="Page suivante"><i className="fa-solid fa-chevron-right" /></button>
            </div>
          )}
        </>
      )}

      {cle === 'rdv' && !chargement && (
        <div className="rg-empty">
          <span className="rg-ic rg-t-vert"><i className="fa-solid fa-paper-plane" /></span>
          <p><b>Aucun ne vous convient ?</b>Les médecins libres à cette heure vous répondront.</p>
          <Link to="/demande-rapide" className="rg-btn-sm is-ghost" style={{ marginLeft: 'auto' }}>Diffuser</Link>
        </div>
      )}
    </>
  );
}

function Carte({ cle, item, rep, maj, aller, repli }) {
  const annuaire = Boolean(PARCOURS[cle].annuaire);
  const medecin = ['rdv', 'medecins', 'generalistes', 'specialistes'].includes(cle);
  const voir = (to) => <Link to={to} className="rg-btn-sm">{medecin ? 'Voir le profil' : 'Voir la fiche'}<i className="fa-solid fa-arrow-right" /></Link>;
  const distance = item.distance_km != null ? <span><i className="fa-solid fa-location-dot" />{Number(item.distance_km).toLocaleString('fr-FR')} km</span> : null;
  const note = Number(item.nombre_avis) > 0 || (item.note_moyenne && cle === 'labos')
    ? <span><i className="fa-solid fa-star" /><b>{Number(item.note_moyenne).toLocaleString('fr-FR', { maximumFractionDigits: 1 })}</b>{item.nombre_avis ? ` (${item.nombre_avis})` : ''}</span>
    : null;
  // Annuaire : la ville du professionnel figure toujours sur la carte
  // (indispensable quand la liste montre les villes du même arrondissement).
  const ville = nomVilleDe(item);
  const puceVille = annuaire && ville ? <span className="rg-ville"><i className="fa-solid fa-location-dot" />{ville}</span> : null;

  if (medecin) {
    const m = item;
    const specFiltree = cle !== 'generalistes' && rep.spec?.id;
    const tele = (cle === 'rdv' && rep.type === 'teleconsultation') || (cle === 'medecins' && rep.mode === 'teleconsultation');
    return (
      <div className="rg-card">
        <Link to={`/profil/${m.medecin_id}`} className="rg-card-h">
          <Photo url={m.photo_url} taille={52} icone="fa-user" />
          <div style={{ minWidth: 0 }}>
            <b>{nomMedecin(m)}</b>
            {!specFiltree && m.specialite?.nom && <small>{m.specialite.nom}</small>}
            <div className="rg-meta">
              {note}
              {annuaire ? <>{puceVille}{distance}</>
                : tele ? <span><i className="fa-solid fa-video" />Vidéo</span> : distance || (m.ville_exercice?.nom && <span><i className="fa-solid fa-location-dot" />{m.ville_exercice.nom}</span>)}
              {cle !== 'rdv' && !tele && m.teleconsultation_activee && <span><i className="fa-solid fa-video" />Vidéo possible</span>}
            </div>
          </div>
        </Link>
        <div className="rg-card-f">
          {aUnTarif(m.tarif_indicatif)
            ? <span><span className="rg-price-lbl">Consultation :</span><span className="rg-price">{montant(m.tarif_indicatif)}</span></span>
            : <span className="rg-adr">Tarif communiqué par le médecin</span>}
          {cle === 'rdv'
            ? <button type="button" className="rg-btn-sm" onClick={() => { maj({ medecin: resumeMedecin(m), demande: null }); aller('infos'); }}>Réserver<i className="fa-solid fa-arrow-right" /></button>
            : voir(`/profil/${m.medecin_id}`)}
        </div>
      </div>
    );
  }

  const conf = {
    pharmacies: { id: item.pharmacie_id, to: `/pharmacie/${item.pharmacie_id}`, icone: 'fa-prescription-bottle-medical' },
    centres: { id: item.structure_id, to: `/structure-sante/${item.structure_id}`, icone: 'fa-hospital' },
    labos: { id: item.laboratoire_id, to: `/laboratoires/${item.laboratoire_id}`, icone: 'fa-flask' },
    compagnies: { id: item.service_assurance_id, to: `/assurances/${item.service_assurance_id}`, icone: 'fa-shield-heart' },
    courtiers: { id: item.service_assurance_id, to: `/assurances/${item.service_assurance_id}`, icone: 'fa-handshake' },
    agents: { id: item.service_assurance_id, to: `/assurances/${item.service_assurance_id}`, icone: 'fa-user-tie' },
  }[cle];
  const typeCentre = cle === 'centres' ? TYPES_STRUCTURE.find((t) => t.valeur === item.type_structure)?.libelle : null;
  // Pied de carte : « adresse, ville » ; la ville seule en repli.
  const adresse = annuaire
    ? (repli || !item.adresse ? ville : `${item.adresse}, ${ville}`)
    : nomVille(item) || item.adresse || '';
  return (
    <div className="rg-card">
      <Link to={conf.to} className="rg-card-h">
        <Photo url={item.image_url} taille={cle === 'pharmacies' ? 60 : 52} icone={conf.icone} />
        <div style={{ minWidth: 0 }}>
          <b>{item.nom}</b>
          {typeCentre && <small>{typeCentre}</small>}
          <div className="rg-meta">{note}{puceVille}{distance}{cle === 'labos' && item.nb_examens ? <span><i className="fa-solid fa-vial" />{item.nb_examens} examens</span> : null}</div>
          {cle === 'pharmacies' && item._garde && <div className="rg-tags"><span className="rg-tag is-warn"><i className="fa-solid fa-moon" />De garde</span></div>}
          {cle === 'labos' && rep.examen?.terme && <div className="rg-tags"><span className="rg-tag is-ok"><i className="fa-solid fa-check" />{rep.examen.libelle}</span></div>}
        </div>
      </Link>
      <div className="rg-card-f">
        <span className="rg-adr">{adresse}</span>
        {voir(conf.to)}
      </div>
    </div>
  );
}

// Ce qu'on garde du médecin choisi (sessionStorage) : le strict nécessaire à la réservation.
function resumeMedecin(m) {
  return {
    medecin_id: m.medecin_id,
    nom: nomMedecin(m),
    specialite: m.specialite?.nom || '',
    photo_url: m.photo_url || null,
    tarif: aUnTarif(m.tarif_indicatif) ? Number(m.tarif_indicatif) : null,
    creneau: m.creneau_propose ? { creneau_id: m.creneau_propose.creneau_id, debut: m.creneau_propose.debut } : null,
  };
}

/* =====================================================================
 * Réservation : infos du patient, puis paiement
 * ===================================================================== */
function Recapitulatif({ rep, avecProfil }) {
  const m = rep.medecin;
  const tele = rep.type === 'teleconsultation';
  return (
    <div className="rg-recap">
      <div className="rg-card-h">
        <Photo url={m.photo_url} taille={44} icone="fa-user" />
        <div style={{ minWidth: 0 }}><b>{m.nom}</b><small>{m.specialite}</small></div>
        {avecProfil && <Link to={`/profil/${m.medecin_id}`} className="rg-btn-sm is-ghost" style={{ marginLeft: 'auto' }}>Voir le profil<i className="fa-solid fa-arrow-right" /></Link>}
      </div>
      <div className="rg-recap-row"><i className="fa-solid fa-calendar" /><b>{m.creneau?.debut ? dateHeureLisible(m.creneau.debut) : `${libelleJour(rep.jour)} à ${rep.heure}`}</b></div>
      <div className="rg-recap-row">
        <i className={`fa-solid ${tele ? 'fa-video' : 'fa-location-dot'}`} />
        {tele ? 'Téléconsultation en vidéo' : <span className="rg-lieu-attente">Lieu : précision à venir de la part du médecin</span>}
      </div>
      {m.tarif && <div className="rg-recap-row"><i className="fa-solid fa-wallet" />Consultation : {montant(m.tarif)}</div>}
    </div>
  );
}

function InfosPatient({ rep, maj, aller }) {
  const { user, isAuthenticated } = useAuth();
  const [procheNom, setProcheNom] = useState(rep.procheNom || '');
  const [procheAge, setProcheAge] = useState(rep.procheAge || '');
  const [motif, setMotif] = useState(rep.motif || '');
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState(null);
  const enCours = useRef(false);

  if (!rep.medecin?.creneau) {
    return (
      <div className="rg-noresult">
        Choisissez d&apos;abord un médecin.
        <button type="button" className="rg-cta is-ghost" onClick={() => aller('resultats')}>Voir les médecins disponibles</button>
      </div>
    );
  }

  const proche = rep.qui === 'proche';
  const autreRole = isAuthenticated && user?.role && user.role !== 'patient';

  // Pour un proche : son nom et son âge accompagnent la demande (motif), le
  // RDV restant rattaché au compte de la personne qui réserve.
  const motifComplet = () => {
    const lignes = [];
    if (proche && procheNom.trim()) lignes.push(`Rendez-vous pour : ${procheNom.trim()}${procheAge ? ` (${procheAge} ans)` : ''}`);
    if (motif.trim()) lignes.push(motif.trim());
    return lignes.join('\n').slice(0, MOTIF_RENDEZ_VOUS_LONGUEUR_MAX);
  };

  const reserver = async () => {
    if (enCours.current) return;
    setErreur(null);
    if (proche && !procheNom.trim()) { setErreur('Indiquez le nom du proche.'); return; }
    enCours.current = true;
    setEnvoi(true);
    maj({ procheNom, procheAge, motif });
    try {
      const m = motifComplet();
      const rdv = await creerRendezVous({
        medecin_id: rep.medecin.medecin_id,
        type_rdv: rep.type === 'teleconsultation' ? 'teleconsultation' : 'physique',
        creneau_id: rep.medecin.creneau.creneau_id,
        ...(m ? { motif: m } : {}),
      });
      maj({ rdv: { rdv_id: rdv.rdv_id, statut: rdv.statut, echeance_confirmation: rdv.echeance_confirmation ?? null, code_unique: rdv.code_unique ?? null } });
      aller('paiement', { remplacer: true });
    } catch (err) {
      if (estCreneauPerdu(err)) {
        maj({ medecin: null });
        setErreur(err.message || "Ce créneau vient d'être pris : choisissez un autre médecin ou une autre heure.");
      } else {
        setErreur(err?.message || 'La réservation a échoué. Réessayez.');
      }
    } finally {
      enCours.current = false;
      setEnvoi(false);
    }
  };

  return (
    <>
      <h1 className="rg-q is-sm">Confirmer le rendez-vous</h1>
      <p className="rg-sub">Vérifiez le créneau, puis complétez les infos{proche ? ' du proche' : ''}.</p>
      <Recapitulatif rep={rep} avecProfil />

      {proche && (
        <div className="rg-row2">
          <div className="rg-field"><label htmlFor="rg-proche-nom">Nom et prénom du proche</label><input id="rg-proche-nom" value={procheNom} onChange={(e) => setProcheNom(e.target.value)} autoComplete="off" /></div>
          <div className="rg-field"><label htmlFor="rg-proche-age">Âge</label><input id="rg-proche-age" value={procheAge} onChange={(e) => setProcheAge(e.target.value.replace(/\D/g, '').slice(0, 3))} inputMode="numeric" /></div>
        </div>
      )}
      <div className="rg-field">
        <label htmlFor="rg-motif">Motif (facultatif)</label>
        <textarea id="rg-motif" placeholder="Ex. : fièvre depuis 3 jours" value={motif} maxLength={500} onChange={(e) => setMotif(e.target.value)} />
      </div>
      <div className="rg-note"><i className="fa-solid fa-lock" />Seul le médecin choisi voit ces informations.</div>

      {erreur && (
        <div className="rg-note-err">
          {erreur}
          {!rep.medecin?.creneau && <button type="button" className="rg-link" onClick={() => aller('resultats')}>Voir les médecins disponibles</button>}
        </div>
      )}

      {autreRole ? (
        <div className="rg-note-err">Ce compte n&apos;est pas un compte patient : connectez-vous avec un compte patient pour réserver.</div>
      ) : isAuthenticated ? (
        <>
          <div className="rg-compte">
            <h3><i className="fa-solid fa-circle-user" />Réservé avec votre compte</h3>
            <p style={{ margin: 0 }}>{`${user?.prenom ?? ''} ${user?.nom ?? ''}`.trim()}{user?.telephone ? ` · ${user.telephone}` : ''}</p>
          </div>
          <button type="button" className="rg-cta" disabled={envoi} onClick={reserver}>
            {envoi ? <><i className="fa-solid fa-spinner fa-spin" /> Réservation…</> : 'Continuer vers le paiement'}
          </button>
        </>
      ) : (
        <div className="rg-compte">
          <h3><i className="fa-solid fa-lock" />Votre accès à l&apos;espace patient</h3>
          <p>Créez votre compte en quelques secondes : vous vous connecterez ensuite avec votre numéro et votre code PIN pour suivre ce rendez-vous.</p>
          <InscriptionPatientExpress idPrefixe="rg" libelleBouton="Créer mon compte et continuer" onCompteCree={reserver} />
        </div>
      )}
    </>
  );
}

function Paiement({ rep, aller }) {
  const { user } = useAuth();
  const [choix, setChoix] = useState(false);
  const [momo, setMomo] = useState(false);

  if (!rep.rdv?.rdv_id || !rep.medecin) {
    return (
      <div className="rg-noresult">
        Aucun rendez-vous à payer.
        <button type="button" className="rg-cta is-ghost" onClick={() => aller('resultats')}>Voir les médecins disponibles</button>
      </div>
    );
  }
  return (
    <>
      <h1 className="rg-q is-sm">Paiement</h1>
      <p className="rg-sub">
        Votre rendez-vous est confirmé dès le paiement.
        {rep.rdv.echeance_confirmation && <> Le créneau vous est réservé jusqu&apos;au <b>{dateHeureLisible(rep.rdv.echeance_confirmation)}</b>.</>}
      </p>
      <Recapitulatif rep={rep} />
      <div className="rg-note"><i className="fa-solid fa-receipt" />Vous verrez la facture détaillée (consultation et frais) avant de valider. La facture finale se télécharge après le paiement.</div>
      <div className="rg-spacer" />
      <button type="button" className="rg-cta" onClick={() => setChoix(true)}><i className="fa-solid fa-lock" /> Choisir mon moyen de paiement</button>
      {choix && (
        <ChoixMoyenPaiement
          rdvId={rep.rdv.rdv_id}
          onFermer={() => setChoix(false)}
          onChoisirMobileMoney={() => { setChoix(false); setMomo(true); }}
        />
      )}
      {momo && <PaiementMobileMoney rdvId={rep.rdv.rdv_id} telephoneInitial={user?.telephone || ''} onFermer={() => setMomo(false)} />}
    </>
  );
}

/* =====================================================================
 * Page
 * ===================================================================== */
export default function RechercheGuidee() {
  const { parcours } = useParams();
  if (!parcours) return <Hub />;
  if (!PARCOURS[parcours]) return <Hub />;
  // key : chaque parcours a son propre état.
  return <Parcours key={parcours} cle={parcours} />;
}
