// lib/pages/public/urgence/urgence_ui.dart
//
// Briques visuelles du parcours « Consultation urgente » (style de la
// recherche guidée : cartes rayon 10, bordure fine, sans ombre ni dégradé).

import 'package:flutter/material.dart';

import '../../../components/components.dart';
import '../../../models/consultation_urgente_models.dart';
import '../../../models/medecin_models.dart';
import '../../../repositories/rendez_vous_repository.dart' show ApiException;
import '../../../utils/marque.dart';

/* ------------------------------- Outils -------------------------------- */

String deuxChiffres(int n) => n.toString().padLeft(2, '0');
String isoJourUrgence(DateTime d) => '${d.year}-${deuxChiffres(d.month)}-${deuxChiffres(d.day)}';

const joursCourtsUrgence = ['lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.', 'dim.'];
const _mois = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];

/// « Aujourd'hui », « Demain » ou « mar. 9 déc. » ([court] : toujours la date).
String libelleJourUrgence(String iso, {bool court = false}) {
  final d = DateTime.parse(iso);
  final auj = DateTime.now();
  if (!court) {
    if (iso == isoJourUrgence(auj)) return "Aujourd'hui";
    if (iso == isoJourUrgence(auj.add(const Duration(days: 1)))) return 'Demain';
  }
  return '${joursCourtsUrgence[d.weekday - 1]} ${d.day} ${_mois[d.month - 1]}';
}

/// « mar. 9 déc. à 14:30 » (heure locale).
String dateHeureUrgence(DateTime d) =>
    '${libelleJourUrgence(isoJourUrgence(d))} à ${deuxChiffres(d.hour)}:${deuxChiffres(d.minute)}';

String noteLisible(double? n) => n == null ? '' : n.toStringAsFixed(1).replaceAll('.', ',');

String montantUrgence(MedecinUrgence m) {
  final v = m.tarifIndicatif;
  if (v == null) return '—';
  final s = v.round().toString();
  final b = StringBuffer();
  for (var i = 0; i < s.length; i++) {
    if (i > 0 && (s.length - i) % 3 == 0) b.write(' ');
    b.write(s[i]);
  }
  return '$b ${m.devise ?? 'FCFA'}';
}

String nomMedecinFiche(Medecin m) =>
    'Dr ${m.utilisateur?.prenom ?? ''} ${m.utilisateur?.nom ?? ''}'.replaceAll(RegExp(r'\s+'), ' ').trim();

String messageErreurUrgence(Object e) {
  if (e is ApiException) return e.message;
  try {
    final m = (e as dynamic).message;
    if (m is String && m.isNotEmpty) return m;
  } catch (_) {}
  return 'Une erreur est survenue. Vérifiez votre connexion et réessayez.';
}

IconData iconeSpecialiteUrgence(String nom) {
  final n = nom.toLowerCase();
  if (n.contains('pédiatr') || n.contains('pediatr')) return Icons.child_care_rounded;
  if (n.contains('gynéc') || n.contains('gynec') || n.contains('obst')) return Icons.pregnant_woman_rounded;
  if (n.contains('cardio')) return Icons.monitor_heart_outlined;
  if (n.contains('dent') || n.contains('stomato')) return Icons.sentiment_satisfied_alt_rounded;
  if (n.contains('ophtalm')) return Icons.visibility_outlined;
  if (n.contains('dermat')) return Icons.back_hand_outlined;
  if (n.contains('orl') || n.contains('oto')) return Icons.hearing_rounded;
  if (n.contains('psy')) return Icons.self_improvement_rounded;
  if (RegExp(r'g[ée]n[ée]ral').hasMatch(n)) return Icons.medical_services_outlined;
  return Icons.person_search_outlined;
}

/* ------------------------------- Styles -------------------------------- */

const styleQuestionUrgence = TextStyle(fontFamily: AppTextStyles.fontDisplay, fontSize: 23, height: 1.2, fontWeight: FontWeight.w800, color: AppColors.ink, letterSpacing: -0.4);
const styleSousTitreUrgence = TextStyle(fontFamily: AppTextStyles.fontBody, fontSize: 13.5, height: 1.45, color: AppColors.ink2);
const styleLabelUrgence = TextStyle(fontFamily: AppTextStyles.fontDisplay, fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.ink3, letterSpacing: 0.6);
const styleTitreCarteUrgence = TextStyle(fontFamily: AppTextStyles.fontDisplay, fontSize: 14.5, fontWeight: FontWeight.w800, color: AppColors.ink);

