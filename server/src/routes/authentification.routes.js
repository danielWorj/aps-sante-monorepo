// src/routes/authentification.routes.js
// Composant "authentification" : inscription, connexion, refresh,
// déconnexion, profil courant, gestion des comptes privilégiés.
import { Router } from "express";
import { inscrireExpress } from "../controllers/inscriptionExpress.controller.js";
import { connecterParOtp, demanderRdvExpress } from "../controllers/demandeRdvExpress.controller.js";
import {
  inscrire,
  connecter,
  changerMotDePasseInitial,
  rafraichirToken,
  deconnecter,
  profil,
  creerCompteAdministre,
  amorcerSuperAdmin,
} from "../controllers/authentification.controller.js";
import {
  connecterParPinCtrl,
  changerPinInitialCtrl,
  definirPinCtrl,
  verifierPinCtrl,
  listerEspacesCtrl,
  choisirEspaceCtrl,
} from "../controllers/pin.controller.js";
import {
  configurationConnexionCtrl,
  reinitialiserPinCtrl,
  verifierTelephoneCtrl,
  demanderConnexionApplicationCtrl,
  sonderConnexionApplicationCtrl,
  demandesConnexionCtrl,
  repondreDemandeConnexionCtrl,
  demanderValidationApplicationCtrl,
  validerAppareilParPreuveCtrl,
  demanderValidationWhatsappCtrl,
} from "../controllers/connexionApplication.controller.js";
import {
  authentifier,
  exigerTokenChangementMotDePasse,
  exigerTokenChangementPin,
  exigerTokenValidationAppareil,
} from "../middlewares/auth.middleware.js";
import { autoriser } from "../middlewares/autorisation.middleware.js";

const router = Router();

// ─── Authentification publique ───────────────────────────────
// /register ne peut créer QUE des comptes "patient" (voir le
// contrôleur) : c'est la seule route de création de compte accessible
// sans authentification.
router.post("/register", inscrire);
// Inscription patient minimale (application simplifiée) : patient seulement,
// numéro + PIN, session ouverte directement.
router.post("/register-express", inscrireExpress);
// Page /medecin (client-express) : demande de RDV SANS compte ni session
// (compte créé sans PIN, OTP envoyé sur WhatsApp), puis connexion par OTP.
router.post("/demande-rdv-express", demanderRdvExpress);
router.post("/otp/connexion", connecterParOtp);
router.post("/login", connecter);
// Route "publique" au sens où elle ne passe pas par `authentifier`,
// mais protégée par exigerTokenChangementMotDePasse : seul le token
// restreint renvoyé par /login (quand mot_de_passe_a_changer=true)
// permet de l'appeler. Voir authentification.controller.js.
router.post(
  "/changer-mot-de-passe-initial",
  exigerTokenChangementMotDePasse,
  changerMotDePasseInitial
);
router.post("/refresh", rafraichirToken);

// ─── Connexion numéro + code PIN (à côté de l'email + mot de passe) ──
// login-pin : public, limité en débit (index.js) et par compte (5 essais).
// changer-pin-initial : token restreint du PIN provisoire uniquement.
router.post("/login-pin", connecterParPinCtrl);
router.post("/changer-pin-initial", exigerTokenChangementPin, changerPinInitialCtrl);
// Choisir / changer son numéro de connexion et son PIN (session ouverte).
router.post("/pin", authentifier, definirPinCtrl);
// Confirmer son PIN (actions sensibles, déverrouillage de l'application) :
// nouveau jeton valable 5 min pour les actions protégées par exigerPinRecent.
router.post("/pin/verifier", authentifier, verifierPinCtrl);
// Espaces du compte (patient, médecin, structure gérée, publicités…).
router.get("/espaces", authentifier, listerEspacesCtrl);
router.post("/espaces/choisir", authentifier, choisirEspaceCtrl);

// Ce que les écrans doivent proposer (vérification du numéro par code…).
router.get("/configuration-connexion", configurationConnexionCtrl);
// Vérification du numéro par code (VERIFICATION_TELEPHONE_ACTIVE=true) :
// code PIN oublié (public, limité en débit) et numéro d'un compte existant.
router.post("/pin/reinitialiser", reinitialiserPinCtrl);
router.post("/telephone/verifier", authentifier, verifierTelephoneCtrl);

// Nouvel appareil (token restreint « validation_appareil ») : confirmation
// depuis l'application connectée ailleurs, ou preuve WhatsApp inversée.
router.post("/appareil/application", exigerTokenValidationAppareil, demanderValidationApplicationCtrl);
router.post("/appareil/whatsapp", exigerTokenValidationAppareil, demanderValidationWhatsappCtrl);
router.post("/appareil/valider", exigerTokenValidationAppareil, validerAppareilParPreuveCtrl);

// Connexion web validée depuis l'application mobile.
router.post("/connexion-application", demanderConnexionApplicationCtrl);
router.post("/connexion-application/:id/statut", sonderConnexionApplicationCtrl);
router.get("/connexion-application/demandes", authentifier, demandesConnexionCtrl);
router.post("/connexion-application/demandes/:id/repondre", authentifier, repondreDemandeConnexionCtrl);
router.post("/logout", authentifier, deconnecter);
router.get("/me", authentifier, profil);

// ─── Gestion des comptes privilégiés (protégée) ──────────────
// Création de comptes médecin / agent_xxx / admin / superadmin par un
// admin ou un superadmin déjà authentifié. La matrice de permissions
// fine (qui peut créer quel rôle) est appliquée dans le contrôleur.
router.post(
  "/comptes",
  authentifier,
  autoriser("admin", "superadmin"),
  creerCompteAdministre
);

// ─── Amorçage du tout premier superadmin ─────────────────────
// Route publique mais verrouillée par le header X-Setup-Token (doit
// correspondre à la variable d'environnement SETUP_TOKEN) et
// définitivement désactivée dès qu'un superadmin existe déjà. Ne pas
// exposer publiquement cet environnement une fois l'amorçage terminé :
// retirez SETUP_TOKEN du serveur après usage.
router.post("/bootstrap-superadmin", amorcerSuperAdmin);

export default router;