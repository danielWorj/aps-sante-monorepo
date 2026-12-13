import { Link } from 'react-router-dom';
import OnboardingLogo from './OnboardingLogo';
import { NOM_MARQUE } from '../../lib/marque';

/**
 * Écran 1 — Accueil / choix initial du parcours d'onboarding
 * (maquette mobile/new-onboarding-web.html).
 *
 * Point d'entrée proposé avant la page /home classique, pour orienter
 * immédiatement un nouvel arrivant entre deux intentions :
 *   - « Je recherche un professionnel » : liste des professionnels au style
 *     de la recherche guidée (/recherche), sur tous les écrans ;
 *   - « Êtes-vous professionnel ? » : se connecter ou s'inscrire
 *     (/onboarding/professionnel).
 *
 * La carte d'alerte rappelle que la plateforme est un annuaire. Version
 * compacte (Onboarding.css) : la page tient sur un écran de PC.
 *
 * Un lien discret "Passer" permet de rejoindre directement /home sans
 * passer par le reste du parcours.
 */
export default function OnboardingAccueil() {
  return (
    <section className="onboarding-shell is-compact">
      <div className="container-aps onboarding-container">
        <div className="onboarding-intro">
          <OnboardingLogo taille="grand" />
          <span className="eyebrow">L&apos;application pluridisciplinaire de santé et d&apos;assurance</span>
          <p className="onboarding-description">
            Trouvez en un clic un professionnel (médecin, assurance, pharmacien, ...)
          </p>

          <div className="onboarding-alerte" role="note">
            <span className="icon-wrap"><i className="fa-solid fa-circle-info" /></span>
            <span>
              <b>{NOM_MARQUE} est un annuaire.</b>
              <p>
                {NOM_MARQUE} est une plateforme qui vous met en relation avec des professionnels de santé et des
                assurances rigoureusement sélectionnés. Elle ne fournit aucune prestation médicale et ne
                commercialise aucun produit d&apos;assurance.
              </p>
            </span>
          </div>

          <h1>Que souhaitez-vous faire ?</h1>
        </div>

        <div className="onboarding-choices">
          <Link to="/recherche" className="onboarding-choice-card">
            <span className="icon-wrap">
              <i className="fa-solid fa-magnifying-glass" />
            </span>
            <span>
              <span className="choice-title">Je recherche un professionnel</span>
              <span className="choice-sub">Médecins, pharmacies, laboratoires, assurances…</span>
            </span>
            <i className="fa-solid fa-chevron-right" />
          </Link>

          <Link to="/onboarding/professionnel" className="onboarding-choice-card is-pro">
            <span className="icon-wrap">
              <i className="fa-solid fa-user-doctor" />
            </span>
            <span>
              <span className="choice-title">Êtes-vous professionnel ?</span>
              <span className="choice-sub">Se connecter ou s&apos;inscrire</span>
            </span>
            <i className="fa-solid fa-chevron-right" />
          </Link>
        </div>

        <Link to="/home" className="onboarding-skip">
          Passer <i className="fa-solid fa-arrow-right" />
        </Link>
      </div>
    </section>
  );
}
