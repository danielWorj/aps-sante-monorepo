// lib/components/cards/notifications_bell.dart
//
// Cloche de notifications in-app (politique de fonds v2, phase 6) — pendant
// mobile de notifications-bell.jsx. Un appui ouvre la liste ; toucher une
// notification la marque lue PUIS mène aux rendez-vous. Les erreurs sont
// silencieuses (voir NotificationController).
//
// Le widget ne fait aucun calcul : liste et compteur viennent du serveur.

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../controllers/annonce_controller.dart';
import '../../controllers/consultation_urgente_controller.dart';
import '../../controllers/reputation_medecin_controller.dart';
import '../../controllers/notification_controller.dart';
import '../../controllers/offre_rdv_controller.dart';
import '../../controllers/rendez_vous_controller.dart';
import '../../models/rendez_vous_models.dart';
import '../../pages/portails/annonces/portail_annonces.dart';
import '../../pages/public/urgence/mes_urgences_page.dart';
import '../../utils/fonds.dart';
import '../style/colors.dart';
import '../style/text_styles.dart';
import '../ui/aps_ui.dart';
import '../../utils/marque.dart';

/// Icône associée à chaque type de notification (miroir de ICONES côté web).
IconData iconeNotification(TypeNotification type) {
  switch (type) {
    case TypeNotification.rdvAReprogrammer:
      return Icons.event_busy_outlined;
    case TypeNotification.rdvReprogrammationProposee:
      return Icons.edit_calendar_outlined;
    case TypeNotification.rdvReprogrammationAcceptee:
      return Icons.event_available_outlined;
    case TypeNotification.rdvPaye:
      return Icons.check_circle_outline;
    case TypeNotification.rdvAccepte:
      return Icons.location_on_outlined;
    case TypeNotification.offreRdvNouvelle:
      return Icons.campaign_outlined;
    case TypeNotification.offreRdvReponse:
      return Icons.person_search_outlined;
    case TypeNotification.offreRdvExpiree:
      return Icons.hourglass_bottom_outlined;
    case TypeNotification.miseEnRelationRecue:
      return Icons.inbox_outlined;
    case TypeNotification.abonnementAssuranceActive:
      return Icons.verified_outlined;
    case TypeNotification.abonnementAssuranceEcheance:
      return Icons.hourglass_top_outlined;
    case TypeNotification.avisMedecinInvitation:
      return Icons.star_outline_rounded;
    case TypeNotification.avisMedecinPublie:
      return Icons.reviews_outlined;
    case TypeNotification.avisMedecinReponse:
      return Icons.reply_rounded;
    case TypeNotification.rdvRappel:
      return Icons.alarm_rounded;
    case TypeNotification.rdvVisioDemarree:
      return Icons.videocam_rounded;
    case TypeNotification.rdvVisioFinProche:
      return Icons.hourglass_bottom_rounded;
    case TypeNotification.rdvConfirmationExpiree:
      return Icons.event_busy_outlined;
    case TypeNotification.rdvTypeModifie:
      return Icons.swap_horiz_rounded;
    case TypeNotification.offreRdvCandidatureRetenue:
      return Icons.handshake_outlined;
    case TypeNotification.offreRdvCandidatureNonRetenue:
      return Icons.cancel_outlined;
    case TypeNotification.abonnementPresenceActive:
      return Icons.verified_outlined;
    case TypeNotification.abonnementPresenceEcheance:
      return Icons.hourglass_top_outlined;
    case TypeNotification.messageFicheRecu:
      return Icons.mail_outline_rounded;
    case TypeNotification.demandeRdvDirecte:
      return Icons.event_note_outlined;
    case TypeNotification.demandeRdvDirecteAcceptee:
      return Icons.event_available_outlined;
    case TypeNotification.demandeRdvDirecteRefusee:
      return Icons.person_off_outlined;
    case TypeNotification.rdvTeleconsultationRefusee:
      return Icons.videocam_off_outlined;
    case TypeNotification.consultationUrgenteAcceptee:
      return Icons.medical_services_outlined;
    case TypeNotification.consultationUrgenteProposee:
      return Icons.swap_horiz_rounded;
    case TypeNotification.consultationUrgenteRefusee:
      return Icons.person_off_outlined;
    case TypeNotification.consultationUrgentePayee:
      return Icons.check_circle_outline;
    case TypeNotification.inconnu:
      return Icons.notifications_none_outlined;
  }
}

