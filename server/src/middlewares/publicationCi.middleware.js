// src/middlewares/publicationCi.middleware.js
//
// Publication automatique de l'APK par le pipeline (GitHub Actions) :
// POST /api/apks/publication-ci avec « Authorization: Bearer <jeton> ».
//
// Le jeton est un secret partagé : JETON_PUBLICATION_APK dans l'env du
// serveur, même valeur dans le secret GitHub du pipeline. Il n'ouvre QUE
// cette route (aucune session, aucun autre droit). Sans variable (ou trop
// courte), la route répond 404 : la publication automatique est coupée.

import crypto from "node:crypto";

const LONGUEUR_MIN = 32;

const empreinte = (valeur) => crypto.createHash("sha256").update(String(valeur)).digest();

export function authentifierPublicationCi(req, res, next) {
  const attendu = (process.env.JETON_PUBLICATION_APK || "").trim();
  if (attendu.length < LONGUEUR_MIN) {
    return res.status(404).json({ message: "Publication automatique non activée." });
  }
  const entete = req.headers.authorization || "";
  const recu = entete.startsWith("Bearer ") ? entete.slice(7).trim() : "";
  // Comparaison à temps constant sur des empreintes de même longueur.
  if (!recu || !crypto.timingSafeEqual(empreinte(recu), empreinte(attendu))) {
    return res.status(401).json({ message: "Jeton de publication invalide." });
  }
  return next();
}
