// src/components/medecin/creationMedecin.jsx
//
// Inscription médecin — version courte de l'application simplifiée
// (POST /medecins, route publique, même contrat que le site) en 3 étapes :
//   1. Vous    prénom, nom, e-mail (e-mail d'activation), numéro (+ code si
//              la vérification est active), code PIN ;
//   2. Métier  spécialité, ville d'exercice, n° d'Ordre (contrôlé au Tableau
//              de l'Ordre, à titre indicatif), prix, vidéo oui/non ;
//   3. Pièces  CNI et attestation de l'Ordre (photo de profil facultative),
//              conditions.
// Retirés du formulaire (à compléter dans l'espace médecin une fois le compte
// activé) : biographie, trésorerie, position sur la carte. Les pièces restent
// demandées ici : l'espace médecin est fermé tant que l'équipe n'a pas vérifié
// le dossier.
import { useEffect, useState } from 'react';
import { creerMedecin, listerSpecialites, verifierAppartenanceOrdre } from '../../services/medecinService';
import { listerVilles } from '../../services/geoService';
import { usePays } from '../../context/PaysContext';
import { useConfigurationConnexion } from '../../hooks/useConfigurationConnexion';
import { enregistrerDernierNumero } from '../../lib/dernierNumero';
import ChampVille from '../ui/ChampVille';
import VerificationTelephone from '../auth/VerificationTelephone';
import CaseAcceptationLegale from '../legal/CaseAcceptationLegale';
import EtapesInscription from '../inscription/EtapesInscription';
import ChampFichier from '../inscription/ChampFichier';
import ConfirmationInscription from '../inscription/ConfirmationInscription';

