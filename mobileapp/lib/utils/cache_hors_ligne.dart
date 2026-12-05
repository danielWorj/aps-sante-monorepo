// lib/utils/cache_hors_ligne.dart
//
// Mode hors ligne : les dernières réponses GET de l'API sont gardées sur
// le téléphone (dossier privé de l'application, illisible par les autres
// applications). Sans réseau, l'application affiche la dernière version
// connue au lieu d'une erreur.
//
// Tout le trafic HTTP de l'application passe par [ClientHorsLigne] grâce à
// `http.runWithClient` (voir main.dart) : les dépôts (repositories), qui
// appellent `http.get(...)` chacun de leur côté, n'ont rien à changer.
//
//  - GET réussi (2xx, JSON)   : réponse gardée ;
//  - GET sans réseau / 502-504 : dernière réponse gardée renvoyée, et
//    l'application passe « hors ligne » (bandeau, voir EtatReseau) ;
//  - autres méthodes           : jamais gardées ni rejouées.
//
// Chaque compte a ses propres réponses (identifiant tiré du jeton) : un
// compte ne lit jamais celles d'un autre. La déconnexion les efface
// (SessionController._effacerPersistance).

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:http/io_client.dart';
import 'package:path_provider/path_provider.dart';

import 'endpoint.dart' show ApiRealEndpoints;

/// Stockage des réponses sur disque (un fichier par réponse).
class CacheHorsLigne {
  CacheHorsLigne._();

  static const int _maxFichiers = 400;
  static const int _tailleMax = 2 * 1024 * 1024; // une réponse > 2 Mo n'est pas gardée
  static const String _public = 'p';

  // Réponses jamais gardées : jetons, paiements, mises à jour, appels.
  static final List<RegExp> _exclusions = [
    RegExp(r'/visio/'),
    RegExp(r'/paiement'),
    RegExp(r'/apks'),
    RegExp(r'/ota'),
    RegExp(r'/auth/(refresh|connexion-application|appareil|configuration-connexion)'),
    RegExp(r'/verification-telephone'),
    RegExp(r'/pays/detecter'),
  ];

  static Directory? _dossier;
  static String _hoteApi = '';
  static int _ecrituresDepuisElagage = 0;

  /// À appeler une fois au démarrage (main.dart). Sans dossier disponible,
  /// le mode hors ligne est simplement désactivé.
  static Future<void> initialiser() async {
    try {
      _hoteApi = Uri.parse(ApiRealEndpoints.baseUrl).host;
      final base = await getApplicationSupportDirectory();
      final dossier = Directory('${base.path}/cache_hors_ligne');
      if (!await dossier.exists()) await dossier.create(recursive: true);
      _dossier = dossier;
      unawaited(_elaguer());
    } catch (_) {
      _dossier = null;
    }
  }

  /// Tests : dossier et hôte de l'API imposés (pas de path_provider).
  @visibleForTesting
  static void initialiserPourTest(Directory dossier, String hoteApi) {
    _dossier = dossier;
    _hoteApi = hoteApi;
  }

  static bool estGardable(Uri url) {
    if (_dossier == null || url.host != _hoteApi) return false;
    final chemin = url.path;
    return !_exclusions.any((r) => r.hasMatch(chemin));
  }

  /// Identifiant du compte (champ `sub` du jeton), ou « public ».
  static String compteDe(String? autorisation) {
    if (autorisation == null || !autorisation.startsWith('Bearer ')) return _public;
    try {
      final parties = autorisation.substring(7).split('.');
      if (parties.length != 3) return _public;
      final charge = jsonDecode(utf8.decode(base64Url.decode(base64Url.normalize(parties[1]))));
      final sub = charge is Map ? charge['sub'] : null;
      if (sub == null) return _public;
      return 'c${sha1.convert(utf8.encode(sub.toString())).toString().substring(0, 12)}';
    } catch (_) {
      return _public;
    }
  }

  static File? _fichier(String compte, Uri url) {
    final dossier = _dossier;
    if (dossier == null) return null;
    final nom = sha1.convert(utf8.encode(url.toString())).toString();
    return File('${dossier.path}/${compte}_$nom.json');
  }

  static bool existe(String compte, Uri url) => _fichier(compte, url)?.existsSync() ?? false;

  static Future<void> ecrire(String compte, Uri url, List<int> corps) async {
    if (corps.length > _tailleMax) return;
    final fichier = _fichier(compte, url);
    if (fichier == null) return;
    try {
      await fichier.writeAsString(jsonEncode({
        'date': DateTime.now().millisecondsSinceEpoch,
        'corps': utf8.decode(corps, allowMalformed: true),
      }), flush: false);
      if (++_ecrituresDepuisElagage >= 50) unawaited(_elaguer());
    } catch (_) {
      // Cache de confort seulement.
    }
  }

  /// Dernière réponse gardée et sa date, ou `null`.
  static Future<({List<int> corps, DateTime date})?> lire(String compte, Uri url) async {
    final fichier = _fichier(compte, url);
    if (fichier == null || !await fichier.exists()) return null;
    try {
      final contenu = jsonDecode(await fichier.readAsString()) as Map<String, dynamic>;
      return (
        corps: utf8.encode(contenu['corps'] as String),
        date: DateTime.fromMillisecondsSinceEpoch(contenu['date'] as int),
      );
    } catch (_) {
      return null;
    }
  }

  /// Efface les réponses des comptes (déconnexion). Les données publiques
  /// (annuaires, référentiels) restent.
  static Future<void> effacerComptes() async {
    final dossier = _dossier;
    if (dossier == null) return;
    try {
      await for (final f in dossier.list()) {
        final nom = f.uri.pathSegments.last;
        if (f is File && !nom.startsWith('${_public}_')) await f.delete();
      }
    } catch (_) {}
  }

