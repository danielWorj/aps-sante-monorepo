// src/pages/medecins/ParcoursMedecins.jsx
//
// Page /medecin en affichage MOBILE (écran étroit, y compris une fenêtre
// étroite sur PC) — maquette validée : mobile/medecins-ui.html.
// Sur grand écran, Medecin.jsx garde l'annuaire complet.
//
// Une étape par adresse (/medecin?e=…) : le bouton Retour du navigateur
// revient à l'écran précédent ; le lien « Médecins » du menu (/medecin, sans
// ?e) rouvre le premier écran. Les réponses vivent en sessionStorage : on
// peut quitter la page (paiement, connexion) et revenir sans tout ressaisir.
//
// Parcours validé le 13/12/2026 (D:/APS-SANTE/Decisions-parcours-medecin-2026-12-13.pdf) :
//   « Connaissez-vous un médecin en particulier ? »
//     Oui : lieu (pays + ville détectés, « Changer ») -> liste de la ville,
//           toutes spécialités, avec recherche par nom.
//     Non : « rechercher par ville et spécialité » [Poursuivre] -> lieu ->
//           cartes « Généraliste » (liste directe) / « Spécialiste »
//           (spécialités de la ville -> liste).
//   Liste : si la ville n'a aucun médecin, ceux des autres villes du même
//   ARRONDISSEMENT (bandeau). Profil du médecin — ProfilEtape.jsx.
//   Rendez-vous — EtapesRdv.jsx : type (si vidéo) -> créneau -> infos ->
//   « Envoyer ma demande » (compte + demande créés, PAS de paiement) -> code
//   OTP WhatsApp (ouvre l'espace) -> demande envoyée. Le médecin confirme sous
//   4 h, puis le patient reçoit le lien de paiement (page /rdv/:id/paiement).
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import '../recherche/recherche.css';
import './parcours-medecins.css';
import { Photo, Squelettes } from '../recherche/briques';
import PastilleMedecins from '../../components/ui/PastilleMedecins';
import { usePays } from '../../context/PaysContext';
import { detecterVilleUtilisateur } from '../../lib/geoloc';
import { listerVilles } from '../../services/geoService';
import { listerMedecins, listerSpecialites } from '../../services/medecinService';
import ModaleLieu from '../../components/geoloc/ModaleLieu';
import { resumeVille } from '../../components/geoloc/resumeVille';
import { useSpecialitesVille } from './specialitesVille';
import ProfilEtape from './ProfilEtape';
import { CreneauEtape, EnvoyeEtape, InfosEtape, OtpEtape, TypeEtape } from './EtapesRdv';
import {
  GENERALISTE, PAR_PAGE, accorder, ecrireEtat, iconeSpecialite, idVilleMedecin, lireEtat, montant,
  nomMedecin, nomVilleMedecin, noteLisible, resumeMedecin, tarifDe,
} from './outils';

const CLE_ETAT = 'mm:medecins';
const ETAPES = ['connait', 'intro', 'lieu', 'spec', 'liste', 'profil', 'type', 'creneau', 'infos', 'otp', 'envoye'];
const NOMS = {
  connait: 'Bienvenue', intro: 'Recherche', lieu: 'Lieu', spec: 'Spécialité', liste: 'Médecins', profil: 'Profil du médecin',
  type: 'Consultation', creneau: 'Créneau', infos: 'Vos informations', otp: 'Code WhatsApp', envoye: 'Demande envoyée',
};
const etapesRecherche = (rep) => {
  if (rep.connu === 'oui') return ['connait', 'lieu', 'liste'];
  return ['connait', 'intro', 'lieu', ...(rep.choix === 'specialiste' ? ['spec'] : []), 'liste'];
};
const etapesRdv = (rep) => [...(rep.medecin?.visio ? ['type'] : []), 'creneau', 'infos', ...(rep.demande?.otp ? ['otp'] : []), 'envoye'];

