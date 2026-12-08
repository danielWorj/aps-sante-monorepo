// lib/pages/public/urgence/parcours_urgence_page.dart
//
// Parcours « Consultation urgente » (maquette mobile/consultation-urgente.html,
// même parcours que client-plateform/src/components/urgence/ParcoursUrgence.jsx).
// Une question par écran :
//
//   Depuis l'annuaire : spécialité -> ville -> moment (-> jour et heure) ->
//                       médecin (4 mieux notés libres) -> coordonnées -> envoi
//   Depuis une fiche   : moment (-> jour et heure) -> coordonnées -> envoi,
//                       avec le médecin de la fiche s'il est libre ; sinon le
//                       patient peut voir les autres médecins disponibles.
//
// Coordonnées : seulement pour un visiteur (nom + numéro WhatsApp ; un compte
// sans PIN est créé, le lien de paiement arrive sur WhatsApp). Rien n'est payé
// ici : l'équipe appelle d'abord le médecin.

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../components/components.dart';
import '../../../components/ui/aps_skeleton.dart';
import '../../../controllers/authentification_controller.dart';
import '../../../controllers/consultation_urgente_controller.dart';
import '../../../controllers/medecin_controller.dart';
import '../../../controllers/referentiel_controller.dart';
import '../../../models/authentification_models.dart';
import '../../../models/consultation_urgente_models.dart';
import '../../../models/medecin_models.dart';
import '../../../models/referentiel_models.dart';
import '../../../repositories/consultation_urgente_repository.dart' show EnvoiUrgence;
import '../../../repositories/rendez_vous_repository.dart' show ApiException;
import '../../../services/pays_utilisateur_service.dart';
import '../../../utils/marque.dart';
import '../login.dart';
import 'mes_urgences_page.dart';
import 'urgence_ui.dart';

const _indicatifs = {
  'CM': '237', 'GA': '241', 'CG': '242', 'CD': '243', 'TD': '235', 'CF': '236', 'GQ': '240', 'NG': '234',
  'CI': '225', 'SN': '221', 'BJ': '229', 'TG': '228', 'BF': '226', 'ML': '223', 'NE': '227', 'GN': '224',
  'GH': '233', 'RW': '250', 'KE': '254', 'MA': '212', 'DZ': '213', 'TN': '216', 'FR': '33', 'BE': '32',
  'CH': '41', 'CA': '1', 'US': '1',
};

/// (valeur, libellé, sous-titre, icône, teinte, heure de fin pour « passé »)
const _moments = <(String, String, String, IconData, TeinteUrgence, int?)>[
  ('asap', 'Dès que possible', "Le premier créneau libre aujourd'hui", Icons.bolt_rounded, TeinteUrgence.rouge, null),
  ('matin', "Aujourd'hui matin", 'Avant 12:00', Icons.wb_sunny_outlined, TeinteUrgence.ambre, 12),
  ('aprem', "Aujourd'hui après-midi", 'De 12:00 à 17:00', Icons.wb_cloudy_outlined, TeinteUrgence.corail, 17),
  ('soir', "Aujourd'hui soir", 'Après 17:00', Icons.nightlight_outlined, TeinteUrgence.violet, null),
  ('demain', 'Demain', '', Icons.event_rounded, TeinteUrgence.bleu, null),
  ('precis', 'Jour et heure précis', 'Calendrier', Icons.schedule_rounded, TeinteUrgence.gris, null),
];

const _periodes = <(String, String, IconData, List<String>)>[
  ('matin', 'Matin', Icons.wb_sunny_outlined, ['08:00', '08:30', '09:00', '09:30', '10:00', '10:30', '11:00', '11:30']),
  ('aprem', 'Après-midi', Icons.wb_cloudy_outlined, ['12:00', '12:30', '13:00', '13:30', '14:00', '14:30', '15:00', '15:30', '16:00', '16:30']),
  ('soir', 'Soirée', Icons.nightlight_outlined, ['17:00', '17:30', '18:00', '18:30', '19:00', '19:30', '20:00', '20:30']),
];

/// Ouvre le parcours. [medecin] : médecin d'une fiche (parcours court).
Future<void> ouvrirConsultationUrgente(BuildContext context, {Medecin? medecin}) {
  return Navigator.of(context).push(MaterialPageRoute(builder: (_) => ParcoursUrgencePage(medecinFiche: medecin)));
}

class ParcoursUrgencePage extends ConsumerStatefulWidget {
  const ParcoursUrgencePage({super.key, this.medecinFiche});
  final Medecin? medecinFiche;

  @override
  ConsumerState<ParcoursUrgencePage> createState() => _ParcoursUrgencePageState();
}

class _ParcoursUrgencePageState extends ConsumerState<ParcoursUrgencePage> {
  late bool _depuisFiche = widget.medecinFiche != null;
  late final List<String> _pile = [_depuisFiche ? 'quand' : 'spec'];
  final _defilement = ScrollController();

