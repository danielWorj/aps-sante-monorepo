// lib/pages/public/recherche/recherche_guidee_page.dart
//
// Recherche guidée « une question par écran » (même parcours que
// client-express/src/pages/recherche/RechercheGuidee.jsx et la maquette
// mobile/redesign-responsive-view.html).
//
//   - [RechercheGuideeHubPage] : « Que recherchez-vous ? » (5 parcours) ;
//   - [RechercheGuideePage]    : un parcours, ses questions puis les résultats.
//
// Prise de RDV « créneau d'abord » : le patient choisit jour + heure, la
// liste ne montre que les médecins libres à ce moment-là (GET /medecins
// avec creneau_date / creneau_de / creneau_a, qui renvoie creneau_propose).
// Il réserve ce créneau, complète ses infos (compte express créé sur place
// au besoin) et paie. Les fiches réutilisent les pages de détail existantes.

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:geolocator/geolocator.dart';

import '../../../components/buttons/bouton_payer_rdv.dart';
import '../../../components/components.dart';
import '../../../controllers/authentification_controller.dart';
import '../../../controllers/centresante_controller.dart';
import '../../../controllers/laboratoire_controller.dart';
import '../../../controllers/medecin_controller.dart';
import '../../../controllers/paiement_controller.dart';
import '../../../controllers/pharmacie_controller.dart';
import '../../../controllers/referentiel_controller.dart';
import '../../../controllers/rendez_vous_controller.dart';
import '../../../models/authentification_models.dart';
import '../../../models/centresante_models.dart';
import '../../../models/laboratoire_models.dart';
import '../../../models/medecin_models.dart';
import '../../../models/pharmacie_models.dart';
import '../../../models/rendez_vous_models.dart';
import '../../../models/referentiel_models.dart';
import '../../../repositories/paiement_repository.dart';
import '../../../services/facture_pdf_service.dart';
import '../../../services/pays_utilisateur_service.dart';
import '../../../utils/position_utilisateur.dart';
import '../Centresantepage.dart';
import '../Medecinpage.dart';
import '../Pharmaciepage.dart';
import '../creer_pin_screen.dart';
import '../demande_rapide_page.dart';
import '../onboarding/onboarding_passer.dart';
import '../utils/DetailLaboratoire.dart';
import '../verification_telephone.dart';

const _rayonKm = 20;
const _parPage = 3;

/* =====================================================================
 * Définition des parcours
 * ===================================================================== */

enum ParcoursRecherche { rdv, medecins, centres, pharmacies, labos }

class _DefParcours {
  const _DefParcours(this.libelle, this.sous, this.icone, this.teinte, this.questions);
  final String libelle;
  final String sous;
  final IconData icone;
  final _Teinte teinte;
  final List<String> questions;
}

const _parcours = <ParcoursRecherche, _DefParcours>{
  ParcoursRecherche.rdv: _DefParcours('Prendre rendez-vous', 'Choisir le créneau, puis le médecin',
      Icons.event_available_rounded, _Teinte.vert, ['qui', 'type', 'spec', 'ou', 'quand']),
  ParcoursRecherche.medecins: _DefParcours('Trouver un médecin', 'Annuaire des médecins',
      Icons.medical_services_rounded, _Teinte.violet, ['spec', 'mode', 'ou']),
  ParcoursRecherche.centres: _DefParcours('Centres de santé', 'Hôpitaux, cliniques, centres médicaux',
      Icons.local_hospital_rounded, _Teinte.bleu, ['ctype', 'ou']),
  ParcoursRecherche.pharmacies: _DefParcours('Pharmacies', 'De garde ou proches de vous',
      Icons.local_pharmacy_rounded, _Teinte.vert, ['pbesoin', 'ou']),
  ParcoursRecherche.labos: _DefParcours('Laboratoires', 'Examens et analyses médicales',
      Icons.biotech_rounded, _Teinte.violet, ['examen', 'ou']),
};

List<String> _etapes(ParcoursRecherche p, _Reponses r) {
  switch (p) {
    case ParcoursRecherche.rdv:
      return ['qui', 'type', 'spec', if (r.type != 'teleconsultation') 'ou', 'quand', 'resultats', 'infos', 'paiement', 'confirme'];
    case ParcoursRecherche.medecins:
      return ['spec', 'mode', if (r.mode != 'teleconsultation') 'ou', 'resultats'];
    case ParcoursRecherche.centres:
      return ['ctype', 'ou', 'resultats'];
    case ParcoursRecherche.pharmacies:
      return ['pbesoin', 'ou', 'resultats'];
    case ParcoursRecherche.labos:
      return ['examen', 'ou', 'resultats'];
  }
}

const _nomsEtapes = {
  'qui': 'Pour qui', 'type': 'Consultation', 'spec': 'Spécialité', 'ou': 'Lieu', 'quand': 'Créneau',
  'resultats': 'Résultats', 'infos': 'Infos patient', 'paiement': 'Paiement', 'confirme': 'Confirmé',
  'mode': 'Consultation', 'ctype': "Type d'établissement", 'pbesoin': 'Besoin', 'examen': 'Examen',
};

/// Réponses d'un parcours. Gardées en mémoire le temps de la session de
/// l'app : revenir sur un parcours reprend là où on s'était arrêté.
class _Reponses {
  String? qui, type, mode, ctype, pbesoin, moment, jour, heure;
  _Choix? spec, examen;
  _Lieu? ou;
  int page = 0;
  _MedecinChoisi? medecin;
  String? rdvId;
  String procheNom = '', procheAge = '', motif = '';
}

class _Choix {
  const _Choix(this.id, this.libelle);
  final String? id;
  final String libelle;
}

class _Lieu {
  const _Lieu.gps(this.lat, this.lng)
      : villeId = null,
        libelle = 'Autour de moi';
  const _Lieu.ville(this.villeId, this.libelle)
      : lat = null,
        lng = null;
  final double? lat, lng;
  final String? villeId;
  final String libelle;
  bool get gps => lat != null;
}

class _MedecinChoisi {
  const _MedecinChoisi({required this.id, required this.nom, required this.specialite, this.photoUrl, this.tarif, required this.creneauId, this.debut});
  final String id, nom, specialite, creneauId;
  final String? photoUrl;
  final double? tarif;
  final DateTime? debut;
}

final _memoire = <ParcoursRecherche, _Reponses>{};

/* =====================================================================
 * Outils
 * ===================================================================== */

enum _Teinte { vert, violet, bleu, corail, ambre, gris }

(Color, Color) _couleurs(_Teinte t) => switch (t) {
      _Teinte.vert => (AppColors.b1, AppColors.b7),
      _Teinte.violet => (AppColors.violet100, AppColors.violet),
      _Teinte.bleu => (AppColors.sky100, AppColors.sky),
      _Teinte.corail => (AppColors.coral100, AppColors.coral500),
      _Teinte.ambre => (AppColors.amber100, AppColors.amber500),
      _Teinte.gris => (AppColors.slotOff, AppColors.ink2),
    };

String _pad(int n) => n.toString().padLeft(2, '0');
String _isoJour(DateTime d) => '${d.year}-${_pad(d.month)}-${_pad(d.day)}';
String _plus30(String hhmm) {
  final p = hhmm.split(':').map(int.parse).toList();
  final t = (p[0] * 60 + p[1] + 30).clamp(0, 23 * 60 + 59);
  return '${_pad(t ~/ 60)}:${_pad(t % 60)}';
}

const _joursCourts = ['lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.', 'dim.'];
const _mois = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];

String _libelleJour(String? iso) {
  if (iso == null) return '';
  final d = DateTime.parse(iso);
  final auj = DateTime.now();
  if (iso == _isoJour(auj)) return "Aujourd'hui";
  if (iso == _isoJour(auj.add(const Duration(days: 1)))) return 'Demain';
  return '${_joursCourts[d.weekday - 1]} ${d.day} ${_mois[d.month - 1]}';
}

String _dateHeure(DateTime d) {
  final l = d.toLocal();
  return '${_libelleJour(_isoJour(l))} à ${_pad(l.hour)}:${_pad(l.minute)}';
}

String _montant(double v) {
  final s = v.round().toString();
  final b = StringBuffer();
  for (var i = 0; i < s.length; i++) {
    if (i > 0 && (s.length - i) % 3 == 0) b.write(' ');
    b.write(s[i]);
  }
  return '$b FCFA';
}

String _nomMedecin(Medecin m) => 'Dr ${m.utilisateur?.prenom ?? ''} ${m.utilisateur?.nom ?? ''}'.replaceAll(RegExp(r'\s+'), ' ').trim();

String _messageErreur(Object e) {
  if (e is ErreurAuthentification) return e.message;
  try {
    final m = (e as dynamic).message;
    if (m is String && m.isNotEmpty) return m;
  } catch (_) {}
  return 'Une erreur est survenue. Réessayez.';
}

int? _codeHttp(Object e) {
  if (e is ErreurAuthentification) return e.codeHttp;
  try {
    final c = (e as dynamic).statusCode;
    if (c is int) return c;
  } catch (_) {}
  return null;
}

double? _distanceKm(double? lat, double? lng, _Lieu? ou) {
  if (lat == null || lng == null || ou == null || !ou.gps) return null;
  return Geolocator.distanceBetween(ou.lat!, ou.lng!, lat, lng) / 1000;
}

final _iconesSpecialite = <(RegExp, IconData, _Teinte)>[
  (RegExp(r'g[ée]n[ée]ral', caseSensitive: false), Icons.medical_services_outlined, _Teinte.vert),
  (RegExp(r'p[ée]diat', caseSensitive: false), Icons.child_care_rounded, _Teinte.ambre),
  (RegExp(r'gyn[ée]co|obst[ée]t', caseSensitive: false), Icons.pregnant_woman_rounded, _Teinte.corail),
  (RegExp(r'cardio', caseSensitive: false), Icons.monitor_heart_outlined, _Teinte.corail),
  (RegExp(r'dent|stomato', caseSensitive: false), Icons.sentiment_satisfied_alt_rounded, _Teinte.bleu),
  (RegExp(r'ophtalm', caseSensitive: false), Icons.visibility_outlined, _Teinte.violet),
  (RegExp(r'dermato', caseSensitive: false), Icons.back_hand_outlined, _Teinte.ambre),
  (RegExp(r'neuro', caseSensitive: false), Icons.psychology_outlined, _Teinte.violet),
  (RegExp(r'rhumato|ortho|traumato', caseSensitive: false), Icons.accessibility_new_rounded, _Teinte.bleu),
  (RegExp(r'o\.?r\.?l|oto', caseSensitive: false), Icons.hearing_rounded, _Teinte.vert),
  (RegExp(r'psy', caseSensitive: false), Icons.self_improvement_rounded, _Teinte.violet),
  (RegExp(r'uro|n[ée]phro', caseSensitive: false), Icons.water_drop_outlined, _Teinte.bleu),
];

(IconData, _Teinte) _iconeSpecialite(String nom) {
  for (final (re, ic, t) in _iconesSpecialite) {
    if (re.hasMatch(nom)) return (ic, t);
  }
  return (Icons.person_search_outlined, _Teinte.gris);
}

