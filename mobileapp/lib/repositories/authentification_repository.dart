// lib/repositories/authentification_repository.dart
//
// Repository du module "authentification".
// Construit les appels API, effectue le mapping JSON <-> modèles
// (authentification_models.dart) et normalise les erreurs en
// [ErreurAuthentification].
//
// Version "simple" : comme [MedecinRepository] et [PharmacieRepository]
// (voir leurs en-têtes), ce repository parle DIRECTEMENT en HTTP via
// le package `http`, sans passer par ApiClient (voir api_client.dart)
// ni par ApiEndpoints. Toutes les routes viennent de ApiRealEndpoints
// (endpoint.dart).
//
// ─────────────────────────────────────────────────────────────────
// ⚠️ DISPOSITION RÉELLE DU BACKEND — refresh token en cookie httpOnly
// ─────────────────────────────────────────────────────────────────
// Le backend (authentification.controller.js) ne renvoie JAMAIS le
// refresh token dans le corps JSON : il est posé par le serveur via
// `res.cookie(NOM_COOKIE_REFRESH_TOKEN, ..., { httpOnly: true, ... })`
// sur /login, /changer-mot-de-passe-initial et /refresh, et effacé via
// `res.clearCookie(...)` sur /logout. Conséquences pour ce repository :
//
//  1. Ce fichier ne lit, ne stocke ni ne transmet JAMAIS de refresh
//     token explicitement : c'est physiquement impossible (httpOnly =
//     invisible pour le JS/Dart, y compris côté web) et ce serait de
//     toute façon une régression de sécurité de tenter de le faire.
//     Seul le navigateur / moteur HTTP porte ce cookie.
//
//  2. Pour que /refresh et /logout fonctionnent, le [http.Client]
//     éventuellement injecté au constructeur DOIT persister et
//     renvoyer les cookies entre deux requêtes vers le même hôte :
//       - Flutter Web : `package:http`'s `BrowserClient` doit être
//         utilisé avec `withCredentials = true` si l'API est sur une
//         autre origine que le front (cross-site), sinon les cookies
//         same-origin partent déjà automatiquement.
//       - Mobile/Desktop (dart:io) : `http.Client()` standard NE
//         PERSISTE PAS les cookies d'un appel à l'autre. Il faut
//         l'envelopper avec un pot de cookies, p.ex.
//         `package:cookie_jar` + `package:http/io_client.dart`, et
//         injecter ce client au constructeur de ce repository (il est
//         alors réutilisé pour TOUS les appels — voir [_client]).
//     Sans cela, /refresh renverra systématiquement 400
//     ("refresh_token requis.") car le cookie n'aura jamais quitté le
//     serveur d'origine.
//
//  3. L'access token, lui, n'est PAS httpOnly : il revient dans le
//     JSON (`access_token`) et doit être conservé par la couche
//     supérieure (ex: AuthController/provider de session), typiquement
//     en mémoire + un stockage sécurisé (flutter_secure_storage) pour
//     survivre à un redémarrage — jamais dans du SharedPreferences en
//     clair. Ce repository reste volontairement STATELESS vis-à-vis de
//     la session : chaque appel authentifié reçoit son token en
//     paramètre.
//
//  4. Rotation : chaque /refresh RÉVOQUE l'ancien refresh token et en
//     repose un nouveau dans le même cookie. Il ne faut donc jamais
//     appeler /refresh deux fois en parallèle avec la même session
//     (l'un des deux appels échouera avec 401 "Refresh token
//     invalide.") — voir [executerAvecRafraichissement] plus bas qui
//     sérialise ce cas.
// ─────────────────────────────────────────────────────────────────

import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;

import '../models/authentification_models.dart';
import '../utils/endpoint.dart';
import '../utils/identifiant_appareil.dart';

/// Erreur levée quand une requête HTTP échoue (statut hors 2xx) ou
/// quand un appel est mal formé côté client. Remplace l'ApiException
/// de api_client.dart pour ce repository, qui ne dépend plus de ce
/// fichier — même patron que dans medecin_repository.dart /
/// pharmacie_repository.dart.
class ApiException implements Exception {
  final String message;
  final int? statusCode;

  /// Code métier renvoyé par le serveur (`code` du corps JSON), ou null.
  final String? code;

  const ApiException(this.message, {this.statusCode, this.code});

  /// Vrai si l'échec vient d'une absence/expiration d'authentification.
  bool get estNonAutorise => statusCode == 401 || statusCode == 403;

