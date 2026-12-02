// src/services/api.js
//
// Tous les appels serveur de l'application simplifiée, au même endroit.
// Mêmes routes que le site complet (client-plateform/src/services/*) ;
// seules deux sont propres à cette application :
//   - POST /auth/register-express        inscription patient minimale ;
//   - GET  /medecins?prochain_creneau=true  médecins triés par disponibilité.
import { apiFetch } from '../lib/apiClient';

const qs = (params = {}) => {
  const e = Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '');
  return e.length ? `?${new URLSearchParams(e)}` : '';
};

/* ── Référentiels ── */
export const listerPays = async () => (await apiFetch('/referentiels/pays')).pays ?? [];
export const listerSpecialites = async () => (await apiFetch('/specialites')).specialites ?? [];
export const listerUrgences = async (pays_id) => (await apiFetch(`/urgences${qs({ pays_id })}`)).urgences ?? [];

/* ── Médecins ── */
export const listerMedecins = async (filtres = {}) =>
  (await apiFetch(`/medecins${qs({ ...filtres, prochain_creneau: 'true' })}`)).medecins ?? [];
export const obtenirMedecin = async (id) => (await apiFetch(`/medecins/${id}`)).medecin;
export const listerCreneauxLibres = async (medecinId, date_debut, date_fin) =>
  (await apiFetch(`/medecins/${medecinId}/agenda${qs({ libres: 'true', date_debut, date_fin })}`)).creneaux ?? [];
export const teleconsultationPossible = async (medecinId) =>
  Boolean((await apiFetch(`/medecins/${medecinId}/teleconsultation-possible`))?.possible);

/* ── Rendez-vous ── */
export const creerRendezVous = async (donnees) => {
  const data = await apiFetch('/rendez-vous', { method: 'POST', body: donnees });
  return { ...data.rendez_vous, echeance_confirmation: data.echeance_confirmation ?? null };
};
export const obtenirRendezVous = async (id) => (await apiFetch(`/rendez-vous/${id}`)).rendez_vous;
export const publierDemandeDirecte = (donnees) => apiFetch('/offres-rdv/directe', { method: 'POST', body: donnees });

/* ── Paiement (le montant est toujours recalculé par le serveur) ── */
export const devisPaiement = (rdvId, agregateur) =>
  apiFetch(`/paiement/rendez-vous/${rdvId}/devis${qs({ agregateur })}`);
// Stripe Checkout : le serveur renvoie le patient sur CE site (origine autorisée).
export const payerParCarte = async (rdvId) =>
  (await apiFetch(`/paiement/rendez-vous/${rdvId}/paiement`, { method: 'POST', body: { retour: window.location.origin } })).url;
export const payerParMobileMoney = (rdvId, numero) =>
  apiFetch(`/paiement/rendez-vous/${rdvId}/paiement-campay`, { method: 'POST', body: { numero } });
export const statutPaiement = (rdvId) => apiFetch(`/paiement/rendez-vous/${rdvId}/paiement`);
export const annulerPaiementEnCours = (rdvId) =>
  apiFetch(`/paiement/rendez-vous/${rdvId}/paiement/annuler`, { method: 'POST' });

/* ── Compte ── */
export const configurationConnexion = () => apiFetch('/auth/configuration-connexion', { skipAuthRetry: true });
export const inscrireExpress = (donnees) =>
  apiFetch('/auth/register-express', { method: 'POST', body: donnees, skipAuthRetry: true });
export const connecterParPin = (telephone, pays_iso2, pin) =>
  apiFetch('/auth/login-pin', { method: 'POST', body: { telephone, pays_iso2, pin }, skipAuthRetry: true });
export const rafraichirToken = () => apiFetch('/auth/refresh', { method: 'POST', skipAuthRetry: true });
export const profilCourant = async () => (await apiFetch('/auth/me')).utilisateur;
export const deconnecter = () => apiFetch('/auth/logout', { method: 'POST', skipAuthRetry: true });
export const envoyerCode = (donnees) =>
  apiFetch('/verification-telephone/envoyer', { method: 'POST', body: donnees, skipAuthRetry: true });
export const verifierCode = (donnees) =>
  apiFetch('/verification-telephone/verifier', { method: 'POST', body: donnees, skipAuthRetry: true });
export const statutVerificationInverse = (verification_id) =>
  apiFetch('/verification-telephone/statut', { method: 'POST', body: { verification_id }, skipAuthRetry: true });
export const verifierPin = (pin) => apiFetch('/auth/pin/verifier', { method: 'POST', body: { pin }, skipPinRetry: true });

/* ── Nouvel appareil (réponse « appareil_a_valider » de la connexion) ── */
const jeton = (token) => ({ skipAuthRetry: true, skipPinRetry: true, authOverride: `Bearer ${token}` });
export const validationParApplication = (token) => apiFetch('/auth/appareil/application', { method: 'POST', ...jeton(token) });
export const validationParWhatsapp = (token) => apiFetch('/auth/appareil/whatsapp', { method: 'POST', ...jeton(token) });
export const validerAppareil = (token, preuve) =>
  apiFetch('/auth/appareil/valider', { method: 'POST', body: { preuve_telephone: preuve }, ...jeton(token) });
export const sonderConnexionApplication = (demandeId, secret) =>
  apiFetch(`/auth/connexion-application/${demandeId}/statut`, { method: 'POST', body: { secret }, skipAuthRetry: true });

/* ── Inscriptions professionnelles (multipart : champs + pièces) ── */
function formulaire(champs, fichiers = {}) {
  const f = new FormData();
  Object.entries(champs).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') f.append(k, typeof v === 'boolean' ? String(v) : v);
  });
  Object.entries(fichiers).forEach(([k, v]) => { if (v) f.append(k, v); });
  return f;
}
export const listerVilles = async (pays_id) => (await apiFetch(`/referentiels/villes${qs({ pays_id })}`)).villes ?? [];
export const verifierOrdre = (numero_ordre) => apiFetch('/medecins/verifier-ordre', { method: 'POST', body: { numero_ordre } });
// Médecin : route publique, crée le compte (numéro + PIN) et la fiche.
export const creerMedecin = (champs, fichiers) => apiFetch('/medecins', { method: 'POST', body: formulaire(champs, fichiers) });
// Établissements : compte connecté, rattaché comme responsable (responsable_moi).
const ROUTES_ETABLISSEMENT = {
  pharmacie: '/pharmacies',
  structure: '/centres-sante',
  laboratoire: '/laboratoires',
  assurance: '/services-assurance',
};
export const creerEtablissement = (type, champs, fichiers) =>
  apiFetch(ROUTES_ETABLISSEMENT[type], { method: 'POST', body: formulaire({ ...champs, responsable_moi: true }, fichiers) });
