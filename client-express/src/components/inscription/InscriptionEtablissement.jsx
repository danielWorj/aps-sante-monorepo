// src/components/inscription/InscriptionEtablissement.jsx
//
// Inscription courte d'un établissement (application simplifiée), même
// apparence que les formulaires du site, en 3 étapes :
//   1. Vous             compte personnel (sauté si déjà connecté) : prénom,
//                       nom, numéro, PIN (InscriptionPatientExpress) ;
//   2. L'établissement  nom, ville, téléphone + les seuls champs que le
//                       serveur exige pour ce type ;
//   3. Pièces           fichiers exigés par le serveur, conditions.
// La fiche est rattachée au compte connecté (responsable_moi=true) : il en
// devient le responsable et la retrouve dans « Choisir mon espace ». Retirés
// du formulaire (à compléter dans l'espace) : description, adresse détaillée,
// position, horaires, agents, services.
import { useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { usePays } from '../../context/PaysContext';
import { apiFetch } from '../../lib/apiClient';
import { listerVilles } from '../../services/geoService';
import ChampVille from '../ui/ChampVille';
import CaseAcceptationLegale from '../legal/CaseAcceptationLegale';
import InscriptionPatientExpress from '../patient/InscriptionPatientExpress';
import EtapesInscription from './EtapesInscription';
import ChampFichier from './ChampFichier';
import ConfirmationInscription from './ConfirmationInscription';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Par type : route, champs exigés par le serveur en plus de nom / pays /
// ville / téléphone, et pièces exigées à la création.
const TYPES = {
  pharmacie: {
    titre: 'Inscrire ma pharmacie',
    route: '/pharmacies',
    champs: [{ cle: 'numero_ordre_titulaire', libelle: 'N° d’Ordre du pharmacien titulaire' }],
    pieces: [
      { cle: 'image_pharmacie', libelle: 'Photo de la pharmacie', pdf: false },
      { cle: 'piece_identite', libelle: 'Pièce d’identité du titulaire' },
      { cle: 'document_agrement', libelle: 'Agrément officiel' },
    ],
  },
  structure: {
    titre: 'Inscrire mon centre de santé',
    route: '/centres-sante',
    champs: [{
      cle: 'type_structure', libelle: 'Type d’établissement',
      choix: [['clinique', 'Clinique'], ['hopital', 'Hôpital'], ['centre_medical', 'Centre médical'], ['dispensaire', 'Dispensaire']],
    }],
    pieces: [
      { cle: 'image_structure', libelle: 'Photo de l’établissement', pdf: false },
      { cle: 'piece_identite', libelle: 'Pièce d’identité du responsable' },
      { cle: 'document_agrement', libelle: 'Agrément officiel' },
    ],
  },
  laboratoire: {
    titre: 'Inscrire mon laboratoire',
    route: '/laboratoires',
    champs: [
      { cle: 'localisation', libelle: 'Adresse (quartier, repère)' },
      { cle: 'email', libelle: 'E-mail du laboratoire', type: 'email' },
      { cle: 'agrement', libelle: 'N° d’agrément' },
    ],
    pieces: [
      { cle: 'image_laboratoire', libelle: 'Photo ou logo du laboratoire', pdf: false },
      { cle: 'piece_identite', libelle: 'Pièce d’identité du responsable' },
      { cle: 'document_agrement', libelle: 'Agrément officiel' },
    ],
  },
  assurance: {
    titre: 'Inscrire mon assurance',
    route: '/services-assurance',
    champs: [
      { cle: 'type_acteur', libelle: 'Vous êtes', choix: [['compagnie', 'Une compagnie'], ['courtier', 'Un courtier'], ['agent_general', 'Un agent général']] },
      { cle: 'email', libelle: 'E-mail de contact', type: 'email' },
      { cle: 'agrement', libelle: 'N° d’agrément' },
    ],
    pieces: [{ cle: 'image_assurance', libelle: 'Logo ou photo', pdf: false }],
  },
};

const ETAPES = [
  { titre: 'Vous', icone: 'fa-user', desc: 'Votre compte personnel' },
  { titre: 'L’établissement', icone: 'fa-building', desc: 'Nom, ville, téléphone' },
  { titre: 'Pièces', icone: 'fa-file-shield', desc: 'Justificatifs demandés' },
];

export default function InscriptionEtablissement({ type }) {
  const conf = TYPES[type];
  const { isAuthenticated, user, status, rafraichirEspaces } = useAuth();
  const { pays } = usePays();
  const [etapeChoisie, setEtape] = useState(2);
  // ?type=compagnie|courtier|agent_general (choix du rôle à l'onboarding) : préremplit « Vous êtes ».
  const [f, setF] = useState(() => {
    const typeActeur = new URLSearchParams(window.location.search).get('type');
    return {
      nom: '', ville_id: '', telephone: '',
      ...(type === 'assurance' && ['compagnie', 'courtier', 'agent_general'].includes(typeActeur) ? { type_acteur: typeActeur } : {}),
    };
  });
  const [fichiers, setFichiers] = useState({});
  const [cgu, setCgu] = useState(false);
  const [villes, setVilles] = useState([]);
  const [erreur, setErreur] = useState(null);
  const [envoi, setEnvoi] = useState(false);
  const [fini, setFini] = useState(false);
  const paysId = pays?.pays_id ?? '';

  useEffect(() => {
    if (!paysId) return undefined;
    let annule = false;
    listerVilles(paysId)
      .then((d) => { if (!annule) setVilles(d.villes || []); })
      .catch(() => { if (!annule) setVilles([]); });
    return () => { annule = true; };
  }, [paysId]);

  // Personne de connecté : l'étape « Vous » passe d'abord.
  const etape = isAuthenticated ? etapeChoisie : 1;
  const telephone = f.telephone || user?.telephone || '';

  const valider = () => {
    if (etape === 2) {
      if (!f.nom.trim()) return 'Indiquez le nom de l’établissement.';
      if (!f.ville_id) return 'Choisissez la ville.';
      if (!telephone.trim()) return 'Indiquez le téléphone de l’établissement.';
      const vide = conf.champs.find((c) => !String(f[c.cle] ?? '').trim());
      if (vide) return `Complétez : ${vide.libelle}.`;
      const email = conf.champs.find((c) => c.type === 'email');
      if (email && !EMAIL.test(String(f[email.cle]).trim())) return 'Adresse e-mail invalide.';
    }
    if (etape === 3) {
      const manquante = conf.pieces.find((p) => !fichiers[p.cle]);
      if (manquante) return `Ajoutez : ${manquante.libelle}.`;
      if (!cgu) return 'Acceptez les conditions pour envoyer.';
    }
    return null;
  };

  const suivant = async () => {
    const e = valider();
    setErreur(e);
    if (e) return;
    if (etape === 2) { setEtape(3); return; }
    setEnvoi(true);
    try {
      const corps = new FormData();
      const champs = {
        accepte_cgu: 'true', responsable_moi: 'true',
        nom: f.nom.trim(), pays_id: paysId, ville_id: f.ville_id, telephone: telephone.trim(),
      };
      conf.champs.forEach((c) => { champs[c.cle] = String(f[c.cle]).trim(); });
      Object.entries(champs).forEach(([k, v]) => corps.append(k, v));
      conf.pieces.forEach((p) => corps.append(p.cle, fichiers[p.cle]));
      await apiFetch(conf.route, { method: 'POST', body: corps });
      await rafraichirEspaces?.();
      setFini(true);
    } catch (err) {
      setErreur(err.message || 'L’envoi a échoué. Réessayez.');
    } finally {
      setEnvoi(false);
    }
  };

  if (fini) {
    return (
      <ConfirmationInscription
        titre="Demande envoyée"
        texte={`Nous vérifions vos pièces avant de publier ${f.nom.trim()}. Vous la retrouvez dès maintenant dans votre espace.`}
        etapesSuivantes={['Ajouter vos horaires', 'Compléter la présentation et les photos']}
        lien="/choisir-espace"
        libelleLien="Ouvrir mon espace"
      />
    );
  }

  return (
    <EtapesInscription
      titre={conf.titre}
      intro="3 étapes courtes. Le reste de la fiche se complète ensuite dans votre espace."
      etapes={ETAPES} etape={etape} erreur={erreur} enCours={envoi}
      onPrecedent={etape === 3 ? () => { setErreur(null); setEtape(2); } : undefined}
      onSuivant={suivant}
      masquerNavigation={etape === 1}
    >
      {etape === 1 && status !== 'loading' && (
        <>
          <p className="text-faint" style={{ fontSize: '.85rem' }}>
            D’abord votre compte personnel : vous serez le responsable de la fiche.
          </p>
          <InscriptionPatientExpress idPrefixe="ie" libelleBouton="Créer mon compte et continuer" />
        </>
      )}

      {etape === 2 && (
        <div className="row g-3">
          <div className="col-12">
            <label className="form-label-aps">Nom <span className="required-mark">*</span></label>
            <input className="form-control" value={f.nom} onChange={(e) => setF((x) => ({ ...x, nom: e.target.value }))} />
          </div>
          <div className="col-md-6">
            <label className="form-label-aps">Ville <span className="required-mark">*</span></label>
            <ChampVille
              name="ville_id" value={f.ville_id} paysId={paysId} villes={villes} disabled={!paysId}
              onChange={(e) => setF((x) => ({ ...x, ville_id: e.target.value }))}
              onVilleImportee={(v) => setVilles((l) => (l.some((x) => x.ville_id === v.ville_id) ? l : [...l, v]))}
            />
          </div>
          <div className="col-md-6">
            <label className="form-label-aps">Téléphone <span className="required-mark">*</span></label>
            <input type="tel" inputMode="tel" className="form-control" value={telephone}
              onChange={(e) => setF((x) => ({ ...x, telephone: e.target.value }))} />
          </div>
          {conf.champs.map((c) => (
            <div className="col-md-6" key={c.cle}>
              <label className="form-label-aps">{c.libelle} <span className="required-mark">*</span></label>
              {c.choix ? (
                <select className="form-select" value={f[c.cle] ?? ''} onChange={(e) => setF((x) => ({ ...x, [c.cle]: e.target.value }))}>
                  <option value="">Choisir…</option>
                  {c.choix.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              ) : (
                <input type={c.type ?? 'text'} className="form-control" value={f[c.cle] ?? ''}
                  onChange={(e) => setF((x) => ({ ...x, [c.cle]: e.target.value }))} />
              )}
            </div>
          ))}
        </div>
      )}

      {etape === 3 && (
        <>
          <div className="row g-3">
            {conf.pieces.map((p) => (
              <div className="col-md-6" key={p.cle}>
                <ChampFichier libelle={p.libelle} pdf={p.pdf !== false} fichier={fichiers[p.cle] ?? null}
                  onChange={(v) => setFichiers((x) => ({ ...x, [p.cle]: v }))} />
              </div>
            ))}
          </div>
          <p className="text-faint mt-3" style={{ fontSize: '.8rem' }}>
            Ces pièces ne sont vues que par l’équipe qui valide la fiche.
          </p>
          <CaseAcceptationLegale id="ie-cgu" className="form-check" checked={cgu} onChange={setCgu} />
        </>
      )}
    </EtapesInscription>
  );
}
