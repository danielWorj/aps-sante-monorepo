// lib/repositories/consultation_urgente_repository.dart
//
// Consultation urgente — miroir des routes publiques et patient de
// server/src/routes/consultationUrgente.routes.js. Même patron que
// [OffreRdvRepository] : HTTP direct, le [token] est fourni requête par
// requête (facultatif pour la recherche et l'envoi par un visiteur).

import 'dart:convert';

import 'package:http/http.dart' as http;

import '../models/consultation_urgente_models.dart';
import '../utils/endpoint.dart';
import 'rendez_vous_repository.dart' show ApiException;

/// Résultat de l'envoi d'une urgence.
class EnvoiUrgence {
  const EnvoiUrgence({required this.urgence, required this.compteCree});
  final ConsultationUrgente urgence;

  /// Visiteur : un compte patient (sans PIN) vient d'être créé.
  final bool compteCree;
}

class ConsultationUrgenteRepository {
  static const Duration _timeout = Duration(seconds: 20);

  Map<String, String> _entetes(String? token, {bool avecJson = false}) => {
        'Accept': 'application/json',
        if (avecJson) 'Content-Type': 'application/json',
        if (token != null && token.isNotEmpty) 'Authorization': 'Bearer $token',
      };

  /// Décode le corps et lève [ApiException] (avec `donnees['code']`) si le
  /// statut n'est pas 2xx.
  dynamic _decoder(http.Response reponse) {
    if (reponse.statusCode < 200 || reponse.statusCode >= 300) {
      var message = 'Erreur ${reponse.statusCode}';
      Map<String, dynamic>? donnees;
      try {
        final corps = jsonDecode(reponse.body);
        if (corps is Map<String, dynamic>) {
          donnees = corps;
          if (corps['message'] is String) message = corps['message'] as String;
        }
      } catch (_) {
        // Corps non JSON : message par défaut.
      }
      throw ApiException(message, statusCode: reponse.statusCode, donnees: donnees);
    }
    if (reponse.body.isEmpty) return null;
    return jsonDecode(reponse.body);
  }

  /// GET /consultations-urgentes/medecins — les 4 mieux notés libres au
  /// [moment] choisi (asap, matin, aprem, soir, demain, precis + [jour]
  /// « AAAA-MM-JJ » et [heure] « HH:mm »). [medecinId] : médecin d'une fiche,
  /// renvoyé dans `medecinDemande` s'il est libre.
  Future<DisponibilitesUrgence> medecinsDisponibles({
    required String specialiteId,
    required String villeId,
    required String moment,
    String? jour,
    String? heure,
    String? medecinId,
    String? token,
  }) async {
    final uri = Uri.parse(ApiRealEndpoints.consultationsUrgentesMedecins).replace(queryParameters: {
      'specialite_id': specialiteId,
      'ville_id': villeId,
      'moment': moment,
      if (jour != null) 'jour': jour,
      if (heure != null) 'heure': heure,
      if (medecinId != null) 'medecin_id': medecinId,
    });
    final reponse = await http.get(uri, headers: _entetes(token)).timeout(_timeout);
    final donnees = _decoder(reponse);
    return DisponibilitesUrgence.fromJson(donnees is Map<String, dynamic> ? donnees : const {});
  }

  /// POST /consultations-urgentes. Patient connecté : [token]. Visiteur :
  /// [nomComplet], [telephone], [paysId] et l'acceptation des CGU (aucune
  /// session n'est ouverte : le lien de paiement arrive sur WhatsApp).
  Future<EnvoiUrgence> signaler({
    required String specialiteId,
    required String villeId,
    required String moment,
    String? jour,
    String? heure,
    String? medecinId,
    String? token,
    String? nomComplet,
    String? telephone,
    String? paysId,
  }) async {
    final corps = <String, dynamic>{
      'specialite_id': specialiteId,
      'ville_id': villeId,
      'moment': moment,
      if (jour != null) 'jour': jour,
      if (heure != null) 'heure': heure,
      if (medecinId != null) 'medecin_id': medecinId,
      if (token == null) ...{
        'nom_complet': nomComplet,
        'telephone': telephone,
        if (paysId != null) 'pays_id': paysId,
        'accepte_cgu': true,
      },
    };
    final reponse = await http
        .post(Uri.parse(ApiRealEndpoints.consultationsUrgentes), headers: _entetes(token, avecJson: true), body: jsonEncode(corps))
        .timeout(_timeout);
    final donnees = _decoder(reponse);
    final map = donnees is Map<String, dynamic> ? donnees : const <String, dynamic>{};
    final urgence = map['urgence'];
    return EnvoiUrgence(
      urgence: ConsultationUrgente.fromJson(urgence is Map<String, dynamic> ? urgence : const {}),
      compteCree: map['compte_cree'] == true,
    );
  }

  /// GET /consultations-urgentes/mes-urgences (20 plus récentes).
  Future<List<ConsultationUrgente>> mesUrgences({required String token}) async {
    final reponse = await http.get(Uri.parse(ApiRealEndpoints.mesConsultationsUrgentes), headers: _entetes(token)).timeout(_timeout);
    final donnees = _decoder(reponse);
    final liste = donnees is Map<String, dynamic> ? donnees['urgences'] : null;
    return liste is List ? liste.whereType<Map<String, dynamic>>().map(ConsultationUrgente.fromJson).toList() : const [];
  }

  /// POST /consultations-urgentes/:id/refuser-proposition — refus du
  /// médecin proposé : l'équipe cherche à nouveau.
  Future<void> refuserProposition({required String token, required String urgenceId}) async {
    final reponse = await http
        .post(Uri.parse(ApiRealEndpoints.refuserPropositionUrgence(urgenceId)), headers: _entetes(token))
        .timeout(_timeout);
    _decoder(reponse);
  }
}
