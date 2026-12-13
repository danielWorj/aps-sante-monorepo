// src/components/ui/CarteChargement.jsx
//
// Carte de chargement bien visible, affichée tant que les données d'une page
// (profil médecin…) ne sont pas arrivées : roue, titre, phrase rassurante et
// étapes cochées au fur et à mesure. Après `delaiLentMs` sans réponse :
// « La connexion semble lente… » et, si `onReessayer`, un bouton Réessayer.
import { useEffect, useState } from 'react';
import './CarteChargement.css';

/**
 * @param titre        « Chargement du profil du médecin… »
 * @param etapes       [{ libelle, fait: bool }] — la première non faite est « en cours »
 * @param onReessayer  facultatif : relance du chargement
 */
export default function CarteChargement({
  titre,
  texte = 'Merci de patienter, cela peut prendre quelques secondes.',
  etapes = [],
  delaiLentMs = 10_000,
  onReessayer,
}) {
  const [lent, setLent] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setLent(true), delaiLentMs);
    return () => clearTimeout(t);
  }, [delaiLentMs]);

  const enCours = etapes.findIndex((e) => !e.fait);
  return (
    <div className="carte-chargement" role="status" aria-live="polite">
      <div className="carte-chargement-roue" aria-hidden="true" />
      <b className="carte-chargement-titre">{titre}</b>
      <p>{texte}</p>
      {etapes.length > 0 && (
        <div className="carte-chargement-etapes">
          {etapes.map((e, i) => {
            let icone = 'fa-regular fa-circle is-attente';
            if (e.fait) icone = 'fa-solid fa-circle-check is-ok';
            else if (i === enCours) icone = 'fa-solid fa-spinner fa-spin is-encours';
            return <div key={e.libelle}><i className={icone} aria-hidden="true" />{e.libelle}</div>;
          })}
        </div>
      )}
      {lent && (
        <div className="carte-chargement-lent">
          La connexion semble lente…
          {onReessayer && (
            <div><button type="button" onClick={onReessayer}><i className="fa-solid fa-rotate-right" />Réessayer</button></div>
          )}
        </div>
      )}
    </div>
  );
}
