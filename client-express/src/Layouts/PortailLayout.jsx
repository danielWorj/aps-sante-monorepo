import { Outlet } from "react-router-dom";
import PortailNavbar from "./../components/portails/layouts/portail-navbar";
import PortailFooter from "../components/portails/layouts/portail-footer";
import BandeauAgendaVide from "../components/portails/components/bandeau-agenda-vide";
import "../components/portails/components/medecin-agenda.css";

export default function PortailLayout() {
  return (
    <div className="portail">
      <PortailNavbar />
      {/* Aucun créneau libre sur 7 jours : rappel de mettre à jour l'agenda. */}
      <BandeauAgendaVide />
      <Outlet />
      <PortailFooter />
    </div>
  );
}