  // Réponses
  late String? _specialiteId = widget.medecinFiche?.specialiteId;
  late String? _specialiteNom = widget.medecinFiche?.specialite?.nom;
  late String? _villeId = widget.medecinFiche?.villeExerciceId;
  late String? _villeNom = widget.medecinFiche?.villeExercice?.nom;
  String? _villePaysId;
  String? _moment;
  String? _jour;
  String _periode = 'matin';
  String? _heure;

  /// Médecin retenu ; null + [_sansMedecin] = « Envoyer sans choisir ».
  MedecinUrgence? _medecin;
  bool _sansMedecin = false;

  // Coordonnées (visiteur)
  final _nom = TextEditingController();
  final _telephone = TextEditingController();
  bool _cgu = false;
  bool _whatsapp = false;

  // Données chargées
  List<Specialite>? _specialites;
  String _filtreSpec = '';
  String _filtreVille = '';
  DisponibilitesUrgence? _dispo;
  String? _erreurDispo;
  bool _ficheIndispo = false;
  bool _recherche = false;

  bool _envoi = false;
  String? _erreur;
  EnvoiUrgence? _resultat;

  String get _etape => _pile.last;

  @override
  void dispose() {
    _defilement.dispose();
    _nom.dispose();
    _telephone.dispose();
    super.dispose();
  }

  Utilisateur? get _utilisateur => ref.read(sessionControllerProvider).value?.utilisateur;
  bool get _connecte => _utilisateur?.role == RoleUtilisateur.patient;

  String? get _paysEffectif =>
      widget.medecinFiche?.paysExerciceId ?? _villePaysId ?? PaysUtilisateurService.instance.paysId ?? _utilisateur?.paysId;

  List<String> get _flux {
    final l = _depuisFiche ? ['quand', 'coord', 'recap'] : ['spec', 'ville', 'quand', 'medecin', 'coord', 'recap'];
    if (_moment == 'precis') l.insert(l.indexOf('quand') + 1, 'precis');
    if (_connecte) l.remove('coord');
    return l;
  }

  String _suivante(String apres) {
    final f = _flux;
    final i = f.indexOf(apres);
    return i >= 0 && i + 1 < f.length ? f[i + 1] : 'recap';
  }

