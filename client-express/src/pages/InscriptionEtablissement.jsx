// src/pages/InscriptionEtablissement.jsx
//
// Pharmacie, centre de santé, laboratoire ou assurance, en 3 écrans :
//   1. Vous             compte personnel (sauté si déjà connecté) : prénom,
//                       nom, numéro, PIN (POST /auth/register-express) ;
//   2. L'établissement  nom, ville, téléphone + 1 ou 2 champs propres au type ;
//   3. Pièces           photos demandées par le serveur, conditions.
// La fiche est rattachée au compte connecté (responsable_moi) : il en est le
// responsable et la retrouve dans « Choisir mon espace ». Le reste (horaires,
// services, position…) se complète depuis l'espace du site complet.
import { useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import ChampPhoto from '../components/ChampPhoto';
import Identification from '../components/Identification';
import { Alerte, Entete, Info, Progression } from '../components/ui';
import { useSession } from '../context/Session';
import { URL_SITE_COMPLET } from '../lib/liens';
import { NOM_MARQUE } from '../lib/marque';
import * as api from '../services/api';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Ce que chaque type demande en plus du nom, de la ville et du téléphone
// (champs obligatoires côté serveur), et ses pièces.
const TYPES = {
  pharmacie: {
    titre: 'Pharmacie',
    champs: [{ cle: 'numero_ordre_titulaire', libelle: 'N° d’Ordre du pharmacien titulaire' }],
    pieces: [
      { cle: 'image_pharmacie', libelle: 'Photo de la pharmacie', pdf: false },
      { cle: 'piece_identite', libelle: 'Pièce d’identité du titulaire' },
      { cle: 'document_agrement', libelle: 'Agrément officiel' },
    ],
  },
  structure: {
    titre: 'Centre de santé',
    champs: [{
      cle: 'type_structure', libelle: 'Type', choix: [
        ['clinique', 'Clinique'], ['hopital', 'Hôpital'], ['centre_medical', 'Centre médical'], ['dispensaire', 'Dispensaire'],
      ],
    }],
    pieces: [
      { cle: 'image_structure', libelle: 'Photo de l’établissement', pdf: false },
      { cle: 'piece_identite', libelle: 'Pièce d’identité du responsable' },
      { cle: 'document_agrement', libelle: 'Agrément officiel' },
    ],
  },
  laboratoire: {
    titre: 'Laboratoire',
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
    titre: 'Assurance',
    champs: [
      { cle: 'type_acteur', libelle: 'Vous êtes', choix: [['compagnie', 'Compagnie'], ['courtier', 'Courtier']] },
      { cle: 'email', libelle: 'E-mail de contact', type: 'email' },
      { cle: 'agrement', libelle: 'N° d’agrément' },
    ],
    pieces: [{ cle: 'image_assurance', libelle: 'Logo ou photo', pdf: false }],
  },
};

export default function InscriptionEtablissement() {
  const { type } = useParams();
  const conf = TYPES[type];
  const { connecte, utilisateur, pays, statut } = useSession();
  const [etapeChoisie, setEtape] = useState(2);
  const [f, setF] = useState({ nom: '', ville_id: '', telephone: '' });
  const [pieces, setPieces] = useState({});
  const [cgu, setCgu] = useState(false);
  const [villes, setVilles] = useState({ pays: null, liste: [] });
  const [erreur, setErreur] = useState(null);
  const [envoi, setEnvoi] = useState(false);
  const [fini, setFini] = useState(false);
  const paysId = pays?.pays_id ?? '';

  useEffect(() => {
    if (!paysId) return undefined;
    let annule = false;
    api.listerVilles(paysId)
      .then((l) => { if (!annule) setVilles({ pays: paysId, liste: [...l].sort((a, b) => a.nom.localeCompare(b.nom, 'fr')) }); })
      .catch(() => { if (!annule) setVilles({ pays: paysId, liste: [] }); });
    return () => { annule = true; };
  }, [paysId]);
  const listeVilles = villes.pays === paysId ? villes.liste : [];

  // Pas connecté : l'écran « Vous » passe d'abord.
  const etape = connecte ? etapeChoisie : 1;
  const telephone = f.telephone || (utilisateur?.telephone ?? '');

  const champsVides = useMemo(
    () => (conf ? conf.champs.filter((c) => !String(f[c.cle] ?? '').trim()) : []),
    [conf, f]
  );

  if (!conf) return <Navigate to="/inscription" replace />;

  const valider = () => {
    if (etape === 2) {
      if (!f.nom.trim()) return 'Indiquez le nom de l’établissement.';
      if (!f.ville_id) return 'Choisissez la ville.';
      if (!telephone.trim()) return 'Indiquez un numéro de téléphone.';
      if (champsVides.length) return `Complétez : ${champsVides[0].libelle}.`;
      const email = conf.champs.find((c) => c.type === 'email');
      if (email && !EMAIL.test(String(f[email.cle]).trim())) return 'Adresse e-mail invalide.';
    }
    if (etape === 3) {
      const manquante = conf.pieces.find((p) => !pieces[p.cle]);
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
      const champs = { accepte_cgu: true, nom: f.nom.trim(), pays_id: paysId, ville_id: f.ville_id, telephone: telephone.trim() };
      conf.champs.forEach((c) => { champs[c.cle] = String(f[c.cle]).trim(); });
      await api.creerEtablissement(type, champs, pieces);
      setFini(true);
    } catch (err) {
      setErreur(err.message || 'L’envoi a échoué. Réessayez.');
    } finally {
      setEnvoi(false);
    }
  };

  if (fini) {
    return (
      <>
        <Entete />
        <main className="page pile-l centre" style={{ paddingTop: 24 }}>
          <div className="succes-icone"><i className="fa-solid fa-check" /></div>
          <h1>Demande envoyée</h1>
          <p>L’équipe {NOM_MARQUE} vérifie vos pièces avant de publier <b>{f.nom.trim()}</b>.</p>
          <p className="aide">Retrouvez-la dans votre espace : horaires, services et photos s’y complètent.</p>
          <a href={`${URL_SITE_COMPLET}/choisir-espace`} className="btn">Ouvrir mon espace</a>
          <Link to="/" className="btn btn-second">Accueil</Link>
        </main>
      </>
    );
  }

  return (
    <>
      <Entete retour />
      <main className="page pile-l" style={{ paddingTop: 8 }}>
        <Progression etape={etape} total={3} libelle={['Vous', 'L’établissement', 'Les pièces'][etape - 1]} />
        <h1>Inscription {conf.titre.toLowerCase()}</h1>

        {etape === 1 && statut !== 'chargement' && (
          <section className="pile">
            <Info>D’abord votre compte personnel : vous serez le responsable de la fiche.</Info>
            <Identification modeInitial="nouveau" />
          </section>
        )}

        {etape === 2 && (
          <section className="pile">
            <label className="champ"><span>Nom</span>
              <input value={f.nom} onChange={(e) => setF((x) => ({ ...x, nom: e.target.value }))} />
            </label>
            <label className="champ"><span>Ville</span>
              <select value={f.ville_id} onChange={(e) => setF((x) => ({ ...x, ville_id: e.target.value }))}>
                <option value="">Choisir…</option>
                {listeVilles.map((v) => <option key={v.ville_id} value={v.ville_id}>{v.nom}</option>)}
              </select>
            </label>
            <label className="champ"><span>Téléphone de l’établissement</span>
              <input type="tel" inputMode="tel" value={telephone} onChange={(e) => setF((x) => ({ ...x, telephone: e.target.value }))} />
            </label>
            {conf.champs.map((c) => (
              <label key={c.cle} className="champ"><span>{c.libelle}</span>
                {c.choix ? (
                  <select value={f[c.cle] ?? ''} onChange={(e) => setF((x) => ({ ...x, [c.cle]: e.target.value }))}>
                    <option value="">Choisir…</option>
                    {c.choix.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                ) : (
                  <input type={c.type ?? 'text'} inputMode={c.type === 'email' ? 'email' : undefined}
                    value={f[c.cle] ?? ''} onChange={(e) => setF((x) => ({ ...x, [c.cle]: e.target.value }))} />
                )}
              </label>
            ))}
          </section>
        )}

        {etape === 3 && (
          <section className="pile">
            <Info>Ces pièces sont vues uniquement par l’équipe qui valide la fiche.</Info>
            {conf.pieces.map((p) => (
              <ChampPhoto key={p.cle} libelle={p.libelle} pdf={p.pdf !== false} fichier={pieces[p.cle] ?? null}
                onChange={(v) => setPieces((x) => ({ ...x, [p.cle]: v }))} />
            ))}
            <label className="case">
              <input type="checkbox" checked={cgu} onChange={(e) => setCgu(e.target.checked)} />
              <span>
                J’accepte les <a href={`${URL_SITE_COMPLET}/cgu`} target="_blank" rel="noopener noreferrer">conditions</a> et
                la <a href={`${URL_SITE_COMPLET}/confidentialite`} target="_blank" rel="noopener noreferrer">confidentialité</a>.
              </span>
            </label>
          </section>
        )}

        <Alerte>{erreur}</Alerte>
        {etape === 3 && <button type="button" className="lien" onClick={() => { setErreur(null); setEtape(2); }}>Étape précédente</button>}
      </main>

      {etape > 1 && (
        <div className="barre-bas">
          <div>
            <button type="button" className="btn" onClick={suivant} disabled={envoi}>
              {envoi ? <><i className="fa-solid fa-spinner fa-spin" /> Envoi…</> : etape === 2 ? 'Continuer' : 'Envoyer'}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
