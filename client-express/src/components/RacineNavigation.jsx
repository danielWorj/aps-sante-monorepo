import { useLayoutEffect, useRef } from 'react';
import { Outlet, useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import AppelVisioEntrant from './visio/AppelVisioEntrant';
import AlarmeDemandeRdv from './visio/AlarmeDemandeRdv';

/**
 * Racine de toutes les routes : remet la page en haut à chaque changement
 * de page.
 *
 * Sans elle, la nouvelle page héritait de la position de défilement de la
 * précédente : encore courte pendant son chargement, elle se retrouvait
 * calée sur le pied de page, puis `html{scroll-behavior:smooth}` faisait
 * défiler visiblement. On remonte donc AVANT le rendu à l'écran
 * (useLayoutEffect) et sans animation (behavior: 'instant').
 *
 * - Liens avec ancre (/home#application, /contact#faq) : la page gère le
 *   défilement vers l'ancre elle-même, on n'y touche pas.
 * - Retour / avance du navigateur (POP) : on laisse la position telle quelle.
 *
 * Écran d'accueil (/home), décision du 13/12/2026 : recharger la page ou
 * appuyer sur « Précédent » ramène à l'onboarding (/).
 *   - rechargement : détecté une seule fois, au démarrage de l'application
 *     (type de navigation « reload » du navigateur) ;
 *   - « Précédent » : retour arrière (POP vers une entrée d'historique plus
 *     ancienne) en quittant /home ; « Suivant » n'est pas concerné ;
 *   - /home ouvert en premier dans l'onglet : l'onboarding est ajouté avant
 *     lui dans l'historique (sinon « Précédent » quitterait le site).
 *
 * Monte aussi l'appel visio entrant (patient) et l'alarme des demandes de
 * rendez-vous (médecin), présents sur toutes les pages.
 */
const ACCUEIL = '/home';
const ONBOARDING = '/';

// Position dans l'historique, posée par React Router dans history.state.
const positionHistorique = () => (typeof window.history.state?.idx === 'number' ? window.history.state.idx : null);

function pageRechargee() {
  try {
    return performance.getEntriesByType('navigation')[0]?.type === 'reload';
  } catch {
    return false;
  }
}
export default function RacineNavigation() {
  const { pathname, hash, search } = useLocation();
  const typeNavigation = useNavigationType();
  const navigate = useNavigate();
  const precedent = useRef(null); // { pathname, idx } de l'écran précédent

  useLayoutEffect(() => {
    const idx = positionHistorique();
    const avant = precedent.current;
    precedent.current = { pathname, idx };
    // Démarrage de l'application : /home rechargé -> onboarding.
    if (!avant) {
      if (pathname === ACCUEIL && pageRechargee()) {
        navigate(ONBOARDING, { replace: true });
      } else if (pathname === ACCUEIL && idx === 0) {
        // /home ouvert en premier (lien direct, favori) : l'onboarding est
        // glissé AVANT lui dans l'historique, pour que « Précédent » y mène
        // au lieu de quitter le site.
        precedent.current = null;
        navigate(ONBOARDING, { replace: true });
        navigate(`${ACCUEIL}${search}${hash}`);
      }
      return;
    }
    // « Précédent » depuis /home -> onboarding.
    const retourArriere = typeNavigation === 'POP' && avant.idx !== null && idx !== null && idx < avant.idx;
    if (avant.pathname === ACCUEIL && pathname !== ACCUEIL && pathname !== ONBOARDING && retourArriere) {
      navigate(ONBOARDING, { replace: true });
    }
  }, [pathname]); // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => {
    if (hash || typeNavigation === 'POP') return;
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, [pathname]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <Outlet />
      {/* Patient : appel entrant quand le médecin lance la visio. */}
      <AppelVisioEntrant />
      {/* Médecin : alarme des demandes de RDV à confirmer. */}
      <AlarmeDemandeRdv />
    </>
  );
}
