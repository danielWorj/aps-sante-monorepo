// src/utils/emailFictif.js
//
// Comptes patients créés sans e-mail (inscription express : nom + numéro +
// PIN). La colonne utilisateur.email reste obligatoire et unique : on y
// range une adresse technique dérivée du numéro, dans le domaine réservé
// « .invalid » (RFC 2606), qui ne peut jamais recevoir de courrier.
//   - adresseEmailValide (email.service.js) la refuse : aucun envoi ;
//   - serialiserUtilisateur la masque (email: null côté clients) ;
//   - Stripe ne la reçoit pas (stripeService.js).
// Le patient peut ajouter une vraie adresse plus tard depuis son profil.

export const DOMAINE_SANS_EMAIL = "sans-email.invalid";

/** Adresse technique d'un compte sans e-mail, à partir du numéro normalisé (chiffres). */
export function emailSansAdresse(telephoneConnexion) {
  return `${String(telephoneConnexion).replace(/\D/g, "")}@${DOMAINE_SANS_EMAIL}`;
}

/** Vrai pour une adresse technique (aucune boîte derrière). */
export function estEmailFictif(email) {
  return typeof email === "string" && email.trim().toLowerCase().endsWith(".invalid");
}
