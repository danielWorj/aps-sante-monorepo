// src/components/geoloc/resumeVille.js
// Ce qu'on garde d'une ville (sessionStorage des parcours).
export const resumeVille = (v) => (v ? { ville_id: v.ville_id, nom: v.nom, pays_id: v.pays_id, arrondissement_id: v.arrondissement_id ?? null } : null);
