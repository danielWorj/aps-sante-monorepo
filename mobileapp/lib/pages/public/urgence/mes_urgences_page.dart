// lib/pages/public/urgence/mes_urgences_page.dart
//
// « Mes consultations urgentes » (patient connecté) : suivi de chaque
// urgence, paiement du RDV quand l'équipe a trouvé un médecin, refus d'un
// médecin proposé à la place de celui choisi. Ouvert après l'envoi et depuis
// les notifications consultation_urgente_*.

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../components/buttons/bouton_payer_rdv.dart';
import '../../../components/components.dart';
import '../../../components/ui/aps_skeleton.dart';
import '../../../controllers/authentification_controller.dart';
import '../../../controllers/consultation_urgente_controller.dart';
import '../../../controllers/paiement_controller.dart';
import '../../../controllers/rendez_vous_controller.dart';
import '../../../models/consultation_urgente_models.dart';
import 'urgence_ui.dart';

class MesUrgencesPage extends ConsumerWidget {
  const MesUrgencesPage({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final urgences = ref.watch(mesUrgencesProvider);
    return Scaffold(
      backgroundColor: AppColors.bg,
      appBar: AppBar(
        backgroundColor: AppColors.bg,
        surfaceTintColor: Colors.transparent,
        title: const Text('Mes consultations urgentes', style: TextStyle(fontFamily: AppTextStyles.fontDisplay, fontSize: 17, fontWeight: FontWeight.w800)),
      ),
      body: RefreshIndicator(
        color: AppColors.b7,
        onRefresh: () => ref.refresh(mesUrgencesProvider.future),
        child: urgences.when(
          loading: () => ListView(padding: const EdgeInsets.all(18), children: const [ApsSkeletonListe(nombre: 3, padding: EdgeInsets.zero)]),
          error: (e, _) => ListView(padding: const EdgeInsets.all(18), children: [
            ApsNote.text(messageErreurUrgence(e), icon: Icons.error_outline_rounded, tone: ApsTone.coral),
            const SizedBox(height: 12),
            ApsButton(label: 'Réessayer', variant: ApsButtonVariant.ghost, onPressed: () => ref.invalidate(mesUrgencesProvider)),
          ]),
          data: (liste) => liste.isEmpty
              ? ListView(padding: const EdgeInsets.all(18), children: const [
                  SizedBox(height: 40),
                  ApsEmptyState(
                    icon: Icons.medical_services_outlined,
                    tone: ApsTone.neutral,
                    title: 'Aucune consultation urgente',
                    message: 'Le bouton « Urgent » des pages médecins permet de demander une consultation rapide.',
                  ),
                ])
              : ListView(
                  padding: const EdgeInsets.fromLTRB(18, 8, 18, 28),
                  children: [for (final u in liste) _CarteUrgence(urgence: u)],
                ),
        ),
      ),
    );
  }
}

class _CarteUrgence extends ConsumerStatefulWidget {
  const _CarteUrgence({required this.urgence});
  final ConsultationUrgente urgence;

  @override
  ConsumerState<_CarteUrgence> createState() => _CarteUrgenceState();
}

class _CarteUrgenceState extends ConsumerState<_CarteUrgence> {
  bool _refus = false;

  ConsultationUrgente get _u => widget.urgence;

  (ApsTone, Color, Color) get _teinte => switch (_u.statut) {
        StatutUrgence.payee => (ApsTone.green, AppColors.b1, AppColors.b8),
        StatutUrgence.lienEnvoye || StatutUrgence.proposee => (ApsTone.amber, AppColors.amber100, AppColors.amber700),
        StatutUrgence.refusee || StatutUrgence.annulee || StatutUrgence.expiree => (ApsTone.neutral, AppColors.slotOff, AppColors.ink2),
        _ => (ApsTone.sky, AppColors.sky100, AppColors.sky),
      };

