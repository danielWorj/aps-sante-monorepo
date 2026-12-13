// src/pages/medecins/EtapesRdv.jsx
// Prise de rendez-vous du parcours mobile de la page Médecins
// (maquette mobile/medecins-ui.html) :
//   type     : au cabinet / téléconsultation (seulement si le médecin fait de
//              la vidéo ; la vidéo n'est ouverte qu'après une consultation
//              au cabinet — GET /medecins/:id/teleconsultation-possible) ;
//   creneau  : créneaux LIBRES de l'agenda du médecin (listerCreneauxLibres) ;
//   infos    : pour moi / pour un proche, nom, âge, numéro WhatsApp, motif.
//              « Envoyer ma demande » : PAS de paiement (décisions du
//              13/12/2026). Sans session : POST /auth/demande-rdv-express
//              (compte créé sans PIN, demande créée, code OTP sur WhatsApp) ;
//              connecté : POST /rendez-vous { confirmation_medecin: true } ;
//   otp      : code WhatsApp -> espace ouvert (session persistante) ; la
//              demande part alors chez le médecin (4 h pour confirmer) ;
//   envoye   : demande envoyée ; le lien de paiement arrivera sur WhatsApp
//              après la confirmation du médecin (page /rdv/:id/paiement).
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { Photo } from '../recherche/briques';
import { useAuth } from '../../context/AuthContext';
import { usePays } from '../../context/PaysContext';
import { enregistrerDernierNumero } from '../../lib/dernierNumero';
import { demanderRdvExpress } from '../../services/authService';
import {
  creerRendezVous, listerCreneauxLibres, MESSAGE_TELECONSULTATION_APRES_PHYSIQUE, MOTIF_RENDEZ_VOUS_LONGUEUR_MAX, teleconsultationPossible,
} from '../../services/medecinService';
import {
  dateHeureCabinet, dateHeureLisible, estCreneauPerdu, grouperParJour, heureCabinet, jourCabinet, plageRecherche,
} from '../../utils/creneaux';
import SaisieCodeWhatsapp from '../../components/auth/SaisieCodeWhatsapp';
import CaseAcceptationLegale from '../../components/legal/CaseAcceptationLegale';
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
      const mois = new Intl.DateTimeFormat('fr-FR', { month: 'short' }).format(d);
      return { iso, court, num: d.getDate(), mois, n: parJour.get(iso)?.length || 0 };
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
      <h1 className="rg-q is-sm">Voici les disponibilités du médecin</h1>
      <p className="rg-sub" style={{ marginBottom: 4 }}>Seuls les créneaux libres sont affichés.</p>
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
          <div className="mm-choix-lbl">Choisissez votre jour :</div>
          {jour && (
            <div className="mm-reste" aria-live="polite">
              <i className="fa-solid fa-clock" />
              <span>Il reste <b>{duJour.length} {duJour.length > 1 ? 'créneaux' : 'créneau'}</b> pour ce jour</span>
            </div>
          )}
          <div className="rg-chips mm-jours">
            {jours.map((j) => (
              <button type="button" key={j.iso} className={`rg-day mm-day ${jour === j.iso ? 'is-sel' : ''}`} disabled={!j.n}
                aria-label={j.n ? undefined : `${j.court} ${j.num} ${j.mois} : complet`}
                onClick={() => maj({ jour: j.iso, creneau: null })}>
                <small>{j.court}</small><b>{j.num}</b><em>{j.mois}</em>
              </button>
            ))}
          </div>
          <div className="mm-choix-lbl">Choisissez votre horaire :</div>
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
        {tele ? 'Téléconsultation en vidéo' : <span>Au cabinet{m.ville ? `, ${m.ville}` : ''} <span className="rg-lieu-attente">· adresse précisée par le médecin</span></span>}
        {modifiable && m.visio && <button type="button" className="mm-link mm-recap-mod" onClick={() => aller('type')}>Modifier</button>}
      </div>
      {m.tarif && <div className="rg-recap-row"><i className="fa-solid fa-wallet" />Consultation : <b>{montant(m.tarif)}</b></div>}
    </div>
  );
}

/* =====================================================================
 * Infos patient -> demande envoyée (sans paiement)
 * ===================================================================== */