  @override
  String toString() => message;
}

/// Repository du composant authentification. Ne détient aucun état de
/// session (voir note en tête de fichier) : uniquement le transport
/// HTTP + le mapping JSON <-> modèles + la normalisation des erreurs.
class AuthentificationRepository {
  static const Duration _timeout = Duration(seconds: 15);

  /// Client HTTP RÉUTILISÉ pour tous les appels de ce repository (au
  /// contraire de MedecinRepository/PharmacieRepository, qui rappellent
  /// les fonctions de package `http.get()`/`http.post()` à chaque
  /// requête) : c'est indispensable ici pour que le cookie httpOnly du
  /// refresh token puisse être conservé d'un appel à l'autre — voir la
  /// note en tête de fichier. Injecter un client basé sur un
  /// `cookie_jar` persistant au constructeur pour du mobile/desktop.
  final http.Client _client;

  AuthentificationRepository([http.Client? client])
      : _client = client ?? http.Client();

  /* ===================================================================
   * Aides HTTP internes
   * =================================================================== */

  Map<String, String> _entetes({
    String? token,
    bool avecJson = true,
    Map<String, String>? entetesSupplementaires,
  }) {
    // X-Client-App : le serveur accorde à l'application mobile une session
    // longue (6 mois glissants, voir token.utils.js) au lieu de 30 jours.
    // X-Appareil-Id : appareil de confiance (un appareil inconnu doit être confirmé).
    final entetes = <String, String>{'Accept': 'application/json', 'X-Client-App': 'mobile', ...IdentifiantAppareil.entete};
    if (avecJson) entetes['Content-Type'] = 'application/json';
    if (token != null && token.isNotEmpty) {
      entetes['Authorization'] = 'Bearer $token';
    }
    if (entetesSupplementaires != null) entetes.addAll(entetesSupplementaires);
    return entetes;
  }

  /// Décode le corps de la réponse et lève [ApiException] si le
  /// statut n'est pas un succès (2xx).
  dynamic _decoder(http.Response reponse) {
    dynamic corps;
    try {
      corps = reponse.body.isNotEmpty ? jsonDecode(reponse.body) : null;
    } on FormatException {
      corps = null;
    }

    if (reponse.statusCode >= 200 && reponse.statusCode < 300) {
      return corps;
    }

    final message = (corps is Map && corps['message'] is String)
        ? corps['message'] as String
        : 'Erreur ${reponse.statusCode} lors de l\'appel à l\'API.';
    final code = (corps is Map && corps['code'] is String) ? corps['code'] as String : null;
    throw ApiException(message, statusCode: reponse.statusCode, code: code);
  }

  Future<dynamic> _get(String url, {String? token}) async {
    final reponse = await _client
        .get(Uri.parse(url), headers: _entetes(token: token, avecJson: false))
        .timeout(_timeout);
    return _decoder(reponse);
  }

  Future<dynamic> _post(
      String url, {
        Map<String, dynamic>? body,
        String? token,
        Map<String, String>? entetesSupplementaires,
      }) async {
    final reponse = await _client
        .post(
      Uri.parse(url),
      headers: _entetes(
        token: token,
        entetesSupplementaires: entetesSupplementaires,
      ),
      body: jsonEncode(body ?? const {}),
    )
        .timeout(_timeout);
    return _decoder(reponse);
  }

  /* ===================================================================
   * Authentification
   * =================================================================== */

  // ───────────────────────────────────────────────────────────────
  // POST /auth/register — inscription publique (rôle "patient"
  // forcé côté serveur quoi qu'on envoie).
  // ───────────────────────────────────────────────────────────────
  Future<InscriptionResultat> inscrire(InscriptionPayload payload) {
    return _executer(() async {
      final json = await _post(
        ApiRealEndpoints.inscription,
        body: payload.toJson(),
      );
      return InscriptionResultat.fromJson(_carte(json));
    });
  }

