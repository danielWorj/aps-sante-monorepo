// src/pages/medecins/EtapesRdv.jsx
// Prise de rendez-vous du parcours mobile de la page Médecins
// (maquette mobile/medecins-ui.html) :
//   type     : au cabinet / téléconsultation (seulement si le médecin fait de
//              la vidéo ; la vidéo n'est ouverte qu'après une consultation
//              au cabinet — GET /medecins/:id/teleconsultation-possible) ;
//   creneau  : créneaux LIBRES de l'agenda du médecin (listerCreneauxLibres) ;
//   infos    : pour moi / pour un proche, motif. Sans compte : nom + numéro
//              WhatsApp, vérification du numéro par WhatsApp quand elle est
//              disponible, puis compte créé SANS code PIN à choisir : le
//              serveur attribue un PIN provisoire et l'envoie sur WhatsApp
//              (POST /auth/register-express { pin_par_whatsapp: true }).
//              Le RDV est ensuite réservé (POST /rendez-vous) ;
//   paiement : facture et moyens de paiement existants (ChoixMoyenPaiement,
//              PaiementMobileMoney) ; la confirmation s'affiche sur
//              /paiement/succes, comme partout sur le site.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { Photo } from '../recherche/briques';
import { useAuth } from '../../context/AuthContext';
import { usePays } from '../../context/PaysContext';
import { useConfigurationConnexion } from '../../hooks/useConfigurationConnexion';
import { enregistrerDernierNumero } from '../../lib/dernierNumero';
import { inscrirePatientExpress } from '../../services/authService';
import {
  creerRendezVous, listerCreneauxLibres, MESSAGE_TELECONSULTATION_APRES_PHYSIQUE, MOTIF_RENDEZ_VOUS_LONGUEUR_MAX, teleconsultationPossible,
} from '../../services/medecinService';
import {
  dateHeureCabinet, dateHeureLisible, estCreneauPerdu, grouperParJour, heureCabinet, jourCabinet, plageRecherche,
} from '../../utils/creneaux';
import VerificationTelephone from '../../components/auth/VerificationTelephone';
import ConnexionModale from '../../components/auth/ConnexionModale';
import CaseAcceptationLegale from '../../components/legal/CaseAcceptationLegale';
import ChoixMoyenPaiement from '../../components/paiement/ChoixMoyenPaiement';
import PaiementMobileMoney from '../../components/paiement/PaiementMobileMoney';
import { montant, separerNomComplet } from './outils';

const NB_JOURS = 14;
const PERIODES = [
  { id: 'matin', libelle: 'Matin', icone: 'fa-sun', garde: (h) => h < '12:00' },
  { id: 'aprem', libelle: 'Après-midi', icone: 'fa-cloud-sun', garde: (h) => h >= '12:00' && h < '17:00' },
  { id: 'soir', libelle: 'Soirée', icone: 'fa-moon', garde: (h) => h >= '17:00' },
];
const LIENS_PROCHE = ['Enfant', 'Parent', 'Conjoint(e)', 'Autre'];

const pad = (n) => String(n).padStart(2, '0');
const isoJour = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const estTele = (rep) => rep.type === 'teleconsultation';

/** En-tête compact : le médecin choisi, lien vers son profil. */
function MiniMedecin({ rep, aller, suffixe }) {
  const m = rep.medecin;
  return (
    <div className="mm-mini">
      <Photo url={m.photo_url} taille={40} icone="fa-user" />
      <span style={{ minWidth: 0, flex: 1 }}>
        <b>{m.nom}</b>
        <small>{[m.specialite, m.tarif ? montant(m.tarif) : null, suffixe].filter(Boolean).join(' · ')}</small>
      </span>
      <button type="button" className="mm-link" onClick={() => aller('profil')}>Profil</button>
    </div>
  );
}

/* =====================================================================
 * Type de consultation
 * ===================================================================== */