  // Garde les _maxFichiers réponses les plus récentes.
  static Future<void> _elaguer() async {
    _ecrituresDepuisElagage = 0;
    final dossier = _dossier;
    if (dossier == null) return;
    try {
      final fichiers = await dossier.list().where((f) => f is File).cast<File>().toList();
      if (fichiers.length <= _maxFichiers) return;
      final dates = {for (final f in fichiers) f: await f.lastModified()};
      fichiers.sort((a, b) => dates[a]!.compareTo(dates[b]!));
      for (final f in fichiers.take(fichiers.length - _maxFichiers)) {
        await f.delete();
      }
    } catch (_) {}
  }
}

/// État du réseau vu par l'application, pour le bandeau « Hors ligne ».
class EtatReseau extends ChangeNotifier {
  EtatReseau._();
  static final EtatReseau instance = EtatReseau._();

  bool horsLigne = false;

  /// Date des informations affichées hors ligne (la plus ancienne servie).
  DateTime? depuis;

  /// « Connexion rétablie » affiché quelques secondes.
  bool retour = false;

  Timer? _minuteurRetour;
  Timer? _sonde;

  void signalerHorsLigne([DateTime? date]) {
    final etaitHorsLigne = horsLigne;
    horsLigne = true;
    retour = false;
    if (date != null && (depuis == null || date.isBefore(depuis!))) depuis = date;
    _minuteurRetour?.cancel();
    _demarrerSonde();
    if (!etaitHorsLigne || date != null) notifyListeners();
  }

  void signalerEnLigne() {
    if (!horsLigne) return;
    horsLigne = false;
    depuis = null;
    retour = true;
    _sonde?.cancel();
    _sonde = null;
    notifyListeners();
    _minuteurRetour?.cancel();
    _minuteurRetour = Timer(const Duration(seconds: 3), () {
      retour = false;
      notifyListeners();
    });
  }

  // Hors ligne, l'application vérifie toutes les 20 s si le serveur répond
  // à nouveau (n'importe quelle réponse HTTP suffit).
  void _demarrerSonde() {
    _sonde ??= Timer.periodic(const Duration(seconds: 20), (_) async {
      final client = IOClient();
      try {
        await client.head(Uri.parse(ApiRealEndpoints.baseUrl)).timeout(const Duration(seconds: 8));
        signalerEnLigne();
      } catch (_) {
        // Toujours hors ligne.
      } finally {
        client.close();
      }
    });
  }
}

/// Client HTTP de toute l'application (installé par `http.runWithClient`).
class ClientHorsLigne extends http.BaseClient {
  // IOClient explicite : `http.Client()` renverrait ce client lui-même.
  final http.Client _interne = IOClient();

  // Avec une réponse gardée, on n'attend pas plus longtemps le réseau.
  static const Duration _attenteAvecCache = Duration(seconds: 10);

  static bool _erreurReseau(Object e) =>
      e is SocketException || e is http.ClientException || e is TimeoutException ||
      e is HandshakeException || e is HttpException;

  @override
  Future<http.StreamedResponse> send(http.BaseRequest requete) async {
    if (requete.method != 'GET' || !CacheHorsLigne.estGardable(requete.url)) {
      try {
        final reponse = await _interne.send(requete);
        if (requete.url.host == CacheHorsLigne._hoteApi) EtatReseau.instance.signalerEnLigne();
        return reponse;
      } catch (e) {
        if (_erreurReseau(e) && requete.url.host == CacheHorsLigne._hoteApi) {
          EtatReseau.instance.signalerHorsLigne();
        }
        rethrow;
      }
    }

    final compte = CacheHorsLigne.compteDe(
        requete.headers['Authorization'] ?? requete.headers['authorization']);
    final url = requete.url;
    try {
      var envoi = _interne.send(requete);
      if (CacheHorsLigne.existe(compte, url)) envoi = envoi.timeout(_attenteAvecCache);
      final reponse = await envoi;
      if (reponse.statusCode >= 502 && reponse.statusCode <= 504) {
        final gardee = await _depuisCache(compte, url, requete);
        if (gardee != null) return gardee;
      }
      final corps = await reponse.stream.toBytes();
      EtatReseau.instance.signalerEnLigne();
      final type = reponse.headers['content-type'] ?? '';
      if (reponse.statusCode >= 200 && reponse.statusCode < 300 && type.contains('json')) {
        unawaited(CacheHorsLigne.ecrire(compte, url, corps));
      }
      return http.StreamedResponse(
        http.ByteStream.fromBytes(corps),
        reponse.statusCode,
        contentLength: corps.length,
        request: requete,
        headers: {...reponse.headers}..remove('content-length'),
        isRedirect: reponse.isRedirect,
        persistentConnection: reponse.persistentConnection,
        reasonPhrase: reponse.reasonPhrase,
      );
    } catch (e) {
      if (!_erreurReseau(e)) rethrow;
      final gardee = await _depuisCache(compte, url, requete);
      if (gardee != null) return gardee;
      EtatReseau.instance.signalerHorsLigne();
      rethrow;
    }
  }

  Future<http.StreamedResponse?> _depuisCache(String compte, Uri url, http.BaseRequest requete) async {
    final gardee = await CacheHorsLigne.lire(compte, url);
    if (gardee == null) return null;
    EtatReseau.instance.signalerHorsLigne(gardee.date);
    return http.StreamedResponse(
      http.ByteStream.fromBytes(gardee.corps),
      200,
      contentLength: gardee.corps.length,
      request: requete,
      headers: const {'content-type': 'application/json; charset=utf-8', 'x-hors-ligne': '1'},
    );
  }

  @override
  void close() => _interne.close();
}
