// src/hooks/useEcranEtroit.js
// true tant que la fenêtre est plus étroite que `largeur` px (téléphone, ou
// fenêtre étroite sur PC) ; suit les redimensionnements.
import { useSyncExternalStore } from 'react';

export const LARGEUR_MOBILE = 768;

export function useEcranEtroit(largeur = LARGEUR_MOBILE) {
  const requete = `(max-width: ${largeur - 0.02}px)`;
  return useSyncExternalStore(
    (rappel) => {
      const mq = window.matchMedia(requete);
      mq.addEventListener('change', rappel);
      return () => mq.removeEventListener('change', rappel);
    },
    () => window.matchMedia(requete).matches,
    () => false,
  );
}