const _examens = <(String, String, IconData, _Teinte)>[
  ('Glycémie', 'Glycémie', Icons.water_drop_outlined, _Teinte.ambre),
  ('NFS', 'NFS (numération)', Icons.science_outlined, _Teinte.corail),
  ('Paludisme', 'Paludisme', Icons.bug_report_outlined, _Teinte.vert),
  ('Grossesse', 'Test de grossesse', Icons.pregnant_woman_rounded, _Teinte.corail),
  ('Cholestérol', 'Cholestérol', Icons.monitor_heart_outlined, _Teinte.violet),
  ('Urine', "Analyse d'urine", Icons.biotech_outlined, _Teinte.bleu),
  ('VIH', 'Sérologie VIH', Icons.shield_outlined, _Teinte.vert),
  ('Groupe sanguin', 'Groupe sanguin', Icons.bloodtype_outlined, _Teinte.corail),
  ('Hépatite', 'Hépatite', Icons.coronavirus_outlined, _Teinte.ambre),
];

const _moments = <(String, String, IconData, List<String>)>[
  ('matin', 'Matin', Icons.wb_sunny_outlined, ['07:00', '07:30', '08:00', '08:30', '09:00', '09:30', '10:00', '10:30', '11:00', '11:30']),
  ('aprem', 'Après-midi', Icons.wb_cloudy_outlined, ['12:00', '12:30', '13:00', '13:30', '14:00', '14:30', '15:00', '15:30', '16:00', '16:30']),
  ('soir', 'Soirée', Icons.nightlight_outlined, ['17:00', '17:30', '18:00', '18:30', '19:00', '19:30', '20:00', '20:30']),
];

/* =====================================================================
 * Briques d'écran
 * ===================================================================== */

const _tQuestion = TextStyle(fontFamily: AppTextStyles.fontDisplay, fontSize: 23, height: 1.2, fontWeight: FontWeight.w800, color: AppColors.ink, letterSpacing: -0.4);
const _tSous = TextStyle(fontFamily: AppTextStyles.fontBody, fontSize: 13.5, height: 1.45, color: AppColors.ink2);
const _tLabel = TextStyle(fontFamily: AppTextStyles.fontDisplay, fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.ink3, letterSpacing: 0.6);

/// Illustration plate : grand disque teinté, pastille et deux points.
class _Illustration extends StatelessWidget {
  const _Illustration(this.icone, this.teinte, {this.petite = false});
  final IconData icone;
  final _Teinte teinte;
  final bool petite;

  @override
  Widget build(BuildContext context) {
    final (fond, fort) = _couleurs(teinte);
    final t = petite ? 110.0 : 150.0;
    return Center(
      child: Padding(
        padding: const EdgeInsets.only(bottom: 14),
        child: SizedBox(
          width: t * 1.25,
          height: t,
          child: Stack(alignment: Alignment.center, children: [
            Container(width: t, height: t, decoration: BoxDecoration(color: fond, shape: BoxShape.circle)),
            Container(
              width: t * 0.52,
              height: t * 0.52,
              decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(t * 0.16), border: Border.all(color: fort, width: 2.5)),
              child: Icon(icone, color: fort, size: t * 0.28),
            ),
            Positioned(right: t * 0.12, top: t * 0.12, child: _point(t * 0.11, AppColors.coral500)),
            Positioned(left: t * 0.14, bottom: t * 0.16, child: _point(t * 0.08, AppColors.violet)),
            Positioned(right: t * 0.2, bottom: t * 0.1, child: _point(t * 0.06, AppColors.amber500)),
          ]),
        ),
      ),
    );
  }

  Widget _point(double d, Color c) => Container(width: d, height: d, decoration: BoxDecoration(color: c, shape: BoxShape.circle));
}

class _Pastille extends StatelessWidget {
  const _Pastille(this.icone, this.teinte, {this.taille = 42});
  final IconData icone;
  final _Teinte teinte;
  final double taille;

  @override
  Widget build(BuildContext context) {
    final (fond, fort) = _couleurs(teinte);
    return Container(
      width: taille,
      height: taille,
      decoration: BoxDecoration(color: fond, borderRadius: BorderRadius.circular(taille * 0.3)),
      child: Icon(icone, color: fort, size: taille * 0.5),
    );
  }
}

/// Carte de choix pleine largeur (icône, titre, sous-titre, chevron).
class _CarteChoix extends StatelessWidget {
  const _CarteChoix({required this.icone, this.teinte = _Teinte.vert, required this.titre, this.sous, this.selectionne = false, required this.onTap, this.petit = false, this.chargement = false, this.nombre});
  final IconData icone;
  final _Teinte teinte;
  final String titre;
  final String? sous;

  /// Nombre de médecins affiché en pastille à droite (cartes ville).
  final int? nombre;
  final bool selectionne, petit, chargement;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 9),
      child: Material(
        color: selectionne ? AppColors.b0 : AppColors.surface,
        borderRadius: BorderRadius.circular(10),
        child: InkWell(
          borderRadius: BorderRadius.circular(10),
          onTap: onTap,
          child: Container(
            padding: EdgeInsets.symmetric(horizontal: 13, vertical: petit ? 9 : 12),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(10),
              border: Border.all(color: selectionne ? AppColors.b7 : AppColors.line, width: selectionne ? 1.6 : 1),
            ),
            child: Row(children: [
              chargement
                  ? SizedBox(width: petit ? 34 : 42, height: petit ? 34 : 42, child: const Padding(padding: EdgeInsets.all(10), child: CircularProgressIndicator(strokeWidth: 2.4)))
                  : _Pastille(icone, teinte, taille: petit ? 34 : 42),
              const SizedBox(width: 12),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(titre, style: TextStyle(fontFamily: AppTextStyles.fontDisplay, fontSize: 14.5, fontWeight: FontWeight.w800, color: nombre == 0 ? AppColors.ink2 : AppColors.ink)),
                  if (sous != null) ...[
                    const SizedBox(height: 2),
                    Text(sous!, style: const TextStyle(fontFamily: AppTextStyles.fontBody, fontSize: 12.5, color: AppColors.ink2)),
                  ],
                ]),
              ),
              if (nombre != null) ...[const SizedBox(width: 8), _NbMedecins(nombre!)],
              const Icon(Icons.chevron_right_rounded, color: AppColors.ink3),
            ]),
          ),
        ),
      ),
    );
  }
}

/// Tuile de grille (spécialité, examen).
class _Tuile extends StatelessWidget {
  const _Tuile({required this.icone, required this.teinte, required this.libelle, required this.selectionne, required this.onTap, this.nombre});
  final IconData icone;
  final _Teinte teinte;
  final String libelle;

  /// Nombre de médecins en pastille sous le libellé (spécialités).
  final int? nombre;
  final bool selectionne;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: selectionne ? AppColors.b0 : AppColors.surface,
      borderRadius: BorderRadius.circular(10),
      child: InkWell(
        borderRadius: BorderRadius.circular(10),
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.fromLTRB(6, 12, 6, 10),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(10),
            border: Border.all(color: selectionne ? AppColors.b7 : AppColors.line, width: selectionne ? 1.6 : 1),
          ),
          child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
            _Pastille(icone, teinte, taille: 38),
            const SizedBox(height: 7),
            Text(libelle, textAlign: TextAlign.center, maxLines: 2, overflow: TextOverflow.ellipsis,
                style: const TextStyle(fontFamily: AppTextStyles.fontDisplay, fontSize: 12, height: 1.2, fontWeight: FontWeight.w700, color: AppColors.ink)),
            if (nombre != null) ...[
              const SizedBox(height: 5),
              _NbMedecins(nombre!, compact: true),
            ],
          ]),
        ),
      ),
    );
  }
}

/// Pastille « nombre de médecins » (identique au site, .aps-nb-med) :
/// verte, grise à 0.
/// compact : chiffre seul (tuiles) ; sinon icône + « N médecin(s) ».
class _NbMedecins extends StatelessWidget {
  const _NbMedecins(this.nombre, {this.compact = false});
  final int nombre;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final zero = nombre == 0;
    final fort = zero ? AppColors.ink3 : AppColors.b8;
    final doux = zero ? AppColors.ink3 : AppColors.b7;
    return Container(
      padding: compact ? const EdgeInsets.symmetric(horizontal: 8, vertical: 2) : const EdgeInsets.fromLTRB(8, 4, 10, 4),
      decoration: BoxDecoration(color: zero ? AppColors.bg : AppColors.b1, borderRadius: BorderRadius.circular(999)),
      child: compact
          ? Text('$nombre', style: TextStyle(fontFamily: AppTextStyles.fontSans, fontSize: 11.5, fontWeight: FontWeight.w700, color: fort))
          : Row(mainAxisSize: MainAxisSize.min, children: [
              if (!zero) ...[Icon(Icons.medical_services_outlined, size: 12, color: fort), const SizedBox(width: 5)],
              Text('$nombre ', style: TextStyle(fontFamily: AppTextStyles.fontSans, fontSize: 12.5, fontWeight: FontWeight.w700, color: fort)),
              Text(nombre > 1 ? 'médecins' : 'médecin',
                  style: TextStyle(fontFamily: AppTextStyles.fontSans, fontSize: 11.5, fontWeight: FontWeight.w500, color: doux)),
            ]),
    );
  }
}

class _ChampRecherche extends StatelessWidget {
  const _ChampRecherche({required this.indice, required this.onChanged, this.onSubmitted});
  final String indice;
  final ValueChanged<String> onChanged;
  final ValueChanged<String>? onSubmitted;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: TextField(
        onChanged: onChanged,
        onSubmitted: onSubmitted,
        textInputAction: onSubmitted != null ? TextInputAction.search : TextInputAction.done,
        decoration: InputDecoration(
          hintText: indice,
          prefixIcon: const Icon(Icons.search_rounded, size: 20),
          isDense: true,
          filled: true,
          fillColor: AppColors.surface,
          contentPadding: const EdgeInsets.symmetric(vertical: 12),
          border: OutlineInputBorder(borderRadius: BorderRadius.circular(10), borderSide: const BorderSide(color: AppColors.line)),
          enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(10), borderSide: const BorderSide(color: AppColors.line)),
        ),
      ),
    );
  }
}

class _Photo extends StatelessWidget {
  const _Photo({this.url, required this.taille, required this.icone});
  final String? url;
  final double taille;
  final IconData icone;

  @override
  Widget build(BuildContext context) {
    final repli = Container(
      color: AppColors.b1,
      alignment: Alignment.center,
      child: Icon(icone, color: AppColors.b7, size: taille * 0.45),
    );
    return ClipRRect(
      borderRadius: BorderRadius.circular(taille * 0.28),
      child: SizedBox(
        width: taille,
        height: taille,
        child: (url == null || url!.isEmpty) ? repli : Image.network(url!, fit: BoxFit.cover, errorBuilder: (_, _, _) => repli),
      ),
    );
  }
}

