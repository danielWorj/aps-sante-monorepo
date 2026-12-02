import Stripe from "stripe";
import { estEmailFictif } from "../utils/emailFictif.js";

// Adresse technique d'un compte sans e-mail : Stripe ne la reçoit pas.
const emailStripe = (email) => (email && !estEmailFictif(email) ? email : undefined);

if (!process.env.STRIPE_SECRET_KEY) {
  throw new Error("STRIPE_SECRET_KEY manquant dans l'environnement.");
}

export const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

// Devises "zéro-décimale" chez Stripe (montant transmis SANS x100) —
// XAF/XOF concernent directement l'Afrique centrale/de l'ouest.
const DEVISES_ZERO_DECIMALE = new Set([
  "bif","clp","djf","gnf","jpy","kmf","krw","mga","pyg",
  "rwf","ugx","vnd","vuv","xaf","xof","xpf",
]);

export function versUniteStripe(montant, devise) {
  const valeur = Number(montant);
  return DEVISES_ZERO_DECIMALE.has(devise.toLowerCase())
    ? Math.round(valeur)
    : Math.round(valeur * 100);
}

// Opération inverse de versUniteStripe : convertit un montant renvoyé
// par Stripe (unité mineure, ou unité entière pour une devise
// zéro-décimale) vers l'unité monétaire utilisée en base
// (Decimal(12, 2)). Sert à enregistrer le montant RÉELLEMENT remboursé
// par Stripe (un fait constaté) plutôt que celui qu'on avait demandé.
export function depuisUniteStripe(montantStripe, devise) {
  const valeur = Number(montantStripe);
  return DEVISES_ZERO_DECIMALE.has(devise.toLowerCase())
    ? valeur
    : Math.round(valeur) / 100;
}

/**
 * Lignes de la session Checkout : une ligne par composante de la facture
 * (consultation / frais d'agrégateur / commission APS). Les lignes à 0 sont
 * omises (Stripe refuse un montant nul). GARDE-FOU : la somme des lignes,
 * dans l'unité Stripe, doit être STRICTEMENT égale au montant de la
 * transaction — le webhook compare `amount === versUniteStripe(montant)`.
 * Sans `lignes`, une ligne unique (comportement historique).
 * `remise` (unité de la devise) : réduction appliquée par coupon, à
 * retrancher de la somme des lignes (Stripe refuse les lignes négatives).
 */
function lignesCheckout({ montant, devise, libelle, lignes, remise = 0 }) {
  const source = lignes?.length ? lignes : [{ libelle, description: null, montant }];
  const retenues = source.filter((l) => versUniteStripe(l.montant, devise) > 0);
  const somme = retenues.reduce((total, l) => total + versUniteStripe(l.montant, devise), 0);
  const attendu = versUniteStripe(montant, devise) + versUniteStripe(remise, devise);
  if (retenues.length === 0 || somme !== attendu) {
    throw new Error(
      `Incohérence de facturation : la somme des lignes (${somme}) diffère du montant à débiter ` +
      `augmenté de la remise (${attendu}) — session Checkout non créée.`
    );
  }
  return retenues.map((l) => ({
    quantity: 1,
    price_data: {
      currency: devise.toLowerCase(),
      unit_amount: versUniteStripe(l.montant, devise),
      product_data: {
        name: l.libelle,
        ...(l.description ? { description: l.description } : {}),
      },
    },
  }));
}

/**
 * Session Checkout (parcours web, option A).
 * `lignes` : [{ libelle, description?, montant }] — détail de la facture,
 * dont la somme doit égaler `montant` (voir lignesCheckout).
 * `description_facture` : texte de la facture Stripe (invoice_creation).
 * `remise` : { libelle, montant } — réduction affichée par Stripe entre le
 * sous-total et le total (coupon à usage unique créé pour cette session).
 * `recapitulatif` : texte libre affiché au-dessus du bouton « Payer ».
 *
 * NB : les metadata `transaction_id` / `rdv_id` ne sont posées que sur la
 * SESSION (et sur la facture), jamais sur le PaymentIntent du Checkout : un
 * PaymentIntent qui les porterait serait retraité par le webhook
 * `payment_intent.succeeded` et retrouvé par annulerPaymentIntentsRdv.
 *
 * `rdv_id` est optionnel : un paiement d'abonnement assurance n'a pas de
 * RDV et passe `metadata: { objet: "abonnement_assurance" }` (le webhook
 * aiguille sur `objet` ; l'abonnement se lit via la transaction en base).
 */