/// Teinte de la tuile d'icône selon le type (vert = RDV, violet = demande
/// express, ambre = attente / échéance, bleu = assurance).
ApsTone _teinteNotification(TypeNotification type) {
  switch (type) {
    case TypeNotification.offreRdvNouvelle:
    case TypeNotification.offreRdvReponse:
    case TypeNotification.offreRdvCandidatureRetenue:
    case TypeNotification.demandeRdvDirecte:
    case TypeNotification.miseEnRelationRecue:
    case TypeNotification.messageFicheRecu:
      return ApsTone.violet;
    case TypeNotification.rdvRappel:
    case TypeNotification.rdvVisioDemarree:
      return ApsTone.sky;
    case TypeNotification.offreRdvCandidatureNonRetenue:
      return ApsTone.neutral;
    case TypeNotification.rdvAReprogrammer:
    case TypeNotification.rdvVisioFinProche:
    case TypeNotification.rdvConfirmationExpiree:
    case TypeNotification.offreRdvExpiree:
    case TypeNotification.demandeRdvDirecteRefusee:
    case TypeNotification.rdvTeleconsultationRefusee:
    case TypeNotification.consultationUrgenteAcceptee:
    case TypeNotification.consultationUrgenteProposee:
    case TypeNotification.abonnementAssuranceEcheance:
    case TypeNotification.abonnementPresenceEcheance:
      return ApsTone.amber;
    case TypeNotification.abonnementAssuranceActive:
    case TypeNotification.abonnementPresenceActive:
      return ApsTone.sky;
    case TypeNotification.avisMedecinInvitation:
    case TypeNotification.avisMedecinPublie:
    case TypeNotification.avisMedecinReponse:
      return ApsTone.amber;
    default:
      return ApsTone.green;
  }
}

bool _estNotificationDemande(TypeNotification type) =>
    type == TypeNotification.miseEnRelationRecue ||
    type == TypeNotification.messageFicheRecu ||
    type == TypeNotification.offreRdvNouvelle ||
    type == TypeNotification.offreRdvReponse ||
    type == TypeNotification.offreRdvExpiree ||
    type == TypeNotification.offreRdvCandidatureRetenue ||
    type == TypeNotification.offreRdvCandidatureNonRetenue ||
    type == TypeNotification.demandeRdvDirecte ||
    type == TypeNotification.demandeRdvDirecteAcceptee ||
    type == TypeNotification.demandeRdvDirecteRefusee;

/// Notifications de consultation urgente (page « Mes consultations urgentes »).
bool estNotificationUrgence(TypeNotification type) =>
    type == TypeNotification.consultationUrgenteAcceptee ||
    type == TypeNotification.consultationUrgenteProposee ||
    type == TypeNotification.consultationUrgenteRefusee ||
    type == TypeNotification.consultationUrgentePayee;

/// Texte du compteur : « 9+ » au-delà de 9 (comme sur le web).
String libelleCompteur(int nombre) => nombre > 9 ? '9+' : '$nombre';

class NotificationsBell extends ConsumerWidget {
  /// Appelé après un appui sur une notification (une fois marquée lue) :
  /// le shell y bascule sur son onglet « Rendez-vous ».
  final VoidCallback onOuvrirRendezVous;

  /// Appelé à la place de [onOuvrirRendezVous] pour une notification de RDV
  /// aléatoire (demande / réponse / expiration) : le shell bascule sur son
  /// onglet des demandes. Sans ce rappel, on reste sur « Rendez-vous ».
  final VoidCallback? onOuvrirDemandes;