/// En-tête commun : retour, progression, fermer.
class _EnTete extends StatelessWidget {
  const _EnTete({required this.texte, required this.etape, required this.progression, required this.onRetour, this.onFermer});
  final String texte, etape;
  final double progression;
  final VoidCallback onRetour;
  final VoidCallback? onFermer;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(8, 6, 8, 6),
      child: Row(children: [
        IconButton(onPressed: onRetour, icon: const Icon(Icons.chevron_left_rounded, size: 28), tooltip: 'Retour'),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              Expanded(child: Text(texte, style: const TextStyle(fontFamily: AppTextStyles.fontDisplay, fontSize: 12, fontWeight: FontWeight.w800, color: AppColors.ink2))),
              Text(etape, style: const TextStyle(fontFamily: AppTextStyles.fontBody, fontSize: 12, color: AppColors.ink3)),
            ]),
            const SizedBox(height: 6),
            ClipRRect(
              borderRadius: BorderRadius.circular(4),
              child: LinearProgressIndicator(value: progression, minHeight: 5, backgroundColor: AppColors.segment, color: AppColors.b7),
            ),
          ]),
        ),
        if (onFermer != null)
          IconButton(onPressed: onFermer, icon: const Icon(Icons.close_rounded), tooltip: 'Changer de recherche')
        else
          const SizedBox(width: 12),
      ]),
    );
  }
}

/* =====================================================================
 * « Que recherchez-vous ? »
 * ===================================================================== */

class RechercheGuideeHubPage extends StatelessWidget {
  const RechercheGuideeHubPage({super.key});

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.bg,
      body: SafeArea(
        child: Column(children: [
          _EnTete(texte: 'Choix de la recherche', etape: '', progression: 0, onRetour: () => Navigator.of(context).maybePop()),
          Expanded(
            child: ListView(padding: const EdgeInsets.fromLTRB(18, 6, 18, 24), children: [
              const _Illustration(Icons.add_rounded, _Teinte.vert, petite: true),
              const Text('Bonjour', style: TextStyle(fontFamily: AppTextStyles.fontDisplay, fontSize: 13, fontWeight: FontWeight.w800, color: AppColors.b7)),
              const SizedBox(height: 4),
              const Text('Que recherchez-vous ?', style: _tQuestion),
              const SizedBox(height: 6),
              const Text('On vous guide en quelques questions.', style: _tSous),
              const SizedBox(height: 16),
              for (final e in _parcours.entries)
                _CarteChoix(
                  icone: e.value.icone,
                  teinte: e.value.teinte,
                  titre: e.value.libelle,
                  sous: e.value.sous,
                  onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => RechercheGuideePage(parcours: e.key))),
                ),
              const SizedBox(height: 8),
              Center(
                child: TextButton(
                  onPressed: () => OnboardingPasser.passer(context),
                  child: const Text("Passer et aller à l'application", style: TextStyle(fontFamily: AppTextStyles.fontDisplay, fontWeight: FontWeight.w700, color: AppColors.b7)),
                ),
              ),
            ]),
          ),
        ]),
      ),
    );
  }
}

/* =====================================================================
 * Un parcours
 * ===================================================================== */

class RechercheGuideePage extends ConsumerStatefulWidget {
  const RechercheGuideePage({super.key, required this.parcours});
  final ParcoursRecherche parcours;

  @override
  ConsumerState<RechercheGuideePage> createState() => _RechercheGuideePageState();
}

class _RechercheGuideePageState extends ConsumerState<RechercheGuideePage> {
  late final _Reponses _r = _memoire.putIfAbsent(widget.parcours, _Reponses.new);
  late final List<String> _pile = [_etapes(widget.parcours, _r).first];
  final _defilement = ScrollController();

  ParcoursRecherche get _p => widget.parcours;
  _DefParcours get _def => _parcours[_p]!;
  String get _etape => _pile.last;

  @override
  void dispose() {
    _defilement.dispose();
    super.dispose();
  }

  void _aller(String e, {bool remplacer = false}) {
    setState(() {
      if (remplacer) _pile.removeLast();
      // Revenir à une étape déjà visitée (puces des résultats) : on
      // retire ce qui la suit pour que « retour » reste logique.
      final i = _pile.indexOf(e);
      if (i >= 0) {
        _pile.removeRange(i + 1, _pile.length);
      } else {
        _pile.add(e);
      }
    });
    if (_defilement.hasClients) _defilement.jumpTo(0);
  }

  void _retour() {
    if (_pile.length > 1 && _etape != 'confirme') {
      setState(_pile.removeLast);
    } else {
      Navigator.of(context).maybePop();
    }
  }

  /// Répond à la question en cours puis passe à l'étape suivante, calculée
  /// avec la nouvelle réponse (« Téléconsultation » saute « Où »).
  void _repondre(void Function(_Reponses) maj) {
    setState(() {
      maj(_r);
      _r.page = 0;
    });
    final liste = _etapes(_p, _r);
    final i = liste.indexOf(_etape);
    if (i >= 0 && i + 1 < liste.length) {
      final suivante = liste[i + 1];
      Future.delayed(const Duration(milliseconds: 160), () {
        if (mounted) _aller(suivante);
      });
    }
  }

  void _maj(void Function(_Reponses) maj) => setState(() => maj(_r));

  @override
  Widget build(BuildContext context) {
    final etapes = _etapes(_p, _r);
    final questions = etapes.where(_def.questions.contains).toList();
    final estQuestion = questions.contains(_etape);
    final texte = estQuestion
        ? 'Question ${questions.indexOf(_etape) + 1} sur ${questions.length}'
        : (_etape == 'resultats' ? 'Résultats' : 'Réservation');
    final idx = etapes.indexOf(_etape);
    final progression = idx < 0 ? 1.0 : (idx + 1) / etapes.length;

    return PopScope(
      canPop: _pile.length <= 1 || _etape == 'confirme',
      onPopInvokedWithResult: (aPoppe, _) {
        if (!aPoppe) _retour();
      },
      child: Scaffold(
        backgroundColor: AppColors.bg,
        floatingActionButton: estQuestion
            ? FloatingActionButton.small(
                heroTag: 'rg-passer',
                tooltip: "Passer et aller à l'application",
                backgroundColor: AppColors.surface,
                foregroundColor: AppColors.b7,
                elevation: 2,
                onPressed: () => OnboardingPasser.passer(context),
                child: const Icon(Icons.keyboard_double_arrow_right_rounded),
              )
            : null,
        body: SafeArea(
          child: Column(children: [
            _EnTete(
              texte: texte,
              etape: _etape == 'resultats' ? _def.libelle : (_nomsEtapes[_etape] ?? ''),
              progression: progression,
              onRetour: _retour,
              onFermer: _etape == 'confirme' ? null : () => Navigator.of(context).maybePop(),
            ),
            Expanded(
              child: AnimatedSwitcher(
                duration: const Duration(milliseconds: 200),
                child: ListView(
                  key: ValueKey(_etape),
                  controller: _defilement,
                  padding: const EdgeInsets.fromLTRB(18, 8, 18, 90),
                  children: _ecran(),
                ),
              ),
            ),
          ]),
        ),
      ),
    );
  }

  List<Widget> _ecran() {
    switch (_etape) {
      case 'qui':
        return _questionQui();
      case 'type':
        return _questionType('type');
      case 'mode':
        return _questionType('mode');
      case 'spec':
        return [_QuestionSpecialite(r: _r, rdv: _p == ParcoursRecherche.rdv, onChoix: (c) => _repondre((r) => r.spec = c))];
      case 'ou':
        return [_QuestionOu(r: _r, parcours: _p, onLieu: (l) => _repondre((r) => r.ou = l))];
      case 'quand':
        return _questionQuand();
      case 'ctype':
        return _questionTypeCentre();
      case 'pbesoin':
        return _questionPharmacie();
      case 'examen':
        return [_QuestionExamen(r: _r, onChoix: (c) => _repondre((r) => r.examen = c))];
      case 'resultats':
        return [
          _Resultats(
            key: const ValueKey('resultats'),
            parcours: _p,
            r: _r,
            aller: _aller,
            onPage: (p) {
              _maj((r) => r.page = p);
              if (_defilement.hasClients) _defilement.jumpTo(0);
            },
            onReserver: (m) {
              _maj((r) {
                r.medecin = m;
                r.rdvId = null;
              });
              _aller('infos');
            },
          ),
        ];
      case 'infos':
        return [
          _InfosPatient(
            r: _r,
            onRdvCree: (id) {
              _maj((r) => r.rdvId = id);
              _aller('paiement', remplacer: true);
            },
            onCreneauPerdu: () {
              _maj((r) => r.medecin = null);
            },
            allerResultats: () => _aller('resultats'),
          ),
        ];
      case 'paiement':
        return _paiement();
      case 'confirme':
        return [_Confirmation(r: _r)];
    }
    return const [];
  }

  /* ----------------------------- Questions ---------------------------- */

  List<Widget> _questionQui() {
    final derniere = _r.spec != null && _r.jour != null && _r.heure != null;
    return [
      const _Illustration(Icons.family_restroom_rounded, _Teinte.vert),
      const Text('Pour qui est ce rendez-vous ?', style: _tQuestion),
      const SizedBox(height: 6),
      const Text('Vous pourrez changer plus tard.', style: _tSous),
      const SizedBox(height: 16),
      _CarteChoix(icone: Icons.person_rounded, titre: 'Pour moi', sous: 'Avec les infos de mon compte', selectionne: _r.qui == 'moi', onTap: () => _repondre((r) => r.qui = 'moi')),
      _CarteChoix(icone: Icons.group_rounded, teinte: _Teinte.corail, titre: 'Pour un proche', sous: 'Enfant, parent, conjoint…', selectionne: _r.qui == 'proche', onTap: () => _repondre((r) => r.qui = 'proche')),
      if (derniere) ...[
        const SizedBox(height: 14),
        ApsButton(
          label: 'Reprendre ma dernière recherche',
          icon: Icons.history_rounded,
          variant: ApsButtonVariant.ghost,
          onPressed: () {
            _maj((r) {
              r.qui ??= 'moi';
              r.page = 0;
            });
            _aller('resultats');
          },
        ),
      ],
    ];
  }

  List<Widget> _questionType(String champ) {
    final rdv = champ == 'type';
    final valeur = rdv ? _r.type : _r.mode;
    void choisir(String v) => _repondre((r) => rdv ? r.type = v : r.mode = v);
    return [
      const _Illustration(Icons.videocam_rounded, _Teinte.violet),
      const Text('Comment voulez-vous consulter ?', style: _tQuestion),
      const SizedBox(height: 6),
      Text(rdv ? 'La téléconsultation se fait en vidéo, avec un médecin que vous avez déjà vu au cabinet.' : 'On affiche les médecins qui proposent ce mode.', style: _tSous),
      const SizedBox(height: 16),
      _CarteChoix(icone: Icons.home_work_outlined, titre: 'Au cabinet', sous: 'Je me déplace chez le médecin', selectionne: valeur == 'physique', onTap: () => choisir('physique')),
      _CarteChoix(icone: Icons.videocam_outlined, teinte: _Teinte.violet, titre: 'Téléconsultation', sous: 'En vidéo, sans me déplacer', selectionne: valeur == 'teleconsultation', onTap: () => choisir('teleconsultation')),
      if (!rdv)
        _CarteChoix(icone: Icons.grid_view_rounded, teinte: _Teinte.ambre, titre: 'Peu importe', sous: 'Voir tous les médecins', selectionne: valeur == 'tous', onTap: () => choisir('tous')),
    ];
  }

