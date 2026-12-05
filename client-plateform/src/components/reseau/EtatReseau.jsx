// src/components/reseau/EtatReseau.jsx
//
// Bandeau d'état du réseau, en bas de l'écran :
//  - hors ligne : « Hors ligne · informations du 4 déc. à 10:32 » (date
//    des données gardées affichées, voir lib/apiClient.js) ;
//  - retour du réseau : « Connexion rétablie » pendant quelques secondes.
import { useEffect, useRef, useState } from 'react';
import { obtenirEtatReseau, surEtatReseau } from '../../lib/apiClient';
import './etat-reseau.css';

const formaterDate = (ms) => new Date(ms).toLocaleString('fr-FR', {
  day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
});

export default function EtatReseau() {
  const [horsLigne, setHorsLigne] = useState(() => typeof navigator !== 'undefined' && navigator.onLine === false);
  const [depuis, setDepuis] = useState(() => obtenirEtatReseau().depuis);
  const [retour, setRetour] = useState(false);
  const horsLigneRef = useRef(horsLigne);

  useEffect(() => {
    let minuterie = null;
    const passerHorsLigne = () => {
      clearTimeout(minuterie);
      horsLigneRef.current = true;
      setRetour(false);
      setHorsLigne(true);
    };
    const repasserEnLigne = () => {
      if (horsLigneRef.current) {
        setRetour(true);
        clearTimeout(minuterie);
        minuterie = setTimeout(() => setRetour(false), 3000);
      }
      horsLigneRef.current = false;
      setHorsLigne(false);
      setDepuis(null);
    };
    const desabonner = surEtatReseau((etat) => {
      if (etat.horsLigne) { passerHorsLigne(); setDepuis(etat.depuis); } else repasserEnLigne();
    });
    window.addEventListener('offline', passerHorsLigne);
    window.addEventListener('online', repasserEnLigne);
    return () => {
      desabonner();
      clearTimeout(minuterie);
      window.removeEventListener('offline', passerHorsLigne);
      window.removeEventListener('online', repasserEnLigne);
    };
  }, []);

  if (!horsLigne && !retour) return null;
  return (
    <div className={`etat-reseau ${horsLigne ? 'is-hors-ligne' : 'is-retour'}`} role="status" aria-live="polite">
      <i className={`fa-solid ${horsLigne ? 'fa-wifi' : 'fa-circle-check'}`} aria-hidden="true" />
      {horsLigne ? (
        <span>
          <b>Hors ligne</b>
          {depuis ? <> · informations du {formaterDate(depuis)}</> : <> · les informations déjà consultées restent disponibles</>}
        </span>
      ) : (
        <span><b>Connexion rétablie</b></span>
      )}
    </div>
  );
}
