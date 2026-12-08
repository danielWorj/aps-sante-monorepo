// src/services/finalisationPaiement.service.js
// Cœur métier de la finalisation d'un paiement, indépendant du fournisseur
// (Stripe ou CamPay). Extrait de paiement.controller.js pour être appelé par
// le webhook Stripe ET par le code CamPay sans import circulaire.

import prisma from "../lib/prisma.js";
import { creerRemboursement, depuisUniteStripe } from "../lib/stripeService.js";
import { decimalesPourMontant } from "../utils/montants.js";
import { EVENEMENTS, decider } from "./politiqueFonds.service.js";
import { resoudreFraisRemboursement } from "./fraisAgregateur.service.js";
import { enregistrerCommissionsAps } from "./commissionAps.service.js";
import { notifierRdvPaye } from "./notification.service.js";
import { apresPaiementRdv } from "./consultationUrgente.service.js";

/**
 * Cœur métier commun à `checkout.session.completed` (web) et
 * `payment_intent.succeeded` (mobile natif) : transaction `reussie`,
 * escrow `sequestre`, RDV `cree` → `confirme`. Idempotent : Stripe peut
 * livrer le même événement plusieurs fois.
 *
 * Paiement tardif : si le rendez-vous a été annulé avant que ce paiement
 * n'aboutisse (PaymentSheet déjà validée au moment de l'annulation,
 * PaymentIntent non annulable), on n'encaisse rien : aucun escrow n'est
 * créé et le montant est remboursé selon §6 (H − F : honoraires moins frais
 * de remboursement de l'agrégateur, jamais négatif). APS conserve CP
 * (commission patient), enregistrée dans CommissionApsVersee (origine
 * « patient »).
 *
 * Un RDV non payé n'est annulable que par son propriétaire (patient), un
 * admin ou l'expiration automatique (D8) : il n'y a donc jamais de « médecin
 * fautif » ici.
 *
 * Notification médecin (D8) : le médecin n'est prévenu qu'ICI, au passage
 * `cree` -> `confirme` effectivement réalisé par cet appel (UPDATE
 * conditionnel : un rejeu du webhook, un double paiement ou un paiement tardif
 * ne notifient jamais). L'émission a lieu APRÈS la transaction SQL et ne défait
 * jamais un paiement validé : un échec est journalisé (la clé d'idempotence
 * rend un éventuel rattrapage sans doublon).
 */
// Résultat de la transaction quand rien n'est à faire (rejeu, transaction inconnue).
const AUCUN_EFFET = Object.freeze({ paiementTardif: null, rdvConfirme: false });

