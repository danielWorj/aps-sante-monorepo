// lib/components/ui/aps_skeleton.dart
//
// Écrans squelettes (skeleton screens) avec effet shimmer : pendant le
// chargement, la forme de la page s'affiche tout de suite (blocs gris
// traversés par un reflet lent) au lieu d'un simple rond qui tourne.
// L'attente paraît plus courte et la page ne « saute » pas à l'arrivée
// des données.
//
//   ApsSkeletonListe()            liste de cartes (annuaires, rendez-vous…)
//   ApsSkeletonFiche()            fiche détaillée (image + lignes)
//   ApsShimmer(child: ...)        reflet sur n'importe quelle forme faite
//                                 d'ApsSkeletonBloc

import 'package:flutter/material.dart';

import '../style/colors.dart';

const Color _fondBloc = AppColors.segment;
const Color _reflet = Color(0xFFF6F9F7);

/// Fait passer un reflet lent sur ses enfants (les blocs gris).
class ApsShimmer extends StatefulWidget {
  final Widget child;
  const ApsShimmer({super.key, required this.child});

  @override
  State<ApsShimmer> createState() => _ApsShimmerState();
}

class _ApsShimmerState extends State<ApsShimmer> with SingleTickerProviderStateMixin {
  late final AnimationController _anim =
      AnimationController(vsync: this, duration: const Duration(milliseconds: 1400))..repeat();

  @override
  void dispose() {
    _anim.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    // Animations réduites (accessibilité) : blocs fixes, sans reflet.
    if (MediaQuery.maybeDisableAnimationsOf(context) ?? false) return widget.child;
    return AnimatedBuilder(
      animation: _anim,
      child: widget.child,
      builder: (context, child) => ShaderMask(
        blendMode: BlendMode.srcATop,
        shaderCallback: (rect) => LinearGradient(
          begin: Alignment.centerLeft,
          end: Alignment.centerRight,
          colors: const [_fondBloc, _reflet, _fondBloc],
          stops: const [0.35, 0.5, 0.65],
          transform: _Glissement(_anim.value),
        ).createShader(rect),
        child: child,
      ),
    );
  }
}

class _Glissement extends GradientTransform {
  final double t;
  const _Glissement(this.t);

  @override
  Matrix4 transform(Rect bounds, {TextDirection? textDirection}) =>
      Matrix4.translationValues(bounds.width * (t * 2 - 1), 0, 0);
}

/// Bloc gris de base (texte, image, bouton…).
class ApsSkeletonBloc extends StatelessWidget {
  final double? largeur;
  final double hauteur;
  final double rayon;
  const ApsSkeletonBloc({super.key, this.largeur, this.hauteur = 12, this.rayon = 6});

  /// Bloc rond (avatar).
  const ApsSkeletonBloc.rond({super.key, double taille = 48})
      : largeur = taille,
        hauteur = taille,
        rayon = 999;

  @override
  Widget build(BuildContext context) => Container(
        width: largeur,
        height: hauteur,
        decoration: BoxDecoration(color: _fondBloc, borderRadius: BorderRadius.circular(rayon)),
      );
}

/// Carte squelette : avatar + trois lignes, au format des cartes de l'app
/// (rayon 10, bordure fine, sans ombre).
class ApsSkeletonCarte extends StatelessWidget {
  final bool avecImage;
  const ApsSkeletonCarte({super.key, this.avecImage = true});

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: AppColors.surface,
          borderRadius: BorderRadius.circular(10),
          border: Border.all(color: AppColors.line),
        ),
        child: Row(
          children: [
            if (avecImage) ...[const ApsSkeletonBloc.rond(taille: 52), const SizedBox(width: 14)],
            const Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  FractionallySizedBox(widthFactor: .7, child: ApsSkeletonBloc(hauteur: 14)),
                  SizedBox(height: 10),
                  FractionallySizedBox(widthFactor: .45, child: ApsSkeletonBloc(hauteur: 11)),
                  SizedBox(height: 8),
                  FractionallySizedBox(widthFactor: .85, child: ApsSkeletonBloc(hauteur: 11)),
                ],
              ),
            ),
          ],
        ),
      );
}

/// S'adapte à sa place : dans une zone de hauteur fixe (corps de page,
/// onglet), le contenu est coupé en bas ; dans une page qui défile déjà,
/// il prend simplement sa hauteur.
class _Adaptatif extends StatelessWidget {
  final EdgeInsetsGeometry padding;
  final Widget child;
  const _Adaptatif({required this.padding, required this.child});

  @override
  Widget build(BuildContext context) => LayoutBuilder(
        builder: (context, contraintes) {
          final contenu = Padding(padding: padding, child: child);
          if (!contraintes.hasBoundedHeight) return contenu;
          return SingleChildScrollView(physics: const NeverScrollableScrollPhysics(), child: contenu);
        },
      );
}

/// Liste de cartes squelettes (annuaires, rendez-vous, demandes…).
class ApsSkeletonListe extends StatelessWidget {
  final int nombre;
  final bool avecImage;
  final EdgeInsetsGeometry padding;
  const ApsSkeletonListe({
    super.key,
    this.nombre = 5,
    this.avecImage = true,
    this.padding = const EdgeInsets.all(16),
  });

  @override
  Widget build(BuildContext context) {
    final cartes = [
      for (var i = 0; i < nombre; i++) ...[
        if (i > 0) const SizedBox(height: 12),
        ApsSkeletonCarte(avecImage: avecImage),
      ],
    ];
    return Semantics(
      label: 'Chargement',
      child: ApsShimmer(
        child: _Adaptatif(padding: padding, child: Column(mainAxisSize: MainAxisSize.min, children: cartes)),
      ),
    );
  }
}

/// Fiche détaillée squelette : grande image, titre, puces et paragraphes.
class ApsSkeletonFiche extends StatelessWidget {
  const ApsSkeletonFiche({super.key});

  @override
  Widget build(BuildContext context) {
    const contenu = Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisSize: MainAxisSize.min,
      children: [
        ApsSkeletonBloc(hauteur: 200, rayon: 10),
        SizedBox(height: 18),
        FractionallySizedBox(widthFactor: .65, child: ApsSkeletonBloc(hauteur: 20)),
        SizedBox(height: 10),
        FractionallySizedBox(widthFactor: .4, child: ApsSkeletonBloc(hauteur: 13)),
        SizedBox(height: 18),
        Row(children: [
          ApsSkeletonBloc(largeur: 90, hauteur: 28),
          SizedBox(width: 8),
          ApsSkeletonBloc(largeur: 110, hauteur: 28),
        ]),
        SizedBox(height: 22),
        ApsSkeletonBloc(hauteur: 12),
        SizedBox(height: 8),
        ApsSkeletonBloc(hauteur: 12),
        SizedBox(height: 8),
        FractionallySizedBox(widthFactor: .75, child: ApsSkeletonBloc(hauteur: 12)),
        SizedBox(height: 22),
        ApsSkeletonBloc(hauteur: 46, rayon: 10),
      ],
    );
    return Semantics(
      label: 'Chargement',
      child: const ApsShimmer(
        child: _Adaptatif(padding: EdgeInsets.all(16), child: contenu),
      ),
    );
  }
}
