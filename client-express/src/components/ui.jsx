// src/components/ui.jsx — petits composants partagés par toutes les pages.
import { Link, useNavigate } from 'react-router-dom';
import { useSession } from '../context/Session';
import { NOM_MARQUE } from '../lib/marque';

export function Entete({ retour = false }) {
  const navigate = useNavigate();
  const { connecte, utilisateur, fermer } = useSession();
  return (
    <header className="entete">
      <div className="entete-int">
        {retour && (
          <button type="button" className="retour" onClick={() => navigate(-1)} aria-label="Retour">
            <i className="fa-solid fa-arrow-left" />
          </button>
        )}
        <Link to="/" className="entete-logo">
          <img src="/logo-transparent.png" alt="" />
          <span>{NOM_MARQUE}</span>
        </Link>
        <div className="entete-droite">
          {connecte ? (
            <button type="button" className="lien" onClick={fermer} title="Se déconnecter">
              {utilisateur?.prenom || 'Compte'} · Sortir
            </button>
          ) : (
            <Link to="/connexion" className="lien">Se connecter</Link>
          )}
        </div>
      </div>
    </header>
  );
}

/** Barre de progression : `etape` sur `total`. */
export function Progression({ etape, total, libelle }) {
  return (
    <div>
      <div className="progression" aria-hidden="true">
        {Array.from({ length: total }, (_, i) => <span key={i} className={i < etape ? 'fait' : ''} />)}
      </div>
      <p className="etape-texte">Étape {etape} sur {total}{libelle ? ` · ${libelle}` : ''}</p>
    </div>
  );
}

export function Alerte({ children }) {
  if (!children) return null;
  return <div className="alerte" role="alert"><i className="fa-solid fa-circle-exclamation" /><div>{children}</div></div>;
}

export function Info({ children, icone = 'fa-circle-info' }) {
  return <div className="info"><i className={`fa-solid ${icone}`} /><div>{children}</div></div>;
}

export function Chargement({ texte = 'Chargement…' }) {
  return <p className="chargement" role="status"><i className="fa-solid fa-spinner fa-spin" /> {texte}</p>;
}

export function Avatar({ medecin }) {
  const initiales = `${medecin?.utilisateur?.prenom?.[0] ?? ''}${medecin?.utilisateur?.nom?.[0] ?? ''}`.toUpperCase();
  return medecin?.photo_url
    ? <img className="avatar" src={medecin.photo_url} alt="" />
    : <span className="avatar" aria-hidden="true">{initiales || <i className="fa-solid fa-user-doctor" />}</span>;
}