export async function finaliserPaiement({ transaction_id, rdv_id, payment_intent_id, campay_reference }) {
  // Référence à écrire sur la transaction selon le fournisseur.
  const referencePaiement = campay_reference
    ? { campay_reference }
    : { stripe_payment_intent_id: payment_intent_id };

  const { paiementTardif, rdvConfirme } = await prisma.$transaction(async (tx) => {
    const transaction = await tx.transactionPaiement.findUnique({ where: { transaction_id } });
    if (!transaction) {
      console.warn(`[paiement] transaction ${transaction_id} introuvable — ignorée.`);
      return AUCUN_EFFET;
    }
    // Rejeu d'un événement déjà traité jusqu'au remboursement.
    if (transaction.statut === "remboursee") return AUCUN_EFFET;

    const rdv = await tx.rendezVous.findUnique({ where: { rdv_id }, select: { statut: true } });
    const escrowExistant = await tx.compteEscrow.findUnique({ where: { rdv_id } });

    // Rejeu d'un paiement déjà finalisé (escrow créé pour CETTE
    // transaction, éventuellement remboursé depuis par une annulation) :
    // rien à refaire, et surtout ne pas repasser la transaction à
    // "reussie" ni la rembourser une 2e fois.
    if (escrowExistant?.transaction_id === transaction_id) return AUCUN_EFFET;

    if (rdv?.statut === "annule") {
      // On garde une trace du paiement réellement encaissé par Stripe ;
      // le remboursement (hors transaction SQL) le passera à "remboursee".
      await tx.transactionPaiement.update({
        where: { transaction_id },
        data: { statut: "reussie", ...referencePaiement },
      });
      return { paiementTardif: transaction, rdvConfirme: false };
    }

    await tx.transactionPaiement.update({
      where: { transaction_id },
      data: { statut: "reussie", ...referencePaiement },
    });

    // upsert : Stripe peut livrer le même événement plusieurs fois (et
    // le réessayer après un 5xx). Un simple create() levait une
    // violation d'unicité (rdv_id) au 2e passage -> 500 en boucle.
    const escrow = await tx.compteEscrow.upsert({
      where: { rdv_id },
      create: { rdv_id, transaction_id, montant: transaction.montant, statut: "sequestre" },
      update: {},
    });
    if (escrow.transaction_id !== transaction_id) {
      // Deux paiements réussis pour le même RDV : le 2e n'a pas de séquestre associé.
      // On le consigne en base (remboursement « a_traiter ») pour qu'il ne dépende plus
      // d'une lecture des logs. upsert sur (transaction_id, motif) : idempotent, et sans
      // erreur P2002 qui ferait avorter cette transaction SQL.
      const estCampay = Boolean(campay_reference);
      await tx.remboursementPaiement.upsert({
        where: { transaction_id_motif: { transaction_id, motif: "double_paiement" } },
        create: {
          transaction_id,
          motif: "double_paiement",
          montant: estCampay ? Math.round(Number(transaction.montant)) : Number(transaction.montant),
          statut: "a_traiter",
        },
        update: {},
      });
      console.error(
        `[paiement] DOUBLE PAIEMENT rdv=${rdv_id} : transaction ${transaction_id} ` +
        `(${estCampay ? `campay ${campay_reference}` : `payment_intent ${payment_intent_id}`}) ` +
        `enregistrée en remboursement « a_traiter ».`
      );
    }

    // Ne confirme que depuis "cree" : un RDV annulé entre-temps ne doit
    // pas être ressuscité par un webhook tardif.
    const { count } = await tx.rendezVous.updateMany({ where: { rdv_id, statut: "cree" }, data: { statut: "confirme" } });
    return { paiementTardif: null, rdvConfirme: count === 1 };
  });

  // D8 : le médecin est notifié à la confirmation du paiement, jamais avant.
  if (rdvConfirme) {
    try {
      await notifierRdvPaye(rdv_id);
    } catch (err) {
      console.error(`[paiement] Notification médecin (rdv_paye) impossible pour le rdv ${rdv_id} :`, err.message);
    }
    // Consultation urgente : confirmation au patient (application + WhatsApp).
    try {
      await apresPaiementRdv(rdv_id);
    } catch (err) {
      console.error(`[paiement] Suivi de consultation urgente impossible pour le rdv ${rdv_id} :`, err.message);
    }
  }

  if (paiementTardif) {
    await rembourserPaiementRdvAnnule({ transaction: paiementTardif, rdv_id, payment_intent_id, campay_reference });
  }
}

/**
 * Politique de fonds v2 §6 — Rembourse un paiement arrivé APRÈS l'annulation
 * du rendez-vous : H − F (honoraires moins frais de remboursement de
 * l'agrégateur ; mêmes règles que §2). Les frais d'envoi et CP ne sont pas
 * rendus : APS conserve CP et l'enregistre (CommissionApsVersee, origine
 * « patient »). Pas d'escrow, ni CM, ni amende. Le calcul est celui de
 * `decider` (événement PAIEMENT_TARDIF), sur les lignes FIGÉES de la
 * transaction (CM, CP, frais de remboursement).
 *
 * Stripe d'abord, base ensuite ; la clé d'idempotence garantit qu'un rejeu
 * du webhook ne rembourse jamais deux fois. En cas d'échec Stripe on lève :
 * le webhook répond 500 et Stripe réessaie (la transaction reste « reussie »
 * tant que le remboursement n'a pas abouti, ce qui rend le rejeu possible).
 * CamPay : ligne « a_traiter » portant le brut (honoraires) ; le net
 * définitif est fixé à la clôture par un admin (frais réels du retrait).
 */
