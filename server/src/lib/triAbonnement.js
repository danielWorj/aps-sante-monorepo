// src/lib/triAbonnement.js
//
// Ordre des annuaires publics : les fiches qui ont un abonnement PAYÉ en
// cours passent devant, du niveau le plus haut au plus bas ; les autres
// (sans abonnement, en grâce, gratuité d'amorçage, « non requis ») suivent.
// À rang égal, l'ordre d'origine est conservé (tri stable) : la pertinence,
// la note ou l'ordre alphabétique décidés par chaque liste restent valables
// à l'intérieur de chaque groupe.
//
// Jamais appliqué à une recherche « autour de moi » : la distance prime.

/**
 * Rang « payé » d'un résultat de résolution de droits (resoudreDroitsEnLot,
 * resoudreDroitsPresenceEnLot) : rang du niveau si l'abonnement est actif,
 * 0 sinon.
 * @param {{ statut_abonnement?: string, niveau_rang?: number } | undefined} resolution
 */
export function rangPaye(resolution) {
  return resolution?.statut_abonnement === "actif" ? (resolution.niveau_rang ?? 1) : 0;
}

/**
 * Tri stable : rang payé décroissant, puis ordre d'origine.
 * @template T
 * @param {T[]} fiches
 * @param {(fiche: T) => number} rangDe
 * @returns {T[]} nouvelle liste
 */
export function trierPayantsDabord(fiches, rangDe) {
  return fiches
    .map((fiche, i) => ({ fiche, i, rang: rangDe(fiche) }))
    .sort((a, b) => b.rang - a.rang || a.i - b.i)
    .map((x) => x.fiche);
}
