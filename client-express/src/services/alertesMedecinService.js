// src/services/alertesMedecinService.js
// Alertes de l'espace médecin (maquette mobile/modifications-client-express.html) :
// alarme des demandes à confirmer et état « disponibilités vides ».
import { apiFetch } from '../lib/apiClient';

/** GET /medecins/mon-espace/alarmes -> { alarmes, duree_sonnerie_s, relance_minutes } */
export function listerMesAlarmes() {
  return apiFetch('/medecins/mon-espace/alarmes');
}

/** POST /medecins/mon-espace/alarmes/ajourner — prochaine sonnerie dans 30 min. */
export function ajournerMesAlarmes(alarmes) {
  return apiFetch('/medecins/mon-espace/alarmes/ajourner', {
    method: 'POST',
    body: { elements: alarmes.map((a) => ({ type: a.type, id: a.id })) },
  });
}

/** GET /medecins/mon-espace/agenda-etat -> { vide, jours, creneaux_libres } */
export function obtenirEtatMonAgenda() {
  return apiFetch('/medecins/mon-espace/agenda-etat');
}