export function TypeEtape({ rep, maj, aller }) {
  const { isAuthenticated } = useAuth();
  const id = rep.medecin.medecin_id;
  // Téléconsultation : seulement après une consultation au cabinet avec ce
  // médecin (un visiteur sans compte n'en a encore eu aucune).
  const [tele, setTele] = useState({ id: null, possible: false });
  useEffect(() => {
    if (!isAuthenticated) return undefined;
    let annule = false;
    teleconsultationPossible(id)
      .then((r) => { if (!annule) setTele({ id, possible: Boolean(r?.possible) }); })
      .catch(() => { if (!annule) setTele({ id, possible: false }); });
    return () => { annule = true; };
  }, [id, isAuthenticated]);
  const telePossible = isAuthenticated && tele.id === id && tele.possible;

  const choisir = (type) => {
    maj({ type, jour: null, creneau: null, erreurCreneau: null });
    setTimeout(() => aller('creneau'), 160);
  };

  return (
    <>
      <MiniMedecin rep={rep} aller={aller} />
      <h1 className="rg-q is-sm">Comment voulez-vous consulter ?</h1>
      <p className="rg-sub">La téléconsultation se fait en vidéo, sans vous déplacer.</p>
      <div className="rg-choices">
        <button type="button" className={`rg-choice ${rep.type === 'physique' ? 'is-sel' : ''}`} onClick={() => choisir('physique')}>
          <span className="rg-ic rg-t-vert"><i className="fa-solid fa-house-medical" /></span>
          <span><b>Au cabinet</b><small>{rep.medecin.ville ? `Je me déplace chez le médecin, ${rep.medecin.ville}` : 'Je me déplace chez le médecin'}</small></span>
          <i className="fa-solid fa-chevron-right rg-chev" />
        </button>
        <button type="button" className={`rg-choice ${rep.type === 'teleconsultation' ? 'is-sel' : ''} ${telePossible ? '' : 'is-off'}`}
          disabled={!telePossible} onClick={() => choisir('teleconsultation')}>
          <span className="rg-ic rg-t-violet"><i className="fa-solid fa-video" /></span>
          <span><b>Téléconsultation</b><small>{telePossible ? 'En vidéo depuis mon téléphone' : MESSAGE_TELECONSULTATION_APRES_PHYSIQUE}</small></span>
          {telePossible && <i className="fa-solid fa-chevron-right rg-chev" />}
        </button>
      </div>
    </>
  );
}

/* =====================================================================
 * Créneau : jours (avec nombre de créneaux libres), puis heures
 * ===================================================================== */