  void _aller(String e) {
    setState(() {
      _erreur = null;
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
    if (_pile.length > 1 && _etape != 'envoyee' && !_envoi) {
      setState(() {
        _erreur = null;
        _pile.removeLast();
      });
    } else {
      Navigator.of(context).maybePop();
    }
  }

  @override
  void initState() {
    super.initState();
    if (!_depuisFiche) _chargerSpecialites();
  }

  /// Spécialités du pays détecté, avec leur nombre de médecins (la plus
  /// fournie d'abord, tri du serveur).
  void _chargerSpecialites() {
    ref
        .read(medecinRepositoryProvider)
        .listerSpecialites(avecNombreMedecins: true, paysId: PaysUtilisateurService.instance.paysId ?? _utilisateur?.paysId)
        .then((l) {
      if (mounted) setState(() => _specialites = l);
    }).catchError((_) {
      if (mounted) setState(() => _specialites = const []);
    });
  }

  /* ----------------------------- Recherche ----------------------------- */

  Future<DisponibilitesUrgence> _chercherDispo({String? medecinId}) {
    return ref.read(consultationUrgenteRepositoryProvider).medecinsDisponibles(
          specialiteId: _specialiteId!,
          villeId: _villeId!,
          moment: _moment!,
          jour: _moment == 'precis' ? _jour : null,
          heure: _moment == 'precis' ? _heure : null,
          medecinId: medecinId,
        );
  }

  Future<void> _chercher() async {
    setState(() {
      _erreur = null;
      _ficheIndispo = false;
    });
    if (_depuisFiche) {
      setState(() => _recherche = true);
      try {
        final r = await _chercherDispo(medecinId: widget.medecinFiche!.medecinId);
        if (!mounted) return;
        setState(() => _dispo = r);
        if (r.medecinDemande != null) {
          setState(() {
            _medecin = r.medecinDemande;
            _sansMedecin = false;
          });
          _aller(_connecte ? 'recap' : 'coord');
        } else {
          setState(() => _ficheIndispo = true);
        }
      } catch (e) {
        if (mounted) setState(() => _erreur = messageErreurUrgence(e));
      } finally {
        if (mounted) setState(() => _recherche = false);
      }
      return;
    }
    setState(() {
      _dispo = null;
      _erreurDispo = null;
      _medecin = null;
      _sansMedecin = false;
    });
    _aller('medecin');
    await _rechargerMedecins();
  }

  Future<void> _rechargerMedecins() async {
    try {
      final r = await _chercherDispo();
      if (mounted) setState(() => _dispo = r);
    } catch (e) {
      if (mounted) setState(() => _erreurDispo = messageErreurUrgence(e));
    }
  }

  void _voirAutresMedecins() {
    setState(() {
      _depuisFiche = false;
      _ficheIndispo = false;
      _medecin = null;
      _dispo = null;
      _erreurDispo = null;
    });
    _aller('medecin');
    _rechargerMedecins();
  }

  void _choisirMoment(String v) {
    setState(() {
      _moment = v;
      _ficheIndispo = false;
    });
    if (v == 'precis') {
      _aller('precis');
      return;
    }
    setState(() {
      _jour = null;
      _heure = null;
    });
    _chercher();
  }

  /* ------------------------------- Envoi ------------------------------- */

  Future<void> _seConnecter() async {
    await Navigator.of(context).push(MaterialPageRoute(
      builder: (routeContext) => LoginScreen(onLoginSuccess: () => Navigator.of(routeContext).pop()),
    ));
    if (!mounted) return;
    if (_connecte) {
      setState(() => _pile.remove('coord'));
      _aller('recap');
    } else if (_utilisateur != null) {
      setState(() => _erreur = "Ce compte n'est pas un compte patient : connectez-vous avec un compte patient pour signaler une urgence.");
    }
  }

  Future<void> _envoyer() async {
    setState(() {
      _envoi = true;
      _erreur = null;
    });
    final repo = ref.read(consultationUrgenteRepositoryProvider);
    final medecinId = _sansMedecin ? null : _medecin?.medecinId;
    final jour = _moment == 'precis' ? _jour : null;
    final heure = _moment == 'precis' ? _heure : null;
    try {
      final EnvoiUrgence r;
      if (_connecte) {
        r = await ref.read(sessionControllerProvider.notifier).appelAuthentifie((token) => repo.signaler(
              specialiteId: _specialiteId!,
              villeId: _villeId!,
              moment: _moment!,
              jour: jour,
              heure: heure,
              medecinId: medecinId,
              token: token,
            ));
      } else {
        r = await repo.signaler(
          specialiteId: _specialiteId!,
          villeId: _villeId!,
          moment: _moment!,
          jour: jour,
          heure: heure,
          medecinId: medecinId,
          nomComplet: _nom.text.trim(),
          telephone: _telephone.text.trim(),
          paysId: _paysEffectif,
        );
      }
      if (!mounted) return;
      ref.invalidate(mesUrgencesProvider);
      setState(() {
        _resultat = r;
        _pile
          ..clear()
          ..add('envoyee');
      });
    } catch (e) {
      if (!mounted) return;
      final code = (e is ApiException) ? (e.donnees?['code']) : null;
      if (code == 'MEDECIN_INDISPONIBLE' && !_depuisFiche) {
        setState(() {
          _medecin = null;
          _dispo = null;
          _erreurDispo = null;
        });
        _aller('medecin');
        setState(() => _erreur = messageErreurUrgence(e));
        _rechargerMedecins();
      } else {
        setState(() => _erreur = messageErreurUrgence(e));
      }
    } finally {
      if (mounted) setState(() => _envoi = false);
    }
  }

  /* ------------------------------ Libellés ----------------------------- */

  String _libelleQuand() {
    if (_moment == 'precis' && _jour != null && _heure != null) return '${libelleJourUrgence(_jour!)} à $_heure';
    for (final m in _moments) {
      if (m.$1 == _moment) return m.$2;
    }
    return '';
  }

  /* ------------------------------- Rendu ------------------------------- */

  @override
  Widget build(BuildContext context) {
    // Reconstruit l'écran quand la session change (connexion en cours de route).
    ref.watch(sessionControllerProvider);
    final flux = _flux;
    final envoyee = _etape == 'envoyee';
    final i = flux.indexOf(_etape);
    final progression = envoyee ? 1.0 : (i < 0 ? 0.0 : (i + 1) / (flux.length + 1));

    return PopScope(
      canPop: _pile.length <= 1 || envoyee,
      onPopInvokedWithResult: (aPoppe, _) {
        if (!aPoppe) _retour();
      },
      child: Scaffold(
        backgroundColor: AppColors.bg,
        body: SafeArea(
          child: Column(children: [
            EnTeteUrgence(
              etape: envoyee ? 'Envoyée' : 'Étape ${(i < 0 ? 0 : i) + 1} sur ${flux.length}',
              progression: progression,
              onRetour: (_pile.length > 1 && !envoyee) ? _retour : null,
              onFermer: () => Navigator.of(context).maybePop(),
            ),
            Expanded(
              child: AnimatedSwitcher(
                duration: const Duration(milliseconds: 180),
                child: ListView(
                  key: ValueKey(_etape),
                  controller: _defilement,
                  padding: const EdgeInsets.fromLTRB(18, 8, 18, 28),
                  children: _ecran(),
                ),
              ),
            ),
          ]),
        ),
      ),
    );
  }

  List<Widget> _ecran() => switch (_etape) {
        'spec' => _ecranSpecialite(),
        'ville' => _ecranVille(),
        'quand' => _ecranQuand(),
        'precis' => _ecranPrecis(),
        'medecin' => _ecranMedecin(),
        'coord' => _ecranCoordonnees(),
        'recap' => _ecranRecap(),
        'envoyee' => _ecranEnvoyee(),
        _ => const [],
      };

  Widget _erreurAffichee() => _erreur == null
      ? const SizedBox.shrink()
      : Padding(padding: const EdgeInsets.only(bottom: 12), child: ApsNote.text(_erreur!, icon: Icons.error_outline_rounded, tone: ApsTone.coral));

  /* ---------------------------- Spécialité ----------------------------- */

  List<Widget> _ecranSpecialite() {
    final liste = _specialites ?? const <Specialite>[];
    final f = _filtreSpec.trim().toLowerCase();
    final generaliste = liste.where((s) => RegExp(r'g[ée]n[ée]ral', caseSensitive: false).hasMatch(s.nom)).firstOrNull;
    final visibles = f.isNotEmpty ? liste.where((s) => s.nom.toLowerCase().contains(f)).take(18).toList() : liste.take(generaliste != null ? 8 : 9).toList();
    void choisir(Specialite s) {
      setState(() {
        _specialiteId = s.specialiteId;
        _specialiteNom = s.nom;
        _villeId = null;
        _villeNom = null;
      });
      _aller('ville');
    }

    return [
      const Text('Quel médecin vous faut-il ?', style: styleQuestionUrgence),
      const SizedBox(height: 6),
      const Text('Choisissez une spécialité.', style: styleSousTitreUrgence),
      const SizedBox(height: 14),
      ChampRechercheUrgence(indice: 'Ex. : pédiatre, dentiste, cardiologue…', onChanged: (v) => setState(() => _filtreSpec = v)),
      if (_specialites == null)
        const Padding(padding: EdgeInsets.all(24), child: Center(child: CircularProgressIndicator()))
      else if (visibles.isEmpty)
        Text('Aucune spécialité ne correspond à « $_filtreSpec ».', style: styleSousTitreUrgence)
      else
        GridView.count(
          crossAxisCount: 3,
          shrinkWrap: true,
          physics: const NeverScrollableScrollPhysics(),
          mainAxisSpacing: 8,
          crossAxisSpacing: 8,
          childAspectRatio: 0.86,
          children: [
            if (f.isEmpty && generaliste != null)
              TuileUrgence(
                icone: Icons.help_outline_rounded,
                teinte: TeinteUrgence.gris,
                libelle: 'Je ne sais pas',
                sous: '→ ${generaliste.nom}',
                selectionne: false,
                onTap: () => choisir(generaliste),
              ),
            for (final (k, s) in visibles.indexed)
              TuileUrgence(
                icone: iconeSpecialiteUrgence(s.nom),
                teinte: TeinteUrgence.values[k % 5],
                libelle: s.nom,
                sous: s.nombreMedecins == null ? null : '${s.nombreMedecins} médecin${(s.nombreMedecins ?? 0) > 1 ? 's' : ''}',
                selectionne: _specialiteId == s.specialiteId,
                onTap: () => choisir(s),
              ),
          ],
        ),
    ];
  }

  /* ------------------------------- Ville ------------------------------- */

  List<Widget> _ecranVille() {
    final paysId = PaysUtilisateurService.instance.paysId ?? _utilisateur?.paysId;
    final comptees = paysId == null ? null : ref.watch(villesAvecNombreMedecinsProvider((paysId: paysId, specialiteId: _specialiteId)));
    final villesAsync = paysId == null ? null : (comptees != null && !comptees.hasError ? comptees : ref.watch(villesParPaysProvider(paysId)));
    final villes = villesAsync?.value ?? const <Ville>[];
    final f = _filtreVille.trim().toLowerCase();
    final liste = villes.where((v) => f.isEmpty || v.nom.toLowerCase().contains(f)).take(f.isEmpty ? 8 : 15).toList();
    final spec = (_specialiteNom ?? 'médecin').toLowerCase();

    return [
      const IllustrationUrgence(Icons.place_rounded, TeinteUrgence.ambre),
      const Text('Dans quelle ville ?', style: styleQuestionUrgence),
      const SizedBox(height: 6),
      const Text('On cherche les médecins de cette ville.', style: styleSousTitreUrgence),
      const SizedBox(height: 14),
      if (villes.length > 8) ChampRechercheUrgence(indice: 'Rechercher une ville', onChanged: (v) => setState(() => _filtreVille = v)),
      if (villesAsync?.isLoading ?? false)
        const Padding(padding: EdgeInsets.all(20), child: Center(child: CircularProgressIndicator()))
      else if (liste.isEmpty)
        Text(paysId == null ? 'Pays non détecté : activez la localisation puis réessayez.' : 'Aucune ville trouvée.', style: styleSousTitreUrgence)
      else
        for (final v in liste)
          CarteChoixUrgence(
            petit: true,
            icone: Icons.location_on_outlined,
            teinte: TeinteUrgence.gris,
            titre: v.nom,
            sous: v.nombreMedecins == null ? null : '${v.nombreMedecins} $spec${(v.nombreMedecins ?? 0) > 1 ? 's' : ''}',
            selectionne: _villeId == v.villeId,
            onTap: () {
              setState(() {
                _villeId = v.villeId;
                _villeNom = v.nom;
                _villePaysId = v.paysId;
              });
              _aller('quand');
            },
          ),
    ];
  }

  /* ------------------------------- Moment ------------------------------ */

  List<Widget> _ecranQuand() {
    final maintenant = DateTime.now();
    final nomFiche = widget.medecinFiche == null ? '' : nomMedecinFiche(widget.medecinFiche!);
    return [
      const Text('Quand voulez-vous être reçu ?', style: styleQuestionUrgence),
      const SizedBox(height: 6),
      Text(
        _depuisFiche ? 'On vérifie que $nomFiche est libre à ce moment-là.' : 'On vous montrera seulement les médecins libres à ce moment-là.',
        style: styleSousTitreUrgence,
      ),
      const SizedBox(height: 14),
      _erreurAffichee(),
      if (_ficheIndispo) _bandeauFicheIndispo(nomFiche, 'à ce moment'),
      for (final m in _moments)
        Builder(builder: (_) {
          final passe = m.$6 != null && maintenant.hour >= m.$6!;
          final sous = m.$1 == 'demain' ? libelleJourUrgence(isoJourUrgence(maintenant.add(const Duration(days: 1))), court: true) : m.$3;
          return CarteChoixUrgence(
            icone: m.$4,
            teinte: m.$5,
            titre: m.$2,
            sous: passe ? 'Déjà passé' : sous,
            selectionne: _moment == m.$1,
            chargement: _recherche && _moment == m.$1,
            onTap: (passe || _recherche) ? null : () => _choisirMoment(m.$1),
          );
        }),
    ];
  }

  Widget _bandeauFicheIndispo(String nom, String quand) => Container(
        margin: const EdgeInsets.only(bottom: 12),
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(color: AppColors.amber100, borderRadius: BorderRadius.circular(10), border: Border.all(color: AppColors.amber500.withValues(alpha: 0.35))),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text.rich(TextSpan(style: const TextStyle(fontSize: 13, height: 1.4, color: AppColors.ink), children: [
            TextSpan(text: nom, style: const TextStyle(fontWeight: FontWeight.w800)),
            TextSpan(text: " n'a pas de créneau libre $quand. Choisissez un autre moment, ou voyez les médecins disponibles."),
          ])),
          const SizedBox(height: 10),
          ApsButton(label: 'Voir les médecins disponibles', small: true, expand: false, variant: ApsButtonVariant.dark, trailingIcon: Icons.arrow_forward_rounded, onPressed: _voirAutresMedecins),
        ]),
      );

