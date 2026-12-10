import { obtenirPosition } from "./geolocConsentement";
import { apiFetch } from "./apiClient";
import { detecterVille } from "../services/geoService";

// Une seule détection par session : le contexte Pays (PaysContext.jsx) et
// les écrans d'inscription partagent la même réponse, la modale de
// géolocalisation n'apparaît donc qu'une fois.
let detectionEnCours = null;

/**
 * Demande la position GPS du navigateur puis interroge le serveur
 * pour en déduire le pays APS correspondant.
 * Retourne l'objet `pays` (Prisma) ou `null` si indisponible/refusé —
 * l'appelant doit alors basculer sur une sélection manuelle.
 *
 * @param {{ forcer?: boolean }} [options] forcer : relance une nouvelle
 *   détection (bouton « Me localiser ») au lieu de réutiliser la précédente.
 */
export function detecterPaysUtilisateur({ forcer = false } = {}) {
  if (detectionEnCours && !forcer) return detectionEnCours;
  detectionEnCours = new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);

    obtenirPosition(
      async ({ coords }) => {
        try {
          const { pays } = await apiFetch(
            `/referentiels/pays/detecter?lat=${coords.latitude}&lng=${coords.longitude}`
          );
          resolve(pays);
        } catch {
          resolve(null);
        }
      },
      () => resolve(null), // permission refusée / timeout
      { timeout: 5000 }
    );
  });
  return detectionEnCours;
}

// Ville détectée : une seule demande de position par session, partagée par
// tous les parcours de la recherche guidée.
let villeEnCours = null;

/**
 * Demande la position GPS du navigateur (même modale de consentement que
 * pour le pays) puis interroge le serveur pour en déduire la ville APS la
 * plus proche. Retourne l'objet `ville` (avec son `arrondissement`) ou
 * `null` si la position est refusée ou ne correspond à aucune ville.
 *
 * @param {{ forcer?: boolean }} [options] forcer : nouvelle détection
 *   (bouton « Réessayer ») au lieu de réutiliser la précédente.
 */
export function detecterVilleUtilisateur({ forcer = false } = {}) {
  if (villeEnCours && !forcer) return villeEnCours;
  villeEnCours = new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    obtenirPosition(
      async ({ coords }) => {
        try {
          const { ville } = await detecterVille(coords.latitude, coords.longitude);
          resolve(ville ?? null);
        } catch {
          resolve(null);
        }
      },
      () => resolve(null), // permission refusée / délai dépassé
      { timeout: 8000 }
    );
  });
  return villeEnCours;
}
