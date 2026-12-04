// src/pages/Avis.jsx — « Avis des patients » : derniers avis publiés, tous
// médecins confondus (GET /avis-medecin/recents), avec un lien vers la
// fiche du médecin concerné. Lien « Tous les avis » de l'accueil.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import CarteAvis from '../components/avis/CarteAvis';
import { listerAvisRecents } from '../services/reputationMedecinService';
import '../assets/styles/reputation-medecin.css';

const PAR_PAGE = 10;

const nomMedecin = (m) => `Dr ${m?.utilisateur?.prenom || ''} ${m?.utilisateur?.nom || ''}`.trim();

export default function Avis() {
  const [page, setPage] = useState(1);
  const [etat, setEtat] = useState({ chargement: true, avis: [], pages: 1, erreur: null });

  useEffect(() => {
    let annule = false;
    listerAvisRecents({ page, par_page: PAR_PAGE })
      .then((d) => {
        if (!annule) setEtat({ chargement: false, avis: d.avis || [], pages: d.pagination?.pages || 1, erreur: null });
      })
      .catch((e) => {
        if (!annule) setEtat({ chargement: false, avis: [], pages: 1, erreur: e.message || 'Impossible de charger les avis.' });
      });
    return () => { annule = true; };
  }, [page]);

  const changerPage = (p) => {
    setEtat((e) => ({ ...e, chargement: true }));
    setPage(p);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="container-aps" style={{ maxWidth: 860, padding: '2.5rem 1rem 4rem' }}>
      <h1 className="aps-h2">Avis des patients</h1>
      <p className="aps-t-s mt-2 mb-4">
        Les avis sont laissés après une consultation et relus avant publication.
      </p>

      {etat.erreur && <div className="alert alert-danger">{etat.erreur}</div>}
      {etat.chargement && <p className="aps-t-s"><i className="fa-solid fa-spinner fa-spin" /> Chargement…</p>}
      {!etat.chargement && !etat.erreur && etat.avis.length === 0 && (
        <p className="aps-t-s">Aucun avis publié pour le moment.</p>
      )}

      {!etat.chargement && etat.avis.map((a) => (
        <div key={a.avis_id} className="mb-3">
          <Link to={`/profil/${a.medecin?.medecin_id}`} className="aps-lnk d-inline-flex mb-2">
            <i className="fa-solid fa-user-doctor" /> {nomMedecin(a.medecin)}
            {a.medecin?.specialite?.nom && <span className="aps-t-xs ms-1">· {a.medecin.specialite.nom}</span>}
          </Link>
          <CarteAvis avis={a} nomMedecin={nomMedecin(a.medecin)} />
        </div>
      ))}

      {etat.pages > 1 && (
        <nav className="d-flex justify-content-center gap-2 mt-4" aria-label="Pages d'avis">
          <button type="button" className="btn btn-outline-primary btn-sm-aps" disabled={page <= 1 || etat.chargement} onClick={() => changerPage(page - 1)}>
            <i className="fa-solid fa-arrow-left" /> Précédents
          </button>
          <span className="aps-t-s align-self-center">Page {page} / {etat.pages}</span>
          <button type="button" className="btn btn-outline-primary btn-sm-aps" disabled={page >= etat.pages || etat.chargement} onClick={() => changerPage(page + 1)}>
            Suivants <i className="fa-solid fa-arrow-right" />
          </button>
        </nav>
      )}
    </div>
  );
}
