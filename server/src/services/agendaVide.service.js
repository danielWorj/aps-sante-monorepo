// src/services/agendaVide.service.js
//
// Rappel « Pensez à mettre à jour vos disponibilités » (maquette
// mobile/modifications-client-express.html, point 8) :
//   - un médecin publié qui n'a AUCUN créneau libre sur les 7 prochains jours
//     reçoit une notification (cloche + push via creerNotifications) et un
//     WhatsApp (modèle « agenda_vide », éditable au back-office) ;
//   - au plus un rappel tous les 7 jours (Medecin.rappel_agenda_vide_le) ;
//   - dès qu'il a de nouveau des créneaux libres, le compteur repart : s'il
//     retombe à zéro plus tard, il est prévenu de nouveau.
// Le bandeau de l'espace médecin lit etatAgendaMedecin().

import prisma from "../lib/prisma.js";
import { NOM_MARQUE } from "../lib/marque.js";
import { normaliserNumeroInternational } from "../lib/telephone.js";
import { creerNotifications } from "./notification.service.js";
import { envoyerMessageModele } from "./modeleMessageWhatsapp.service.js";

export const JOURS_AGENDA = 7;
export const INTERVALLE_RAPPEL_JOURS = 7;
const MS_PAR_JOUR = 86_400_000;
export const LIEN_AGENDA_MEDECIN = "/portail/medecin-agenda";

export const TITRE_AGENDA_VIDE = "Pensez à mettre à jour vos disponibilités";
export const MESSAGE_AGENDA_VIDE =
  "Vos disponibilités sont vides pour les 7 prochains jours : les patients ne peuvent pas prendre rendez-vous avec vous. " +
  "Ajoutez des créneaux dans votre agenda.";

/** Jours couverts : [aujourd'hui (date UTC), aujourd'hui + 7 jours[. */
export function plageAgenda(maintenant = new Date()) {
  const debut = new Date(Date.UTC(maintenant.getUTCFullYear(), maintenant.getUTCMonth(), maintenant.getUTCDate()));
  return { debut, fin: new Date(debut.getTime() + JOURS_AGENDA * MS_PAR_JOUR) };
}

const filtreCreneauxLibres = (maintenant) => {
  const { debut, fin } = plageAgenda(maintenant);
  return { statut: "disponible", date: { gte: debut, lt: fin } };
};

/** État de l'agenda d'un médecin pour le bandeau de son espace. */
export async function etatAgendaMedecin(medecin_id, maintenant = new Date(), db = prisma) {
  const creneaux_libres = await db.creneauAgenda.count({ where: { medecin_id, ...filtreCreneauxLibres(maintenant) } });
  return { vide: creneaux_libres === 0, jours: JOURS_AGENDA, creneaux_libres };
}

/**
 * Règle de décision, pure (testée) : faut-il prévenir ce médecin ?
 * @returns {"rappeler"|"reinitialiser"|"rien"}
 */
export function decisionRappel({ creneauxLibres, dernierRappel, maintenant = new Date() }) {
  if (creneauxLibres > 0) return dernierRappel ? "reinitialiser" : "rien";
  if (!dernierRappel) return "rappeler";
  const ecoule = maintenant.getTime() - new Date(dernierRappel).getTime();
  return ecoule >= INTERVALLE_RAPPEL_JOURS * MS_PAR_JOUR ? "rappeler" : "rien";
}

/**
 * Passage quotidien (scheduler). Jamais d'exception pour un médecin isolé :
 * une erreur est journalisée et le passage continue.
 * @returns {Promise<{ rappeles: number, reinitialises: number }>}
 */
export async function rappelerAgendasVides({ maintenant = new Date() } = {}) {
  const medecins = await prisma.medecin.findMany({
    where: { statut_verification: "publie" },
    select: {
      medecin_id: true,
      utilisateur_id: true,
      rappel_agenda_vide_le: true,
      utilisateur: { select: { prenom: true, nom: true, telephone: true } },
      pays_exercice: { select: { code_iso2: true } },
    },
  });
  if (!medecins.length) return { rappeles: 0, reinitialises: 0 };

  const comptes = await prisma.creneauAgenda.groupBy({
    by: ["medecin_id"],
    where: { medecin_id: { in: medecins.map((m) => m.medecin_id) }, ...filtreCreneauxLibres(maintenant) },
    _count: { _all: true },
  });
  const libres = new Map(comptes.map((c) => [c.medecin_id, c._count._all]));

  const aReinitialiser = [];
  const aRappeler = [];
  for (const m of medecins) {
    const d = decisionRappel({ creneauxLibres: libres.get(m.medecin_id) || 0, dernierRappel: m.rappel_agenda_vide_le, maintenant });
    if (d === "reinitialiser") aReinitialiser.push(m.medecin_id);
    else if (d === "rappeler") aRappeler.push(m);
  }

  if (aReinitialiser.length) {
    await prisma.medecin.updateMany({ where: { medecin_id: { in: aReinitialiser } }, data: { rappel_agenda_vide_le: null } });
  }

  const jour = plageAgenda(maintenant).debut.toISOString().slice(0, 10);
  const site = (process.env.FRONTEND_URL || "http://localhost:5173").replace(/\/+$/, "");
  let rappeles = 0;
  for (const m of aRappeler) {
    try {
      await creerNotifications([{
        utilisateur_id: m.utilisateur_id,
        type: "agenda_vide",
        titre: TITRE_AGENDA_VIDE,
        message: MESSAGE_AGENDA_VIDE,
        donnees: { lien: LIEN_AGENDA_MEDECIN, jours: JOURS_AGENDA },
        cle: `agenda_vide:${m.medecin_id}:${jour}`,
      }]);
      await prisma.medecin.update({ where: { medecin_id: m.medecin_id }, data: { rappel_agenda_vide_le: maintenant } });
      rappeles += 1;

      const numero = normaliserNumeroInternational(m.utilisateur?.telephone, m.pays_exercice?.code_iso2 || null);
      if (numero) {
        await envoyerMessageModele({
          code: "agenda_vide",
          variables: {
            medecin: [m.utilisateur?.prenom, m.utilisateur?.nom].filter(Boolean).join(" "),
            jours: String(JOURS_AGENDA),
            lien: `${site}${LIEN_AGENDA_MEDECIN}`,
            marque: NOM_MARQUE,
          },
          destinataire: `+${numero}`,
          cle: `agenda_vide:${m.medecin_id}:${jour}`,
          utilisateur_id: m.utilisateur_id,
        });
      }
    } catch (err) {
      console.error(`[agenda-vide] Rappel impossible pour le médecin ${m.medecin_id} :`, err?.message || err);
    }
  }
  return { rappeles, reinitialises: aReinitialiser.length };
}
