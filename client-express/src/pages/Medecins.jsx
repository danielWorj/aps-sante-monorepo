// src/pages/Medecins.jsx
//
// Liste des médecins du pays, disponibles le plus tôt en premier
// (GET /medecins?prochain_creneau=true). Une carte = nom, spécialité,
// ville, prix, prochain créneau et un seul bouton « Réserver ».
// Recherche libre : si le texte correspond à une spécialité, on filtre par
// spécialité, sinon par nom de médecin.
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Alerte, Avatar, Chargement, Entete } from '../components/ui';
import { useSession } from '../context/Session';
import { heureCabinet, jourCabinet } from '../lib/creneaux';
import { jourRelatif, montant, nomMedecin } from '../lib/format';
import * as api from '../services/api';

const PAR_PAGE = 10;

const sansAccents = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function ProchainCreneau({ creneau }) {
  if (!creneau) return <span className="dispo aucune"><i className="fa-regular fa-calendar" /> Sur demande</span>;
  return (
    <span className="dispo">
      <i className="fa-solid fa-circle" style={{ fontSize: '.55rem' }} />
      Disponible {jourRelatif(jourCabinet(creneau))} à {heureCabinet(creneau)}
    </span>
  );
}

export function CarteMedecin({ medecin }) {
  const infos = [medecin.specialite?.nom, medecin.ville_exercice?.nom].filter(Boolean).join(' · ');
  return (
    <article className="carte carte-medecin">
      <div className="medecin">
        <Avatar medecin={medecin} />
        <div style={{ minWidth: 0 }}>
          <p className="medecin-nom">{nomMedecin(medecin)}</p>
          {infos && <p className="medecin-info">{infos}</p>}
          {medecin.tarif_indicatif != null && <p className="medecin-info">{montant(medecin.tarif_indicatif)}</p>}
          <ProchainCreneau creneau={medecin.prochain_creneau} />
        </div>
      </div>
      <Link to={`/rdv/${medecin.medecin_id}${medecin.prochain_creneau ? `?creneau=${medecin.prochain_creneau.creneau_id}` : ''}`} className="btn">
        {medecin.prochain_creneau ? 'Réserver' : 'Demander un rendez-vous'}
      </Link>
    </article>
  );
}

export default function Medecins() {
  const [params, setParams] = useSearchParams();
  const { paysId } = useSession();
  const q = params.get('q') || '';
  const specialiteId = params.get('specialite_id') || '';
  const [texte, setTexte] = useState(q);
  const [specialites, setSpecialites] = useState(null);
  // Résultat de la dernière recherche, rangé sous sa clé : tant que la clé
  // courante n'a pas de résultat, on est en chargement.
  const [resultat, setResultat] = useState({ cle: null, medecins: [], erreur: null });
  const [visibles, setVisibles] = useState(PAR_PAGE);

  useEffect(() => {
    let annule = false;
    api.listerSpecialites().then((l) => { if (!annule) setSpecialites(l); }).catch(() => { if (!annule) setSpecialites([]); });
    return () => { annule = true; };
  }, []);

  // Texte libre -> spécialité reconnue, sinon recherche par nom.
  const filtre = useMemo(() => {
    if (specialiteId) return { specialite_id: specialiteId };
    if (!q) return {};
    const cle = sansAccents(q);
    const s = (specialites || []).find((x) => sansAccents(x.nom).includes(cle) || cle.includes(sansAccents(x.nom)));
    return s ? { specialite_id: s.specialite_id } : { recherche: q };
  }, [q, specialiteId, specialites]);

  const pret = specialites !== null && Boolean(paysId);
  const cle = pret ? JSON.stringify({ ...filtre, paysId }) : null;

  useEffect(() => {
    if (!cle) return undefined;
    let annule = false;
    api.listerMedecins({ ...filtre, pays_exercice_id: paysId })
      // Prise de RDV en ligne fermée (abonnement de présence) : rien à réserver ici.
      .then((l) => { if (!annule) setResultat({ cle, medecins: l.filter((m) => m.droits?.prise_rdv_en_ligne !== false), erreur: null }); })
      .catch((err) => { if (!annule) setResultat({ cle, medecins: [], erreur: err.message || 'Impossible de charger les médecins.' }); });
    return () => { annule = true; };
  }, [cle, filtre, paysId]);

  const chargement = !cle || resultat.cle !== cle;
  const medecins = chargement ? [] : resultat.medecins;
  const erreur = chargement ? null : resultat.erreur;

  const specialiteActive = (specialites || []).find((s) => s.specialite_id === filtre.specialite_id);

  const chercher = (e) => {
    e.preventDefault();
    setVisibles(PAR_PAGE);
    setParams(texte.trim() ? { q: texte.trim() } : {});
  };

  return (
    <>
      <Entete retour />
      <main className="page pile" style={{ paddingTop: 16 }}>
        <form onSubmit={chercher}>
          <div className="recherche">
            <i className="fa-solid fa-magnifying-glass" style={{ color: 'var(--encre-pale)' }} />
            <input value={texte} onChange={(e) => setTexte(e.target.value)} placeholder="Spécialité ou nom" aria-label="Rechercher" enterKeyHint="search" />
            {(q || specialiteId) && (
              <button type="button" className="lien" onClick={() => { setTexte(''); setVisibles(PAR_PAGE); setParams({}); }} aria-label="Effacer">
                <i className="fa-solid fa-xmark" />
              </button>
            )}
          </div>
        </form>

        <h1 style={{ fontSize: '1.25rem' }}>
          {specialiteActive ? specialiteActive.nom : filtre.recherche ? `« ${filtre.recherche} »` : 'Médecins disponibles'}
        </h1>

        <Alerte>{erreur}</Alerte>
        {chargement && <Chargement texte="Recherche des médecins disponibles…" />}

        {!chargement && !erreur && medecins.length === 0 && (
          <div className="vide pile">
            <p>Aucun médecin trouvé.</p>
            <button type="button" className="btn btn-second" onClick={() => { setTexte(''); setVisibles(PAR_PAGE); setParams({}); }}>Voir tous les médecins</button>
          </div>
        )}

        {!chargement && medecins.slice(0, visibles).map((m) => <CarteMedecin key={m.medecin_id} medecin={m} />)}

        {!chargement && medecins.length > visibles && (
          <button type="button" className="btn btn-second" onClick={() => setVisibles((v) => v + PAR_PAGE)}>
            Voir plus de médecins
          </button>
        )}
      </main>
    </>
  );
}
