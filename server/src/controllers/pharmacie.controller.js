// src/controllers/pharmacie.controller.js
// Composant "annuaire — pharmacie" : gère la table pharmacie, ET le
// sous-module "Gardes officielles" (planning_garde / garde_pharmacie),
// regroupé ici car il expose et référence directement la fiche
// pharmacie (voir bloc "Gardes officielles" plus bas dans ce fichier).
//
// ─── Pharmacies ─────────────────────────────────────────────────
// Lecture : PUBLIQUE, sans authentification. L'Annuaire Pharmacie doit
// être consultable avant la création d'un compte ou une recherche de
// garde — même raisonnement que Centre de santé
// (voir centreSante.controller.js).
// Création : tout utilisateur authentifié (patient inclus) peut ajouter
// une pharmacie à l'annuaire, en fournissant 3 pièces justificatives
// (voir creerPharmacie). Le même formulaire crée AUSSI, dans la même
// transaction :
//   - un nouveau COMPTE UTILISATEUR pour l'agent qui aura la charge de
//     la pharmacie (nom, prénom, email, téléphone) — PAS forcément la
//     personne connectée qui soumet le formulaire (ex. un admin peut
//     créer la fiche pour un professionnel qui n'a pas encore de
//     compte) ;
//   - un mot de passe temporaire généré côté serveur pour ce compte,
//     renvoyé UNE SEULE FOIS dans la réponse (à communiquer à l'agent —
//     aucun service d'email n'étant fourni dans ce dépôt, voir le
//     commentaire au-dessus de la réponse 201 plus bas) ; l'agent devra
//     le changer sous 24h à sa toute première connexion (le blocage
//     effectif de l'accès après ce délai est à implémenter dans le
//     contrôleur de login, non fourni ici — voir schema.prisma,
//     champs mot_de_passe_temporaire / mot_de_passe_expire_le) ;
//   - la fiche "agent_pharmacie" qui rattache ce nouveau compte à la
//     pharmacie — voir le bloc "Agent" plus bas.
// Modification : tout utilisateur authentifié (même logique que la
// création — voir modifierPharmacie pour la règle de statut). La
// modification ne touche jamais au compte agent (déjà créé une fois
// pour toutes à la création de la pharmacie).
// Suppression : réservée à superadmin (impact transverse : agents
// rattachés, module Gardes qui expose la fiche — voir plus bas).
//
// ─── Gardes officielles ─────────────────────────────────────────
// Voir l'en-tête du bloc "Gardes officielles" plus loin dans ce
// fichier pour le détail des règles d'autorisation (lecture publique,
// écriture admin/superadmin).

import prisma from "../lib/prisma.js";
import { televerserFichier, supprimerFichier, construireUrl } from "../lib/cloudinaryService.js";
import { controlerTelephoneNouveauCompte, ErreurPin, identifiantsNouveauCompte } from "../services/pin.service.js";
import { creerAccesseurGeospatial, validerCoordonnees } from "../lib/geo.js";
import { estAdminOuSuperadmin, peutGererFichePresence } from "../lib/acteursPresence.js";
import {
  appliquerDroitsPresenceALaListe,
  resoudreDroitsPresence,
  resoudreDroitsPresenceEnLot,
  droitsPresencePublics,
  filtrerPharmacie,
} from "../lib/droitsPresence.js";
import { enregistrerVueFiche } from "../services/vuesFiche.service.js";
import { estResponsableMoi, rattacherCompteConnecte } from "../services/rattachementAgent.service.js";
import { MESSAGE_CGU_REFUSEES, cguRefusees, enregistrerAcceptationsAuteur } from "../services/documentLegal.service.js";
import { normaliserCoordonnees } from "../services/espacePresence.service.js";
import { estOuvert24h, etatOuverture } from "../lib/horairesFiche.js";
import { lireFiltreArrondissement } from "../lib/filtreArrondissement.js";


const STATUTS_VERIFICATION_PHARMACIE = ["non_publie", "en_cours", "publie"];

// Rôle générique appliqué au compte créé pour l'agent d'une pharmacie
// (voir schema.prisma, commentaire "v6" sur le modèle Utilisateur : le
// type précis d'agent — ici "pharmacie" — se déduit de la présence
// d'une ligne dans agent_pharmacie, pas du libellé du rôle lui-même).
const LIBELLE_ROLE_AGENT = "agent_pharmacie";

const REGEX_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/* ===================================================================
 * Agent rattaché à la pharmacie (nouveau compte)
 *
 * Le formulaire front est unique : créer une pharmacie crée dans la
 * foulée le COMPTE de l'agent qui en a la charge (pas nécessairement
 * la personne connectée qui soumet le formulaire) — puis le rattache
 * via agent_pharmacie. Règles :
 *   - l'email de l'agent doit être unique en base (contrainte
 *     Utilisateur.email) — un agent = un compte dédié, jamais partagé ;
 *   - un mot de passe temporaire est généré, haché, stocké, et
 *     retourné UNE SEULE FOIS en clair dans la réponse HTTP (voir
 *     creerPharmacie) — libre au frontend de l'afficher à l'auteur de
 *     la soumission pour qu'il le transmette à l'agent ;
 *   - mot_de_passe_temporaire = true tant que l'agent n'a pas changé
 *     ce mot de passe (à faire basculer à false par le contrôleur de
 *     changement de mot de passe, non fourni ici).
 * =================================================================== */

/**
 * Génère un mot de passe temporaire lisible (12 caractères, sans
 * caractères ambigus 0/O/1/l/I) à communiquer à l'agent.
 */

async function verifierEmailAgentDisponible(email) {
  const existant = await prisma.utilisateur.findUnique({ where: { email } });
  return !existant;
}

/**
 * Crée le compte utilisateur de l'agent PUIS la fiche agent_pharmacie
 * qui le rattache à la pharmacie donnée.
 * Doit être appelée à l'intérieur d'une transaction Prisma (`tx`).
 */
