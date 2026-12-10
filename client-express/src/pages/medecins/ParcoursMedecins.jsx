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
//   Recherche : lieu (pays + ville détectés, modifiables dans un pop-up)
//               -> « Un généraliste » : liste directe
//               -> « Un spécialiste » : spécialités (nombre de médecins de
//                  la ville) -> liste
//               Liste : si la ville n'a aucun médecin de cette spécialité,
//               ceux des autres villes du même ARRONDISSEMENT (bandeau).
//   Profil du médecin (onglets Bio / Avis / Horaires) — ProfilEtape.jsx.
//   Rendez-vous : type (si le médecin fait de la vidéo) -> créneau (agenda
//               réel du médecin, créneaux libres seulement) -> infos patient
//               (compte créé avec un PIN envoyé sur WhatsApp) -> paiement
//               (composants existants ; confirmation sur /paiement/succes)
//               — EtapesRdv.jsx.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import '../recherche/recherche.css';
import './parcours-medecins.css';
import { Choix, Photo, Squelettes } from '../recherche/briques';
import PastilleMedecins from '../../components/ui/PastilleMedecins';
import { usePays } from '../../context/PaysContext';
import { detecterVilleUtilisateur } from '../../lib/geoloc';
import { listerVilles } from '../../services/geoService';
import { listerMedecins, listerSpecialites } from '../../services/medecinService';
import ProfilEtape from './ProfilEtape';
import { CreneauEtape, InfosEtape, PaiementEtape, TypeEtape } from './EtapesRdv';
import {
  GENERALISTE, PAR_PAGE, accorder, ecrireEtat, iconeSpecialite, idVilleMedecin, lireEtat, montant,
  nomMedecin, nomVilleMedecin, noteLisible, resumeMedecin, tarifDe,
} from './outils';

const CLE_ETAT = 'mm:medecins';
const ETAPES = ['lieu', 'spec', 'liste', 'profil', 'type', 'creneau', 'infos', 'paiement'];
const NOMS = {
  lieu: 'Lieu', spec: 'Spécialité', liste: 'Médecins', profil: 'Profil du médecin',
  type: 'Consultation', creneau: 'Créneau', infos: 'Infos patient', paiement: 'Paiement',
};
const etapesRecherche = (rep) => (rep.choix === 'generaliste' ? ['lieu', 'liste'] : ['lieu', 'spec', 'liste']);
const etapesRdv = (rep) => [...(rep.medecin?.visio ? ['type'] : []), 'creneau', 'infos', 'paiement'];

// Illustration de l'écran lieu (même dessin que la maquette) : chaîne
// statique, aucune donnée utilisateur.
const ILLUSTRATION = '<svg viewBox="0 0 190 140" aria-hidden="true"><circle cx="95" cy="74" r="62" fill="#E7F6EE"/><rect x="58" y="34" width="74" height="86" rx="10" fill="#fff" stroke="#16996C" stroke-width="3"/><circle cx="95" cy="62" r="14" fill="#16996C"/><path d="M71 108c0-14 11-24 24-24s24 10 24 24z" fill="#16996C"/><path d="M88 92v8M84 96h8" stroke="#fff" stroke-width="3" stroke-linecap="round"/><circle cx="146" cy="40" r="15" fill="#EE6847"/><path d="M146 33v14M139 40h14" stroke="#fff" stroke-width="3.5" stroke-linecap="round"/></svg>';

// Ce qu'on garde d'une ville (sessionStorage).
const resumeVille = (v) => (v ? { ville_id: v.ville_id, nom: v.nom, pays_id: v.pays_id, arrondissement_id: v.arrondissement_id ?? null } : null);


/* =====================================================================
 * Spécialités de la ville (avec leur nombre de médecins), partagées par
 * l'écran lieu (compteurs généralistes / spécialistes), l'écran
 * spécialités et la liste (identifiant de la médecine générale).
 * ===================================================================== */
