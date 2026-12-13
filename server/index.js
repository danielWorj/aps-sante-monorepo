import express from "express";
import "dotenv/config";
// Logs JSON (Loki) : importé avant les autres modules pour que leurs
// console.* soient déjà redirigés vers le logger structuré.
import "./src/lib/logger.js";
import { middlewareObservabilite, demarrerServeurMetriques } from "./src/lib/metriques.js";
import { poserPerimetrePays, ErreurHorsPerimetre } from "./src/lib/perimetrePays.js";
import cors from "cors";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import authentificationRoutes from "./src/routes/authentification.routes.js";
import referentielsRoutes from "./src/routes/referentiels.routes.js";
import { cachePriveParDefaut, cachePublic, invaliderSurEcriture } from "./src/middlewares/cacheHttp.middleware.js";
import espacePresenceRoutes from "./src/routes/espacePresence.routes.js";
import centreSanteRoutes from "./src/routes/centreSante.routes.js";
import pharmacieRoutes from "./src/routes/pharmacie.routes.js";
import avisRoutes from "./src/routes/avis.routes.js";
import abonnementRoutes from "./src/routes/abonnement.routes.js";
import publiciteRoutes from "./src/routes/publicite.routes.js";
import assuranceRoutes from "./src/routes/assurance.routes.js";
import portailAssuranceRoutes from "./src/routes/portailAssurance.routes.js";
import laboratoireRoutes from "./src/routes/laboratoire.routes.js";
import urgencesRoutes from "./src/routes/urgences.routes.js";
import medecinRoutes from "./src/routes/medecin.routes.js";
import onmcRoutes from "./src/routes/onmc.routes.js";
import patientRoutes from "./src/routes/patient.routes.js";
import moyenPaiementRoutes from "./src/routes/moyenPaiement.routes.js";
import contactRoutes from "./src/routes/contact.routes.js";
import documentLegalRoutes from "./src/routes/documentLegal.routes.js";
import visioRoutes from "./src/routes/visio.routes.js";
import utilisateursRoutes from "./src/routes/utilisateurs.routes.js";
import gestionApkRoutes from "./src/routes/gestionapk.routes.js"; // Importer les routes de gestion des APKs
import annonceRoutes from "./src/routes/annonce.routes.js"; // Importer les routes d'annonces
import paiementWebhookRoutes from "./src/routes/paiementWebhook.routes.js";
import visioWebhookRoutes from "./src/routes/visioWebhook.routes.js";
import whatsappWebhookRoutes from "./src/routes/whatsappWebhook.routes.js";
import paiementRoutes from "./src/routes/paiement.routes.js";
import paiementCampayRoutes from "./src/routes/paiementCampay.routes.js";
import googleMapsRoutes from "./src/routes/googleMaps.routes.js";
import ligneTarifaireRoutes from "./src/routes/ligneTarifaire.routes.js";
import fraisAgregateurRoutes from "./src/routes/fraisAgregateur.routes.js";
import parametreAmendeRoutes from "./src/routes/parametreAmende.routes.js";
import parametreDelaiLiberationRoutes from "./src/routes/parametreDelaiLiberation.routes.js";
import parametreDelaiConfirmationRoutes from "./src/routes/parametreDelaiConfirmation.routes.js";
import parametreDureeTeleconsultationRoutes from "./src/routes/parametreDureeTeleconsultation.routes.js";
import portefeuilleRoutes from "./src/routes/portefeuille.routes.js";
import retraitRoutes from "./src/routes/retrait.routes.js";
import remboursementRoutes from "./src/routes/remboursement.routes.js";
import notificationRoutes from "./src/routes/notification.routes.js";
import abonnementAssuranceRoutes from "./src/routes/abonnementAssurance.routes.js";
import abonnementPresenceRoutes from "./src/routes/abonnementPresence.routes.js";
import offreRdvRoutes from "./src/routes/offreRdv.routes.js";
import consultationUrgenteRoutes from "./src/routes/consultationUrgente.routes.js";
import whatsappRoutes from "./src/routes/whatsapp.routes.js";
import smsRoutes from "./src/routes/sms.routes.js";
import emailRoutes from "./src/routes/email.routes.js";
import { demarrerScheduler } from "./src/lib/scheduler.js";
import { verifierConfigurationCampay } from "./src/lib/campayService.js";
import { verifierDelaisLiberation } from "./src/services/parametreDelaiLiberation.service.js";

