// src/pages/medecins/outils.js
// Aides partagées par le parcours mobile de la page Médecins
// (ParcoursMedecins.jsx, ProfilEtape.jsx, EtapesRdv.jsx).
import { aUnTarif } from '../../utils/tarif';

// Spécialité des médecins généralistes (référentiel : « Médecine générale »).
export const GENERALISTE = /m[ée]decine\s+g[ée]n[ée]rale|g[ée]n[ée]raliste/i;

// Icône + teinte d'une spécialité, d'après son nom (mêmes règles que la recherche guidée).
const ICONES_SPECIALITE = [
  [/g[ée]n[ée]ral/i, 'fa-stethoscope', 'vert'],
  [/p[ée]diat/i, 'fa-baby', 'ambre'],
  [/gyn[ée]co|obst[ée]t/i, 'fa-person-pregnant', 'corail'],
  [/cardio/i, 'fa-heart-pulse', 'corail'],
  [/dent|stomato/i, 'fa-tooth', 'bleu'],
  [/ophtalm/i, 'fa-eye', 'violet'],
  [/dermato/i, 'fa-hand-dots', 'ambre'],
  [/neuro/i, 'fa-brain', 'violet'],
  [/rhumato|ortho|traumato/i, 'fa-bone', 'bleu'],
  [/o\.?r\.?l|oto/i, 'fa-ear-listen', 'vert'],
  [/pneumo/i, 'fa-lungs', 'bleu'],
  [/psy/i, 'fa-head-side-virus', 'violet'],
  [/uro|n[ée]phro/i, 'fa-droplet', 'bleu'],
];
export const iconeSpecialite = (nom) => {
  const trouve = ICONES_SPECIALITE.find(([re]) => re.test(nom || ''));
  return trouve ? { icone: trouve[1], teinte: trouve[2] } : { icone: 'fa-user-doctor', teinte: 'gris' };
};

export const PAR_PAGE = 5;

export const nomMedecin = (m) => `Dr ${m?.utilisateur?.prenom ?? ''} ${m?.utilisateur?.nom ?? ''}`.replace(/\s+/g, ' ').trim();
export const nomVilleMedecin = (m) => m?.ville_exercice?.nom ?? '';
export const idVilleMedecin = (m) => m?.ville_exercice_id ?? m?.ville_exercice?.ville_id ?? null;
export const montant = (v) => `${Number(v).toLocaleString('fr-FR').replace(/\s/g, ' ')} FCFA`;
export const tarifDe = (m) => (aUnTarif(m?.tarif_indicatif) ? Number(m.tarif_indicatif) : null);
export const noteLisible = (n) => Number(n).toLocaleString('fr-FR', { maximumFractionDigits: 1 });
export const accorder = (n, un, plusieurs) => (n > 1 ? plusieurs : un);

/** « Aminata Ngono Bella » -> { prenom: 'Aminata', nom: 'Ngono Bella' } ; null si un seul mot. */
export function separerNomComplet(texte) {
  const mots = String(texte || '').trim().split(/\s+/).filter(Boolean);
  if (mots.length < 2) return null;
  return { prenom: mots[0], nom: mots.slice(1).join(' ') };
}

export function lireEtat(cle) {
  try { return JSON.parse(sessionStorage.getItem(cle)) || {}; } catch { return {}; }
}
export function ecrireEtat(cle, etat) {
  try { sessionStorage.setItem(cle, JSON.stringify(etat)); } catch { /* navigation privée */ }
}

// Ce qu'on garde du médecin choisi (sessionStorage) : le nécessaire aux écrans de RDV.
export const resumeMedecin = (m) => ({
  medecin_id: m.medecin_id,
  nom: nomMedecin(m),
  specialite: m.specialite?.nom || '',
  photo_url: m.photo_url || null,
  ville: nomVilleMedecin(m),
  tarif: tarifDe(m),
  visio: Boolean(m.teleconsultation_activee),
});
