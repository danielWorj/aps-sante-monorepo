import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:riverpod/riverpod.dart';

// Si votre projet utilise des imports package (ex: package:aps/...),
// remplacez la ligne ci-dessous par :
// import 'package:aps/components/components.dart';
import '../.././../components/components.dart';
import './Confirmationrdv.dart';
import '../../../components/buttons/bouton_payer_rdv.dart';
import '../../../controllers/agenda_controller.dart';
import '../../../controllers/authentification_controller.dart';
import '../../../controllers/offre_rdv_controller.dart' show offreRdvRepositoryProvider;
import '../../../models/offre_rdv_models.dart' show TypeRdvOffre;
import '../../../controllers/paiement_controller.dart';
import '../../../controllers/rendez_vous_controller.dart';
import '../../../models/agenda_models.dart';
import '../../../models/authentification_models.dart';
import '../../../models/rendez_vous_models.dart';
import '../../../models/referentiel_models.dart';
import '../../../repositories/referentiel_repository.dart';
import '../../../repositories/rendez_vous_repository.dart' as rdv_repo show ApiException;
import '../../../utils/api_client.dart';
import '../../../components/ui/aps_skeleton.dart';

/// Container Riverpod utilisé par cet écran.
///
/// ⚠️ Même remarque que dans `Medecinpage.dart` : `rendez_vous_controller.dart`
/// s'appuie sur `package:riverpod/riverpod.dart` (pas `flutter_riverpod`), il
/// n'y a donc pas de `ConsumerWidget`/`WidgetRef` ici — on s'appuie sur un
/// [ProviderContainer] explicite, lu directement (pas de `listen` : cet
/// écran ne fait qu'une seule action ponctuelle, la réservation, dont le
/// résultat est déjà géré localement via [_reservationEnCours]/try-catch).
///
/// Idéal : réutiliser le container global unique de l'app (créé une seule
/// fois dans `main.dart`) via [RendezVousPage.container] plutôt que cette
/// instance de repli, pour partager la même session HTTP/[ApiClient] que
/// `MedecinPage`/`DetailMedecinPage`.
final ProviderContainer rendezVousProviderContainer = ProviderContainer();

/// Un horaire proposé au sein d'un [CreneauJour] — `.slot` de la maquette.
class CreneauHoraire {
  const CreneauHoraire({
    required this.heure,
    this.disponible = true,
    this.creneauId,
    this.debut,
  });

  /// Ex: « 09:00 » (fuseau de l'appareil).
  final String heure;

  /// `false` si le créneau est déjà pris (`.slot.taken` — non sélectionnable).
  final bool disponible;

  /// Identifiant du créneau de l'agenda du médecin (CreneauAgenda), envoyé
  /// tel quel à POST /rendez-vous (`creneau_id`).
  final String? creneauId;

  /// Instant réel de début du créneau.
  final DateTime? debut;
}

/// Un jour proposé dans le sélecteur de dates — `.date-pill` / `.slot-grid`.
class CreneauJour {
  const CreneauJour({required this.date, required this.creneaux});

  final DateTime date;
  final List<CreneauHoraire> creneaux;

  static const List<String> _joursAbreges = [
    'LUN', 'MAR', 'MER', 'JEU', 'VEN', 'SAM', 'DIM',
  ];

  /// Ex: « JEU ».
  String get jourAbrege => _joursAbreges[date.weekday - 1];

  /// Ex: « 28 ».
  int get numeroJour => date.day;

  bool get aDesCreneauxLibres => creneaux.any((c) => c.disponible);

  /// Regroupe les créneaux réservables de l'agenda (déjà triés par heure)
  /// par jour du cabinet (jour et heure affichés tels que déclarés par le
  /// médecin, sans conversion dans le fuseau du téléphone). Seuls les jours qui ont au moins un créneau libre
  /// apparaissent : ce sont les jours de consultation déclarés par le
  /// médecin, moins les créneaux déjà demandés ou confirmés.
  static List<CreneauJour> depuisAgenda(List<CreneauAgenda> creneaux) {
    final parJour = <String, List<CreneauAgenda>>{};
    for (final c in creneaux) {
      parJour.putIfAbsent(c.cleJour, () => []).add(c);
    }
    return [
      for (final liste in parJour.values)
        CreneauJour(
          date: _jourCivil(liste.first.cleJour) ?? liste.first.instantUtc!.toLocal(),
          creneaux: [
            for (final c in liste)
              CreneauHoraire(
                heure: c.libelleHeure,
                creneauId: c.creneauId,
                debut: c.instantUtc!.toLocal(),
              ),
          ],
        ),
    ];
  }
}

/// « AAAA-MM-JJ » -> DateTime civil (minuit local), pour les libellés de
/// jour (« JEU 28 »). `null` si la clé est illisible.
DateTime? _jourCivil(String cle) {
  final m = RegExp(r'^(\d{4})-(\d{2})-(\d{2})$').firstMatch(cle);
  if (m == null) return null;
  return DateTime(int.parse(m[1]!), int.parse(m[2]!), int.parse(m[3]!));
}

/// Codes renvoyés par POST /rendez-vous quand le créneau choisi n'est plus
/// réservable (pris entre-temps par un autre patient, fermé, passé).
const Set<String> _codesCreneauPerdu = {
  'CRENEAU_INDISPONIBLE',
  'CRENEAU_PASSE',
  'CRENEAU_HORS_AGENDA',
  'CRENEAU_INTROUVABLE',
};

/// Option affichée dans le sélecteur « Pays » du formulaire de création
/// de compte intégré à [RendezVousPage] (voir [RendezVousPage.paysDisponibles]).
///
/// [id] doit correspondre au `pays_id` (UUID) attendu par
/// POST /auth/register (référentiel pays côté backend, voir
/// [InscriptionPayload.paysId]) — l'écran charge désormais la vraie
/// liste via [ReferentielRepository.listerPays] dans
/// [_RendezVousPageState._chargerPaysDisponibles] ; [_paysDemo]
/// ci-dessous ne sert plus que de repli visuel pendant le chargement
/// initial ou en cas d'échec réseau (ses `id` NE SONT PAS des UUID
/// valides et ne doivent jamais être envoyés tels quels au backend).
class PaysOption {
  const PaysOption({required this.id, required this.libelle});

  final String id;
  final String libelle;
}

/// Jeu de données de secours (repli UI uniquement, voir doc ci-dessus) —
/// jamais transmis au backend : [_RendezVousPageState._onPaysConfirme]
/// bloque la soumission tant que le référentiel réel n'a pas répondu.
const List<PaysOption> _paysDemo = [
  PaysOption(id: 'cm', libelle: 'Cameroun'),
  PaysOption(id: 'td', libelle: 'Tchad'),
  PaysOption(id: 'cg', libelle: 'Congo'),
  PaysOption(id: 'ga', libelle: 'Gabon'),
  PaysOption(id: 'cf', libelle: 'République centrafricaine'),
  PaysOption(id: 'gq', libelle: 'Guinée équatoriale'),
];

const List<String> _moisFr = [
  'janvier', 'février', 'mars', 'avril', 'mai', 'juin',
  'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre',
];

String _formaterDate(DateTime date) =>
    '${date.day} ${_moisFr[date.month - 1]}';