// Illustration de l'écran lieu (même dessin que la maquette) : chaîne
// statique, aucune donnée utilisateur.
const ILLUSTRATION = '<svg viewBox="0 0 190 140" aria-hidden="true"><circle cx="95" cy="74" r="62" fill="#E7F6EE"/><rect x="58" y="34" width="74" height="86" rx="10" fill="#fff" stroke="#16996C" stroke-width="3"/><circle cx="95" cy="62" r="14" fill="#16996C"/><path d="M71 108c0-14 11-24 24-24s24 10 24 24z" fill="#16996C"/><path d="M88 92v8M84 96h8" stroke="#fff" stroke-width="3" stroke-linecap="round"/><circle cx="146" cy="40" r="15" fill="#EE6847"/><path d="M146 33v14M139 40h14" stroke="#fff" stroke-width="3.5" stroke-linecap="round"/></svg>';



/* =====================================================================
 * Page
 * ===================================================================== */
export default function ParcoursMedecins() {
  const { paysId } = usePays();
  const [params, setParams] = useSearchParams();
  const [rep, setRep] = useState(() => lireEtat(CLE_ETAT));
  useEffect(() => { ecrireEtat(CLE_ETAT, rep); }, [rep]);
  const maj = (m) => setRep((r) => ({ ...r, ...m }));

  const aller = (e, { remplacer = false } = {}) => {
    setParams({ e }, { replace: remplacer });
    window.scrollTo(0, 0);
  };

  // Arrivée depuis l'onboarding (/medecin?ville_exercice_id=&specialite_id=) :
  // la recherche est reprise telle quelle, directement sur la liste.
  const repriseOnboarding = useRef(false);
  useEffect(() => {
    const villeId = params.get('ville_exercice_id');
    const specId = params.get('specialite_id');
    const pays = params.get('pays_exercice_id') || paysId;
    if (repriseOnboarding.current || !villeId || !pays) return;
    repriseOnboarding.current = true;
    Promise.all([listerVilles(pays).catch(() => ({ villes: [] })), listerSpecialites().catch(() => [])])
      .then(([dv, specs]) => {
        const ville = (dv.villes || []).find((v) => v.ville_id === villeId);
        if (!ville) return;
        const s = (specs || []).find((x) => x.specialite_id === specId);
        const generaliste = !s || GENERALISTE.test(s.nom || '');
        setRep((r) => ({
          ...r, ville: resumeVille(ville), villeSource: 'choix', page: 0, connu: 'non',
          choix: generaliste ? 'generaliste' : 'specialiste',
          spec: generaliste ? null : { id: s.specialite_id, nom: s.nom },
        }));
        setParams({ e: 'liste' }, { replace: true });
      });
  }, [params, paysId, setParams]);

  // Étape demandée, ramenée à une étape possible avec les réponses actuelles.
  const demandee = params.get('e');
  let etape = ETAPES.includes(demandee) ? demandee : 'connait';
  // Demande déjà envoyée : on reste sur son suivi (code, puis confirmation).
  if (['otp', 'envoye'].includes(etape) && !rep.demande?.rdv_id) etape = 'connait';
  if (etape === 'otp' && !rep.demande?.otp) etape = 'envoye';
  if (!['connait', 'otp', 'envoye'].includes(etape) && !rep.connu) etape = 'connait';
  if (etape === 'intro' && rep.connu === 'oui') etape = 'lieu';
  if (!['connait', 'intro', 'lieu', 'otp', 'envoye'].includes(etape) && !rep.ville) etape = 'lieu';
  if ((etape === 'spec' || etape === 'liste') && !rep.choix) etape = 'lieu';
  if (etape === 'spec' && rep.choix !== 'specialiste') etape = 'liste';
  if (etape === 'liste' && rep.choix === 'specialiste' && !rep.spec) etape = 'spec';
  if (['profil', 'type', 'creneau', 'infos'].includes(etape) && !rep.medecin?.medecin_id) etape = rep.choix ? 'liste' : 'lieu';
  if (etape === 'type' && !rep.medecin?.visio) etape = 'creneau';
  if (etape === 'infos' && !rep.creneau) etape = 'creneau';

  const specialites = useSpecialitesVille(paysId, rep.ville?.ville_id);

  // Démarre la prise de RDV avec ce médecin (depuis la liste ou le profil).
  const demarrerRdv = (m, origine) => {
    const medecin = resumeMedecin(m);
    maj({ medecin, origine, type: medecin.visio ? null : 'physique', jour: null, creneau: null, demande: null, erreurCreneau: null });
    aller(medecin.visio ? 'type' : 'creneau');
  };
  const ouvrirProfil = (m) => {
    maj({ medecin: resumeMedecin(m) });
    aller('profil');
  };

  // Écran précédent (bouton de l'en-tête).
  const precedente = {
    connait: null,
    intro: 'connait',
    lieu: rep.connu === 'non' ? 'intro' : 'connait',
    spec: 'lieu',
    liste: rep.choix === 'specialiste' ? 'spec' : 'lieu',
    profil: 'liste',
    type: rep.origine === 'profil' ? 'profil' : 'liste',
    creneau: rep.medecin?.visio ? 'type' : (rep.origine === 'profil' ? 'profil' : 'liste'),
    infos: 'creneau',
    // La demande est envoyée : pas de retour en arrière dans le formulaire.
    otp: null,
    envoye: null,
  }[etape];

  const rec = etapesRecherche(rep);
  const rdv = etapesRdv(rep);
  let texte;
  let largeur;
  if (rec.includes(etape)) {
    texte = `Étape ${rec.indexOf(etape) + 1} sur ${rec.length}`;
    largeur = (rec.indexOf(etape) + 1) / rec.length;
  } else if (etape === 'profil') {
    texte = 'Profil';
    largeur = 1;
  } else {
    texte = `Rendez-vous · ${rdv.indexOf(etape) + 1} sur ${rdv.length}`;
    largeur = (rdv.indexOf(etape) + 1) / rdv.length;
  }

  const props = { rep, maj, aller, specialites };
  const ecran = {
    connait: <EcranConnait {...props} />,
    intro: <EcranIntro {...props} />,
    lieu: <EcranLieu {...props} />,
    spec: <EcranSpecialites {...props} />,
    liste: <EcranListe {...props} ouvrirProfil={ouvrirProfil} demarrerRdv={demarrerRdv} />,
    profil: <ProfilEtape {...props} demarrerRdv={demarrerRdv} />,
    type: <TypeEtape {...props} />,
    creneau: <CreneauEtape {...props} />,
    infos: <InfosEtape {...props} />,
    otp: <OtpEtape {...props} />,
    envoye: <EnvoyeEtape {...props} />,
  }[etape];

  return (
    <div className="rg mm">
      <div className="rg-app">
        <div className="rg-top">
          <button type="button" className="rg-icon-btn" aria-label="Retour" disabled={!precedente} onClick={() => precedente && aller(precedente)}>
            <i className="fa-solid fa-chevron-left" />
          </button>
          <div className="rg-prog">
            <div className="rg-prog-lbl"><span>{texte}</span><span>{NOMS[etape]}</span></div>
            <div className="rg-bar"><i style={{ width: `${Math.round(largeur * 100)}%` }} /></div>
          </div>
        </div>
        <section className="rg-view" key={etape}>{ecran}</section>
      </div>
    </div>
  );
}