export function CreneauEtape({ rep, maj, aller }) {
  const id = rep.medecin.medecin_id;
  const [etat, setEtat] = useState({ id: null, liste: [], erreur: null });
  useEffect(() => {
    let annule = false;
    const { date_debut, date_fin } = plageRecherche();
    listerCreneauxLibres(id, date_debut, date_fin)
      .then((l) => { if (!annule) setEtat({ id, liste: l || [], erreur: null }); })
      .catch((err) => { if (!annule) setEtat({ id, liste: [], erreur: err?.message || 'Impossible de charger les disponibilités du médecin.' }); });
    return () => { annule = true; };
  }, [id]);

  const chargement = etat.id !== id;
  const parJour = useMemo(() => grouperParJour(etat.liste), [etat.liste]);

  // Les 14 prochains jours (complets grisés) ; si aucun n'a de créneau libre,
  // les 14 prochains jours qui en ont.
  const jours = useMemo(() => {
    const prochains = Array.from({ length: NB_JOURS }, (_, i) => { const d = new Date(); d.setDate(d.getDate() + i); return isoJour(d); });
    const liste = prochains.some((j) => parJour.has(j)) ? prochains : [...parJour.keys()].slice(0, NB_JOURS);
    const auj = isoJour(new Date());
    const demain = new Date();
    demain.setDate(demain.getDate() + 1);
    const dem = isoJour(demain);
    return liste.map((iso) => {
      const d = new Date(`${iso}T00:00:00`);
      const court = iso === auj ? 'Auj.' : iso === dem ? 'Dem.' : new Intl.DateTimeFormat('fr-FR', { weekday: 'short' }).format(d);
      return { iso, court, num: d.getDate(), n: parJour.get(iso)?.length || 0 };
    });
  }, [parJour]);

  const jour = rep.jour && parJour.has(rep.jour) ? rep.jour : jours.find((j) => j.n)?.iso ?? null;
  const duJour = jour ? parJour.get(jour) || [] : [];
  const choisi = rep.creneau && duJour.some((c) => c.creneau_id === rep.creneau.creneau_id) ? rep.creneau : null;

  const choisir = (c) => maj({
    jour,
    creneau: { creneau_id: c.creneau_id, debut: c.debut, date: jourCabinet(c), horaire: { heure_debut: heureCabinet(c) } },
    erreurCreneau: null,
  });

  if (chargement) return <><MiniMedecin rep={rep} aller={aller} /><div className="rg-skel" /></>;

  return (
    <>
      <MiniMedecin rep={rep} aller={aller} suffixe={estTele(rep) ? 'Vidéo' : 'Cabinet'} />
      <h1 className="rg-q is-sm">Choisissez un créneau</h1>
      <p className="rg-sub" style={{ marginBottom: 10 }}>Seuls les créneaux libres du médecin sont affichés.</p>
      {rep.erreurCreneau && <div className="rg-note-err">{rep.erreurCreneau}</div>}
      {etat.erreur && <div className="rg-note-err">{etat.erreur}</div>}

      {!etat.erreur && !parJour.size ? (
        <div className="rg-noresult">
          <b style={{ display: 'block', color: 'var(--rg-ink)', marginBottom: 4 }}>Aucun créneau libre pour le moment</b>
          Proposez au médecin un jour et une heure : il a 24 h pour répondre.
          <Link to={`/rendez-vous/${id}?type=${estTele(rep) ? 'teleconsultation' : 'physique'}`} className="rg-cta">
            <i className="fa-solid fa-paper-plane" /> Proposer un jour et une heure
          </Link>
          <button type="button" className="rg-cta is-ghost" onClick={() => aller('liste')}>Voir d&apos;autres médecins</button>
        </div>
      ) : (
        <>
          <div className="rg-lbl" style={{ marginTop: 4 }}>Jour</div>
          <div className="rg-chips">
            {jours.map((j) => (
              <button type="button" key={j.iso} className={`rg-day mm-day ${jour === j.iso ? 'is-sel' : ''}`} disabled={!j.n}
                onClick={() => maj({ jour: j.iso, creneau: null })}>
                <small>{j.court}</small><b>{j.num}</b><em>{j.n ? `${j.n} libre${j.n > 1 ? 's' : ''}` : 'complet'}</em>
              </button>
            ))}
          </div>
          {PERIODES.map((p) => {
            const liste = duJour.filter((c) => p.garde(heureCabinet(c)));
            return (
              <div key={p.id}>
                <div className="mm-period"><i className={`fa-solid ${p.icone}`} />{p.libelle}</div>
                {liste.length ? (
                  <div className="rg-hours">
                    {liste.map((c) => (
                      <button type="button" key={c.creneau_id} className={`rg-hour ${choisi?.creneau_id === c.creneau_id ? 'is-sel' : ''}`} onClick={() => choisir(c)}>
                        {heureCabinet(c)}
                      </button>
                    ))}
                  </div>
                ) : <div className="mm-no-slot">Aucun créneau libre</div>}
              </div>
            );
          })}
          <div className="rg-spacer" />
          <button type="button" className="rg-cta" style={{ marginTop: 16 }} disabled={!choisi} onClick={() => aller('infos')}>
            {choisi ? `Continuer · ${dateHeureCabinet(choisi)}` : 'Choisissez une heure'}
          </button>
        </>
      )}
    </>
  );
}