  // ───────────────────────────────────────────────────────────────
  // POST /auth/register-express — compte patient réduit à l'essentiel
  // (prénom, nom, numéro, PIN à 6 chiffres, CGU). Ouvre la session : la
  // réponse porte access_token + utilisateur, le refresh token arrive en
  // cookie. À appeler via SessionController.appelOuvrantSession, qui
  // fournit le client à cookies persistants ([client]).
  // ───────────────────────────────────────────────────────────────
  Future<Map<String, dynamic>> inscrirePatientExpress({
    required http.Client client,
    required String prenom,
    required String nom,
    required String telephone,
    required String paysId,
    required String pin,
    String? preuveTelephone,
  }) {
    return _executer(() async {
      final reponse = await client
          .post(
            Uri.parse(ApiRealEndpoints.inscriptionExpress),
            headers: _entetes(),
            body: jsonEncode({
              'prenom': prenom,
              'nom': nom,
              'telephone': telephone,
              'pays_id': paysId,
              'pin': pin,
              'accepte_cgu': true,
              if (preuveTelephone != null) 'preuve_telephone': preuveTelephone,
            }),
          )
          .timeout(_timeout);
      return _carte(_decoder(reponse));
    });
  }

  // ───────────────────────────────────────────────────────────────
  // POST /auth/login
  // Le refresh token (si émis) part dans le cookie httpOnly, hors de
  // portée de ce repository — voir [ConnexionResultat.sessionOuverte]
  // pour distinguer session complète vs mot de passe temporaire.
  // ───────────────────────────────────────────────────────────────
  Future<ConnexionResultat> connecter(ConnexionPayload payload) {
    return _executer(() async {
      print("Lancement du login");
      final json = await _post(
        ApiRealEndpoints.connexion,
        body: payload.toJson(),
      );
      //print("Json : ${json}");
      return ConnexionResultat.fromJson(_carte(json));
    });
  }

  // ───────────────────────────────────────────────────────────────
  // POST /auth/login-pin — connexion numéro + code PIN. Même forme de
  // réponse que /login ; avec un PIN provisoire, `pinAChanger` est vrai
  // et seul `tokenChangementPin` est renvoyé (aucune session).
  // ───────────────────────────────────────────────────────────────
  Future<ConnexionResultat> connecterParPin(ConnexionPinPayload payload) {
    return _executer(() async {
      final json = await _post(ApiRealEndpoints.connexionPin, body: payload.toJson());
      return ConnexionResultat.fromJson(_carte(json));
    });
  }

  // POST /auth/changer-pin-initial — token restreint du PIN provisoire.
  // Ouvre la session (même forme que /login-pin réussi).
  Future<ConnexionResultat> changerPinInitial(String nouveauPin, {required String tokenChangementPin}) {
    return _executer(() async {
      final json = await _post(
        ApiRealEndpoints.changementPinInitial,
        body: {'nouveau_pin': nouveauPin},
        token: tokenChangementPin,
      );
      return ConnexionResultat.fromJson(_carte(json));
    });
  }

  // POST /auth/pin — choisir / changer son numéro de connexion et son PIN.
  Future<Utilisateur> definirPin({
    required String accessToken,
    String? telephone,
    String? paysIso2,
    required String pin,
    String? ancienPin,
    String? preuveTelephone,
  }) {
    return _executer(() async {
      final json = await _post(
        ApiRealEndpoints.pin,
        token: accessToken,
        body: {
          if (telephone != null) 'telephone': telephone,
          if (paysIso2 != null) 'pays_iso2': paysIso2,
          'pin': pin,
          if (ancienPin != null) 'ancien_pin': ancienPin,
          if (preuveTelephone != null) 'preuve_telephone': preuveTelephone,
        },
      );
      return Utilisateur.fromJson(_carte(_carte(json)['utilisateur']));
    });
  }

  // GET /auth/espaces — espaces du compte, le dernier utilisé en premier.
  Future<List<EspaceCompte>> listerEspaces({required String accessToken}) {
    return _executer(() async {
      final json = await _get(ApiRealEndpoints.espacesCompte, token: accessToken);
      return EspaceCompte.listeDepuisJson(_carte(json)['espaces']);
    });
  }

  // POST /auth/espaces/choisir — nouvelle session sur l'espace choisi
  // (rôle de cet espace). Espace professionnel : `pin` peut être exigé
  // (ErreurAuthentification.code == 'PIN_REQUIS').
  Future<ConnexionResultat> choisirEspace(String cle, {required String accessToken, String? pin}) {
    return _executer(() async {
      final json = await _post(
        ApiRealEndpoints.choisirEspaceCompte,
        token: accessToken,
        body: {'cle': cle, if (pin != null) 'pin': pin},
      );
      return ConnexionResultat.fromJson({'message': '', ..._carte(json)});
    });
  }

