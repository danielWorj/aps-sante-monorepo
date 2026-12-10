// src/pages/recherche/useRetour.js
import { useCallback } from 'react';
import { useNavigate } from 'react-router-dom';

// Revenir en arrière dans l'historique du site, ou aller à `repli`
// quand la page a été ouverte directement.
export function useRetour(repli) {
  const navigate = useNavigate();
  return useCallback(() => {
    if ((window.history.state?.idx ?? 0) > 0) navigate(-1);
    else navigate(repli);
  }, [navigate, repli]);
}
