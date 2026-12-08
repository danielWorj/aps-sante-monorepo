// src/components/urgence/ParcoursUrgence.jsx
//
// Parcours « Consultation urgente » (maquette mobile/consultation-urgente.html,
// design rdv-ui.html : une question par écran). Plein écran sur téléphone,
// fenêtre centrée avec colonne de suivi sur PC.
//
//   Depuis l'annuaire : spécialité -> ville -> moment (-> jour et heure) ->
//                       médecin (4 mieux notés libres) -> coordonnées -> envoi
//   Depuis une fiche   : moment (-> jour et heure) -> coordonnées -> envoi,
//                       avec le médecin de la fiche (s'il est libre ; sinon
//                       le patient voit les autres médecins disponibles).
// Coordonnées : seulement pour un visiteur (nom + numéro WhatsApp, compte créé
// sans PIN ; le lien reçu sur WhatsApp sert à payer). Rien n'est payé ici.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAuth } from '../../context/AuthContext';
import { usePays } from '../../context/PaysContext';
import { listerVilles } from '../../services/geoService';
import { listerSpecialites } from '../../services/medecinService';
import { medecinsDisponibles, signalerUrgence } from '../../services/consultationUrgenteService';
import ConnexionModale from '../auth/ConnexionModale';
import { LiensLegaux } from '../legal/CaseAcceptationLegale';
import { NOM_MARQUE } from '../../lib/marque';
import './urgence.css';

const INDICATIFS = {
  CM: '237', GA: '241', CG: '242', CD: '243', TD: '235', CF: '236', GQ: '240', NG: '234', CI: '225', SN: '221',
  BJ: '229', TG: '228', BF: '226', ML: '223', NE: '227', GN: '224', GH: '233', RW: '250', KE: '254',
  MA: '212', DZ: '213', TN: '216', FR: '33', BE: '32', CH: '41', CA: '1', US: '1',
};
const CLE_VILLE = 'aps_urgence_ville';

const NOMS_ETAPES = {
  spec: 'Spécialité', ville: 'Ville', quand: 'Moment', precis: 'Jour et heure', medecin: 'Médecin',
  coord: 'Vos coordonnées', recap: 'Vérifier et envoyer',
};
const MOMENTS = [
  { v: 'asap', l: 'Dès que possible', s: "Le premier créneau libre aujourd'hui", ic: 'fa-bolt', c: 'var(--urg-rg1)', f: 'var(--urg-rg)' },
  { v: 'matin', l: "Aujourd'hui matin", s: 'Avant 12:00', ic: 'fa-sun', c: 'var(--urg-am1)', f: 'var(--urg-am)', fin: 12 },
  { v: 'aprem', l: "Aujourd'hui après-midi", s: 'De 12:00 à 17:00', ic: 'fa-cloud-sun', c: 'var(--urg-co1)', f: 'var(--urg-co)', fin: 17 },
  { v: 'soir', l: "Aujourd'hui soir", s: 'Après 17:00', ic: 'fa-moon', c: 'var(--urg-vi1)', f: 'var(--urg-vi)', fin: 24 },
  { v: 'demain', l: 'Demain', s: '', ic: 'fa-calendar-day', c: 'var(--urg-sk1)', f: 'var(--urg-sk)' },
  { v: 'precis', l: 'Jour et heure précis', s: 'Calendrier', ic: 'fa-clock', c: 'var(--urg-bg)', f: 'var(--urg-ink2)' },
];
const PERIODES = [
  ['matin', 'fa-sun', 'Matin', ['08:00', '08:30', '09:00', '09:30', '10:00', '10:30', '11:00', '11:30']],
  ['aprem', 'fa-cloud-sun', 'Après-midi', ['12:00', '12:30', '13:00', '13:30', '14:00', '14:30', '15:00', '15:30', '16:00', '16:30']],
  ['soir', 'fa-moon', 'Soirée', ['17:00', '17:30', '18:00', '18:30', '19:00', '19:30', '20:00', '20:30']],
];
const COULEURS = [
  ['var(--urg-g1)', 'var(--urg-g6)'], ['var(--urg-am1)', 'var(--urg-am)'], ['var(--urg-co1)', 'var(--urg-co)'],
  ['var(--urg-sk1)', 'var(--urg-sk)'], ['var(--urg-vi1)', 'var(--urg-vi)'],
];

function iconeSpecialite(nom = '') {
  const n = nom.toLowerCase();
  if (n.includes('pédiatr') || n.includes('pediatr')) return 'fa-baby';
  if (n.includes('gynéc') || n.includes('gynec') || n.includes('obst')) return 'fa-person-pregnant';
  if (n.includes('cardio')) return 'fa-heart-pulse';
  if (n.includes('dent') || n.includes('stomato')) return 'fa-tooth';
  if (n.includes('ophtalm')) return 'fa-eye';
  if (n.includes('dermat')) return 'fa-hand-dots';
  if (n.includes('orl') || n.includes('oto')) return 'fa-ear-listen';
  if (n.includes('psych')) return 'fa-brain';
  if (n.includes('généra') || n.includes('genera')) return 'fa-stethoscope';
  return 'fa-user-doctor';
}
const estGeneraliste = (nom = '') => /g[ée]n[ée]ral/i.test(nom);