/// Page publique — **Réserver un créneau**.
///
/// Reproduit l'écran « Réserver un créneau » de la maquette `ui-mobile.html`
/// (device n°9) : bandeau médecin, onglets Profil / Disponibilités / Avis,
/// sélecteur de dates (`date-strip`), grille de créneaux (`slot-grid`),
/// encart d'information sur le paiement sous séquestre (escrow) et une
/// barre d'action fixe en bas d'écran (`sticky-cta`) avec le montant et le
/// bouton « Réserver ce créneau ».
///
/// Consomme désormais la vraie API du module transverse "Gestion des
/// médecins" — périmètre Rendez-vous (`rendez_vous_repository.dart` /
/// `rendez_vous_controller.dart`) :
///   - **Réservation** — [onConfirmerReservation] appelle par défaut
///     POST /rendez-vous via [rendezVousRepositoryProvider], avec un
///     [CreerRendezVousPayload] construit à partir de [medecinId]
///     (jamais un autre médecin : c'est la garantie que le rendez-vous
///     réservé ici est bien lié au praticien affiché à l'écran),
///     [structureId], du type choisi ([TypeRdv.physique] ou
///     [TypeRdv.teleconsultation], sélectionnable seulement si
///     [teleconsultationDisponible] est vrai) et de la date/heure du
///     créneau choisi. Réservé à un compte patient authentifié — [token]
///     est donc requis pour réserver (le patient_id est déduit du token
///     côté backend, jamais saisi ici).
///   - **Créneaux** — par défaut, GET /medecins/:id/agenda?libres=true
///     ([creneauxReservablesProvider] / [chargerCreneauxReservables]) : seuls
///     les jours et horaires déclarés par le médecin et encore libres sont
///     proposés — un créneau déjà demandé par un autre patient (en attente
///     de paiement) ou confirmé n'apparaît pas. [onChargerCreneaux] permet
///     de remplacer ce chargement. Si le créneau est pris entre-temps
///     (409), la grille est rechargée.
///
/// ⚠️ **Patient sans compte** — si [token] est `null` (et qu'aucun
/// [onConfirmerReservation] personnalisé n'est fourni), l'écran affiche
/// directement, sous le sélecteur de créneau, un formulaire compact de
/// création de compte patient (voir [_buildCompteSection]). À la
/// validation du bouton d'action fixe, l'écran :
///   1. appelle POST /auth/register ([AuthentificationRepository.inscrire]) ;
///   2. enchaîne aussitôt sur POST /auth/login via
///      [sessionControllerProvider] pour obtenir un access token (le
///      backend ne renvoie jamais de token sur /register — voir
///      [InscriptionResultat]) ;
///   3. réutilise ce token, sans ressaisie, pour la réservation
///      POST /rendez-vous ci-dessus ([_reservationParDefaut]) ;
///   4. affiche une confirmation unique couvrant à la fois la création
///      du compte et la réservation.
/// Le patient n'a donc à remplir le formulaire et valider **qu'une
/// seule fois**. En cas de compte déjà existant, préférer pousser
/// l'écran de connexion et ne construire [RendezVousPage] qu'une fois
/// [token] connu — [onSeConnecter], si fourni, permet d'offrir ce
/// raccourci directement depuis le formulaire.
///
/// Destinée à être **poussée** depuis la fiche du praticien
/// ([DetailMedecinPage], onglet « Disponibilités ») ou depuis l'annuaire
/// ([MedecinPage], bouton « Prendre rendez-vous »), avec le [Medecin]
/// déjà chargé par ces écrans :
///
/// ```dart
/// Navigator.of(context).push(
///   MaterialPageRoute(
///     builder: (_) => RendezVousPage(
///       container: _container, // même ProviderContainer que MedecinPage
///       token: widget.token!, // patient authentifié
///       medecinId: medecin.medecinId,
///       medecinNom: '${medecin.utilisateur?.prenom ?? ''} ${medecin.utilisateur?.nom ?? ''}',
///       medecinSpecialite: medecin.specialite?.nom ?? '',
///       medecinVille: medecin.villeExercice?.nom,
///       tarifFcfa: medecin.tarifIndicatif.round(),
///       teleconsultationDisponible: medecin.teleconsultationActivee,
///     ),
///   ),
/// );
/// ```
class RendezVousPage extends StatefulWidget {
  const RendezVousPage({
    super.key,
    required this.medecinId,
    required this.medecinNom,
    required this.medecinSpecialite,
    this.container,
    this.token,
    this.medecinVille,
    this.structureId,
    this.tarifFcfa,
    this.teleconsultationDisponible = false,
    this.onChargerCreneaux,
    this.onConfirmerReservation,
    this.onVoirProfil,
    this.onVoirAvis,
    this.paysDisponibles = _paysDemo,
    this.onSeConnecter,
    this.onVoirMesRendezVous,
    this.onRetourAccueil,
  });

  /// Container Riverpod à utiliser (idéalement le même que celui déjà
  /// utilisé par `MedecinPage`/`DetailMedecinPage`, pour partager la même
  /// instance d'[ApiClient]). Si `null`, replie sur
  /// [rendezVousProviderContainer].
  final ProviderContainer? container;

  /// Token de session du patient authentifié. **Requis pour réserver**
  /// (POST /rendez-vous exige déjà "authentifier" côté backend — voir
  /// l'en-tête de [RendezVousRepository]) : si `null` au moment de
  /// confirmer, l'écran affiche un message invitant à se connecter plutôt
  /// que de tenter un appel voué à un 401.
  final String? token;

  /// Identifiant du médecin réservé : c'est ce qui **lie** ce rendez-vous
  /// au bon praticien — transmis tel quel à [onChargerCreneaux] et injecté
  /// dans [CreerRendezVousPayload.medecinId] par la réservation par défaut.
  final String medecinId;

  final String medecinNom;
  final String medecinSpecialite;
  final String? medecinVille;

  /// Cabinet/structure associé au rendez-vous (uniquement pertinent pour un
  /// rendez-vous [TypeRdv.physique] ; laisser `null` pour un médecin en
  /// exercice libéral ou pour une téléconsultation).
  final String? structureId;

  /// Tarif indicatif en FCFA, affiché dans la barre d'action fixe.
  final int? tarifFcfa;

  /// `medecin.teleconsultationActivee` — si `true`, l'écran propose un
  /// choix Physique / Téléconsultation ; sinon le rendez-vous est
  /// systématiquement [TypeRdv.physique] (POST /rendez-vous refuserait de
  /// toute façon une téléconsultation pour un médecin qui ne l'a pas
  /// activée — voir CreerRendezVousPayload).
  final bool teleconsultationDisponible;

  /// Charge les créneaux disponibles pour ce médecin. Si `null`, les
  /// créneaux réservables de son agenda sont chargés
  /// (GET /medecins/:id/agenda?libres=true, voir [CreneauJour.depuisAgenda]).
  final Future<List<CreneauJour>> Function(String medecinId)?
  onChargerCreneaux;

  /// Confirme la réservation du créneau choisi (paiement sous séquestre).
  /// Doit retourner `true` en cas de succès.
  ///
  /// Si `null`, la réservation par défaut appelle réellement
  /// POST /rendez-vous via [rendezVousRepositoryProvider] (voir
  /// [_RendezVousPageState._reservationParDefaut]).
  final Future<bool> Function(CreneauJour jour, CreneauHoraire creneau)?
  onConfirmerReservation;

  /// Retour vers l'onglet « Profil » de la fiche médecin (ex: `Navigator.pop`).
  final VoidCallback? onVoirProfil;

  /// Retour vers l'onglet « Avis » de la fiche médecin.
  final VoidCallback? onVoirAvis;

  /// Options du sélecteur « Pays » du formulaire de création de compte
  /// intégré (voir [PaysOption]) — à brancher sur le référentiel pays
  /// réel de l'app plutôt que la liste de démonstration par défaut
  /// ([_paysDemo]).
  final List<PaysOption> paysDisponibles;

  /// Lien « Déjà un compte ? Se connecter » affiché sous le formulaire
  /// de création de compte (si [token] est `null`), pour les patients
  /// qui préfèrent se connecter plutôt que recréer un compte — typique
  /// implémentation : pousser l'écran de connexion, puis revenir ici
  /// avec un [RendezVousPage.token] renseigné. Le lien n'apparaît que
  /// si ce callback est fourni.
  final VoidCallback? onSeConnecter;

  /// Callback appelé depuis le bouton « Voir mes rendez-vous » de
  /// [ConfirmationRdvPage] (écran affiché après une réservation réussie —
  /// voir [_afficherConfirmation]). Si `null`, l'écran de confirmation
  /// se contente de dépiler la pile jusqu'à la première route.
  final VoidCallback? onVoirMesRendezVous;

  /// Callback appelé depuis le bouton « Retour à l'accueil » de
  /// [ConfirmationRdvPage]. Si `null`, même repli que
  /// [onVoirMesRendezVous] (retour à la première route de la pile).
  final VoidCallback? onRetourAccueil;