const ETAPES = [
  { titre: 'Vous', icone: 'fa-user', desc: 'Identité, numéro et code PIN' },
  { titre: 'Métier', icone: 'fa-stethoscope', desc: 'Spécialité, ville, Ordre, prix' },
  { titre: 'Pièces', icone: 'fa-file-shield', desc: 'CNI et attestation de l’Ordre' },
];

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function CreationMedecin() {
  const { listePays, pays, changerPays } = usePays();
  const config = useConfigurationConnexion();
  const [etape, setEtape] = useState(1);
  const [f, setF] = useState({
    prenom: '', nom: '', email: '', telephone: '', pin: '',
    specialite_id: '', ville_exercice_id: '', numero_ordre: '', tarif_indicatif: '', teleconsultation_activee: false,
  });
  const [preuve, setPreuve] = useState(null);
  const [fichiers, setFichiers] = useState({ cni: null, attestation: null, photo: null });
  const [cgu, setCgu] = useState(false);
  const [specialites, setSpecialites] = useState([]);
  const [villes, setVilles] = useState([]);
  const [ordre, setOrdre] = useState(null);
  const [erreur, setErreur] = useState(null);
  const [envoi, setEnvoi] = useState(false);
  const [fini, setFini] = useState(false);

  const paysId = pays?.pays_id ?? '';
  const maj = (e) => setF((x) => ({ ...x, [e.target.name]: e.target.value }));
  const verification = Boolean(config?.verification_telephone);

  useEffect(() => {
    listerSpecialites()
      .then((l) => setSpecialites([...(l || [])].sort((a, b) => a.nom.localeCompare(b.nom, 'fr'))))
      .catch(() => setSpecialites([]));
  }, []);

  useEffect(() => {
    if (!paysId) return undefined;
    let annule = false;
    listerVilles(paysId)
      .then((d) => { if (!annule) setVilles(d.villes || []); })
      .catch(() => { if (!annule) setVilles([]); });
    return () => { annule = true; };
  }, [paysId]);

  // Contrôle au Tableau de l'Ordre : indicatif, ne bloque jamais l'envoi.
  const controlerOrdre = async () => {
    const numero = f.numero_ordre.trim();
    if (!numero) return;
    try {
      setOrdre(await verifierAppartenanceOrdre(numero));
    } catch {
      setOrdre(null);
    }
  };

  const valider = () => {
    if (etape === 1) {
      if (!f.prenom.trim() || !f.nom.trim()) return 'Indiquez votre prénom et votre nom.';
      if (!EMAIL.test(f.email.trim())) return 'Adresse e-mail invalide : elle sert à vous prévenir de l’activation.';
      if (!paysId) return 'Choisissez votre pays.';
      if (!f.telephone.trim()) return 'Indiquez votre numéro : il sert à vous connecter.';
      if (verification && !preuve) return 'Vérifiez votre numéro avec le code reçu.';
      if (f.pin.length !== 6) return 'Le code PIN comporte 6 chiffres.';
    }
    if (etape === 2) {
      if (!f.specialite_id) return 'Choisissez votre spécialité.';
      if (!f.ville_exercice_id) return 'Choisissez la ville où vous consultez.';
      if (!f.numero_ordre.trim()) return 'Indiquez votre numéro d’inscription à l’Ordre.';
      if (f.tarif_indicatif === '' || !(Number(f.tarif_indicatif) >= 0)) return 'Indiquez le prix de la consultation.';
    }
    if (etape === 3) {
      if (!fichiers.cni) return 'Ajoutez votre pièce d’identité.';
      if (!fichiers.attestation) return 'Ajoutez votre attestation de l’Ordre.';
      if (!cgu) return 'Acceptez les conditions pour envoyer votre dossier.';
    }
    return null;
  };

  const suivant = async () => {
    const e = valider();
    setErreur(e);
    if (e) return;
    if (etape < ETAPES.length) { setEtape(etape + 1); return; }
    setEnvoi(true);
    try {
      await creerMedecin({
        accepte_cgu: true,
        prenom: f.prenom.trim(), nom: f.nom.trim(), email: f.email.trim(),
        telephone: f.telephone.trim(), pin: f.pin, preuve_telephone: preuve || undefined,
        pays_id: paysId, pays_exercice_id: paysId, ville_exercice_id: f.ville_exercice_id,
        specialite_id: f.specialite_id, numero_ordre: f.numero_ordre.trim(),
        tarif_indicatif: Number(f.tarif_indicatif), teleconsultation_activee: f.teleconsultation_activee,
      }, { cni: fichiers.cni, attestation: fichiers.attestation, photo: fichiers.photo || undefined });
      enregistrerDernierNumero(f.telephone, pays?.code_iso2 ?? null);
      setFini(true);
    } catch (err) {
      setErreur(err.message || 'L’envoi a échoué. Réessayez.');
      // Numéro, e-mail ou PIN refusés : retour à l'étape concernée.
      if (err.status === 409 || /num[ée]ro|t[ée]l[ée]phone|e-?mail|pin/i.test(err.message || '')) setEtape(1);
    } finally {
      setEnvoi(false);
    }
  };

  if (fini) {
    return (
      <ConfirmationInscription
        titre="Dossier envoyé"
        texte={`Nous vérifions votre inscription à l’Ordre et vos pièces. Vous recevrez un e-mail à ${f.email.trim()} dès l’activation de votre compte.`}
        etapesSuivantes={['Ouvrir votre agenda', 'Ajouter un moyen de paiement', 'Compléter votre présentation']}
        lien="/"
        libelleLien="Retour à l’accueil"
        indice="Connexion : votre numéro et votre code PIN."
      />
    );
  }

  return (
    <EtapesInscription
      titre="Créer mon compte médecin"
      intro="3 étapes courtes. Le reste de votre fiche se complète après l’activation."
      etapes={ETAPES} etape={etape} erreur={erreur} enCours={envoi}
      onPrecedent={() => { setErreur(null); setEtape(etape - 1); }}
      onSuivant={suivant} libelleFinal="Envoyer mon dossier"
    >
      {etape === 1 && (
        <div className="row g-3">
          <div className="col-md-6">
            <label className="form-label-aps">Prénom <span className="required-mark">*</span></label>
            <input className="form-control" name="prenom" value={f.prenom} onChange={maj} autoComplete="given-name" />
          </div>
          <div className="col-md-6">
            <label className="form-label-aps">Nom <span className="required-mark">*</span></label>
            <input className="form-control" name="nom" value={f.nom} onChange={maj} autoComplete="family-name" />
          </div>
          <div className="col-12">
            <label className="form-label-aps">E-mail <span className="required-mark">*</span></label>
            <input type="email" className="form-control" name="email" value={f.email} onChange={maj} autoComplete="email" />
          </div>
          <div className="col-12">
            <label className="form-label-aps">Téléphone <span className="required-mark">*</span></label>
            <div className="d-flex gap-2">
              <select className="form-select" style={{ maxWidth: 150 }} aria-label="Pays" value={paysId}
                onChange={(e) => { changerPays(e.target.value); setPreuve(null); setF((x) => ({ ...x, ville_exercice_id: '' })); }}>
                {!paysId && <option value="">Pays</option>}
                {listePays.map((p) => <option key={p.pays_id} value={p.pays_id}>{p.nom}</option>)}
              </select>
              <input type="tel" inputMode="tel" className="form-control" name="telephone" value={f.telephone}
                onChange={(e) => { maj(e); setPreuve(null); }} autoComplete="tel" />
            </div>
          </div>
          {verification && (
            <div className="col-12">
              <VerificationTelephone telephone={f.telephone} pays_iso2={pays?.code_iso2 ?? null} objet="inscription"
                canaux={config?.canaux} preuve={preuve} onPreuve={setPreuve} />
            </div>
          )}
          <div className="col-md-6">
            <label className="form-label-aps">Code PIN (6 chiffres) <span className="required-mark">*</span></label>
            <input type="password" inputMode="numeric" autoComplete="new-password" maxLength={6} className="form-control"
              style={{ letterSpacing: '.4em' }} value={f.pin}
              onChange={(e) => setF((x) => ({ ...x, pin: e.target.value.replace(/\D/g, '').slice(0, 6) }))} />
            <div className="text-faint" style={{ fontSize: '.75rem' }}>Pour vous connecter avec votre numéro.</div>
          </div>
        </div>
      )}

      {etape === 2 && (
        <div className="row g-3">
          <div className="col-md-6">
            <label className="form-label-aps">Spécialité <span className="required-mark">*</span></label>
            <select className="form-select" name="specialite_id" value={f.specialite_id} onChange={maj}>
              <option value="">Choisir…</option>
              {specialites.map((s) => <option key={s.specialite_id} value={s.specialite_id}>{s.nom}</option>)}
            </select>
          </div>
          <div className="col-md-6">
            <label className="form-label-aps">Ville où vous consultez <span className="required-mark">*</span></label>
            <ChampVille
              name="ville_exercice_id" value={f.ville_exercice_id} onChange={maj} paysId={paysId} villes={villes}
              onVilleImportee={(v) => setVilles((l) => (l.some((x) => x.ville_id === v.ville_id) ? l : [...l, v]))}
              disabled={!paysId}
            />
          </div>
          <div className="col-md-6">
            <label className="form-label-aps">N° d’inscription à l’Ordre <span className="required-mark">*</span></label>
            <input className="form-control" name="numero_ordre" value={f.numero_ordre}
              onChange={(e) => { setOrdre(null); maj(e); }} onBlur={controlerOrdre} />
            {ordre?.appartient_ordre && (
              <div style={{ fontSize: '.78rem', color: 'var(--primary-dark, #0F6B4C)', fontWeight: 600 }}>
                <i className="fa-solid fa-circle-check" /> Trouvé au Tableau de l’Ordre{ordre.nom_complet ? ` : ${ordre.nom_complet}` : ''}
              </div>
            )}
            {ordre && !ordre.appartient_ordre && (
              <div className="text-faint" style={{ fontSize: '.78rem' }}>Non trouvé au Tableau : l’équipe vérifiera avec votre attestation.</div>
            )}
          </div>
          <div className="col-md-6">
            <label className="form-label-aps">Prix de la consultation (FCFA) <span className="required-mark">*</span></label>
            <input type="number" inputMode="numeric" min="0" step="500" className="form-control"
              name="tarif_indicatif" value={f.tarif_indicatif} onChange={maj} />
          </div>
          <div className="col-12">
            <div className="form-check form-switch">
              <input className="form-check-input" type="checkbox" id="cm-video" checked={f.teleconsultation_activee}
                onChange={(e) => setF((x) => ({ ...x, teleconsultation_activee: e.target.checked }))} />
              <label className="form-check-label" htmlFor="cm-video">Je propose aussi des consultations en vidéo</label>
            </div>
          </div>
        </div>
      )}

      {etape === 3 && (
        <>
          <div className="row g-3">
            <div className="col-md-6">
              <ChampFichier libelle="Pièce d’identité (CNI)" fichier={fichiers.cni}
                onChange={(v) => setFichiers((x) => ({ ...x, cni: v }))} />
            </div>
            <div className="col-md-6">
              <ChampFichier libelle="Attestation de l’Ordre" fichier={fichiers.attestation}
                onChange={(v) => setFichiers((x) => ({ ...x, attestation: v }))} />
            </div>
            <div className="col-md-6">
              <ChampFichier libelle="Photo de profil" facultatif pdf={false} fichier={fichiers.photo}
                onChange={(v) => setFichiers((x) => ({ ...x, photo: v }))} />
            </div>
          </div>
          <p className="text-faint mt-3" style={{ fontSize: '.8rem' }}>
            Vos pièces ne sont vues que par l’équipe qui valide votre compte.
          </p>
          <CaseAcceptationLegale id="cm-cgu" className="form-check" checked={cgu} onChange={setCgu} />
        </>
      )}
    </EtapesInscription>
  );
}