  Future<void> _refuser() async {
    final nom = _u.medecin?.nomComplet ?? 'ce médecin';
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: const Text('Refuser ce médecin ?'),
        content: Text("Le rendez-vous avec $nom est annulé. L'équipe cherche un autre médecin et vous recontacte sur WhatsApp."),
        actions: [
          TextButton(onPressed: () => Navigator.of(c).pop(false), child: const Text('Annuler')),
          TextButton(onPressed: () => Navigator.of(c).pop(true), child: const Text('Refuser', style: TextStyle(color: AppColors.dangerDark))),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    setState(() => _refus = true);
    try {
      final repo = ref.read(consultationUrgenteRepositoryProvider);
      await ref.read(sessionControllerProvider.notifier).appelAuthentifie((token) => repo.refuserProposition(token: token, urgenceId: _u.urgenceId));
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text("Proposition refusée : l'équipe cherche un autre médecin.")));
      ref.invalidate(mesUrgencesProvider);
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(messageErreurUrgence(e))));
    } finally {
      if (mounted) setState(() => _refus = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final (_, fond, encre) = _teinte;
    final m = _u.medecin ?? _u.medecinChoisi;
    final faites = switch (_u.statut) {
      StatutUrgence.nouvelle => 1,
      StatutUrgence.enCours => 1,
      StatutUrgence.lienEnvoye || StatutUrgence.proposee => 3,
      StatutUrgence.payee => 4,
      _ => 0,
    };
    final ExecuteurAuthentifie executer = ref.read(sessionControllerProvider.notifier).appelAuthentifie;
    final telephone = ref.watch(sessionControllerProvider).value?.utilisateur.telephone;

    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(10), border: Border.all(color: AppColors.line)),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [
          Text(_u.numero, style: const TextStyle(fontFamily: AppTextStyles.fontDisplay, fontSize: 13, fontWeight: FontWeight.w800, color: AppColors.ink2)),
          const Spacer(),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 3),
            decoration: BoxDecoration(color: fond, borderRadius: BorderRadius.circular(999)),
            child: Text(_u.statut.libelle, style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: encre)),
          ),
        ]),
        const SizedBox(height: 10),
        Row(children: [
          if (m == null)
            const PastilleUrgence(Icons.person_search_outlined, TeinteUrgence.ambre, taille: 44)
          else
            PhotoMedecinUrgence(url: m.photoUrl, taille: 44),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(m?.nomComplet ?? "Médecin à trouver par l'équipe", style: styleTitreCarteUrgence),
              const SizedBox(height: 2),
              Text([_u.specialite, _u.ville].whereType<String>().join(' · '), style: const TextStyle(fontSize: 12.5, color: AppColors.ink2)),
            ]),
          ),
        ]),
        if (_u.dateCreneau != null || (m != null && _u.statut.aPayer))
          const Divider(height: 22, color: AppColors.line),
        if (_u.dateCreneau != null) LigneRecapUrgence(icone: Icons.event_outlined, texte: dateHeureUrgence(_u.dateCreneau!), gras: true),
        if (_u.lieuRdv != null) LigneRecapUrgence(icone: Icons.place_outlined, texte: _u.lieuRdv!),
        if (_u.medecin != null && _u.statut.aPayer)
          LigneRecapUrgence(icone: Icons.account_balance_wallet_outlined, texte: 'Consultation : ${montantUrgence(_u.medecin!)}'),
        if (_u.statut == StatutUrgence.proposee && _u.medecinChoisi != null) ...[
          const SizedBox(height: 6),
          ApsNote.text("${_u.medecinChoisi!.nomComplet} n'est pas disponible : l'équipe vous propose ce médecin.", icon: Icons.swap_horiz_rounded, tone: ApsTone.amber),
        ],
        if (_u.statut == StatutUrgence.refusee && _u.motifRefus != null) ...[
          const SizedBox(height: 8),
          ApsNote.text(_u.motifRefus!, icon: Icons.info_outline_rounded),
        ],
        if (_u.statut.enAttenteEquipe || _u.statut.aPayer) ...[
          const SizedBox(height: 12),
          EtapesSuiteUrgence(faites: faites),
        ],
        if (_u.statut.aPayer && _u.rdvId != null) ...[
          if (_u.echeancePaiement != null)
            Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: ApsNote.text('À payer avant le ${dateHeureUrgence(_u.echeancePaiement!)}, sinon le créneau est libéré.', icon: Icons.schedule_rounded, tone: ApsTone.amber),
            ),
          BoutonPayerRdv(
            rdvId: _u.rdvId!,
            executer: executer,
            telephoneInitial: telephone,
            onPaye: () {
              ref.invalidate(mesUrgencesProvider);
              ref.read(listeRendezVousControllerProvider.notifier).rafraichir();
            },
          ),
          if (_u.statut == StatutUrgence.proposee) ...[
            const SizedBox(height: 8),
            ApsButton(label: 'Refuser ce médecin', variant: ApsButtonVariant.ghost, loading: _refus, onPressed: _refus ? null : _refuser),
          ],
        ],
      ]),
    );
  }
}