const app = express();
const PORT = process.env.PORT || 3000;

// Derrière nginx (1 seul proxy) : sans cela req.ip vaut l'IP de la passerelle Docker et tous les
// clients partagent le même compteur des limiteurs de débit (connexion, inscription, Google Maps).
// nginx pose X-Forwarded-For (voir nginx/reverse-proxy.conf). Passer à 2 si un CDN/LB s'ajoute devant.
app.set("trust proxy", 1);

// ─── Observabilité : identifiant de requête, métriques, journal d'accès ──
// En tout premier, pour mesurer aussi les requêtes rejetées plus loin
// (limiteurs de débit, CORS, webhooks). Voir observabilite/README.md.
app.use(middlewareObservabilite);

// ─── Sécurité HTTP de base ─────────────────────────────────────
app.use(helmet());

// CORS : liste blanche explicite via CORS_ORIGINS (séparées par des
// virgules) plutôt qu'un accès ouvert par défaut. En dev sans
// CORS_ORIGINS défini, on autorise tout pour ne pas bloquer le
// développement local, mais il FAUT configurer cette variable en prod.
// NB : maintenant que le refresh token voyage dans un cookie httpOnly,
// `credentials: true` ci-dessous n'a d'effet que si `origin` est une
// valeur explicite (jamais "*", et éviter aussi `origin: true` en
// prod) — le navigateur refuse sinon d'exposer/envoyer les cookies
// cross-site. `origin: true` (reflète l'origine de la requête) reste
// toléré ici uniquement en dev quand CORS_ORIGINS n'est pas défini.
const origines = (process.env.CORS_ORIGINS || "")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

app.use(
  cors({
    origin: origines.length > 0 ? origines : true,
    credentials: true,
    // Lisibles par le front en cross-origin (nom + taille du fichier lors
    // du téléchargement de l'APK, voir client-plateform/apkService.js).
    exposedHeaders: ["Content-Disposition", "Content-Length"],
  })
);

// ─── Webhook Stripe : DOIT être monté AVANT express.json() ─────
// La route interne utilise express.raw({ type: "application/json" })
// car Stripe exige le Buffer brut EXACT (octet pour octet) pour
// vérifier la signature HMAC (stripe.webhooks.constructEvent).
// Si express.json() global tourne en premier, il consomme et parse
// le body ; express.raw() ne reçoit alors plus rien à lire et la
// vérification de signature échoue à chaque appel. D'où ce montage
// AVANT le parseur JSON global, exceptionnellement pour cette route.
app.use("/api/paiement/webhook", paiementWebhookRoutes);

// ─── Webhook fin de session visio (Phase 2, escrow) : même raison ──
// que ci-dessus — mod_muc_events_webhook.lua (jitsi-host/) signe le
// corps brut, express.raw() doit donc s'exécuter avant express.json().
app.use("/api/visio/webhook", visioWebhookRoutes);

// ─── Webhook WhatsApp (messages entrants, vérification inversée) ──
// Signature Meta calculée sur le corps brut : même raison que ci-dessus.
app.use("/api/whatsapp/webhook", whatsappWebhookRoutes);

// Limite de taille du body pour éviter les payloads abusifs.
app.use(express.json({ limit: "100kb" }));

// Requis pour lire req.cookies dans les contrôleurs (refresh_token).
app.use(cookieParser());

// ─── Rate limiting sur les routes sensibles ────────────────────
// Empêche le brute-force sur la connexion, l'inscription et
// l'amorçage du superadmin.
const limiteurAuth = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Trop de tentatives, réessayez plus tard." },
});

app.use("/api/auth/login", limiteurAuth);
// Connexion numéro + PIN : même limite IP (en plus des 5 essais par compte).
app.use("/api/auth/login-pin", limiteurAuth);
app.use("/api/auth/changer-pin-initial", limiteurAuth);
app.use("/api/auth/pin/reinitialiser", limiteurAuth);
app.use("/api/auth/connexion-application", (req, res, next) =>
  // Le sondage du navigateur (toutes les 2 s) a sa propre limite, plus large.
  req.method === "POST" && req.path === "/" ? limiteurAuth(req, res, next) : next());
