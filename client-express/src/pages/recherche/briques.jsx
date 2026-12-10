// src/pages/recherche/briques.jsx
// Briques d'écran du style « recherche guidée » (rg-*, recherche.css),
// partagées par la recherche guidée et les écrans « Espace professionnel »
// de l'onboarding.
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { ILLUSTRATIONS } from './illustrations';
import PastilleMedecins from '../../components/ui/PastilleMedecins';

export const Illustration = ({ nom, petite }) => (
  <div className={`rg-ill ${petite ? 'is-sm' : ''}`} dangerouslySetInnerHTML={{ __html: ILLUSTRATIONS[nom] }} />
);

/**
 * Carte de choix (bouton, ou lien avec `to`).
 *   nombre   : pastille « nombre de médecins » à droite.
 *   fin      : élément libre à droite (pastille d'un autre type).
 *   bientot  : carte grisée, non cliquable, étiquette « Bientôt ».
 */
export function Choix({ icone, teinte = 'vert', titre, sous, selectionne, onClick, petit, to, nombre, fin, bientot, className = '' }) {
  const avecNombre = nombre !== undefined && nombre !== null;
  const aDroite = avecNombre || Boolean(fin);
  const contenu = (
    <>
      <span className={`rg-ic rg-t-${teinte} ${petit ? 'is-sm' : ''}`}><i className={`fa-solid ${icone}`} /></span>
      <span><b>{titre}{bientot && <span className="rg-bientot">Bientôt</span>}</b>{sous && <small>{sous}</small>}</span>
      {avecNombre && <PastilleMedecins nombre={nombre} className="rg-nb-med" />}
      {!avecNombre && fin}
      {!bientot && <i className={`fa-solid fa-chevron-right rg-chev ${aDroite ? 'is-apres-nb' : ''}`} />}
    </>
  );
  const cls = `rg-choice ${selectionne ? 'is-sel' : ''} ${petit ? 'is-sm' : ''} ${bientot ? 'is-bientot' : ''} ${className}`;
  if (bientot) return <div className={cls} aria-disabled="true">{contenu}</div>;
  return to ? <Link to={to} className={cls}>{contenu}</Link> : <button type="button" className={cls} onClick={onClick}>{contenu}</button>;
}

export function Photo({ url, taille, icone }) {
  const [ko, setKo] = useState(false);
  return (
    <span className="rg-ph" style={{ width: taille, height: taille, fontSize: taille * 0.4 }}>
      <i className={`fa-solid ${icone}`} />
      {url && !ko && <img src={url} alt="" onError={() => setKo(true)} />}
    </span>
  );
}

export function Squelettes() {
  return <>{[0, 1, 2].map((i) => <div key={i} className="rg-skel" />)}</>;
}

/** En-tête : retour, progression, fermer. */
export function EnTete({ onRetour, texte, nom = '', largeur = 0, fermerVers }) {
  return (
    <div className="rg-top">
      <button type="button" className="rg-icon-btn" aria-label="Retour" onClick={onRetour}><i className="fa-solid fa-chevron-left" /></button>
      <div className="rg-prog">
        <div className="rg-prog-lbl"><span>{texte}</span><span>{nom}</span></div>
        <div className="rg-bar"><i style={{ width: `${largeur}%` }} /></div>
      </div>
      {fermerVers && <Link to={fermerVers} className="rg-icon-btn" aria-label="Fermer"><i className="fa-solid fa-xmark" /></Link>}
    </div>
  );
}
