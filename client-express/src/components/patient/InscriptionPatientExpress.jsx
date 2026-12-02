// src/components/patient/InscriptionPatientExpress.jsx
//
// Création du compte patient réduite à l'essentiel (application simplifiée) :
// prénom, nom, numéro de téléphone, code PIN (+ code reçu si la vérification
// du numéro est active) et acceptation des conditions. Plus d'e-mail, de mot
// de passe, de date de naissance ni de choix du pays (pays détecté, modifiable
// d'un clic). POST /auth/register-express ouvre la session directement :
// onCompteCree(data) reçoit { access_token, utilisateur, espaces }, déjà
// adoptés par AuthContext.
//
// Déjà inscrit ? « Se connecter » ouvre la connexion sans quitter la page.
import { useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { usePays } from '../../context/PaysContext';
import { useConfigurationConnexion } from '../../hooks/useConfigurationConnexion';
import { enregistrerDernierNumero } from '../../lib/dernierNumero';
import { inscrirePatientExpress } from '../../services/authService';
import VerificationTelephone from '../auth/VerificationTelephone';
import ConnexionModale from '../auth/ConnexionModale';
import CaseAcceptationLegale from '../legal/CaseAcceptationLegale';

export default function InscriptionPatientExpress({ onCompteCree, libelleBouton = 'Créer mon compte et continuer', idPrefixe = 'ipe' }) {
  const { ouvrirSession } = useAuth();
  const { listePays, pays, changerPays } = usePays();
  const config = useConfigurationConnexion();
  const [prenom, setPrenom] = useState('');
  const [nom, setNom] = useState('');
  const [telephone, setTelephone] = useState('');
  const [pin, setPin] = useState('');
  const [cgu, setCgu] = useState(false);
  const [preuve, setPreuve] = useState(null);
  const [erreur, setErreur] = useState(null);
  const [envoi, setEnvoi] = useState(false);
  const [connexion, setConnexion] = useState(false);

  const verification = Boolean(config?.verification_telephone);

  const creer = async () => {
    setErreur(null);
    if (!prenom.trim() || !nom.trim()) return setErreur('Indiquez votre prénom et votre nom.');
    if (!telephone.trim()) return setErreur('Indiquez votre numéro de téléphone.');
    if (!pays?.pays_id) return setErreur('Choisissez votre pays.');
    if (verification && !preuve) return setErreur('Vérifiez votre numéro avec le code reçu.');
    if (pin.length !== 6) return setErreur('Le code PIN comporte 6 chiffres.');
    if (!cgu) return setErreur('Acceptez les conditions pour continuer.');
    setEnvoi(true);
    try {
      const data = await inscrirePatientExpress({
        prenom: prenom.trim(), nom: nom.trim(), telephone: telephone.trim(),
        pays_id: pays.pays_id, pin, accepte_cgu: true, ...(preuve && { preuve_telephone: preuve }),
      });
      enregistrerDernierNumero(telephone, pays.code_iso2 ?? null);
      ouvrirSession(data);
      await onCompteCree?.(data);
    } catch (err) {
      setErreur(err?.status === 409
        ? 'Ce numéro a déjà un compte : connectez-vous avec votre code PIN.'
        : err?.message || 'La création du compte a échoué. Réessayez.');
      if (err?.status === 409) setConnexion(true);
    } finally {
      setEnvoi(false);
    }
  };

  return (
    <div className="info-card">
      <h3><i className="fa-solid fa-user-plus" /> Vos coordonnées</h3>
      <div className="row">
        <div className="col-6 mb-3">
          <label className="form-label-aps" htmlFor={`${idPrefixe}-prenom`}>Prénom</label>
          <input id={`${idPrefixe}-prenom`} className="form-control" autoComplete="given-name"
            value={prenom} onChange={(e) => setPrenom(e.target.value)} />
        </div>
        <div className="col-6 mb-3">
          <label className="form-label-aps" htmlFor={`${idPrefixe}-nom`}>Nom</label>
          <input id={`${idPrefixe}-nom`} className="form-control" autoComplete="family-name"
            value={nom} onChange={(e) => setNom(e.target.value)} />
        </div>
        <div className="col-12 mb-3">
          <label className="form-label-aps" htmlFor={`${idPrefixe}-tel`}>Téléphone</label>
          <div className="d-flex gap-2">
            <select className="form-select" style={{ maxWidth: 130 }} aria-label="Pays"
              value={pays?.pays_id ?? ''} onChange={(e) => { changerPays(e.target.value); setPreuve(null); }}>
              {!pays && <option value="">Pays</option>}
              {listePays.map((p) => <option key={p.pays_id} value={p.pays_id}>{p.nom}</option>)}
            </select>
            <input id={`${idPrefixe}-tel`} type="tel" inputMode="tel" autoComplete="tel" className="form-control"
              value={telephone} onChange={(e) => { setTelephone(e.target.value); setPreuve(null); }} />
          </div>
        </div>
        {verification && (
          <div className="col-12">
            <VerificationTelephone telephone={telephone} pays_iso2={pays?.code_iso2 ?? null} objet="inscription"
              canaux={config?.canaux} preuve={preuve} onPreuve={setPreuve} />
          </div>
        )}
        <div className="col-12 mb-2">
          <label className="form-label-aps" htmlFor={`${idPrefixe}-pin`}>Choisissez un code PIN (6 chiffres)</label>
          <input id={`${idPrefixe}-pin`} type="password" inputMode="numeric" autoComplete="new-password" maxLength={6}
            className="form-control" style={{ letterSpacing: '.4em', maxWidth: 220 }}
            value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))} />
          <div className="text-faint" style={{ fontSize: '.75rem' }}>Il sert à vous reconnecter avec votre numéro.</div>
        </div>
      </div>
      <CaseAcceptationLegale id={`${idPrefixe}-cgu`} className="form-check mb-3" checked={cgu} onChange={setCgu} />

      {erreur && (
        <div className="p-3 mb-3" role="alert" style={{ background: 'var(--danger-tint, #fdecea)', borderRadius: 10, fontSize: '.85rem' }}>
          {erreur}
        </div>
      )}

      <button type="button" className="btn btn-primary w-100" onClick={creer} disabled={envoi}>
        {envoi ? <><i className="fa-solid fa-spinner fa-spin" /> Un instant…</> : libelleBouton}
      </button>
      <p className="text-faint mb-0 mt-2" style={{ fontSize: '.8rem' }}>
        Déjà un compte ?{' '}
        <button type="button" className="btn btn-link btn-sm" onClick={() => setConnexion(true)}>Se connecter</button>
      </p>

      {connexion && (
        <ConnexionModale
          onFermer={() => setConnexion(false)}
          onConnecte={async (data) => { setConnexion(false); await onCompteCree?.(data); }}
        />
      )}
    </div>
  );
}