app.use("/api/auth/register", limiteurAuth);
app.use("/api/auth/register-express", limiteurAuth);
app.use("/api/auth/demande-rdv-express", limiteurAuth);
app.use("/api/auth/otp/connexion", limiteurAuth);
// Consultation urgente : envoi (peut créer un compte) et lien WhatsApp
// (ouverture de session sans PIN) : mêmes limites que l'inscription.
app.use("/api/consultations-urgentes", (req, res, next) =>
  req.method === "POST" && (req.path === "/" || /^\/lien\/[^/]+\/(session|refuser)$/.test(req.path))
    ? limiteurAuth(req, res, next)
    : next());
// Validation d'un nouvel appareil (demande à l'application, preuve WhatsApp).
app.use("/api/auth/appareil", limiteurAuth);
app.use("/api/auth/bootstrap-superadmin", limiteurAuth);

// Chaque appel Geocoding/Directions est facturé par Google : limite
// dédiée, plus large que l'auth (usage légitime = plusieurs recherches
// d'adresse par formulaire) mais bornée pour éviter qu'un visiteur
// (ou un bot) ne fasse exploser la facture via ces endpoints publics.
const limiteurGoogleMaps = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Trop de requêtes Google Maps, réessayez plus tard." },
});
app.use("/api/google-maps", limiteurGoogleMaps);

// Recherche de villes (saisie au fil de la frappe, appels Google Places
// en mode « google ») : plafond plus large que le géocodage.
const limiteurRechercheVilles = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Trop de recherches de villes, réessayez plus tard." },
});
app.use("/api/referentiels/villes/rechercher", limiteurRechercheVilles);
app.use("/api/referentiels/villes/importer", limiteurRechercheVilles);

// Chaque code de vérification envoyé est un SMS facturé : limite IP en
// plus des plafonds par numéro / IP tenus en base (verificationTelephone.service.js).
const limiteurVerificationTelephone = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Trop de tentatives de vérification, réessayez plus tard." },
});
// Sondage de la vérification WhatsApp inversée (toutes les 3 s) : limite
// dédiée, plus large (aucun envoi facturé).
const limiteurSondageVerification = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 400,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Trop de requêtes, réessayez plus tard." },
});
app.use("/api/verification-telephone", (req, res, next) =>
  (req.path === "/statut" ? limiteurSondageVerification : limiteurVerificationTelephone)(req, res, next));

// ─── Route de test ────────────────────────────────────────────
app.get("/", (_req, res) => {
  res.json({ message: "Serveur lancé sans erreur" });
});

// ─── Routes ───────────────────────────────────────────────────
// ABAC : un admin ne voit que les données de son pays (contexte posé
// pour toute la requête, lu par l'extension Prisma — voir perimetrePays.js).
app.use(poserPerimetrePays);

// ─── Cache (voir src/middlewares/cacheHttp.middleware.js) ──────
// Par défaut : réponses GET revalidées (ETag -> 304). Puis, pour un
// visiteur anonyme, cache public sur les données peu changeantes (et cache
// mémoire du serveur pour les référentiels, vidé à chaque écriture).
app.use("/api", cachePriveParDefaut);
const referentielEnCache = (groupe, chemins, options) =>
  app.use(chemins, invaliderSurEcriture(groupe), cachePublic({ groupe, memoire: true, maxAge: 600, ...options }));