  @override
  State<RendezVousPage> createState() => _RendezVousPageState();
}

enum _Etat { chargement, pret, erreur }

class _RendezVousPageState extends State<RendezVousPage> {
  late final ProviderContainer _container =
      widget.container ?? rendezVousProviderContainer;

  // ---------------------------------------------------------------------
  // Référentiel Pays (GET /referentiels/pays — lecture publique, aucun
  // token requis) — alimente le sélecteur « Pays » du formulaire de
  // création de compte avec les vrais `pays_id` (UUID) au lieu des codes
  // ISO2 de démonstration ([_paysDemo]), qui provoquaient une erreur
  // Prisma « invalid input value ... for type uuid » lors de l'inscription.
  //
  // Instancié directement avec un [ApiClient] autonome : cette route est
  // publique, elle n'a pas besoin de partager la session du [_container]
  // riverpod (voir [ReferentielRepository]). Si votre projet expose déjà
  // un `apiClientProvider` Riverpod partagé, vous pouvez remplacer la
  // ligne ci-dessous par `_container.read(apiClientProvider)` pour
  // réutiliser la même instance HTTP que le reste de l'écran.
  late final ReferentielRepository _referentielRepository =
  ReferentielRepository(ApiClient());

  List<PaysOption> _paysCharges = [];
  bool _chargementPays = false;
  String? _erreurPays;

  /// Pays réellement proposés dans le sélecteur : le référentiel chargé
  /// depuis l'API dès qu'il est disponible, sinon
  /// [RendezVousPage.paysDisponibles] (par défaut [_paysDemo]) comme
  /// simple repli d'affichage pendant le chargement ou après un échec
  /// réseau — voir [_onPaysConfirme] qui empêche toute soumission tant
  /// que le référentiel réel n'a pas répondu.
  List<PaysOption> get _paysAffiches =>
      _paysCharges.isNotEmpty ? _paysCharges : widget.paysDisponibles;