/* =====================================================================
 * Récapitulatif (infos patient, paiement)
 * ===================================================================== */
function Recapitulatif({ rep, aller, modifiable }) {
  const m = rep.medecin;
  const tele = estTele(rep);
  return (
    <div className="rg-recap">
      <div className="rg-card-h">
        <Photo url={m.photo_url} taille={44} icone="fa-user" />
        <div style={{ minWidth: 0 }}><b>{m.nom}</b><small>{m.specialite}</small></div>
      </div>
      <div className="rg-recap-row">
        <i className="fa-solid fa-calendar" /><b>{dateHeureCabinet(rep.creneau)}</b>
        {modifiable && <button type="button" className="mm-link mm-recap-mod" onClick={() => aller('creneau')}>Modifier</button>}
      </div>
      <div className="rg-recap-row">
        <i className={`fa-solid ${tele ? 'fa-video' : 'fa-location-dot'}`} />
        {tele ? 'Téléconsultation en vidéo' : <span>Au cabinet{m.ville ? `, ${m.ville}` : ''} <span className="rg-lieu-attente">· adresse exacte confirmée après paiement</span></span>}
        {modifiable && m.visio && <button type="button" className="mm-link mm-recap-mod" onClick={() => aller('type')}>Modifier</button>}
      </div>
      {m.tarif && <div className="rg-recap-row"><i className="fa-solid fa-wallet" />Consultation : <b>{montant(m.tarif)}</b></div>}
    </div>
  );
}

/* =====================================================================
 * Infos patient + compte (PIN envoyé par WhatsApp) + réservation
 * ===================================================================== */