  List<Widget> _questionQuand() {
    final maintenant = DateTime.now();
    final jours = List.generate(14, (i) => DateTime(maintenant.year, maintenant.month, maintenant.day + i));
    final moment = _moments.firstWhere((m) => m.$1 == (_r.moment ?? 'matin'));
    final hm = '${_pad(maintenant.hour)}:${_pad(maintenant.minute)}';
    bool passee(String? h, String? jour) => h != null && jour == _isoJour(maintenant) && h.compareTo(hm) <= 0;

    return [
      const Text('Quand êtes-vous disponible ?', style: _tQuestion),
      const SizedBox(height: 6),
      const Text('On vous montrera seulement les médecins libres à ce moment-là.', style: _tSous),
      const SizedBox(height: 16),
      const Text('JOUR', style: _tLabel),
      const SizedBox(height: 8),
      SizedBox(
        height: 64,
        child: ListView.separated(
          scrollDirection: Axis.horizontal,
          itemCount: jours.length,
          separatorBuilder: (_, _) => const SizedBox(width: 7),
          itemBuilder: (_, i) {
            final d = jours[i];
            final iso = _isoJour(d);
            final sel = _r.jour == iso;
            final court = i == 0 ? 'Auj.' : (i == 1 ? 'Demain' : _joursCourts[d.weekday - 1]);
            return InkWell(
              borderRadius: BorderRadius.circular(10),
              onTap: () => _maj((r) {
                r.jour = iso;
                if (passee(r.heure, iso)) r.heure = null;
              }),
              child: Container(
                width: 56,
                decoration: BoxDecoration(
                  color: sel ? AppColors.b7 : AppColors.surface,
                  borderRadius: BorderRadius.circular(10),
                  border: Border.all(color: sel ? AppColors.b7 : AppColors.line),
                ),
                child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                  Text(court, style: TextStyle(fontSize: 11, color: sel ? Colors.white70 : AppColors.ink3, fontWeight: FontWeight.w600)),
                  const SizedBox(height: 2),
                  Text('${d.day}', style: TextStyle(fontFamily: AppTextStyles.fontDisplay, fontSize: 18, fontWeight: FontWeight.w800, color: sel ? Colors.white : AppColors.ink)),
                ]),
              ),
            );
          },
        ),
      ),
      const SizedBox(height: 16),
      const Text('MOMENT', style: _tLabel),
      const SizedBox(height: 8),
      Container(
        padding: const EdgeInsets.all(3),
        decoration: BoxDecoration(color: AppColors.segment, borderRadius: BorderRadius.circular(10)),
        child: Row(children: [
          for (final m in _moments)
            Expanded(
              child: InkWell(
                borderRadius: BorderRadius.circular(8),
                onTap: () => _maj((r) {
                  r.moment = m.$1;
                  r.heure = null;
                }),
                child: Container(
                  padding: const EdgeInsets.symmetric(vertical: 9),
                  decoration: BoxDecoration(color: moment.$1 == m.$1 ? AppColors.surface : Colors.transparent, borderRadius: BorderRadius.circular(8)),
                  child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                    Icon(m.$3, size: 15, color: moment.$1 == m.$1 ? AppColors.b7 : AppColors.ink2),
                    const SizedBox(width: 5),
                    Text(m.$2, style: TextStyle(fontFamily: AppTextStyles.fontDisplay, fontSize: 12.5, fontWeight: FontWeight.w700, color: moment.$1 == m.$1 ? AppColors.ink : AppColors.ink2)),
                  ]),
                ),
              ),
            ),
        ]),
      ),
      const SizedBox(height: 16),
      const Text('HEURE', style: _tLabel),
      const SizedBox(height: 8),
      GridView.count(
        crossAxisCount: 4,
        shrinkWrap: true,
        physics: const NeverScrollableScrollPhysics(),
        mainAxisSpacing: 7,
        crossAxisSpacing: 7,
        childAspectRatio: 2.1,
        children: [
          for (final h in moment.$4)
            ApsSlot(
              h,
              state: passee(h, _r.jour) ? ApsSlotState.off : (_r.heure == h ? ApsSlotState.selected : ApsSlotState.free),
              onTap: passee(h, _r.jour) ? null : () => _maj((r) => r.heure = h),
            ),
        ],
      ),
      const SizedBox(height: 20),
      ApsButton(
        label: 'Voir les médecins disponibles',
        icon: Icons.search_rounded,
        onPressed: (_r.jour == null || _r.heure == null)
            ? null
            : () {
                _maj((r) => r.page = 0);
                _aller('resultats');
              },
      ),
    ];
  }

  List<Widget> _questionTypeCentre() {
    const icones = {
      TypeStructure.hopital: (Icons.local_hospital_outlined, _Teinte.bleu),
      TypeStructure.clinique: (Icons.home_work_outlined, _Teinte.vert),
      TypeStructure.centreMedical: (Icons.medical_services_outlined, _Teinte.corail),
      TypeStructure.dispensaire: (Icons.healing_outlined, _Teinte.ambre),
    };
    return [
      const _Illustration(Icons.local_hospital_rounded, _Teinte.bleu),
      const Text("Quel type d'établissement ?", style: _tQuestion),
      const SizedBox(height: 6),
      const Text('Pour une urgence, choisissez « Hôpital ».', style: _tSous),
      const SizedBox(height: 16),
      for (final e in icones.entries)
        _CarteChoix(
          icone: e.value.$1,
          teinte: e.value.$2,
          titre: e.key.libelle,
          selectionne: _r.ctype == e.key.toApi(),
          onTap: () => _repondre((r) => r.ctype = e.key.toApi()),
        ),
      _CarteChoix(icone: Icons.grid_view_rounded, teinte: _Teinte.ambre, titre: 'Peu importe', sous: 'Voir tous les établissements', selectionne: _r.ctype == 'tous', onTap: () => _repondre((r) => r.ctype = 'tous')),
    ];
  }

  List<Widget> _questionPharmacie() => [
        const _Illustration(Icons.local_pharmacy_rounded, _Teinte.vert),
        const Text('Que cherchez-vous ?', style: _tQuestion),
        const SizedBox(height: 6),
        const Text('Les pharmacies de garde sont celles du tour en cours.', style: _tSous),
        const SizedBox(height: 16),
        _CarteChoix(icone: Icons.place_outlined, titre: 'Une pharmacie proche', sous: 'Autour de moi ou dans ma ville', selectionne: _r.pbesoin == 'proche', onTap: () => _repondre((r) => r.pbesoin = 'proche')),
        _CarteChoix(icone: Icons.nightlight_outlined, teinte: _Teinte.ambre, titre: 'De garde maintenant', sous: 'La nuit, le dimanche, les jours fériés', selectionne: _r.pbesoin == 'garde', onTap: () => _repondre((r) => r.pbesoin = 'garde')),
      ];

  List<Widget> _paiement() {
    final m = _r.medecin;
    if (_r.rdvId == null || m == null) {
      return [_AucunRdv(onTap: () => _aller('resultats'))];
    }
    final session = ref.watch(sessionControllerProvider).value;
    final ExecuteurAuthentifie executer = ref.read(sessionControllerProvider.notifier).appelAuthentifie;
    return [
      const Text('Paiement', style: _tQuestion),
      const SizedBox(height: 6),
      const Text('Votre rendez-vous est confirmé dès le paiement. Sans paiement dans le délai, le créneau est libéré.', style: _tSous),
      const SizedBox(height: 14),
      _Recapitulatif(r: _r),
      const SizedBox(height: 14),
      BoutonPayerRdv(
        rdvId: _r.rdvId!,
        executer: executer,
        telephoneInitial: session?.utilisateur.telephone,
        onPaye: () {
          if (mounted) _aller('confirme', remplacer: true);
        },
      ),
      const SizedBox(height: 10),
      ApsNote.text('Vous pouvez aussi payer plus tard depuis « Mes rendez-vous » de votre espace patient, avant la fin du délai.', icon: Icons.schedule_rounded, tone: ApsTone.amber),
    ];
  }
}

/* =====================================================================
 * Questions avec chargement
 * ===================================================================== */

class _QuestionSpecialite extends ConsumerStatefulWidget {
  const _QuestionSpecialite({required this.r, required this.rdv, required this.onChoix});
  final _Reponses r;
  final bool rdv;
  final ValueChanged<_Choix> onChoix;

  @override
  ConsumerState<_QuestionSpecialite> createState() => _QuestionSpecialiteState();
}

class _QuestionSpecialiteState extends ConsumerState<_QuestionSpecialite> {
  List<Specialite>? _specialites;
  String _filtre = '';

  @override
  void initState() {
    super.initState();
    // Nombre de médecins activés par spécialité (pays détecté), 0 compris,
    // la plus fournie d'abord (tri du serveur).
    ref.read(medecinRepositoryProvider).listerSpecialites(avecNombreMedecins: true, paysId: _paysCourant(ref)).then((l) {
      if (mounted) setState(() => _specialites = l);
    }).catchError((_) {
      if (mounted) setState(() => _specialites = const []);
    });
  }

  List<Specialite> get _affichees {
    final liste = _specialites ?? const <Specialite>[];
    final f = _filtre.trim().toLowerCase();
    if (f.isNotEmpty) return liste.where((s) => s.nom.toLowerCase().contains(f)).take(18).toList();
    // Sans saisie : les 9 premières de la liste, déjà triée par le serveur
    // (la spécialité qui a le plus de médecins d'abord).
    return liste.take(9).toList();
  }

  @override
  Widget build(BuildContext context) {
    final affichees = _affichees;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      const Text('Quel médecin cherchez-vous ?', style: _tQuestion),
      const SizedBox(height: 6),
      const Text('Choisissez une spécialité, ou tapez son nom.', style: _tSous),
      const SizedBox(height: 14),
      _ChampRecherche(indice: 'Ex. : pédiatre, dentiste, cardiologue…', onChanged: (v) => setState(() => _filtre = v)),
      // Au-dessus de la grille : toutes les spécialités confondues.
      _ToutesSpecialites(
        total: _specialites?.fold<int>(0, (n, s) => n + (s.nombreMedecins ?? 0)),
        selectionne: widget.r.spec != null && widget.r.spec!.id == null,
        onTap: () => widget.onChoix(const _Choix(null, 'Toutes spécialités')),
      ),
      const SizedBox(height: 10),
      if (_specialites == null)
        const Padding(padding: EdgeInsets.all(20), child: Center(child: CircularProgressIndicator()))
      else if (affichees.isEmpty)
        const Padding(padding: EdgeInsets.all(12), child: Text('Aucune spécialité ne correspond.', style: _tSous))
      else
        GridView.count(
          crossAxisCount: 3,
          shrinkWrap: true,
          physics: const NeverScrollableScrollPhysics(),
          mainAxisSpacing: 8,
          crossAxisSpacing: 8,
          childAspectRatio: 0.86,
          children: [
            for (final s in affichees)
              Builder(builder: (_) {
                final (ic, t) = _iconeSpecialite(s.nom);
                return _Tuile(icone: ic, teinte: t, libelle: s.nom, nombre: s.nombreMedecins ?? 0, selectionne: widget.r.spec?.id == s.specialiteId, onTap: () => widget.onChoix(_Choix(s.specialiteId, s.nom)));
              }),
          ],
        ),
    ]);
  }
}