  // POST /auth/pin/verifier — jeton valable 5 min pour les actions sensibles.
  Future<String> verifierPin(String pin, {required String accessToken}) {
    return _executer(() async {
      final json = await _post(ApiRealEndpoints.verifierPin, token: accessToken, body: {'pin': pin});
      return _carte(json)['access_token'] as String;
    });
  }

  // GET /auth/configuration-connexion
  Future<ConfigurationConnexion> configurationConnexion() {
    return _executer(() async => ConfigurationConnexion.fromJson(_carte(await _get(ApiRealEndpoints.configurationConnexion))));
  }

  // POST /verification-telephone/envoyer — renvoie le message (« Code envoyé au … »).
  Future<String> envoyerCodeTelephone({required String telephone, String? paysIso2, required String objet, String canal = 'sms'}) {
    return _executer(() async {
      final json = await _post(ApiRealEndpoints.envoyerCodeTelephone, body: {
        'telephone': telephone, if (paysIso2 != null) 'pays_iso2': paysIso2, 'objet': objet, 'canal': canal,
      });
      return (_carte(json)['message'] as String?) ?? 'Code envoyé.';
    });
  }

  // POST /verification-telephone/verifier — renvoie la preuve à usage unique.
  Future<String> verifierCodeTelephone({required String telephone, String? paysIso2, required String objet, required String code}) {
    return _executer(() async {
      final json = await _post(ApiRealEndpoints.verifierCodeTelephone, body: {
        'telephone': telephone, if (paysIso2 != null) 'pays_iso2': paysIso2, 'objet': objet, 'code': code,
      });
      return _carte(json)['preuve'] as String;
    });
  }

  // POST /auth/pin/reinitialiser — code PIN oublié (numéro prouvé par code).
  Future<void> reinitialiserPin({required String telephone, String? paysIso2, required String preuve, required String nouveauPin}) {
    return _executer(() async {
      await _post(ApiRealEndpoints.reinitialiserPin, body: {
        'telephone': telephone, if (paysIso2 != null) 'pays_iso2': paysIso2,
        'preuve_telephone': preuve, 'nouveau_pin': nouveauPin,
      });
    });
  }

  // POST /verification-telephone/envoyer (canal whatsapp_inverse) : code à
  // ENVOYER par l'utilisateur sur WhatsApp (rien n'est envoyé par le serveur).
  Future<DemandeWhatsappInverse> demanderVerificationInverse({required String telephone, String? paysIso2, required String objet}) {
    return _executer(() async {
      final json = await _post(ApiRealEndpoints.envoyerCodeTelephone, body: {
        'telephone': telephone, if (paysIso2 != null) 'pays_iso2': paysIso2, 'objet': objet, 'canal': 'whatsapp_inverse',
      });
      return DemandeWhatsappInverse.fromJson(_carte(json));
    });
  }

  // POST /verification-telephone/statut — sondage de la vérification inversée.
  Future<StatutVerificationInverse> statutVerificationInverse(String verificationId) {
    return _executer(() async {
      final json = _carte(await _post(ApiRealEndpoints.statutVerificationInverse, body: {'verification_id': verificationId}));
      return StatutVerificationInverse('${json['statut']}', json['preuve'] as String?);
    });
  }

  // ─── Nouvel appareil (token restreint de la réponse « appareil_a_valider ») ───

  // POST /auth/appareil/application — confirmation depuis l'autre téléphone.
  Future<DemandeConfirmationApplication> demanderValidationApplication(String token) {
    return _executer(() async => DemandeConfirmationApplication.fromJson(
        _carte(await _post(ApiRealEndpoints.validationAppareilApplication, token: token))));
  }

  // POST /auth/appareil/whatsapp — code à envoyer depuis le WhatsApp du compte.
  Future<DemandeWhatsappInverse> demanderValidationWhatsapp(String token) {
    return _executer(() async => DemandeWhatsappInverse.fromJson(
        _carte(await _post(ApiRealEndpoints.validationAppareilWhatsapp, token: token))));
  }

  // POST /auth/appareil/valider — preuve WhatsApp : session ouverte.
  Future<ConnexionResultat> validerAppareil(String token, String preuve) {
    return _executer(() async => ConnexionResultat.fromJson(
        _carte(await _post(ApiRealEndpoints.validationAppareil, token: token, body: {'preuve_telephone': preuve}))));
  }

