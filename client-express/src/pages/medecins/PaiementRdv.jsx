// src/pages/medecins/PaiementRdv.jsx
//
// /rdv/:rdvId/paiement — page ouverte par le lien WhatsApp envoyé au patient
// quand le médecin a confirmé sa demande (décisions du 13/12/2026).
//   - pas connecté sur cet appareil : numéro WhatsApp puis code OTP ;
//   - en attente du médecin : rien à payer encore ;
//   - confirmé : délai de paiement restant, facture et moyens de paiement
//     existants (ChoixMoyenPaiement, PaiementMobileMoney ; confirmation sur
//     /paiement/succes) ;
//   - payé, annulé ou expiré : l'état et la suite.
import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';

import '../recherche/recherche.css';
import './parcours-medecins.css';
import { Photo } from '../recherche/briques';
import { useAuth } from '../../context/AuthContext';
import { usePays } from '../../context/PaysContext';
import { lireDernierNumero } from '../../lib/dernierNumero';
import { envoyerOtpConnexion } from '../../services/authService';
import { obtenirRendezVous } from '../../services/medecinService';
import { dateHeureLisible } from '../../utils/creneaux';
import SaisieCodeWhatsapp from '../../components/auth/SaisieCodeWhatsapp';
import ChoixMoyenPaiement from '../../components/paiement/ChoixMoyenPaiement';
import PaiementMobileMoney from '../../components/paiement/PaiementMobileMoney';
import { montant } from './outils';

const pad = (n) => String(n).padStart(2, '0');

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

/* ---------- Identification : numéro puis code WhatsApp ---------- */
function Identification() {
  const { pays } = usePays();
  const [telephone, setTelephone] = useState(() => lireDernierNumero()?.telephone || '');
  const [envoi, setEnvoi] = useState(null); // réponse de l'envoi du code
  const [erreur, setErreur] = useState(null);
  const [attente, setAttente] = useState(false);

  const recevoir = async () => {
    if (!telephone.trim()) return setErreur('Indiquez votre numéro WhatsApp.');
    setErreur(null);
    setAttente(true);
    try {
      const r = await envoyerOtpConnexion(telephone.trim(), pays?.code_iso2 ?? null);
      setEnvoi({ envoye: true, ...r });
    } catch (err) {
      setErreur(err?.message || "Le code n'a pas pu être envoyé.");
    } finally {
      setAttente(false);
    }
  };

  if (envoi) {
    return (
      <>
        <h1 className="rg-q is-sm">Votre code WhatsApp</h1>
        <SaisieCodeWhatsapp telephone={telephone.trim()} telephoneMasque={envoi.telephone_masque} envoiInitial={envoi} />
        <button type="button" className="mm-link" style={{ marginTop: 10 }} onClick={() => setEnvoi(null)}>Changer de numéro</button>
      </>
    );
  }
  return (
    <>
      <h1 className="rg-q is-sm">Payer mon rendez-vous</h1>
      <p className="rg-sub">Pour votre sécurité, confirmez votre numéro : vous allez recevoir un code sur WhatsApp.</p>
      <div className="rg-field"><label htmlFor="pr-tel">Votre numéro WhatsApp</label>
        <div className="mm-tel">
          <span title={pays?.nom}>{pays?.code_iso2 ?? '—'}</span>
          <input id="pr-tel" type="tel" inputMode="tel" autoComplete="tel" value={telephone} placeholder="6 90 12 34 56"
            onChange={(e) => setTelephone(e.target.value)} />
        </div>
      </div>
      {erreur && <div className="rg-note-err">{erreur}</div>}
      <button type="button" className="rg-cta" disabled={attente} onClick={recevoir}>
        {attente ? <><i className="fa-solid fa-spinner fa-spin" /> Envoi…</> : <><i className="fa-brands fa-whatsapp" /> Recevoir mon code</>}
      </button>
    </>
  );
}

/* ---------- Résumé du rendez-vous ---------- */
function Resume({ rdv }) {
  const m = rdv.medecin;
  const nom = `Dr ${m?.utilisateur?.prenom ?? ''} ${m?.utilisateur?.nom ?? ''}`.replace(/\s+/g, ' ').trim();
  const tele = rdv.type_rdv === 'teleconsultation';
  return (
    <div className="rg-recap">
      <div className="rg-card-h">
        <Photo url={m?.photo_url} taille={44} icone="fa-user" />
        <div style={{ minWidth: 0 }}><b>{nom}</b></div>
      </div>
      <div className="rg-recap-row"><i className="fa-solid fa-calendar" /><b>{dateHeureLisible(rdv.date_creneau)}</b></div>
      <div className="rg-recap-row">
        <i className={`fa-solid ${tele ? 'fa-video' : 'fa-location-dot'}`} />
        {tele ? 'Téléconsultation en vidéo' : (rdv.lieu_rdv || 'Au cabinet')}
      </div>
      {Number(m?.tarif_indicatif) > 0 && <div className="rg-recap-row"><i className="fa-solid fa-wallet" />Consultation : <b>{montant(m.tarif_indicatif)}</b></div>}
    </div>
  );
}