/// Choix « Toutes les spécialités », placé au-dessus de la grille, avec le
/// nombre total de médecins activés entre parenthèses.
class _ToutesSpecialites extends StatelessWidget {
  const _ToutesSpecialites({required this.total, required this.selectionne, required this.onTap});
  final int? total;
  final bool selectionne;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: selectionne ? AppColors.b0 : AppColors.surface,
      borderRadius: BorderRadius.circular(10),
      child: InkWell(
        borderRadius: BorderRadius.circular(10),
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 13),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(10),
            border: Border.all(color: selectionne ? AppColors.b7 : AppColors.line, width: selectionne ? 1.6 : 1),
          ),
          child: Row(children: [
            const Text('Toutes les spécialités',
                style: TextStyle(fontFamily: AppTextStyles.fontDisplay, fontSize: 14, fontWeight: FontWeight.w700, color: AppColors.ink)),
            if (total != null) ...[
              const SizedBox(width: 8),
              _NbMedecins(total!, compact: true),
            ],
            const Spacer(),
            const Icon(Icons.chevron_right_rounded, color: AppColors.inkSoft),
          ]),
        ),
      ),
    );
  }
}

class _QuestionOu extends ConsumerStatefulWidget {
  const _QuestionOu({required this.r, required this.parcours, required this.onLieu});
  final _Reponses r;
  final ParcoursRecherche parcours;
  final ValueChanged<_Lieu> onLieu;

  @override
  ConsumerState<_QuestionOu> createState() => _QuestionOuState();
}

class _QuestionOuState extends ConsumerState<_QuestionOu> {
  bool _localisation = false;
  String? _erreur;
  String _filtre = '';

  Future<void> _autourDeMoi() async {
    setState(() {
      _localisation = true;
      _erreur = null;
    });
    try {
      final p = await obtenirPositionUtilisateur();
      if (mounted) widget.onLieu(_Lieu.gps(p.latitude, p.longitude));
    } catch (e) {
      if (mounted) setState(() => _erreur = e is PositionIndisponible ? e.message : 'Position introuvable.');
    } finally {
      if (mounted) setState(() => _localisation = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final paysId = _paysCourant(ref);
    // Parcours médecin : villes avec leur nombre de médecins (de la spécialité
    // choisie, s'il y en a une), la plus fournie d'abord. Repli en cas
    // d'erreur : la liste simple des villes du pays.
    final compter = widget.parcours == ParcoursRecherche.rdv || widget.parcours == ParcoursRecherche.medecins;
    final comptees = paysId == null || !compter
        ? null
        : ref.watch(villesAvecNombreMedecinsProvider((paysId: paysId, specialiteId: widget.r.spec?.id)));
    final villesAsync = paysId == null
        ? null
        : (comptees != null && !comptees.hasError ? comptees : ref.watch(villesParPaysProvider(paysId)));
    final villes = villesAsync?.value ?? const <Ville>[];
    final f = _filtre.trim().toLowerCase();
    final liste = villes.where((v) => f.isEmpty || v.nom.toLowerCase().contains(f)).take(f.isEmpty ? 6 : 12).toList();
    final quoi = switch (widget.parcours) {
      ParcoursRecherche.rdv || ParcoursRecherche.medecins => 'les médecins',
      ParcoursRecherche.centres => 'les établissements',
      ParcoursRecherche.pharmacies => 'les pharmacies',
      ParcoursRecherche.labos => 'les laboratoires',
    };

    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      const _Illustration(Icons.place_rounded, _Teinte.ambre),
      const Text('Où cherchez-vous ?', style: _tQuestion),
      const SizedBox(height: 6),
      Text('On vous propose $quoi les plus proches.', style: _tSous),
      const SizedBox(height: 16),
      _CarteChoix(
        icone: Icons.my_location_rounded,
        titre: 'Autour de moi',
        sous: _localisation ? 'Localisation en cours…' : 'Utiliser ma position',
        selectionne: widget.r.ou?.gps ?? false,
        chargement: _localisation,
        onTap: _localisation ? null : _autourDeMoi,
      ),
      if (_erreur != null) ApsNote.text(_erreur!, icon: Icons.location_off_outlined, tone: ApsTone.coral),
      const SizedBox(height: 10),
      const Text('OU CHOISIR UNE VILLE', style: _tLabel),
      const SizedBox(height: 8),
      if (villes.length > 6) _ChampRecherche(indice: 'Rechercher une ville', onChanged: (v) => setState(() => _filtre = v)),
      if (villesAsync?.isLoading ?? false)
        const Padding(padding: EdgeInsets.all(16), child: Center(child: CircularProgressIndicator()))
      else if (liste.isEmpty)
        Padding(
          padding: const EdgeInsets.all(8),
          child: Text(paysId == null ? 'Pays non détecté : utilisez « Autour de moi ».' : 'Aucune ville trouvée.', style: _tSous),
        )
      else
        for (final v in liste)
          _CarteChoix(
            petit: true,
            icone: Icons.location_on_outlined,
            teinte: _Teinte.gris,
            titre: v.nom,
            nombre: v.nombreMedecins,
            selectionne: widget.r.ou?.villeId == v.villeId,
            onTap: () => widget.onLieu(_Lieu.ville(v.villeId, v.nom)),
          ),
    ]);
  }
}

String? _paysCourant(WidgetRef ref) =>
    PaysUtilisateurService.instance.paysId ?? ref.read(sessionControllerProvider).value?.utilisateur.paysId;

class _QuestionExamen extends StatefulWidget {
  const _QuestionExamen({required this.r, required this.onChoix});
  final _Reponses r;
  final ValueChanged<_Choix> onChoix;

  @override
  State<_QuestionExamen> createState() => _QuestionExamenState();
}

class _QuestionExamenState extends State<_QuestionExamen> {
  String _saisie = '';

  @override
  Widget build(BuildContext context) {
    final f = _saisie.trim().toLowerCase();
    final liste = _examens.where((e) => f.isEmpty || e.$2.toLowerCase().contains(f)).toList();
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      const Text('Quel examen devez-vous faire ?', style: _tQuestion),
      const SizedBox(height: 6),
      const Text('On affiche les laboratoires qui le proposent.', style: _tSous),
      const SizedBox(height: 14),
      _ChampRecherche(
        indice: 'Ex. : NFS, glycémie, paludisme…',
        onChanged: (v) => setState(() => _saisie = v),
        onSubmitted: (v) {
          if (v.trim().isNotEmpty) widget.onChoix(_Choix(v.trim(), v.trim()));
        },
      ),
      if (_saisie.trim().isNotEmpty)
        Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: ApsButton(label: 'Chercher « ${_saisie.trim()} »', small: true, variant: ApsButtonVariant.ghost, icon: Icons.search_rounded, onPressed: () => widget.onChoix(_Choix(_saisie.trim(), _saisie.trim()))),
        ),
      GridView.count(
        crossAxisCount: 3,
        shrinkWrap: true,
        physics: const NeverScrollableScrollPhysics(),
        mainAxisSpacing: 8,
        crossAxisSpacing: 8,
        childAspectRatio: 0.98,
        children: [
          for (final e in liste)
            _Tuile(icone: e.$3, teinte: e.$4, libelle: e.$2, selectionne: widget.r.examen?.id == e.$1, onTap: () => widget.onChoix(_Choix(e.$1, e.$2))),
        ],
      ),
      const SizedBox(height: 8),
      TextButton(
        onPressed: () => widget.onChoix(const _Choix(null, 'Tous les examens')),
        child: const Text('Je ne sais pas encore, voir les laboratoires', style: TextStyle(fontFamily: AppTextStyles.fontDisplay, fontWeight: FontWeight.w700, color: AppColors.b7)),
      ),
    ]);
  }
}

/* =====================================================================
 * Résultats
 * ===================================================================== */

/// Ligne de résultat, quel que soit le type d'établissement.
class _Item {
  _Item({required this.id, required this.titre, this.sous, this.photoUrl, required this.icone, this.note, this.nbAvis = 0, this.distanceKm, this.ville, this.tags = const [], this.medecin, this.ouvrir, this.video = false, this.videoPossible = false});
  final String id, titre;
  final String? sous, photoUrl, ville;
  final IconData icone;
  final double? note, distanceKm;
  final int nbAvis;
  final List<(IconData, String, ApsTone)> tags;
  final Medecin? medecin;
  final void Function(BuildContext)? ouvrir;
  final bool video, videoPossible;
}

class _Resultats extends ConsumerStatefulWidget {
  const _Resultats({super.key, required this.parcours, required this.r, required this.aller, required this.onPage, required this.onReserver});
  final ParcoursRecherche parcours;
  final _Reponses r;
  final void Function(String, {bool remplacer}) aller;
  final ValueChanged<int> onPage;
  final ValueChanged<_MedecinChoisi> onReserver;

  @override
  ConsumerState<_Resultats> createState() => _ResultatsState();
}

class _ResultatsState extends ConsumerState<_Resultats> {
  List<_Item>? _liste;
  String? _erreur;

  _Reponses get r => widget.r;
  ParcoursRecherche get p => widget.parcours;

  @override
  void initState() {
    super.initState();
    _chercher();
  }

  Future<void> _chercher() async {
    setState(() {
      _liste = null;
      _erreur = null;
    });
    try {
      final l = await _rechercher();
      if (mounted) setState(() => _liste = l);
    } catch (e) {
      if (mounted) {
        setState(() {
          _liste = const [];
          _erreur = _messageErreur(e);
        });
      }
    }
  }

