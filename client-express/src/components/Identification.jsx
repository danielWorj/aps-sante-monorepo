// src/components/Identification.jsx
//
// « Qui êtes-vous ? » en un seul écran, au moment où c'est nécessaire
// (juste avant de réserver) :
//   - Nouveau patient : prénom, nom, numéro, code PIN (+ code reçu par
//     SMS/WhatsApp si la vérification est active) -> POST /auth/register-express,
//     la session s'ouvre aussitôt ;
//   - Déjà inscrit : numéro + code PIN -> POST /auth/login-pin.
// Un appareil inconnu peut demander une confirmation (ValidationAppareil).
import { useEffect, useState } from 'react';
import { useSession } from '../context/Session';
import { enregistrerDernierNumero, lireDernierNumero } from '../lib/dernierNumero';
import { URL_SITE_COMPLET } from '../lib/liens';
import * as api from '../services/api';
import { Alerte } from './ui';
import VerificationNumero from './VerificationNumero';
import ValidationAppareil from './ValidationAppareil';

let configMemo = null;
function useConfiguration() {
  const [config, setConfig] = useState(configMemo);
  useEffect(() => {
    if (configMemo) return undefined;
    let annule = false;
    api.configurationConnexion()
      .then((c) => { configMemo = c; if (!annule) setConfig(c); })
      .catch(() => { if (!annule) setConfig({ verification_telephone: false, canaux: ['sms'] }); });
    return () => { annule = true; };
  }, []);
  return config;
}

const chiffres = (v, max) => v.replace(/\D/g, '').slice(0, max);

function ChampTelephone({ valeur, onChange, pays, listePays, onPays }) {
  return (
    <label className="champ">
      <span>Numéro de téléphone</span>
      <div className="tel">
        <select value={pays?.pays_id ?? ''} onChange={(e) => onPays(e.target.value)} aria-label="Pays">
          {listePays.map((p) => <option key={p.pays_id} value={p.pays_id}>{p.code_iso2} · {p.nom}</option>)}
        </select>
        <input
          type="tel" inputMode="tel" autoComplete="tel" placeholder="6 99 00 00 00"
          value={valeur} onChange={(e) => onChange(e.target.value)} required
        />
      </div>
    </label>
  );
}

