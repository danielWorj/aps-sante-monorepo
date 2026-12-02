// src/pages/Accueil.jsx
//
// Une seule question : « Quel médecin cherchez-vous ? ».
// Recherche libre, spécialités en un toucher, et un gros bouton Urgence.
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Entete } from '../components/ui';
import { useSession } from '../context/Session';
import * as api from '../services/api';

const PRIORITAIRES = ['général', 'pédiatr', 'gynéc', 'dentist', 'cardio', 'dermato', 'ophtalm', 'orl'];

// Spécialités courantes d'abord, puis l'ordre alphabétique.
function trier(liste) {
  const rang = (s) => {
    const nom = (s.nom || '').toLowerCase();
    const i = PRIORITAIRES.findIndex((p) => nom.includes(p));
    return i === -1 ? PRIORITAIRES.length : i;
  };
  return [...liste].sort((a, b) => rang(a) - rang(b) || a.nom.localeCompare(b.nom, 'fr'));
}

export default function Accueil() {
  const navigate = useNavigate();
  const { pays, listePays, choisirPays } = useSession();
  const [texte, setTexte] = useState('');
  const [specialites, setSpecialites] = useState([]);

  useEffect(() => {
    let annule = false;
    api.listerSpecialites().then((l) => { if (!annule) setSpecialites(trier(l)); }).catch(() => {});
    return () => { annule = true; };
  }, []);

  const chercher = (e) => {
    e.preventDefault();
    navigate(texte.trim() ? `/medecins?q=${encodeURIComponent(texte.trim())}` : '/medecins');
  };

  return (
    <>
      <Entete />
      <main className="page pile-l" style={{ paddingTop: 20 }}>
        <h1>Trouvez un médecin et réservez en 2 minutes</h1>

        <Link to="/urgence" className="btn btn-urgence">
          <i className="fa-solid fa-truck-medical" /> Urgence
        </Link>

        <form onSubmit={chercher} className="pile">
          <div className="recherche">
            <i className="fa-solid fa-magnifying-glass" style={{ color: 'var(--encre-pale)' }} />
            <input
              value={texte} onChange={(e) => setTexte(e.target.value)}
              placeholder="Spécialité ou nom du médecin" aria-label="Rechercher un médecin" enterKeyHint="search"
            />
          </div>
          <button type="submit" className="btn">Chercher</button>
        </form>

        {specialites.length > 0 && (
          <section className="pile">
            <h2>Ou choisissez</h2>
            <div className="puces">
              {specialites.slice(0, 8).map((s) => (
                <Link key={s.specialite_id} to={`/medecins?specialite_id=${s.specialite_id}`} className="puce" style={{ textDecoration: 'none', color: 'inherit' }}>
                  {s.nom}
                </Link>
              ))}
              <Link to="/medecins" className="puce" style={{ textDecoration: 'none', color: 'var(--vert-fonce)' }}>Toutes</Link>
            </div>
          </section>
        )}

        {listePays.length > 1 && (
          <label className="champ">
            <span style={{ fontWeight: 600, color: 'var(--encre-douce)' }}><i className="fa-solid fa-location-dot" /> Pays</span>
            <select value={pays?.pays_id ?? ''} onChange={(e) => choisirPays(e.target.value)}>
              {listePays.map((p) => <option key={p.pays_id} value={p.pays_id}>{p.nom}</option>)}
            </select>
          </label>
        )}

        <p className="centre aide">
          Professionnel de santé ? <Link to="/inscription">Créer votre compte</Link>
        </p>
      </main>
    </>
  );
}
