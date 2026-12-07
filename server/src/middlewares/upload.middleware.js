// src/middlewares/upload.middleware.js
//
// Configuration multer pour les endpoints qui acceptent des fichiers
// (image / PDF) en multipart/form-data. Stockage en mémoire (buffer) :
// rien n'est écrit sur le disque du serveur, les fichiers sont
// transmis directement à Cloudinary (voir lib/cloudinaryService.js).
//
// Utilisé par POST/PUT /centres-sante (voir centreSante.routes.js) qui
// exigent 3 champs fichier :
//   - image_structure   : photo du centre de santé
//   - piece_identite     : pièce d'identité (image ou PDF) du
//                          professionnel qui soumet la fiche
//   - document_agrement  : agrément officiel (image ou PDF) autorisant
//                          l'établissement à exercer
//
// Également utilisé (voir plus bas, gererTeleversementMedecin) pour la
// création/modification d'un médecin, qui exige 2 champs fichier :
//   - cni          : carte nationale d'identité (image ou PDF)
//   - attestation  : attestation d'inscription à l'Ordre (image ou PDF)
//
// Le caractère "obligatoire" (fichiers requis à la création, optionnels
// en modification) est vérifié dans le contrôleur, pas ici : ce
// middleware se contente du parsing + de la validation de format/taille.

import multer from "multer";

const TAILLE_MAX_OCTETS = 5 * 1024 * 1024; // 5 Mo par fichier
const TYPES_AUTORISES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];

const stockage = multer.memoryStorage();

function filtreFichier(_req, file, cb) {
  if (!TYPES_AUTORISES.includes(file.mimetype)) {
    return cb(
      new Error(
        `Type de fichier non autorisé pour "${file.fieldname}" (${file.mimetype}). Formats acceptés : JPEG, PNG, WEBP, PDF.`
      )
    );
  }
  cb(null, true);
}

const televersementCentreSante = multer({
  storage: stockage,
  limits: { fileSize: TAILLE_MAX_OCTETS },
  fileFilter: filtreFichier,
}).fields([
  { name: "image_structure", maxCount: 1 },
  { name: "piece_identite", maxCount: 1 },
  { name: "document_agrement", maxCount: 1 },
]);

/**
 * Enveloppe multer pour renvoyer une erreur 400 propre (taille, type
 * de fichier non autorisé, etc.) au lieu de laisser l'erreur remonter
 * telle quelle jusqu'au gestionnaire d'erreurs global (500).
 */
export function gererTeleversementCentreSante(req, res, next) {
  televersementCentreSante(req, res, (err) => {
    if (err) {
      return res.status(400).json({
        message: err.message || "Erreur lors du téléversement des fichiers.",
      });
    }
    next();
  });
}

// ─────────────────────────────────────────────────────────────────
// Pharmacie — même logique que Centre de santé : 3 champs fichier
// requis à la création (optionnels en modification, voir
// pharmacie.controller.js) :
//   - image_pharmacie   : photo de la pharmacie
//   - piece_identite     : pièce d'identité du titulaire/responsable
//   - document_agrement  : agrément officiel autorisant l'exercice
// ─────────────────────────────────────────────────────────────────
const televersementPharmacie = multer({
  storage: stockage,
  limits: { fileSize: TAILLE_MAX_OCTETS },
  fileFilter: filtreFichier,
}).fields([
  { name: "image_pharmacie", maxCount: 1 },
  { name: "piece_identite", maxCount: 1 },
  { name: "document_agrement", maxCount: 1 },
]);

export function gererTeleversementPharmacie(req, res, next) {
  televersementPharmacie(req, res, (err) => {
    if (err) {
      return res.status(400).json({
        message: err.message || "Erreur lors du téléversement des fichiers.",
      });
    }
    next();
  });
}

// ─────────────────────────────────────────────────────────────────
// Publicité (pharmacie) — un seul fichier, le visuel de l'encart à
// diffuser (voir publicite.controller.js) :
//   - visuel : image de la publicité
// Contrairement à Centre de santé / Pharmacie ci-dessus (pièces
// justificatives), le PDF n'a pas de sens ici : un encart publicitaire
// est toujours une image, jamais un document — filtre dédié, plus
// restrictif que TYPES_AUTORISES.
// ─────────────────────────────────────────────────────────────────
const TYPES_AUTORISES_VISUEL = ["image/jpeg", "image/png", "image/webp"];

function filtreFichierVisuel(_req, file, cb) {
  if (!TYPES_AUTORISES_VISUEL.includes(file.mimetype)) {
    return cb(
      new Error(
        `Type de fichier non autorisé pour "${file.fieldname}" (${file.mimetype}). Formats acceptés : JPEG, PNG, WEBP.`
      )
    );
  }
  cb(null, true);
}

const televersementPublicite = multer({
  storage: stockage,
  limits: { fileSize: TAILLE_MAX_OCTETS },
  fileFilter: filtreFichierVisuel,
}).fields([{ name: "visuel", maxCount: 1 }]);

export function gererTeleversementPublicite(req, res, next) {
  televersementPublicite(req, res, (err) => {
    if (err) {
      return res.status(400).json({
        message: err.message || "Erreur lors du téléversement du visuel.",
      });
    }
    next();
  });
}

