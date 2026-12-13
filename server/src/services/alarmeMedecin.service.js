// src/services/alarmeMedecin.service.js
//
// Alarme du médecin (maquette mobile/modifications-client-express.html,
// point 9) : une carte superposée, avec sonnerie et vibration, lui demande
// de confirmer les demandes qui attendent SA réponse :
//   - RDV PHYSIQUE payé (statut « confirme ») pas encore accepté
//     (accepte_le NULL) : à accepter en saisissant le lieu, jusqu'à l'heure
//     du rendez-vous ;
//   - DEMANDE DIRECTE en attente (OffreRdv « en_attente_medecin » qui le
//     cible) : à accepter ou refuser avant son échéance (24 h).
//   - DEMANDE de la page /medecin (RDV « cree », confirmation_medecin_requise)
//     dont le patient a validé son OTP : à confirmer (avec le lieu) ou à
//     refuser dans les 4 h, AVANT le paiement (décisions du 13/12/2026).
// Les autres RDV non payés (« cree ») ne sont jamais concernés (D8).
//
// Cycle : l'alarme sonne 1 minute. Sans réponse (ou « Plus tard »), le
// client appelle ajournerAlarmes : la prochaine sonnerie est fixée à
// +30 min (alarme_relance_le), pour TOUS les appareils du médecin. Et ainsi
// de suite, jour et nuit, jusqu'à la réponse du médecin ou la fin du délai.

import prisma from "../lib/prisma.js";
import { DELAI_REPONSE_MEDECIN_H } from "../lib/delaiConfirmation.js";

export const DUREE_SONNERIE_SECONDES = 60;
export const RELANCE_MINUTES = 30;
const MAX_ALARMES = 20;

const LIEN_RDV_MEDECIN = "/portail/medecin-rdv";
const LIEN_DEMANDES_DIRECTES = "/portail/medecin-demandes?vue=directes";

// Élément à faire sonner maintenant : jamais ajourné, ou relance échue.
const aSonner = (maintenant) => ({ OR: [{ alarme_relance_le: null }, { alarme_relance_le: { lte: maintenant } }] });

const SELECTION_PATIENT = { select: { utilisateur: { select: { prenom: true, nom: true } } } };
const nomPatient = (p) => [p?.utilisateur?.prenom, p?.utilisateur?.nom].filter(Boolean).join(" ") || "Un patient";

/** Médecin du compte connecté, ou null. */
async function medecinDe(utilisateur_id, db) {
  if (!utilisateur_id) return null;
  return db.medecin.findUnique({ where: { utilisateur_id }, select: { medecin_id: true } });
}

/**
 * Demandes à faire sonner maintenant, la plus urgente d'abord.
 * @returns {Promise<null | { alarmes: object[], duree_sonnerie_s: number, relance_minutes: number }>}
 *          null si le compte n'est pas un médecin
 */
export async function listerAlarmesMedecin(utilisateur_id, maintenant = new Date(), db = prisma) {
  const medecin = await medecinDe(utilisateur_id, db);
  if (!medecin) return null;

  const [rdvs, directes] = await Promise.all([
    db.rendezVous.findMany({
      where: {
        medecin_id: medecin.medecin_id,
        date_creneau: { gt: maintenant },
        OR: [
          { statut: "confirme", type_rdv: "physique", accepte_le: null },
          // Page /medecin : demande à confirmer AVANT paiement (4 h), une fois
          // l'identité du patient vérifiée par OTP.
          {
            statut: "cree",
            confirmation_medecin_requise: true,
            identite_verifiee_le: { not: null, gt: new Date(maintenant.getTime() - DELAI_REPONSE_MEDECIN_H * 3_600_000) },
            confirme_medecin_le: null,
          },
        ],
        AND: [aSonner(maintenant)],
      },
      select: { rdv_id: true, date_creneau: true, type_rdv: true, statut: true, identite_verifiee_le: true, patient: SELECTION_PATIENT },
      orderBy: { date_creneau: "asc" },
      take: MAX_ALARMES,
    }),
    db.offreRdv.findMany({
      where: {
        medecin_cible_id: medecin.medecin_id,
        statut: "en_attente_medecin",
        echeance_reponse_medecin: { gt: maintenant },
        ...aSonner(maintenant),
      },
      select: { offre_id: true, date_souhaitee: true, type_rdv: true, echeance_reponse_medecin: true, patient: SELECTION_PATIENT },
      orderBy: { echeance_reponse_medecin: "asc" },
      take: MAX_ALARMES,
    }),
  ]);

  const alarmes = [
    ...rdvs.map((r) => ({
      type: "rdv",
      id: r.rdv_id,
      patient: nomPatient(r.patient),
      date: r.date_creneau,
      type_rdv: r.type_rdv,
      echeance: r.statut === "cree"
        ? new Date(Math.min(r.identite_verifiee_le.getTime() + DELAI_REPONSE_MEDECIN_H * 3_600_000, r.date_creneau.getTime()))
        : r.date_creneau,
      lien: LIEN_RDV_MEDECIN,
    })),
    ...directes.map((o) => ({
      type: "demande_directe",
      id: o.offre_id,
      patient: nomPatient(o.patient),
      date: o.date_souhaitee,
      type_rdv: o.type_rdv,
      echeance: o.echeance_reponse_medecin,
      lien: LIEN_DEMANDES_DIRECTES,
    })),
  ].sort((a, b) => new Date(a.echeance) - new Date(b.echeance));

  return { alarmes, duree_sonnerie_s: DUREE_SONNERIE_SECONDES, relance_minutes: RELANCE_MINUTES };
}

/**
 * Valide la liste envoyée par le client : [{ type: "rdv"|"demande_directe", id }].
 * @returns {{ rdv: string[], directes: string[] } | { erreur: string }}
 */
export function analyserElements(elements) {
  if (!Array.isArray(elements) || !elements.length || elements.length > MAX_ALARMES * 2) {
    return { erreur: "elements : liste de { type, id } attendue." };
  }
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const rdv = [];
  const directes = [];
  for (const e of elements) {
    if (!e || typeof e.id !== "string" || !uuid.test(e.id)) return { erreur: "Identifiant invalide." };
    if (e.type === "rdv") rdv.push(e.id);
    else if (e.type === "demande_directe") directes.push(e.id);
    else return { erreur: "type invalide (rdv ou demande_directe)." };
  }
  return { rdv, directes };
}

/**
 * Sonnerie terminée sans réponse (ou « Plus tard ») : prochaine sonnerie dans
 * 30 min. Ne touche que les éléments de CE médecin.
 * @returns {Promise<null | { relance_le: Date, ajournes: number }>} null si pas médecin
 */
export async function ajournerAlarmes(utilisateur_id, { rdv = [], directes = [] }, maintenant = new Date(), db = prisma) {
  const medecin = await medecinDe(utilisateur_id, db);
  if (!medecin) return null;
  const relance_le = new Date(maintenant.getTime() + RELANCE_MINUTES * 60_000);
  const [a, b] = await Promise.all([
    rdv.length
      ? db.rendezVous.updateMany({ where: { rdv_id: { in: rdv }, medecin_id: medecin.medecin_id }, data: { alarme_relance_le: relance_le } })
      : { count: 0 },
    directes.length
      ? db.offreRdv.updateMany({ where: { offre_id: { in: directes }, medecin_cible_id: medecin.medecin_id }, data: { alarme_relance_le: relance_le } })
      : { count: 0 },
  ]);
  return { relance_le, ajournes: a.count + b.count };
}
