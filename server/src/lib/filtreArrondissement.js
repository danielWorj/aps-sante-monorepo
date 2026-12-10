// src/lib/filtreArrondissement.js
//
// Filtre « ?arrondissement_id=... » des annuaires publics (médecins,
// pharmacies, centres de santé, services d'assurance) : ne garde que les
// fiches dont la ville appartient à cet arrondissement. Utilisé par la
// recherche guidée quand la ville choisie n'a aucun professionnel : elle
// propose alors ceux des autres villes du même arrondissement.
//
// Filtre RELATIONNEL (ville -> arrondissement) : il s'ajoute au `where`
// Prisma, jamais aux filtres « à plat » des recherches PostGIS (lib/geo.js).

const UUID_RE = /^[0-9a-f-]{36}$/i;

/**
 * @param {object} query req.query
 * @param {string} [relationVille] nom de la relation vers Ville ("ville",
 *   ou "ville_exercice" pour les médecins)
 * @returns {{ where: object } | { erreur: string }}
 */
export function lireFiltreArrondissement(query, relationVille = "ville") {
  const brut = query?.arrondissement_id;
  if (brut === undefined || brut === "") return { where: {} };
  const id = String(brut).trim();
  if (!UUID_RE.test(id)) return { erreur: "arrondissement_id invalide." };
  return { where: { [relationVille]: { arrondissement_id: id } } };
}
