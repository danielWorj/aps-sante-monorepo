// bandeau-agenda-vide.jsx
//
// Espace médecin : bandeau ambre « Aucune disponibilité cette semaine » tant
// que le médecin n'a aucun créneau libre sur les 7 prochains jours (maquette
// mobile/modifications-client-express.html, point 8). Le même rappel part
// chaque matin en push, dans la cloche et sur WhatsApp (au plus une fois par
// semaine, côté serveur). Relu à chaque changement de page de l'espace.
import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { obtenirEtatMonAgenda } from "../../../services/alertesMedecinService";

export default function BandeauAgendaVide() {
  const { pathname } = useLocation();
  const [vide, setVide] = useState(false);
  const surAgenda = pathname.startsWith("/portail/medecin-agenda");

  useEffect(() => {
    let annule = false;
    obtenirEtatMonAgenda()
      .then((e) => { if (!annule) setVide(Boolean(e?.vide)); })
      .catch(() => { if (!annule) setVide(false); });
    return () => { annule = true; };
  }, [pathname]);

  if (!vide) return null;
  return (
    <div className="container-aps">
      <div className="bav" role="status">
        <i className="fa-solid fa-calendar-xmark bav-ic" aria-hidden="true" />
        <div className="bav-texte">
          <b>Aucune disponibilité cette semaine</b>
          <span>Les patients ne peuvent pas réserver avec vous. Ajoutez vos créneaux pour les 7 prochains jours.</span>
        </div>
        {!surAgenda && (
          <Link to="/portail/medecin-agenda" className="bav-btn">Mettre à jour mon agenda</Link>
        )}
      </div>
    </div>
  );
}