enum TeinteUrgence { vert, ambre, corail, bleu, violet, rouge, gris }

(Color, Color) couleursUrgence(TeinteUrgence t) => switch (t) {
      TeinteUrgence.vert => (AppColors.b1, AppColors.b7),
      TeinteUrgence.ambre => (AppColors.amber100, AppColors.amber700),
      TeinteUrgence.corail => (AppColors.coral100, AppColors.coral600),
      TeinteUrgence.bleu => (AppColors.sky100, AppColors.sky),
      TeinteUrgence.violet => (AppColors.violet100, AppColors.violet),
      TeinteUrgence.rouge => (AppColors.red100, AppColors.dangerDark),
      TeinteUrgence.gris => (AppColors.slotOff, AppColors.ink2),
    };

/* ------------------------------- Briques -------------------------------- */

class PastilleUrgence extends StatelessWidget {
  const PastilleUrgence(this.icone, this.teinte, {super.key, this.taille = 42});
  final IconData icone;
  final TeinteUrgence teinte;
  final double taille;

  @override
  Widget build(BuildContext context) {
    final (fond, fort) = couleursUrgence(teinte);
    return Container(
      width: taille,
      height: taille,
      decoration: BoxDecoration(color: fond, borderRadius: BorderRadius.circular(taille * 0.3)),
      child: Icon(icone, color: fort, size: taille * 0.5),
    );
  }
}

/// Illustration plate en tête de question.
class IllustrationUrgence extends StatelessWidget {
  const IllustrationUrgence(this.icone, this.teinte, {super.key});
  final IconData icone;
  final TeinteUrgence teinte;

  @override
  Widget build(BuildContext context) {
    final (fond, fort) = couleursUrgence(teinte);
    return Padding(
      padding: const EdgeInsets.only(bottom: 14, top: 4),
      child: Align(
        alignment: Alignment.centerLeft,
        child: Container(
          width: 64,
          height: 64,
          decoration: BoxDecoration(color: fond, shape: BoxShape.circle),
          child: Icon(icone, color: fort, size: 30),
        ),
      ),
    );
  }
}

/// En-tête : retour, progression, fermer.
class EnTeteUrgence extends StatelessWidget {
  const EnTeteUrgence({super.key, required this.etape, required this.progression, this.onRetour, required this.onFermer});
  final String etape;
  final double progression;
  final VoidCallback? onRetour;
  final VoidCallback onFermer;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(8, 6, 8, 6),
      child: Row(children: [
        IconButton(onPressed: onRetour, icon: const Icon(Icons.chevron_left_rounded, size: 28), tooltip: 'Retour'),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              Container(width: 7, height: 7, decoration: const BoxDecoration(color: AppColors.red, shape: BoxShape.circle)),
              const SizedBox(width: 6),
              const Expanded(
                child: Text('Consultation urgente', style: TextStyle(fontFamily: AppTextStyles.fontDisplay, fontSize: 12, fontWeight: FontWeight.w800, color: AppColors.ink2)),
              ),
              Text(etape, style: const TextStyle(fontFamily: AppTextStyles.fontBody, fontSize: 12, color: AppColors.ink3)),
            ]),
            const SizedBox(height: 6),
            ClipRRect(
              borderRadius: BorderRadius.circular(4),
              child: LinearProgressIndicator(value: progression, minHeight: 5, backgroundColor: AppColors.segment, color: AppColors.b7),
            ),
          ]),
        ),
        IconButton(onPressed: onFermer, icon: const Icon(Icons.close_rounded), tooltip: 'Fermer'),
      ]),
    );
  }
}

