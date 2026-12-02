// src/components/EnvoiWhatsapp.jsx
//
// Vérification WhatsApp « inversée » : la personne envoie le code affiché à
// notre numéro WhatsApp ; la page sonde le serveur toutes les 3 s.
import { useEffect, useRef, useState } from 'react';
import * as api from '../services/api';

export default function EnvoiWhatsapp({ demande, onPreuve, onExpire }) {
  const [expiree, setExpiree] = useState(false);
  const rappels = useRef({ onPreuve, onExpire });
  useEffect(() => { rappels.current = { onPreuve, onExpire }; });

  useEffect(() => {
    if (!demande?.verification_id) return undefined;
    let actif = true;
    let minuteur;
    const sonder = async () => {
      try {
        const r = await api.statutVerificationInverse(demande.verification_id);
        if (!actif) return;
        if (r.statut === 'verifie' && r.preuve) { rappels.current.onPreuve?.(r.preuve); return; }
        if (r.statut === 'expiree') { setExpiree(true); rappels.current.onExpire?.(); return; }
      } catch { /* réseau instable : on réessaie */ }
      if (actif) minuteur = setTimeout(sonder, 3000);
    };
    minuteur = setTimeout(sonder, 3000);
    return () => { actif = false; clearTimeout(minuteur); };
  }, [demande?.verification_id]);

  if (expiree) return <p className="aide">Délai dépassé. Recommencez.</p>;

  return (
    <div className="pile centre" role="status">
      <p>Envoyez ce code par WhatsApp :</p>
      <p className="code-rdv">{demande.code}</p>
      <a className="btn" href={demande.lien_whatsapp} target="_blank" rel="noopener noreferrer">
        <i className="fa-brands fa-whatsapp" /> Ouvrir WhatsApp
      </a>
      <p className="aide"><i className="fa-solid fa-spinner fa-spin" /> En attente de votre message…</p>
    </div>
  );
}