/* ---------- Paiement ---------- */
function APayer({ rdv, user, recharger }) {
  const [choix, setChoix] = useState(false);
  const [momo, setMomo] = useState(false);
  const echeance = rdv.echeance_phase ?? null;
  const restantes = useSecondesRestantes(echeance);
  const expire = restantes !== null && restantes <= 0;
  let delai = null;
  if (restantes !== null && !expire) {
    delai = restantes < 3600 ? `${pad(Math.floor(restantes / 60))}:${pad(restantes % 60)}` : `jusqu'au ${dateHeureLisible(echeance)}`;
  }
  if (expire) {
    return (
      <div className="rg-noresult">
        Le délai de paiement est dépassé : le créneau va être libéré.
        <button type="button" className="rg-cta" onClick={recharger}>Actualiser</button>
      </div>
    );
  }
  return (
    <>
      <div className="mm-demande-ok"><i className="fa-solid fa-circle-check" /><span><b>Le médecin a confirmé votre rendez-vous</b>Payez maintenant pour le garder.</span></div>
      {delai && <span className="mm-timer"><i className="fa-solid fa-clock" />À payer : {delai}</span>}
      <Resume rdv={rdv} />
      <div className="rg-note"><i className="fa-solid fa-receipt" />Vous verrez la facture détaillée (consultation et frais) avant de valider.</div>
      <div className="rg-note"><i className="fa-solid fa-shield-halved" />Remboursé si le médecin annule le rendez-vous.</div>
      <div className="rg-spacer" />
      <button type="button" className="rg-cta" onClick={() => setChoix(true)}><i className="fa-solid fa-lock" /> Payer mon rendez-vous</button>
      {choix && (
        <ChoixMoyenPaiement rdvId={rdv.rdv_id} onFermer={() => setChoix(false)}
          onChoisirMobileMoney={() => { setChoix(false); setMomo(true); }} />
      )}
      {momo && <PaiementMobileMoney rdvId={rdv.rdv_id} telephoneInitial={user?.telephone || ''} onFermer={() => setMomo(false)} />}
    </>
  );
}

export default function PaiementRdv() {
  const { rdvId } = useParams();
  const { status, user, deconnecter } = useAuth();
  // Clé de chargement : changer de RDV, se connecter ou « Actualiser » relance.
  const [version, setVersion] = useState(0);
  const cle = status === 'authenticated' ? `${rdvId}:${user?.utilisateur_id}:${version}` : null;
  const [reponse, setReponse] = useState({ cle: null, rdv: null, erreur: null });
  const charger = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    if (!cle) return undefined;
    let annule = false;
    obtenirRendezVous(rdvId)
      .then((rdv) => { if (!annule) setReponse({ cle, rdv, erreur: null }); })
      .catch((err) => {
        if (!annule) setReponse({ cle, rdv: null, erreur: err?.status === 404 ? 'introuvable' : (err?.message || 'Chargement impossible.') });
      });
    return () => { annule = true; };
  }, [cle, rdvId]);
  const etat = { chargement: reponse.cle !== cle, rdv: reponse.rdv, erreur: reponse.erreur };

  let contenu;
  if (status === 'loading') {
    contenu = <div className="rg-skel" />;
  } else if (status !== 'authenticated') {
    contenu = <Identification />;
  } else if (etat.chargement) {
    contenu = <div className="rg-skel" />;
  } else if (etat.erreur === 'introuvable') {
    contenu = (
      <div className="rg-noresult">
        <b style={{ display: 'block', color: 'var(--rg-ink)', marginBottom: 4 }}>Ce rendez-vous n&apos;est pas sur ce compte</b>
        Connectez-vous avec le numéro WhatsApp qui a reçu le lien.
        <button type="button" className="rg-cta" onClick={() => deconnecter()}>Changer de numéro</button>
      </div>
    );
  } else if (etat.erreur) {
    contenu = <div className="rg-noresult">{etat.erreur}<button type="button" className="rg-cta" onClick={charger}>Réessayer</button></div>;
  } else {
    const { rdv } = etat;
    if (rdv.statut === 'cree' && rdv.phase_demande && rdv.phase_demande !== 'paiement') {
      contenu = (
        <>
          <h1 className="rg-q is-sm">En attente du médecin</h1>
          <Resume rdv={rdv} />
          <div className="rg-note"><i className="fa-solid fa-hourglass-half" />Le médecin n&apos;a pas encore confirmé. Vous recevrez le lien de paiement sur WhatsApp dès sa confirmation.</div>
          <Link to="/portail/patient-rdv" className="rg-cta is-ghost">Voir mon espace</Link>
        </>
      );
    } else if (rdv.statut === 'cree') {
      contenu = <APayer rdv={rdv} user={user} recharger={charger} />;
    } else if (rdv.statut === 'annule') {
      contenu = (
        <>
          <h1 className="rg-q is-sm">Rendez-vous annulé</h1>
          <Resume rdv={rdv} />
          <div className="rg-note-err">Ce rendez-vous n&apos;est plus valable (refusé, non payé à temps ou annulé).</div>
          <Link to="/medecin" className="rg-cta">Choisir un autre médecin</Link>
        </>
      );
    } else {
      contenu = (
        <>
          <div className="mm-demande-ok"><i className="fa-solid fa-circle-check" /><span><b>Rendez-vous payé</b>Il est confirmé. Retrouvez la facture et le détail dans votre espace.</span></div>
          <Resume rdv={rdv} />
          <Link to="/portail/patient-rdv" className="rg-cta">Voir mon espace</Link>
        </>
      );
    }
  }

  return (
    <div className="rg mm">
      <div className="rg-app">
        <section className="rg-view">{contenu}</section>
      </div>
    </div>
  );
}