export async function creerSessionCheckout({
  montant, devise, transaction_id, rdv_id, metadata = {}, libelle, lignes, description_facture,
  remise = null, recapitulatif = null, email_client, url_succes, url_annulation,
}) {
  const descriptionFacture = description_facture ?? libelle;
  const meta = { transaction_id, ...(rdv_id ? { rdv_id } : {}), ...metadata };
  const montantRemise = remise && versUniteStripe(remise.montant, devise) > 0 ? Number(remise.montant) : 0;
  const line_items = lignesCheckout({ montant, devise, libelle, lignes, remise: montantRemise });
  const coupon = montantRemise
    ? await stripe.coupons.create({
        amount_off: versUniteStripe(montantRemise, devise),
        currency: devise.toLowerCase(),
        duration: "once",
        max_redemptions: 1,
        name: String(remise.libelle).slice(0, 40), // limite Stripe
        metadata: { transaction_id },
      })
    : null;
  return stripe.checkout.sessions.create({
    mode: "payment",
    payment_method_types: ["card"],
    customer_email: emailStripe(email_client),
    client_reference_id: transaction_id,
    line_items,
    ...(coupon ? { discounts: [{ coupon: coupon.id }] } : {}),
    ...(recapitulatif ? { custom_text: { submit: { message: String(recapitulatif).slice(0, 1200) } } } : {}),
    // Facture Stripe émise après paiement (détail identique au récapitulatif).
    invoice_creation: {
      enabled: true,
      invoice_data: {
        description: descriptionFacture,
        metadata: meta,
      },
    },
    payment_intent_data: { description: descriptionFacture },
    metadata: meta,
    success_url: url_succes,
    cancel_url: url_annulation,
  });
}

/**
 * Invalide une session Checkout encore ouverte (le patient a fermé la
 * page puis réessaie) pour qu'elle ne puisse plus être payée en double.
 * @returns {Promise<"expiree"|"payee">} "payee" : la session a été payée
 *   entre-temps (le webhook finalisera) — ne PAS en ouvrir une autre.
 */
export async function expirerSessionCheckout(session_id) {
  try {
    await stripe.checkout.sessions.expire(session_id);
    return "expiree";
  } catch (err) {
    const session = await stripe.checkout.sessions.retrieve(session_id);
    if (session.status === "expired") return "expiree";
    if (session.status === "complete") return "payee";
    throw err;
  }
}

/**
 * Option B (PaymentSheet natif) — crée un PaymentIntent que l'app mobile
 * confirme avec `flutter_stripe`. Contrairement au Checkout hébergé, les
 * `metadata` sont posées directement sur le PaymentIntent : c'est ce qui
 * permet au webhook `payment_intent.succeeded` de retrouver la
 * transaction et le rendez-vous (un PaymentIntent créé PAR Checkout n'a
 * pas ces metadata et est donc ignoré par ce webhook — il est déjà traité
 * via `checkout.session.completed`).
 */
export async function creerPaymentIntent({
  montant, devise, transaction_id, rdv_id, email_client, description, detail,
}) {
  return stripe.paymentIntents.create(
    {
      amount: versUniteStripe(montant, devise),
      currency: devise.toLowerCase(),
      payment_method_types: ["card"], // parité avec le Checkout actuel
      receipt_email: emailStripe(email_client),
      ...(description ? { description } : {}),
      // `detail` : composantes du total (honoraires, frais, commission APS),
      // en texte (les metadata Stripe sont des chaînes). transaction_id et
      // rdv_id restent les seules clés lues par le code (webhook, recherche).
      metadata: {
        transaction_id,
        rdv_id,
        ...Object.fromEntries(Object.entries(detail ?? {}).map(([k, v]) => [k, String(v)])),
      },
    },
    { idempotencyKey: `pi_${transaction_id}` }
  );
}

/**
 * Cherche un PaymentIntent encore payable (`requires_payment_method`)
 * déjà créé pour ce rendez-vous, afin de le réutiliser plutôt que
 * d'empiler une transaction orpheline à chaque ouverture de la
 * PaymentSheet. L'index de recherche Stripe peut avoir ~1 min de retard :
 * c'est une optimisation « au mieux », jamais une garantie d'unicité
 * (celle-ci reste assurée par l'escrow, cf. finaliserPaiement).
 */
export async function rechercherPaymentIntentOuvert(rdv_id) {
  const resultat = await stripe.paymentIntents.search({
    query: `status:'requires_payment_method' AND metadata['rdv_id']:'${rdv_id}'`,
    limit: 1,
  });
  return resultat.data[0] ?? null;
}

/**
 * Annule TOUS les PaymentIntent encore payables d'un rendez-vous (PaymentSheet
 * natif) : un rendez-vous annulé ne doit plus pouvoir être encaissé. Sont
 * annulables les états où aucun débit n'a encore abouti
 * (`requires_payment_method`, `requires_confirmation`, `requires_action`,
 * `requires_capture`) ; un PaymentIntent `processing` ou `succeeded` ne
 * l'est plus et est laissé tel quel (le webhook rembourse alors le paiement
 * tardif, voir finaliserPaiement dans paiement.controller.js).
 *
 * « Au mieux » : l'index de recherche Stripe a jusqu'à ~1 min de retard, et
 * l'échec d'une annulation individuelle est journalisé sans interrompre les
 * autres. Ne lève jamais pour un PaymentIntent isolé.
 *
 * @param {string} rdv_id
 * @returns {Promise<import("stripe").Stripe.PaymentIntent[]>} les PaymentIntent effectivement annulés
 */