  /// Appelé pour une notification d'avis publié (espace médecin) : le shell
  /// ouvre l'onglet « Activité » sur la vue des avis. Sans ce rappel, on
  /// reste sur « Rendez-vous » (patient : les consultations à noter y sont).
  final VoidCallback? onOuvrirAvis;

  const NotificationsBell({
    super.key,
    required this.onOuvrirRendezVous,
    this.onOuvrirDemandes,
    this.onOuvrirAvis,
  });

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    // Les annonces nouvelles comptent dans la pastille : on les ouvre
    // depuis la feuille (pas de place pour une 2e icône dans les en-têtes).
    final int nonLues = ref.watch(notificationsNonLuesProvider) + ref.watch(annoncesNonLuesProvider);

    return Semantics(
      button: true,
      label: nonLues > 0 ? 'Notifications ($nonLues non lues)' : 'Notifications',
      child: SizedBox(
        width: 42,
        height: 42,
        child: Stack(
          clipBehavior: Clip.none,
          children: [
            ApsIconButton(
              icon: Icons.notifications_none_rounded,
              onPressed: () => _ouvrirListe(context, ref),
            ),
            if (nonLues > 0)
              Positioned(
                top: -4,
                right: -4,
                child: IgnorePointer(
                  child: Container(
                    constraints: const BoxConstraints(minWidth: 18, minHeight: 18),
                    padding: const EdgeInsets.symmetric(horizontal: 4),
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      color: AppColors.coral500,
                      borderRadius: BorderRadius.circular(99),
                      border: Border.all(color: AppColors.bg, width: 2),
                    ),
                    child: Text(
                      libelleCompteur(nonLues),
                      style: const TextStyle(
                        fontFamily: AppTextStyles.fontSans,
                        color: Colors.white,
                        fontSize: 9.5,
                        fontWeight: FontWeight.w800,
                        height: 1,
                      ),
                    ),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }

  void _ouvrirListe(BuildContext context, WidgetRef ref) {
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (feuille) => _FeuilleNotifications(
        onOuvrir: (notification) {
          Navigator.of(feuille).pop();
          if (estNotificationUrgence(notification.type)) {
            // ignore: unawaited_futures
            ref.read(notificationControllerProvider.notifier).marquerLue(notification);
            ref.invalidate(mesUrgencesProvider);
            Navigator.of(context).push(MaterialPageRoute(builder: (_) => const MesUrgencesPage()));
            return;
          }
          _marquerEtAllerAuxRendezVous(ref, notification);
        },
        onOuvrirAnnonces: () {
          Navigator.of(feuille).pop();
          ouvrirAnnonces(context);
        },
      ),
    );
  }

  /// Marque la notification lue (optimiste, sans attendre : l'échec éventuel
  /// est silencieux et rattrapé au prochain cycle de polling), rafraîchit la
  /// liste des RDV (la notification annonce un changement) puis navigue.
  void _marquerEtAllerAuxRendezVous(WidgetRef ref, NotificationApp notification) {
    // ignore: unawaited_futures
    ref.read(notificationControllerProvider.notifier).marquerLue(notification);
    // Sans effet si aucun token n'a encore été défini côté liste de RDV.
    if (_estNotificationDemande(notification.type)) {
      ref.invalidate(mesOffresRdvProvider);
      ref.invalidate(offresRdvMedecinProvider);
      (onOuvrirDemandes ?? onOuvrirRendezVous)();
      return;
    }
    if (notification.type == TypeNotification.avisMedecinPublie && onOuvrirAvis != null) {
      onOuvrirAvis!();
      return;
    }
    if (notification.type == TypeNotification.avisMedecinInvitation) {
      ref.invalidate(consultationsANoterProvider);
    }
    // ignore: unawaited_futures
    ref.read(listeRendezVousControllerProvider.notifier).rafraichir();
    onOuvrirRendezVous();
  }
}

/// Contenu de la feuille : en-tête + « Tout marquer comme lu » + liste.
class _FeuilleNotifications extends ConsumerWidget {
  final void Function(NotificationApp) onOuvrir;
  final VoidCallback onOuvrirAnnonces;

  const _FeuilleNotifications({required this.onOuvrir, required this.onOuvrirAnnonces});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final etat = ref.watch(notificationControllerProvider);
    final hauteurMax = MediaQuery.of(context).size.height * 0.7;

    return SafeArea(
      child: ConstrainedBox(
        constraints: BoxConstraints(maxHeight: hauteurMax),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Center(
              child: Container(
                width: 42,
                height: 5,
                margin: const EdgeInsets.only(top: 10, bottom: 8),
                decoration: BoxDecoration(
                  color: AppColors.lineStrong,
                  borderRadius: BorderRadius.circular(5),
                ),
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(18, 4, 10, 6),
              child: Row(
                children: [
                  Expanded(child: Text('Notifications', style: AppTextStyles.m)),
                  if (etat.nonLues > 0)
                    TextButton(
                      onPressed: () => ref
                          .read(notificationControllerProvider.notifier)
                          .marquerToutesLues(),
                      child: const Text('Tout lire'),
                    ),
                ],
              ),
            ),
            _LigneAnnonces(nouvelles: ref.watch(annoncesNonLuesProvider), onTap: onOuvrirAnnonces),
            const Divider(height: 1, color: AppColors.line),
            if (etat.notifications.isEmpty)
              const ApsEmptyState(
                icon: Icons.notifications_none_rounded,
                tone: ApsTone.neutral,
                title: 'Aucune notification',
                message: 'Vos rendez-vous, paiements et demandes apparaîtront ici.',
              )
            else
              Flexible(
                child: ListView.separated(
                  shrinkWrap: true,
                  padding: const EdgeInsets.fromLTRB(0, 4, 0, 12),
                  itemCount: etat.notifications.length,
                  separatorBuilder: (_, _) => const Padding(
                    padding: EdgeInsets.symmetric(horizontal: 18),
                    child: Divider(height: 1, color: AppColors.line),
                  ),
                  itemBuilder: (_, i) => _LigneNotification(
                    notification: etat.notifications[i],
                    onTap: () => onOuvrir(etat.notifications[i]),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }
}

/// Entrée « Annonces » en tête de la feuille.
class _LigneAnnonces extends StatelessWidget {
  final int nouvelles;
  final VoidCallback onTap;

  const _LigneAnnonces({required this.nouvelles, required this.onTap});

  @override
  Widget build(BuildContext context) {
    return InkWell(
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(18, 10, 14, 12),
        child: Row(
          children: [
            ApsIconTile(Icons.campaign_outlined, tone: nouvelles > 0 ? ApsTone.green : ApsTone.neutral),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('Annonces', style: AppTextStyles.strong.copyWith(fontSize: 13)),
                  const SizedBox(height: 2),
                  Text(
                    nouvelles > 0
                        ? "$nouvelles nouvelle${nouvelles > 1 ? 's' : ''} annonce${nouvelles > 1 ? 's' : ''} $deMarque"
                        : "Les informations publiées par $nomMarque",
                    style: AppTextStyles.small.copyWith(fontSize: 12),
                  ),
                ],
              ),
            ),
            const Icon(Icons.chevron_right_rounded, color: AppColors.ink3),
          ],
        ),
      ),
    );
  }
}

class _LigneNotification extends StatelessWidget {
  final NotificationApp notification;
  final VoidCallback onTap;

  const _LigneNotification({required this.notification, required this.onTap});

  @override
  Widget build(BuildContext context) {
    final lue = notification.estLue;

    return InkWell(
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(18, 14, 18, 14),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            ApsIconTile(
              iconeNotification(notification.type),
              tone: lue ? ApsTone.neutral : _teinteNotification(notification.type),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    notification.titre,
                    style: AppTextStyles.strong.copyWith(
                      fontSize: 13,
                      fontWeight: lue ? FontWeight.w600 : FontWeight.w800,
                    ),
                  ),
                  if (notification.message.isNotEmpty) ...[
                    const SizedBox(height: 2),
                    Text(notification.message, style: AppTextStyles.small.copyWith(fontSize: 12)),
                  ],
                  _EtiquettesNotification(notification),
                  if (notification.dateCreation != null) ...[
                    const SizedBox(height: 4),
                    Text(dateCourte(notification.dateCreation), style: AppTextStyles.xs),
                  ],
                ],
              ),
            ),
            if (!lue)
              Container(
                width: 8,
                height: 8,
                margin: const EdgeInsets.only(top: 6, left: 8),
                decoration: const BoxDecoration(
                  color: AppColors.coral500,
                  shape: BoxShape.circle,
                ),
              ),
          ],
        ),
      ),
    );
  }
}


