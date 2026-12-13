import { Outlet, useMatches } from 'react-router-dom';
import Navbar from './components/Navbar';
import Annonce from './components/annonce';
import Footer from './components/Footer';
import { useEcranEtroit } from './hooks/useEcranEtroit';

// Footer seulement sur les pages du menu principal (maquette
// mobile/modifications-client-express.html, point 9), d'après handle.footer
// des routes (router.jsx) :
//   'toujours' : Accueil, À propos, Contact, CGU, confidentialité ;
//   'pc'       : annuaires du menu (Médecins, Assurances, Centres de santé,
//                Pharmacies, Laboratoires), footer sur PC, pas sur téléphone.
// Fiches, parcours, connexion, paiement… : pas de footer.
export default function App() {
  const matches = useMatches();
  const etroit = useEcranEtroit();
  const footer = [...matches].reverse().find((m) => m.handle?.footer)?.handle.footer;
  const afficherFooter = footer === 'toujours' || (footer === 'pc' && !etroit);
  return (
    <>
      <Navbar />
      <Annonce />
      <Outlet />
      {afficherFooter && <Footer />}
    </>
  );
}
