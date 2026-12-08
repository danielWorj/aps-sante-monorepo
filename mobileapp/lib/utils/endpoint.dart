class ApiRealEndpoints {
  ApiRealEndpoints._();

  /// URL de base de l'API. Surchargeable au lancement pour tester en
  /// local sans modifier le code :
  ///   flutter run --dart-define=API_BASE_URL=http://10.0.2.2:3000/api
  /// (10.0.2.2 = machine hôte vue depuis l'émulateur Android). Sans
  /// argument, on garde la production.
  static const String baseUrl = String.fromEnvironment(
    'API_BASE_URL',
    defaultValue: 'https://api.azasante.com/api',
    //defaultValue: 'http://10.0.2.2:3000/api', // en local

  );
  static const String meetbaseUrl = 'https://meet.azasante.com';

  /// Site web public (pages CGU / confidentialité ouvertes dans le
  /// navigateur). Surchargeable : --dart-define=SITE_WEB_URL=http://10.0.2.2:5173
  static const String siteWebUrl = String.fromEnvironment(
    'SITE_WEB_URL',
    defaultValue: 'https://azasante.com',
  );

  // ─── Authentification (module transverse "authentification") ────
  // Voir authentification.routes.js / authentification.controller.js.
  //   - register, login, refresh                : publiques.
  //   - changer-mot-de-passe-initial             : publique au sens
  //     où elle ne passe pas par `authentifier`, mais verrouillée par
  //     `exigerTokenChangementMotDePasse` (token restreint renvoyé par
  //     /login en Authorization: Bearer, PAS un access token normal).
  //   - logout, me                               : authentifié (tout
  //     rôle).
  //   - comptes                                  : authentifié,
  //     réservé à admin/superadmin (matrice fine appliquée côté
  //     contrôleur, cf. ROLES_CREABLES_PAR).
  //   - bootstrap-superadmin                     : publique mais
  //     verrouillée par l'en-tête `X-Setup-Token` (PAS Authorization),
  //     et désactivée dès qu'un superadmin existe déjà. Voir
  //     AmorcageSuperAdminPayload.toHeaders() côté modèles.
  //   - Le refresh token n'apparaît jamais dans un payload/endpoint
  //     ici : il voyage uniquement via un cookie httpOnly posé par le
  //     serveur (voir authentification_repository.dart pour les
  //     prérequis côté client HTTP).
  static const String inscription = '${baseUrl}/auth/register';
  // Compte patient express (prénom, nom, numéro, PIN) : ouvre la session.
  static const String inscriptionExpress = '${baseUrl}/auth/register-express';
  static const String connexion = '${baseUrl}/auth/login';
  static const String changementMotDePasseInitial =
      '${baseUrl}/auth/changer-mot-de-passe-initial';
  static const String rafraichissement = '${baseUrl}/auth/refresh';
  static const String deconnexion = '${baseUrl}/auth/logout';
  // Connexion numéro + code PIN, code PIN, espaces du compte.
  static const String connexionPin = '${baseUrl}/auth/login-pin';
  static const String changementPinInitial = '${baseUrl}/auth/changer-pin-initial';
  static const String pin = '${baseUrl}/auth/pin';
  static const String espacesCompte = '${baseUrl}/auth/espaces';
  static const String choisirEspaceCompte = '${baseUrl}/auth/espaces/choisir';
  static const String verifierPin = '${baseUrl}/auth/pin/verifier';
  static const String reinitialiserPin = '${baseUrl}/auth/pin/reinitialiser';
  static const String configurationConnexion = '${baseUrl}/auth/configuration-connexion';
  static const String envoyerCodeTelephone = '${baseUrl}/verification-telephone/envoyer';
  static const String verifierCodeTelephone = '${baseUrl}/verification-telephone/verifier';
  // Connexion web validée depuis l'application.
  static const String demandesConnexionWeb = '${baseUrl}/auth/connexion-application/demandes';
  static String repondreDemandeConnexionWeb(String id) => '${baseUrl}/auth/connexion-application/demandes/$id/repondre';
  static String sonderConnexionApplication(String id) => '${baseUrl}/auth/connexion-application/$id/statut';
  // Vérification WhatsApp inversée (l'utilisateur envoie le code).
  static const String statutVerificationInverse = '${baseUrl}/verification-telephone/statut';
  // Nouvel appareil (token restreint « validation_appareil »).
  static const String validationAppareilApplication = '${baseUrl}/auth/appareil/application';
  static const String validationAppareilWhatsapp = '${baseUrl}/auth/appareil/whatsapp';
  static const String validationAppareil = '${baseUrl}/auth/appareil/valider';
  static const String profilCourant = '${baseUrl}/auth/me';
  static const String comptes = '${baseUrl}/auth/comptes';
  static const String amorcageSuperAdmin =
      '${baseUrl}/auth/bootstrap-superadmin';

  // ─── Médecins (fiche Annuaire) ─────────────────────────────────────
  static const String medecins = '${baseUrl}/medecins';
  static String medecin(String id) => '${baseUrl}/medecins/$id';
  static const String monProfilMedecin = '${baseUrl}/medecins/mon-profil';
  static String publierMedecin(String id) => '${baseUrl}/medecins/$id/publier';
  static String suspendreMedecin(String id) =>
      '${baseUrl}/medecins/$id/suspendre';
  static String reactiverMedecin(String id) =>
      '${baseUrl}/medecins/$id/reactiver';
  static const String verifierOrdreMedecin =
      '${baseUrl}/medecins/verifier-ordre';

  // ─── Spécialités médicales (référentiel) ───────────────────────────
  static const String specialites = '${baseUrl}/specialites';
  static String specialite(String id) => '${baseUrl}/specialites/$id';

  // ─── Centres de santé (module "annuaire — centre de santé") ──────
  // Voir centreSante.routes.js :
  //   - GET liste/détail : publiques, pas de jeton requis.
  //   - POST création    : authentifié (tout rôle), multipart,
  //                        3 fichiers requis (image_structure,
  //                        piece_identite, document_agrement).
  //   - PUT modification : authentifié (tout rôle), multipart,
  //                        fichiers optionnels.
  //   - DELETE suppression : authentifié + superadmin uniquement.
  static const String centresSante = '${baseUrl}/centres-sante';
  static String centreSante(String id) => '${baseUrl}/centres-sante/$id';

  // ─── Assurance (module "annuaire — assurance") ────────────────────
  // Voir assurance.routes.js :
  //   - services-assurance : GET publique ; POST/PUT authentifié (tout
  //     rôle), multipart (1 fichier "image_assurance" obligatoire à la
  //     création, optionnel en modification) ; DELETE superadmin.
  //   - mises-en-relation-assurance : POST authentifié (tout rôle) ;
  //     GET/DELETE réservés à l'agent du service concerné ou à un admin.
  //   - activites / options-activite / agences : GET publique ; écriture
  //     réservée à l'agent du service_assurance concerné ou à un admin.
  static const String servicesAssurance = '${baseUrl}/services-assurance';
  static String serviceAssurance(String id) =>
      '${baseUrl}/services-assurance/$id';

  static const String misesEnRelationAssurance =
      '${baseUrl}/mises-en-relation-assurance';
  static String miseEnRelationAssurance(String id) =>
      '${baseUrl}/mises-en-relation-assurance/$id';

  static const String activites = '${baseUrl}/activites';
  static String activite(String id) => '${baseUrl}/activites/$id';

  static const String optionsActivite = '${baseUrl}/options-activite';
  static String optionActivite(String id) =>
      '${baseUrl}/options-activite/$id';

  static const String agences = '${baseUrl}/agences';
  static String agence(String id) => '${baseUrl}/agences/$id';

  // ─── Portail assurance (agent de la fiche) ───────────────────────
  // Voir portailAssurance.routes.js et abonnementAssurance.routes.js.
  static const String monServiceAssurance = '${baseUrl}/services-assurance/mon-service';
  static String gestionServiceAssurance(String id) => '${baseUrl}/services-assurance/$id/gestion';
  static String tableauDeBordAssurance(String id) => '${baseUrl}/services-assurance/$id/tableau-de-bord';
  static String mediasAssurance(String id) => '${baseUrl}/services-assurance/$id/medias';
  static String mediasAssuranceGestion(String id) => '${baseUrl}/services-assurance/$id/medias/gestion';
  static String ordreMediasAssurance(String id) => '${baseUrl}/services-assurance/$id/medias/ordre';
  static String mediaAssurance(String id) => '${baseUrl}/medias-assurance/$id';
  static const String offresAbonnementAssurance = '${baseUrl}/abonnements-assurance/offres';
  static const String abonnementsAssurance = '${baseUrl}/abonnements-assurance';
  static String paiementAbonnementAssurance(String id) => '${baseUrl}/abonnements-assurance/$id/paiement';
  static String campayAbonnementAssurance(String id) => '${baseUrl}/abonnements-assurance/$id/paiement-campay';
  static String annulerPaiementAbonnementAssurance(String id) =>
      '${baseUrl}/abonnements-assurance/$id/paiement/annuler';
  static String virementAbonnementAssurance(String id) => '${baseUrl}/abonnements-assurance/$id/virement';

  // ─── Pharmacies (module "annuaire — pharmacie" + sous-module
  // "Gardes officielles") ────────────────────────────────────────────
  // Voir pharmacie.routes.js :
  //   - GET pharmacies / plannings-garde / gardes-pharmacie : PUBLIQUES,
  //     sans authentification (recherche d'une pharmacie ou d'une garde
  //     avant même la création d'un compte).
  //   - POST/PUT pharmacies : authentifié (tout rôle, patient inclus),
  //     multipart, 3 fichiers requis à la création (image_pharmacie,
  //     piece_identite, document_agrement) + champs de création du
  //     compte agent (fonction, agent_nom, agent_prenom, agent_email,
  //     agent_telephone) — voir creerPharmacie côté contrôleur.
  //   - DELETE pharmacies : authentifié + superadmin uniquement.
  //   - POST/PUT/DELETE plannings-garde et gardes-pharmacie : admin ou
  //     superadmin uniquement — planification réglementaire centralisée,
  //     jamais soumise par les pharmacies elles-mêmes.
  static const String pharmacies = '${baseUrl}/pharmacies';
  static String pharmacie(String id) => '${baseUrl}/pharmacies/$id';

  static const String planningsGarde = '${baseUrl}/plannings-garde';
  static String planningGarde(String id) => '${baseUrl}/plannings-garde/$id';

  static const String gardesPharmacie = '${baseUrl}/gardes-pharmacie';
  static String gardePharmacie(String id) =>
      '${baseUrl}/gardes-pharmacie/$id';

  // ─── Présence, publicité & boost commercial (module autonome) ────
  // Voir publicite.routes.js :
  //   - emplacements-publicitaires : GET publique ; POST/PUT
  //     authentifié (admin/superadmin) ; DELETE superadmin uniquement.
  //   - forfaits-publicitaires : GET publique ; POST/PUT authentifié
  //     (admin/superadmin) ; DELETE superadmin uniquement. Sous-route
  //     POST .../:id/lignes pour ajouter une ligne d'avantage.
  //   - lignes-forfait-publicitaire : préfixe DÉDIÉ (distinct de
  //     forfaits-publicitaires/:id) — PUT/DELETE authentifié
  //     (admin/superadmin).
  //   - publicites : GET publique (authentification optionnelle,
  //     filtrage de visibilité côté backend) ; POST authentifié (tout
  //     rôle), multipart avec fichier "visuel" obligatoire ; PUT
  //     authentifié, multipart avec "visuel" optionnel (auteur tant
  //     que "en_attente", ou admin/superadmin pour statut_moderation) ;
  //     DELETE auteur ou admin/superadmin.
  static const String emplacementsPublicitaires =
      '${baseUrl}/emplacements-publicitaires';
  static String emplacementPublicitaire(String id) =>
      '${baseUrl}/emplacements-publicitaires/$id';

  static const String forfaitsPublicitaires =
      '${baseUrl}/forfaits-publicitaires';
  static String forfaitPublicitaire(String id) =>
      '${baseUrl}/forfaits-publicitaires/$id';
  static String ajouterLigneForfaitPublicitaire(String forfaitId) =>
      '${baseUrl}/forfaits-publicitaires/$forfaitId/lignes';

  static const String lignesForfaitPublicitaire =
      '${baseUrl}/lignes-forfait-publicitaire';
  static String ligneForfaitPublicitaire(String ligneId) =>
      '${baseUrl}/lignes-forfait-publicitaire/$ligneId';

  static const String publicites = '${baseUrl}/publicites';
  static String publicite(String id) => '${baseUrl}/publicites/$id';
  // Route dédiée par code d'emplacement (ex. "PAGE_ACCUEIL") : déclarée
  // côté backend AVANT /publicites/:id pour éviter que "par-page" ne
  // soit capturé comme un :id — voir publicite.routes.js.
  static String publicitesParCodePage(String code) =>
      '${baseUrl}/publicites/par-page/$code';

  // ─── Annonces (publiées par APS Santé, route publique) ───────────────
  static const String annonces = '${baseUrl}/annonces';

  // Mises à jour : dernière APK publiée depuis le back-office (route publique,
  // gestionapk.routes.js), avec sa version lue dans le manifeste.
  static const String apkActive = '${baseUrl}/apks/active';

  // ─── Patients (fiche patient — module transverse "Gestion des
  // médecins") ────────────────────────────────────────────────────────
  // Voir patient.routes.js : contrairement à /medecins (annuaire
  // public), TOUTES les routes ci-dessous exigent déjà "authentifier"
  // côté backend — jamais de route publique ici. L'autorisation fine
  // (patient concerné / médecin ayant un rendez-vous avec lui /
  // admin-superadmin) est vérifiée côté serveur, voir
  // patient_repository.dart.
  // ⚠️ "/patients/mon-profil" est déclarée AVANT "/patients/:id" côté
  // backend pour éviter que "mon-profil" ne soit capturé comme :id
  // (même piège que /medecins/mon-profil).
  static const String monProfilPatient = '${baseUrl}/patients/mon-profil';
  static String patient(String id) => '${baseUrl}/patients/$id';
  static String rendezVousPatient(String id) =>
      '${baseUrl}/patients/$id/rendez-vous';

  // ─── Rendez-vous (module transverse "Gestion des médecins") ──────
  // Voir rendezVous.controller.js / medecin.routes.js : toutes les
  // routes exigent déjà "authentifier" côté backend — aucune n'est
  // publique. Suppression physique réservée à admin/superadmin.
  static const String rendezVous = '${baseUrl}/rendez-vous';
  static String unRendezVous(String id) => '${baseUrl}/rendez-vous/$id';
  static String statutRendezVous(String id) =>
      '${baseUrl}/rendez-vous/$id/statut';

  // Fin de consultation physique : le médecin saisit le code de
  // consultation (secret du patient). POST { code } — voir
  // terminerRendezVous (rendezVous.controller.js).
  static String terminerRendezVous(String id) =>
      '${baseUrl}/rendez-vous/$id/terminer';

  // RDV physique payé : le médecin l'accepte en saisissant le lieu (ou change
  // le lieu). POST { lieu } — voir accepterRendezVous (rendezVous.controller.js).
  static String accepterRendezVous(String id) =>
      '${baseUrl}/rendez-vous/$id/accepter';

  // RDV payé pas encore commencé : le médecin en change le type.
  // POST { type_rdv } — voir changerTypeRendezVous (rendezVous.controller.js).
  static String changerTypeRendezVous(String id) =>
      '${baseUrl}/rendez-vous/$id/type';

  // ─── Politique de fonds v2 : reprogrammation « deux absents » ─────
  // Voir reprogrammation.controller.js : authentifié, réservé aux deux
  // parties du rendez-vous (un admin n'est pas une partie), statut
  // `a_reprogrammer` uniquement.
  //   - proposer  POST { nouvelle_date }          → { message, rendez_vous,
  //       echeance_reprogrammation }
  //   - accepter  POST { nouvelle_date_proposee } → { message, rendez_vous } ;
  //       409 si la proposition a changé depuis l'affichage.
  // Le `rendez_vous` renvoyé n'a PAS `qr_token_secret`.
  static String proposerReprogrammation(String rdvId) =>
      '${baseUrl}/rendez-vous/$rdvId/reprogrammation/proposer';
  static String accepterReprogrammation(String rdvId) =>
      '${baseUrl}/rendez-vous/$rdvId/reprogrammation/accepter';

  // ─── Paiement Stripe (PaymentSheet natif) ────────────────────────
  // Voir paiement.routes.js / paiement.controller.js : authentifié,
  // patient propriétaire du rendez-vous uniquement.
  //   - POST : crée le PaymentIntent → { client_secret, publishable_key }
  //   - GET  : statut du paiement    → { statut_rdv, paiement | null }
  // Le RDV n'est confirmé que par le webhook Stripe : le GET est la
  // seule façon fiable de savoir si le paiement a été pris en compte.
  static String paiementRdvNatif(String rdvId) =>
      '${baseUrl}/paiement/rendez-vous/$rdvId/paiement-natif';
  static String statutPaiementRdv(String rdvId) =>
      '${baseUrl}/paiement/rendez-vous/$rdvId/paiement';

  // Devis avant paiement (politique de fonds v2) : GET, authentifié,
  // `?agregateur=stripe|campay` (400 sinon) → { agregateur, devise,
  // honoraires, frais_envoi, commission_patient, total,
  // remboursement_estime, remboursement_indicatif }. total = honoraires
  // + frais d'envoi + commission APS patient (CP). 409 : rendez-vous non
  // payable ou déjà payé ; 503 : barème absent (message serveur à
  // afficher). Le même contrôle de barème s'applique à /paiement-natif
  // et à CamPay.
  static String devisPaiementRdv(String rdvId) =>
      '${baseUrl}/paiement/rendez-vous/$rdvId/devis';

  // Facture récapitulative (JSON uniquement : aucun PDF côté serveur, le
  // PDF est généré dans l'app). Voir facture.controller.js : authentifié.
  //   - RDV payé     : facture du paiement abouti (`agregateur` ignoré).
  //   - RDV non payé : aperçu AVANT paiement, `?agregateur=stripe|campay`
  //       obligatoire (400 sinon), réservé au patient propriétaire.
  //   - 409 `RDV_NON_PAYE` pour un médecin sur un RDV non payé ; 503 :
  //       barème absent (message serveur à afficher).
  // Le serveur ne renvoie jamais CM au patient (D7) ; le médecin ne reçoit
  // que la consultation (H).
  static String facturePaiementRdv(String rdvId, {String? agregateur}) {
    final base = '${baseUrl}/paiement/rendez-vous/$rdvId/facture';
    if (agregateur == null || agregateur.isEmpty) return base;
    return '$base?agregateur=${Uri.encodeQueryComponent(agregateur)}';
  }

  // ─── Paiement Mobile Money (CamPay) ───────────────────────────────
  // Voir paiementCampay.controller.js : authentifié, patient propriétaire.
  //   - POST { numero } : envoie la demande de validation au téléphone
  //       201 → { reference, ussd_code, operateur }
  //       200 → { …, deja_initie: true }  (tentative < 2 min, même numéro)
  //       202 → { …, incertain: true }    (issue incertaine, ne PAS rejouer)
  // La confirmation se lit toujours via [statutPaiementRdv] (GET).
  static String paiementRdvCampay(String rdvId) =>
      '${baseUrl}/paiement/rendez-vous/$rdvId/paiement-campay';

  // ─── Retraits des honoraires du médecin (CamPay withdraw) ─────────
  // Voir retrait.controller.js : authentifié, médecin propriétaire.
  //   - GET  → { solde, retraits: [...], mobile_moneys: [...], limites }
  //   - POST { mobile_money_id, montant } → 201, demande créée (montant réservé,
  //       en attente de validation admin). 409 : solde insuffisant ou demande déjà en cours.
  // Le numéro de destination vient TOUJOURS d'une fiche Mobile Money du médecin.
  static String retraitsMedecin(String medecinId) =>
      '${baseUrl}/medecins/$medecinId/retraits';

  // ─── Portefeuille médecin (grand-livre, politique de fonds v2) ────
  // Voir portefeuille.controller.js : authentifié, médecin propriétaire
  // ou admin. GET → { medecin_id, solde, mouvements (50 max),
  // amendes_en_attente }. /retraits ne renvoie NI mouvements NI amendes :
  // second appel nécessaire, avec un échec isolé du premier.
  static String portefeuilleMedecin(String medecinId) =>
      '${baseUrl}/medecins/$medecinId/portefeuille';

  // ─── Agenda médecin ───────────────────────────────────────────────
  // Voir agenda.controller.js :
  //   - GET public → { creneaux, fuseau_horaire }. Filtres :
  //     ?date_debut&date_fin&statut&libres=true (créneaux réservables).
  //     Chaque créneau porte `debut` / `fin` (instants réels, ISO).
  static String agendaMedecin(String medecinId) =>
      '${baseUrl}/medecins/$medecinId/agenda';

  //   - GET public → { horaires } : référentiel des tranches de 30 min.
  static String get horaires => '${baseUrl}/horaires';

  //   - GET public → { disponibilites } : gabarit hebdomadaire ;
  //     PUT (médecin propriétaire) { disponibilites: [{ jour_semaine,
  //     horaire_id }] } remplace tout le gabarit et republie les créneaux.
  static String disponibilitesMedecin(String medecinId) =>
      '${baseUrl}/medecins/$medecinId/disponibilites';

  //   - PUT { statut: disponible|bloque } / DELETE (médecin propriétaire)
  //     sur un créneau précis.
  static String creneauAgenda(String creneauId) =>
      '${baseUrl}/creneaux-agenda/$creneauId';

  //   - PUT { horaire_ids } : tranches ouvertes pour UNE date (exception à
  //     la semaine type) ; DELETE : la date reprend la semaine type.
  static String agendaJour(String medecinId, String dateIso) =>
      '${baseUrl}/medecins/$medecinId/agenda/jours/$dateIso';

  // ─── Notifications in-app (politique de fonds v2) ─────────────────
  // Voir notification.controller.js : authentifié, toujours scopé à
  // l'utilisateur connecté.
  //   - GET   ?non_lues=true&limit=  → { notifications, non_lues }. Le
  //       filtre ne s'applique que si la valeur vaut exactement « true » ;
  //       `non_lues` est le compteur GLOBAL, filtre ou non.
  //   - PATCH /notifications/:id/lue → marque lue (idempotent, 404 sinon).
  //   - POST  /notifications/lues    → { message, nombre }.
  static const String notifications = '${baseUrl}/notifications';
  static String notificationLue(String id) =>
      '${baseUrl}/notifications/$id/lue';
  static const String notificationsToutesLues =
      '${baseUrl}/notifications/lues';
  // Push mobile : POST { jeton, plateforme } à la connexion (jeton FCM).
  static const String notificationsAppareils =
      '${baseUrl}/notifications/appareils';

  // ─── Réputation médecin (reputationMedecin.controller.js) ─────────
  //   Médecin : tableau de bord et avis publiés (+ réponse, signalement).
  //   Public  : avis d'une fiche, engagements des visiteurs.
  //   Patient : consultations à noter, dépôt d'un avis (POST /avis-medecin).
  static const String tableauDeBordMedecin =
      '${baseUrl}/medecins/mon-espace/tableau-de-bord';
  static const String mesAvisMedecin = '${baseUrl}/medecins/mon-espace/avis';
  static String avisPublicsMedecin(String medecinId) =>
      '${baseUrl}/medecins/$medecinId/avis';
  static String engagementsMedecin(String medecinId) =>
      '${baseUrl}/medecins/$medecinId/engagements';
  static String reponseAvisMedecin(String avisId) =>
      '${baseUrl}/avis-medecin/$avisId/reponse';
  static String signalerAvisMedecin(String avisId) =>
      '${baseUrl}/avis-medecin/$avisId/signaler';
  static const String avisMedecin = '${baseUrl}/avis-medecin';
  static const String consultationsANoter = '${baseUrl}/avis-medecin/a-donner';

  // ─── RDV aléatoire (RDV sur offre) ─────────────────────────────────
  // Voir offreRdv.routes.js : toutes authentifiées, rôle vérifié par profil.
  //   Patient : POST /offres-rdv, GET /offres-rdv/mes-offres,
  //             POST /offres-rdv/:id/annuler,
  //             POST /offres-rdv/:id/reponses/:reponseId/valider.
  //   Médecin : GET /offres-rdv/medecin?vue=ouvertes|mes_reponses,
  //             POST | DELETE /offres-rdv/:id/reponse.
  static const String offresRdv = '${baseUrl}/offres-rdv';
  static const String mesOffresRdv = '${baseUrl}/offres-rdv/mes-offres';
  static const String offresRdvMedecin = '${baseUrl}/offres-rdv/medecin';
  // Demande directe à un médecin sans créneau libre (accepte / refuse sous
  // 24 h) ; après refus, le patient la diffuse aux autres médecins.
  static const String demandeDirecteRdv = '${baseUrl}/offres-rdv/directe';
  static String accepterDemandeDirecte(String offreId) => '${baseUrl}/offres-rdv/$offreId/accepter';
  static String refuserDemandeDirecte(String offreId) => '${baseUrl}/offres-rdv/$offreId/refuser';
  static String diffuserDemandeRdv(String offreId) => '${baseUrl}/offres-rdv/$offreId/diffuser';
  // Téléconsultation possible seulement après un RDV physique effectué avec ce médecin.
  static String teleconsultationPossible(String medecinId) =>
      '${baseUrl}/medecins/$medecinId/teleconsultation-possible';
  static String annulerOffreRdv(String offreId) =>
      '${baseUrl}/offres-rdv/$offreId/annuler';
  static String validerReponseOffreRdv(String offreId, String reponseId) =>
      '${baseUrl}/offres-rdv/$offreId/reponses/$reponseId/valider';
  static String reponseOffreRdv(String offreId) =>
      '${baseUrl}/offres-rdv/$offreId/reponse';

  // ─── Ordonnances (module transverse "Gestion des médecins") ──────
  // Voir rendezVous.controller.js / medecin.routes.js : toutes
  // authentifiées. Création réservée au médecin du rendez-vous
  // concerné ; suppression réservée à admin/superadmin.
  static const String ordonnances = '${baseUrl}/ordonnances';
  static String uneOrdonnance(String id) => '${baseUrl}/ordonnances/$id';

  // ─── Visio (téléconsultation Jitsi) ────────────────────────────────
  // Voir visio.routes.js / visio.controller.js : authentifié, réservé
  // au médecin ou au patient du rendez-vous concerné.
  static const String visioToken = '${baseUrl}/visio/token';
  // Fin d'appel : POST (le médecin clôt la consultation) / GET (bilan seul).
  static String visioCloture(String rdvId) => '${baseUrl}/visio/$rdvId/cloture';
  static String visioPresence(String rdvId) => '${baseUrl}/visio/$rdvId/presence';
  // Patient : visio que son médecin vient de lancer (appel entrant).
  static const String visioAppelEntrant = '${baseUrl}/visio/appel-entrant';
  static String visioRefus(String rdvId) => '${baseUrl}/visio/$rdvId/refus';

  // ─── Consultation urgente ──────────────────────────────────────────
  // Voir consultationUrgente.routes.js : médecins libres et envoi ouverts
  // aux visiteurs (compte créé sans PIN), suivi réservé au patient.
  static const String consultationsUrgentes = '${baseUrl}/consultations-urgentes';
  static const String consultationsUrgentesMedecins = '${baseUrl}/consultations-urgentes/medecins';
  static const String mesConsultationsUrgentes = '${baseUrl}/consultations-urgentes/mes-urgences';
  static String refuserPropositionUrgence(String urgenceId) =>
      '${baseUrl}/consultations-urgentes/$urgenceId/refuser-proposition';
}