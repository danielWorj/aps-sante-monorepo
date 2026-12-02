// src/components/ValidationAppareil.jsx
//
// Connexion depuis un appareil inconnu (réponse « appareil_a_valider ») :
// confirmation depuis l'application déjà connectée, ou par WhatsApp.
// onSession(data) reçoit la session une fois confirmée.
import { useEffect, useRef, useState } from 'react';
import { NOM_MARQUE } from '../lib/marque';
import * as api from '../services/api';
import EnvoiWhatsapp from './EnvoiWhatsapp';
import { Alerte } from './ui';

export default function ValidationAppareil({ validation, onSession, onAnnuler }) {
  const token = validation.token_validation_appareil;
  const methodes = validation.methodes ?? [];
  const [demandeApp, setDemandeApp] = useState(null);
  const [demandeWa, setDemandeWa] = useState(null);
  const [erreur, setErreur] = useState(null);
  const [envoi, setEnvoi] = useState(false);
  const rappel = useRef(onSession);
  useEffect(() => { rappel.current = onSession; });

  const lisible = (err) => (err?.data?.code === 'VALIDATION_EXPIREE' ? 'Délai dépassé : reconnectez-vous.' : err?.message || 'Réessayez.');

  const lancer = async (m) => {
    setErreur(null); setDemandeApp(null); setDemandeWa(null); setEnvoi(true);
    try {
      if (m === 'application') setDemandeApp(await api.validationParApplication(token));
      else setDemandeWa(await api.validationParWhatsapp(token));
    } catch (err) {
      setErreur(lisible(err));
    } finally {
      setEnvoi(false);
    }
  };

  useEffect(() => {
    if (!demandeApp) return undefined;
    let actif = true;
    let minuteur;
    const sonder = async () => {
      try {
        const r = await api.sonderConnexionApplication(demandeApp.demande_id, demandeApp.secret);
        if (!actif) return;
        if (r.access_token) { rappel.current?.(r); return; }
        if (r.statut === 'refusee' || r.statut === 'expiree') {
          setDemandeApp(null);
          setErreur(r.statut === 'refusee' ? 'Confirmation refusée.' : 'Délai dépassé. Réessayez.');
          return;
        }
      } catch (err) {
        if (actif) { setDemandeApp(null); setErreur(lisible(err)); }
        return;
      }
      minuteur = setTimeout(sonder, 2000);
    };
    minuteur = setTimeout(sonder, 2000);
    return () => { actif = false; clearTimeout(minuteur); };
  }, [demandeApp]);

  const validerParPreuve = async (preuve) => {
    try {
      rappel.current?.(await api.validerAppareil(token, preuve));
    } catch (err) {
      setDemandeWa(null);
      setErreur(lisible(err));
    }
  };

  return (
    <div className="carte pile">
      <h2><i className="fa-solid fa-shield-halved" /> Nouvel appareil</h2>
      <p className="aide">Confirmez que c’est bien vous{validation.telephone_masque ? ` (${validation.telephone_masque})` : ''}.</p>
      <Alerte>{erreur}</Alerte>

      {!demandeApp && !demandeWa && (
        <>
          {methodes.includes('application') && (
            <button type="button" className="btn" onClick={() => lancer('application')} disabled={envoi}>
              <i className="fa-solid fa-mobile-screen-button" /> Depuis l’application {NOM_MARQUE}
            </button>
          )}
          {methodes.includes('whatsapp') && (
            <button type="button" className="btn btn-second" onClick={() => lancer('whatsapp')} disabled={envoi}>
              <i className="fa-brands fa-whatsapp" /> Par WhatsApp
            </button>
          )}
        </>
      )}

      {demandeApp && (
        <div className="centre pile" role="status">
          <p>Dans l’application {NOM_MARQUE}, touchez ce code :</p>
          <p className="code-rdv">{demandeApp.code}</p>
          <p className="aide"><i className="fa-solid fa-spinner fa-spin" /> En attente…</p>
        </div>
      )}
      {demandeWa && (
        <EnvoiWhatsapp demande={demandeWa} onPreuve={validerParPreuve}
          onExpire={() => { setDemandeWa(null); setErreur('Délai dépassé. Réessayez.'); }} />
      )}

      <button type="button" className="lien" onClick={onAnnuler}>Annuler</button>
    </div>
  );
}
