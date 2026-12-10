// Réponse réelle de POST /auth/login-pin pour un compte sans e-mail
// (inscription par numéro + PIN) : le serveur renvoie "email": null.
// Le décodage plantait (`as String`) et la connexion échouait dans l'app.
import 'package:flutter_test/flutter_test.dart';

import 'package:mobileapp/models/authentification_models.dart';

void main() {
  test('connexion réussie avec un compte sans e-mail', () {
    final resultat = ConnexionResultat.fromJson({
      'message': 'Connexion réussie.',
      'access_token': 'jeton',
      'utilisateur': {
        'utilisateur_id': 'bb89989a-684f-4c2a-abca-431d8029b57e',
        'nom': 'Biya Ndongo',
        'prenom': 'Jean-Pierre',
        'email': null,
        'telephone': '+237692000001',
        'pays_id': 'd7c976e6-ecf9-4dea-99a0-75d7a67f8bb4',
        'statut_compte': 'actif',
        'mot_de_passe_temporaire': false,
        'mot_de_passe_expire_le': null,
        'telephone_connexion': '237692000001',
        'telephone_verifie': true,
        'pin_provisoire': false,
        'dernier_espace': null,
        'role': 'patient',
        'role_compte': 'patient',
        'espace_actif': 'patient',
        'pin_defini': true,
      },
      'espaces': [
        {'cle': 'patient', 'type': 'patient', 'role': 'patient', 'libelle': 'Espace patient', 'professionnel': false, 'ouvrable': true, 'dernier': false},
      ],
    });

    expect(resultat.sessionOuverte, isTrue);
    expect(resultat.utilisateur!.email, isNull);
    expect(resultat.utilisateur!.telephone, '+237692000001');
    // Le profil persisté (toJson) se relit aussi.
    expect(Utilisateur.fromJson(resultat.utilisateur!.toJson()).email, isNull);
  });
}