/* =====================================================================
 * 0. « Connaissez-vous un médecin en particulier ? »
 * ===================================================================== */
function EcranConnait({ rep, maj, aller }) {
  return (
    <>
      <div className="mm-ill" dangerouslySetInnerHTML={{ __html: ILLUSTRATION }} />
      <h1 className="mm-q">Connaissez-vous un médecin en particulier ?</h1>
      <div className="mm-tuiles">
        <button type="button" className={`mm-tuile ${rep.connu === 'oui' ? 'is-sel' : ''}`}
          onClick={() => { maj({ connu: 'oui', choix: 'tous', spec: null, page: 0 }); aller('lieu'); }}>
          <span className="mm-tuile-ic rg-t-vert"><i className="fa-solid fa-user-doctor" /></span>
          <b>Oui</b>
          <small>Je cherche mon médecin par son nom</small>
        </button>
        <button type="button" className={`mm-tuile ${rep.connu === 'non' ? 'is-sel' : ''}`}
          onClick={() => { maj({ connu: 'non', choix: rep.connu === 'non' ? rep.choix : null, page: 0 }); aller('intro'); }}>
          <span className="mm-tuile-ic rg-t-violet"><i className="fa-solid fa-magnifying-glass-location" /></span>
          <b>Non</b>
          <small>Aidez-moi à en trouver un</small>
        </button>
      </div>
      <div className="rg-spacer" />
      <Link to="/devenir-medecin" className="mm-invite">
        <span className="rg-ic rg-t-violet"><i className="fa-solid fa-user-plus" /></span>
        <span><b>Vous êtes médecin ?</b>Créez votre fiche sur le site</span>
        <i className="fa-solid fa-chevron-right" />
      </Link>
    </>
  );
}