async function rembourserPaiementRdvAnnule({ transaction, rdv_id, payment_intent_id, campay_reference }) {
  // Relecture avec les lignes figées (la transaction reçue n'en porte pas).
  const t = await prisma.transactionPaiement.findUnique({
    where: { transaction_id: transaction.transaction_id },
    include: { ligne_commission: true, ligne_commission_patient: true, frais_remboursement: true },
  });
  if (t.montant_honoraires == null || !t.ligne_commission) {
    throw new Error(
      `Transaction ${t.transaction_id} sans honoraires ou sans ligne de commission figée : ` +
      `remboursement du paiement tardif (rdv ${rdv_id}) impossible.`
    );
  }
  const decimales = decimalesPourMontant({ fournisseur: t.fournisseur, devise: t.devise });
  const fraisRemboursement = await resoudreFraisRemboursement(t);
  const { remboursement: rem, commissionPatient } = decider({
    evenement: EVENEMENTS.PAIEMENT_TARDIF,
    honoraires: t.montant_honoraires,
    commission: t.ligne_commission,
    commissionPatient: t.ligne_commission_patient,
    fraisRemboursement,
    decimales,
  });

  // CP conservée par APS (idempotent : upsert sur (rdv_id, origine)). Nulle
  // pour une transaction antérieure à CP : aucune ligne écrite.
  const enregistrerCp = (db) =>
    enregistrerCommissionsAps(db, { rdv_id, transaction: t, commissionPatient });

  if (campay_reference) {
    // Pas de remboursement natif chez CamPay : on enregistre l'intention, un admin
    // l'exécute. La contrainte unique (transaction_id, motif) rend l'appel idempotent.
    // Remboursement (si dû) et CP dans la MÊME transaction SQL ; upsert
    // plutôt que create + capture de P2002 (une violation d'unicité
    // avorterait la transaction interactive).
    await prisma.$transaction(async (tx) => {
      if (rem.creerLigne) {
        await tx.remboursementPaiement.upsert({
          where: { transaction_id_motif: { transaction_id: t.transaction_id, motif: rem.motif } },
          create: {
            transaction_id: t.transaction_id,
            motif: rem.motif,
            montant: rem.brut,
            statut: "a_traiter",
          },
          update: {},
        });
      }
      await enregistrerCp(tx);
    });
    console.warn(`[paiement] CamPay reçu après annulation du rdv ${rdv_id} : remboursement à traiter.`);
    return;
  }

  // ── Stripe ──
  if (!rem.creerLigne) {
    // Frais de remboursement ≥ honoraires : rien à rendre (plancher à 0, §2).
    // APS conserve tout, CP comprise : le fait est enregistré.
    await enregistrerCp(prisma);
    console.warn(
      `[paiement] Paiement reçu après annulation du rdv ${rdv_id} (transaction ${t.transaction_id}) : ` +
      `remboursement nul (frais ≥ honoraires), aucun remboursement effectué.`
    );
    return;
  }
  const remboursement = await creerRemboursement({
    payment_intent_id,
    montant: rem.net,
    devise: t.devise,
    idempotency_key: `refund-rdv-annule:${t.transaction_id}`,
    metadata: {
      rdv_id,
      transaction_id: t.transaction_id,
      raison: "paiement_apres_annulation",
    },
  });
  if (remboursement.status === "failed" || remboursement.status === "canceled") {
    throw new Error(
      `Remboursement Stripe ${remboursement.id} en échec (statut ${remboursement.status}) ` +
      `pour le paiement tardif du rdv annulé ${rdv_id}.`
    );
  }

  // Le montant enregistré est celui que Stripe a RÉELLEMENT remboursé (un
  // fait) : il n'est plus égal au montant payé, il doit donc être consigné.
  await prisma.$transaction(async (tx) => {
    await tx.remboursementPaiement.upsert({
      where: { transaction_id_motif: { transaction_id: t.transaction_id, motif: rem.motif } },
      create: {
        transaction_id: t.transaction_id,
        motif: rem.motif,
        montant: depuisUniteStripe(remboursement.amount, t.devise),
        stripe_refund_id: remboursement.id,
      },
      update: {},
    });
    await enregistrerCp(tx);
    await tx.transactionPaiement.update({
      where: { transaction_id: t.transaction_id },
      data: { statut: "remboursee" },
    });
  });
  console.warn(
    `[paiement] Paiement reçu après annulation du rdv ${rdv_id} : remboursé (H − F, CP conservée par APS) ` +
    `(transaction ${t.transaction_id}, payment_intent ${payment_intent_id}).`
  );
}