// ─────────────────────────────────────────────────────────────────
// Assurance — un seul fichier requis à la création (optionnel en
// modification, voir assurance.controller.js) :
//   - image_assurance : photo/logo de la compagnie ou du courtier
// Comme pour Publicité (et contrairement à Centre de santé / Pharmacie
// qui exigent aussi une pièce d'identité + un agrément), le diagramme
// "Annuaire assurances" (v8) ne modélise qu'UNE seule pièce, une image
// (schema.prisma, ServiceAssurance.file_url) : le PDF n'a donc pas de
// sens ici, filtre restreint aux images comme pour Publicité.
// ─────────────────────────────────────────────────────────────────
const televersementAssurance = multer({
  storage: stockage,
  limits: { fileSize: TAILLE_MAX_OCTETS },
  fileFilter: filtreFichierVisuel,
}).fields([{ name: "image_assurance", maxCount: 1 }]);

export function gererTeleversementAssurance(req, res, next) {
  televersementAssurance(req, res, (err) => {
    if (err) {
      return res.status(400).json({
        message: err.message || "Erreur lors du téléversement de l'image.",
      });
    }
    next();
  });
}

// ─────────────────────────────────────────────────────────────────
// Médecin — même logique que Centre de santé / Pharmacie (pièces
// justificatives, jamais de simple "visuel") : 2 fichiers requis à la
// création (voir authentification.controller.js, creerCompteAdministre),
// optionnels en modification (voir medecin.controller.js) :
//   - cni          : carte nationale d'identité du médecin
//   - attestation  : attestation d'inscription à l'Ordre
// Comme piece_identite/document_agrement (Centre de santé / Pharmacie),
// ces deux pièces peuvent être une image OU un PDF numérisé : on
// réutilise donc TYPES_AUTORISES (et non le filtre restreint aux
// images de Publicité/Assurance).
//
// Un 3e champ, optionnel à la création comme en modification (voir
// schema.prisma, Medecin.photo_url, nullable) :
//   - photo : photo de profil du médecin
// Contrairement à cni/attestation (pièces justificatives, jamais de
// PDF exclu), une photo de profil n'a de sens qu'en image — on
// réutilise donc TYPES_AUTORISES_VISUEL (même filtre que
// Publicité/Assurance) et non filtreFichier.
// ─────────────────────────────────────────────────────────────────
const televersementMedecin = multer({
  storage: stockage,
  limits: { fileSize: TAILLE_MAX_OCTETS },
  fileFilter: (req, file, cb) => {
    if (file.fieldname === "photo") return filtreFichierVisuel(req, file, cb);
    return filtreFichier(req, file, cb);
  },
}).fields([
  { name: "cni", maxCount: 1 },
  { name: "attestation", maxCount: 1 },
  { name: "photo", maxCount: 1 },
]);

export function gererTeleversementMedecin(req, res, next) {
  televersementMedecin(req, res, (err) => {
    if (err) {
      return res.status(400).json({
        message: err.message || "Erreur lors du téléversement des fichiers.",
      });
    }
    next();
  });
}

// ─────────────────────────────────────────────────────────────────
// Annonce — un seul fichier optionnel (voir annonce.controller.js,
// creerAnnonce/modifierAnnonce ; schema.prisma, Annonce.file_url
// nullable) :
//   - fichier : visuel OU flyer PDF de l'annonce
// Contrairement à Publicité/Assurance (toujours une image, jamais de
// sens en PDF), une annonce peut aussi bien être un visuel qu'un
// document PDF (ex. affiche d'un événement scannée) : on réutilise
// donc TYPES_AUTORISES (image + pdf), comme pour Centre de santé /
// Pharmacie / Médecin, et non le filtre restreint aux images de
// Publicité/Assurance.
// ─────────────────────────────────────────────────────────────────
const televersementAnnonce = multer({
  storage: stockage,
  limits: { fileSize: TAILLE_MAX_OCTETS },
  fileFilter: filtreFichier,
}).fields([{ name: "fichier", maxCount: 1 }]);

export function gererTeleversementAnnonce(req, res, next) {
  televersementAnnonce(req, res, (err) => {
    if (err) {
      return res.status(400).json({
        message: err.message || "Erreur lors du téléversement du fichier.",
      });
    }
    next();
  });
}
// ─────────────────────────────────────────────────────────────────
// Médiathèque d'une fiche assurance (portail assurance) — un fichier par
// requête, champ "fichier" : une photo (JPEG/PNG/WEBP, 5 Mo) OU une vidéo
// (MP4/WEBM/MOV, 50 Mo). La limite multer est celle des vidéos ; la limite
// des photos est revérifiée dans le contrôleur (multer n'a qu'une limite
// par middleware). Le type (image | video) se déduit du mimetype.
// ─────────────────────────────────────────────────────────────────
export const TAILLE_MAX_IMAGE_MEDIA = TAILLE_MAX_OCTETS;
export const TAILLE_MAX_VIDEO_MEDIA = 50 * 1024 * 1024; // 50 Mo
const TYPES_VIDEO = ["video/mp4", "video/webm", "video/quicktime"];

