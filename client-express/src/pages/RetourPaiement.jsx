// src/pages/RetourPaiement.jsx
//
// Retours de Stripe Checkout (mêmes chemins que le site complet) :
//   /paiement/succes?rdv_id=…  -> page de confirmation (qui attend le serveur) ;
//   /paiement/annule?rdv_id=…  -> retour au choix du moyen de paiement.
import { Navigate, useSearchParams } from 'react-router-dom';

export default function RetourPaiement({ succes = false }) {
  const [params] = useSearchParams();
  const rdvId = params.get('rdv_id');
  if (!rdvId) return <Navigate to="/" replace />;
  return <Navigate to={succes ? `/rdv-confirme/${rdvId}` : `/payer/${rdvId}`} replace />;
}
