// Mode hors ligne : client HTTP (réponses gardées puis rejouées sans réseau).
// Pas de testWidgets ici : il bloque les vraies requêtes HTTP du fichier.
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

import 'package:mobileapp/utils/cache_hors_ligne.dart';

String jeton(String sub) {
  String b64(Map m) => base64Url.encode(utf8.encode(jsonEncode(m))).replaceAll('=', '');
  return 'Bearer ${b64({'alg': 'none'})}.${b64({'sub': sub})}.signature';
}

void main() {
  group('ClientHorsLigne', () {
    late Directory dossier;
    late HttpServer serveur;
    late Uri base;

    setUp(() async {
      dossier = await Directory.systemTemp.createTemp('hors_ligne_');
      serveur = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      serveur.listen((r) {
        r.response.headers.contentType = ContentType.json;
        r.response.write(jsonEncode({'chemin': r.uri.path, 'methode': r.method}));
        r.response.close();
      });
      base = Uri.parse('http://127.0.0.1:${serveur.port}/api');
      CacheHorsLigne.initialiserPourTest(dossier, '127.0.0.1');
    });

    tearDown(() async {
      await serveur.close(force: true);
      await dossier.delete(recursive: true);
    });

    Future<void> attendreEcriture() => Future<void>.delayed(const Duration(milliseconds: 150));

    test('rejoue la dernière réponse quand le serveur est injoignable', () async {
      final client = ClientHorsLigne();
      final url = Uri.parse('$base/rendez-vous');
      final enLigne = await client.get(url, headers: {'Authorization': jeton('u1')});
      expect(enLigne.statusCode, 200);
      expect(enLigne.headers['x-hors-ligne'], isNull);
      await attendreEcriture();

      await serveur.close(force: true);
      final horsLigne = await client.get(url, headers: {'Authorization': jeton('u1')});
      expect(horsLigne.statusCode, 200);
      expect(horsLigne.headers['x-hors-ligne'], '1');
      expect(jsonDecode(horsLigne.body)['chemin'], '/api/rendez-vous');
      expect(EtatReseau.instance.horsLigne, isTrue);
      expect(EtatReseau.instance.depuis, isNotNull);
    });

    test("un compte ne lit jamais les réponses d'un autre", () async {
      final client = ClientHorsLigne();
      final url = Uri.parse('$base/rendez-vous');
      await client.get(url, headers: {'Authorization': jeton('u1')});
      await attendreEcriture();
      await serveur.close(force: true);
      expect(
        () => client.get(url, headers: {'Authorization': jeton('u2')}),
        throwsA(isA<Exception>()),
      );
    });

    test('la déconnexion efface les comptes et garde les données publiques', () async {
      final client = ClientHorsLigne();
      await client.get(Uri.parse('$base/rendez-vous'), headers: {'Authorization': jeton('u1')});
      await client.get(Uri.parse('$base/medecins'));
      await attendreEcriture();
      await CacheHorsLigne.effacerComptes();
      await serveur.close(force: true);

      final publique = await client.get(Uri.parse('$base/medecins'));
      expect(publique.headers['x-hors-ligne'], '1');
      expect(
        () => client.get(Uri.parse('$base/rendez-vous'), headers: {'Authorization': jeton('u1')}),
        throwsA(isA<Exception>()),
      );
    });

    test('ni les écritures ni les routes exclues ne sont gardées', () async {
      final client = ClientHorsLigne();
      await client.post(Uri.parse('$base/rendez-vous'), body: '{}');
      await client.get(Uri.parse('$base/paiement/rendez-vous/1/devis'));
      await attendreEcriture();
      expect(dossier.listSync(), isEmpty);
    });

    test('identifiant de compte tiré du jeton', () {
      expect(CacheHorsLigne.compteDe(null), 'p');
      expect(CacheHorsLigne.compteDe(jeton('u1')), startsWith('c'));
    });
  });
}
