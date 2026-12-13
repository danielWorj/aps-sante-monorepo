// src/pages/onboarding/OnboardingProfessionnel.jsx
//
// « Êtes-vous professionnel ? » (depuis l'accueil de l'onboarding), au style
// de la recherche guidée (maquette mobile/new-onboarding-web.html) :
//   /onboarding/professionnel  Déjà inscrit ? -> /login ; S'inscrire ? -> rôles
//   /onboarding/inscription    choix du rôle -> page de création existante
import { Link } from 'react-router-dom';

import '../recherche/recherche.css';
import { Choix, EnTete, Illustration } from '../recherche/briques';
import { useRetour } from '../recherche/useRetour';
import { NOM_MARQUE } from '../../lib/marque';

// Rôles à l'inscription -> page de création existante. `to: null` : pas
// encore de fiche pour ce métier (affiché « Bientôt »).
const ROLES = {
  sante: [
    { titre: 'Médecin', sous: 'Généraliste ou spécialiste', icone: 'fa-user-doctor', teinte: 'vert', to: '/devenir-medecin' },
    { titre: 'Auxiliaire de santé', sous: 'Infirmier, sage-femme, kiné…', icone: 'fa-syringe', teinte: 'violet', to: null },
    { titre: 'Centre de santé', sous: 'Hôpital, clinique, centre médical', icone: 'fa-hospital', teinte: 'bleu', to: '/structure-sante/creation' },
    { titre: 'Pharmacie', sous: 'Officine, pharmacie de garde', icone: 'fa-prescription-bottle-medical', teinte: 'vert', to: '/pharmacie/creation' },
    { titre: 'Laboratoire', sous: "Laboratoire d'analyses médicales", icone: 'fa-flask', teinte: 'ambre', to: '/laboratoires/creation' },
  ],
  assurance: [
    { titre: "Compagnie d'assurance", sous: 'Assureur agréé', icone: 'fa-shield-heart', teinte: 'bleu', to: '/assurances/creation?type=compagnie' },
    { titre: 'Courtier', sous: "Intermédiaire d'assurance", icone: 'fa-handshake', teinte: 'ambre', to: '/assurances/creation?type=courtier' },
    { titre: 'Agent général', sous: "Représentant d'une compagnie", icone: 'fa-user-tie', teinte: 'violet', to: '/assurances/creation?type=agent_general' },
  ],
};

const Role = ({ r }) => <Choix icone={r.icone} teinte={r.teinte} titre={r.titre} sous={r.sous} to={r.to || undefined} bientot={!r.to} />;

export default function OnboardingProfessionnel({ etape = 'pro' }) {
  const retour = useRetour(etape === 'roles' ? '/onboarding/professionnel' : '/');
  return (
    <div className="rg">
      <div className="rg-app">
        <EnTete onRetour={retour} texte="Professionnels" nom={etape === 'roles' ? 'Inscription' : 'Espace professionnel'}
          largeur={etape === 'roles' ? 50 : 0} fermerVers="/" />
        {etape === 'roles' ? (
          <section className="rg-view" key="roles">
            <h1 className="rg-q">Quel profil voulez-vous créer ?</h1>
            <p className="rg-sub">Choisissez votre activité : on vous emmène ensuite à la création de votre fiche.</p>
            <div className="rg-lbl" style={{ marginTop: 4 }}>Santé</div>
            <div className="rg-choices">{ROLES.sante.map((r) => <Role key={r.titre} r={r} />)}</div>
            <div className="rg-lbl">Assurance</div>
            <div className="rg-choices">{ROLES.assurance.map((r) => <Role key={r.titre} r={r} />)}</div>
            <div className="rg-spacer" />
            <Link to="/login" className="rg-link">Déjà inscrit ? Se connecter</Link>
          </section>
        ) : (
          <section className="rg-view" key="pro">
            <Illustration nom="pro" />
            <h1 className="rg-q">Êtes-vous professionnel ?</h1>
            <p className="rg-sub">Connectez-vous à votre espace ou inscrivez-vous sur {NOM_MARQUE}.</p>
            <div className="rg-choices">
              <Choix icone="fa-right-to-bracket" titre="Déjà inscrit ?" sous="Connectez-vous à votre espace" to="/login" />
              <Choix icone="fa-user-plus" teinte="corail" titre="S'inscrire ?" sous={`Devenez professionnel d'${NOM_MARQUE}`} to="/onboarding/inscription" />
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