/** "image" | "video" | null selon le mimetype accepté par la médiathèque. */
export function typeMediaDuMimetype(mimetype) {
  if (TYPES_AUTORISES_VISUEL.includes(mimetype)) return "image";
  if (TYPES_VIDEO.includes(mimetype)) return "video";
  return null;
}

const televersementMediaAssurance = multer({
  storage: stockage,
  limits: { fileSize: TAILLE_MAX_VIDEO_MEDIA },
  fileFilter: (_req, file, cb) => {
    if (!typeMediaDuMimetype(file.mimetype)) {
      return cb(
        new Error(
          `Type de fichier non autorisé (${file.mimetype}). Formats acceptés : JPEG, PNG, WEBP pour les photos ; MP4, WEBM, MOV pour les vidéos.`
        )
      );
    }
    cb(null, true);
  },
}).fields([{ name: "fichier", maxCount: 1 }]);

export function gererTeleversementMediaAssurance(req, res, next) {
  televersementMediaAssurance(req, res, (err) => {
    if (err) {
      const message = err.code === "LIMIT_FILE_SIZE"
        ? "Fichier trop volumineux (50 Mo maximum pour une vidéo, 5 Mo pour une photo)."
        : err.message || "Erreur lors du téléversement du fichier.";
      return res.status(400).json({ message });
    }
    next();
  });
}

// ─────────────────────────────────────────────────────────────────
// Laboratoire — 3 fichiers requis à la création (optionnels en
// modification, voir laboratoire.controller.js) :
//   - image_laboratoire : logo / photo du laboratoire (image seulement)
//   - piece_identite    : CNI du responsable (image ou PDF)
//   - document_agrement : agrément officiel (image ou PDF)
// ─────────────────────────────────────────────────────────────────
const televersementLaboratoire = multer({
  storage: stockage,
  limits: { fileSize: TAILLE_MAX_OCTETS },
  fileFilter: (req, file, cb) => {
    if (file.fieldname === "image_laboratoire") return filtreFichierVisuel(req, file, cb);
    return filtreFichier(req, file, cb);
  },
}).fields([
  { name: "image_laboratoire", maxCount: 1 },
  { name: "piece_identite", maxCount: 1 },
  { name: "document_agrement", maxCount: 1 },
]);

export function gererTeleversementLaboratoire(req, res, next) {
  televersementLaboratoire(req, res, (err) => {
    if (err) {
      return res.status(400).json({
        message: err.message || "Erreur lors du téléversement des fichiers.",
      });
    }
    next();
  });
}

// Médiathèque d'une fiche laboratoire : mêmes règles que la médiathèque
// assurance (une photo ou une vidéo par requête, champ "fichier").
export const gererTeleversementMediaLaboratoire = gererTeleversementMediaAssurance;

// ─────────────────────────────────────────────────────────────────
// Espaces pharmacie / centre de santé (services/espacePresence.service.js) :
// une photo par requête (JPEG/PNG/WEBP, 5 Mo), champ "fichier" (galerie)
// ou "image" (illustration d'une actualité, facultative).
// ─────────────────────────────────────────────────────────────────
const televersementImageFiche = multer({
  storage: stockage,
  limits: { fileSize: TAILLE_MAX_OCTETS },
  fileFilter: filtreFichierVisuel,
}).fields([
  { name: "fichier", maxCount: 1 },
  { name: "image", maxCount: 1 },
]);

export function gererTeleversementImageFiche(req, res, next) {
  televersementImageFiche(req, res, (err) => {
    if (err) {
      const message = err.code === "LIMIT_FILE_SIZE"
        ? "Photo trop volumineuse (5 Mo maximum)."
        : err.message || "Erreur lors du téléversement de la photo.";
      return res.status(400).json({ message });
    }
    next();
  });
}

// ─────────────────────────────────────────────────────────────────
// Documents légaux (back-office) : import d'un PDF ou d'un Word (.docx)
// dans un brouillon de CGU / confidentialité, 10 Mo, champ "fichier".
// Le format réel est vérifié sur la signature du fichier
// (lib/importDocumentLegal.js), le type MIME annoncé n'est qu'un filtre.
// ─────────────────────────────────────────────────────────────────
const TYPES_DOCUMENT_LEGAL = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/msword",
  "application/octet-stream",
  "",
];

const televersementDocumentLegal = multer({
  storage: stockage,
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter(_req, file, cb) {
    if (!TYPES_DOCUMENT_LEGAL.includes(file.mimetype || "")) {
      return cb(new Error("Format non pris en charge : importez un fichier PDF ou Word (.docx)."));
    }
    cb(null, true);
  },
}).single("fichier");

export function gererTeleversementDocumentLegal(req, res, next) {
  televersementDocumentLegal(req, res, (err) => {
    if (err) {
      const message = err.code === "LIMIT_FILE_SIZE"
        ? "Fichier trop volumineux (10 Mo maximum)."
        : err.message || "Erreur lors du téléversement du fichier.";
      return res.status(400).json({ message });
    }
    next();
  });
}