  // POST /auth/connexion-application/:id/statut — sondage : session une
  // fois confirmée (ConnexionResultat.sessionOuverte), sinon `statut`.
  Future<(String, ConnexionResultat?)> sonderConnexionApplication(String demandeId, String secret) {
    return _executer(() async {
      final json = _carte(await _post(ApiRealEndpoints.sonderConnexionApplication(demandeId), body: {'secret': secret}));
      if (json['access_token'] is String) return ('approuvee', ConnexionResultat.fromJson(json));
      return ('${json['statut']}', null);
    });
  }

  // GET /auth/connexion-application/demandes — connexions web à valider.
  Future<List<DemandeConnexionWeb>> demandesConnexionWeb({required String accessToken}) {
    return _executer(() async {
      final json = _carte(await _get(ApiRealEndpoints.demandesConnexionWeb, token: accessToken));
      return [for (final d in (json['demandes'] as List? ?? const [])) if (d is Map<String, dynamic>) DemandeConnexionWeb.fromJson(d)];
    });
  }

  // POST /auth/connexion-application/demandes/:id/repondre
  Future<void> repondreDemandeConnexionWeb(String demandeId, {required bool accepter, String? code, required String accessToken}) {
    return _executer(() async {
      await _post(ApiRealEndpoints.repondreDemandeConnexionWeb(demandeId), token: accessToken, body: {
        'accepter': accepter, if (code != null) 'code': code,
      });
    });
  }

  // ───────────────────────────────────────────────────────────────
  // POST /auth/changer-mot-de-passe-initial
  // Protégée par `exigerTokenChangementMotDePasse` (PAS par
  // `authentifier`) : le token à transmettre est le
  // `tokenChangementMotDePasse` renvoyé par connecter() lorsque
  // `motDePasseAChanger` est vrai — pas un access token classique.
  // ───────────────────────────────────────────────────────────────
  Future<ChangementMotDePasseInitialResultat> changerMotDePasseInitial(
      ChangementMotDePasseInitialPayload payload, {
        required String tokenChangementMotDePasse,
      }) {
    return _executer(() async {
      final json = await _post(
        ApiRealEndpoints.changementMotDePasseInitial,
        body: payload.toJson(),
        token: tokenChangementMotDePasse,
      );
      return ChangementMotDePasseInitialResultat.fromJson(_carte(json));
    });
  }

  // ───────────────────────────────────────────────────────────────
  // POST /auth/refresh
  // Aucun payload et aucun token Bearer à fournir : le refresh token
  // voyage uniquement via le cookie httpOnly (voir note en tête de
  // fichier sur les prérequis du client HTTP sous-jacent). Le nouveau
  // refresh token est reposé dans le même cookie côté serveur ; seul
  // le nouvel access token revient ici.
  // ───────────────────────────────────────────────────────────────
  Future<RafraichissementResultat> rafraichirToken() {
    return _executer(() async {
      final json = await _post(ApiRealEndpoints.rafraichissement);
      return RafraichissementResultat.fromJson(_carte(json));
    });
  }

  // ───────────────────────────────────────────────────────────────
  // POST /auth/logout
  // Authentifiée : nécessite l'access token courant (pour mettre son
  // jti en denylist). Révoque aussi le refresh token porté par le
  // cookie et demande son effacement — géré côté serveur via
  // `res.clearCookie`, rien à faire ici pour ça.
  // ───────────────────────────────────────────────────────────────
  Future<MessageResultat> deconnecter({required String accessToken}) {
    return _executer(() async {
      final json = await _post(
        ApiRealEndpoints.deconnexion,
        token: accessToken,
      );
      return MessageResultat.fromJson(_carte(json));
    });
  }

  // ───────────────────────────────────────────────────────────────
  // GET /auth/me
  // ───────────────────────────────────────────────────────────────
  Future<ProfilResultat> profil({required String accessToken}) {
    return _executer(() async {
      final json = await _get(
        ApiRealEndpoints.profilCourant,
        token: accessToken,
      );
      return ProfilResultat.fromJson(_carte(json));
    });
  }

  // ───────────────────────────────────────────────────────────────
  // POST /auth/comptes
  // Réservée à un appelant authentifié admin/superadmin. La matrice
  // fine des rôles créables (ROLES_CREABLES_PAR côté serveur) n'est
  // pas dupliquée ici : seule la validation locale des champs requis
  // pour un rôle agent_xxx ([CreerCompteAdministrePayload.valide]) est
  // vérifiée avant l'appel réseau, pour échouer vite sans round-trip
  // inutile. Le serveur reste la source de vérité pour l'autorisation
  // (peut renvoyer 403 même si `valide` est vrai).
  // ───────────────────────────────────────────────────────────────
  Future<InscriptionResultat> creerCompteAdministre(
      CreerCompteAdministrePayload payload, {
        required String accessToken,
      }) {
    if (!payload.valide) {
      throw const ErreurAuthentification(
        codeHttp: 422,
        message:
        'reference_id et fonction sont requis pour créer un compte agent_xxx.',
      );
    }
    return _executer(() async {
      final json = await _post(
        ApiRealEndpoints.comptes,
        body: payload.toJson(),
        token: accessToken,
      );
      return InscriptionResultat.fromJson(_carte(json));
    });
  }