export function InfosEtape({ rep, maj, aller }) {
  const { user, isAuthenticated, ouvrirSession } = useAuth();
  const { pays } = usePays();
  const config = useConfigurationConnexion();
  const [f, setF] = useState(() => ({
    qui: rep.qui || 'moi', lien: rep.lien || LIENS_PROCHE[0], procheNom: rep.procheNom || '', age: rep.age || '', sexe: rep.sexe || '',
    motif: rep.motif || '', titulaire: '', telephone: '',
  }));
  const [preuve, setPreuve] = useState(null);
  const [cgu, setCgu] = useState(false);
  const [erreur, setErreur] = useState(null);
  const [envoi, setEnvoi] = useState(false);
  const [connexion, setConnexion] = useState(false);
  const enCours = useRef(false);
  const champ = (cle) => (e) => setF((x) => ({ ...x, [cle]: e.target.value }));

  const proche = f.qui === 'proche';
  const autreRole = isAuthenticated && user?.role && user.role !== 'patient';
  // Vérification du numéro : par WhatsApp quand c'est possible (code reçu,
  // ou WhatsApp inversé) ; exigée dès qu'un moyen de vérifier existe.
  const canauxWhatsapp = (config?.canaux || []).filter((c) => c.startsWith('whatsapp'));
  const canauxVerif = canauxWhatsapp.length ? canauxWhatsapp : (config?.verification_telephone ? config.canaux || [] : []);
  const verificationRequise = !isAuthenticated && canauxVerif.length > 0;

  // Nom, âge et sexe du patient accompagnent la demande (motif) : le RDV
  // reste rattaché au compte de la personne qui réserve.
  const motifComplet = () => {
    const details = [f.age ? `${f.age} ans` : null, f.sexe ? f.sexe.toLowerCase() : null].filter(Boolean).join(', ');
    const lignes = [];
    if (proche) lignes.push(`Rendez-vous pour : ${f.procheNom.trim()} (${[f.lien.toLowerCase(), details].filter(Boolean).join(', ')})`);
    else if (details) lignes.push(`Patient : ${details}`);
    if (f.motif.trim()) lignes.push(f.motif.trim());
    return lignes.join('\n').slice(0, MOTIF_RENDEZ_VOUS_LONGUEUR_MAX);
  };

  const reserver = async () => {
    const motif = motifComplet();
    try {
      const rdv = await creerRendezVous({
        medecin_id: rep.medecin.medecin_id,
        type_rdv: estTele(rep) ? 'teleconsultation' : 'physique',
        creneau_id: rep.creneau.creneau_id,
        ...(motif ? { motif } : {}),
      });
      maj({ rdv: { rdv_id: rdv.rdv_id, echeance_confirmation: rdv.echeance_confirmation ?? null, code_unique: rdv.code_unique ?? null } });
      aller('paiement', { remplacer: true });
    } catch (err) {
      if (estCreneauPerdu(err)) {
        maj({ creneau: null, erreurCreneau: err.message || "Ce créneau vient d'être pris : choisissez-en un autre." });
        aller('creneau', { remplacer: true });
        return;
      }
      setErreur(err?.message || 'La réservation a échoué. Réessayez.');
    }
  };

  const continuer = async () => {
    if (enCours.current) return;
    setErreur(null);
    if (proche && !f.procheNom.trim()) return setErreur('Indiquez le nom du patient.');
    const noms = separerNomComplet(f.titulaire);
    if (!isAuthenticated) {
      if (!noms) return setErreur('Indiquez votre prénom et votre nom.');
      if (!f.telephone.trim()) return setErreur('Indiquez votre numéro WhatsApp.');
      if (!pays?.pays_id) return setErreur('Choisissez votre pays (écran Lieu).');
      if (verificationRequise && !preuve) return setErreur('Vérifiez d’abord votre numéro WhatsApp.');
      if (!cgu) return setErreur('Acceptez les conditions pour continuer.');
    }
    enCours.current = true;
    setEnvoi(true);
    maj({ qui: f.qui, lien: f.lien, procheNom: f.procheNom, age: f.age, sexe: f.sexe, motif: f.motif });
    try {
      if (!isAuthenticated) {
        const data = await inscrirePatientExpress({
          prenom: noms.prenom, nom: noms.nom, telephone: f.telephone.trim(), pays_id: pays.pays_id,
          pin_par_whatsapp: true, accepte_cgu: true, ...(preuve && { preuve_telephone: preuve }),
        });
        enregistrerDernierNumero(f.telephone.trim(), pays.code_iso2 ?? null);
        ouvrirSession(data);
        maj({ pinEnvoye: data.pin_envoye ? f.telephone.trim() : false });
      }
      await reserver();
    } catch (err) {
      if (err?.status === 409) {
        setErreur('Ce numéro a déjà un compte : connectez-vous avec votre code PIN pour continuer.');
        setConnexion(true);
      } else {
        setErreur(err?.message || 'La création du compte a échoué. Réessayez.');
      }
    } finally {
      enCours.current = false;
      setEnvoi(false);
    }
  };

  return (
    <>
      <h1 className="rg-q is-sm">Vos informations</h1>
      <p className="rg-sub">Vérifiez le rendez-vous, puis indiquez qui consulte.</p>
      <Recapitulatif rep={rep} aller={aller} modifiable />

      {isAuthenticated && !autreRole && (
        <div className="rg-compte" style={{ padding: '10px 12px' }}>
          <h3 style={{ margin: 0, fontSize: 13 }}><i className="fa-solid fa-circle-check" />Connecté : {`${user?.prenom ?? ''} ${user?.nom ?? ''}`.trim()}{user?.telephone ? ` · ${user.telephone}` : ''}</h3>
        </div>
      )}

      <div className="rg-lbl" style={{ marginTop: 0 }}>Pour qui ?</div>
      <div className="mm-seg">
        <button type="button" className={!proche ? 'is-sel' : ''} onClick={() => setF((x) => ({ ...x, qui: 'moi' }))}><i className="fa-solid fa-user" />Pour moi</button>
        <button type="button" className={proche ? 'is-sel' : ''} onClick={() => setF((x) => ({ ...x, qui: 'proche' }))}><i className="fa-solid fa-user-group" />Pour un proche</button>
      </div>

      {proche && (
        <>
          <div className="rg-field"><label htmlFor="mm-lien">Lien avec vous</label>
            <select id="mm-lien" value={f.lien} onChange={champ('lien')}>{LIENS_PROCHE.map((l) => <option key={l}>{l}</option>)}</select>
          </div>
          <div className="rg-field"><label htmlFor="mm-proche">Nom et prénom du patient</label>
            <input id="mm-proche" value={f.procheNom} onChange={champ('procheNom')} autoComplete="off" placeholder="Ex. : Junior Ngono" />
          </div>
        </>
      )}
      {!isAuthenticated && (
        <div className="rg-field"><label htmlFor="mm-titulaire">{proche ? 'Votre nom et prénom' : 'Nom et prénom'}</label>
          <input id="mm-titulaire" value={f.titulaire} onChange={champ('titulaire')} autoComplete="name" placeholder="Ex. : Aminata Ngono" />
        </div>
      )}
      <div className="rg-row2">
        <div className="rg-field"><label htmlFor="mm-age">Âge{proche ? ' du patient' : ''}</label>
          <input id="mm-age" value={f.age} inputMode="numeric" placeholder="Ex. : 34" onChange={(e) => setF((x) => ({ ...x, age: e.target.value.replace(/\D/g, '').slice(0, 3) }))} />
        </div>
        <div className="rg-field"><label htmlFor="mm-sexe">Sexe</label>
          <select id="mm-sexe" value={f.sexe} onChange={champ('sexe')}><option value="">Choisir</option><option>Femme</option><option>Homme</option></select>
        </div>
      </div>

      {!isAuthenticated && (
        <>
          <div className="rg-field"><label htmlFor="mm-tel">Votre numéro WhatsApp</label>
            <div className="mm-tel">
              <span title={pays?.nom}>{pays?.code_iso2 ?? '—'}</span>
              <input id="mm-tel" type="tel" inputMode="tel" autoComplete="tel" value={f.telephone} placeholder="6 90 12 34 56"
                onChange={(e) => { setF((x) => ({ ...x, telephone: e.target.value })); setPreuve(null); }} />
            </div>
          </div>
          {verificationRequise && (
            <div className="mm-verif">
              <VerificationTelephone telephone={f.telephone} pays_iso2={pays?.code_iso2 ?? null} objet="inscription"
                canaux={canauxVerif} preuve={preuve} onPreuve={setPreuve} />
            </div>
          )}
          <div className="rg-note"><i className="fa-brands fa-whatsapp" /><span>
            Votre code PIN d&apos;accès à l&apos;espace patient vous est envoyé sur WhatsApp : pas de code à inventer.{' '}
            <button type="button" className="mm-link" onClick={() => setConnexion(true)}>J&apos;ai déjà un compte</button>
          </span></div>
        </>
      )}

      <div className="rg-field"><label htmlFor="mm-motif">Motif (facultatif)</label>
        <textarea id="mm-motif" placeholder="Ex. : fièvre depuis 3 jours" value={f.motif} maxLength={500} onChange={champ('motif')} />
      </div>
      <div className="rg-note"><i className="fa-solid fa-lock" />Seul le médecin choisi voit ces informations.</div>

      {!isAuthenticated && <CaseAcceptationLegale id="mm-cgu" className="form-check mm-cgu" checked={cgu} onChange={setCgu} />}
      {erreur && <div className="rg-note-err">{erreur}</div>}

      {autreRole ? (
        <div className="rg-note-err">Ce compte n&apos;est pas un compte patient : connectez-vous avec un compte patient pour réserver.</div>
      ) : (
        <button type="button" className="rg-cta" disabled={envoi} onClick={continuer}>
          {envoi ? <><i className="fa-solid fa-spinner fa-spin" /> Réservation…</> : 'Continuer vers le paiement'}
        </button>
      )}

      {connexion && (
        <ConnexionModale
          onFermer={() => setConnexion(false)}
          onConnecte={async () => {
            setConnexion(false);
            setErreur(null);
            setEnvoi(true);
            try { await reserver(); } finally { setEnvoi(false); }
          }}
        />
      )}
    </>
  );
}

