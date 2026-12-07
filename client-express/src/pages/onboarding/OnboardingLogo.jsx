/**
 * Logo AZA SANTE affiché en tête de chaque écran d'onboarding (charte du
 * 7 décembre 2026, fond transparent).
 * `taille` : "grand" sur l'écran d'accueil (verrouillage vertical, avec
 * slogan), "petit" ailleurs (emblème seul).
 */
import { NOM_MARQUE } from '../../lib/marque';

export default function OnboardingLogo({ taille = 'petit' }) {
  return (
    <img
      src={taille === 'grand' ? '/logo-aza-sante-vertical.svg' : '/logo-aza-sante-embleme.svg'}
      alt={`Logo ${NOM_MARQUE}`}
      className={`onboarding-logo onboarding-logo-${taille}`}
    />
  );
}