async function creerCompteAgentPourPharmacie(tx, { pharmacieId, fonction, nom, prenom, email, telephone, paysId }) {
  const roleAgent = await tx.role.findUnique({ where: { libelle: LIBELLE_ROLE_AGENT } });
  if (!roleAgent) {
    throw new Error(
      `Rôle "${LIBELLE_ROLE_AGENT}" introuvable en base (table role) — vérifier le seed.`
    );
  }

  // Connexion par numéro + PIN provisoire (à changer à la 1re connexion).
  const { data: identifiants, pinProvisoire } = await identifiantsNouveauCompte({ telephone, pays_id: paysId });

  const utilisateur = await tx.utilisateur.create({
    data: {
      nom,
      prenom,
      email,
      telephone: telephone || null,
      role_id: roleAgent.role_id,
      pays_id: paysId,
      statut_compte: "actif",
      ...identifiants,
    },
  });

  const agent = await tx.agentPharmacie.create({
    data: {
      utilisateur_id: utilisateur.utilisateur_id,
      pharmacie_id: pharmacieId,
      fonction,
    },
  });

  return { utilisateur, agent, pinProvisoire };
}

/* ===================================================================
 * Géolocalisation (GEOGRAPHY(POINT,4326))
 *
 * Non supporté nativement par Prisma Client (type "Unsupported" côté
 * schéma) : lecture/écriture/proximité passent par lib/geo.js, qui
 * factorise en un seul endroit le pattern SQL brut ($queryRaw /
 * $executeRaw) déjà utilisé pour le module Assurance
 * (ServiceAssurance.geolocalisation, Agence.gps — voir
 * assurance.controller.js) — voir lib/geo.js pour le détail
 * (validerCoordonnees, ST_X/ST_Y, ST_SetSRID(ST_MakePoint(...)),
 * ST_DWithin/ST_Distance).
 * =================================================================== */

const geoPharmacie = creerAccesseurGeospatial({
  table: "pharmacie",
  colonne: "geolocalisation",
  clePrimaire: "pharmacie_id",
});

async function avecGeolocalisation(pharmacie) {
  const geolocalisation = await geoPharmacie.recuperer(pharmacie.pharmacie_id);
  return { ...pharmacie, geolocalisation };
}

/* ===================================================================
 * Recherche par proximité (query params ?lat=...&lng=...&rayon_km=...)
 *
 * Même contrat que analyserParametresProximite dans
 * assurance.controller.js, utilisé ici par listerPharmacies.
 * =================================================================== */

const RAYON_KM_PAR_DEFAUT = 10;

/**
 * Interprète les query params ?lat=...&lng=...&rayon_km=... de
 * listerPharmacies.
 * Retourne :
 *   { actif: false }                       -> ni lat ni lng fournis, liste "classique"
 *   { actif: false, erreur: "..." }        -> paramètres invalides, à renvoyer en 400
 *   { actif: true, latitude, longitude, rayonKm } -> recherche par proximité à effectuer
 */
function analyserParametresProximite({ lat, lng, rayon_km }) {
  const resultatCoord = validerCoordonnees(lat, lng);

  if (resultatCoord.statut === "inchange") {
    return { actif: false };
  }
  if (resultatCoord.statut === "erreur") {
    return { actif: false, erreur: resultatCoord.message };
  }
  // statut "effacement" (lat/lng explicitement à null) ne peut pas
  // survenir via des query params HTTP (toujours des chaînes ou
  // absents) — gardé par cohérence défensive avec validerCoordonnees.
  if (resultatCoord.statut === "effacement") {
    return { actif: false, erreur: "latitude et longitude doivent être des nombres." };
  }

  let rayonKm = RAYON_KM_PAR_DEFAUT;
  if (rayon_km !== undefined) {
    const rayonNum = typeof rayon_km === "string" ? Number(rayon_km) : rayon_km;
    if (typeof rayonNum !== "number" || Number.isNaN(rayonNum) || rayonNum <= 0) {
      return { actif: false, erreur: "rayon_km invalide (doit être un nombre strictement positif)." };
    }
    rayonKm = rayonNum;
  }

  return {
    actif: true,
    latitude: resultatCoord.latitude,
    longitude: resultatCoord.longitude,
    rayonKm,
  };
}

/**
 * Ajoute les URLs publiques (reconstruites via Cloudinary) des 3
 * pièces justificatives, en plus des "nom" (public_id) déjà présents
 * sur la ligne. Le frontend n'a ainsi jamais besoin de connaître la
 * logique Cloudinary : il consomme directement image_url / etc.
 */
function avecUrlsFichiers(pharmacie) {
  return {
    ...pharmacie,
    image_url: construireUrl(pharmacie.image_nom),
    piece_identite_url: construireUrl(pharmacie.piece_identite_nom),
    document_agrement_url: construireUrl(pharmacie.document_agrement_nom),
  };
}

async function enrichirPharmacie(pharmacie) {
  const avecGeo = await avecGeolocalisation(pharmacie);
  return avecOuverture(avecUrlsFichiers(avecGeo));
}

/**
 * Ouverture « maintenant » d'après les horaires (heure murale du pays de la
 * fiche, lib/horairesFiche.js) : null si les horaires ne sont pas renseignés.
 */
function avecOuverture(pharmacie) {
  return {
    ...pharmacie,
    ouverture: etatOuverture(pharmacie.horaires, pharmacie.pays?.fuseau_horaire),
    ouvert_24h: estOuvert24h(pharmacie.horaires),
  };
}

/*
 * Abonnement de présence (EF-PHA-06 / EF-PHA-07) : la restitution publique
 * est modulée par l'abonnement — téléphone, photo et contenus enrichis ne
 * sont exposés qu'avec un abonnement actif. Nom, adresse, géolocalisation,
 * horaires et gardes restent TOUJOURS publics. Les données restent en base ;
 * l'ordre des listes n'est jamais modifié. Un admin voit la fiche complète.
 */
async function restituerPharmacies(req, pharmacies, options) {
  if (estAdminOuSuperadmin(req.utilisateur)) return pharmacies;
  return appliquerDroitsPresenceALaListe("pharmacie", pharmacies, options);
}