  Future<void> _chargerPaysDisponibles() async {
    setState(() => _chargementPays = true);
    try {
      final liste = await _referentielRepository.listerPays(
        statutActivation: StatutActivationPays.actif,
      );
      if (!mounted) return;
      setState(() {
        _paysCharges =
            liste.map((p) => PaysOption(id: p.paysId, libelle: p.nom)).toList();
        _erreurPays = null;
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() => _erreurPays = e.message);
    } finally {
      if (mounted) setState(() => _chargementPays = false);
    }
  }

  final TextEditingController _motifController = TextEditingController();

  // ---------------------------------------------------------------------
  // Formulaire de création de compte intégré (patient sans session) —
  // voir [_buildCompteSection] / [_creerCompteEtSeConnecter].
  // ---------------------------------------------------------------------
  final GlobalKey<FormState> _formCompteKey = GlobalKey<FormState>();
  final TextEditingController _prenomCtrl = TextEditingController();
  final TextEditingController _nomCtrl = TextEditingController();
  final TextEditingController _emailCtrl = TextEditingController();
  final TextEditingController _telephoneCtrl = TextEditingController();
  final TextEditingController _motDePasseCtrl = TextEditingController();
  DateTime? _dateNaissance;
  String? _paysId;
  bool _accepteConditions = false;
  bool _obscurePassword = true;

  /// Access token obtenu localement après une création de compte
  /// réussie via [_creerCompteEtSeConnecter]. `null` tant qu'aucun
  /// compte n'a été créé depuis cet écran — voir [_tokenEffectif].
  String? _tokenLocal;

  _Etat _etat = _Etat.chargement;
  Object? _erreur;

  List<CreneauJour> _jours = const [];
  int _indexJour = 0;
  CreneauHoraire? _creneauChoisi;
  bool _reservationEnCours = false;

  /// Type de rendez-vous choisi — verrouillé sur [TypeRdv.physique] si
  /// [RendezVousPage.teleconsultationDisponible] est faux, ou tant que le
  /// patient n'a pas eu de RDV physique effectué avec ce médecin.
  TypeRdv _typeChoisi = TypeRdv.physique;

  /// Téléconsultation permise (RDV physique déjà effectué avec ce médecin) ?
  /// `false` sans session : un nouveau compte n'a encore eu aucun RDV.
  bool _teleAutorisee = false;

  /// Demande directe (médecin sans créneau libre) : jour + heure proposés
  /// par le patient (heure de la ville du médecin).
  DateTime? _jourPropose;
  TimeOfDay? _heureProposee;

  /// Aucun créneau libre : le patient propose un jour et une heure, le
  /// médecin accepte ou refuse sous 24 h (POST /offres-rdv/directe).
  bool get _modeDemandeDirecte => _jours.every((j) => !j.aDesCreneauxLibres);

  /// Token à utiliser pour les appels authentifiés de cet écran :
  /// [RendezVousPage.token] si le patient était déjà connecté en
  /// arrivant sur l'écran, sinon le token obtenu localement juste après
  /// une création de compte réussie ([_creerCompteEtSeConnecter]) — ce
  /// qui permet de réserver un second créneau sans repasser par le
  /// formulaire d'inscription.
  String? get _tokenEffectif => widget.token ?? _tokenLocal;

  @override
  void initState() {
    super.initState();
    _charger();
    _chargerPaysDisponibles();
    _verifierTeleconsultation();
  }

  /// Téléconsultation possible seulement après un RDV physique effectué
  /// avec ce médecin : sinon l'option « En vidéo » est masquée.
  Future<void> _verifierTeleconsultation() async {
    final token = _tokenEffectif;
    if (!widget.teleconsultationDisponible || token == null) return;
    try {
      final possible = await _container
          .read(rendezVousRepositoryProvider)
          .teleconsultationPossible(widget.medecinId, token: token);
      if (mounted) setState(() => _teleAutorisee = possible);
    } catch (_) {
      // Indisponible : l'option reste masquée (le serveur tranche de toute façon).
    }
  }

  Future<void> _choisirJourPropose() async {
    final maintenant = DateTime.now();
    final choisi = await showDatePicker(
      context: context,
      initialDate: _jourPropose ?? maintenant,
      firstDate: DateTime(maintenant.year, maintenant.month, maintenant.day),
      lastDate: maintenant.add(const Duration(days: 60)),
    );
    if (choisi != null) setState(() => _jourPropose = choisi);
  }

  Future<void> _choisirHeureProposee() async {
    final choisie = await showTimePicker(
      context: context,
      initialTime: _heureProposee ?? const TimeOfDay(hour: 9, minute: 0),
    );
    if (choisie != null) setState(() => _heureProposee = choisie);
  }

  String get _jourProposeApi {
    final d = _jourPropose!;
    return '${d.year}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';
  }

  String get _heureProposeeApi {
    final h = _heureProposee!;
    return '${h.hour.toString().padLeft(2, '0')}:${h.minute.toString().padLeft(2, '0')}';
  }

  /// Envoie la demande directe (après création du compte si nécessaire).
  Future<void> _envoyerDemandeDirecte() async {
    if (_jourPropose == null || _heureProposee == null) {
      _afficherErreur('Choisissez le jour et l\'heure qui vous conviennent.');
      return;
    }
    if (_reservationEnCours) return;
    final besoinDeCreerUnCompte = _tokenEffectif == null;
    if (besoinDeCreerUnCompte && !_formulaireCompteValide()) return;

    setState(() => _reservationEnCours = true);
    var compteVientDetreCree = false;
    try {
      var token = _tokenEffectif;
      if (besoinDeCreerUnCompte) {
        token = await _creerCompteEtSeConnecter();
        compteVientDetreCree = true;
        _tokenLocal = token;
      }
      await _container.read(offreRdvRepositoryProvider).publierDemandeDirecte(
            token: token!,
            medecinId: widget.medecinId,
            typeRdv: _typeChoisi == TypeRdv.teleconsultation
                ? TypeRdvOffre.teleconsultation
                : TypeRdvOffre.physique,
            jour: _jourProposeApi,
            heure: _heureProposeeApi,
            motif: _motifController.text,
          );
      if (!mounted) return;
      setState(() => _reservationEnCours = false);
      await showDialog<void>(
        context: context,
        builder: (c) => AlertDialog(
          title: const Text('Demande envoyée'),
          content: Text(
            '${widget.medecinNom} a 24 h pour accepter ou refuser. Vous serez notifié de sa réponse : '
            "s'il accepte, il vous restera à payer pour confirmer. S'il refuse ou ne répond pas, "
            "vous pourrez choisir un autre médecin ou recevoir les candidatures d'autres médecins.\n\n"
            'Suivez votre demande dans l\'onglet « Demandes » de votre espace patient.',
          ),
          actions: [TextButton(onPressed: () => Navigator.pop(c), child: const Text('OK'))],
        ),
      );
      if (mounted) Navigator.of(context).maybePop();
    } catch (e) {
      if (!mounted) return;
      setState(() => _reservationEnCours = false);
      final message = e is ErreurAuthentification
          ? e.message
          : (e is rdv_repo.ApiException ? e.message : '$e');
      _afficherErreur(
        compteVientDetreCree ? 'Compte créé, mais envoi impossible : $message' : 'Envoi impossible : $message',
      );
    }
  }

  @override
  void dispose() {
    _motifController.dispose();
    _prenomCtrl.dispose();
    _nomCtrl.dispose();
    _emailCtrl.dispose();
    _telephoneCtrl.dispose();
    _motDePasseCtrl.dispose();
    super.dispose();
  }

  Future<void> _charger() async {
    setState(() {
      _etat = _Etat.chargement;
      _erreur = null;
    });
    try {
      final jours = widget.onChargerCreneaux != null
          ? await widget.onChargerCreneaux!(widget.medecinId)
          : CreneauJour.depuisAgenda(
              await chargerCreneauxReservables(
                _container.read(agendaRepositoryProvider),
                widget.medecinId,
                jours: horizonCreneauxReservablesJours,
              ),
            );
      if (!widget.teleconsultationDisponible) {
        _typeChoisi = TypeRdv.physique;
      }
      if (!mounted) return;
      setState(() {
        _jours = jours;
        _indexJour = 0;
        _creneauChoisi = null;
        _etat = _Etat.pret;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _erreur = e;
        _etat = _Etat.erreur;
      });
    }
  }

  void _choisirJour(int index) {
    setState(() {
      _indexJour = index;
      _creneauChoisi = null;
    });
  }

  void _choisirCreneau(CreneauHoraire creneau) {
    if (!creneau.disponible) return;
    setState(() => _creneauChoisi = creneau);
  }

  Future<void> _confirmer() async {
    final creneau = _creneauChoisi;
    if (creneau == null) {
      _afficherErreur('Choisissez un horaire pour continuer.');
      return;
    }
    if (_reservationEnCours) return;

    // Réservation par défaut (pas de onConfirmerReservation personnalisé
    // fourni par le parent) sans session ouverte : le patient doit
    // d'abord valider le formulaire de création de compte affiché plus
    // bas à l'écran (voir _buildCompteSection) — POST /rendez-vous exige
    // déjà "authentifier" côté backend, inutile de tenter un appel voué
    // à un 401.
    final utiliseReservationParDefaut = widget.onConfirmerReservation == null;
    final besoinDeCreerUnCompte =
        utiliseReservationParDefaut && _tokenEffectif == null;

    if (besoinDeCreerUnCompte && !_formulaireCompteValide()) return;

    final jour = _jours[_indexJour];
    setState(() => _reservationEnCours = true);

    bool succes;
    RendezVous? rdvCree;
    var compteVientDetreCree = false;
    try {
      var token = _tokenEffectif;
      if (besoinDeCreerUnCompte) {
        token = await _creerCompteEtSeConnecter();
        compteVientDetreCree = true;
        // Conservé même si la réservation ci-dessous échoue ensuite : le
        // patient ne doit pas avoir à recréer un compte pour retenter.
        _tokenLocal = token;
      }

      succes = widget.onConfirmerReservation != null
          ? await widget.onConfirmerReservation!(jour, creneau)
          : await _reservationParDefaut(
        jour: jour,
        creneau: creneau,
        token: token!,
        onCreee: (rdv) => rdvCree = rdv,
      );
    } on rdv_repo.ApiException catch (e) {
      succes = false;
      final code = e.donnees?['code'];
      if (code is String && _codesCreneauPerdu.contains(code)) {
        // Créneau pris entre-temps par un autre patient (ou fermé) : on
        // recharge la grille pour ne proposer que des créneaux libres.
        _afficherErreur(e.message);
        if (mounted) setState(() => _reservationEnCours = false);
        await _charger();
        return;
      }
      _afficherErreur('Échec de la réservation : ${e.message}');
    } catch (e) {
      succes = false;
      final message = e is ErreurAuthentification ? e.message : '$e';
      _afficherErreur(
        compteVientDetreCree
            ? 'Échec de la création du compte : $message'
            : 'Échec de la réservation : $message',
      );
    }

    if (!mounted) return;
    setState(() => _reservationEnCours = false);
    if (succes) {
      _afficherConfirmation(
        jour,
        creneau,
        rdvCree,
        compteVientDetreCree: compteVientDetreCree,
      );
    }
  }

  /// Contrôle le formulaire de création de compte intégré (patient sans
  /// session) ; affiche le premier problème et renvoie `false`.
  bool _formulaireCompteValide() {
    final formOk = _formCompteKey.currentState?.validate() ?? false;
    if (_dateNaissance == null) {
      _afficherErreur('Merci de renseigner votre date de naissance.');
      return false;
    }
    if (_paysId == null) {
      _afficherErreur('Merci de sélectionner votre pays.');
      return false;
    }
    // Garde-fou : si le référentiel réel n'a pas encore chargé (ou a échoué)
    // et que la sélection provient encore de _paysDemo, son `id` n'est PAS
    // un UUID valide (ex. "cm") et ferait échouer POST /auth/register.
    if (_paysCharges.isEmpty || !_paysCharges.any((p) => p.id == _paysId)) {
      _afficherErreur(
        _chargementPays
            ? 'Chargement de la liste des pays en cours, merci de patienter.'
            : 'Liste des pays indisponible, merci de réessayer.',
      );
      if (!_chargementPays) unawaited(_chargerPaysDisponibles());
      return false;
    }
    if (!_accepteConditions) {
      _afficherErreur(
        "Merci d'accepter les conditions d'utilisation et la politique "
            "de confidentialité.",
      );
      return false;
    }
    return formOk;
  }

  /// Crée le compte patient (POST /auth/register) puis ouvre aussitôt
  /// une session (POST /auth/login) afin d'enchaîner immédiatement sur
  /// la réservation du créneau, sans ressaisie — c'est ce que
  /// [_confirmer] appelle quand [_tokenEffectif] est `null` et qu'aucun
  /// [RendezVousPage.onConfirmerReservation] personnalisé n'a été fourni.
  ///
  /// Passe par [sessionControllerProvider] (plutôt que d'appeler
  /// [AuthentificationRepository.connecter] directement) pour que la
  /// session ouverte ici soit également visible du reste de l'app (ex:
  /// onglet « Mes rendez-vous ») — à condition que [widget.container]
  /// soit bien le même [ProviderContainer] global que celui utilisé
  /// ailleurs (voir la remarque sur [rendezVousProviderContainer] en
  /// tête de fichier).
  Future<String> _creerCompteEtSeConnecter() async {
    final email = _emailCtrl.text.trim();
    final motDePasse = _motDePasseCtrl.text;

    final payload = InscriptionPayload(
      nom: _nomCtrl.text.trim(),
      prenom: _prenomCtrl.text.trim(),
      email: email,
      telephone: _telephoneCtrl.text.trim().isEmpty
          ? null
          : _telephoneCtrl.text.trim(),
      motDePasse: motDePasse,
      paysId: _paysId!,
      dateNaissance: _dateNaissance!,
      accepteCgu: _accepteConditions,
    );

    // POST /auth/register — ne renvoie JAMAIS de token (voir
    // InscriptionResultat) : une connexion explicite est indispensable
    // juste après pour obtenir une session utilisable.
    await _container
        .read(authentificationRepositoryProvider)
        .inscrire(payload);

    final resultat = await _container
        .read(sessionControllerProvider.notifier)
        .connecter(ConnexionPayload(email: email, motDePasse: motDePasse));

    if (!resultat.sessionOuverte || resultat.accessToken == null) {
      // Cas très improbable ici (le mot de passe vient d'être choisi par
      // le patient, donc jamais "temporaire") : on remonte une erreur
      // claire plutôt que de planter sur un accessToken null.
      throw const ErreurAuthentification(
        codeHttp: 0,
        message: 'Compte créé, mais connexion automatique impossible. '
            'Merci de vous connecter manuellement puis de réessayer.',
      );
    }
    return resultat.accessToken!;
  }

  void _afficherErreur(String message) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(message)),
    );
  }

  /// Réservation par défaut — POST /rendez-vous, réellement lié à
  /// [RendezVousPage.medecinId] : c'est ce `medecin_id` (jamais un autre)
  /// qui garantit que le rendez-vous créé est bien celui du praticien
  /// affiché à l'écran ; le `patient_id`, lui, est déduit de [token]
  /// côté backend (jamais saisi ici). [token] peut provenir soit de
  /// [RendezVousPage.token] (patient déjà connecté), soit d'une création
  /// de compte tout juste effectuée par [_creerCompteEtSeConnecter].
  ///
  /// [onCreee] permet de remonter le [RendezVous] créé (code unique / QR)
  /// à [_afficherConfirmation] sans changer la signature `Future<bool>`
  /// attendue par [RendezVousPage.onConfirmerReservation].
  Future<bool> _reservationParDefaut({
    required CreneauJour jour,
    required CreneauHoraire creneau,
    required String token,
    required ValueChanged<RendezVous> onCreee,
  }) async {
    final payload = CreerRendezVousPayload(
      medecinId: widget.medecinId,
      structureId: widget.structureId,
      typeRdv: _typeChoisi,
      // Le créneau de l'agenda fixe la date côté serveur ; la date composée
      // n'est envoyée que pour un chargement personnalisé sans identifiant.
      creneauId: creneau.creneauId,
      dateCreneau: creneau.creneauId == null
          ? (creneau.debut ?? _combinerDateEtHeure(jour.date, creneau.heure))
          : null,
      motif: _motifController.text.trim().isEmpty
          ? null
          : _motifController.text.trim(),
    );

    final rdv = await _container
        .read(rendezVousRepositoryProvider)
        .creerRendezVous(payload: payload, token: token);

    // Garde la liste des rendez-vous du patient (si affichée ailleurs dans
    // l'app, ex: écran "Mes rendez-vous") synchronisée avec cette création.
    _container.invalidate(listeRendezVousControllerProvider);

    onCreee(rdv);
    return true;
  }

  /// Combine la date du jour choisi ([CreneauJour.date]) et l'heure du
  /// créneau (« 09:00 ») en un [DateTime] unique, tel qu'attendu par
  /// [CreerRendezVousPayload.dateCreneau].
  DateTime _combinerDateEtHeure(DateTime date, String heure) {
    final parties = heure.split(':');
    final heures = int.tryParse(parties[0]) ?? 0;
    final minutes = parties.length > 1 ? int.tryParse(parties[1]) ?? 0 : 0;
    return DateTime(date.year, date.month, date.day, heures, minutes);
  }

  /// Accès authentifié utilisé par le bouton « Payer ».
  ///
  /// Si une session est ouverte dans [_container] (cas d'un compte créé
  /// depuis cet écran, voir [_creerCompteEtSeConnecter]), on passe par
  /// [SessionController.appelAuthentifie] : il rafraîchit l'access token
  /// s'il a expiré pendant que le patient saisit sa carte. Sinon
  /// (token fourni par l'hôte via [RendezVousPage.token]), on utilise ce
  /// token tel quel.
  ExecuteurAuthentifie _executeurPaiement(String token) {
    final session = _container.read(sessionControllerProvider).value;
    if (session != null) {
      return _container
          .read(sessionControllerProvider.notifier)
          .appelAuthentifie;
    }
    return executeurAvecTokenFixe(token);
  }

  /// Téléphone à pré-remplir dans la modale Mobile Money : celui saisi à
  /// la création de compte, sinon celui de la session ouverte (modifiable
  /// par le patient dans la modale).
  String? get _telephonePatient {
    final saisi = _telephoneCtrl.text.trim();
    if (saisi.isNotEmpty) return saisi;
    return _container
        .read(sessionControllerProvider)
        .value
        ?.utilisateur
        .telephone;
  }

  /// Remplace l'ancien popup muet par un véritable écran de confirmation
  /// ([ConfirmationRdvPage]), poussé au-dessus de cet écran de réservation.
  /// Les boutons de [ConfirmationRdvPage] retombent par défaut sur
  /// [RendezVousPage.onVoirMesRendezVous] / [RendezVousPage.onRetourAccueil]
  /// si fournis, sinon sur un simple retour à la première route de la pile
  /// (l'utilisateur ne doit pas pouvoir revenir en arrière sur l'écran de
  /// réservation lui-même après une réservation réussie).
  void _afficherConfirmation(
      CreneauJour jour,
      CreneauHoraire creneau,
      RendezVous? rdv, {
        bool compteVientDetreCree = false,
      }) {
    // Le RDV vient d'être créé au statut « cree » : il n'est confirmé
    // qu'APRÈS paiement (webhook Stripe). Sans `rdv` (réservation
    // personnalisée via onConfirmerReservation) ou sans token, on ne
    // sait pas déclencher le paiement : écran de confirmation classique.
    final rdvId = rdv?.rdvId;
    final token = _tokenEffectif;
    final ExecuteurAuthentifie? executeurPaiement =
        (rdvId != null && token != null) ? _executeurPaiement(token) : null;
    // Lu ICI (et non dans le builder) : le contrôleur de saisie sera
    // libéré avec cet écran, alors que le bouton vit plus longtemps.
    final telephonePatient = _telephonePatient;

    Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => ConfirmationRdvPage(
          medecinNom: widget.medecinNom,
          medecinSpecialite: widget.medecinSpecialite,
          medecinVille: widget.medecinVille,
          dateRdv: jour.date,
          heure: creneau.heure,
          typeRdvLabel: _typeChoisi == TypeRdv.teleconsultation
              ? 'Téléconsultation'
              : 'Au cabinet',
          tarifFcfa: widget.tarifFcfa,
          codeUnique: rdv?.codeUnique,
          echeanceConfirmation: rdv?.echeanceConfirmation,
          compteVientDetreCree: compteVientDetreCree,
          patientPrenom:
          compteVientDetreCree ? _prenomCtrl.text.trim() : null,
          paiementBuilder: (rdvId == null || executeurPaiement == null)
              ? null
              : (ctx, marquerPaye) => BoutonPayerRdv(
                    rdvId: rdvId,
                    executer: executeurPaiement,
                    telephoneInitial: telephonePatient,
                    onPaye: marquerPaye,
                  ),
          // Le RDV est passé à « confirme » côté serveur : recharge la
          // liste « Mes rendez-vous » (déjà invalidée à la création,
          // mais avec l'ancien statut).
          onPaye: () => _container.invalidate(listeRendezVousControllerProvider),
          onVoirMesRendezVous: widget.onVoirMesRendezVous,
          onRetourAccueil: widget.onRetourAccueil,
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    // Étapes : 1 créneau, 2 consultation (motif), 3 compte/paiement.
    // L'étape 2 s'affiche dès le créneau choisi, même si un compte reste à
    // créer : on ne passe à 3 qu'une fois le motif renseigné.
    final directe = _etat == _Etat.pret && _modeDemandeDirecte;
    final pret = directe ? (_jourPropose != null && _heureProposee != null) : _creneauChoisi != null;
    final etape = !pret ? 1 : (_motifController.text.trim().isEmpty ? 2 : 3);
    return Scaffold(
      backgroundColor: AppColors.bg,
      body: SafeArea(
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 18),
              child: Column(
                children: [
                  ApsTopBar(
                    overline: 'Étape $etape sur 3',
                    title: !pret
                        ? (directe ? 'Proposer une date' : 'Choisir un créneau')
                        : 'Votre consultation',
                    trailing: ApsIconButton(
                      icon: Icons.close_rounded,
                      tooltip: 'Fermer',
                      onPressed: () => Navigator.of(context).maybePop(),
                    ),
                  ),
                  ApsSteps(total: 3, current: etape),
                ],
              ),
            ),
            Expanded(child: _buildBody()),
          ],
        ),
      ),
      bottomNavigationBar: _etat == _Etat.pret ? _buildStickyCta() : null,
    );
  }

  // ---------------------------------------------------------------------
  // Corps de l'écran
  // ---------------------------------------------------------------------

  Widget _buildBody() {
    switch (_etat) {
      case _Etat.chargement:
        return const ApsSkeletonFiche();
      case _Etat.erreur:
        return Center(
          child: ApsEmptyState(
            icon: Icons.error_outline_rounded,
            tone: ApsTone.neutral,
            title: 'Créneaux indisponibles',
            message: "Impossible de charger les créneaux.\n$_erreur",
            actionLabel: 'Réessayer',
            onAction: _charger,
          ),
        );
      case _Etat.pret:
        if (_modeDemandeDirecte) {
          return ListView(
            padding: const EdgeInsets.fromLTRB(18, 14, 18, 24),
            children: [
              _buildHeader(),
              ..._buildTypeRdv(),
              const SizedBox(height: 14),
              _buildDemandeDirecte(),
              const SizedBox(height: 22),
              _buildMotifField(),
              if (_tokenEffectif == null) ...[
                const SizedBox(height: 18),
                _buildCompteSection(),
              ],
            ],
          );
        }
        return ListView(
          padding: const EdgeInsets.fromLTRB(18, 14, 18, 24),
          children: [
            _buildHeader(),
            ..._buildTypeRdv(),
            const SizedBox(height: 16),
            _buildDateStrip(),
            const SizedBox(height: 4),
            _buildSlotGrid(_jours[_indexJour]),
            const SizedBox(height: 22),
            _buildMotifField(),
            if (widget.onConfirmerReservation == null &&
                _tokenEffectif == null) ...[
              const SizedBox(height: 18),
              _buildCompteSection(),
            ],
            const SizedBox(height: 14),
            const _InfoNote(),
          ],
        );
    }
  }

  // ---------------------------------------------------------------------
  // Médecin choisi
  // ---------------------------------------------------------------------

  Widget _buildHeader() {
    return ApsCard(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      child: Row(
        children: [
          ApsAvatar(name: widget.medecinNom, size: 40),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  widget.medecinNom.toLowerCase().startsWith('dr')
                      ? widget.medecinNom
                      : 'Dr ${widget.medecinNom}',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: AppTextStyles.strong.copyWith(fontSize: 13),
                ),
                Text(
                  [widget.medecinSpecialite, widget.medecinVille]
                      .whereType<String>()
                      .where((e) => e.isNotEmpty)
                      .join(' · '),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: AppTextStyles.xs,
                ),
              ],
            ),
          ),
          if (widget.onVoirProfil != null)
            TextButton(onPressed: widget.onVoirProfil, child: const Text('Profil')),
        ],
      ),
    );
  }

  // ---------------------------------------------------------------------
  // Sélecteur de dates — tuiles jour + pastille de disponibilité
  // ---------------------------------------------------------------------

  Widget _buildDateStrip() {
    final jour = _jours[_indexJour];
    final mois = _moisFr[jour.date.month - 1];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          '${mois[0].toUpperCase()}${mois.substring(1)} ${jour.date.year}',
          style: AppTextStyles.strong.copyWith(fontSize: 15),
        ),
        const SizedBox(height: 10),
        SizedBox(
          height: 66,
          child: ListView.separated(
            scrollDirection: Axis.horizontal,
            itemCount: _jours.length,
            separatorBuilder: (_, _) => const SizedBox(width: 6),
            itemBuilder: (_, i) {
              final j = _jours[i];
              final libres = j.creneaux.where((c) => c.disponible).length;
              return SizedBox(
                width: 54,
                child: ApsDayTile(
                  weekday: j.jourAbrege,
                  day: '${j.numeroJour}',
                  selected: i == _indexJour,
                  disabled: !j.aDesCreneauxLibres,
                  dotColor: libres == 0
                      ? null
                      : (libres <= 2 ? AppColors.amber500 : AppColors.b5),
                  onTap: () => _choisirJour(i),
                ),
              );
            },
          ),
        ),
      ],
    );
  }

  // ---------------------------------------------------------------------
  // Grille de créneaux, rangés par matin / après-midi
  // ---------------------------------------------------------------------

  Widget _buildSlotGrid(CreneauJour jour) {
    if (jour.creneaux.isEmpty) {
      return Padding(
        padding: const EdgeInsets.symmetric(vertical: 24),
        child: Center(
          child: Text("Aucun horaire disponible ce jour-là.", style: AppTextStyles.small),
        ),
      );
    }
    bool matin(CreneauHoraire c) {
      final h = c.debut?.hour ?? int.tryParse(c.heure.split(':').first) ?? 0;
      return h < 12;
    }

    final matins = jour.creneaux.where(matin).toList();
    final apresMidi = jour.creneaux.where((c) => !matin(c)).toList();

    Widget groupe(String titre, IconData icone, Color couleur, List<CreneauHoraire> liste) {
      final libres = liste.where((c) => c.disponible).length;
      return Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const SizedBox(height: 14),
          Row(
            children: [
              Icon(icone, size: 16, color: couleur),
              const SizedBox(width: 6),
              Text(titre, style: AppTextStyles.strong.copyWith(fontSize: 13)),
              Text(' · $libres créneau${libres > 1 ? 'x' : ''}', style: AppTextStyles.xs),
            ],
          ),
          const SizedBox(height: 8),
          ApsSlotGrid(children: [
            for (final c in liste)
              ApsSlot(
                c.heure,
                state: !c.disponible
                    ? ApsSlotState.off
                    : ((identical(c, _creneauChoisi) ||
                            (_creneauChoisi != null &&
                                _creneauChoisi!.heure == c.heure))
                        ? ApsSlotState.selected
                        : ApsSlotState.free),
                onTap: () => _choisirCreneau(c),
              ),
          ]),
        ],
      );
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (matins.isNotEmpty)
          groupe('Matin', Icons.wb_sunny_outlined, AppColors.amber500, matins),
        if (apresMidi.isNotEmpty)
          groupe('Après-midi', Icons.schedule_rounded, AppColors.coral500, apresMidi),
      ],
    );
  }

  // ---------------------------------------------------------------------
  // Type de rendez-vous — Au cabinet / En vidéo
  // ---------------------------------------------------------------------
  // N'apparaît que si le médecin a activé la téléconsultation (voir
  // Medecin.teleconsultationActivee) : POST /rendez-vous refuse sinon une
  // demande de type "teleconsultation" pour ce médecin.

  /// Type de RDV : « En vidéo » seulement si le médecin l'a activée ET que le
  /// patient a déjà eu un RDV physique effectué avec lui ; sinon une note
  /// explique pourquoi la téléconsultation n'est pas proposée.
  List<Widget> _buildTypeRdv() {
    if (!widget.teleconsultationDisponible) return const [];
    if (!_teleAutorisee) {
      return [
        const SizedBox(height: 14),
        ApsNote.text(
          'Possible seulement après un premier rendez-vous physique effectué avec ce médecin.',
          bold: 'Téléconsultation.',
          icon: Icons.videocam_off_outlined,
          tone: ApsTone.neutral,
        ),
      ];
    }
    return [const SizedBox(height: 14), _buildTypeRdvSelector()];
  }

  /// Médecin sans créneau libre : le patient propose un jour et une heure.
  Widget _buildDemandeDirecte() {
    final jour = _jourPropose;
    final heure = _heureProposee;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        ApsNote.text(
          "Indiquez le jour et l'heure qui vous conviennent : il aura 24 h pour accepter ou refuser. "
          "S'il refuse ou ne répond pas, vous pourrez choisir un autre médecin ou recevoir "
          "les candidatures d'autres médecins.",
          bold: "Ce médecin n'a plus de créneau libre.",
          icon: Icons.event_busy_outlined,
          tone: ApsTone.amber,
        ),
        const SizedBox(height: 12),
        Row(
          children: [
            Expanded(
              child: ApsButton(
                label: jour == null
                    ? 'Choisir le jour'
                    : '${jour.day.toString().padLeft(2, '0')}/${jour.month.toString().padLeft(2, '0')}/${jour.year}',
                icon: Icons.calendar_today_outlined,
                variant: ApsButtonVariant.ghost,
                small: true,
                onPressed: _choisirJourPropose,
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: ApsButton(
                label: heure == null
                    ? "Choisir l'heure"
                    : '${heure.hour.toString().padLeft(2, '0')}:${heure.minute.toString().padLeft(2, '0')}',
                icon: Icons.schedule_rounded,
                variant: ApsButtonVariant.ghost,
                small: true,
                onPressed: _choisirHeureProposee,
              ),
            ),
          ],
        ),
        if (widget.medecinVille != null && widget.medecinVille!.isNotEmpty) ...[
          const SizedBox(height: 6),
          Text('Heure de ${widget.medecinVille}.', style: AppTextStyles.xs),
        ],
      ],
    );
  }

  Widget _buildTypeRdvSelector() {
    return ApsSegmented<TypeRdv>(
      value: _typeChoisi,
      onChanged: (t) => setState(() => _typeChoisi = t),
      segments: const [
        ApsSegment(TypeRdv.physique, 'Au cabinet', icon: Icons.local_hospital_outlined),
        ApsSegment(TypeRdv.teleconsultation, 'En vidéo', icon: Icons.videocam_outlined),
      ],
    );
  }

  // ---------------------------------------------------------------------
  // Motif (optionnel) — envoyé tel quel dans CreerRendezVousPayload.motif
  // ---------------------------------------------------------------------

  static const List<String> _motifsFrequents = [
    'Première consultation',
    'Suivi',
    "Résultats d'examens",
    'Renouvellement',
  ];

  Widget _buildMotifField() {
    final actuel = _motifController.text.trim();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text('Motif', style: AppTextStyles.strong),
        const SizedBox(height: 10),
        Wrap(
          spacing: 6,
          runSpacing: 6,
          children: [
            for (final m in _motifsFrequents)
              ApsChip(
                m,
                selected: actuel == m,
                icon: actuel == m ? Icons.check_rounded : null,
                onTap: () => setState(() {
                  _motifController.text = actuel == m ? '' : m;
                }),
              ),
          ],
        ),
        const SizedBox(height: 10),
        TextField(
          controller: _motifController,
          minLines: 3,
          maxLines: 5,
          onChanged: (_) => setState(() {}),
          style: AppTextStyles.small.copyWith(fontSize: 13.5, color: AppColors.ink),
          decoration: const InputDecoration(
            hintText: 'Précisez si besoin (facultatif)…',
          ),
        ),
      ],
    );
  }

  // ---------------------------------------------------------------------
  // Formulaire de création de compte intégré — affiché uniquement si le
  // patient n'a pas de session ([_tokenEffectif] == null) et que la
  // réservation par défaut est utilisée (voir _confirmer /
  // _creerCompteEtSeConnecter). Valider le bouton d'action fixe crée le
  // compte, ouvre une session ET réserve le créneau en une seule action.
  // ---------------------------------------------------------------------

  Widget _buildCompteSection() {
    return ApsCard(
      padding: const EdgeInsets.all(16),
      child: Form(
        key: _formCompteKey,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                const ApsIconTile(Icons.person_add_alt_1_outlined, small: true),
                const SizedBox(width: 10),
                Expanded(
                  child: Text('Pour qui est ce rendez-vous ?',
                      style: AppTextStyles.strong),
                ),
              ],
            ),
            const SizedBox(height: 8),
            Text(
              "Créez votre compte patient pour finaliser cette réservation "
                  "— ça prend moins d'une minute et vous serez connecté(e) "
                  "directement, sans étape supplémentaire.",
              style: AppTextStyles.body,
            ),
            const SizedBox(height: 14),
            _champCompte(
              label: 'Prénom',
              enfant: _texteCompte(
                controller: _prenomCtrl,
                hint: 'Ex. Aïcha',
                capitalisation: TextCapitalization.words,
                validateur: (v) => (v == null || v.trim().isEmpty)
                    ? 'Le prénom est requis.'
                    : null,
              ),
            ),
            _champCompte(
              label: 'Nom',
              enfant: _texteCompte(
                controller: _nomCtrl,
                hint: 'Ex. Talla',
                capitalisation: TextCapitalization.words,
                validateur: (v) =>
                (v == null || v.trim().isEmpty) ? 'Le nom est requis.' : null,
              ),
            ),
            _champCompte(
              label: 'E-mail',
              enfant: _texteCompte(
                controller: _emailCtrl,
                hint: 'vous@exemple.cm',
                typeClavier: TextInputType.emailAddress,
                validateur: (v) {
                  if (v == null || v.trim().isEmpty) {
                    return "L'e-mail est requis.";
                  }
                  final regex = RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$');
                  if (!regex.hasMatch(v.trim())) return 'E-mail invalide.';
                  return null;
                },
              ),
            ),
            _champCompte(
              label: 'Téléphone (facultatif)',
              enfant: _texteCompte(
                controller: _telephoneCtrl,
                hint: '+237 6 XX XX XX XX',
                typeClavier: TextInputType.phone,
                formatteurs: [
                  FilteringTextInputFormatter.allow(RegExp(r'[0-9+\s]')),
                ],
              ),
            ),
            _champCompte(
              label: 'Mot de passe',
              enfant: _texteCompte(
                controller: _motDePasseCtrl,
                hint: '8 caractères minimum',
                masque: _obscurePassword,
                suffixe: IconButton(
                  icon: Icon(
                    _obscurePassword
                        ? Icons.visibility_outlined
                        : Icons.visibility_off_outlined,
                    size: 18,
                    color: AppColors.inkFaint,
                  ),
                  onPressed: () =>
                      setState(() => _obscurePassword = !_obscurePassword),
                ),
                validateur: (v) {
                  if (v == null || v.isEmpty) {
                    return 'Le mot de passe est requis.';
                  }
                  if (v.length < 8) return 'Minimum 8 caractères.';
                  return null;
                },
              ),
            ),
            _champCompte(
              label: 'Date de naissance',
              enfant: InkWell(
                borderRadius: AppRadius.smRadius,
                onTap: _choisirDateNaissance,
                child: InputDecorator(
                  decoration: _decorationChamp(hint: 'jj/mm/aaaa'),
                  child: Row(
                    children: [
                      Expanded(
                        child: Text(
                          _dateNaissance == null
                              ? 'jj/mm/aaaa'
                              : _dateNaissanceLabel,
                          style: TextStyle(
                            fontSize: 13,
                            color: _dateNaissance == null
                                ? AppColors.inkFaint
                                : AppColors.ink,
                            fontWeight: _dateNaissance == null
                                ? FontWeight.w400
                                : FontWeight.w600,
                          ),
                        ),
                      ),
                      const Icon(Icons.calendar_today_outlined,
                          size: 16, color: AppColors.inkFaint),
                    ],
                  ),
                ),
              ),
            ),
            _champCompte(
              label: 'Pays',
              enfant: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  ApsSelectField<String>(
                    // `value` doit exister dans `items` : si le référentiel
                    // réel a fini de charger et ne contient pas le pays
                    // encore sélectionné depuis la liste de repli
                    // (_paysDemo), on réinitialise plutôt qu'un crash Flutter.
                    value: _paysAffiches.any((p) => p.id == _paysId)
                        ? _paysId
                        : null,
                    isExpanded: true,
                    icon: _chargementPays
                        ? const SizedBox(
                        width: 16,
                        height: 16,
                        child: CircularProgressIndicator(strokeWidth: 2))
                        : const Icon(Icons.keyboard_arrow_down_rounded,
                        color: AppColors.inkFaint),
                    decoration: _decorationChamp(
                      hint: _chargementPays
                          ? 'Chargement des pays…'
                          : 'Sélectionner…',
                    ),
                    hint: Text(
                      _chargementPays
                          ? 'Chargement des pays…'
                          : 'Sélectionner…',
                      style: AppTextStyles.body
                          .copyWith(color: AppColors.inkFaint, fontSize: 13),
                    ),
                    style: const TextStyle(
                      fontSize: 13,
                      color: AppColors.ink,
                      fontWeight: FontWeight.w600,
                    ),
                    items: _paysAffiches
                        .map((p) =>
                        DropdownMenuItem(value: p.id, child: Text(p.libelle)))
                        .toList(),
                    onChanged: (v) => setState(() => _paysId = v),
                  ),
                  if (_erreurPays != null)
                    Padding(
                      padding: const EdgeInsets.only(top: 4),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Expanded(
                            child: Text(
                              'Liste des pays indisponible ($_erreurPays).',
                              style: AppTextStyles.body.copyWith(
                                color: Colors.redAccent,
                                fontSize: 11,
                              ),
                            ),
                          ),
                          TextButton(
                            onPressed: _chargerPaysDisponibles,
                            child: const Text('Réessayer',
                                style: TextStyle(fontSize: 11)),
                          ),
                        ],
                      ),
                    ),
                ],
              ),
            ),
            const SizedBox(height: 2),
            InkWell(
              borderRadius: AppRadius.smRadius,
              onTap: () =>
                  setState(() => _accepteConditions = !_accepteConditions),
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 6),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Container(
                      width: 18,
                      height: 18,
                      margin: const EdgeInsets.only(top: 2),
                      decoration: BoxDecoration(
                        color: _accepteConditions
                            ? AppColors.b6
                            : Colors.transparent,
                        border: Border.all(
                          color: _accepteConditions
                              ? AppColors.b6
                              : AppColors.lineStrong,
                          width: 1.5,
                        ),
                        borderRadius: BorderRadius.circular(6),
                      ),
                      child: _accepteConditions
                          ? const Icon(Icons.check,
                          size: 13, color: Colors.white)
                          : null,
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: TexteAcceptationLegale(
                        style: AppTextStyles.body.copyWith(fontSize: 11.5),
                      ),
                    ),
                  ],
                ),
              ),
            ),
            if (widget.onSeConnecter != null) ...[
              const SizedBox(height: 4),
              Center(
                child: TextButton(
                  onPressed: widget.onSeConnecter,
                  child: const Text(
                    'Déjà un compte ? Se connecter',
                    style: TextStyle(
                      fontFamily: AppTextStyles.fontDisplay,
                      fontSize: 11.5,
                      fontWeight: FontWeight.w700,
                      color: AppColors.green700,
                    ),
                  ),
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }

  /// Étiquette + champ, dans le style des `_FormField` déjà utilisés pour
  /// la création de compte ailleurs dans l'app.
  Widget _champCompte({required String label, required Widget enfant}) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(label, style: AppTextStyles.xs.copyWith(fontWeight: FontWeight.w700)),
          const SizedBox(height: 5),
          enfant,
        ],
      ),
    );
  }

  Widget _texteCompte({
    required TextEditingController controller,
    required String hint,
    bool masque = false,
    TextInputType? typeClavier,
    TextCapitalization capitalisation = TextCapitalization.none,
    List<TextInputFormatter>? formatteurs,
    Widget? suffixe,
    String? Function(String?)? validateur,
  }) {
    return TextFormField(
      controller: controller,
      obscureText: masque,
      keyboardType: typeClavier,
      textCapitalization: capitalisation,
      inputFormatters: formatteurs,
      validator: validateur,
      style: const TextStyle(
        fontSize: 13,
        color: AppColors.ink,
        fontWeight: FontWeight.w500,
      ),
      decoration: _decorationChamp(hint: hint).copyWith(suffixIcon: suffixe),
    );
  }

  InputDecoration _decorationChamp({String? hint}) {
    // Bordures, couleurs et rayons viennent du thème global (AppTheme).
    return InputDecoration(
      hintText: hint,
      fillColor: AppColors.bg,
      isDense: true,
      contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 14),
    );
  }

  Future<void> _choisirDateNaissance() async {
    final maintenant = DateTime.now();
    final choisie = await showDatePicker(
      context: context,
      initialDate: DateTime(
          maintenant.year - 25, maintenant.month, maintenant.day),
      firstDate: DateTime(maintenant.year - 120),
      lastDate: maintenant,
      builder: (context, enfant) {
        return Theme(
          data: Theme.of(context).copyWith(
            colorScheme: const ColorScheme.light(
              primary: AppColors.green700,
              onPrimary: Colors.white,
              onSurface: AppColors.ink,
            ),
          ),
          child: enfant!,
        );
      },
    );
    if (choisie != null) setState(() => _dateNaissance = choisie);
  }

  String get _dateNaissanceLabel {
    final d = _dateNaissance;
    if (d == null) return '';
    return '${d.day.toString().padLeft(2, '0')}/'
        '${d.month.toString().padLeft(2, '0')}/${d.year}';
  }

  // ---------------------------------------------------------------------
  // Barre d'action fixe — `.cta.solid` : récapitulatif + bouton principal
  // ---------------------------------------------------------------------

  Widget _buildStickyCta() {
    if (_modeDemandeDirecte) {
      final sansCompte = _tokenEffectif == null;
      return ApsCtaBar(
        priceLabel: 'Demande au médecin',
        priceValue: _heureProposee == null ? '—' : _heureProposeeApi,
        child: ApsButton(
          label: _reservationEnCours
              ? (sansCompte ? 'Création du compte…' : 'Envoi…')
              : (sansCompte ? 'Créer mon compte et envoyer' : 'Envoyer la demande'),
          loading: _reservationEnCours,
          onPressed: _envoyerDemandeDirecte,
        ),
      );
    }
    final jour = _jours.isNotEmpty ? _jours[_indexJour] : null;
    final besoinDeCreerUnCompte =
        widget.onConfirmerReservation == null && _tokenEffectif == null;
    final choisi = _creneauChoisi != null && jour != null;
    final jourCourt =
        jour == null ? '' : '${jour.jourAbrege[0]}${jour.jourAbrege.substring(1).toLowerCase()}. ${_formaterDate(jour.date)}';
    return ApsCtaBar(
      priceLabel: choisi
          ? jourCourt
          : (widget.tarifFcfa != null ? 'Frais de RDV' : 'Créneau'),
      priceValue: choisi
          ? _creneauChoisi!.heure
          : (widget.tarifFcfa != null ? '${widget.tarifFcfa} F' : '—'),
      footer: widget.tarifFcfa != null && choisi
          ? Text(
              'Frais de prise de RDV : ${widget.tarifFcfa} FCFA · paiement protégé',
              style: AppTextStyles.xs,
            )
          : null,
      child: ApsButton(
        label: _reservationEnCours
            ? (besoinDeCreerUnCompte ? 'Création du compte…' : 'Réservation…')
            : (besoinDeCreerUnCompte ? 'Créer mon compte et réserver' : 'Réserver'),
        loading: _reservationEnCours,
        onPressed: _confirmer,
      ),
    );
  }
}

// ===========================================================================
// Widgets internes
// ===========================================================================

/// Encart d'information sur le paiement sous séquestre — `.note`.
class _InfoNote extends StatelessWidget {
  const _InfoNote();

  @override
  Widget build(BuildContext context) {
    return ApsNote.text(
      "APS conserve les fonds jusqu'à la consultation. Vous recevrez un code "
      'unique et un QR code à présenter au cabinet.',
      bold: 'Paiement protégé.',
      icon: Icons.verified_user_outlined,
    );
  }
}
