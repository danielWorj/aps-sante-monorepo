// src/components/urgence/BoutonConsultationUrgente.jsx
//
// Bouton flottant rouge « Consultation urgente » (pulsation douce, 2,4 s,
// coupée si l'utilisateur réduit les animations). Seul ajout sur les pages
// médecins existantes (annuaire /medecin et fiche /profil/:id), dont le
// design ne change pas. Il ouvre le parcours ParcoursUrgence.
// Masqué pour un compte connecté qui n'est pas patient (médecin, agent…).
import { useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import ParcoursUrgence from './ParcoursUrgence';
import './urgence.css';

/** @param {{ medecin?: object }} props medecin : fiche ouverte (parcours court). */
export default function BoutonConsultationUrgente({ medecin = null }) {
  const { isAuthenticated, user } = useAuth();
  const [ouvert, setOuvert] = useState(false);
  if (isAuthenticated && user?.role && user.role !== 'patient') return null;

  return (
    <>
      <span className="urg-racine">
        <button type="button" className="urg-fab" onClick={() => setOuvert(true)} aria-haspopup="dialog">
          <i className="fa-solid fa-truck-medical" aria-hidden="true" />
          <span className="long">Consultation urgente</span>
          <span className="court">Urgent</span>
        </button>
      </span>
      {ouvert && <ParcoursUrgence medecinFiche={medecin} onFermer={() => setOuvert(false)} />}
    </>
  );
}
