// src/routes/referentiels.routes.js
// Composant "référentiels" : Langue, Devise, Pays, Ville, Role.
//
// Lecture (GET) :
//   - Langue / Devise / Pays / Ville : PUBLIQUE, sans authentification.
//     Ces données géographiques non sensibles doivent être consultables
//     AVANT inscription (ex : remplir un `pays_id` dans un formulaire
//     public). Les laisser derrière `authentifier` créait un problème
//     d'œuf-et-poule : impossible de lister les pays sans déjà avoir
//     un compte.
//   - Role (IAM) : reste réservé aux utilisateurs authentifiés, ces
//     données décrivant la structure des privilèges de la plateforme.
// Écriture (POST/PUT) : admin ou superadmin.
// Suppression (DELETE) : superadmin uniquement (impact transverse sur
// les autres modules qui référencent ces tables par FK).
import { Router } from "express";
import {
  listerLangues,
  obtenirLangue,
  creerLangue,
  modifierLangue,
  supprimerLangue,
  listerDevises,
  obtenirDevise,
  creerDevise,
  modifierDevise,
  supprimerDevise,
  listerPays,
  obtenirPays,
  creerPays,
  modifierPays,
  supprimerPays,
  listerVilles,
  obtenirVille,
  creerVille,
  modifierVille,
  supprimerVille,
  listerRoles,
  obtenirRole,
  creerRole,
  modifierRole,
  supprimerRole,
  detecterPaysParPosition,
  detecterVilleParPosition,
  listerArrondissements,
  modifierArrondissement,
  supprimerArrondissement,
  obtenirSourceVillesPublique,
  rechercherVilles,
  importerVille,
  obtenirConfigSourceVilles,
  modifierConfigSourceVilles,
  testerConfigSourceVilles,
} from "../controllers/referentiels.controller.js";
import { authentifier } from "../middlewares/auth.middleware.js";
import { autoriser } from "../middlewares/autorisation.middleware.js";

const router = Router();

// ─── Langues ──────────────────────────────────────────────────
router.get("/langues", listerLangues);
router.get("/langues/:id", obtenirLangue);
router.post("/langues", authentifier, autoriser("superadmin"), creerLangue);
router.put("/langues/:id", authentifier, autoriser("superadmin"), modifierLangue);
router.delete("/langues/:id", authentifier, autoriser("superadmin"), supprimerLangue);

// ─── Devises ──────────────────────────────────────────────────
router.get("/devises", listerDevises);
router.get("/devises/:id", obtenirDevise);
router.post("/devises", authentifier, autoriser("superadmin"), creerDevise);
router.put("/devises/:id", authentifier, autoriser("superadmin"), modifierDevise);
router.delete("/devises/:id", authentifier, autoriser("superadmin"), supprimerDevise);

// ─── Pays ─────────────────────────────────────────────────────
router.get("/pays", listerPays);
router.get("/pays/detecter", detecterPaysParPosition);
router.get("/pays/:id", obtenirPays);
router.post("/pays", authentifier, autoriser("superadmin"), creerPays);
router.put("/pays/:id", authentifier, autoriser("superadmin"), modifierPays);
router.delete("/pays/:id", authentifier, autoriser("superadmin"), supprimerPays);

// ─── Villes ───────────────────────────────────────────────────
router.get("/villes", listerVilles);
// Recherche manuel / Google Maps (avant /villes/:id). Rate-limit dans index.js.
router.get("/villes/source", obtenirSourceVillesPublique);
router.get("/villes/rechercher", rechercherVilles);
// Ville la plus proche d'une position (recherche guidée), avant /villes/:id.
router.get("/villes/detecter", detecterVilleParPosition);
router.post("/villes/importer", importerVille);
router.get("/villes/:id", obtenirVille);
router.post("/villes", authentifier, autoriser("admin", "superadmin"), creerVille);
router.put("/villes/:id", authentifier, autoriser("admin", "superadmin"), modifierVille);
router.delete("/villes/:id", authentifier, autoriser("superadmin"), supprimerVille);

// ─── Arrondissements (regroupement de villes) ────────────────
// Lecture publique. Création : via la fiche ville (arrondissement_nom).
router.get("/arrondissements", listerArrondissements);
router.put("/arrondissements/:id", authentifier, autoriser("admin", "superadmin"), modifierArrondissement);
router.delete("/arrondissements/:id", authentifier, autoriser("admin", "superadmin"), supprimerArrondissement);

// ─── Source des villes (back-office) ─────────────────────────
router.get("/source-villes", authentifier, autoriser("admin", "superadmin"), obtenirConfigSourceVilles);
router.put("/source-villes", authentifier, autoriser("superadmin"), modifierConfigSourceVilles);
router.post("/source-villes/tester", authentifier, autoriser("superadmin"), testerConfigSourceVilles);

// ─── Rôles (IAM) ──────────────────────────────────────────────
router.get("/roles", authentifier, listerRoles);
router.get("/roles/:id", authentifier, obtenirRole);
router.post("/roles", authentifier, autoriser("superadmin"), creerRole);
router.put("/roles/:id", authentifier, autoriser("superadmin"), modifierRole);
router.delete("/roles/:id", authentifier, autoriser("superadmin"), supprimerRole);

export default router;