referentielEnCache("referentiels", ["/api/referentiels"], {
  // Résultats dépendant d'une position ou d'une recherche Google : pas de cache.
  exclure: [/\/pays\/detecter/, /\/villes\/detecter/, /\/villes\/rechercher/],
});
referentielEnCache("urgences", ["/api/urgences", "/api/types-urgence"]);
referentielEnCache("specialites", ["/api/specialites", "/api/horaires"]);
referentielEnCache("documents-legaux", ["/api/documents-legaux", "/api/admin/documents-legaux"]);
referentielEnCache("apk", ["/api/apks/active", "/api/apks"], { maxAge: 120, exclure: [/^\/api\/apks(?!\/active)/] });
// Annuaires publics : 60 s côté client seulement (pas de mémoire serveur :
// listes filtrées, gardes, notes). Jamais l'agenda ni les disponibilités.
app.use(
  ["/api/medecins", "/api/pharmacies", "/api/centres-sante", "/api/laboratoires", "/api/services-assurance", "/api/avis-medecin/recents"],
  cachePublic({ groupe: "annuaires", maxAge: 60, swr: 300, exclure: [/\/disponibilites/, /\/agenda/, /\/creneaux/, /\/mon-espace/] }),
);
app.use("/api/auth", authentificationRoutes);
app.use("/api/referentiels", referentielsRoutes);
// Espaces pharmacie / centre de santé : avant les annuaires (« /pharmacies/mon-espace »
// ne doit pas être pris pour « /pharmacies/:id »).
app.use("/api", espacePresenceRoutes);
app.use("/api", centreSanteRoutes);
app.use("/api", pharmacieRoutes);
app.use("/api", avisRoutes);
app.use("/api", abonnementRoutes);
app.use("/api", publiciteRoutes);
app.use("/api", assuranceRoutes);
app.use("/api", portailAssuranceRoutes);
// Annuaire et portail des laboratoires d'analyses.
app.use("/api", laboratoireRoutes);
app.use("/api", urgencesRoutes);
// Avant medecinRoutes : POST /medecins/verifier-ordre et /medecins/:id/verifier-ordre.
app.use("/api", onmcRoutes);
app.use("/api", medecinRoutes);
app.use("/api", patientRoutes);
app.use("/api", moyenPaiementRoutes);
// Formulaire public « Contactez-nous » et boîte de réception admin.
app.use("/api", contactRoutes);
// Documents légaux (CGU, confidentialité) : lecture publique, rédaction superadmin.
app.use("/api", documentLegalRoutes);
app.use("/api", visioRoutes);
app.use("/api/utilisateurs", utilisateursRoutes);
app.use("/api/apks", gestionApkRoutes);
app.use("/api", annonceRoutes); // Ajouter les routes d'annonces
// Webhook CamPay (GET, sans authentification utilisateur) : monté AVANT /api/paiement
app.use("/api/paiement/campay", paiementCampayRoutes);
app.use("/api/paiement", paiementRoutes);
app.use("/api", googleMapsRoutes);
app.use("/api", ligneTarifaireRoutes);
app.use("/api", fraisAgregateurRoutes);
app.use("/api", parametreAmendeRoutes);
app.use("/api", parametreDelaiLiberationRoutes);
app.use("/api", parametreDelaiConfirmationRoutes);
app.use("/api", parametreDureeTeleconsultationRoutes);
app.use("/api", portefeuilleRoutes);
app.use("/api", retraitRoutes);
app.use("/api", remboursementRoutes);
app.use("/api", notificationRoutes);
// Abonnements des assurances : souscription (promoteur) et administration.
app.use("/api", abonnementAssuranceRoutes);
// Abonnements de présence : pharmacies, centres de santé, médecins.
app.use("/api", abonnementPresenceRoutes);
app.use("/api", offreRdvRoutes);
// Consultation urgente : bouton flottant patient, traitement au back-office.
app.use("/api", consultationUrgenteRoutes);
// WhatsApp : numéros expéditeurs, message de test, journal des envois.
app.use("/api", whatsappRoutes);
// SMS (Twilio) : administration, rappel de statut, vérification de numéro par code.
app.use("/api", smsRoutes);
// E-mail (SMTP / IMAP) : configuration, e-mail de test, journal, boîte de réception.
app.use("/api", emailRoutes);
// NB : le webhook Stripe (paiementWebhookRoutes) est déjà monté plus
// haut, avant express.json() — voir commentaire à cet endroit.

// ─── Gestion d'erreurs centralisée ─────────────────────────────
app.use((err, _req, res, _next) => {
  // Espace refusé à l'ouverture de session (ex. compte médecin non activé).
  if (err?.name === "ErreurEspace" && err.status) {
    return res.status(err.status).json({ message: err.message, code: err.code });
  }
  if (err instanceof ErreurHorsPerimetre) {
    return res.status(403).json({ message: err.message });
  }
  // Enregistrement absent… ou hors du périmètre pays de l'admin (filtré
  // par l'extension Prisma) : même réponse, on ne confirme rien.
  if (err?.code === "P2025") {
    return res.status(404).json({ message: "Élément introuvable." });
  }
  console.error("Erreur non gérée :", err);
  res.status(500).json({ message: "Erreur interne du serveur." });
});

// ─── Démarrage ────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`✅ Serveur démarré sur http://localhost:${PORT}`);
  // Phase 4 — après app.listen() : rien ne justifie de bloquer le
  // démarrage HTTP en attendant que le scheduler soit prêt.
  demarrerScheduler();
  // Contrôles de configuration des décaissements (journalisés, jamais bloquants).
  verifierConfigurationCampay();
  verifierDelaisLiberation();
});

// Métriques Prometheus sur un port interne séparé (jamais exposé via nginx).
if (process.env.METRICS_ACTIVES !== "false") demarrerServeurMetriques();