// src/controllers/referentiels.controller.js
// Composant "référentiels" : gère les tables de référence transverses
// utilisées par tous les modules métier — Langue, Devise, Pays, Ville
// (référentiel géographique) et Role (IAM).
//
// Lecture : ouverte à tout utilisateur authentifié.
// Écriture (création/modification) : réservée à admin/superadmin.
// Suppression : réservée à superadmin (impact transverse élevé).

import { getNearestCity } from "offline-geocode-city";
import prisma from "../lib/prisma.js";
import { estFuseauValide, FUSEAU_PAR_DEFAUT } from "../lib/fuseauHoraire.js";
import { filtreMedecinsActives } from "../lib/activationMedecin.js";
import {
  etatSource,
  changerSource,
  testerGoogle,
  rechercherVilles as rechercherVillesSource,
  importerVilleGoogle,
  ErreurSourceVilles,
} from "../services/sourceVilles.service.js";

const MESSAGE_FUSEAU_INVALIDE =
  "fuseau_horaire invalide : identifiant IANA attendu (ex. Africa/Douala, Africa/Abidjan, Europe/Paris).";

const UUID_RE = /^[0-9a-f-]{36}$/i;

const STATUTS_ACTIVATION_PAYS = ["pilote", "actif", "inactif"];

/* ===================================================================
 * Langues
 * =================================================================== */

/**
 * GET /api/referentiels/langues
 */