/// Carte de choix pleine largeur.
class CarteChoixUrgence extends StatelessWidget {
  const CarteChoixUrgence({
    super.key,
    required this.icone,
    this.teinte = TeinteUrgence.vert,
    required this.titre,
    this.sous,
    this.selectionne = false,
    this.petit = false,
    this.chargement = false,
    required this.onTap,
  });
  final IconData icone;
  final TeinteUrgence teinte;
  final String titre;
  final String? sous;
  final bool selectionne, petit, chargement;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final actif = onTap != null || chargement;
    return Padding(
      padding: const EdgeInsets.only(bottom: 9),
      child: Opacity(
        opacity: actif ? 1 : 0.5,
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
                    ? SizedBox(
                        width: petit ? 34 : 42,
                        height: petit ? 34 : 42,
                        child: const Padding(padding: EdgeInsets.all(10), child: CircularProgressIndicator(strokeWidth: 2.4)),
                      )
                    : PastilleUrgence(icone, teinte, taille: petit ? 34 : 42),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(titre, style: styleTitreCarteUrgence),
                    if (sous != null && sous!.isNotEmpty) ...[
                      const SizedBox(height: 2),
                      Text(sous!, style: const TextStyle(fontFamily: AppTextStyles.fontBody, fontSize: 12.5, color: AppColors.ink2)),
                    ],
                  ]),
                ),
                const Icon(Icons.chevron_right_rounded, color: AppColors.ink3),
              ]),
            ),
          ),
        ),
      ),
    );
  }
}

/// Tuile de grille (spécialité).
class TuileUrgence extends StatelessWidget {
  const TuileUrgence({super.key, required this.icone, required this.teinte, required this.libelle, this.sous, required this.selectionne, required this.onTap});
  final IconData icone;
  final TeinteUrgence teinte;
  final String libelle;
  final String? sous;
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
            PastilleUrgence(icone, teinte, taille: 38),
            const SizedBox(height: 7),
            Text(libelle,
                textAlign: TextAlign.center,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(fontFamily: AppTextStyles.fontDisplay, fontSize: 12, height: 1.2, fontWeight: FontWeight.w700, color: AppColors.ink)),
            if (sous != null) ...[
              const SizedBox(height: 4),
              Text(sous!, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 11, color: AppColors.ink3)),
            ],
          ]),
        ),
      ),
    );
  }
}

class ChampRechercheUrgence extends StatelessWidget {
  const ChampRechercheUrgence({super.key, required this.indice, required this.onChanged});
  final String indice;
  final ValueChanged<String> onChanged;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: TextField(
        onChanged: onChanged,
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

class PhotoMedecinUrgence extends StatelessWidget {
  const PhotoMedecinUrgence({super.key, this.url, this.taille = 52});
  final String? url;
  final double taille;

  @override
  Widget build(BuildContext context) {
    final repli = Container(
      color: AppColors.b1,
      alignment: Alignment.center,
      child: Icon(Icons.person_rounded, color: AppColors.b7, size: taille * 0.5),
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

/// Note du médecin, ou « Nouveau sur … » sans avis.
class NoteMedecinUrgence extends StatelessWidget {
  const NoteMedecinUrgence(this.medecin, {super.key});
  final MedecinUrgence medecin;

  @override
  Widget build(BuildContext context) {
    if (medecin.nombreAvis == 0) {
      return Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
        decoration: BoxDecoration(color: AppColors.violet100, borderRadius: BorderRadius.circular(999)),
        child: const Text('Nouveau sur $nomMarque', style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: AppColors.violet700)),
      );
    }
    return Row(mainAxisSize: MainAxisSize.min, children: [
      const Icon(Icons.star_rounded, size: 15, color: AppColors.star),
      const SizedBox(width: 3),
      Text(noteLisible(medecin.noteMoyenne), style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w800, color: AppColors.ink)),
      Text(' (${medecin.nombreAvis} avis)', style: const TextStyle(fontSize: 12, color: AppColors.ink3)),
    ]);
  }
}

/// Carte d'un médecin disponible (photo, note, créneau, tarif, « Choisir »).
class CarteMedecinUrgence extends StatelessWidget {
  const CarteMedecinUrgence({super.key, required this.medecin, required this.selectionne, required this.onChoisir});
  final MedecinUrgence medecin;
  final bool selectionne;
  final VoidCallback onChoisir;

  @override
  Widget build(BuildContext context) {
    final debut = medecin.creneauDebut;
    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.all(13),
      decoration: BoxDecoration(
        color: selectionne ? AppColors.b0 : AppColors.surface,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: selectionne ? AppColors.b7 : AppColors.line, width: selectionne ? 1.6 : 1),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          PhotoMedecinUrgence(url: medecin.photoUrl),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(medecin.nomComplet, style: styleTitreCarteUrgence),
              const SizedBox(height: 4),
              NoteMedecinUrgence(medecin),
              if (debut != null) ...[
                const SizedBox(height: 6),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                  decoration: BoxDecoration(color: AppColors.b1, borderRadius: BorderRadius.circular(999)),
                  child: Text('Libre à ${deuxChiffres(debut.hour)}:${deuxChiffres(debut.minute)}',
                      style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: AppColors.b8)),
                ),
              ],
            ]),
          ),
        ]),
        const Divider(height: 22, color: AppColors.line),
        Row(children: [
          const Text('Consultation : ', style: TextStyle(fontSize: 12.5, color: AppColors.ink3)),
          Expanded(child: Text(montantUrgence(medecin), style: const TextStyle(fontFamily: AppTextStyles.fontDisplay, fontSize: 14, fontWeight: FontWeight.w800, color: AppColors.ink))),
          ApsButton(label: 'Choisir', small: true, expand: false, trailingIcon: Icons.arrow_forward_rounded, onPressed: onChoisir),
        ]),
      ]),
    );
  }
}