export function InfosEtape({ rep, maj, aller }) {
  const { user, isAuthenticated } = useAuth();
  const { pays } = usePays();
  const [f, setF] = useState(() => ({
    qui: rep.qui || 'moi', lien: rep.lien || LIENS_PROCHE[0], procheNom: rep.procheNom || '', age: rep.age || '', sexe: rep.sexe || '',
    motif: rep.motif || '', titulaire: rep.titulaire || '', telephone: rep.telephone || '',
  }));
  const [cgu, setCgu] = useState(false);
  const [erreur, setErreur] = useState(null);
  const [envoi, setEnvoi] = useState(false);
  const enCours = useRef(false);
  const champ = (cle) => (e) => setF((x) => ({ ...x, [cle]: e.target.value }));

  const proche = f.qui === 'proche';
  const autreRole = isAuthenticated && user?.role && user.role !== 'patient';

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

  const envoyer = async () => {
    if (enCours.current) return;
    setErreur(null);
    if (proche && !f.procheNom.trim()) return setErreur('Indiquez le nom du patient.');
    if (!f.age.trim()) return setErreur(proche ? 'Indiquez l’âge du patient.' : 'Indiquez votre âge.');
    const noms = separerNomComplet(f.titulaire);
    if (!isAuthenticated) {
      if (!noms) return setErreur('Indiquez votre prénom et votre nom.');
      if (!f.telephone.trim()) return setErreur('Indiquez votre numéro WhatsApp.');
      if (!pays?.pays_id) return setErreur('Choisissez votre pays (écran Lieu).');
      if (!cgu) return setErreur('Acceptez les conditions pour continuer.');
    }
    enCours.current = true;
    setEnvoi(true);
    maj({ qui: f.qui, lien: f.lien, procheNom: f.procheNom, age: f.age, sexe: f.sexe, motif: f.motif, titulaire: f.titulaire, telephone: f.telephone });
    const motif = motifComplet();
    const demande = {
      medecin_id: rep.medecin.medecin_id,
      type_rdv: estTele(rep) ? 'teleconsultation' : 'physique',
      creneau_id: rep.creneau.creneau_id,
      ...(motif ? { motif } : {}),
    };
    try {
      if (isAuthenticated) {
        // Déjà connecté : la demande part tout de suite chez le médecin.
        const rdv = await creerRendezVous({ ...demande, confirmation_medecin: true });
        maj({ demande: { rdv_id: rdv.rdv_id, echeance: rdv.echeance_confirmation ?? null, otp: null } });
        aller('envoye', { remplacer: true });
      } else {
        const data = await demanderRdvExpress({
          ...demande, prenom: noms.prenom, nom: noms.nom, telephone: f.telephone.trim(), pays_id: pays.pays_id, accepte_cgu: true,
        });
        enregistrerDernierNumero(f.telephone.trim(), pays.code_iso2 ?? null);
        maj({
          demande: {
            rdv_id: data.rendez_vous?.rdv_id, echeance: data.echeance_confirmation ?? null,
            telephone: data.telephone, otp: data.otp || { envoye: false },
          },
        });
        aller('otp', { remplacer: true });
      }
    } catch (err) {
      if (estCreneauPerdu(err)) {
        maj({ creneau: null, erreurCreneau: err.message || "Ce créneau vient d'être pris : choisissez-en un autre." });
        aller('creneau', { remplacer: true });
        return;
      }
      setErreur(err?.message || 'La demande n’a pas pu être envoyée. Réessayez.');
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
        <div className="rg-field"><label htmlFor="mm-tel">Votre numéro WhatsApp</label>
          <div className="mm-tel">
            <span title={pays?.nom}>{pays?.code_iso2 ?? '—'}</span>
            <input id="mm-tel" type="tel" inputMode="tel" autoComplete="tel" value={f.telephone} placeholder="6 90 12 34 56"
              onChange={(e) => setF((x) => ({ ...x, telephone: e.target.value }))} />
          </div>
        </div>
      )}

      <div className="rg-field"><label htmlFor="mm-motif">Motif (facultatif)</label>
        <textarea id="mm-motif" placeholder="Ex. : fièvre depuis 3 jours" value={f.motif} maxLength={500} onChange={champ('motif')} />
      </div>

      <div className="mm-sans-paiement">
        <i className="fa-solid fa-hand-holding-medical" />
        <span><b>Rien à payer maintenant</b>Le médecin confirme d&apos;abord votre rendez-vous. Vous recevez ensuite sur WhatsApp le lien pour payer.</span>
      </div>
      <div className="rg-note"><i className="fa-solid fa-lock" />Seul le médecin choisi voit ces informations.</div>

      {!isAuthenticated && <CaseAcceptationLegale id="mm-cgu" className="form-check mm-cgu" checked={cgu} onChange={setCgu} />}
      {erreur && <div className="rg-note-err">{erreur}</div>}

      {autreRole ? (
        <div className="rg-note-err">Ce compte n&apos;est pas un compte patient : connectez-vous avec un compte patient pour réserver.</div>
      ) : (
        <button type="button" className="rg-cta" disabled={envoi} onClick={envoyer}>
          {envoi ? <><i className="fa-solid fa-spinner fa-spin" /> Envoi de la demande…</> : <><i className="fa-solid fa-paper-plane" /> Envoyer ma demande</>}
        </button>
      )}
    </>
  );
}