export default function Identification({ onConnecte, modeInitial }) {
  const { listePays, pays, choisirPays, ouvrir } = useSession();
  const config = useConfiguration();
  const dernier = lireDernierNumero();
  const [mode, setMode] = useState(modeInitial ?? (dernier ? 'connexion' : 'nouveau'));
  const [prenom, setPrenom] = useState('');
  const [nom, setNom] = useState('');
  const [telephone, setTelephone] = useState(dernier?.telephone ?? '');
  const [pin, setPin] = useState('');
  const [cgu, setCgu] = useState(false);
  const [preuve, setPreuve] = useState(null);
  const [erreur, setErreur] = useState(null);
  const [envoi, setEnvoi] = useState(false);
  const [validation, setValidation] = useState(null);

  const verificationRequise = mode === 'nouveau' && config?.verification_telephone;
  const iso2 = pays?.code_iso2 ?? null;

  const reussir = (data) => {
    enregistrerDernierNumero(telephone, iso2);
    ouvrir(data);
    onConnecte?.(data.utilisateur);
  };

  const soumettre = async (e) => {
    e.preventDefault();
    setErreur(null);
    if (pin.length !== 6) return setErreur('Le code PIN comporte 6 chiffres.');
    if (mode === 'nouveau') {
      if (!prenom.trim() || !nom.trim()) return setErreur('Indiquez votre prénom et votre nom.');
      if (!cgu) return setErreur('Acceptez les conditions pour continuer.');
      if (verificationRequise && !preuve) return setErreur('Vérifiez d’abord votre numéro avec le code reçu.');
    }
    setEnvoi(true);
    try {
      if (mode === 'nouveau') {
        reussir(await api.inscrireExpress({
          prenom: prenom.trim(), nom: nom.trim(), telephone: telephone.trim(), pays_id: pays?.pays_id,
          pin, accepte_cgu: true, ...(preuve && { preuve_telephone: preuve }),
        }));
      } else {
        const data = await api.connecterParPin(telephone.trim(), iso2, pin);
        if (data?.appareil_a_valider) setValidation(data);
        else if (data?.pin_a_changer) {
          setErreur(<>Votre code PIN est provisoire. Choisissez votre code sur le <a href={`${URL_SITE_COMPLET}/login`}>site complet</a>, puis revenez.</>);
        } else reussir(data);
      }
    } catch (err) {
      const deja = err?.status === 409 && mode === 'nouveau';
      setErreur(deja ? 'Ce numéro a déjà un compte : connectez-vous avec votre code PIN.' : err?.message || 'Une erreur est survenue. Réessayez.');
      if (deja) { setMode('connexion'); setPin(''); }
    } finally {
      setEnvoi(false);
    }
  };

  if (validation) {
    return <ValidationAppareil validation={validation} onSession={reussir} onAnnuler={() => setValidation(null)} />;
  }

  return (
    <form className="pile" onSubmit={soumettre} noValidate>
      <div className="deux">
        <button type="button" className={`puce ${mode === 'nouveau' ? 'actif' : ''}`} onClick={() => { setMode('nouveau'); setErreur(null); }}>
          Première fois
        </button>
        <button type="button" className={`puce ${mode === 'connexion' ? 'actif' : ''}`} onClick={() => { setMode('connexion'); setErreur(null); }}>
          J’ai un compte
        </button>
      </div>

      {mode === 'nouveau' && (
        <div className="deux">
          <label className="champ"><span>Prénom</span>
            <input value={prenom} onChange={(e) => setPrenom(e.target.value)} autoComplete="given-name" required />
          </label>
          <label className="champ"><span>Nom</span>
            <input value={nom} onChange={(e) => setNom(e.target.value)} autoComplete="family-name" required />
          </label>
        </div>
      )}

      <ChampTelephone
        valeur={telephone} onChange={(v) => { setTelephone(v); setPreuve(null); }}
        pays={pays} listePays={listePays} onPays={(id) => { choisirPays(id); setPreuve(null); }}
      />

      {verificationRequise && (
        <VerificationNumero
          telephone={telephone} pays_iso2={iso2} objet="inscription"
          canaux={config?.canaux} preuve={preuve} onPreuve={setPreuve}
        />
      )}

      <label className="champ pin">
        <span>{mode === 'nouveau' ? 'Choisissez un code PIN (6 chiffres)' : 'Votre code PIN'}</span>
        <input
          type="password" inputMode="numeric" autoComplete={mode === 'nouveau' ? 'new-password' : 'current-password'}
          value={pin} onChange={(e) => setPin(chiffres(e.target.value, 6))} maxLength={6} required
        />
      </label>
      {mode === 'nouveau' && <p className="aide">Il servira à vous reconnecter. Évitez 123456 et votre date de naissance.</p>}
      {mode === 'connexion' && (
        <p className="aide"><a href={`${URL_SITE_COMPLET}/pin-oublie`}>Code PIN oublié ?</a></p>
      )}

      {mode === 'nouveau' && (
        <label className="case">
          <input type="checkbox" checked={cgu} onChange={(e) => setCgu(e.target.checked)} />
          <span>
            J’accepte les <a href={`${URL_SITE_COMPLET}/cgu`} target="_blank" rel="noopener noreferrer">conditions</a> et
            la <a href={`${URL_SITE_COMPLET}/confidentialite`} target="_blank" rel="noopener noreferrer">confidentialité</a>.
          </span>
        </label>
      )}

      <Alerte>{erreur}</Alerte>

      <button type="submit" className="btn" disabled={envoi}>
        {envoi ? <><i className="fa-solid fa-spinner fa-spin" /> Un instant…</> : 'Continuer'}
      </button>
    </form>
  );
}