  Future<List<_Item>> _rechercher() async {
    final paysId = _paysCourant(ref);
    final ou = r.ou;
    final token = ref.read(sessionControllerProvider).value?.accessToken;
    switch (p) {
      case ParcoursRecherche.rdv:
      case ParcoursRecherche.medecins:
        final rdv = p == ParcoursRecherche.rdv;
        final tele = rdv ? r.type == 'teleconsultation' : r.mode == 'teleconsultation';
        final gps = !tele && (ou?.gps ?? false);
        final ville = !tele && ou != null && !ou.gps ? ou.villeId : null;
        final filtres = MedecinFiltres(
          specialiteId: r.spec?.id,
          villeExerciceId: ville,
          paysExerciceId: (gps || ville != null) ? null : paysId,
          latitude: gps ? ou!.lat : null,
          longitude: gps ? ou!.lng : null,
          rayonKm: gps ? _rayonKm : null,
          creneauDate: rdv ? r.jour : null,
          creneauDe: rdv ? r.heure : null,
          creneauA: rdv && r.heure != null ? _plus30(r.heure!) : null,
        );
        var liste = await ref.read(medecinRepositoryProvider).listerMedecins(filtres: filtres, token: token);
        if (tele) liste = liste.where((m) => m.teleconsultationActivee).toList();
        if (rdv) liste = liste.where((m) => m.creneauPropose != null).toList();
        final specFiltree = r.spec?.id != null;
        return [
          for (final m in liste)
            _Item(
              id: m.medecinId,
              titre: _nomMedecin(m),
              sous: specFiltree ? null : m.specialite?.nom,
              photoUrl: m.photoUrl,
              icone: Icons.person_rounded,
              note: m.noteMoyenne,
              nbAvis: m.nombreAvis,
              distanceKm: m.distanceKm,
              ville: m.villeExercice?.nom,
              medecin: m,
              video: tele,
              videoPossible: !rdv && !tele && m.teleconsultationActivee,
              ouvrir: (c) => ouvrirProfilMedecin(c, medecinId: m.medecinId, token: token),
            ),
        ];
      case ParcoursRecherche.pharmacies:
        final repo = ref.read(pharmacieRepositoryProvider);
        final ville = ou != null && !ou.gps ? ou.villeId : null;
        final resultats = await Future.wait([
          repo.listerPharmacies(paysId: ville == null ? paysId : null, villeId: ville),
          repo.listerGardesPharmacie(villeId: ville, instant: DateTime.now()).catchError((_) => <GardePharmacie>[]),
        ]);
        final pharmacies = resultats[0] as List<Pharmacie>;
        final gardes = {for (final g in resultats[1] as List<GardePharmacie>) g.pharmacieId};
        var items = [
          for (final ph in pharmacies)
            (ph, _distanceKm(ph.geolocalisation?.latitude, ph.geolocalisation?.longitude, ou), gardes.contains(ph.pharmacieId)),
        ];
        if (ou?.gps ?? false) items = items.where((e) => e.$2 != null && e.$2! <= _rayonKm).toList();
        if (r.pbesoin == 'garde') items = items.where((e) => e.$3).toList();
        items.sort((a, b) {
          if (a.$3 != b.$3) return a.$3 ? -1 : 1;
          return (a.$2 ?? 0).compareTo(b.$2 ?? 0);
        });
        return [
          for (final (ph, d, garde) in items)
            _Item(
              id: ph.pharmacieId,
              titre: ph.nom,
              photoUrl: ph.imageUrl,
              icone: Icons.local_pharmacy_rounded,
              distanceKm: d,
              ville: ph.ville?.nom,
              tags: [if (garde) (Icons.nightlight_outlined, 'De garde', ApsTone.amber)],
              ouvrir: (c) => ouvrirFichePharmacie(c, ph, deGarde: garde),
            ),
        ];
      case ParcoursRecherche.centres:
        final ville = ou != null && !ou.gps ? ou.villeId : null;
        final type = r.ctype != null && r.ctype != 'tous' ? TypeStructure.fromApi(r.ctype) : null;
        final centres = await ref.read(centreSanteRepositoryProvider).lister(
              filtre: CentresSanteFiltre(paysId: ville == null ? paysId : null, villeId: ville, typeStructure: type),
              token: token,
            );
        var items = [
          for (final c in centres)
            if (c.typeStructure != TypeStructure.laboratoire) (c, _distanceKm(c.geolocalisation?.latitude, c.geolocalisation?.longitude, ou)),
        ];
        if (ou?.gps ?? false) {
          items = items.where((e) => e.$2 != null && e.$2! <= _rayonKm).toList()..sort((a, b) => a.$2!.compareTo(b.$2!));
        }
        return [
          for (final (c, d) in items)
            _Item(
              id: c.structureId,
              titre: c.nom,
              sous: type == null ? c.typeStructure.libelle : null,
              photoUrl: c.imageUrl,
              icone: Icons.local_hospital_rounded,
              distanceKm: d,
              ville: c.ville?.nom,
              ouvrir: (ctx) => ouvrirFicheCentreSante(ctx, c),
            ),
        ];
      case ParcoursRecherche.labos:
        final gps = ou?.gps ?? false;
        final ville = ou != null && !ou.gps ? ou.villeId : null;
        final labos = await ref.read(laboratoireRepositoryProvider).lister(
              filtres: FiltresLaboratoires(paysId: (gps || ville != null) ? null : paysId, villeId: ville, examen: r.examen?.id),
              lat: gps ? ou!.lat : null,
              lng: gps ? ou!.lng : null,
              rayonKm: gps ? _rayonKm.toDouble() : null,
            );
        return [
          for (final l in labos)
            _Item(
              id: l.id,
              titre: l.nom,
              photoUrl: l.imageUrl,
              icone: Icons.biotech_rounded,
              note: l.noteMoyenne,
              nbAvis: l.nbAvis,
              distanceKm: l.distanceKm,
              ville: l.villeNom,
              tags: [
                if (l.nbExamens > 0) (Icons.science_outlined, '${l.nbExamens} examens', ApsTone.green),
                if (r.examen?.id != null) (Icons.check_rounded, r.examen!.libelle, ApsTone.green),
              ],
              ouvrir: (c) => Navigator.of(c).push(MaterialPageRoute(builder: (_) => DetailLaboratoirePage(laboratoireId: l.id, apercu: l))),
            ),
        ];
    }
  }

  List<(IconData, String, String)> get _puces {
    final lieu = r.ou == null ? null : (Icons.place_outlined, r.ou!.libelle, 'ou');
    final tele = r.type == 'teleconsultation';
    switch (p) {
      case ParcoursRecherche.rdv:
        return [
          (Icons.person_outline_rounded, r.qui == 'proche' ? 'Pour un proche' : 'Pour moi', 'qui'),
          (tele ? Icons.videocam_outlined : Icons.home_work_outlined, tele ? 'Téléconsultation' : 'Au cabinet', 'type'),
          (Icons.medical_services_outlined, r.spec?.libelle ?? 'Toutes spécialités', 'spec'),
          if (!tele && lieu != null) lieu,
          (Icons.event_outlined, '${_libelleJour(r.jour)} · ${r.heure ?? ''}', 'quand'),
        ];
      case ParcoursRecherche.medecins:
        return [
          (Icons.medical_services_outlined, r.spec?.libelle ?? 'Toutes spécialités', 'spec'),
          (r.mode == 'teleconsultation' ? Icons.videocam_outlined : Icons.home_work_outlined,
              {'physique': 'Au cabinet', 'teleconsultation': 'Téléconsultation'}[r.mode] ?? 'Peu importe', 'mode'),
          if (r.mode != 'teleconsultation' && lieu != null) lieu,
        ];
      case ParcoursRecherche.centres:
        return [
          (Icons.local_hospital_outlined, r.ctype == null || r.ctype == 'tous' ? 'Tous les établissements' : TypeStructure.fromApi(r.ctype).libelle, 'ctype'),
          ?lieu,
        ];
      case ParcoursRecherche.pharmacies:
        return [
          (r.pbesoin == 'garde' ? Icons.nightlight_outlined : Icons.place_outlined, r.pbesoin == 'garde' ? 'De garde maintenant' : 'La plus proche', 'pbesoin'),
          ?lieu,
        ];
      case ParcoursRecherche.labos:
        return [(Icons.biotech_outlined, r.examen?.libelle ?? 'Tous les examens', 'examen'), ?lieu];
    }
  }

  String _titre(int n) {
    final s = n > 1 ? 's' : '';
    return switch (p) {
      ParcoursRecherche.rdv => '$n médecin$s disponible$s',
      ParcoursRecherche.medecins => '$n médecin$s',
      ParcoursRecherche.centres => '$n établissement$s',
      ParcoursRecherche.pharmacies => r.pbesoin == 'garde' ? '$n pharmacie$s de garde' : '$n pharmacie$s',
      ParcoursRecherche.labos => '$n laboratoire$s',
    };
  }