function EcranIntro({ aller }) {
  return (
    <>
      <div className="mm-intro">
        <span className="mm-intro-ic"><i className="fa-solid fa-map-location-dot" /></span>
        <h1 className="mm-q">Vous pouvez rechercher un médecin par ville et spécialité</h1>
        <ol className="mm-intro-pas">
          <li><span>1</span>Votre ville</li>
          <li><span>2</span>Généraliste ou spécialiste</li>
          <li><span>3</span>Le médecin qui vous convient</li>
        </ol>
      </div>
      <div className="rg-spacer" />
      <button type="button" className="rg-cta" onClick={() => aller('lieu')}>Poursuivre <i className="fa-solid fa-arrow-right" /></button>
    </>
  );
}

/* =====================================================================
 * 1. Lieu : pays + ville (GPS + « Changer »), puis généraliste / spécialiste
 *    (branche « Non ») ou la liste de la ville (branche « Oui »)
 * ===================================================================== */
function EcranLieu({ rep, maj, aller, specialites }) {
  const { paysId, pays } = usePays();
  const [modale, setModale] = useState(false);
  // null (en cours tant que la ville n'est pas connue) | 'ko' : détection automatique.
  const [detection, setDetection] = useState(null);

  // Ville détectée par la position ; repli : la ville du pays qui compte le
  // plus de médecins. Relancée si le pays actif ne correspond plus.
  const villeValide = rep.ville && (!paysId || rep.ville.pays_id === paysId);
  useEffect(() => {
    if (villeValide || !paysId) return undefined;
    let annule = false;
    detecterVilleUtilisateur().then(async (v) => {
      if (annule) return;
      if (v && v.pays_id === paysId) {
        setDetection(null);
        maj({ ville: resumeVille(v), villeSource: 'gps', page: 0 });
        return;
      }
      try {
        const d = await listerVilles(paysId, { avecNombreMedecins: true });
        if (annule) return;
        const premiere = (d.villes || [])[0];
        setDetection('ko');
        if (premiere) maj({ ville: resumeVille(premiere), villeSource: 'defaut', page: 0 });
      } catch {
        if (!annule) setDetection('ko');
      }
    });
    return () => { annule = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- relancée quand la ville n'est plus valable pour le pays
  }, [villeValide, paysId]);

  const generaliste = specialites?.find((s) => GENERALISTE.test(s.nom || '')) ?? null;
  const nbGeneralistes = specialites ? Number(generaliste?.nombre_medecins) || 0 : null;
  const nbTotal = specialites ? specialites.reduce((n, s) => n + (Number(s.nombre_medecins) || 0), 0) : null;
  const nbSpecialistes = specialites ? nbTotal - nbGeneralistes : null;

  let badge;
  if (!villeValide && detection === 'ko') badge = <span className="mm-gps is-wait"><i className="fa-solid fa-circle-info" />Non détectée</span>;
  else if (!villeValide) badge = <span className="mm-gps is-wait"><i className="fa-solid fa-spinner fa-spin" />Détection…</span>;
  else if (rep.villeSource === 'gps') badge = <span className="mm-gps"><i className="fa-solid fa-location-crosshairs" />GPS</span>;
  else if (rep.villeSource === 'defaut') badge = <span className="mm-gps is-wait"><i className="fa-solid fa-circle-info" />Non détectée</span>;
  else badge = <span className="mm-gps is-wait"><i className="fa-solid fa-pen" />Modifié</span>;

  const pastille = (n) => (n === null ? null : <PastilleMedecins nombre={n} compact className="rg-nb-med" />);

  return (
    <>
      <button type="button" className="mm-loc" onClick={() => setModale(true)}>
        <span className="mm-loc-ic"><i className="fa-solid fa-location-dot" /></span>
        <span className="mm-loc-t">
          <small>Votre position {badge}</small>
          <b>{villeValide ? `${pays?.nom ?? ''} (${rep.ville.nom})` : (detection === 'ko' ? 'Choisissez votre ville' : (pays?.nom ?? 'Recherche de votre position…'))}</b>
        </span>
        <span className="mm-loc-chg">Changer</span>
      </button>

      {rep.connu === 'oui' ? (
        <>
          <div className="mm-ill" dangerouslySetInnerHTML={{ __html: ILLUSTRATION }} />
          <h1 className="mm-q">Dans quelle ville consulte votre médecin ?</h1>
          <p className="rg-sub" style={{ textAlign: 'center' }}>Vérifiez la ville, puis cherchez votre médecin par son nom.</p>
          <div className="rg-spacer" />
          <button type="button" className="rg-cta" disabled={!villeValide}
            onClick={() => { maj({ choix: 'tous', spec: null, page: 0 }); aller('liste'); }}>
            {villeValide ? <>Voir les médecins de {rep.ville.nom}{nbTotal !== null ? ` (${nbTotal})` : ''}</> : 'Choisissez votre ville'}
          </button>
        </>
      ) : (
        <>
          <h1 className="mm-q" style={{ marginTop: 18 }}>Quel médecin cherchez-vous ?</h1>
          <div className="mm-tuiles">
            <button type="button" className={`mm-tuile ${rep.choix === 'generaliste' ? 'is-sel' : ''}`} disabled={!villeValide}
              onClick={() => { maj({ choix: 'generaliste', spec: null, page: 0 }); aller('liste'); }}>
              <span className="mm-tuile-ic rg-t-vert"><i className="fa-solid fa-stethoscope" /></span>
              <b>Généraliste</b>
              <small>Fièvre, douleurs, bilan, suivi…</small>
              {pastille(nbGeneralistes)}
            </button>
            <button type="button" className={`mm-tuile ${rep.choix === 'specialiste' ? 'is-sel' : ''}`} disabled={!villeValide}
              onClick={() => { maj({ choix: 'specialiste', page: 0 }); aller('spec'); }}>
              <span className="mm-tuile-ic rg-t-violet"><i className="fa-solid fa-heart-pulse" /></span>
              <b>Spécialiste</b>
              <small>Cardiologue, pédiatre, gynécologue…</small>
              {pastille(nbSpecialistes)}
            </button>
          </div>
        </>
      )}

      {modale && (
        <ModaleLieu
          ville={villeValide ? rep.ville : null}
          onFermer={() => setModale(false)}
          onValider={(ville, gps) => {
            maj({ ville, villeSource: gps ? 'gps' : 'choix', spec: null, page: 0 });
            setDetection(null);
            setModale(false);
          }}
        />
      )}
    </>
  );
}

/* =====================================================================
 * 2. Spécialités de la ville (nombre de médecins, la plus fournie d'abord)
 * ===================================================================== */
function EcranSpecialites({ rep, maj, aller, specialites }) {
  const { pays } = usePays();
  const [filtre, setFiltre] = useState('');
  const liste = useMemo(() => {
    const f = filtre.trim().toLowerCase();
    return (specialites || [])
      .filter((s) => !GENERALISTE.test(s.nom || ''))
      .filter((s) => !f || s.nom?.toLowerCase().includes(f));
  }, [specialites, filtre]);
  const ville = rep.ville.nom;

  return (
    <>
      <h1 className="rg-q is-sm">Quelle spécialité ?</h1>
      <div className="mm-chips">
        <button type="button" onClick={() => aller('lieu')}><i className="fa-solid fa-location-dot" /><span>{pays?.nom ? `${pays.nom} (${ville})` : ville}</span></button>
      </div>
      <div className="mm-search-wrap">
        <label className="rg-search"><i className="fa-solid fa-magnifying-glass" />
          <input placeholder="Rechercher une spécialité" value={filtre} onChange={(e) => setFiltre(e.target.value)} />
        </label>
      </div>
      <div className="rg-lbl">Spécialistes à {ville}</div>
      {specialites === null ? <Squelettes /> : (
        <div className="mm-specs">
          {liste.map((s) => {
            const n = Number(s.nombre_medecins) || 0;
            const { icone, teinte } = iconeSpecialite(s.nom);
            return (
              <button type="button" key={s.specialite_id} className={`mm-spec ${n ? '' : 'is-zero'}`}
                onClick={() => { maj({ spec: { id: s.specialite_id, nom: s.nom }, page: 0 }); aller('liste'); }}>
                <span className={`rg-ic rg-t-${teinte}`}><i className={`fa-solid ${icone}`} /></span>
                <span className="mm-spec-nm">
                  <b>{s.nom}</b>
                  <small>{n ? `${n} ${accorder(n, 'médecin', 'médecins')} à ${ville}` : `Aucun à ${ville} · voir les villes proches`}</small>
                </span>
                <PastilleMedecins nombre={n} compact />
                <i className="fa-solid fa-chevron-right" />
              </button>
            );
          })}
          {!liste.length && <p className="rg-muted">{filtre ? `Aucune spécialité ne correspond à « ${filtre} ».` : 'Aucune spécialité pour le moment.'}</p>}
        </div>
      )}
    </>
  );
}

/* =====================================================================
 * 3. Liste des médecins (repli sur l'arrondissement)
 * ===================================================================== */
// exclureId : « Toutes les spécialités » des spécialistes (recherche guidée),
// la médecine générale écartée.
async function chercherMedecins({ paysId, ville, specialiteId, exclureId }) {
  const base = { pays_exercice_id: paysId || undefined, specialite_id: specialiteId || undefined, exclure_specialite_id: exclureId || undefined };
  const liste = (await listerMedecins({ ...base, ville_exercice_id: ville.ville_id })) || [];
  if (liste.length || !ville.arrondissement_id) return { liste, repli: false };
  const voisins = ((await listerMedecins({ ...base, arrondissement_id: ville.arrondissement_id })) || [])
    .filter((m) => idVilleMedecin(m) !== ville.ville_id)
    .sort((a, b) => nomVilleMedecin(a).localeCompare(nomVilleMedecin(b), 'fr'));
  return { liste: voisins, repli: voisins.length > 0 };
}

// Texte sans accents ni majuscules, pour la barre de recherche.
const sansAccents = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function EcranListe({ rep, maj, aller, specialites, ouvrirProfil, demarrerRdv }) {
  const { paysId } = usePays();
  const generaliste = rep.choix === 'generaliste';
  // Branche « Oui » : tous les médecins de la ville, toutes spécialités.
  const tous = rep.choix === 'tous';
  const idGeneraliste = specialites?.find((s) => GENERALISTE.test(s.nom || ''))?.specialite_id ?? null;
  // Spécialistes, « Toutes les spécialités » (recherche guidée) : spec.id null.
  const tousSpecialistes = !generaliste && !tous && Boolean(rep.spec) && !rep.spec.id;
  // Généraliste : il faut l'identifiant de la médecine générale (spécialités chargées).
  const specialiteId = generaliste ? idGeneraliste : (tous ? null : rep.spec?.id);
  // Médecine générale absente du référentiel : rien à chercher.
  const sansSpecialite = generaliste && specialites !== null && !idGeneraliste;
  const pret = tous || (tousSpecialistes ? specialites !== null : Boolean(specialiteId));
  const exclureId = tousSpecialistes ? idGeneraliste : null;
  const signature = pret ? JSON.stringify([paysId, rep.ville.ville_id, specialiteId ?? null, exclureId]) : null;
  const [etat, setEtat] = useState({ signature: null, liste: [], repli: false, erreur: null });
  // Barre de recherche (toujours visible) : nom, spécialité, ville.
  const [filtre, setFiltre] = useState('');

  useEffect(() => {
    if (!signature) return undefined;
    let annule = false;
    chercherMedecins({ paysId, ville: rep.ville, specialiteId, exclureId })
      .then((r) => { if (!annule) setEtat({ signature, ...r, erreur: null }); })
      .catch((err) => { if (!annule) setEtat({ signature, liste: [], repli: false, erreur: err?.message || 'La recherche a échoué. Réessayez.' }); });
    return () => { annule = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- relancée quand la recherche change
  }, [signature]);

  const chargement = !sansSpecialite && etat.signature !== signature;
  const { liste, repli, erreur } = chargement ? { liste: [], repli: false, erreur: null } : etat;
  const n = liste.length;
  const terme = sansAccents(filtre.trim());
  const filtres = useMemo(
    () => (terme ? liste.filter((m) => sansAccents(`${nomMedecin(m)} ${m.specialite?.nom ?? ''} ${nomVilleMedecin(m)}`).includes(terme)) : liste),
    [liste, terme],
  );
  const pages = Math.max(1, Math.ceil(filtres.length / PAR_PAGE));
  const page = Math.min(rep.page || 0, pages - 1);
  const visibles = filtres.slice(page * PAR_PAGE, page * PAR_PAGE + PAR_PAGE);
  const ville = rep.ville.nom;
  const libelleSpec = tous ? 'médecin' : generaliste ? 'généraliste' : tousSpecialistes ? 'spécialiste' : (rep.spec?.nom || '').toLowerCase();
  const villesRepli = repli ? [...new Set(liste.map(nomVilleMedecin).filter(Boolean))] : [];
  const changerPage = (p) => { maj({ page: p }); window.scrollTo(0, 0); };
  const chercher = (t) => { setFiltre(t); if (rep.page) maj({ page: 0 }); };

  let titre = 'Recherche en cours…';
  if (!chargement) {
    if (!n) titre = 'Aucun médecin trouvé';
    else titre = `${n} ${accorder(n, 'médecin', 'médecins')} ${repli ? 'à proximité' : `à ${ville}`}`;
  }

  return (
    <>
      <h1 className="rg-q is-sm">{titre}</h1>
      <label className="rg-search mm-search-big">
        <i className="fa-solid fa-magnifying-glass" />
        <input type="search" placeholder="Rechercher un médecin…" aria-label="Rechercher un médecin par nom, spécialité ou ville"
          value={filtre} onChange={(e) => chercher(e.target.value)} enterKeyHint="search" />
        {filtre && <button type="button" className="mm-search-x" aria-label="Effacer la recherche" onClick={() => chercher('')}><i className="fa-solid fa-xmark" /></button>}
      </label>

      {repli && (
        <div className="rg-repli" role="status">
          <i className="fa-solid fa-circle-info" />
          <span><b>Aucun {libelleSpec} à {ville}</b>Voici ceux des autres villes de l&apos;arrondissement : {villesRepli.join(', ')}.</span>
        </div>
      )}
      {erreur && <div className="rg-note-err">{erreur}</div>}

      {chargement ? <Squelettes /> : (
        <>
          {!n && !erreur && (
            <div className="rg-noresult">
              <b style={{ display: 'block', color: 'var(--rg-ink)', marginBottom: 4 }}>Pas encore de {libelleSpec} ici</b>
              {rep.ville.arrondissement_id ? `Ni à ${ville}, ni dans les villes du même arrondissement.` : `Aucun à ${ville} pour le moment.`}
              <button type="button" className="rg-cta is-ghost" onClick={() => aller('lieu')}><i className="fa-solid fa-location-dot" /> Changer de ville</button>
              {!generaliste && !tous && <button type="button" className="rg-cta" onClick={() => aller('spec')}><i className="fa-solid fa-stethoscope" /> Changer de spécialité</button>}
            </div>
          )}
          {n > 0 && !filtres.length && (
            <div className="rg-noresult">
              Aucun médecin ne correspond à « {filtre.trim()} ».
              <button type="button" className="rg-cta is-ghost" onClick={() => chercher('')}>Effacer la recherche</button>
            </div>
          )}
          {visibles.map((m) => (
            <CarteMedecin key={m.medecin_id} m={m} villeChoisie={rep.ville.ville_id}
              onProfil={() => ouvrirProfil(m)} onRdv={() => demarrerRdv(m, 'liste')} />
          ))}
          {pages > 1 && (
            <div className="rg-pager">
              <button type="button" disabled={page === 0} onClick={() => changerPage(page - 1)} aria-label="Page précédente"><i className="fa-solid fa-chevron-left" /></button>
              {Array.from({ length: pages }, (_, p) => (
                <button type="button" key={p} className={p === page ? 'is-sel' : ''} onClick={() => changerPage(p)}>{p + 1}</button>
              ))}
              <button type="button" disabled={page === pages - 1} onClick={() => changerPage(page + 1)} aria-label="Page suivante"><i className="fa-solid fa-chevron-right" /></button>
            </div>
          )}
        </>
      )}
    </>
  );
}

function CarteMedecin({ m, villeChoisie, onProfil, onRdv }) {
  const tarif = tarifDe(m);
  const autreVille = idVilleMedecin(m) !== villeChoisie;
  // Abonnement de présence : RDV en ligne fermé si le serveur le refuse.
  const rdvEnLigne = m.droits?.prise_rdv_en_ligne !== false;
  return (
    <div className="rg-card">
      <button type="button" className="rg-card-h" onClick={onProfil} style={{ border: 0, background: 'none', padding: 0, width: '100%', textAlign: 'left' }}>
        <Photo url={m.photo_url} taille={52} icone="fa-user" />
        <div style={{ minWidth: 0 }}>
          <b>
            {nomMedecin(m)}
            {m.statut_ordre === 'inscrit' && <i className="fa-solid fa-shield-halved mm-ordre-ic" title="Inscrit au Tableau de l'Ordre des médecins" />}
          </b>
          {m.specialite?.nom && <small>{m.specialite.nom}</small>}
          <div className="rg-meta">
            {Number(m.nombre_avis) > 0 && <span><i className="fa-solid fa-star" /><b>{noteLisible(m.note_moyenne)}</b> ({m.nombre_avis})</span>}
            {nomVilleMedecin(m) && <span className={autreVille ? 'mm-autre' : ''}><i className="fa-solid fa-location-dot" />{nomVilleMedecin(m)}</span>}
            {m.teleconsultation_activee && <span><i className="fa-solid fa-video" />Vidéo</span>}
          </div>
        </div>
      </button>
      {/* Tarif sur sa ligne, puis les deux boutons (« Prendre un rendez-vous » est long). */}
      <div className="mm-card-prix">
        {tarif
          ? <><span className="rg-price-lbl">Consultation</span><span className="rg-price">{montant(tarif)}</span></>
          : <span className="rg-adr">Tarif communiqué par le médecin</span>}
      </div>
      <div className={`mm-card-actions ${rdvEnLigne ? '' : 'is-seul'}`}>
        <button type="button" className="rg-btn-sm is-ghost" onClick={onProfil}>Profil</button>
        {rdvEnLigne && (
          <button type="button" className="rg-btn-sm" onClick={onRdv}><i className="fa-solid fa-calendar-check" />Prendre un rendez-vous</button>
        )}
      </div>
    </div>
  );
}
