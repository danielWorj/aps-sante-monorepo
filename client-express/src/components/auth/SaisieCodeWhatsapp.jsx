// src/components/auth/SaisieCodeWhatsapp.jsx
//
// Connexion par code OTP reçu sur WhatsApp (page /medecin, décisions du
// 13/12/2026), pensée pour des personnes peu à l'aise avec le numérique :
//   - une seule grande case, clavier chiffré, remplissage automatique du
//     téléphone quand il le propose (autocomplete="one-time-code") ;
//   - le message WhatsApp porte un bouton « Copier le code » : de retour sur
//     la page, le code copié est collé tout seul (lecture du presse-papiers
//     au retour, sinon gros bouton « Coller le code ») ;
//   - coller tout le message marche aussi (on garde les 6 chiffres) ;
//   - envoi automatique dès 6 chiffres ; « Renvoyer le code » avec compte à rebours ;
//   - secours : « Recevoir le code par e-mail » (adresse du compte lié au numéro).
// À la réussite : session ouverte (ouvrirSession) puis onConnecte(data).
import { useCallback, useEffect, useRef, useState } from 'react';

import { useAuth } from '../../context/AuthContext';
import { enregistrerDernierNumero } from '../../lib/dernierNumero';
import { connecterParOtp, envoyerOtpConnexion } from '../../services/authService';

const LONGUEUR = 6;
const chiffres = (t) => String(t || '').replace(/\D/g, '');
// Dans un message collé en entier, le premier groupe de 6 chiffres.
const extraireCode = (t) => (String(t || '').match(/\d{6}/)?.[0]) ?? chiffres(t).slice(0, LONGUEUR);