const cacheSpecialites = new Map();
function specialitesDeLaVille(paysId, villeId) {
  const cle = `${paysId}|${villeId}`;
  if (!cacheSpecialites.has(cle)) {
    cacheSpecialites.set(cle, listerSpecialites(undefined, { avecNombreMedecins: true, paysId, villeId })
      .then((l) => l || [])
      .catch((err) => { cacheSpecialites.delete(cle); throw err; }));
  }
  return cacheSpecialites.get(cle);
}
function useSpecialitesVille(paysId, villeId) {
  const cle = paysId && villeId ? `${paysId}|${villeId}` : null;
  const [reponse, setReponse] = useState({ cle: null, liste: null });
  useEffect(() => {
    if (!cle) return undefined;
    let annule = false;
    specialitesDeLaVille(paysId, villeId)
      .then((l) => { if (!annule) setReponse({ cle, liste: l }); })
      .catch(() => { if (!annule) setReponse({ cle, liste: [] }); });
    return () => { annule = true; };
  }, [cle, paysId, villeId]);
  return reponse.cle === cle ? reponse.liste : null;
}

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
          ...r, ville: resumeVille(ville), villeSource: 'choix', page: 0,
          choix: generaliste ? 'generaliste' : 'specialiste',
          spec: generaliste ? null : { id: s.specialite_id, nom: s.nom },
        }));
        setParams({ e: 'liste' }, { replace: true });
      });
  }, [params, paysId, setParams]);

  // Étape demandée, ramenée à une étape possible avec les réponses actuelles.
  const demandee = params.get('e');
  let etape = ETAPES.includes(demandee) ? demandee : 'lieu';
  if (etape !== 'lieu' && !rep.ville) etape = 'lieu';
  if ((etape === 'spec' || etape === 'liste') && !rep.choix) etape = 'lieu';
  if (etape === 'spec' && rep.choix === 'generaliste') etape = 'liste';
  if (etape === 'liste' && rep.choix === 'specialiste' && !rep.spec) etape = 'spec';
  if (['profil', 'type', 'creneau', 'infos', 'paiement'].includes(etape) && !rep.medecin?.medecin_id) etape = rep.choix ? 'liste' : 'lieu';
  if (etape === 'type' && !rep.medecin?.visio) etape = 'creneau';
  if ((etape === 'infos' || etape === 'paiement') && !rep.creneau) etape = 'creneau';
  if (etape === 'paiement' && !rep.rdv?.rdv_id) etape = 'infos';

  const specialites = useSpecialitesVille(paysId, rep.ville?.ville_id);

  // Démarre la prise de RDV avec ce médecin (depuis la liste ou le profil).
  const demarrerRdv = (m, origine) => {
    const medecin = resumeMedecin(m);
    maj({ medecin, origine, type: medecin.visio ? null : 'physique', jour: null, creneau: null, rdv: null, erreurCreneau: null });
    aller(medecin.visio ? 'type' : 'creneau');
  };
  const ouvrirProfil = (m) => {
    maj({ medecin: resumeMedecin(m) });
    aller('profil');
  };

  // Écran précédent (bouton de l'en-tête).
  const precedente = {
    lieu: null,
    spec: 'lieu',
    liste: rep.choix === 'specialiste' ? 'spec' : 'lieu',
    profil: 'liste',
    type: rep.origine === 'profil' ? 'profil' : 'liste',
    creneau: rep.medecin?.visio ? 'type' : (rep.origine === 'profil' ? 'profil' : 'liste'),
    infos: 'creneau',
    // Le RDV est déjà réservé : on revient aux médecins (il expirera s'il n'est pas payé).
    paiement: 'liste',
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
    lieu: <EcranLieu {...props} />,
    spec: <EcranSpecialites {...props} />,
    liste: <EcranListe {...props} ouvrirProfil={ouvrirProfil} demarrerRdv={demarrerRdv} />,
    profil: <ProfilEtape {...props} demarrerRdv={demarrerRdv} />,
    type: <TypeEtape {...props} />,
    creneau: <CreneauEtape {...props} />,
    infos: <InfosEtape {...props} />,
    paiement: <PaiementEtape {...props} />,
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
 * 1. Lieu : pays + ville (GPS), puis généraliste / spécialiste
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

      <div className="mm-ill" dangerouslySetInnerHTML={{ __html: ILLUSTRATION }} />
      <h1 className="mm-q">Quel médecin cherchez-vous ?</h1>
      <div className="mm-picks">
        <Choix icone="fa-stethoscope" titre="Un généraliste" selectionne={rep.choix === 'generaliste'} fin={pastille(nbGeneralistes)}
          onClick={() => { if (!villeValide) return; maj({ choix: 'generaliste', spec: null, page: 0 }); aller('liste'); }} />
        <Choix icone="fa-heart-pulse" teinte="violet" titre="Un spécialiste" selectionne={rep.choix === 'specialiste'} fin={pastille(nbSpecialistes)}
          onClick={() => { if (!villeValide) return; maj({ choix: 'specialiste', page: 0 }); aller('spec'); }} />
      </div>

      <div className="rg-spacer" />
      <Link to="/devenir-medecin" className="mm-invite">
        <span className="rg-ic rg-t-violet"><i className="fa-solid fa-user-plus" /></span>
        <span><b>Vous êtes médecin ?</b>Créez votre fiche sur le site</span>
        <i className="fa-solid fa-chevron-right" />
      </Link>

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

// Pop-up « Changer de lieu » : pays et ville ; rien ne change avant « Valider ».
function ModaleLieu({ ville, onFermer, onValider }) {
  const { listePays, paysId, changerPays } = usePays();
  const [brouillon, setBrouillon] = useState({ paysId: ville?.pays_id || paysId, villeId: ville?.ville_id || '', gps: false });
  const [villes, setVilles] = useState({ paysId: null, liste: [] });
  const [localisation, setLocalisation] = useState(null); // null | 'en_cours' | message d'erreur

  useEffect(() => {
    if (!brouillon.paysId) return undefined;
    let annule = false;
    listerVilles(brouillon.paysId, { avecNombreMedecins: true })
      .then((d) => {
        if (annule) return;
        const liste = d.villes || [];
        setVilles({ paysId: brouillon.paysId, liste });
        // Pays changé : la ville qui compte le plus de médecins par défaut.
        setBrouillon((b) => (liste.some((v) => v.ville_id === b.villeId) ? b : { ...b, villeId: liste[0]?.ville_id || '' }));
      })
      .catch(() => { if (!annule) setVilles({ paysId: brouillon.paysId, liste: [] }); });
    return () => { annule = true; };
  }, [brouillon.paysId]);

  useEffect(() => {
    const echap = (e) => { if (e.key === 'Escape') onFermer(); };
    window.addEventListener('keydown', echap);
    return () => window.removeEventListener('keydown', echap);
  }, [onFermer]);

  const localiser = async () => {
    setLocalisation('en_cours');
    const v = await detecterVilleUtilisateur({ forcer: true });
    if (!v) { setLocalisation('Position indisponible : autorisez la localisation, ou choisissez la ville.'); return; }
    setLocalisation(null);
    setBrouillon({ paysId: v.pays_id, villeId: v.ville_id, gps: true });
  };

  const listeVilles = villes.paysId === brouillon.paysId ? villes.liste : [];
  const valider = () => {
    const v = listeVilles.find((x) => x.ville_id === brouillon.villeId);
    if (!v) return;
    if (brouillon.paysId !== paysId) changerPays(brouillon.paysId);
    onValider(resumeVille({ ...v, pays_id: v.pays_id || brouillon.paysId }), brouillon.gps);
  };

  return (
    <div className="mm-modal" role="presentation" onClick={(e) => { if (e.target === e.currentTarget) onFermer(); }}>
      <div className="mm-modal-c" role="dialog" aria-modal="true" aria-labelledby="mm-modal-titre">
        <div className="mm-modal-h">
          <b id="mm-modal-titre">Changer de lieu</b>
          <button type="button" className="rg-icon-btn" aria-label="Fermer" onClick={onFermer}><i className="fa-solid fa-xmark" /></button>
        </div>
        <div className="mm-sel">
          <label htmlFor="mm-pays">Pays</label>
          <div className="mm-sel-w">
            <select id="mm-pays" value={brouillon.paysId} onChange={(e) => setBrouillon({ paysId: e.target.value, villeId: '', gps: false })}>
              {!brouillon.paysId && <option value="">Choisir</option>}
              {listePays.map((p) => <option key={p.pays_id} value={p.pays_id}>{p.nom}</option>)}
            </select>
            <i className="fa-solid fa-chevron-down" />
          </div>
        </div>
        <div className="mm-sel">
          <label htmlFor="mm-ville">Ville</label>
          <div className="mm-sel-w">
            <select id="mm-ville" value={brouillon.villeId} disabled={!listeVilles.length}
              onChange={(e) => setBrouillon((b) => ({ ...b, villeId: e.target.value, gps: false }))}>
              {!listeVilles.length && <option value="">{brouillon.paysId ? 'Chargement…' : 'Choisissez un pays'}</option>}
              {listeVilles.map((v) => (
                <option key={v.ville_id} value={v.ville_id}>{v.nom} ({Number(v.nombre_medecins) || 0})</option>
              ))}
            </select>
            <i className="fa-solid fa-chevron-down" />
          </div>
        </div>
        <button type="button" className="mm-relocate" onClick={localiser} disabled={localisation === 'en_cours'}>
          <i className={`fa-solid ${localisation === 'en_cours' ? 'fa-spinner fa-spin' : 'fa-location-crosshairs'}`} />
          Utiliser ma position actuelle
        </button>
        {localisation && localisation !== 'en_cours' && <div className="rg-note-err" style={{ margin: 0 }}>{localisation}</div>}
        <div className="mm-modal-f">
          <button type="button" className="rg-cta is-ghost" onClick={onFermer}>Annuler</button>
          <button type="button" className="rg-cta" onClick={valider} disabled={!brouillon.villeId}>Valider</button>
        </div>
      </div>
    </div>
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
async function chercherMedecins({ paysId, ville, specialiteId }) {
  const base = { pays_exercice_id: paysId || undefined, specialite_id: specialiteId };
  const liste = (await listerMedecins({ ...base, ville_exercice_id: ville.ville_id })) || [];
  if (liste.length || !ville.arrondissement_id) return { liste, repli: false };
  const voisins = ((await listerMedecins({ ...base, arrondissement_id: ville.arrondissement_id })) || [])
    .filter((m) => idVilleMedecin(m) !== ville.ville_id)
    .sort((a, b) => nomVilleMedecin(a).localeCompare(nomVilleMedecin(b), 'fr'));
  return { liste: voisins, repli: voisins.length > 0 };
}

function EcranListe({ rep, maj, aller, specialites, ouvrirProfil, demarrerRdv }) {
  const { paysId } = usePays();
  const generaliste = rep.choix === 'generaliste';
  const idGeneraliste = specialites?.find((s) => GENERALISTE.test(s.nom || ''))?.specialite_id ?? null;
  // Généraliste : il faut l'identifiant de la médecine générale (spécialités chargées).
  const specialiteId = generaliste ? idGeneraliste : rep.spec?.id;
  // Médecine générale absente du référentiel : rien à chercher.
  const sansSpecialite = generaliste && specialites !== null && !idGeneraliste;
  const signature = specialiteId ? JSON.stringify([paysId, rep.ville.ville_id, specialiteId]) : null;
  const [etat, setEtat] = useState({ signature: null, liste: [], repli: false, erreur: null });

  useEffect(() => {
    if (!signature) return undefined;
    let annule = false;
    chercherMedecins({ paysId, ville: rep.ville, specialiteId })
      .then((r) => { if (!annule) setEtat({ signature, ...r, erreur: null }); })
      .catch((err) => { if (!annule) setEtat({ signature, liste: [], repli: false, erreur: err?.message || 'La recherche a échoué. Réessayez.' }); });
    return () => { annule = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- relancée quand la recherche change
  }, [signature]);

  const chargement = !sansSpecialite && etat.signature !== signature;
  const { liste, repli, erreur } = chargement ? { liste: [], repli: false, erreur: null } : etat;
  const n = liste.length;
  const pages = Math.max(1, Math.ceil(n / PAR_PAGE));
  const page = Math.min(rep.page || 0, pages - 1);
  const visibles = liste.slice(page * PAR_PAGE, page * PAR_PAGE + PAR_PAGE);
  const ville = rep.ville.nom;
  const libelleSpec = generaliste ? 'généraliste' : (rep.spec?.nom || '').toLowerCase();
  const { icone: iconeSpec } = generaliste ? { icone: 'fa-stethoscope' } : iconeSpecialite(rep.spec?.nom);
  const villesRepli = repli ? [...new Set(liste.map(nomVilleMedecin).filter(Boolean))] : [];
  const changerPage = (p) => { maj({ page: p }); window.scrollTo(0, 0); };

  let titre = 'Recherche en cours…';
  if (!chargement) {
    if (!n) titre = 'Aucun médecin trouvé';
    else titre = `${n} ${accorder(n, 'médecin', 'médecins')} ${repli ? 'à proximité' : `à ${ville}`}`;
  }

  return (
    <>
      <h1 className="rg-q is-sm">{titre}</h1>
      <div className="mm-chips">
        <button type="button" onClick={() => aller('lieu')}><i className="fa-solid fa-location-dot" /><span>{ville}</span></button>
        <button type="button" onClick={() => aller(generaliste ? 'lieu' : 'spec')}><i className={`fa-solid ${iconeSpec}`} /><span>{generaliste ? 'Généraliste' : rep.spec?.nom}</span></button>
      </div>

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
              {!generaliste && <button type="button" className="rg-cta" onClick={() => aller('spec')}><i className="fa-solid fa-stethoscope" /> Changer de spécialité</button>}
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
      <div className="rg-card-f">
        {tarif
          ? <span><span className="rg-price-lbl">Consultation</span><span className="rg-price">{montant(tarif)}</span></span>
          : <span className="rg-adr">Tarif communiqué par le médecin</span>}
        <span className="mm-card-btns">
          <button type="button" className="rg-btn-sm is-ghost" onClick={onProfil}>Profil</button>
          {/* Abonnement de présence : RDV en ligne fermé si le serveur le refuse. */}
          {m.droits?.prise_rdv_en_ligne !== false && (
            <button type="button" className="rg-btn-sm" onClick={onRdv}><i className="fa-solid fa-calendar-check" />RDV</button>
          )}
        </span>
      </div>
    </div>
  );
}
