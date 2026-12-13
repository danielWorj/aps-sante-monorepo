// src/controllers/espaceMedecinAlertes.controller.js
//
// Alertes de l'espace médecin (maquette mobile/modifications-client-express.html) :
//   GET  /medecins/mon-espace/alarmes          demandes à faire sonner maintenant
//   POST /medecins/mon-espace/alarmes/ajourner { elements: [{ type, id }] }
//                                              sonnerie finie sans réponse : +30 min
//   GET  /medecins/mon-espace/agenda-etat      { vide, jours, creneaux_libres }
// Réservé au médecin connecté (403 pour un autre compte).

import prisma from "../lib/prisma.js";
import { ajournerAlarmes, analyserElements, listerAlarmesMedecin } from "../services/alarmeMedecin.service.js";
import { etatAgendaMedecin } from "../services/agendaVide.service.js";

const PAS_MEDECIN = { message: "Réservé aux médecins." };

export async function listerMesAlarmes(req, res, next) {
  try {
    const r = await listerAlarmesMedecin(req.utilisateur?.utilisateur_id);
    if (!r) return res.status(403).json(PAS_MEDECIN);
    return res.status(200).json(r);
  } catch (err) {
    next(err);
  }
}

export async function ajournerMesAlarmes(req, res, next) {
  try {
    const analyse = analyserElements(req.body?.elements);
    if (analyse.erreur) return res.status(400).json({ message: analyse.erreur });
    const r = await ajournerAlarmes(req.utilisateur?.utilisateur_id, analyse);
    if (!r) return res.status(403).json(PAS_MEDECIN);
    return res.status(200).json(r);
  } catch (err) {
    next(err);
  }
}

export async function obtenirEtatMonAgenda(req, res, next) {
  try {
    const utilisateur_id = req.utilisateur?.utilisateur_id;
    const medecin = utilisateur_id
      ? await prisma.medecin.findUnique({ where: { utilisateur_id }, select: { medecin_id: true } })
      : null;
    if (!medecin) return res.status(403).json(PAS_MEDECIN);
    return res.status(200).json(await etatAgendaMedecin(medecin.medecin_id));
  } catch (err) {
    next(err);
  }
}