/// Case à cocher avec un texte libre (liens légaux compris).
class CaseUrgence extends StatelessWidget {
  const CaseUrgence({super.key, required this.valeur, required this.onChanged, required this.child});
  final bool valeur;
  final ValueChanged<bool> onChanged;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    return InkWell(
      borderRadius: BorderRadius.circular(8),
      onTap: () => onChanged(!valeur),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 6),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          SizedBox(
            width: 32,
            height: 24,
            child: Checkbox(value: valeur, onChanged: (v) => onChanged(v ?? false), activeColor: AppColors.b7, materialTapTargetSize: MaterialTapTargetSize.shrinkWrap),
          ),
          const SizedBox(width: 6),
          Expanded(child: Padding(padding: const EdgeInsets.only(top: 2), child: child)),
        ]),
      ),
    );
  }
}

/// Ligne du récapitulatif (icône, texte, « Modifier »).
class LigneRecapUrgence extends StatelessWidget {
  const LigneRecapUrgence({super.key, required this.icone, required this.texte, this.gras = false, this.onModifier});
  final IconData icone;
  final String texte;
  final bool gras;
  final VoidCallback? onModifier;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 5),
      child: Row(children: [
        Icon(icone, size: 18, color: AppColors.ink3),
        const SizedBox(width: 10),
        Expanded(child: Text(texte, style: TextStyle(fontSize: 13.5, height: 1.35, fontWeight: gras ? FontWeight.w700 : FontWeight.w400, color: AppColors.ink))),
        if (onModifier != null)
          TextButton(
            onPressed: onModifier,
            style: TextButton.styleFrom(padding: const EdgeInsets.symmetric(horizontal: 8), minimumSize: const Size(0, 32), tapTargetSize: MaterialTapTargetSize.shrinkWrap),
            child: const Text('Modifier', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: AppColors.b7)),
          ),
      ]),
    );
  }
}

/// Suite d'une urgence : reçue, appel du médecin, lien WhatsApp, paiement.
class EtapesSuiteUrgence extends StatelessWidget {
  const EtapesSuiteUrgence({super.key, required this.faites});

  /// Nombre d'étapes déjà franchies (1 à 4).
  final int faites;

  static const _etapes = [
    'Demande reçue',
    "L'équipe appelle le médecin",
    'WhatsApp avec le lien de paiement (valable 24 h)',
    'Paiement, puis confirmation et facture',
  ];

  @override
  Widget build(BuildContext context) {
    return Column(children: [
      for (final (i, e) in _etapes.indexed)
        Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: Row(children: [
            Container(
              width: 26,
              height: 26,
              alignment: Alignment.center,
              decoration: BoxDecoration(
                color: i < faites ? AppColors.b7 : (i == faites ? AppColors.b1 : AppColors.slotOff),
                shape: BoxShape.circle,
              ),
              child: i < faites
                  ? const Icon(Icons.check_rounded, size: 16, color: Colors.white)
                  : Text('${i + 1}', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: i == faites ? AppColors.b8 : AppColors.ink3)),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Text(e, style: TextStyle(fontSize: 13.5, fontWeight: i <= faites ? FontWeight.w700 : FontWeight.w400, color: i <= faites ? AppColors.ink : AppColors.ink3)),
            ),
          ]),
        ),
    ]);
  }
}