/// Date et lieu du RDV en étiquettes (même rendu que la cloche du site) :
/// le message ne les répète plus (serveur, 08/12/2026).
class _EtiquettesNotification extends StatelessWidget {
  const _EtiquettesNotification(this.notification);
  final NotificationApp notification;

  static const _jours = ['Lun.', 'Mar.', 'Mer.', 'Jeu.', 'Ven.', 'Sam.', 'Dim.'];
  static const _mois = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];

  static String _date(DateTime d) {
    final local = d.toLocal();
    final now = DateTime.now();
    final ecart = DateTime(local.year, local.month, local.day).difference(DateTime(now.year, now.month, now.day)).inDays;
    final jour = ecart == 0
        ? "Aujourd'hui"
        : ecart == 1
            ? 'Demain'
            : '${_jours[local.weekday - 1]} ${local.day} ${_mois[local.month - 1]}';
    final h = '${local.hour.toString().padLeft(2, '0')}:${local.minute.toString().padLeft(2, '0')}';
    return '$jour · $h';
  }

  @override
  Widget build(BuildContext context) {
    final d = notification.donnees ?? const <String, dynamic>{};
    final video = d['type_rdv'] == 'teleconsultation';
    final creneau = DateTime.tryParse('${d['date_creneau'] ?? ''}');
    final souhaitee = DateTime.tryParse('${d['date_souhaitee'] ?? ''}');
    final lieu = d['lieu_rdv'] is String ? (d['lieu_rdv'] as String).trim() : '';
    final items = <Widget>[
      if (creneau != null)
        _Etiquette(Icons.calendar_today_outlined, _date(creneau), ton: video ? _TonEtiquette.violet : _TonEtiquette.vert)
      else if (souhaitee != null)
        _Etiquette(Icons.calendar_today_outlined, 'Demandé pour ${_date(souhaitee).toLowerCase()}',
            ton: video ? _TonEtiquette.violet : _TonEtiquette.vert),
      if (lieu.isNotEmpty) _Etiquette(Icons.place_outlined, lieu),
    ];
    if (items.isEmpty) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(top: 6),
      child: Wrap(spacing: 6, runSpacing: 6, children: items),
    );
  }
}