export async function listerLangues(_req, res, next) {
  try {
    const langues = await prisma.langue.findMany({ orderBy: { nom: "asc" } });
    return res.status(200).json({ langues });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/referentiels/langues/:id
 */
export async function obtenirLangue(req, res, next) {
  try {
    const langue = await prisma.langue.findUnique({
      where: { langue_id: req.params.id },
    });
    if (!langue) {
      return res.status(404).json({ message: "Langue introuvable." });
    }
    return res.status(200).json({ langue });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/referentiels/langues
 */
export async function creerLangue(req, res, next) {
  try {
    const { nom } = req.body;
    if (!nom) {
      return res.status(400).json({ message: "Champ requis manquant : nom." });
    }

    const langue = await prisma.langue.create({ data: { nom } });
    return res.status(201).json({ message: "Langue créée avec succès.", langue });
  } catch (err) {
    next(err);
  }
}

/**
 * PUT /api/referentiels/langues/:id
 */
export async function modifierLangue(req, res, next) {
  try {
    const { nom } = req.body;
    if (!nom) {
      return res.status(400).json({ message: "Champ requis manquant : nom." });
    }

    const existe = await prisma.langue.findUnique({
      where: { langue_id: req.params.id },
    });
    if (!existe) {
      return res.status(404).json({ message: "Langue introuvable." });
    }

    const langue = await prisma.langue.update({
      where: { langue_id: req.params.id },
      data: { nom },
    });
    return res.status(200).json({ message: "Langue mise à jour.", langue });
  } catch (err) {
    next(err);
  }
}

/**
 * DELETE /api/referentiels/langues/:id
 */
export async function supprimerLangue(req, res, next) {
  try {
    const langue = await prisma.langue.findUnique({
      where: { langue_id: req.params.id },
    });
    if (!langue) {
      return res.status(404).json({ message: "Langue introuvable." });
    }

    const nbPaysAssocies = await prisma.pays.count({
      where: { langue_id: req.params.id },
    });
    if (nbPaysAssocies > 0) {
      return res.status(409).json({
        message: `Impossible de supprimer : ${nbPaysAssocies} pays référence(nt) encore cette langue.`,
      });
    }

    await prisma.langue.delete({ where: { langue_id: req.params.id } });
    return res.status(200).json({ message: "Langue supprimée." });
  } catch (err) {
    next(err);
  }
}

/* ===================================================================
 * Devises
 * =================================================================== */

/**
 * GET /api/referentiels/devises
 */
export async function listerDevises(_req, res, next) {
  try {
    const devises = await prisma.devise.findMany({ orderBy: { libelle: "asc" } });
    return res.status(200).json({ devises });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/referentiels/devises/:id
 */
export async function obtenirDevise(req, res, next) {
  try {
    const devise = await prisma.devise.findUnique({
      where: { devise_id: req.params.id },
    });
    if (!devise) {
      return res.status(404).json({ message: "Devise introuvable." });
    }
    return res.status(200).json({ devise });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/referentiels/devises
 */
export async function creerDevise(req, res, next) {
  try {
    const { libelle } = req.body;
    if (!libelle) {
      return res.status(400).json({ message: "Champ requis manquant : libelle." });
    }

    const devise = await prisma.devise.create({ data: { libelle } });
    return res.status(201).json({ message: "Devise créée avec succès.", devise });
  } catch (err) {
    next(err);
  }
}

/**
 * PUT /api/referentiels/devises/:id
 */
export async function modifierDevise(req, res, next) {
  try {
    const { libelle } = req.body;
    if (!libelle) {
      return res.status(400).json({ message: "Champ requis manquant : libelle." });
    }

    const existe = await prisma.devise.findUnique({
      where: { devise_id: req.params.id },
    });
    if (!existe) {
      return res.status(404).json({ message: "Devise introuvable." });
    }

    const devise = await prisma.devise.update({
      where: { devise_id: req.params.id },
      data: { libelle },
    });
    return res.status(200).json({ message: "Devise mise à jour.", devise });
  } catch (err) {
    next(err);
  }
}

/**
 * DELETE /api/referentiels/devises/:id
 */
export async function supprimerDevise(req, res, next) {
  try {
    const devise = await prisma.devise.findUnique({
      where: { devise_id: req.params.id },
    });
    if (!devise) {
      return res.status(404).json({ message: "Devise introuvable." });
    }

    const nbPaysAssocies = await prisma.pays.count({
      where: { devise_id: req.params.id },
    });
    if (nbPaysAssocies > 0) {
      return res.status(409).json({
        message: `Impossible de supprimer : ${nbPaysAssocies} pays référence(nt) encore cette devise.`,
      });
    }

    await prisma.devise.delete({ where: { devise_id: req.params.id } });
    return res.status(200).json({ message: "Devise supprimée." });
  } catch (err) {
    next(err);
  }
}

/* ===================================================================
 * Pays
 * =================================================================== */

/**
 * GET /api/referentiels/pays
 */
export async function listerPays(req, res, next) {
  try {
    const { statut_activation } = req.query;

    const where = {};
    if (statut_activation) {
      if (!STATUTS_ACTIVATION_PAYS.includes(statut_activation)) {
        return res.status(400).json({
          message: `statut_activation invalide. Valeurs acceptées : ${STATUTS_ACTIVATION_PAYS.join(", ")}.`,
        });
      }
      where.statut_activation = statut_activation;
    }

    const pays = await prisma.pays.findMany({
      where,
      include: { devise: true, langue: true },
      orderBy: { nom: "asc" },
    });
    return res.status(200).json({ pays });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/referentiels/pays/:id
 */
export async function obtenirPays(req, res, next) {
  try {
    const pays = await prisma.pays.findUnique({
      where: { pays_id: req.params.id },
      include: { devise: true, langue: true, villes: true },
    });
    if (!pays) {
      return res.status(404).json({ message: "Pays introuvable." });
    }
    return res.status(200).json({ pays });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/referentiels/pays
 */
export async function creerPays(req, res, next) {
  try {
    const { code_iso2, nom, devise_id, langue_id, statut_activation, fuseau_horaire } = req.body;

    if (!code_iso2 || !nom || !devise_id || !langue_id || !statut_activation) {
      return res.status(400).json({
        message:
          "Champs requis manquants : code_iso2, nom, devise_id, langue_id, statut_activation.",
      });
    }

    if (code_iso2.length !== 2) {
      return res.status(400).json({ message: "code_iso2 doit contenir exactement 2 caractères." });
    }

    if (!STATUTS_ACTIVATION_PAYS.includes(statut_activation)) {
      return res.status(400).json({
        message: `statut_activation invalide. Valeurs acceptées : ${STATUTS_ACTIVATION_PAYS.join(", ")}.`,
      });
    }

    if (fuseau_horaire !== undefined && fuseau_horaire !== "" && !estFuseauValide(fuseau_horaire)) {
      return res.status(400).json({ message: MESSAGE_FUSEAU_INVALIDE });
    }

    const [devise, langue, paysExistant] = await Promise.all([
      prisma.devise.findUnique({ where: { devise_id } }),
      prisma.langue.findUnique({ where: { langue_id } }),
      prisma.pays.findUnique({ where: { code_iso2: code_iso2.toUpperCase() } }),
    ]);

    if (!devise) {
      return res.status(400).json({ message: "devise_id introuvable." });
    }
    if (!langue) {
      return res.status(400).json({ message: "langue_id introuvable." });
    }
    if (paysExistant) {
      return res.status(409).json({ message: "Un pays avec ce code_iso2 existe déjà." });
    }

    const pays = await prisma.pays.create({
      data: {
        code_iso2: code_iso2.toUpperCase(),
        nom,
        devise_id,
        langue_id,
        statut_activation,
        fuseau_horaire: fuseau_horaire || FUSEAU_PAR_DEFAUT,
      },
      include: { devise: true, langue: true },
    });

    return res.status(201).json({ message: "Pays créé avec succès.", pays });
  } catch (err) {
    next(err);
  }
}

/**
 * PUT /api/referentiels/pays/:id
 */
export async function modifierPays(req, res, next) {
  try {
    const { code_iso2, nom, devise_id, langue_id, statut_activation, fuseau_horaire } = req.body;

    const existant = await prisma.pays.findUnique({ where: { pays_id: req.params.id } });
    if (!existant) {
      return res.status(404).json({ message: "Pays introuvable." });
    }

    if (statut_activation && !STATUTS_ACTIVATION_PAYS.includes(statut_activation)) {
      return res.status(400).json({
        message: `statut_activation invalide. Valeurs acceptées : ${STATUTS_ACTIVATION_PAYS.join(", ")}.`,
      });
    }

    if (fuseau_horaire && !estFuseauValide(fuseau_horaire)) {
      return res.status(400).json({ message: MESSAGE_FUSEAU_INVALIDE });
    }

    if (devise_id) {
      const devise = await prisma.devise.findUnique({ where: { devise_id } });
      if (!devise) {
        return res.status(400).json({ message: "devise_id introuvable." });
      }
    }

    if (langue_id) {
      const langue = await prisma.langue.findUnique({ where: { langue_id } });
      if (!langue) {
        return res.status(400).json({ message: "langue_id introuvable." });
      }
    }

    if (code_iso2) {
      if (code_iso2.length !== 2) {
        return res.status(400).json({ message: "code_iso2 doit contenir exactement 2 caractères." });
      }
      const conflit = await prisma.pays.findUnique({
        where: { code_iso2: code_iso2.toUpperCase() },
      });
      if (conflit && conflit.pays_id !== req.params.id) {
        return res.status(409).json({ message: "Un pays avec ce code_iso2 existe déjà." });
      }
    }

    const pays = await prisma.pays.update({
      where: { pays_id: req.params.id },
      data: {
        ...(code_iso2 && { code_iso2: code_iso2.toUpperCase() }),
        ...(nom && { nom }),
        ...(devise_id && { devise_id }),
        ...(langue_id && { langue_id }),
        ...(statut_activation && { statut_activation }),
        ...(fuseau_horaire && { fuseau_horaire }),
      },
      include: { devise: true, langue: true },
    });

    return res.status(200).json({ message: "Pays mis à jour.", pays });
  } catch (err) {
    next(err);
  }
}

/**
 * DELETE /api/referentiels/pays/:id
 */
export async function supprimerPays(req, res, next) {
  try {
    const pays = await prisma.pays.findUnique({ where: { pays_id: req.params.id } });
    if (!pays) {
      return res.status(404).json({ message: "Pays introuvable." });
    }

    const [nbVilles, nbUtilisateurs, nbMedecins] = await Promise.all([
      prisma.ville.count({ where: { pays_id: req.params.id } }),
      prisma.utilisateur.count({ where: { pays_id: req.params.id } }),
      prisma.medecin.count({ where: { pays_exercice_id: req.params.id } }),
    ]);

    if (nbVilles > 0 || nbUtilisateurs > 0 || nbMedecins > 0) {
      return res.status(409).json({
        message:
          "Impossible de supprimer : ce pays est encore référencé (villes, utilisateurs ou médecins).",
      });
    }

    await prisma.pays.delete({ where: { pays_id: req.params.id } });
    return res.status(200).json({ message: "Pays supprimé." });
  } catch (err) {
    next(err);
  }
}

/* ===================================================================
 * Villes
 * =================================================================== */

/**
 * GET /api/referentiels/villes
 * Filtres optionnels :
 *   ?pays_id=...                restreint aux villes du pays ;
 *   ?avec_nombre_medecins=1     ajoute `nombre_medecins` à chaque ville
 *                               (médecins ACTIVÉS exerçant dans la ville,
 *                               0 compris) et trie par nombre décroissant
 *                               puis par nom ;
 *   ?specialite_id=...          avec le précédent : ne compte que les
 *                               médecins de cette spécialité.
 */
export async function listerVilles(req, res, next) {
  try {
    const { pays_id, avec_nombre_medecins, specialite_id } = req.query;

    if (pays_id) {
      const pays = await prisma.pays.findUnique({ where: { pays_id } });
      if (!pays) {
        return res.status(400).json({ message: "pays_id introuvable." });
      }
    }

    const villes = await prisma.ville.findMany({
      where: pays_id ? { pays_id } : undefined,
      include: { pays: true },
      orderBy: { nom: "asc" },
    });

    if (["1", "true", "oui"].includes(String(avec_nombre_medecins ?? "").toLowerCase())) {
      const whereMedecins = { AND: [filtreMedecinsActives()] };
      // Identifiant mal formé : ignoré (un UUID invalide ferait échouer Prisma).
      if (typeof specialite_id === "string" && UUID_RE.test(specialite_id.trim())) {
        whereMedecins.specialite_id = specialite_id.trim();
      }
      if (pays_id) whereMedecins.ville_exercice = { pays_id };
      const comptes = await prisma.medecin.groupBy({
        by: ["ville_exercice_id"],
        where: whereMedecins,
        _count: { _all: true },
      });
      const parVille = new Map(comptes.map((c) => [c.ville_exercice_id, c._count._all]));
      // Tri JS stable : à nombre égal, l'ordre alphabétique de la requête reste.
      return res.status(200).json({
        villes: villes
          .map((v) => ({ ...v, nombre_medecins: parVille.get(v.ville_id) ?? 0 }))
          .sort((a, b) => b.nombre_medecins - a.nombre_medecins),
      });
    }

    return res.status(200).json({ villes });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/referentiels/villes/:id
 */
export async function obtenirVille(req, res, next) {
  try {
    const ville = await prisma.ville.findUnique({
      where: { ville_id: req.params.id },
      include: { pays: true },
    });
    if (!ville) {
      return res.status(404).json({ message: "Ville introuvable." });
    }
    return res.status(200).json({ ville });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/referentiels/villes
 */
export async function creerVille(req, res, next) {
  try {
    const { pays_id, nom, code_postal } = req.body; //recuperation des valeurs

    // s'il y'a pas de id du pays 
    if (!pays_id || !nom) {
      return res.status(400).json({ message: "Champs requis manquants : pays_id, nom." });
    }


    const pays = await prisma.pays.findUnique({ where: { pays_id } });
    if (!pays) {
      return res.status(400).json({ message: "pays_id introuvable." });
    }

    const ville = await prisma.ville.create({
      data: { pays_id, nom, code_postal: code_postal || null },
      include: { pays: true },
    });

    return res.status(201).json({ message: "Ville créée avec succès.", ville });
  } catch (err) {
    next(err);
  }
}

/**
 * PUT /api/referentiels/villes/:id
 */
export async function modifierVille(req, res, next) {
  try {
    const { pays_id, nom, code_postal } = req.body;

    const existante = await prisma.ville.findUnique({ where: { ville_id: req.params.id } });
    if (!existante) {
      return res.status(404).json({ message: "Ville introuvable." });
    }

    if (pays_id) {
      const pays = await prisma.pays.findUnique({ where: { pays_id } });
      if (!pays) {
        return res.status(400).json({ message: "pays_id introuvable." });
      }
    }

    const ville = await prisma.ville.update({
      where: { ville_id: req.params.id },
      data: {
        ...(pays_id && { pays_id }),
        ...(nom && { nom }),
        ...(code_postal !== undefined && { code_postal: code_postal || null }),
      },
      include: { pays: true },
    });

    return res.status(200).json({ message: "Ville mise à jour.", ville });
  } catch (err) {
    next(err);
  }
}

/**
 * DELETE /api/referentiels/villes/:id
 */
export async function supprimerVille(req, res, next) {
  try {
    const ville = await prisma.ville.findUnique({ where: { ville_id: req.params.id } });
    if (!ville) {
      return res.status(404).json({ message: "Ville introuvable." });
    }

    const nbMedecins = await prisma.medecin.count({
      where: { ville_exercice_id: req.params.id },
    });
    if (nbMedecins > 0) {
      return res.status(409).json({
        message: `Impossible de supprimer : ${nbMedecins} médecin(s) exercent encore dans cette ville.`,
      });
    }

    await prisma.ville.delete({ where: { ville_id: req.params.id } });
    return res.status(200).json({ message: "Ville supprimée." });
  } catch (err) {
    next(err);
  }
}

/* ===================================================================
 * Source des villes (manuel / Google Maps) — services/sourceVilles.service.js
 * =================================================================== */

function transmettreErreurSource(err, res, next) {
  if (err instanceof ErreurSourceVilles) {
    return res.status(err.status).json({ message: err.message });
  }
  return next(err);
}

/**
 * GET /api/referentiels/villes/source
 * Public : mode réellement appliqué, pour que le formulaire choisisse
 * entre la liste simple (manuel) et la recherche Google.
 */
export async function obtenirSourceVillesPublique(_req, res, next) {
  try {
    const etat = await etatSource();
    return res.status(200).json({ source: etat.source_effective });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/referentiels/villes/rechercher?q=...&pays_id=...&jeton_session=...
 * Public. Villes en base + (mode Google) suggestions Google pas encore en base.
 */
export async function rechercherVilles(req, res, next) {
  try {
    const { q, pays_id, jeton_session } = req.query;
    const resultat = await rechercherVillesSource({
      q: q ? String(q) : "",
      pays_id: pays_id ? String(pays_id) : null,
      jeton_session: jeton_session ? String(jeton_session).slice(0, 100) : null,
    });
    return res.status(200).json(resultat);
  } catch (err) {
    transmettreErreurSource(err, res, next);
  }
}

/**
 * POST /api/referentiels/villes/importer  { place_id, pays_id?, jeton_session? }
 * Public (formulaires d'inscription) : importe en base la ville Google
 * choisie et renvoie sa fiche (ville_id à utiliser dans le formulaire).
 */
export async function importerVille(req, res, next) {
  try {
    const { place_id, pays_id, jeton_session } = req.body || {};
    const { ville, creee } = await importerVilleGoogle({
      place_id: place_id ? String(place_id) : "",
      pays_id: pays_id ? String(pays_id) : null,
      jeton_session: jeton_session ? String(jeton_session).slice(0, 100) : null,
    });
    return res.status(creee ? 201 : 200).json({ ville, creee });
  } catch (err) {
    transmettreErreurSource(err, res, next);
  }
}

/** GET /api/referentiels/source-villes — back-office : état détaillé. */
export async function obtenirConfigSourceVilles(_req, res, next) {
  try {
    return res.status(200).json(await etatSource());
  } catch (err) {
    next(err);
  }
}

/** PUT /api/referentiels/source-villes { source } — superadmin. */
export async function modifierConfigSourceVilles(req, res, next) {
  try {
    const etat = await changerSource(req.body?.source);
    return res.status(200).json({ message: "Source des villes mise à jour.", ...etat });
  } catch (err) {
    transmettreErreurSource(err, res, next);
  }
}

/** POST /api/referentiels/source-villes/tester — superadmin : teste la clé Google. */
export async function testerConfigSourceVilles(_req, res, next) {
  try {
    return res.status(200).json(await testerGoogle());
  } catch (err) {
    next(err);
  }
}

/* ===================================================================
 * Rôles (IAM)
 * =================================================================== */

/**
 * GET /api/referentiels/roles
 */
export async function listerRoles(_req, res, next) {
  try {
    const roles = await prisma.role.findMany({ orderBy: { libelle: "asc" } });
    return res.status(200).json({ roles });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/referentiels/roles/:id
 */
export async function obtenirRole(req, res, next) {
  try {
    const role = await prisma.role.findUnique({ where: { role_id: req.params.id } });
    if (!role) {
      return res.status(404).json({ message: "Rôle introuvable." });
    }
    return res.status(200).json({ role });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/referentiels/roles
 */
export async function creerRole(req, res, next) {
  try {
    const { libelle } = req.body;
    if (!libelle) {
      return res.status(400).json({ message: "Champ requis manquant : libelle." });
    }

    const existant = await prisma.role.findUnique({ where: { libelle } });
    if (existant) {
      return res.status(409).json({ message: "Un rôle avec ce libellé existe déjà." });
    }

    const role = await prisma.role.create({ data: { libelle } });
    return res.status(201).json({ message: "Rôle créé avec succès.", role });
  } catch (err) {
    next(err);
  }
}

/**
 * PUT /api/referentiels/roles/:id
 */
export async function modifierRole(req, res, next) {
  try {
    const { libelle } = req.body;
    if (!libelle) {
      return res.status(400).json({ message: "Champ requis manquant : libelle." });
    }

    const existant = await prisma.role.findUnique({ where: { role_id: req.params.id } });
    if (!existant) {
      return res.status(404).json({ message: "Rôle introuvable." });
    }

    const conflit = await prisma.role.findUnique({ where: { libelle } });
    if (conflit && conflit.role_id !== req.params.id) {
      return res.status(409).json({ message: "Un rôle avec ce libellé existe déjà." });
    }

    const role = await prisma.role.update({
      where: { role_id: req.params.id },
      data: { libelle },
    });
    return res.status(200).json({ message: "Rôle mis à jour.", role });
  } catch (err) {
    next(err);
  }
}

/**
 * DELETE /api/referentiels/roles/:id
 */
export async function supprimerRole(req, res, next) {
  try {
    const role = await prisma.role.findUnique({ where: { role_id: req.params.id } });
    if (!role) {
      return res.status(404).json({ message: "Rôle introuvable." });
    }

    const nbUtilisateurs = await prisma.utilisateur.count({
      where: { role_id: req.params.id },
    });
    if (nbUtilisateurs > 0) {
      return res.status(409).json({
        message: `Impossible de supprimer : ${nbUtilisateurs} utilisateur(s) ont encore ce rôle.`,
      });
    }

    await prisma.role.delete({ where: { role_id: req.params.id } });
    return res.status(200).json({ message: "Rôle supprimé." });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/referentiels/pays/detecter?lat=..&lng=..
 * Détecte le pays APS correspondant à une position GPS.
 * Public (même règle d'accès que le reste du référentiel Pays).
 */
export async function detecterPaysParPosition(req, res, next) {
  try {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);

    if (Number.isNaN(lat) || Number.isNaN(lng)) {
      return res.status(400).json({ message: "Paramètres lat/lng invalides." });
    }

    const resultat = getNearestCity(lat, lng); // { countryIso2, countryName, cityName } | undefined
    if (!resultat) {
      return res.status(404).json({ message: "Position non reconnue." });
    }

    const pays = await prisma.pays.findUnique({
      where: { code_iso2: resultat.countryIso2 },
    });

    if (!pays) {
      // Position reconnue mais pays hors périmètre APS (statut_activation
      // inexistant) : le front doit basculer sur la sélection manuelle.
      return res.status(404).json({ message: "Pays hors périmètre APS." });
    }

    return res.status(200).json({ pays });
  } catch (err) {
    next(err);
  }
}