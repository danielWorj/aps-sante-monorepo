// src/App.jsx — routes de l'application simplifiée.
//
// Parcours patient :  /  ->  /medecins  ->  /rdv/:id  ->  /payer/:rdvId  ->  /rdv-confirme/:rdvId
// Urgence :           /urgence (numéros + médecins disponibles le plus tôt)
// Comptes :           /connexion, /inscription, /pro/medecin, /pro/:type (pharmacie|structure|laboratoire|assurance)
// Retours Stripe :    /paiement/succes, /paiement/annule (mêmes chemins que le site complet)
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useEffect } from 'react';
import { SessionProvider } from './context/Session';
import Accueil from './pages/Accueil';
import Medecins from './pages/Medecins';
import PriseRdv from './pages/PriseRdv';
import Payer from './pages/Payer';
import RdvConfirme from './pages/RdvConfirme';
import RetourPaiement from './pages/RetourPaiement';
import Urgence from './pages/Urgence';
import Connexion from './pages/Connexion';
import Inscription from './pages/Inscription';
import InscriptionMedecin from './pages/InscriptionMedecin';
import InscriptionEtablissement from './pages/InscriptionEtablissement';

function HautDePage() {
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  return null;
}

export default function App() {
  return (
    <SessionProvider>
      <BrowserRouter>
        <HautDePage />
        <Routes>
          <Route path="/" element={<Accueil />} />
          <Route path="/medecins" element={<Medecins />} />
          <Route path="/rdv/:medecinId" element={<PriseRdv />} />
          <Route path="/payer/:rdvId" element={<Payer />} />
          <Route path="/rdv-confirme/:rdvId" element={<RdvConfirme />} />
          <Route path="/paiement/succes" element={<RetourPaiement succes />} />
          <Route path="/paiement/annule" element={<RetourPaiement />} />
          <Route path="/urgence" element={<Urgence />} />
          <Route path="/connexion" element={<Connexion />} />
          <Route path="/inscription" element={<Inscription />} />
          <Route path="/pro/medecin" element={<InscriptionMedecin />} />
          <Route path="/pro/:type" element={<InscriptionEtablissement />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </SessionProvider>
  );
}