enum _TonEtiquette { neutre, vert, violet }

class _Etiquette extends StatelessWidget {
  const _Etiquette(this.icone, this.texte, {this.ton = _TonEtiquette.neutre});
  final IconData icone;
  final String texte;
  final _TonEtiquette ton;

  @override
  Widget build(BuildContext context) {
    final (fond, bord, texteCouleur, iconeCouleur) = switch (ton) {
      _TonEtiquette.vert => (AppColors.b1, AppColors.b2, AppColors.b8, AppColors.b7),
      _TonEtiquette.violet => (const Color(0xFFEDEBFE), const Color(0xFFD6D1FB), const Color(0xFF4B3FC4), const Color(0xFF6B5CF0)),
      _TonEtiquette.neutre => (AppColors.surface, AppColors.line, AppColors.ink, AppColors.ink3),
    };
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
      decoration: BoxDecoration(color: fond, border: Border.all(color: bord), borderRadius: BorderRadius.circular(8)),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        Icon(icone, size: 12, color: iconeCouleur),
        const SizedBox(width: 5),
        Flexible(
          child: Text(texte, maxLines: 1, overflow: TextOverflow.ellipsis,
              style: AppTextStyles.xs.copyWith(fontSize: 11.5, fontWeight: FontWeight.w600, color: texteCouleur)),
        ),
      ]),
    );
  }
}