/* =====================================================================
 * Code WhatsApp : ouvre l'espace, la demande part chez le médecin
 * ===================================================================== */
export function OtpEtape({ rep, maj, aller }) {
  const d = rep.demande;
  return (
    <>
      <div className="mm-demande-ok">
        <i className="fa-solid fa-circle-check" />
        <span><b>Votre demande est créée</b>Dernière étape : entrez le code reçu sur WhatsApp pour ouvrir votre espace et l&apos;envoyer au médecin.</span>
      </div>
      <h1 className="rg-q is-sm">Votre code WhatsApp</h1>
      <SaisieCodeWhatsapp
        telephone={d.telephone}
        telephoneMasque={d.otp?.telephone_masque}
        envoiInitial={d.otp}
        onConnecte={(data) => {
          maj({ demande: { ...d, otp: null, echeance: null, transmise: (data?.demandes_transmises || []).includes(d.rdv_id) } });
          aller('envoye', { remplacer: true });
        }}
      />
    </>
  );
}

/* =====================================================================
 * Demande envoyée : attente de la confirmation du médecin
 * ===================================================================== */
export function EnvoyeEtape({ rep, maj, aller }) {
  const d = rep.demande;
  const m = rep.medecin;
  // OTP validé trop tard : la demande avait expiré (créneau libéré).
  const expiree = d.transmise === false;
  const nouvelleRecherche = () => { maj({ demande: null, creneau: null, jour: null }); aller('liste'); };

  if (expiree) {
    return (
      <div className="rg-noresult">
        <b style={{ display: 'block', color: 'var(--rg-ink)', marginBottom: 4 }}>Votre espace est ouvert, mais la demande a expiré</b>
        Le code a été saisi après le délai de 30 minutes : le créneau a été libéré.
        <button type="button" className="rg-cta" onClick={() => { maj({ demande: null, creneau: null }); aller('creneau'); }}>Choisir un nouveau créneau</button>
      </div>
    );
  }

  return (
    <>
      <div className="mm-envoye">
        <span className="mm-envoye-ic"><i className="fa-solid fa-paper-plane" /></span>
        <h1 className="mm-q">Demande envoyée au {m?.nom || 'médecin'}</h1>
        <p className="rg-sub" style={{ textAlign: 'center' }}>{rep.creneau ? dateHeureCabinet(rep.creneau) : ''}</p>
      </div>
      <ol className="mm-suite">
        <li className="is-fait"><span><i className="fa-solid fa-check" /></span><div><b>Demande envoyée</b>Votre espace patient est ouvert.</div></li>
        <li className="is-en-cours"><span><i className="fa-solid fa-hourglass-half" /></span><div><b>Confirmation du médecin</b>Il a 4 h pour répondre{estTele(rep) ? '.' : ' et vous indiquer le lieu.'}</div></li>
        <li><span><i className="fa-brands fa-whatsapp" /></span><div><b>Lien de paiement sur WhatsApp</b>Payez par Mobile Money ou carte pour garder le rendez-vous.</div></li>
      </ol>
      {d.echeance && <div className="rg-note"><i className="fa-solid fa-clock" />Réponse du médecin au plus tard le {dateHeureLisible(d.echeance)}.</div>}
      <div className="rg-note"><i className="fa-solid fa-circle-info" />Si le médecin ne peut pas, vous serez prévenu et d&apos;autres médecins vous seront proposés.</div>
      <div className="rg-spacer" />
      <Link to="/portail/patient-rdv" className="rg-cta"><i className="fa-solid fa-user" /> Voir mon espace</Link>
      <button type="button" className="rg-cta is-ghost" style={{ marginTop: 8 }} onClick={nouvelleRecherche}>Retour aux médecins</button>
    </>
  );
}
