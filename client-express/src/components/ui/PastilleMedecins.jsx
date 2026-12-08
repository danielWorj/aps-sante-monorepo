// Pastille « nombre de médecins » affichée sur les cartes ville, les tuiles
// spécialité et dans les listes déroulantes de la recherche.
// Styles : theme-2026.css (.aps-nb-med) ; même rendu dans l'app mobile.
//   compact : chiffre seul (tuiles, listes) ; sinon icône + « N médecin(s) ».
export default function PastilleMedecins({ nombre, compact = false, className = '' }) {
  const n = Number(nombre) || 0;
  return (
    <span className={`aps-nb-med ${n === 0 ? 'is-zero' : ''} ${compact ? 'is-compact' : ''} ${className}`}>
      {compact ? n : (
        <>
          {n > 0 && <i className="fa-solid fa-user-doctor" aria-hidden="true" />}
          {n} <small>{n > 1 ? 'médecins' : 'médecin'}</small>
        </>
      )}
    </span>
  );
}
