// lib/models/consultation_urgente_models.dart
//
// Consultation urgente (bouton flottant des pages médecins) — miroir des
// projections de server/src/services/consultationUrgente.service.js
// (medecinPublic, projeterPourPatient).

double? _nombre(dynamic v) {
  if (v == null) return null;
  if (v is num) return v.toDouble();
  return double.tryParse(v.toString());
}

DateTime? _date(dynamic v) => v is String ? DateTime.tryParse(v) : null;

String? _texte(dynamic v) => v is String && v.trim().isNotEmpty ? v : null;

/// Médecin proposé au patient (jamais son téléphone).
class MedecinUrgence {
  const MedecinUrgence({
    required this.medecinId,
    required this.nomComplet,
    this.photoUrl,
    this.specialite,
    this.ville,
    this.tarifIndicatif,
    this.devise,
    this.noteMoyenne,
    this.nombreAvis = 0,
    this.creneauDebut,
  });

  final String medecinId;
  final String nomComplet;
  final String? photoUrl;
  final String? specialite;
  final String? ville;
  final double? tarifIndicatif;
  final String? devise;
  final double? noteMoyenne;
  final int nombreAvis;

  /// Début du créneau libre trouvé dans la fenêtre demandée.
  final DateTime? creneauDebut;

  factory MedecinUrgence.fromJson(Map<String, dynamic> json) {
    final spec = json['specialite'];
    final ville = json['ville'];
    final creneau = json['creneau'];
    final nom = _texte(json['nom_complet']) ??
        'Dr ${json['prenom'] ?? ''} ${json['nom'] ?? ''}'.replaceAll(RegExp(r'\s+'), ' ').trim();
    return MedecinUrgence(
      medecinId: json['medecin_id']?.toString() ?? '',
      nomComplet: nom,
      photoUrl: _texte(json['photo_url']),
      specialite: spec is Map ? _texte(spec['nom']) : null,
      ville: ville is Map ? _texte(ville['nom']) : null,
      tarifIndicatif: _nombre(json['tarif_indicatif']),
      devise: _texte(json['devise']),
      noteMoyenne: _nombre(json['note_moyenne']),
      nombreAvis: (json['nombre_avis'] as num?)?.toInt() ?? 0,
      creneauDebut: creneau is Map ? _date(creneau['debut'])?.toLocal() : null,
    );
  }
}

/// Réponse de GET /consultations-urgentes/medecins.
class DisponibilitesUrgence {
  const DisponibilitesUrgence({required this.medecins, this.medecinDemande, this.fuseau});

  /// Les 4 mieux notés libres (sans avis en dernier) ; vide si personne.
  final List<MedecinUrgence> medecins;

  /// Médecin de la fiche (paramètre medecin_id) s'il est libre, sinon null.
  final MedecinUrgence? medecinDemande;
  final String? fuseau;

  factory DisponibilitesUrgence.fromJson(Map<String, dynamic> json) {
    final liste = json['medecins'];
    final demande = json['medecin_demande'];
    return DisponibilitesUrgence(
      medecins: liste is List ? liste.whereType<Map<String, dynamic>>().map(MedecinUrgence.fromJson).toList() : const [],
      medecinDemande: demande is Map<String, dynamic> ? MedecinUrgence.fromJson(demande) : null,
      fuseau: _texte(json['fuseau']),
    );
  }
}

/// Statut d'une urgence, vu par le patient (suit son RDV).
enum StatutUrgence {
  nouvelle('nouvelle', 'Reçue'),
  enCours('en_cours', "L'équipe appelle le médecin"),
  lienEnvoye('lien_envoye', 'Acceptée : à payer'),
  proposee('proposee', 'Autre médecin proposé'),
  payee('payee', 'Payée : RDV confirmé'),
  refusee('refusee', 'Aucun médecin disponible'),
  annulee('annulee', 'Annulée'),
  expiree('expiree', 'Non payée à temps');

  const StatutUrgence(this.valeurApi, this.libelle);
  final String valeurApi;
  final String libelle;

  static StatutUrgence fromApi(String? v) =>
      StatutUrgence.values.firstWhere((s) => s.valeurApi == v, orElse: () => StatutUrgence.nouvelle);

  bool get enAttenteEquipe => this == nouvelle || this == enCours;
  bool get aPayer => this == lienEnvoye || this == proposee;
}

/// Urgence du patient (GET /consultations-urgentes/mes-urgences, et
/// `urgence` de la réponse à l'envoi).
class ConsultationUrgente {
  const ConsultationUrgente({
    required this.urgenceId,
    required this.numero,
    required this.statut,
    this.specialite,
    this.ville,
    this.medecinChoisi,
    this.medecin,
    this.proposee = false,
    this.rdvId,
    this.dateCreneau,
    this.lieuRdv,
    this.echeancePaiement,
    this.motifRefus,
    this.dateCreation,
  });

  final String urgenceId;

  /// Numéro lisible (« U-0142 »).
  final String numero;
  final StatutUrgence statut;
  final String? specialite;
  final String? ville;
  final MedecinUrgence? medecinChoisi;

  /// Médecin retenu par l'équipe (celui du RDV à payer).
  final MedecinUrgence? medecin;
  final bool proposee;
  final String? rdvId;
  final DateTime? dateCreneau;
  final String? lieuRdv;
  final DateTime? echeancePaiement;
  final String? motifRefus;
  final DateTime? dateCreation;

  factory ConsultationUrgente.fromJson(Map<String, dynamic> json) {
    final spec = json['specialite'];
    final ville = json['ville'];
    final choisi = json['medecin_choisi'];
    final retenu = json['medecin'];
    final rdv = json['rdv'];
    return ConsultationUrgente(
      urgenceId: json['urgence_id']?.toString() ?? '',
      numero: json['numero']?.toString() ?? '',
      statut: StatutUrgence.fromApi(json['statut'] as String?),
      specialite: spec is Map ? _texte(spec['nom']) : null,
      ville: ville is Map ? _texte(ville['nom']) : null,
      medecinChoisi: choisi is Map<String, dynamic> ? MedecinUrgence.fromJson(choisi) : null,
      medecin: retenu is Map<String, dynamic> ? MedecinUrgence.fromJson(retenu) : null,
      proposee: json['proposee'] == true,
      rdvId: rdv is Map ? rdv['rdv_id']?.toString() : null,
      dateCreneau: rdv is Map ? _date(rdv['date_creneau'])?.toLocal() : null,
      lieuRdv: rdv is Map ? _texte(rdv['lieu_rdv']) : null,
      echeancePaiement: rdv is Map ? _date(rdv['echeance_paiement'])?.toLocal() : null,
      motifRefus: _texte(json['motif_refus']),
      dateCreation: _date(json['date_creation'])?.toLocal(),
    );
  }
}
