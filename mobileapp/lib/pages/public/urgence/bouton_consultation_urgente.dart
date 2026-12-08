// lib/pages/public/urgence/bouton_consultation_urgente.dart
//
// Bouton flottant « Urgent » des pages médecins (annuaire et fiche). Masqué
// pour un compte connecté qui n'est pas patient (médecin, admin…).

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../components/components.dart';
import '../../../controllers/authentification_controller.dart';
import '../../../models/authentification_models.dart';
import '../../../models/medecin_models.dart';
import 'parcours_urgence_page.dart';

class BoutonConsultationUrgente extends ConsumerWidget {
  const BoutonConsultationUrgente({super.key, this.medecin});

  /// Médecin de la fiche (parcours court) ; null depuis l'annuaire.
  final Medecin? medecin;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final utilisateur = ref.watch(sessionControllerProvider).value?.utilisateur;
    if (utilisateur != null && utilisateur.role != RoleUtilisateur.patient) return const SizedBox.shrink();
    return Semantics(
      button: true,
      label: 'Consultation urgente',
      child: Material(
        color: AppColors.red,
        elevation: 3,
        shadowColor: AppColors.red.withValues(alpha: 0.35),
        borderRadius: BorderRadius.circular(999),
        child: InkWell(
          borderRadius: BorderRadius.circular(999),
          onTap: () => ouvrirConsultationUrgente(context, medecin: medecin),
          child: const Padding(
            padding: EdgeInsets.symmetric(horizontal: 16, vertical: 12),
            child: Row(mainAxisSize: MainAxisSize.min, children: [
              Icon(Icons.medical_services_rounded, color: Colors.white, size: 19),
              SizedBox(width: 7),
              Text('Urgent', style: TextStyle(fontFamily: AppTextStyles.fontDisplay, fontSize: 14, fontWeight: FontWeight.w800, color: Colors.white)),
            ]),
          ),
        ),
      ),
    );
  }
}