/* =====================================================================
 * Paiement
 * ===================================================================== */
function useSecondesRestantes(echeance) {
  const calcul = () => (echeance ? Math.floor((new Date(echeance).getTime() - Date.now()) / 1000) : null);
  const [s, setS] = useState(calcul);
  useEffect(() => {
    if (!echeance) return undefined;
    const t = setInterval(() => setS(Math.floor((new Date(echeance).getTime() - Date.now()) / 1000)), 1000);
    return () => clearInterval(t);
  }, [echeance]);
  return s;
}

export function PaiementEtape({ rep, maj, aller }) {
  const { user } = useAuth();
  const [choix, setChoix] = useState(false);
  const [momo, setMomo] = useState(false);
  const restantes = useSecondesRestantes(rep.rdv.echeance_confirmation);
  const expire = restantes !== null && restantes <= 0;

  let delai = null;
  if (restantes !== null && !expire) {
    delai = restantes < 3600
      ? `${pad(Math.floor(restantes / 60))}:${pad(restantes % 60)}`
      : `jusqu'au ${dateHeureLisible(rep.rdv.echeance_confirmation)}`;
  }

  return (
    <>
      <h1 className="rg-q is-sm">Paiement</h1>
      {delai && <span className="mm-timer"><i className="fa-solid fa-clock" />Créneau réservé pour vous : {delai}</span>}
      {rep.pinEnvoye && (
        <div className="mm-pin-ok">
          <i className="fa-brands fa-whatsapp" />
          <span><b>Votre compte est créé</b>Votre code PIN vous a été envoyé sur WhatsApp au {rep.pinEnvoye}. Il vous servira à vous connecter pour suivre ce rendez-vous.</span>
        </div>
      )}
      {rep.pinEnvoye === false && (
        <div className="rg-note"><i className="fa-solid fa-circle-info" />Votre compte est créé. Le code PIN n&apos;a pas pu partir sur WhatsApp : utilisez « Code PIN oublié » à la connexion.</div>
      )}
      <Recapitulatif rep={rep} aller={aller} />
      {expire ? (
        <div className="rg-noresult">
          Le délai de paiement est dépassé : le créneau a été libéré.
          <button type="button" className="rg-cta" onClick={() => { maj({ rdv: null, creneau: null }); aller('creneau', { remplacer: true }); }}>Choisir un autre créneau</button>
        </div>
      ) : (
        <>
          <div className="rg-note"><i className="fa-solid fa-receipt" />Vous verrez la facture détaillée (consultation et frais) avant de valider. Le rendez-vous est confirmé dès le paiement.</div>
          <div className="rg-note"><i className="fa-solid fa-shield-halved" />Remboursé si le médecin annule le rendez-vous.</div>
          <div className="rg-spacer" />
          <button type="button" className="rg-cta" onClick={() => setChoix(true)}><i className="fa-solid fa-lock" /> Choisir mon moyen de paiement</button>
        </>
      )}
      {choix && (
        <ChoixMoyenPaiement
          rdvId={rep.rdv.rdv_id}
          onFermer={() => setChoix(false)}
          onChoisirMobileMoney={() => { setChoix(false); setMomo(true); }}
        />
      )}
      {momo && <PaiementMobileMoney rdvId={rep.rdv.rdv_id} telephoneInitial={user?.telephone || rep.pinEnvoye || ''} onFermer={() => setMomo(false)} />}
    </>
  );
}
