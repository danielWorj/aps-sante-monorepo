// src/pages/RdvConfirme.jsx
//
// Fin du parcours : RDV payé. Le serveur est la seule source de vérité :
// tant qu'il ne voit pas le paiement (webhook Stripe en route), on patiente.
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Alerte, Chargement, Entete, Info } from '../components/ui';
import { useSession } from '../context/Session';
import { dateHeureLisible } from '../lib/creneaux';
import { nomMedecin } from '../lib/format';
import { URL_SITE_COMPLET } from '../lib/liens';
import * as api from '../services/api';

export default function RdvConfirme() {
  const { rdvId } = useParams();
  const { connecte, statut } = useSession();
  const [rdv, setRdv] = useState(null);
  const [paye, setPaye] = useState(null); // null = vérification en cours
  const [erreur, setErreur] = useState(null);

  useEffect(() => {
    if (!connecte) return undefined;
    let annule = false;
    let minuteur;
    let essais = 0;
    const verifier = async () => {
      try {
        const [r, s] = await Promise.all([api.obtenirRendezVous(rdvId), api.statutPaiement(rdvId)]);
        if (annule) return;
        setRdv(r);
        if (s.paiement?.statut === 'reussie' || (r?.statut && !['cree', 'annule'].includes(r.statut))) { setPaye(true); return; }
        if (r?.statut === 'annule') { setPaye(false); return; }
      } catch (err) {
        if (!annule) setErreur(err.message);
      }
      essais += 1;
      if (!annule) {
        if (essais < 12) minuteur = setTimeout(verifier, 2000);
        else setPaye(false);
      }
    };
    verifier();
    return () => { annule = true; clearTimeout(minuteur); };
  }, [connecte, rdvId]);

  if (statut === 'chargement' || (connecte && paye === null && !erreur)) {
    return (<><Entete /><main className="page"><Chargement texte="Confirmation du paiement…" /></main></>);
  }
  if (!connecte) {
    return (<><Entete /><main className="page pile" style={{ paddingTop: 20 }}><Info>Connectez-vous pour voir ce rendez-vous.</Info><Link to="/connexion" className="btn">Se connecter</Link></main></>);
  }
  if (paye === false || erreur) {
    return (
      <>
        <Entete />
        <main className="page pile" style={{ paddingTop: 20 }}>
          <Alerte>{erreur || (rdv?.statut === 'annule' ? 'Ce rendez-vous a été annulé.' : 'Paiement pas encore confirmé.')}</Alerte>
          {rdv?.statut === 'cree' && <Link to={`/payer/${rdvId}`} className="btn">Payer</Link>}
          <Link to="/" className="btn btn-second">Accueil</Link>
        </main>
      </>
    );
  }

  return (
    <>
      <Entete />
      <main className="page pile-l centre" style={{ paddingTop: 24 }}>
        <div className="succes-icone"><i className="fa-solid fa-check" /></div>
        <h1>Rendez-vous réservé</h1>
        <div className="carte" style={{ textAlign: 'left' }}>
          <div className="ligne"><span>Médecin</span><span>{nomMedecin(rdv?.medecin)}</span></div>
          {rdv?.date_creneau && <div className="ligne"><span>Quand</span><span>{dateHeureLisible(rdv.date_creneau)}</span></div>}
          <div className="ligne"><span>Où</span><span>{rdv?.type_rdv === 'teleconsultation' ? 'En vidéo' : 'Au cabinet'}</span></div>
        </div>
        {rdv?.code_unique && rdv?.type_rdv !== 'teleconsultation' && (
          <div className="carte pile">
            <p className="aide">Votre code, à donner au médecin :</p>
            <p className="code-rdv">{rdv.code_unique}</p>
          </div>
        )}
        <p className="aide">Vous recevez un message dès que le médecin confirme{rdv?.type_rdv === 'teleconsultation' ? '' : ' avec l’adresse'}.</p>
        <a href={`${URL_SITE_COMPLET}/portail/patient-rdv`} className="btn">Mes rendez-vous</a>
        <Link to="/" className="btn btn-second">Accueil</Link>
      </main>
    </>
  );
}