  /* --------------------------- Jour et heure --------------------------- */

  List<Widget> _ecranPrecis() {
    final auj = DateTime.now();
    final jours = List.generate(7, (i) => DateTime(auj.year, auj.month, auj.day + i));
    final periode = _periodes.firstWhere((p) => p.$1 == _periode);
    final hm = '${deuxChiffres(auj.hour)}:${deuxChiffres(auj.minute)}';
    bool passee(String h) => _jour == isoJourUrgence(auj) && h.compareTo(hm) <= 0;
    final nomFiche = widget.medecinFiche == null ? '' : nomMedecinFiche(widget.medecinFiche!);

    return [
      const Text('Quel jour, à quelle heure ?', style: styleQuestionUrgence),
      const SizedBox(height: 6),
      const Text("On cherche les médecins libres dans l'heure qui suit l'heure choisie.", style: styleSousTitreUrgence),
      const SizedBox(height: 14),
      _erreurAffichee(),
      if (_ficheIndispo) _bandeauFicheIndispo(nomFiche, 'à cette heure'),
      const Text('JOUR', style: styleLabelUrgence),
      const SizedBox(height: 8),
      SizedBox(
        height: 64,
        child: ListView.separated(
          scrollDirection: Axis.horizontal,
          itemCount: jours.length,
          separatorBuilder: (_, _) => const SizedBox(width: 7),
          itemBuilder: (_, k) {
            final d = jours[k];
            final iso = isoJourUrgence(d);
            final sel = _jour == iso;
            final court = k == 0 ? 'Auj.' : (k == 1 ? 'Demain' : joursCourtsUrgence[d.weekday - 1]);
            return InkWell(
              borderRadius: BorderRadius.circular(10),
              onTap: () => setState(() {
                _jour = iso;
                _heure = null;
                _ficheIndispo = false;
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
      const Text('MOMENT', style: styleLabelUrgence),
      const SizedBox(height: 8),
      Container(
        padding: const EdgeInsets.all(3),
        decoration: BoxDecoration(color: AppColors.segment, borderRadius: BorderRadius.circular(10)),
        child: Row(children: [
          for (final p in _periodes)
            Expanded(
              child: InkWell(
                borderRadius: BorderRadius.circular(8),
                onTap: () => setState(() {
                  _periode = p.$1;
                  _heure = null;
                }),
                child: Container(
                  padding: const EdgeInsets.symmetric(vertical: 9),
                  decoration: BoxDecoration(color: _periode == p.$1 ? AppColors.surface : Colors.transparent, borderRadius: BorderRadius.circular(8)),
                  child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                    Icon(p.$3, size: 15, color: _periode == p.$1 ? AppColors.b7 : AppColors.ink2),
                    const SizedBox(width: 5),
                    Text(p.$2, style: TextStyle(fontFamily: AppTextStyles.fontDisplay, fontSize: 12.5, fontWeight: FontWeight.w700, color: _periode == p.$1 ? AppColors.ink : AppColors.ink2)),
                  ]),
                ),
              ),
            ),
        ]),
      ),
      const SizedBox(height: 16),
      const Text('HEURE', style: styleLabelUrgence),
      const SizedBox(height: 8),
      GridView.count(
        crossAxisCount: 4,
        shrinkWrap: true,
        physics: const NeverScrollableScrollPhysics(),
        mainAxisSpacing: 7,
        crossAxisSpacing: 7,
        childAspectRatio: 2.1,
        children: [
          for (final h in periode.$4)
            ApsSlot(
              h,
              state: (_jour == null || passee(h)) ? ApsSlotState.off : (_heure == h ? ApsSlotState.selected : ApsSlotState.free),
              onTap: (_jour == null || passee(h))
                  ? null
                  : () => setState(() {
                        _heure = h;
                        _ficheIndispo = false;
                      }),
            ),
        ],
      ),
      const SizedBox(height: 20),
      ApsButton(
        label: _depuisFiche ? 'Vérifier la disponibilité' : 'Voir les médecins disponibles',
        icon: Icons.search_rounded,
        loading: _recherche,
        onPressed: (_jour == null || _heure == null || _recherche) ? null : _chercher,
      ),
    ];
  }

  /* ------------------------------ Médecins ----------------------------- */

  List<Widget> _ecranMedecin() {
    final resume = '${_specialiteNom ?? ''} · ${_villeNom ?? ''} · ${_libelleQuand()}';
    if (_erreurDispo != null) {
      return [
        const Text('Recherche impossible', style: styleQuestionUrgence),
        const SizedBox(height: 12),
        ApsNote.text(_erreurDispo!, icon: Icons.error_outline_rounded, tone: ApsTone.coral),
        const SizedBox(height: 16),
        ApsButton(label: 'Choisir un autre moment', variant: ApsButtonVariant.ghost, onPressed: () => _aller('quand')),
      ];
    }
    final dispo = _dispo;
    if (dispo == null) {
      return [
        const Text('Recherche des médecins libres…', style: styleQuestionUrgence),
        const SizedBox(height: 6),
        Text(resume, style: styleSousTitreUrgence),
        const SizedBox(height: 14),
        const ApsSkeletonListe(nombre: 3, padding: EdgeInsets.zero),
      ];
    }
    final liste = dispo.medecins;
    if (liste.isEmpty) {
      return [
        const IllustrationUrgence(Icons.schedule_rounded, TeinteUrgence.ambre),
        const Text('Aucun médecin libre à ce moment', style: styleQuestionUrgence),
        const SizedBox(height: 6),
        Text("$resume. Envoyez quand même votre demande : l'équipe $nomMarque cherche un médecin pour vous et vous répond sur WhatsApp.", style: styleSousTitreUrgence),
        const SizedBox(height: 20),
        ApsButton(
          label: 'Envoyer sans choisir de médecin',
          icon: Icons.send_rounded,
          onPressed: () {
            setState(() {
              _medecin = null;
              _sansMedecin = true;
            });
            _aller(_suivante('medecin'));
          },
        ),
        const SizedBox(height: 8),
        ApsButton(label: 'Choisir un autre moment', variant: ApsButtonVariant.ghost, onPressed: () => _aller('quand')),
      ];
    }
    return [
      Text(liste.length > 1 ? '${liste.length} médecins disponibles' : '1 médecin disponible', style: styleQuestionUrgence),
      const SizedBox(height: 6),
      Text(
        '$resume. Les mieux notés, au tarif de leur profil.'
        '${liste.length > 1 ? " S'il n'est pas disponible, l'équipe vous propose l'un des ${liste.length - 1} autres." : ''}',
        style: styleSousTitreUrgence,
      ),
      const SizedBox(height: 14),
      _erreurAffichee(),
      for (final m in liste)
        CarteMedecinUrgence(
          medecin: m,
          selectionne: _medecin?.medecinId == m.medecinId,
          onChoisir: () {
            setState(() {
              _medecin = m;
              _sansMedecin = false;
            });
            _aller(_suivante('medecin'));
          },
        ),
    ];
  }

  /* ---------------------------- Coordonnées ---------------------------- */

  String? get _indicatif {
    final paysId = _paysEffectif;
    final pays = ref.watch(listePaysProvider).value ?? const <Pays>[];
    for (final p in pays) {
      if (p.paysId == paysId) {
        final i = _indicatifs[p.codeIso2.toUpperCase()];
        return i == null ? null : '+$i';
      }
    }
    return null;
  }

  bool get _coordOk =>
      _nom.text.trim().split(RegExp(r'\s+')).where((s) => s.isNotEmpty).length >= 2 &&
      _telephone.text.replaceAll(RegExp(r'\D'), '').length >= 8 &&
      _cgu &&
      _whatsapp;

  InputDecoration _deco(String label, {String? indice, String? prefixe}) => InputDecoration(
        labelText: label,
        hintText: indice,
        prefixText: prefixe == null ? null : '$prefixe ',
        filled: true,
        fillColor: AppColors.surface,
        isDense: true,
        border: OutlineInputBorder(borderRadius: BorderRadius.circular(10), borderSide: const BorderSide(color: AppColors.line)),
        enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(10), borderSide: const BorderSide(color: AppColors.line)),
      );

  List<Widget> _ecranCoordonnees() {
    final utilisateur = _utilisateur;
    return [
      const IllustrationUrgence(Icons.chat_outlined, TeinteUrgence.vert),
      const Text('Vos coordonnées', style: styleQuestionUrgence),
      const SizedBox(height: 6),
      const Text("La réponse de l'équipe et le lien de paiement arrivent sur WhatsApp.", style: styleSousTitreUrgence),
      const SizedBox(height: 16),
      _erreurAffichee(),
      if (utilisateur != null && !_connecte)
        Padding(
          padding: const EdgeInsets.only(bottom: 12),
          child: ApsNote.text("Vous êtes connecté avec un compte qui n'est pas un compte patient : la demande sera envoyée sous un compte patient lié à ce numéro.",
              icon: Icons.info_outline_rounded, tone: ApsTone.amber),
        ),
      TextField(
        controller: _nom,
        decoration: _deco('Nom et prénom', indice: 'Ex. : Marie Atangana'),
        textCapitalization: TextCapitalization.words,
        maxLength: 200,
        buildCounter: (_, {required currentLength, required isFocused, maxLength}) => null,
        onChanged: (_) => setState(() {}),
      ),
      const SizedBox(height: 10),
      TextField(
        controller: _telephone,
        decoration: _deco('Numéro WhatsApp', indice: '6 77 12 34 56', prefixe: _indicatif),
        keyboardType: TextInputType.phone,
        maxLength: 20,
        buildCounter: (_, {required currentLength, required isFocused, maxLength}) => null,
        onChanged: (_) => setState(() {}),
      ),
      const SizedBox(height: 8),
      CaseUrgence(
        valeur: _cgu,
        onChanged: (v) => setState(() => _cgu = v),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const TexteAcceptationLegale(style: TextStyle(fontSize: 12.5, height: 1.4, color: AppColors.ink2)),
          Text("Un compte $nomMarque est créé avec mon nom et ce numéro ; son code PIN provisoire m'est envoyé sur WhatsApp.", style: const TextStyle(fontSize: 12.5, height: 1.4, color: AppColors.ink2)),
        ]),
      ),
      CaseUrgence(
        valeur: _whatsapp,
        onChanged: (v) => setState(() => _whatsapp = v),
        child: const Text("J'accepte d'être contacté(e) sur WhatsApp pour cette demande.", style: TextStyle(fontSize: 12.5, height: 1.4, color: AppColors.ink2)),
      ),
      const SizedBox(height: 16),
      ApsButton(label: 'Continuer', onPressed: _coordOk ? () => _aller('recap') : null),
      const SizedBox(height: 6),
      Center(
        child: TextButton(
          onPressed: _seConnecter,
          child: const Text("J'ai déjà un compte", style: TextStyle(fontFamily: AppTextStyles.fontDisplay, fontWeight: FontWeight.w700, color: AppColors.b7)),
        ),
      ),
    ];
  }

  /* ------------------------------- Récap ------------------------------- */

  List<Widget> _ecranRecap() {
    final m = _sansMedecin ? null : _medecin;
    final utilisateur = _utilisateur;
    final nomPatient = _connecte ? '${utilisateur?.prenom ?? ''} ${utilisateur?.nom ?? ''}'.trim() : _nom.text.trim();
    final tel = _connecte ? (utilisateur?.telephone ?? '') : '${_indicatif ?? ''} ${_telephone.text.trim()}'.trim();
    final creneau = m?.creneauDebut;

    return [
      const Text('Vérifier et envoyer', style: styleQuestionUrgence),
      const SizedBox(height: 6),
      const Text('Vous ne payez rien maintenant : seulement si le médecin accepte.', style: styleSousTitreUrgence),
      const SizedBox(height: 14),
      if (_erreur != null) ...[
        ApsNote.text(_erreur!, icon: Icons.error_outline_rounded, tone: ApsTone.coral),
        if (!_connecte && RegExp('compte', caseSensitive: false).hasMatch(_erreur!))
          Align(alignment: Alignment.centerLeft, child: TextButton(onPressed: _seConnecter, child: const Text('Se connecter'))),
        const SizedBox(height: 10),
      ],
      Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(10), border: Border.all(color: AppColors.line)),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(children: [
            if (m == null)
              const PastilleUrgence(Icons.person_search_outlined, TeinteUrgence.ambre, taille: 44)
            else
              PhotoMedecinUrgence(url: m.photoUrl, taille: 44),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(m == null ? "Médecin à trouver par l'équipe" : m.nomComplet, style: styleTitreCarteUrgence),
                const SizedBox(height: 2),
                Text(
                  m == null
                      ? '${_specialiteNom ?? ''} · ${_villeNom ?? ''}'
                      : '${_specialiteNom ?? ''} · ${m.nombreAvis > 0 ? '${noteLisible(m.noteMoyenne)} ★' : 'Nouveau'}',
                  style: const TextStyle(fontSize: 12.5, color: AppColors.ink2),
                ),
              ]),
            ),
          ]),
          const Divider(height: 22, color: AppColors.line),
          LigneRecapUrgence(
            icone: Icons.event_outlined,
            texte: '${_libelleQuand()}${creneau != null ? ' · ${deuxChiffres(creneau.hour)}:${deuxChiffres(creneau.minute)}' : ''}',
            gras: true,
            onModifier: () => _aller('quand'),
          ),
          LigneRecapUrgence(icone: Icons.place_outlined, texte: 'Cabinet, ${_villeNom ?? ''} · adresse après paiement'),
          if (m != null)
            LigneRecapUrgence(
              icone: Icons.account_balance_wallet_outlined,
              texte: 'Consultation : ${montantUrgence(m)}',
              onModifier: _depuisFiche ? null : () => _aller('medecin'),
            ),
          LigneRecapUrgence(
            icone: Icons.person_outline_rounded,
            texte: [if (nomPatient.isNotEmpty) nomPatient, if (tel.isNotEmpty) tel].join(' · '),
            gras: true,
            onModifier: _connecte ? null : () => _aller('coord'),
          ),
        ]),
      ),
      const SizedBox(height: 12),
      ApsNote.text("L'équipe $nomMarque ne voit que votre nom, votre numéro et cette demande.", icon: Icons.lock_outline_rounded),
      const SizedBox(height: 8),
      ApsNote.text('Urgence vitale : appelez immédiatement les secours.', icon: Icons.call_rounded, tone: ApsTone.coral),
      const SizedBox(height: 18),
      ApsButton(
        label: _envoi ? 'Envoi…' : 'Envoyer ma demande urgente',
        icon: Icons.send_rounded,
        variant: ApsButtonVariant.red,
        loading: _envoi,
        onPressed: _envoi ? null : _envoyer,
      ),
    ];
  }

  /* ------------------------------ Envoyée ------------------------------ */

  List<Widget> _ecranEnvoyee() {
    final u = _resultat?.urgence;
    final qui = u?.medecinChoisi?.nomComplet ?? 'un médecin';
    return [
      const SizedBox(height: 12),
      Center(
        child: Container(
          width: 72,
          height: 72,
          decoration: const BoxDecoration(color: AppColors.b1, shape: BoxShape.circle),
          child: const Icon(Icons.check_rounded, color: AppColors.b7, size: 38),
        ),
      ),
      const SizedBox(height: 16),
      const Text('Demande transmise', textAlign: TextAlign.center, style: styleQuestionUrgence),
      const SizedBox(height: 6),
      Text(
        "L'équipe $nomMarque contacte $qui maintenant. Réponse sur WhatsApp${(u?.numero ?? '').isNotEmpty ? ' (demande ${u!.numero})' : ''}."
        "${(_resultat?.compteCree ?? false) ? ' Votre code PIN provisoire vous y a aussi été envoyé : vous le changerez à votre première connexion.' : ''}",
        textAlign: TextAlign.center,
        style: styleSousTitreUrgence,
      ),
      const SizedBox(height: 20),
      const EtapesSuiteUrgence(faites: 1),
      const SizedBox(height: 24),
      if (_connecte) ...[
        ApsButton(
          label: 'Suivre ma demande',
          icon: Icons.track_changes_rounded,
          onPressed: () => Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => const MesUrgencesPage())),
        ),
        const SizedBox(height: 8),
      ],
      ApsButton(label: 'Fermer', variant: _connecte ? ApsButtonVariant.ghost : ApsButtonVariant.primary, onPressed: () => Navigator.of(context).maybePop()),
    ];
  }
}