  @override
  Widget build(BuildContext context) {
    final liste = _liste;
    final chargement = liste == null;
    final n = liste?.length ?? 0;
    final pages = (n / _parPage).ceil().clamp(1, 1 << 20);
    final page = r.page.clamp(0, pages - 1);
    final visibles = chargement ? const <_Item>[] : liste.skip(page * _parPage).take(_parPage).toList();
    final aElargir = switch (p) {
      ParcoursRecherche.rdv => 'quand',
      ParcoursRecherche.medecins => 'spec',
      ParcoursRecherche.centres => 'ctype',
      ParcoursRecherche.pharmacies => 'ou',
      ParcoursRecherche.labos => 'examen',
    };
    final rdv = p == ParcoursRecherche.rdv;

    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(chargement ? 'Recherche en cours…' : _titre(n), style: _tQuestion.copyWith(fontSize: 20)),
      const SizedBox(height: 4),
      const Text('Touchez une puce pour la modifier.', style: _tSous),
      const SizedBox(height: 10),
      Wrap(spacing: 6, runSpacing: 6, children: [
        for (final (ic, texte, etape) in _puces)
          ActionChip(
            avatar: Icon(ic, size: 15, color: AppColors.b7),
            label: Text(texte, style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: AppColors.ink)),
            backgroundColor: AppColors.surface,
            side: const BorderSide(color: AppColors.line),
            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
            visualDensity: VisualDensity.compact,
            onPressed: () => widget.aller(etape),
          ),
      ]),
      const SizedBox(height: 12),
      if (_erreur != null) ...[
        ApsNote.text(_erreur!, icon: Icons.error_outline_rounded, tone: ApsTone.coral),
        const SizedBox(height: 8),
        ApsButton(label: 'Réessayer', variant: ApsButtonVariant.ghost, onPressed: _chercher),
      ],
      if (chargement)
        for (var i = 0; i < 3; i++)
          Container(height: 104, margin: const EdgeInsets.only(bottom: 10), decoration: BoxDecoration(color: AppColors.segment, borderRadius: BorderRadius.circular(10)))
      else ...[
        if (n == 0 && _erreur == null)
          Container(
            padding: const EdgeInsets.all(16),
            margin: const EdgeInsets.only(bottom: 10),
            decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(10), border: Border.all(color: AppColors.line)),
            child: Column(children: [
              Text(rdv ? "Aucun médecin n'est libre à ce moment-là." : 'Aucun résultat avec ces critères.', textAlign: TextAlign.center, style: _tSous),
              const SizedBox(height: 10),
              ApsButton(label: rdv ? 'Choisir une autre heure' : 'Élargir la recherche', variant: ApsButtonVariant.ghost, onPressed: () => widget.aller(aElargir)),
            ]),
          ),
        for (final item in visibles) _carte(context, item),
        if (pages > 1)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 6),
            child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
              IconButton(onPressed: page == 0 ? null : () => widget.onPage(page - 1), icon: const Icon(Icons.chevron_left_rounded), tooltip: 'Page précédente'),
              Text('${page + 1} / $pages', style: const TextStyle(fontFamily: AppTextStyles.fontDisplay, fontWeight: FontWeight.w800, color: AppColors.ink2)),
              IconButton(onPressed: page == pages - 1 ? null : () => widget.onPage(page + 1), icon: const Icon(Icons.chevron_right_rounded), tooltip: 'Page suivante'),
            ]),
          ),
      ],
      if (rdv && !chargement)
        Container(
          margin: const EdgeInsets.only(top: 6),
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(color: AppColors.b0, borderRadius: BorderRadius.circular(10), border: Border.all(color: AppColors.b1)),
          child: Row(children: [
            const _Pastille(Icons.send_rounded, _Teinte.vert, taille: 38),
            const SizedBox(width: 10),
            const Expanded(
              child: Text.rich(TextSpan(children: [
                TextSpan(text: 'Aucun ne vous convient ?\n', style: TextStyle(fontWeight: FontWeight.w800, color: AppColors.ink)),
                TextSpan(text: 'Les médecins libres à cette heure vous répondront.'),
              ]), style: TextStyle(fontSize: 12.5, color: AppColors.ink2, height: 1.35)),
            ),
            const SizedBox(width: 8),
            ApsButton(
              label: 'Diffuser',
              small: true,
              expand: false,
              variant: ApsButtonVariant.ghost,
              onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const DemandeRapidePage())),
            ),
          ]),
        ),
    ]);
  }

  Widget _carte(BuildContext context, _Item item) {
    final rdv = p == ParcoursRecherche.rdv;
    final medecin = item.medecin;
    final meta = <Widget>[
      if (item.nbAvis > 0 && item.note != null)
        _meta(Icons.star_rounded, '${item.note!.toStringAsFixed(1).replaceAll('.', ',')} (${item.nbAvis})', couleur: AppColors.star),
      if (item.video)
        _meta(Icons.videocam_outlined, 'Vidéo')
      else if (item.distanceKm != null)
        _meta(Icons.place_outlined, '${item.distanceKm!.toStringAsFixed(1).replaceAll('.', ',')} km')
      else if (item.ville != null && item.ville!.isNotEmpty)
        _meta(Icons.place_outlined, item.ville!),
      if (item.videoPossible) _meta(Icons.videocam_outlined, 'Vidéo possible'),
    ];

    Widget pied;
    if (medecin != null) {
      final tarif = medecin.tarifIndicatif > 0 ? medecin.tarifIndicatif : null;
      pied = Row(children: [
        Expanded(
          child: tarif != null
              ? Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  const Text('Consultation :', style: TextStyle(fontSize: 11.5, color: AppColors.ink3)),
                  Text(_montant(tarif), style: const TextStyle(fontFamily: AppTextStyles.fontDisplay, fontSize: 15, fontWeight: FontWeight.w800, color: AppColors.ink)),
                ])
              : const Text('Tarif communiqué par le médecin', style: TextStyle(fontSize: 12, color: AppColors.ink3)),
        ),
        ApsButton(
          label: rdv ? 'Réserver' : 'Voir le profil',
          trailingIcon: Icons.arrow_forward_rounded,
          small: true,
          expand: false,
          onPressed: rdv
              ? () => widget.onReserver(_MedecinChoisi(
                    id: medecin.medecinId,
                    nom: item.titre,
                    specialite: medecin.specialite?.nom ?? '',
                    photoUrl: medecin.photoUrl,
                    tarif: tarif,
                    creneauId: medecin.creneauPropose!.creneauId,
                    debut: medecin.creneauPropose!.debut,
                  ))
              : () => item.ouvrir?.call(context),
        ),
      ]);
    } else {
      pied = Row(children: [
        Expanded(child: Text(item.ville ?? '', style: const TextStyle(fontSize: 12, color: AppColors.ink3), overflow: TextOverflow.ellipsis)),
        ApsButton(label: 'Voir la fiche', trailingIcon: Icons.arrow_forward_rounded, small: true, expand: false, onPressed: () => item.ouvrir?.call(context)),
      ]);
    }

    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(10), border: Border.all(color: AppColors.line)),
      child: Column(children: [
        InkWell(
          borderRadius: const BorderRadius.vertical(top: Radius.circular(10)),
          onTap: () => item.ouvrir?.call(context),
          child: Padding(
            padding: const EdgeInsets.fromLTRB(12, 12, 12, 10),
            child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              _Photo(url: item.photoUrl, taille: p == ParcoursRecherche.pharmacies ? 58 : 52, icone: item.icone),
              const SizedBox(width: 12),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(item.titre, style: const TextStyle(fontFamily: AppTextStyles.fontDisplay, fontSize: 15, fontWeight: FontWeight.w800, color: AppColors.ink)),
                  if (item.sous != null && item.sous!.isNotEmpty) Text(item.sous!, style: const TextStyle(fontSize: 12.5, color: AppColors.ink2)),
                  if (meta.isNotEmpty) ...[const SizedBox(height: 5), Wrap(spacing: 10, runSpacing: 4, children: meta)],
                  if (item.tags.isNotEmpty) ...[
                    const SizedBox(height: 6),
                    Wrap(spacing: 6, runSpacing: 4, children: [for (final (ic, t, tone) in item.tags) ApsPill(t, icon: ic, tone: tone)]),
                  ],
                ]),
              ),
            ]),
          ),
        ),
        const Divider(height: 1, color: AppColors.line),
        Padding(padding: const EdgeInsets.fromLTRB(12, 9, 12, 10), child: pied),
      ]),
    );
  }

  Widget _meta(IconData ic, String texte, {Color couleur = AppColors.ink3}) => Row(mainAxisSize: MainAxisSize.min, children: [
        Icon(ic, size: 14, color: couleur),
        const SizedBox(width: 3),
        Text(texte, style: const TextStyle(fontSize: 12, color: AppColors.ink2, fontWeight: FontWeight.w600)),
      ]);
}

/* =====================================================================
 * Réservation
 * ===================================================================== */

class _Recapitulatif extends ConsumerWidget {
  const _Recapitulatif({required this.r, this.avecProfil = false});
  final _Reponses r;
  final bool avecProfil;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final m = r.medecin!;
    final tele = r.type == 'teleconsultation';
    Widget ligne(IconData ic, Widget texte) => Padding(
          padding: const EdgeInsets.only(top: 9),
          child: Row(children: [Icon(ic, size: 17, color: AppColors.b7), const SizedBox(width: 9), Expanded(child: texte)]),
        );
    return Container(
      padding: const EdgeInsets.all(13),
      decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(10), border: Border.all(color: AppColors.line)),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          _Photo(url: m.photoUrl, taille: 44, icone: Icons.person_rounded),
          const SizedBox(width: 10),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(m.nom, style: const TextStyle(fontFamily: AppTextStyles.fontDisplay, fontSize: 14.5, fontWeight: FontWeight.w800, color: AppColors.ink)),
              if (m.specialite.isNotEmpty) Text(m.specialite, style: const TextStyle(fontSize: 12.5, color: AppColors.ink2)),
            ]),
          ),
          if (avecProfil)
            ApsButton(
              label: 'Voir le profil',
              small: true,
              expand: false,
              variant: ApsButtonVariant.ghost,
              onPressed: () => ouvrirProfilMedecin(context, medecinId: m.id, token: ref.read(sessionControllerProvider).value?.accessToken),
            ),
        ]),
        ligne(Icons.event_outlined, Text(m.debut != null ? _dateHeure(m.debut!) : '${_libelleJour(r.jour)} à ${r.heure}', style: const TextStyle(fontWeight: FontWeight.w800, color: AppColors.ink))),
        ligne(
          tele ? Icons.videocam_outlined : Icons.place_outlined,
          Text(tele ? 'Téléconsultation en vidéo' : 'Lieu : précision à venir de la part du médecin',
              style: TextStyle(color: AppColors.ink2, fontStyle: tele ? FontStyle.normal : FontStyle.italic)),
        ),
        if (m.tarif != null) ligne(Icons.account_balance_wallet_outlined, Text('Consultation : ${_montant(m.tarif!)}', style: const TextStyle(color: AppColors.ink2))),
      ]),
    );
  }
}

class _AucunRdv extends StatelessWidget {
  const _AucunRdv({required this.onTap, this.texte = 'Aucun rendez-vous à payer.'});
  final VoidCallback onTap;
  final String texte;

  @override
  Widget build(BuildContext context) => Column(children: [
        const SizedBox(height: 30),
        Text(texte, style: _tSous, textAlign: TextAlign.center),
        const SizedBox(height: 12),
        ApsButton(label: 'Voir les médecins disponibles', variant: ApsButtonVariant.ghost, onPressed: onTap),
      ]);
}

InputDecoration _deco(String label) => InputDecoration(
      labelText: label,
      isDense: true,
      filled: true,
      fillColor: AppColors.surface,
      border: OutlineInputBorder(borderRadius: BorderRadius.circular(10)),
      enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(10), borderSide: const BorderSide(color: AppColors.line)),
    );

class _InfosPatient extends ConsumerStatefulWidget {
  const _InfosPatient({required this.r, required this.onRdvCree, required this.onCreneauPerdu, required this.allerResultats});
  final _Reponses r;
  final ValueChanged<String> onRdvCree;
  final VoidCallback onCreneauPerdu;
  final VoidCallback allerResultats;

  @override
  ConsumerState<_InfosPatient> createState() => _InfosPatientState();
}

class _InfosPatientState extends ConsumerState<_InfosPatient> {
  late final _procheNom = TextEditingController(text: widget.r.procheNom);
  late final _procheAge = TextEditingController(text: widget.r.procheAge);
  late final _motif = TextEditingController(text: widget.r.motif);
  final _prenom = TextEditingController();
  final _nom = TextEditingController();
  final _telephone = TextEditingController();
  final _pin = TextEditingController();
  final _pinConf = TextEditingController();
  final _formCompte = GlobalKey<FormState>();
  bool _cgu = false;
  String? _preuve;
  bool _envoi = false;
  String? _erreur;

  _Reponses get r => widget.r;

  @override
  void dispose() {
    for (final c in [_procheNom, _procheAge, _motif, _prenom, _nom, _telephone, _pin, _pinConf]) {
      c.dispose();
    }
    super.dispose();
  }

  /// Pour un proche : son nom et son âge accompagnent la demande (motif),
  /// le RDV restant rattaché au compte de la personne qui réserve.
  String _motifComplet() {
    final lignes = <String>[];
    if (r.qui == 'proche' && _procheNom.text.trim().isNotEmpty) {
      lignes.add('Rendez-vous pour : ${_procheNom.text.trim()}${_procheAge.text.isNotEmpty ? ' (${_procheAge.text} ans)' : ''}');
    }
    if (_motif.text.trim().isNotEmpty) lignes.add(_motif.text.trim());
    final m = lignes.join('\n');
    return m.length > 500 ? m.substring(0, 500) : m;
  }

  void _memoriser() {
    r.procheNom = _procheNom.text;
    r.procheAge = _procheAge.text;
    r.motif = _motif.text;
  }

