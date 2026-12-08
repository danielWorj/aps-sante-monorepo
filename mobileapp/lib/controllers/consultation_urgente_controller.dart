// lib/controllers/consultation_urgente_controller.dart
//
// Consultation urgente : dépôt HTTP et urgences du patient connecté.

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../models/authentification_models.dart';
import '../models/consultation_urgente_models.dart';
import '../repositories/consultation_urgente_repository.dart';
import 'authentification_controller.dart';

final consultationUrgenteRepositoryProvider =
    Provider<ConsultationUrgenteRepository>((ref) => ConsultationUrgenteRepository());

/// Urgences du patient connecté (vide sans session patient).
final mesUrgencesProvider = FutureProvider.autoDispose<List<ConsultationUrgente>>((ref) async {
  final session = ref.watch(sessionControllerProvider).value;
  if (session == null || session.utilisateur.role != RoleUtilisateur.patient) return const [];
  final repo = ref.read(consultationUrgenteRepositoryProvider);
  return ref.read(sessionControllerProvider.notifier).appelAuthentifie((token) => repo.mesUrgences(token: token));
});