  // ───────────────────────────────────────────────────────────────
  // POST /auth/bootstrap-superadmin
  // Route publique mais verrouillée par l'en-tête `X-Setup-Token`
  // ([AmorcageSuperAdminPayload.toHeaders]) — pas un Authorization
  // Bearer. Comme ce repository parle HTTP directement (plus besoin
  // du détour par un appel dédié imposé par ApiClient), l'en-tête
  // supplémentaire est simplement injecté dans [_post]. Se désactive
  // d'elle-même côté serveur dès qu'un superadmin existe déjà (403) :
  // à n'utiliser qu'à l'amorçage d'un environnement, jamais depuis un
  // écran exposé aux utilisateurs finaux.
  // ───────────────────────────────────────────────────────────────
  Future<InscriptionResultat> amorcerSuperAdmin(
      AmorcageSuperAdminPayload payload,
      ) {
    return _executer(() async {
      final json = await _post(
        ApiRealEndpoints.amorcageSuperAdmin,
        body: payload.toJson(),
        entetesSupplementaires: payload.toHeaders(),
      );
      return InscriptionResultat.fromJson(_carte(json));
    });
  }

  // ───────────────────────────────────────────────────────────────
  // Aide optionnelle : encapsule le pattern "appel authentifié qui
  // retente une fois après un /refresh en cas de 401 pour access
  // token expiré". Ne s'applique PAS à /refresh lui-même (rotation à
  // usage unique : le retenter en cas d'échec re-signerait un
  // problème plus profond, ex. session révoquée, pas un simple
  // expiry).
  //
  // `surNouveauToken` permet à l'appelant (AuthController) de
  // persister le nouvel access token dès qu'il est émis, avant même
  // que l'appel initial n'ait fini de rejouer.
  // ───────────────────────────────────────────────────────────────
  Future<T> executerAvecRafraichissement<T>(
      Future<T> Function(String accessToken) appel, {
        required String accessToken,
        required Future<void> Function(String nouveauAccessToken)
        surNouveauToken,
      }) async {
    try {
      return await appel(accessToken);
    } on ErreurAuthentification catch (e) {
      if (e.codeHttp != 401) rethrow;

      final rafraichi = await rafraichirToken();
      await surNouveauToken(rafraichi.accessToken);
      return appel(rafraichi.accessToken);
    }
  }

  /* ===================================================================
   * Internes
   * =================================================================== */

  /// Convertit toute [ApiException] levée en interne en
  /// [ErreurAuthentification] (typée, exploitable côté UI via
  /// `compteSuspendu` / `identifiantsInvalides` / `emailDejaUtilise`),
  /// pour que les repositories/controllers appelants n'aient qu'un
  /// seul type d'erreur à gérer pour tout ce module.
  Future<T> _executer<T>(Future<T> Function() appel) async {
    try {
      return await appel();
    } on ApiException catch (e) {
      throw ErreurAuthentification(
        codeHttp: e.statusCode ?? 0,
        message: e.message,
        code: e.code,
      );
    }
  }

  /// Le backend renvoie toujours un objet JSON en cas de succès sur
  /// ce module (jamais une liste nue) : ce garde-fou transforme une
  /// réponse inattendue (null, liste, etc.) en erreur explicite plutôt
  /// qu'en `TypeError` opaque au moment du `fromJson`.
  Map<String, dynamic> _carte(dynamic json) {
    if (json is Map<String, dynamic>) return json;
    throw const ApiException('Réponse du serveur inattendue (format invalide).');
  }

  /// Ne fait plus rien : il n'y a pas de ressource externe à libérer
  /// tant que [_client] n'a pas été explicitement injecté (dans ce cas
  /// c'est à l'appelant, propriétaire du client, de le fermer).
  /// Conservée pour ne pas casser un éventuel appel existant
  /// (`authentificationRepository.close()`) ailleurs dans l'app.
  void close() {}
}