export async function annulerPaymentIntentsRdv(rdv_id) {
  const resultat = await stripe.paymentIntents.search({
    query: `metadata['rdv_id']:'${rdv_id}'`,
    limit: 20,
  });

  const annulables = new Set([
    "requires_payment_method",
    "requires_confirmation",
    "requires_action",
    "requires_capture",
  ]);

  const annules = [];
  for (const pi of resultat.data) {
    if (!annulables.has(pi.status)) continue;
    try {
      annules.push(await stripe.paymentIntents.cancel(pi.id));
    } catch (err) {
      // Ex. le paiement a abouti entre la recherche et l'annulation.
      console.warn(`[paiement] Annulation du PaymentIntent ${pi.id} impossible : ${err.message}`);
    }
  }
  return annules;
}

export async function obtenirPaymentIntent(payment_intent_id) {
  return stripe.paymentIntents.retrieve(payment_intent_id);
}

export async function annulerPaymentIntent(payment_intent_id) {
  return stripe.paymentIntents.cancel(payment_intent_id);
}

/**
 * Annulation à la demande du patient (« annuler le paiement en cours »).
 * @returns {Promise<"annule"|"paye">} "paye" : déjà payé / en cours de capture
 *   (le webhook finalisera) — ne PAS en ouvrir un autre.
 */
export async function annulerPaymentIntentSiPossible(payment_intent_id) {
  try {
    await stripe.paymentIntents.cancel(payment_intent_id);
    return "annule";
  } catch (err) {
    const pi = await stripe.paymentIntents.retrieve(payment_intent_id);
    if (pi.status === "canceled") return "annule";
    if (pi.status === "succeeded" || pi.status === "processing") return "paye";
    throw err;
  }
}

export function verifierSignatureWebhook(corpsBrut, signature) {
  return stripe.webhooks.constructEvent(
    corpsBrut, signature, process.env.STRIPE_WEBHOOK_SECRET
  );
}

/**
 * Phase 3 — Rembourse (totalement ou partiellement) un paiement déjà
 * capturé (politique de gestion des fonds §3-4). Le remboursement se
 * fait toujours dans la devise d'origine du paiement : Stripe rembourse
 * sur le PaymentIntent initial, on transmet donc la devise stockée sur
 * la transaction pour la conversion d'unité, jamais une autre.
 *
 * `idempotency_key` (écart volontaire à la signature du plan, requis
 * par le §6 de la politique : "les opérations critiques sont
 * idempotentes") : sans elle, deux appels concurrents ou un rejeu après
 * une erreur réseau enverraient DEUX remboursements partiels distincts
 * chez Stripe. Avec elle, Stripe renvoie le remboursement déjà créé.
 * Le contrôle d'unicité en base (stripe_refund_id) ne suffirait pas :
 * il intervient trop tard, une fois l'argent déjà rendu.
 *
 * @param {{ payment_intent_id: string, montant: number|string, devise: string, idempotency_key?: string, metadata?: Record<string,string> }} params
 * @returns {Promise<import("stripe").Stripe.Refund>} l'objet refund Stripe (son `id` devient stripe_refund_id)
 */
export async function creerRemboursement({
  payment_intent_id, montant, devise, idempotency_key, metadata,
}) {
  return stripe.refunds.create(
    {
      payment_intent: payment_intent_id,
      amount: versUniteStripe(montant, devise),
      ...(metadata ? { metadata } : {}),
    },
    idempotency_key ? { idempotencyKey: idempotency_key } : undefined
  );
}

// Phase 4 — Défaillance du professionnel (politique de gestion des
// fonds §3 : "le coût de transaction est imputé au portefeuille du
// professionnel"). Fichier non listé par le plan pour la Phase 4, mais
// c'est le seul endroit du code qui encapsule les appels bruts au SDK
// Stripe (voir creerSessionCheckout/creerRemboursement ci-dessus) :
// ajouter cette fonction ici plutôt que d'appeler `stripe` directement
// depuis defaillancePro.service.js maintient cette convention. Écart
// à signaler, sans quoi le SDK Stripe fuiterait hors de ce fichier.
//
// Le frais Stripe (`balance_transaction.fee`) est un FAIT rapporté par
// Stripe sur la charge d'ORIGINE (jamais recalculé par nous) — il ne
// change pas quand on rembourse ensuite le patient : Stripe garde sa
// commission de traitement même si l'argent est rendu, d'où
// l'imputation de ce coût au médecin défaillant (§3/§5).
//
// @param {string} payment_intent_id
// @returns {Promise<{ fee: number, devise: string } | null>} le frais
//   dans l'unité mineure Stripe (à convertir via depuisUniteStripe), ou
//   `null` si la charge n'a pas encore de balance_transaction réglée
//   (cas limite : l'appelant doit alors réessayer plus tard plutôt que
//   de deviner un montant).
export async function obtenirFraisTransactionPaymentIntent(payment_intent_id) {
  const paymentIntent = await stripe.paymentIntents.retrieve(payment_intent_id, {
    expand: ["latest_charge.balance_transaction"],
  });

  const balanceTransaction = paymentIntent.latest_charge?.balance_transaction;
  if (!balanceTransaction || typeof balanceTransaction.fee !== "number") {
    return null;
  }

  return { fee: balanceTransaction.fee, devise: balanceTransaction.currency };
}