const deux = (n) => String(n).padStart(2, '0');
const jourIso = (d) => `${d.getFullYear()}-${deux(d.getMonth() + 1)}-${deux(d.getDate())}`;
const montant = (m) =>
  m?.tarif_indicatif == null ? '—' : `${new Intl.NumberFormat('fr-FR').format(m.tarif_indicatif)} ${m.devise || 'FCFA'}`;
function heureIci(iso, fuseau) {
  try {
    return new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: fuseau || undefined });
  } catch {
    return new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  }
}
const nomMedecin = (m) => m?.nom_complet || `Dr ${m?.utilisateur?.prenom ?? m?.prenom ?? ''} ${m?.utilisateur?.nom ?? m?.nom ?? ''}`.trim();

function Photo({ m, petit = false }) {
  return (
    <span className={`urg-ph${petit ? ' petit' : ''}`}>
      {m?.photo_url ? <img src={m.photo_url} alt="" /> : <i className="fa-solid fa-user-doctor" />}
    </span>
  );
}

function Note({ m }) {
  if (!m?.nombre_avis) return <span className="urg-nouveau">Nouveau sur {NOM_MARQUE}</span>;
  return (
    <span>
      <i className="fa-solid fa-star etoile" />{' '}
      <b style={{ fontSize: 12 }}>{Number(m.note_moyenne).toLocaleString('fr-FR', { maximumFractionDigits: 1 })}</b>
      &nbsp;({m.nombre_avis} avis)
    </span>
  );
}

/**
 * @param {{ medecinFiche?: object, onFermer: () => void }} props
 *   medecinFiche : médecin de la fiche (GET /medecins/:id), parcours court.
 */
