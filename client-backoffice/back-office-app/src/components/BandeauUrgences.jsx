// src/components/BandeauUrgences.jsx
//
// Bandeau rouge affiché en haut de TOUTES les pages du back-office tant
// qu'une consultation urgente n'est pas prise en charge (la sonnerie, elle,
// vient de AlertesUrgencesContext). « Je la prends en charge » réserve la
// plus récente et ouvre son panneau de traitement.
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useToast } from './feedback';
import { useAlertesUrgences } from '../context/AlertesUrgencesContext';
import { prendreEnCharge } from '../services/consultationUrgenteService';
import '../assets/style/consultationsUrgentes.css';

const MOMENTS = {
  asap: 'dès que possible',
  matin: "aujourd'hui matin",
  aprem: "aujourd'hui après-midi",
  soir: "aujourd'hui soir",
  demain: 'demain',
  precis: 'jour et heure précis',
};

export default function BandeauUrgences() {
  const { compteurs, nouvelles, rafraichir } = useAlertesUrgences();
  const navigate = useNavigate();
  const toast = useToast();
  const [enCours, setEnCours] = useState(false);
  const u = compteurs?.plus_recente;
  if (!nouvelles || !u) return null;

  const prendre = async () => {
    setEnCours(true);
    try {
      await prendreEnCharge(u.urgence_id);
      toast.succes('Urgence prise en charge : appelez le médecin.');
    } catch (err) {
      toast.erreur(err.message || 'Prise en charge impossible.');
    } finally {
      setEnCours(false);
      await rafraichir();
      navigate(`/consultations-urgentes?ouvrir=${u.urgence_id}`);
    }
  };

  const heure = new Date(u.date_creation).toLocaleTimeString('fr-FR', {
    hour: '2-digit', minute: '2-digit', timeZone: u.fuseau || undefined,
  });
  const patient = `${u.patient?.prenom ?? ''} ${u.patient?.nom ?? ''}`.trim();

  return (
    <div className="urg-alerte-zone">
      <div className="urg-alerte" role="alert">
        <span className="cloche"><i className="fa-solid fa-bell"></i></span>
        <div className="txt">
          <b>{nouvelles > 1 ? `${nouvelles} nouvelles consultations urgentes` : 'Nouvelle consultation urgente'}</b>
          {patient} · {u.specialite?.nom} · {u.ville?.nom} · {MOMENTS[u.moment] || u.moment} · reçue à {heure}.
          {' '}La sonnerie continue tant qu'elle n'est pas prise en charge.
        </div>
        <button className="btn btn-danger" disabled={enCours} onClick={prendre}>
          <i className="fa-solid fa-hand me-2"></i>Je la prends en charge
        </button>
      </div>
    </div>
  );
}