  Future<void> _reserver({bool creerCompte = false}) async {
    if (_envoi) return;
    setState(() => _erreur = null);
    if (r.qui == 'proche' && _procheNom.text.trim().isEmpty) {
      setState(() => _erreur = 'Indiquez le nom du proche.');
      return;
    }
    final paysId = _paysCourant(ref);
    if (creerCompte) {
      if (!(_formCompte.currentState?.validate() ?? false)) return;
      if (!_cgu) {
        setState(() => _erreur = "Acceptez les conditions d'utilisation pour continuer.");
        return;
      }
      if (paysId == null) {
        setState(() => _erreur = 'Pays non détecté : réessayez dans un instant.');
        return;
      }
      final config = ref.read(configurationConnexionProvider).value;
      if ((config?.verificationTelephone ?? false) && _preuve == null) {
        setState(() => _erreur = 'Vérifiez votre numéro avec le code reçu.');
        return;
      }
    }
    _memoriser();
    setState(() => _envoi = true);
    final session = ref.read(sessionControllerProvider.notifier);
    try {
      if (creerCompte) {
        await session.appelOuvrantSession((client) => ref.read(authentificationRepositoryProvider).inscrirePatientExpress(
              client: client,
              prenom: _prenom.text.trim(),
              nom: _nom.text.trim(),
              telephone: _telephone.text.trim(),
              paysId: paysId!,
              pin: _pin.text,
              preuveTelephone: _preuve,
            ));
      }
      final motif = _motifComplet();
      final rdv = await session.appelAuthentifie((token) => ref.read(rendezVousRepositoryProvider).creerRendezVous(
            payload: CreerRendezVousPayload(
              medecinId: r.medecin!.id,
              typeRdv: r.type == 'teleconsultation' ? TypeRdv.teleconsultation : TypeRdv.physique,
              creneauId: r.medecin!.creneauId,
              motif: motif.isEmpty ? null : motif,
            ),
            token: token,
          ));
      if (mounted) widget.onRdvCree(rdv.rdvId);
    } catch (e) {
      if (!mounted) return;
      if (_codeHttp(e) == 409) {
        widget.onCreneauPerdu();
        setState(() => _erreur = "Ce créneau vient d'être pris : choisissez un autre médecin ou une autre heure.");
      } else {
        setState(() => _erreur = _messageErreur(e));
      }
    } finally {
      if (mounted) setState(() => _envoi = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (r.medecin == null) {
      return Column(children: [
        if (_erreur != null) ApsNote.text(_erreur!, icon: Icons.error_outline_rounded, tone: ApsTone.coral),
        _AucunRdv(onTap: widget.allerResultats, texte: "Choisissez d'abord un médecin."),
      ]);
    }
    final session = ref.watch(sessionControllerProvider).value;
    final proche = r.qui == 'proche';
    final autreRole = session != null && session.utilisateur.role != RoleUtilisateur.patient;

    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text('Confirmer le rendez-vous', style: _tQuestion.copyWith(fontSize: 20)),
      const SizedBox(height: 6),
      Text('Vérifiez le créneau, puis complétez les infos${proche ? ' du proche' : ''}.', style: _tSous),
      const SizedBox(height: 14),
      _Recapitulatif(r: r, avecProfil: true),
      const SizedBox(height: 14),
      if (proche) ...[
        Row(children: [
          Expanded(flex: 3, child: TextField(controller: _procheNom, decoration: _deco('Nom et prénom du proche'), textCapitalization: TextCapitalization.words)),
          const SizedBox(width: 8),
          Expanded(
            child: TextField(
              controller: _procheAge,
              decoration: _deco('Âge'),
              keyboardType: TextInputType.number,
              maxLength: 3,
              buildCounter: (_, {required currentLength, required isFocused, maxLength}) => null,
            ),
          ),
        ]),
        const SizedBox(height: 10),
      ],
      TextField(controller: _motif, decoration: _deco('Motif (facultatif)').copyWith(hintText: 'Ex. : fièvre depuis 3 jours'), maxLines: 3, minLines: 2, maxLength: 500),
      ApsNote.text('Seul le médecin choisi voit ces informations.', icon: Icons.lock_outline_rounded),
      const SizedBox(height: 12),
      if (_erreur != null) ...[
        ApsNote.text(_erreur!, icon: Icons.error_outline_rounded, tone: ApsTone.coral),
        const SizedBox(height: 10),
      ],
      if (autreRole)
        ApsNote.text("Ce compte n'est pas un compte patient : connectez-vous avec un compte patient pour réserver.", icon: Icons.block_rounded, tone: ApsTone.coral)
      else if (session != null) ...[
        _blocCompte(
          Icons.account_circle_outlined,
          'Réservé avec votre compte',
          Text('${session.utilisateur.prenom} ${session.utilisateur.nom}'.trim() +
              ((session.utilisateur.telephone ?? '').isNotEmpty ? ' · ${session.utilisateur.telephone}' : '')),
        ),
        const SizedBox(height: 12),
        ApsButton(label: 'Continuer vers le paiement', loading: _envoi, onPressed: _envoi ? null : () => _reserver()),
      ] else
        _blocCompte(Icons.lock_outline_rounded, "Votre accès à l'espace patient", _formulaireCompte()),
    ]);
  }

  Widget _blocCompte(IconData ic, String titre, Widget contenu) => Container(
        padding: const EdgeInsets.all(13),
        decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(10), border: Border.all(color: AppColors.line)),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Icon(ic, size: 18, color: AppColors.b7),
            const SizedBox(width: 7),
            Expanded(child: Text(titre, style: const TextStyle(fontFamily: AppTextStyles.fontDisplay, fontSize: 14, fontWeight: FontWeight.w800, color: AppColors.ink))),
          ]),
          const SizedBox(height: 8),
          contenu,
        ]),
      );

  Widget _formulaireCompte() {
    final config = ref.watch(configurationConnexionProvider).value;
    final paysId = _paysCourant(ref);
    final pays = ref.watch(listePaysProvider).value ?? const <Pays>[];
    String? iso2;
    for (final x in pays) {
      if (x.paysId == paysId) iso2 = x.codeIso2;
    }
    String? requis(String? v) => (v == null || v.trim().isEmpty) ? 'Champ obligatoire.' : null;

    return Form(
      key: _formCompte,
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        const Text(
          'Créez votre compte en quelques secondes : vous vous connecterez ensuite avec votre numéro et votre code PIN pour suivre ce rendez-vous.',
          style: TextStyle(fontSize: 12.5, height: 1.4, color: AppColors.ink2),
        ),
        const SizedBox(height: 12),
        Row(children: [
          Expanded(child: TextFormField(controller: _prenom, decoration: _deco('Prénom'), validator: requis, textCapitalization: TextCapitalization.words)),
          const SizedBox(width: 8),
          Expanded(child: TextFormField(controller: _nom, decoration: _deco('Nom'), validator: requis, textCapitalization: TextCapitalization.words)),
        ]),
        const SizedBox(height: 10),
        TextFormField(
          controller: _telephone,
          decoration: _deco('Numéro de téléphone'),
          keyboardType: TextInputType.phone,
          validator: requis,
          onChanged: (_) {
            if (_preuve != null) setState(() => _preuve = null);
          },
        ),
        const SizedBox(height: 10),
        ChampPin(
          controller: _pin,
          label: 'Code PIN (6 chiffres)',
          textInputAction: TextInputAction.next,
          validator: (v) => (v == null || !RegExp(r'^\d{6}$').hasMatch(v)) ? 'Le code PIN compte 6 chiffres.' : null,
        ),
        const SizedBox(height: 10),
        ChampPin(
          controller: _pinConf,
          label: 'Confirmez le code PIN',
          textInputAction: TextInputAction.done,
          validator: (v) => v != _pin.text ? 'Les deux codes PIN ne sont pas identiques.' : null,
        ),
        if (config != null && config.verificationTelephone)
          VerificationTelephone(
            telephone: () => _telephone.text,
            paysIso2: iso2,
            objet: 'inscription',
            canaux: config.canaux,
            preuve: _preuve,
            onPreuve: (p) => setState(() => _preuve = p),
          ),
        const SizedBox(height: 6),
        InkWell(
          borderRadius: BorderRadius.circular(8),
          onTap: () => setState(() => _cgu = !_cgu),
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 6),
            child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              SizedBox(width: 24, height: 24, child: Checkbox(value: _cgu, onChanged: (v) => setState(() => _cgu = v ?? false))),
              const SizedBox(width: 8),
              Expanded(child: TexteAcceptationLegale(style: AppTextStyles.body.copyWith(fontSize: 11.5))),
            ]),
          ),
        ),
        const SizedBox(height: 8),
        ApsButton(label: 'Créer mon compte et continuer', loading: _envoi, onPressed: _envoi ? null : () => _reserver(creerCompte: true)),
      ]),
    );
  }
}

class _Confirmation extends ConsumerStatefulWidget {
  const _Confirmation({required this.r});
  final _Reponses r;

  @override
  ConsumerState<_Confirmation> createState() => _ConfirmationState();
}

class _ConfirmationState extends ConsumerState<_Confirmation> {
  bool _facture = false;

  Future<void> _telechargerFacture() async {
    setState(() => _facture = true);
    try {
      final facture = await ref.read(sessionControllerProvider.notifier).appelAuthentifie(
            (token) => PaiementRepository().obtenirFacture(rdvId: widget.r.rdvId!, token: token),
          );
      await FacturePdfService.partager(facture);
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(_messageErreur(e))));
    } finally {
      if (mounted) setState(() => _facture = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final r = widget.r;
    if (r.medecin == null || r.rdvId == null) return const SizedBox.shrink();
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      const SizedBox(height: 10),
      Center(
        child: Container(
          width: 76,
          height: 76,
          decoration: const BoxDecoration(color: AppColors.b1, shape: BoxShape.circle),
          child: const Icon(Icons.check_rounded, color: AppColors.b7, size: 42),
        ),
      ),
      const SizedBox(height: 14),
      const Text('Rendez-vous confirmé', textAlign: TextAlign.center, style: _tQuestion),
      const SizedBox(height: 6),
      const Text('Le paiement est reçu. Vous retrouvez ce rendez-vous dans votre espace patient.', textAlign: TextAlign.center, style: _tSous),
      const SizedBox(height: 16),
      _Recapitulatif(r: r),
      const SizedBox(height: 16),
      ApsButton(label: 'Télécharger la facture', icon: Icons.download_rounded, loading: _facture, onPressed: _facture ? null : _telechargerFacture),
      const SizedBox(height: 8),
      ApsButton(
        label: 'Voir le profil du médecin',
        variant: ApsButtonVariant.ghost,
        onPressed: () => ouvrirProfilMedecin(context, medecinId: r.medecin!.id, token: ref.read(sessionControllerProvider).value?.accessToken),
      ),
      const SizedBox(height: 8),
      ApsButton(
        label: "Aller à l'accueil",
        variant: ApsButtonVariant.ghost,
        onPressed: () {
          // Parcours terminé : la prochaine prise de RDV repart du début.
          _memoire.remove(ParcoursRecherche.rdv);
          OnboardingPasser.passer(context);
        },
      ),
    ]);
  }
}
