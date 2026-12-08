// src/routes/consultationUrgente.routes.js
// Consultation urgente — voir services/consultationUrgente.service.js.
//   Public  : médecins disponibles (4 mieux notés libres), envoi de l'urgence
//             (connecté ou nom + numéro), page du lien WhatsApp (résumé,
//             ouverture de session sans PIN, refus du médecin proposé).
//   Patient : ses urgences, refus d'une proposition.
//   Admin   : liste, compteurs (sonnerie), détail, prise en charge,
//             acceptation / proposition d'un médecin, renvoi du lien, refus.
// Envoi et lien : limités en débit dans index.js.
import { Router } from "express";
import { authentifier } from "../middlewares/auth.middleware.js";
import { authentifierOptionnel } from "../middlewares/authOptionnel.middleware.js";
import { autoriser } from "../middlewares/autorisation.middleware.js";
import {
  attribuerAdmin,
  autresMedecinsPourAdmin,
  compteursPourAdmin,
  consulterLien,
  detailPourAdmin,
  listerMedecinsDisponibles,
  listerMesUrgences,
  listerPourAdmin,
  ouvrirSessionParLien,
  prendreEnChargeAdmin,
  refuserAdmin,
  refuserMaProposition,
  refuserPropositionParLien,
  renvoyerLienAdmin,
  signalerUrgence,
} from "../controllers/consultationUrgente.controller.js";

const router = Router();
const admin = [authentifier, autoriser("admin", "superadmin")];

// Chemins fixes avant « :id ».
router.get("/consultations-urgentes/medecins", listerMedecinsDisponibles);
router.get("/consultations-urgentes/mes-urgences", authentifier, listerMesUrgences);
router.get("/consultations-urgentes/lien/:jeton", consulterLien);
router.post("/consultations-urgentes/lien/:jeton/session", ouvrirSessionParLien);
router.post("/consultations-urgentes/lien/:jeton/refuser", refuserPropositionParLien);

router.get("/consultations-urgentes/admin", ...admin, listerPourAdmin);
router.get("/consultations-urgentes/admin/compteurs", ...admin, compteursPourAdmin);
router.get("/consultations-urgentes/admin/:id", ...admin, detailPourAdmin);
router.get("/consultations-urgentes/admin/:id/medecins", ...admin, autresMedecinsPourAdmin);
router.post("/consultations-urgentes/admin/:id/prendre", ...admin, prendreEnChargeAdmin);
router.post("/consultations-urgentes/admin/:id/attribuer", ...admin, attribuerAdmin);
router.post("/consultations-urgentes/admin/:id/renvoyer-lien", ...admin, renvoyerLienAdmin);
router.post("/consultations-urgentes/admin/:id/refuser", ...admin, refuserAdmin);

router.post("/consultations-urgentes", authentifierOptionnel, signalerUrgence);
router.post("/consultations-urgentes/:id/refuser-proposition", authentifier, refuserMaProposition);

export default router;