export default function SaisieCodeWhatsapp({ telephone, telephoneMasque, envoiInitial = null, onConnecte }) {
  const { ouvrirSession } = useAuth();
  const [code, setCode] = useState('');
  const [erreur, setErreur] = useState(envoiInitial && !envoiInitial.envoye ? envoiInitial.message || "Le code n'a pas pu partir sur WhatsApp : renvoyez-le." : null);
  const [envoi, setEnvoi] = useState(false);
  const [attente, setAttente] = useState(envoiInitial?.envoye ? envoiInitial.delai_renvoi_s ?? 60 : 0);
  const [renvoi, setRenvoi] = useState(false);
  // Code envoyé en secours par e-mail : « a•••e@gmail.com », sinon null.
  const [emailMasque, setEmailMasque] = useState(null);
  const enCours = useRef(false);
  const champ = useRef(null);

  useEffect(() => {
    if (attente <= 0) return undefined;
    const t = setTimeout(() => setAttente((a) => a - 1), 1000);
    return () => clearTimeout(t);
  }, [attente]);

  const valider = useCallback(async (valeur) => {
    if (enCours.current || valeur.length !== LONGUEUR) return;
    enCours.current = true;
    setEnvoi(true);
    setErreur(null);
    try {
      const data = await connecterParOtp(telephone, valeur);
      enregistrerDernierNumero(telephone, null);
      ouvrirSession(data);
      onConnecte?.(data);
    } catch (err) {
      setErreur(err?.message || 'Code incorrect. Réessayez.');
      setCode('');
      champ.current?.focus();
    } finally {
      enCours.current = false;
      setEnvoi(false);
    }
  }, [telephone, ouvrirSession, onConnecte]);

  const saisir = (valeur) => {
    const c = extraireCode(valeur);
    setCode(c);
    if (c.length === LONGUEUR) valider(c);
  };

  // Retour sur la page après « Copier le code » dans WhatsApp : collage auto.
  const lirePressePapiers = useCallback(async ({ silencieux }) => {
    try {
      const texte = await navigator.clipboard?.readText?.();
      const c = extraireCode(texte);
      if (c.length === LONGUEUR) { setCode(c); valider(c); return true; }
      if (!silencieux) setErreur(emailMasque ? 'Aucun code copié : copiez le code de l’e-mail, ou tapez-le.' : 'Aucun code copié : dans WhatsApp, touchez « Copier le code ».');
    } catch {
      if (!silencieux) setErreur('Collage impossible : touchez la case puis « Coller ».');
    }
    return false;
  }, [valider, emailMasque]);

  useEffect(() => {
    const auRetour = () => { if (document.visibilityState === 'visible' && !code) lirePressePapiers({ silencieux: true }); };
    document.addEventListener('visibilitychange', auRetour);
    return () => document.removeEventListener('visibilitychange', auRetour);
  }, [code, lirePressePapiers]);

  const renvoyer = async (canal = 'whatsapp') => {
    setRenvoi(true);
    setErreur(null);
    try {
      const r = await envoyerOtpConnexion(telephone, null, canal);
      setAttente(r?.delai_renvoi_s ?? 60);
      setEmailMasque(canal === 'email' ? r?.email_masque || 'votre adresse e-mail' : null);
      setCode('');
    } catch (err) {
      setErreur(err?.message || "Le code n'a pas pu être renvoyé.");
      if (err?.attente_s) setAttente(err.attente_s);
    } finally {
      setRenvoi(false);
    }
  };

  return (
    <div className="otp-wa">
      {emailMasque ? (
        <div className="otp-wa-tete">
          <span className="otp-wa-ic"><i className="fa-regular fa-envelope" /></span>
          <p>Nous avons envoyé un code par e-mail à <b>{emailMasque}</b>. Ouvrez votre messagerie, copiez le code puis revenez ici.</p>
        </div>
      ) : (
        <>
          <div className="otp-wa-tete">
            <span className="otp-wa-ic"><i className="fa-brands fa-whatsapp" /></span>
            <p>Nous avons envoyé un code sur WhatsApp au <b>{telephoneMasque || telephone}</b>.</p>
          </div>

          <ol className="otp-wa-pas">
            <li><span>1</span>Ouvrez WhatsApp</li>
            <li><span>2</span>Touchez <b>« Copier le code »</b></li>
            <li><span>3</span>Revenez ici : le code se met tout seul</li>
          </ol>

          <a className="otp-wa-ouvrir" href="whatsapp://"><i className="fa-brands fa-whatsapp" /> Ouvrir WhatsApp</a>
        </>
      )}

      <label className="otp-wa-lbl" htmlFor="otp-wa-code">Code reçu</label>
      <input
        id="otp-wa-code"
        ref={champ}
        className="otp-wa-case"
        value={code}
        onChange={(e) => saisir(e.target.value)}
        onPaste={(e) => { e.preventDefault(); saisir(e.clipboardData.getData('text')); }}
        inputMode="numeric"
        autoComplete="one-time-code"
        enterKeyHint="done"
        placeholder="• • • • • •"
        maxLength={40}
        disabled={envoi}
        aria-describedby="otp-wa-aide"
      />
      <button type="button" className="rg-cta" onClick={() => lirePressePapiers({ silencieux: false })} disabled={envoi}>
        {envoi ? <><i className="fa-solid fa-spinner fa-spin" /> Vérification…</> : <><i className="fa-solid fa-paste" /> Coller le code</>}
      </button>
      <p id="otp-wa-aide" className="otp-wa-aide">Vous pouvez aussi taper les 6 chiffres.</p>

      {erreur && <div className="rg-note-err">{erreur}</div>}

      <button type="button" className="otp-wa-renvoi" onClick={() => renvoyer(emailMasque ? 'email' : 'whatsapp')} disabled={renvoi || attente > 0}>
        {attente > 0 ? `Renvoyer le code dans ${attente} s` : (renvoi ? 'Envoi…' : 'Je n’ai rien reçu : renvoyer le code')}
      </button>
      <button type="button" className="otp-wa-renvoi" onClick={() => renvoyer(emailMasque ? 'whatsapp' : 'email')} disabled={renvoi || attente > 0}>
        {emailMasque
          ? <><i className="fa-brands fa-whatsapp" /> Recevoir plutôt sur WhatsApp</>
          : <><i className="fa-regular fa-envelope" /> Recevoir le code par e-mail</>}
      </button>
    </div>
  );
}