export default function ParcoursUrgence({ medecinFiche = null, onFermer }) {
  const { isAuthenticated, user } = useAuth();
  const { paysId, pays } = usePays();
  const connecte = isAuthenticated && user?.role === 'patient';

  const [depuisFiche, setDepuisFiche] = useState(Boolean(medecinFiche));
  const [etape, setEtape] = useState(medecinFiche ? 'quand' : 'spec');
  const [historique, setHistorique] = useState([]);
  const [specialite, setSpecialite] = useState(
    medecinFiche ? { specialite_id: medecinFiche.specialite_id ?? medecinFiche.specialite?.specialite_id, nom: medecinFiche.specialite?.nom } : null
  );
  const [ville, setVille] = useState(medecinFiche?.ville_exercice ?? null);
  const [moment, setMoment] = useState(null);
  const [jour, setJour] = useState(null);
  const [periode, setPeriode] = useState('matin');
  const [heure, setHeure] = useState(null);
  const [medecin, setMedecin] = useState(null); // médecin retenu (avec creneau) ou 'aucun'
  const [coord, setCoord] = useState({ nom: '', telephone: '', cgu: false, whatsapp: false });
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState(null);
  const [resultat, setResultat] = useState(null);
  const [connexion, setConnexion] = useState(false);

  // Données chargées
  const [specialites, setSpecialites] = useState(null);
  const [rechercheSpec, setRechercheSpec] = useState('');
  const [villes, setVilles] = useState(null);
  const [dispo, setDispo] = useState(null); // { medecins, fuseau } | { erreur }
  const [ficheIndispo, setFicheIndispo] = useState(false);
  const titre = useRef(null);

  const paysEffectif = medecinFiche?.pays_exercice_id || ville?.pays_id || paysId;
  const iso2 = pays?.code_iso2;
  const indicatif = INDICATIFS[iso2] ? `+${INDICATIFS[iso2]}` : null;

  // Fermeture : Échap ; défilement de la page bloqué pendant le parcours.
  useEffect(() => {
    const echap = (e) => { if (e.key === 'Escape' && !connexion) onFermer(); };
    document.addEventListener('keydown', echap);
    const avant = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', echap);
      document.body.style.overflow = avant;
    };
  }, [onFermer, connexion]);

  useEffect(() => { titre.current?.focus(); }, [etape]);

  // Spécialités (nombre de médecins du pays, triées) et villes de la spécialité.
  useEffect(() => {
    if (etape !== 'spec' || specialites) return undefined;
    let actif = true;
    listerSpecialites(undefined, { avecNombreMedecins: true, paysId })
      .then((l) => actif && setSpecialites(Array.isArray(l) ? l : []))
      .catch(() => actif && setSpecialites([]));
    return () => { actif = false; };
  }, [etape, specialites, paysId]);

  useEffect(() => {
    if (etape !== 'ville' || !specialite) return undefined;
    let actif = true;
    listerVilles(paysId, { avecNombreMedecins: true, specialiteId: specialite.specialite_id })
      .then((d) => actif && setVilles(d?.villes ?? []))
      .catch(() => actif && setVilles([]));
    return () => { actif = false; };
  }, [etape, specialite, paysId]);

  const flux = useMemo(() => {
    let l = depuisFiche ? ['quand', 'coord', 'recap'] : ['spec', 'ville', 'quand', 'medecin', 'coord', 'recap'];
    if (moment === 'precis') l.splice(l.indexOf('quand') + 1, 0, 'precis');
    if (connecte) l = l.filter((s) => s !== 'coord');
    return l;
  }, [depuisFiche, moment, connecte]);

  const aller = useCallback((suivante) => {
    setErreur(null);
    setHistorique((h) => [...h, etape]);
    setEtape(suivante);
  }, [etape]);
  const suivante = (apres = etape) => flux[flux.indexOf(apres) + 1] ?? 'recap';
  const retour = () => {
    setErreur(null);
    setHistorique((h) => {
      if (!h.length) return h;
      setEtape(h[h.length - 1]);
      return h.slice(0, -1);
    });
  };

  const criteres = useCallback((m = moment, j = jour, h = heure) => ({
    specialite_id: specialite?.specialite_id,
    ville_id: ville?.ville_id,
    moment: m,
    ...(m === 'precis' ? { jour: j, heure: h } : {}),
  }), [specialite, ville, moment, jour, heure]);

  // Après le moment : médecins disponibles (ou disponibilité du médecin de la fiche).
  const chercher = async (m = moment, j = jour, h = heure) => {
    setErreur(null);
    if (depuisFiche) {
      setDispo(null);
      setFicheIndispo(false);
      try {
        const r = await medecinsDisponibles({ ...criteres(m, j, h), medecin_id: medecinFiche.medecin_id });
        setDispo(r);
        if (r.medecin_demande) {
          setMedecin(r.medecin_demande);
          aller(connecte ? 'recap' : 'coord');
        } else {
          setFicheIndispo(true);
        }
      } catch (err) {
        setErreur(err.message || 'Recherche impossible.');
      }
      return;
    }
    setDispo(null);
    setMedecin(null);
    aller('medecin');
    try {
      setDispo(await medecinsDisponibles(criteres(m, j, h)));
    } catch (err) {
      setDispo({ erreur: err.message || 'Recherche impossible.' });
    }
  };

  const voirAutresMedecins = async () => {
    setDepuisFiche(false);
    setFicheIndispo(false);
    setMedecin(null);
    setHistorique((hst) => [...hst, etape]);
    setEtape('medecin');
    try {
      setDispo(await medecinsDisponibles(criteres()));
    } catch (err) {
      setDispo({ erreur: err.message || 'Recherche impossible.' });
    }
  };

  const choisirMoment = (v) => {
    setMoment(v);
    setFicheIndispo(false);
    if (v === 'precis') {
      setHistorique((h) => [...h, 'quand']);
      setEtape('precis');
      return;
    }
    setJour(null);
    setHeure(null);
    chercher(v, null, null);
  };

  const envoyer = async () => {
    setEnvoi(true);
    setErreur(null);
    try {
      const r = await signalerUrgence({
        ...criteres(),
        medecin_id: medecin && medecin !== 'aucun' ? medecin.medecin_id : undefined,
        ...(connecte ? {} : {
          nom_complet: coord.nom.trim(),
          telephone: coord.telephone.trim(),
          pays_id: paysEffectif || undefined,
          accepte_cgu: true,
        }),
      });
      setResultat(r);
      setHistorique([]);
      setEtape('envoyee');
    } catch (err) {
      const code = err?.data?.code;
      if (code === 'MEDECIN_INDISPONIBLE' && !depuisFiche) {
        setErreur(err.message);
        setMedecin(null);
        setHistorique((h) => [...h, etape]);
        setEtape('medecin');
        setDispo(null);
        medecinsDisponibles(criteres()).then(setDispo).catch(() => setDispo({ erreur: 'Recherche impossible.' }));
      } else {
        setErreur(err.message || "L'envoi a échoué. Réessayez.");
      }
    } finally {
      setEnvoi(false);
    }
  };

  const fuseau = dispo?.fuseau;
  const libelleQuand = () => {
    if (moment === 'precis' && jour && heure) {
      const d = new Date(`${jour}T00:00:00`);
      return `${d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' })} à ${heure}`;
    }
    return MOMENTS.find((x) => x.v === moment)?.l ?? '';
  };
  const libelleCreneau = (m) => (m?.creneau?.debut ? `Libre à ${heureIci(m.creneau.debut, fuseau)}` : '');

  const etapesAvant = flux.indexOf(etape);
  const progression = etape === 'envoyee' ? 100 : Math.round(((Math.max(etapesAvant, 0) + 1) / (flux.length + 1)) * 100);

  /* ------------------------------ Écrans ------------------------------ */

  const ecranSpec = () => {
    const liste = (specialites ?? []).filter((s) => !rechercheSpec || s.nom.toLowerCase().includes(rechercheSpec.toLowerCase()));
    const generaliste = (specialites ?? []).find((s) => estGeneraliste(s.nom));
    const visibles = rechercheSpec ? liste : liste.slice(0, generaliste ? 7 : 8);
    const choisir = (s) => { setSpecialite(s); setVilles(null); aller('ville'); };
    return (
      <>
        <h2 className="urg-q" ref={titre} tabIndex={-1}>Quel médecin vous faut-il ?</h2>
        <p className="urg-sub">Choisissez une spécialité.</p>
        <label className="urg-recherche">
          <i className="fa-solid fa-magnifying-glass" />
          <input value={rechercheSpec} onChange={(e) => setRechercheSpec(e.target.value)} placeholder="Ex. : pédiatre, dentiste, cardiologue…" aria-label="Rechercher une spécialité" />
        </label>
        {specialites === null ? (
          <div className="urg-chargement"><span /><span /></div>
        ) : visibles.length === 0 ? (
          <p className="urg-sub">Aucune spécialité ne correspond à « {rechercheSpec} ».</p>
        ) : (
          <div className="urg-grille">
            {!rechercheSpec && generaliste && (
              <button type="button" className="urg-tuile" onClick={() => choisir(generaliste)}>
                <span className="ic" style={{ background: 'var(--urg-bg)', color: 'var(--urg-ink2)' }}><i className="fa-solid fa-circle-question" /></span>
                Je ne sais pas<small>→ {generaliste.nom}</small>
              </button>
            )}
            {visibles.map((s, i) => {
              const [fond, encre] = COULEURS[i % COULEURS.length];
              return (
                <button type="button" key={s.specialite_id} className={`urg-tuile ${specialite?.specialite_id === s.specialite_id ? 'sel' : ''}`} onClick={() => choisir(s)}>
                  <span className="ic" style={{ background: fond, color: encre }}><i className={`fa-solid ${iconeSpecialite(s.nom)}`} /></span>
                  {s.nom}
                  {s.nombre_medecins != null && <small>{s.nombre_medecins} médecin{s.nombre_medecins > 1 ? 's' : ''}</small>}
                </button>
              );
            })}
          </div>
        )}
      </>
    );
  };

  const ecranVille = () => {
    let memo = null;
    try { memo = localStorage.getItem(CLE_VILLE); } catch { /* stockage indisponible */ }
    const liste = villes ?? [];
    const enTete = liste.find((v) => v.ville_id === memo) ?? liste[0];
    const autres = liste.filter((v) => v !== enTete);
    const choisir = (v) => {
      setVille(v);
      try { localStorage.setItem(CLE_VILLE, v.ville_id); } catch { /* stockage indisponible */ }
      aller('quand');
    };
    const nb = (v) => (v.nombre_medecins != null ? `${v.nombre_medecins} ${specialite?.nom?.toLowerCase() ?? 'médecin'}${v.nombre_medecins > 1 ? 's' : ''}` : '');
    return (
      <>
        <div className="urg-ill"><span style={{ background: 'var(--urg-am1)', color: 'var(--urg-g6)' }}><i className="fa-solid fa-location-dot" /></span></div>
        <h2 className="urg-q" ref={titre} tabIndex={-1}>Dans quelle ville ?</h2>
        <p className="urg-sub">On cherche les médecins de cette ville.</p>
        {villes === null ? (
          <div className="urg-chargement"><span /></div>
        ) : liste.length === 0 ? (
          <p className="urg-sub">Aucune ville disponible pour ce pays.</p>
        ) : (
          <>
            <button type="button" className="urg-choice sel" onClick={() => choisir(enTete)}>
              <span className="ic" style={{ background: 'var(--urg-g6)', color: '#fff' }}><i className={`fa-solid ${enTete.ville_id === memo ? 'fa-clock-rotate-left' : 'fa-location-crosshairs'}`} /></span>
              <span><b>{enTete.nom}</b><small>{enTete.ville_id === memo ? 'Votre dernière ville' : nb(enTete) || 'Le plus de médecins'}</small></span>
              <i className="fa-solid fa-chevron-right chev" />
            </button>
            {autres.length > 0 && (
              <>
                <div className="urg-lbl">Ou choisir une ville</div>
                <div className="urg-choix deux">
                  {autres.map((v) => (
                    <button type="button" key={v.ville_id} className={`urg-choice ${ville?.ville_id === v.ville_id ? 'sel' : ''}`} onClick={() => choisir(v)}>
                      <span className="ic" style={{ width: 38, height: 38, background: 'var(--urg-bg)', color: 'var(--urg-ink2)' }}><i className="fa-solid fa-location-dot" /></span>
                      <span><b style={{ fontSize: 14.5 }}>{v.nom}</b>{nb(v) && <small>{nb(v)}</small>}</span>
                      <i className="fa-solid fa-chevron-right chev" />
                    </button>
                  ))}
                </div>
              </>
            )}
          </>
        )}
      </>
    );
  };

  const ecranQuand = () => {
    const maintenant = new Date();
    const demain = new Date(maintenant.getTime() + 86_400_000);
    return (
      <>
        <h2 className="urg-q" ref={titre} tabIndex={-1}>Quand voulez-vous être reçu ?</h2>
        <p className="urg-sub">
          {depuisFiche
            ? `On vérifie que ${nomMedecin(medecinFiche)} est libre à ce moment-là.`
            : 'On vous montrera seulement les médecins libres à ce moment-là.'}
        </p>
        {erreur && <div className="urg-erreur">{erreur}</div>}
        {ficheIndispo && (
          <div className="urg-bandeau am">
            <b>{nomMedecin(medecinFiche)}</b> n'a pas de créneau libre à ce moment.
            {' '}Choisissez un autre moment, ou voyez les médecins {specialite?.nom ? `en ${specialite.nom.toLowerCase()} ` : ''}disponibles.
            <div className="mt-2">
              <button type="button" className="urg-btn-sm" onClick={voirAutresMedecins}>
                Voir les médecins disponibles <i className="fa-solid fa-arrow-right" />
              </button>
            </div>
          </div>
        )}
        <div className="urg-choix deux">
          {MOMENTS.map((m) => {
            const passe = m.fin && maintenant.getHours() >= m.fin;
            const sous = m.v === 'demain' ? demain.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' }) : m.s;
            return (
              <button type="button" key={m.v} className={`urg-choice ${moment === m.v ? 'sel' : ''}`} disabled={passe} onClick={() => choisirMoment(m.v)}>
                <span className="ic" style={{ background: m.c, color: m.f }}><i className={`fa-solid ${m.ic}`} /></span>
                <span><b>{m.l}</b><small>{passe ? 'Déjà passé' : sous}</small></span>
                <i className="fa-solid fa-chevron-right chev" />
              </button>
            );
          })}
        </div>
      </>
    );
  };

  const ecranPrecis = () => {
    const auj = new Date();
    const jours = Array.from({ length: 7 }, (_, i) => new Date(auj.getFullYear(), auj.getMonth(), auj.getDate() + i));
    const heures = PERIODES.find((p) => p[0] === periode)[3];
    const estAujourdHui = jour === jourIso(auj);
    const passee = (h) => {
      if (!estAujourdHui) return false;
      const [hh, mm] = h.split(':').map(Number);
      return hh * 60 + mm <= auj.getHours() * 60 + auj.getMinutes();
    };
    return (
      <>
        <h2 className="urg-q" ref={titre} tabIndex={-1}>Quel jour, à quelle heure ?</h2>
        <p className="urg-sub">On cherche les médecins libres dans l'heure qui suit l'heure choisie.</p>
        {erreur && <div className="urg-erreur">{erreur}</div>}
        {ficheIndispo && (
          <div className="urg-bandeau am">
            <b>{nomMedecin(medecinFiche)}</b> n'a pas de créneau libre à cette heure.
            <div className="mt-2">
              <button type="button" className="urg-btn-sm" onClick={voirAutresMedecins}>Voir les médecins disponibles <i className="fa-solid fa-arrow-right" /></button>
            </div>
          </div>
        )}
        <div className="urg-lbl" style={{ marginTop: 4 }}>Jour</div>
        <div className="urg-puces">
          {jours.map((d, i) => {
            const iso = jourIso(d);
            return (
              <button type="button" key={iso} className={`urg-jour ${jour === iso ? 'sel' : ''}`} onClick={() => { setJour(iso); setHeure(null); setFicheIndispo(false); }}>
                <small>{i === 0 ? 'Auj.' : i === 1 ? 'Demain' : d.toLocaleDateString('fr-FR', { weekday: 'short' })}</small>
                <b>{d.getDate()}</b>
              </button>
            );
          })}
        </div>
        <div className="urg-lbl">Moment</div>
        <div className="urg-seg">
          {PERIODES.map(([p, ic, l]) => (
            <button type="button" key={p} className={periode === p ? 'sel' : ''} onClick={() => { setPeriode(p); setHeure(null); }}>
              <i className={`fa-solid ${ic}`} />{l}
            </button>
          ))}
        </div>
        <div className="urg-lbl">Heure</div>
        <div className="urg-heures">
          {heures.map((h) => (
            <button type="button" key={h} className={`urg-heure ${heure === h ? 'sel' : ''}`} disabled={!jour || passee(h)} onClick={() => { setHeure(h); setFicheIndispo(false); }}>
              {h}
            </button>
          ))}
        </div>
        <div className="urg-espace" />
        <div className="urg-pied">
          <button type="button" className="urg-cta" disabled={!jour || !heure} onClick={() => chercher('precis', jour, heure)}>
            <i className="fa-solid fa-magnifying-glass" />
            {depuisFiche ? 'Vérifier la disponibilité' : 'Voir les médecins disponibles'}
          </button>
        </div>
      </>
    );
  };

  const ecranMedecin = () => {
    const resume = `${specialite?.nom ?? ''} · ${ville?.nom ?? ''} · ${libelleQuand()}`;
    if (!dispo) {
      return (
        <>
          <h2 className="urg-q" ref={titre} tabIndex={-1}>Recherche des médecins libres…</h2>
          <p className="urg-sub">{resume}</p>
          <div className="urg-chargement"><span /><span /><span /></div>
        </>
      );
    }
    if (dispo.erreur) {
      return (
        <>
          <h2 className="urg-q" ref={titre} tabIndex={-1}>Recherche impossible</h2>
          <div className="urg-erreur">{dispo.erreur}</div>
          <div className="urg-espace" />
          <div className="urg-pied"><button type="button" className="urg-cta" onClick={retour}>Choisir un autre moment</button></div>
        </>
      );
    }
    const liste = dispo.medecins ?? [];
    if (!liste.length) {
      return (
        <>
          <div className="urg-ill"><span style={{ background: 'var(--urg-am1)', color: 'var(--urg-am)' }}><i className="fa-regular fa-clock" /></span></div>
          <h2 className="urg-q" ref={titre} tabIndex={-1}>Aucun médecin libre à ce moment</h2>
          <p className="urg-sub">
            {resume}. Envoyez quand même votre demande : l'équipe {NOM_MARQUE} cherche un médecin pour vous et vous répond sur WhatsApp.
          </p>
          <div className="urg-espace" />
          <div className="urg-pied">
            <button type="button" className="urg-lien" onClick={retour}>Choisir un autre moment</button>
            <button type="button" className="urg-cta" onClick={() => { setMedecin('aucun'); aller(suivante('medecin')); }}>
              <i className="fa-solid fa-paper-plane" />Envoyer sans choisir de médecin
            </button>
          </div>
        </>
      );
    }
    return (
      <>
        <h2 className="urg-q" ref={titre} tabIndex={-1}>
          {liste.length > 1 ? `${liste.length} médecins disponibles` : '1 médecin disponible'}
        </h2>
        <p className="urg-sub" style={{ marginBottom: 14 }}>
          {resume}. Les mieux notés, au tarif de leur profil.
          {liste.length > 1 ? ` S'il n'est pas disponible, l'équipe vous propose l'un des ${liste.length - 1} autres.` : ''}
        </p>
        {erreur && <div className="urg-erreur">{erreur}</div>}
        <div className="urg-docs">
          {liste.map((m) => (
            <div key={m.medecin_id} className={`urg-doc ${medecin?.medecin_id === m.medecin_id ? 'sel' : ''}`}>
              <div className="urg-doc-h">
                <Photo m={m} />
                <div style={{ minWidth: 0 }}>
                  <b>{nomMedecin(m)}</b>
                  <div className="urg-doc-meta"><Note m={m} /></div>
                  <span className="urg-libre">{libelleCreneau(m)}</span>
                </div>
              </div>
              <div className="urg-doc-f">
                <span><span className="urg-prix-lbl">Consultation :</span><span className="urg-prix">{montant(m)}</span></span>
                <button type="button" className="urg-btn-sm" onClick={() => { setMedecin(m); aller(suivante('medecin')); }}>
                  Choisir <i className="fa-solid fa-arrow-right" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </>
    );
  };

  const coordOk = coord.nom.trim().split(/\s+/).filter(Boolean).length >= 2 && coord.telephone.replace(/\D/g, '').length >= 8 && coord.cgu && coord.whatsapp;
  const ecranCoord = () => (
    <>
      <div className="urg-ill"><span style={{ background: 'var(--urg-g1)', color: 'var(--urg-g6)' }}><i className="fa-brands fa-whatsapp" /></span></div>
      <h2 className="urg-q" ref={titre} tabIndex={-1}>Vos coordonnées</h2>
      <p className="urg-sub">La réponse de l'équipe et le lien de paiement arrivent sur WhatsApp.</p>
      <div className="urg-ligne-pc">
        <div className="urg-champ">
          <label htmlFor="urgNom">Nom et prénom</label>
          <input id="urgNom" value={coord.nom} onChange={(e) => setCoord((c) => ({ ...c, nom: e.target.value }))} placeholder="Ex. : Marie Atangana" autoComplete="name" maxLength={200} />
        </div>
        <div className="urg-champ">
          <label htmlFor="urgTel">Numéro WhatsApp</label>
          <div className="urg-tel">
            {indicatif && <span>{indicatif}</span>}
            <input id="urgTel" value={coord.telephone} onChange={(e) => setCoord((c) => ({ ...c, telephone: e.target.value }))} inputMode="tel" autoComplete="tel" placeholder="6 77 12 34 56" maxLength={20} />
          </div>
        </div>
      </div>
      <label className="urg-case">
        <input type="checkbox" checked={coord.cgu} onChange={(e) => setCoord((c) => ({ ...c, cgu: e.target.checked }))} />
        <span>J'accepte les <LiensLegaux />. Un compte {NOM_MARQUE} est créé avec mon nom et ce numéro ; son code PIN provisoire m'est envoyé sur WhatsApp.</span>
      </label>
      <label className="urg-case">
        <input type="checkbox" checked={coord.whatsapp} onChange={(e) => setCoord((c) => ({ ...c, whatsapp: e.target.checked }))} />
        <span>J'accepte d'être contacté(e) sur WhatsApp pour cette demande.</span>
      </label>
      <div className="urg-espace" />
      <div className="urg-pied">
        <button type="button" className="urg-lien" onClick={() => setConnexion(true)}>J'ai déjà un compte</button>
        <button type="button" className="urg-cta" disabled={!coordOk} onClick={() => aller('recap')}>Continuer</button>
      </div>
    </>
  );

  const ecranRecap = () => {
    const sans = medecin === 'aucun' || !medecin;
    const m = sans ? null : medecin;
    const nomPatient = connecte ? `${user?.prenom ?? ''} ${user?.nom ?? ''}`.trim() : coord.nom.trim();
    const tel = connecte ? user?.telephone : `${indicatif ?? ''} ${coord.telephone}`.trim();
    return (
      <>
        <h2 className="urg-q" ref={titre} tabIndex={-1}>Vérifier et envoyer</h2>
        <p className="urg-sub">Vous ne payez rien maintenant : seulement si le médecin accepte.</p>
        {erreur && (
          <div className="urg-erreur">
            {erreur}
            {/compte/i.test(erreur) && !connecte && (
              <> <button type="button" className="urg-lien" style={{ display: 'inline', width: 'auto', padding: 0, color: 'inherit', textDecoration: 'underline' }} onClick={() => setConnexion(true)}>Se connecter</button></>
            )}
          </div>
        )}
        <div className="urg-recap">
          {sans ? (
            <div className="urg-doc-h">
              <span className="urg-ph petit" style={{ background: 'var(--urg-am1)', color: 'var(--urg-am7)' }}><i className="fa-solid fa-magnifying-glass" /></span>
              <div><b>Médecin à trouver par l'équipe</b><small>{specialite?.nom} · {ville?.nom}</small></div>
            </div>
          ) : (
            <div className="urg-doc-h">
              <Photo m={m} petit />
              <div><b>{nomMedecin(m)}</b><small>{specialite?.nom} · {m.nombre_avis ? `${Number(m.note_moyenne).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} ★` : 'Nouveau'}</small></div>
            </div>
          )}
          <div className="urg-recap-ligne">
            <i className="fa-regular fa-calendar" />
            <b>{libelleQuand()}{m?.creneau?.debut ? ` · ${heureIci(m.creneau.debut, fuseau)}` : ''}</b>
            <button type="button" onClick={() => aller('quand')}>Modifier</button>
          </div>
          <div className="urg-recap-ligne">
            <i className="fa-solid fa-location-dot" />
            <span className="urg-attente">Cabinet, {ville?.nom} · adresse après paiement</span>
          </div>
          {!sans && (
            <div className="urg-recap-ligne">
              <i className="fa-solid fa-wallet" />Consultation : {montant(m)}
              {!depuisFiche && <button type="button" onClick={() => aller('medecin')}>Modifier</button>}
            </div>
          )}
          <div className="urg-recap-ligne">
            <i className="fa-regular fa-user" /><b>{nomPatient || '—'}</b>{tel ? <>&nbsp;· {tel}</> : null}
            {!connecte && <button type="button" onClick={() => aller('coord')}>Modifier</button>}
          </div>
        </div>
        <div className="urg-note"><i className="fa-solid fa-lock" />L'équipe {NOM_MARQUE} ne voit que votre nom, votre numéro et cette demande.</div>
        <div className="urg-note rg"><i className="fa-solid fa-phone" />Urgence vitale : appelez immédiatement les secours (numéros sur la page Urgences).</div>
        <div className="urg-espace" />
        <div className="urg-pied">
          <button type="button" className="urg-cta rouge" disabled={envoi} onClick={envoyer}>
            <i className="fa-solid fa-paper-plane" />{envoi ? 'Envoi…' : 'Envoyer ma demande urgente'}
          </button>
        </div>
      </>
    );
  };

  const ecranEnvoyee = () => {
    const u = resultat?.urgence;
    const qui = u?.medecin_choisi ? u.medecin_choisi.nom_complet : 'un médecin';
    return (
      <div className="urg-fini" style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
        <div className="ok"><i className="fa-solid fa-check" /></div>
        <h2 className="urg-q" ref={titre} tabIndex={-1}>Demande transmise</h2>
        <p className="urg-sub">
          L'équipe {NOM_MARQUE} contacte {qui} maintenant. Réponse sur WhatsApp{u?.numero ? ` (demande ${u.numero})` : ''}.
          {resultat?.compte_cree && ' Votre code PIN provisoire vous y a aussi été envoyé : vous le changerez à votre première connexion.'}
        </p>
        <ol className="urg-suite">
          <li className="fait"><b><i className="fa-solid fa-check" /></b>Demande reçue</li>
          <li><b>2</b>L'équipe appelle le médecin</li>
          <li><b>3</b>WhatsApp avec le lien de paiement (valable 24 h)</li>
          <li><b>4</b>Paiement, puis confirmation et facture</li>
        </ol>
        <div className="urg-espace" />
        <button type="button" className="urg-cta" style={{ maxWidth: 420 }} onClick={onFermer}>Fermer</button>
      </div>
    );
  };

  const ECRANS = {
    spec: ecranSpec, ville: ecranVille, quand: ecranQuand, precis: ecranPrecis,
    medecin: ecranMedecin, coord: ecranCoord, recap: ecranRecap, envoyee: ecranEnvoyee,
  };

  /* --------------------------- Colonne (PC) --------------------------- */
  const valeurs = {
    spec: specialite?.nom,
    ville: ville?.nom,
    quand: moment && libelleQuand(),
    precis: heure && libelleQuand(),
    medecin: medecin === 'aucun' ? "Choisi par l'équipe" : medecin ? nomMedecin(medecin) : null,
    coord: connecte ? 'Compte connecté' : coord.nom,
  };
  const lignesRail = etape === 'envoyee'
    ? [['envoyee', 'Demande envoyée', `${specialite?.nom ?? ''} · ${ville?.nom ?? ''}`, 'fait'],
       ['equipe', "Réponse de l'équipe", 'Sur WhatsApp', 'cour'],
       ['paiement', 'Paiement', 'Lien valable 24 h', ''],
       ['ok', 'Rendez-vous confirmé', 'Facture', '']]
    : [
        ...(depuisFiche ? [['medecin-fiche', 'Médecin', nomMedecin(medecinFiche), 'fait']] : []),
        ...flux.map((s, k) => {
          const i = flux.indexOf(etape);
          return [s, NOMS_ETAPES[s], k < i ? valeurs[s] : null, k < i ? 'fait' : k === i ? 'cour' : ''];
        }),
      ];

  const contenu = (
    <div className="urg-racine urg-voile" role="dialog" aria-modal="true" aria-label="Consultation urgente">
      <div className="urg-fond" onClick={onFermer} />
      <div className="urg-dlg">
        <aside className="urg-rail">
          <p className="urg-rail-t"><span />Consultation urgente</p>
          <p className="urg-rail-s">Réponse de l'équipe {NOM_MARQUE} sur WhatsApp. Vous ne payez que si le médecin accepte.</p>
          <ol>
            {lignesRail.map(([cle, b, s, etat], k) => {
              const cliquable = etat === 'fait' && etape !== 'envoyee' && flux.includes(cle) && !envoi;
              return (
                <li key={cle} className={`${etat}${cliquable ? ' cliquable' : ''}`} onClick={cliquable ? () => aller(cle) : undefined}>
                  <i>{etat === 'fait' ? '✓' : k + 1}</i>
                  <span><b>{b}</b>{s ? <small>{s}</small> : null}</span>
                </li>
              );
            })}
          </ol>
          <div className="urg-rail-pied"><i className="fa-solid fa-shield-heart" /><span>Urgence vitale : appelez immédiatement les secours.</span></div>
        </aside>
        <div className="urg-main">
          <div className="urg-top">
            <button type="button" className="urg-icone-btn urg-retour" aria-label="Retour" disabled={!historique.length || etape === 'envoyee'} onClick={retour}>
              <i className="fa-solid fa-arrow-left" />
            </button>
            <div className="urg-prog">
              <div className="urg-prog-lbl">
                <span>Consultation urgente</span>
                <span>{etape === 'envoyee' ? 'Envoyée' : `Étape ${Math.max(etapesAvant, 0) + 1} sur ${flux.length}`}</span>
              </div>
              <div className="urg-barre"><i style={{ width: `${progression}%` }} /></div>
            </div>
            <button type="button" className="urg-icone-btn" aria-label="Fermer" onClick={onFermer}>
              <i className="fa-solid fa-xmark" />
            </button>
          </div>
          <div className="urg-vue" key={etape}>{ECRANS[etape]?.()}</div>
        </div>
      </div>
      {connexion && (
        <ConnexionModale
          titre="Connectez-vous pour signaler votre urgence"
          onFermer={() => setConnexion(false)}
          onConnecte={() => {
            setConnexion(false);
            setHistorique((h) => h.filter((s) => s !== 'coord'));
            setEtape('recap');
          }}
        />
      )}
    </div>
  );
  return createPortal(contenu, document.body);
}