/** Gardes : seule la pharmacie embarquée est filtrée (le calendrier reste public). */
async function restituerGardes(req, gardes) {
  if (estAdminOuSuperadmin(req.utilisateur)) return gardes;
  const droits = await resoudreDroitsPresenceEnLot("pharmacie", gardes.map((g) => g.pharmacie_id));
  return gardes.map((g) => (g.pharmacie
    ? { ...g, pharmacie: filtrerPharmacie(g.pharmacie, droits.get(g.pharmacie_id).droits) }
    : g));
}

/* ===================================================================
 * Pharmacies
 * =================================================================== */

/**
 * GET /api/pharmacies
 * Filtres optionnels : ?pays_id=...&ville_id=...
 *                      &statut_verification=...&recherche=...(nom, insensible à la casse)
 * Recherche par proximité optionnelle : ?lat=...&lng=...&rayon_km=...
 * (voir analyserParametresProximite / lib/geo.js) — combinable avec les
 * filtres ci-dessus. lat/lng doivent être fournis ensemble ; rayon_km
 * est optionnel (défaut : 10 km). Quand elle est active, chaque fiche
 * renvoyée gagne un champ distance_km (arrondi à 1 décimale) et la
 * liste est triée par distance croissante plutôt que par nom.
 */
export async function listerPharmacies(req, res, next) {
  try {
    const { pays_id, ville_id, statut_verification, recherche } = req.query;

    if (statut_verification && !STATUTS_VERIFICATION_PHARMACIE.includes(statut_verification)) {
      return res.status(400).json({
        message: `statut_verification invalide. Valeurs acceptées : ${STATUTS_VERIFICATION_PHARMACIE.join(", ")}.`,
      });
    }

    const proximite = analyserParametresProximite(req.query);
    if (proximite.erreur) {
      return res.status(400).json({ message: proximite.erreur });
    }

    // ?arrondissement_id : filtre relationnel, ajouté aux requêtes Prisma
    // seulement (pas aux filtres « à plat » PostGIS).
    const arrondissement = lireFiltreArrondissement(req.query);
    if (arrondissement.erreur) {
      return res.status(400).json({ message: arrondissement.erreur });
    }

    const where = {};
    if (pays_id) where.pays_id = pays_id;
    if (ville_id) where.ville_id = ville_id;
    if (statut_verification) where.statut_verification = statut_verification;
    if (recherche) where.nom = { contains: recherche, mode: "insensitive" };

    if (proximite.actif) {
      const proches = await geoPharmacie.rechercherParProximite({
        latitude: proximite.latitude,
        longitude: proximite.longitude,
        rayonKm: proximite.rayonKm,
        where,
      });

      if (!proches.length) {
        return res.status(200).json({ pharmacies: [] });
      }

      const ids = proches.map((p) => p.id);
      const distanceParId = new Map(proches.map((p) => [p.id, p.distance_km]));

      const pharmacies = await prisma.pharmacie.findMany({
        where: { pharmacie_id: { in: ids }, ...arrondissement.where },
        include: { pays: true, ville: true },
      });
      const pharmacieParId = new Map(pharmacies.map((p) => [p.pharmacie_id, p]));

      // rechercherParProximite fait déjà foi pour l'ordre (tri par
      // distance croissante) — findMany({ in: [...] }) ne garantit pas
      // l'ordre, donc on ré-ordonne explicitement selon `ids`.
      const resultat = [];
      for (const id of ids) {
        const pharmacie = pharmacieParId.get(id);
        if (!pharmacie) continue; // ligne supprimée entre les deux requêtes (rare, best effort)
        const enrichie = await enrichirPharmacie(pharmacie);
        resultat.push({ ...enrichie, distance_km: Math.round(distanceParId.get(id) * 10) / 10 });
      }

      return res.status(200).json({ pharmacies: await restituerPharmacies(req, resultat) });
    }

    const pharmacies = await prisma.pharmacie.findMany({
      where: { ...where, ...arrondissement.where },
      include: { pays: true, ville: true },
      orderBy: { nom: "asc" },
    });

    const resultat = await Promise.all(pharmacies.map(enrichirPharmacie));

    // Hors proximité : abonnées (payées) d'abord, voir lib/triAbonnement.js.
    return res.status(200).json({ pharmacies: await restituerPharmacies(req, resultat, { payantsDabord: true }) });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/pharmacies/:id
 */
export async function obtenirPharmacie(req, res, next) {
  try {
    const pharmacie = await prisma.pharmacie.findUnique({
      where: { pharmacie_id: req.params.id },
      include: { pays: true, ville: true },
    });
    if (!pharmacie) {
      return res.status(404).json({ message: "Pharmacie introuvable." });
    }

    const resultat = await enrichirPharmacie(pharmacie);
    const { droits, statut_abonnement } = await resoudreDroitsPresence("pharmacie", pharmacie.pharmacie_id);
    // Admin et agent de la pharmacie : fiche complète (droits indiqués pour l'aperçu).
    const complete = await peutGererFichePresence(req.utilisateur, "pharmacie", pharmacie.pharmacie_id);
    // Statistiques de consultation : sans attendre (jamais bloquant).
    enregistrerVueFiche({ req, type: "pharmacie", acteur_id: pharmacie.pharmacie_id, gestionnaire: complete });
    return res.status(200).json({
      pharmacie: {
        ...(complete ? resultat : filtrerPharmacie(resultat, droits)),
        droits: droitsPresencePublics(droits),
        statut_abonnement,
      },
    });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/pharmacies
 * multipart/form-data — champs texte, plus 3 fichiers obligatoires
 * (voir upload.middleware.js) :
 *   - image_pharmacie   : photo de la pharmacie
 *   - piece_identite     : pièce d'identité du titulaire/responsable
 *   - document_agrement  : agrément officiel autorisant l'exercice
 * Champs latitude / longitude optionnels (voir lib/geo.js — geoPharmacie.appliquer).
 *
 * Champs supplémentaires requis — création du COMPTE AGENT en même
 * temps que la pharmacie (voir creerCompteAgentPourPharmacie) :
 *   - fonction     : intitulé du poste de l'agent au sein de la
 *                    pharmacie (ex. "Titulaire", "Pharmacien assistant")
 *   - agent_nom, agent_prenom, agent_email : identité du titulaire du
 *     nouveau compte (PAS forcément la personne connectée qui soumet
 *     ce formulaire)
 *   - agent_telephone : optionnel
 * Le pays du compte agent (Utilisateur.pays_id, obligatoire) est repris
 * directement de celui de la pharmacie créée (pays_id) — décision
 * produit : pas de champ dédié dans le formulaire.
 */
export async function creerPharmacie(req, res, next) {
  try {
    if (cguRefusees(req.body)) {
      return res.status(400).json({ message: MESSAGE_CGU_REFUSEES });
    }

    const {
      nom,
      pays_id,
      ville_id,
      telephone,
      statut_verification,
      numero_ordre_titulaire,
      latitude,
      longitude,
      fonction,
      agent_nom,
      agent_prenom,
      agent_email,
      agent_telephone,
      adresse,
      email,
    } = req.body;

    const coordonnees = normaliserCoordonnees({ adresse, email });
    if (coordonnees.erreur) {
      return res.status(400).json({ message: coordonnees.erreur });
    }

    if (
      !nom ||
      !pays_id ||
      !ville_id ||
      !telephone ||
      !numero_ordre_titulaire ||
      !numero_ordre_titulaire.trim()
    ) {
      return res.status(400).json({
        message:
          "Champs requis manquants : nom, pays_id, ville_id, telephone, numero_ordre_titulaire.",
      });
    }
    // Responsable = auteur connecté : la fiche est rattachée à son compte
    // (rattachementAgent.service.js), aucun compte agent à créer.
    const responsableMoi = estResponsableMoi(req);
    if (!responsableMoi && (!fonction || !fonction.trim() || !agent_nom || !agent_nom.trim() ||
        !agent_prenom || !agent_prenom.trim() || !agent_email || !agent_email.trim())) {
      return res.status(400).json({
        message:
          "Champs requis manquants pour l'agent de la pharmacie : fonction, agent_nom, agent_prenom, agent_email.",
      });
    }
    if (!responsableMoi && !REGEX_EMAIL.test(agent_email.trim())) {
      return res.status(400).json({ message: "agent_email invalide." });
    }

    // 3 pièces justificatives obligatoires à la création.
    const fichierImage = req.files?.image_pharmacie?.[0];
    const fichierPieceIdentite = req.files?.piece_identite?.[0];
    const fichierAgrement = req.files?.document_agrement?.[0];
    if (!fichierImage || !fichierPieceIdentite || !fichierAgrement) {
      return res.status(400).json({
        message:
          "3 fichiers sont requis : image_pharmacie (photo de la pharmacie), piece_identite (pièce d'identité du titulaire/responsable) et document_agrement (agrément officiel).",
      });
    }

    // Un agent = un compte dédié, jamais partagé (contrainte unique
    // Utilisateur.email) — on le vérifie avant tout upload Cloudinary
    // pour échouer vite, sans envoyer inutilement les 3 fichiers.
    const emailAgentDisponible = responsableMoi || await verifierEmailAgentDisponible(agent_email.trim().toLowerCase());
    if (!emailAgentDisponible) {
      return res.status(409).json({
        message: "Un compte existe déjà avec cet email ou ce numéro : impossible de créer le compte agent.",
      });
    }

    // Numéro de connexion de l'agent (numéro + PIN provisoire) : contrôlé
    // avant tout téléversement.
    if (!responsableMoi) {
      try {
        await controlerTelephoneNouveauCompte({ telephone: agent_telephone, pays_id });
      } catch (errTel) {
        if (errTel instanceof ErreurPin) return res.status(errTel.status).json({ message: errTel.message, code: errTel.code });
        throw errTel;
      }
    }

    const [pays, ville] = await Promise.all([
      prisma.pays.findUnique({ where: { pays_id } }),
      prisma.ville.findUnique({ where: { ville_id } }),
    ]);

    if (!pays) {
      return res.status(400).json({ message: "pays_id introuvable." });
    }
    if (!ville) {
      return res.status(400).json({ message: "ville_id introuvable." });
    }
    if (ville.pays_id !== pays_id) {
      return res.status(400).json({ message: "ville_id n'appartient pas à pays_id." });
    }

    // La création est ouverte à tout utilisateur authentifié (voir
    // pharmacie.routes.js), pas seulement admin/superadmin. Pour
    // préserver le circuit de modération (badge "en_cours" -> bouton
    // "Examiner" côté admin dans le front), un utilisateur non
    // admin/superadmin ne peut pas publier directement : son statut
    // est forcé à "en_cours" quoi qu'il envoie. statut_verification
    // reste par ailleurs optionnel même pour un admin/superadmin : s'il
    // ne l'envoie pas, la fiche part aussi en "en_cours" (valeur par
    // défaut) — on ne valide le champ que lorsqu'une valeur a
    // effectivement été fournie.
    const estAdmin = req.utilisateur?.role === "admin" || req.utilisateur?.role === "superadmin";

    if (
      estAdmin &&
      statut_verification !== undefined &&
      statut_verification !== null &&
      statut_verification !== "" &&
      !STATUTS_VERIFICATION_PHARMACIE.includes(statut_verification)
    ) {
      return res.status(400).json({
        message: `statut_verification invalide. Valeurs acceptées : ${STATUTS_VERIFICATION_PHARMACIE.join(", ")}.`,
      });
    }
    const statutApplique =
      estAdmin && statut_verification ? statut_verification : "en_cours";

    // Téléversement Cloudinary — après les validations métier, pour ne
    // pas envoyer inutilement des fichiers si la requête est invalide.
    const [uploadImage, uploadPieceIdentite, uploadAgrement] = await Promise.all([
      televerserFichier(fichierImage.buffer, "images"),
      televerserFichier(fichierPieceIdentite.buffer, "pieces-identite"),
      televerserFichier(fichierAgrement.buffer, "agrements"),
    ]);

    // Pharmacie, compte agent et rattachement sont créés dans une seule
    // transaction : on ne veut jamais d'une pharmacie sans agent
    // responsable (ni d'un compte agent sans pharmacie). La
    // géolocalisation (requêtes SQL brutes hors Prisma Client) est
    // appliquée juste après, une fois la pharmacie garantie persistée.
    let pharmacieCreee;
    let agent;
    let utilisateurAgent;
    let pinProvisoire;
    try {
      ({ pharmacieCreee, agent, utilisateurAgent, pinProvisoire } = await prisma.$transaction(async (tx) => {
        const pharmacie = await tx.pharmacie.create({
          data: {
            nom,
            pays_id,
            ville_id,
            telephone,
            statut_verification: statutApplique,
            numero_ordre_titulaire: numero_ordre_titulaire.trim(),
            ...coordonnees.data,
            image_nom: uploadImage.nom,
            piece_identite_nom: uploadPieceIdentite.nom,
            document_agrement_nom: uploadAgrement.nom,
          },
          include: { pays: true, ville: true },
        });

        const { utilisateur, agent: agentCree, pinProvisoire: mdp } =
          responsableMoi
            ? await rattacherCompteConnecte(tx, {
              modele: "agentPharmacie", fk: "pharmacie_id", id: pharmacie.pharmacie_id,
              utilisateur_id: req.utilisateur.utilisateur_id, fonction,
            })
            : await creerCompteAgentPourPharmacie(tx, {
            pharmacieId: pharmacie.pharmacie_id,
            fonction: fonction.trim(),
            nom: agent_nom.trim(),
            prenom: agent_prenom.trim(),
            email: agent_email.trim().toLowerCase(),
            telephone: agent_telephone?.trim(),
            paysId: pays_id,
          });

        return {
          pharmacieCreee: pharmacie,
          agent: agentCree,
          utilisateurAgent: utilisateur,
          pinProvisoire: mdp,
        };
      }));
    } catch (errTransaction) {
      // Concurrence : deux requêtes simultanées pourraient toutes deux
      // passer le contrôle verifierEmailAgentDisponible ci-dessus avant
      // que l'une des deux ne pose sa ligne — la contrainte unique
      // Utilisateur.email tranche alors ici (code Prisma P2002).
      if (errTransaction.code === "P2002") {
        return res.status(409).json({
          message: "Un compte existe déjà avec cet email ou ce numéro : impossible de créer le compte agent.",
        });
      }
      throw errTransaction;
    }

    await enregistrerAcceptationsAuteur(req, "creation_pharmacie");

    const erreurGeo = await geoPharmacie.appliquer(pharmacieCreee.pharmacie_id, latitude, longitude);

    const pharmacie = await enrichirPharmacie(pharmacieCreee);

    // ⚠️ Le mot de passe temporaire n'est renvoyé QU'ICI, en clair, et
    // une seule fois — aucun service d'email n'étant fourni dans ce
    // dépôt pour le transmettre automatiquement à l'agent. Le frontend
    // doit l'afficher à l'auteur de la soumission (à charge pour lui de
    // le communiquer à l'agent par un canal sûr) puis ne plus jamais le
    // redemander : il n'est pas stocké en clair côté serveur. À terme,
    // remplacer/compléter par un envoi automatique par email.
    const reponseAgent = {
      agent_id: agent.agent_id,
      fonction: agent.fonction,
      utilisateur: {
        utilisateur_id: utilisateurAgent.utilisateur_id,
        nom: utilisateurAgent.nom,
        prenom: utilisateurAgent.prenom,
        email: utilisateurAgent.email,
      },
      // PIN provisoire de l'agent (une seule fois) : il se connecte avec
      // son numéro et ce code, puis choisit son propre PIN.
      pin_provisoire: pinProvisoire ?? null,
      telephone_connexion: utilisateurAgent.telephone_connexion ?? null,
      // Fiche rattachée au compte connecté : nouvel espace, aucun secret.
      rattache_au_compte: responsableMoi,
    };

    if (erreurGeo) {
      // La pharmacie (et le compte agent) sont créés mais la
      // géolocalisation fournie est invalide : on informe le client
      // sans annuler la création.
      return res.status(201).json({
        message: `Pharmacie créée avec succès. Avertissement : ${erreurGeo}`,
        pharmacie,
        agent: reponseAgent,
      });
    }

    return res.status(201).json({
      message: responsableMoi
        ? "Pharmacie créée avec succès. Elle est rattachée à votre compte : retrouvez-la dans « Changer d’espace »."
        : "Pharmacie créée avec succès. Compte agent créé — communiquez-lui son code PIN provisoire.",
      pharmacie,
      agent: reponseAgent,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * PUT /api/pharmacies/:id
 * Réservé à l'agent de la pharmacie et à admin/superadmin (403 sinon).
 * Les 3 fichiers sont optionnels ici : seuls ceux effectivement
 * envoyés sont remplacés (l'ancien fichier Cloudinary correspondant
 * est alors supprimé après succès du nouvel upload).
 */
export async function modifierPharmacie(req, res, next) {
  try {
    const {
      nom,
      pays_id,
      ville_id,
      telephone,
      statut_verification,
      numero_ordre_titulaire,
      latitude,
      longitude,
      description_enrichie,
      services_particuliers,
      adresse,
      email,
    } = req.body;

    const coordonnees = normaliserCoordonnees({ adresse, email });
    if (coordonnees.erreur) {
      return res.status(400).json({ message: coordonnees.erreur });
    }

    const existante = await prisma.pharmacie.findUnique({
      where: { pharmacie_id: req.params.id },
    });
    if (!existante) {
      return res.status(404).json({ message: "Pharmacie introuvable." });
    }

    // Seuls l'agent de la fiche et l'administration la modifient : toute
    // modification repasse la fiche en vérification (droits enrichis de
    // l'abonnement suspendus), un tiers ne doit pas pouvoir la déclencher.
    if (!(await peutGererFichePresence(req.utilisateur, "pharmacie", req.params.id))) {
      return res.status(403).json({ message: "Seul l'agent de cette pharmacie ou un administrateur peut la modifier." });
    }

    const paysCibleId = pays_id || existante.pays_id;
    const villeCibleId = ville_id || existante.ville_id;

    if (pays_id) {
      const pays = await prisma.pays.findUnique({ where: { pays_id } });
      if (!pays) {
        return res.status(400).json({ message: "pays_id introuvable." });
      }
    }
    if (ville_id) {
      const ville = await prisma.ville.findUnique({ where: { ville_id } });
      if (!ville) {
        return res.status(400).json({ message: "ville_id introuvable." });
      }
    }
    if (pays_id || ville_id) {
      const ville = await prisma.ville.findUnique({ where: { ville_id: villeCibleId } });
      if (ville.pays_id !== paysCibleId) {
        return res.status(400).json({ message: "ville_id n'appartient pas à pays_id." });
      }
    }

    // La modification est ouverte à tout utilisateur authentifié.
    // Seuls admin/superadmin peuvent choisir librement statut_verification ;
    // pour tout autre profil, la fiche repasse systématiquement en
    // "en_cours" dès qu'elle est modifiée (elle doit être re-vérifiée),
    // quelle que soit la valeur envoyée — même logique de modération
    // que sur la création.
    const estAdmin = req.utilisateur?.role === "admin" || req.utilisateur?.role === "superadmin";

    if (estAdmin && statut_verification && !STATUTS_VERIFICATION_PHARMACIE.includes(statut_verification)) {
      return res.status(400).json({
        message: `statut_verification invalide. Valeurs acceptées : ${STATUTS_VERIFICATION_PHARMACIE.join(", ")}.`,
      });
    }
    const statutApplique = estAdmin
      ? statut_verification || existante.statut_verification
      : "en_cours";

    // Remplacement optionnel des fichiers : upload du nouveau fichier
    // AVANT suppression de l'ancien, pour ne jamais laisser la fiche
    // sans fichier valide en cas d'échec d'upload.
    const fichierImage = req.files?.image_pharmacie?.[0];
    const fichierPieceIdentite = req.files?.piece_identite?.[0];
    const fichierAgrement = req.files?.document_agrement?.[0];

    const donneesFichiers = {};

    if (fichierImage) {
      const upload = await televerserFichier(fichierImage.buffer, "images");
      await supprimerFichier(existante.image_nom);
      donneesFichiers.image_nom = upload.nom;
    }
    if (fichierPieceIdentite) {
      const upload = await televerserFichier(fichierPieceIdentite.buffer, "pieces-identite");
      await supprimerFichier(existante.piece_identite_nom);
      donneesFichiers.piece_identite_nom = upload.nom;
    }
    if (fichierAgrement) {
      const upload = await televerserFichier(fichierAgrement.buffer, "agrements");
      await supprimerFichier(existante.document_agrement_nom);
      donneesFichiers.document_agrement_nom = upload.nom;
    }

    const pharmacie = await prisma.pharmacie.update({
      where: { pharmacie_id: req.params.id },
      data: {
        ...(nom && { nom }),
        ...(pays_id && { pays_id }),
        ...(ville_id && { ville_id }),
        ...(telephone && { telephone }),
        statut_verification: statutApplique,
        ...(numero_ordre_titulaire && numero_ordre_titulaire.trim() && {
          numero_ordre_titulaire: numero_ordre_titulaire.trim(),
        }),
        // Contenus enrichis (abonnement de présence) : chaîne vide = effacé.
        // Toujours enregistrés ; leur exposition dépend de l'abonnement, et
        // la fiche repasse en modération comme pour toute modification.
        ...(description_enrichie !== undefined && {
          description_enrichie: String(description_enrichie).trim().slice(0, 5000) || null,
        }),
        ...(services_particuliers !== undefined && {
          services_particuliers: String(services_particuliers).trim().slice(0, 5000) || null,
        }),
        ...coordonnees.data,
        ...donneesFichiers,
      },
      include: { pays: true, ville: true },
    });

    const erreurGeo = await geoPharmacie.appliquer(pharmacie.pharmacie_id, latitude, longitude);
    if (erreurGeo) {
      return res.status(400).json({ message: erreurGeo });
    }

    const resultat = await enrichirPharmacie(pharmacie);
    return res.status(200).json({ message: "Pharmacie mise à jour.", pharmacie: resultat });
  } catch (err) {
    next(err);
  }
}

/**
 * DELETE /api/pharmacies/:id
 */
export async function supprimerPharmacie(req, res, next) {
  try {
    const pharmacie = await prisma.pharmacie.findUnique({
      where: { pharmacie_id: req.params.id },
    });
    if (!pharmacie) {
      return res.status(404).json({ message: "Pharmacie introuvable." });
    }

    const nbAgents = await prisma.agentPharmacie.count({
      where: { pharmacie_id: req.params.id },
    });
    if (nbAgents > 0) {
      return res.status(409).json({
        message: `Impossible de supprimer : ${nbAgents} agent(s) sont encore rattaché(s) à cette pharmacie.`,
      });
    }
    // Abonnements de présence (et leurs factures archivées) : jamais supprimés.
    const nbAbonnements = await prisma.abonnementPresence.count({ where: { pharmacie_id: req.params.id } });
    if (nbAbonnements > 0) {
      return res.status(409).json({
        message: `Impossible de supprimer : cette pharmacie porte ${nbAbonnements} abonnement(s) de présence.`,
      });
    }

    await prisma.$transaction([
      prisma.vueFiche.deleteMany({ where: { type_acteur: "pharmacie", acteur_id: req.params.id } }),
      prisma.vueFicheVisiteur.deleteMany({ where: { type_acteur: "pharmacie", acteur_id: req.params.id } }),
      prisma.pharmacie.delete({ where: { pharmacie_id: req.params.id } }),
    ]);

    // Nettoyage Cloudinary après suppression réussie en base (best
    // effort — voir supprimerFichier). On ne bloque jamais la
    // suppression DB pour un souci Cloudinary.
    await Promise.all([
      supprimerFichier(pharmacie.image_nom),
      supprimerFichier(pharmacie.piece_identite_nom),
      supprimerFichier(pharmacie.document_agrement_nom),
    ]);

    return res.status(200).json({ message: "Pharmacie supprimée." });
  } catch (err) {
    next(err);
  }
}
/* ===================================================================
 * Gardes officielles — planning_garde (calendrier pays) et
 * garde_pharmacie (affectation d'une pharmacie précise à une plage
 * horaire de ce calendrier, dans une ville donnée — v6 :
 * "zone_division_id" devient ville_id).
 *
 * Lecture : PUBLIQUE, sans authentification — cas d'usage principal
 * ("quelle pharmacie est de garde ce soir près de chez moi ?"), au
 * même titre que l'Annuaire ci-dessus.
 * Écriture (POST/PUT) : admin ou superadmin uniquement — contrairement
 * à l'Annuaire, les gardes officielles sont une donnée réglementaire
 * planifiée centralement, jamais soumise par les pharmacies
 * elles-mêmes.
 * Suppression : admin ou superadmin.
 *
 * Rappel diagramme (contrainte forte) : appel_urgence (module
 * 05_urgences) consomme garde_pharmacie pour rediriger vers la garde
 * la plus proche, mais UNIQUEMENT par relation fonctionnelle — aucune
 * FK, ni ici ni côté schema.prisma.
 * =================================================================== */

const STATUTS_PLANNING_GARDE = ["brouillon", "publie", "expire", "annule"];

/* ───────────────────────────────────────────────────────────────
 * Planning de garde
 * ─────────────────────────────────────────────────────────────── */

/**
 * GET /api/plannings-garde
 * Filtres optionnels : ?pays_id=...&statut=...
 */
export async function listerPlanningsGarde(req, res, next) {
  try {
    const { pays_id, statut } = req.query;

    if (statut && !STATUTS_PLANNING_GARDE.includes(statut)) {
      return res.status(400).json({
        message: `statut invalide. Valeurs acceptées : ${STATUTS_PLANNING_GARDE.join(", ")}.`,
      });
    }

    const where = {};
    if (pays_id) where.pays_id = pays_id;
    if (statut) where.statut = statut;

    const plannings = await prisma.planningGarde.findMany({
      where,
      orderBy: { periode_debut: "desc" },
    });

    return res.status(200).json({ plannings });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/plannings-garde/:id
 */
export async function obtenirPlanningGarde(req, res, next) {
  try {
    const planning = await prisma.planningGarde.findUnique({
      where: { planning_garde_id: req.params.id },
      include: { gardes: true },
    });
    if (!planning) {
      return res.status(404).json({ message: "Planning de garde introuvable." });
    }

    return res.status(200).json({ planning });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/plannings-garde
 */
export async function creerPlanningGarde(req, res, next) {
  try {
    const estAdminCourant = req.utilisateur?.role === "admin" || req.utilisateur?.role === "superadmin";
    if (!estAdminCourant) {
      return res.status(403).json({ message: "Accès refusé : privilèges insuffisants." });
    }

    const { pays_id, statut, periode_debut, periode_fin } = req.body;

    if (!pays_id || !statut || !periode_debut || !periode_fin) {
      return res.status(400).json({
        message: "Champs requis manquants : pays_id, statut, periode_debut, periode_fin.",
      });
    }
    if (!STATUTS_PLANNING_GARDE.includes(statut)) {
      return res.status(400).json({
        message: `statut invalide. Valeurs acceptées : ${STATUTS_PLANNING_GARDE.join(", ")}.`,
      });
    }

    const pays = await prisma.pays.findUnique({ where: { pays_id } });
    if (!pays) {
      return res.status(400).json({ message: "pays_id introuvable." });
    }

    const planning = await prisma.planningGarde.create({
      data: {
        pays_id,
        statut,
        periode_debut: new Date(periode_debut),
        periode_fin: new Date(periode_fin),
      },
    });

    return res.status(201).json({ message: "Planning de garde créé avec succès.", planning });
  } catch (err) {
    next(err);
  }
}

/**
 * PUT /api/plannings-garde/:id
 */
export async function modifierPlanningGarde(req, res, next) {
  try {
    const estAdminCourant = req.utilisateur?.role === "admin" || req.utilisateur?.role === "superadmin";
    if (!estAdminCourant) {
      return res.status(403).json({ message: "Accès refusé : privilèges insuffisants." });
    }

    const { statut, periode_debut, periode_fin } = req.body;

    const existant = await prisma.planningGarde.findUnique({
      where: { planning_garde_id: req.params.id },
    });
    if (!existant) {
      return res.status(404).json({ message: "Planning de garde introuvable." });
    }

    if (statut && !STATUTS_PLANNING_GARDE.includes(statut)) {
      return res.status(400).json({
        message: `statut invalide. Valeurs acceptées : ${STATUTS_PLANNING_GARDE.join(", ")}.`,
      });
    }

    const planning = await prisma.planningGarde.update({
      where: { planning_garde_id: req.params.id },
      data: {
        ...(statut && { statut }),
        ...(periode_debut && { periode_debut: new Date(periode_debut) }),
        ...(periode_fin && { periode_fin: new Date(periode_fin) }),
      },
    });

    return res.status(200).json({ message: "Planning de garde mis à jour.", planning });
  } catch (err) {
    next(err);
  }
}

/**
 * DELETE /api/plannings-garde/:id
 */
export async function supprimerPlanningGarde(req, res, next) {
  try {
    const estAdminCourant = req.utilisateur?.role === "admin" || req.utilisateur?.role === "superadmin";
    if (!estAdminCourant) {
      return res.status(403).json({ message: "Accès refusé : privilèges insuffisants." });
    }

    const planning = await prisma.planningGarde.findUnique({
      where: { planning_garde_id: req.params.id },
    });
    if (!planning) {
      return res.status(404).json({ message: "Planning de garde introuvable." });
    }

    const nbGardes = await prisma.gardePharmacie.count({
      where: { planning_garde_id: req.params.id },
    });
    if (nbGardes > 0) {
      return res.status(409).json({
        message: `Impossible de supprimer : ${nbGardes} garde(s) sont encore rattachée(s) à ce planning.`,
      });
    }

    await prisma.planningGarde.delete({ where: { planning_garde_id: req.params.id } });
    return res.status(200).json({ message: "Planning de garde supprimé." });
  } catch (err) {
    next(err);
  }
}

/* ───────────────────────────────────────────────────────────────
 * Gardes (affectation pharmacie <-> créneau)
 * ─────────────────────────────────────────────────────────────── */

/**
 * GET /api/gardes-pharmacie
 * Filtres optionnels : ?ville_id=...&planning_garde_id=...
 *                      &pharmacie_id=...&date=... (ISO — retourne les
 *                      gardes actives à cet instant : date_debut <=
 *                      date <= date_fin, cas d'usage "pharmacie de
 *                      garde maintenant").
 */
export async function listerGardesPharmacie(req, res, next) {
  try {
    const { ville_id, planning_garde_id, pharmacie_id, date } = req.query;

    const where = {};
    if (ville_id) where.ville_id = ville_id;
    if (planning_garde_id) where.planning_garde_id = planning_garde_id;
    if (pharmacie_id) where.pharmacie_id = pharmacie_id;
    if (date) {
      const instant = new Date(date);
      if (Number.isNaN(instant.getTime())) {
        return res.status(400).json({ message: "date invalide (format ISO attendu)." });
      }
      where.date_debut = { lte: instant };
      where.date_fin = { gte: instant };
    }

    const gardes = await prisma.gardePharmacie.findMany({
      where,
      include: { pharmacie: true },
      orderBy: { date_debut: "asc" },
    });

    return res.status(200).json({ gardes: await restituerGardes(req, gardes) });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/gardes-pharmacie/:id
 */
export async function obtenirGardePharmacie(req, res, next) {
  try {
    const garde = await prisma.gardePharmacie.findUnique({
      where: { garde_id: req.params.id },
      include: { pharmacie: true },
    });
    if (!garde) {
      return res.status(404).json({ message: "Garde introuvable." });
    }

    const [restituee] = await restituerGardes(req, [garde]);
    return res.status(200).json({ garde: restituee });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/gardes-pharmacie
 */
export async function creerGardePharmacie(req, res, next) {
  try {
    const estAdminCourant = req.utilisateur?.role === "admin" || req.utilisateur?.role === "superadmin";
    if (!estAdminCourant) {
      return res.status(403).json({ message: "Accès refusé : privilèges insuffisants." });
    }

    const { planning_garde_id, pharmacie_id, ville_id, date_debut, date_fin } = req.body;

    if (!planning_garde_id || !pharmacie_id || !ville_id || !date_debut || !date_fin) {
      return res.status(400).json({
        message:
          "Champs requis manquants : planning_garde_id, pharmacie_id, ville_id, date_debut, date_fin.",
      });
    }

    const debut = new Date(date_debut);
    const fin = new Date(date_fin);
    if (Number.isNaN(debut.getTime()) || Number.isNaN(fin.getTime()) || debut >= fin) {
      return res.status(400).json({ message: "date_debut doit être antérieure à date_fin." });
    }

    const [planning, pharmacie, ville] = await Promise.all([
      prisma.planningGarde.findUnique({ where: { planning_garde_id } }),
      prisma.pharmacie.findUnique({ where: { pharmacie_id } }),
      prisma.ville.findUnique({ where: { ville_id } }),
    ]);
    if (!planning) return res.status(400).json({ message: "planning_garde_id introuvable." });
    if (!pharmacie) return res.status(400).json({ message: "pharmacie_id introuvable." });
    if (!ville) return res.status(400).json({ message: "ville_id introuvable." });

    const garde = await prisma.gardePharmacie.create({
      data: {
        planning_garde_id,
        pharmacie_id,
        ville_id,
        date_debut: debut,
        date_fin: fin,
      },
      include: { pharmacie: true },
    });

    return res.status(201).json({ message: "Garde créée avec succès.", garde });
  } catch (err) {
    next(err);
  }
}

/**
 * PUT /api/gardes-pharmacie/:id
 */
export async function modifierGardePharmacie(req, res, next) {
  try {
    const estAdminCourant = req.utilisateur?.role === "admin" || req.utilisateur?.role === "superadmin";
    if (!estAdminCourant) {
      return res.status(403).json({ message: "Accès refusé : privilèges insuffisants." });
    }

    const existante = await prisma.gardePharmacie.findUnique({
      where: { garde_id: req.params.id },
    });
    if (!existante) {
      return res.status(404).json({ message: "Garde introuvable." });
    }

    const { pharmacie_id, ville_id, date_debut, date_fin } = req.body;

    if (pharmacie_id) {
      const pharmacie = await prisma.pharmacie.findUnique({ where: { pharmacie_id } });
      if (!pharmacie) return res.status(400).json({ message: "pharmacie_id introuvable." });
    }
    if (ville_id) {
      const ville = await prisma.ville.findUnique({ where: { ville_id } });
      if (!ville) return res.status(400).json({ message: "ville_id introuvable." });
    }

    const debut = date_debut ? new Date(date_debut) : existante.date_debut;
    const fin = date_fin ? new Date(date_fin) : existante.date_fin;
    if (debut >= fin) {
      return res.status(400).json({ message: "date_debut doit être antérieure à date_fin." });
    }

    const garde = await prisma.gardePharmacie.update({
      where: { garde_id: req.params.id },
      data: {
        ...(pharmacie_id && { pharmacie_id }),
        ...(ville_id && { ville_id }),
        ...(date_debut && { date_debut: debut }),
        ...(date_fin && { date_fin: fin }),
      },
      include: { pharmacie: true },
    });

    return res.status(200).json({ message: "Garde mise à jour.", garde });
  } catch (err) {
    next(err);
  }
}

/**
 * DELETE /api/gardes-pharmacie/:id
 */
export async function supprimerGardePharmacie(req, res, next) {
  try {
    const estAdminCourant = req.utilisateur?.role === "admin" || req.utilisateur?.role === "superadmin";
    if (!estAdminCourant) {
      return res.status(403).json({ message: "Accès refusé : privilèges insuffisants." });
    }

    const garde = await prisma.gardePharmacie.findUnique({ where: { garde_id: req.params.id } });
    if (!garde) {
      return res.status(404).json({ message: "Garde introuvable." });
    }

    await prisma.gardePharmacie.delete({ where: { garde_id: req.params.id } });
    return res.status(200).json({ message: "Garde supprimée." });
  } catch (err) {
    next(err);
  }
}