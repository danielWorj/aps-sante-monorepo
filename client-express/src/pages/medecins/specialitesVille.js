// src/pages/medecins/specialitesVille.js
import { useEffect, useState } from 'react';

import { listerSpecialites } from '../../services/medecinService';

/* =====================================================================
 * Spécialités de la ville (avec leur nombre de médecins), partagées par
 * l'écran lieu (compteurs généralistes / spécialistes), l'écran
 * spécialités et la liste (identifiant de la médecine générale).
 * ===================================================================== */
const cacheSpecialites = new Map();
function specialitesDeLaVille(paysId, villeId) {
  const cle = `${paysId}|${villeId}`;
  if (!cacheSpecialites.has(cle)) {
    cacheSpecialites.set(cle, listerSpecialites(undefined, { avecNombreMedecins: true, paysId, villeId })
      .then((l) => l || [])
      .catch((err) => { cacheSpecialites.delete(cle); throw err; }));
  }
  return cacheSpecialites.get(cle);
}
export function useSpecialitesVille(paysId, villeId) {
  const cle = paysId && villeId ? `${paysId}|${villeId}` : null;
  const [reponse, setReponse] = useState({ cle: null, liste: null });
  useEffect(() => {
    if (!cle) return undefined;
    let annule = false;
    specialitesDeLaVille(paysId, villeId)
      .then((l) => { if (!annule) setReponse({ cle, liste: l }); })
      .catch(() => { if (!annule) setReponse({ cle, liste: [] }); });
    return () => { annule = true; };
  }, [cle, paysId, villeId]);
  return reponse.cle === cle ? reponse.liste : null;
}
