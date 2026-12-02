// src/pages/Payer.jsx
//
// Paiement d'un RDV créé (statut « cree ») : deux gros choix, Mobile Money
// ou carte, avec le total exact calculé par le serveur (devis). Le montant
// n'est jamais envoyé : le serveur le recalcule. Le client ne confirme
// jamais rien lui-même : il attend que le serveur voie le paiement.
//   - Mobile Money (CamPay) : demande de validation sur le téléphone, puis
//     sondage de GET /paiement/rendez-vous/:id/paiement ;
//   - Carte (Stripe Checkout) : redirection, retour sur /paiement/succes.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import Identification from '../components/Identification';
import { Alerte, Chargement, Entete, Info, Progression } from '../components/ui';
import { useSession } from '../context/Session';
import { dateHeureLisible } from '../lib/creneaux';
import { montant, nomMedecin } from '../lib/format';
import { estNumeroCMValide } from '../lib/mobileMoney';
import * as api from '../services/api';

const INTERVALLE_MS = 3000;
const ESSAIS_MAX = 30; // ~90 s pour valider sur le téléphone

const enCours = (err) => err?.status === 409 && err?.data?.code === 'PAIEMENT_EN_COURS';

// Un moyen de paiement : total exact (devis serveur) ou « indisponible ».
function ChoixPaiement({ devis: d, actif, onChoisir, icone, titre }) {
  const indispo = d?.erreur;
  return (
    <button type="button" className={`choix ${actif ? 'actif' : ''}`} disabled={!d || Boolean(indispo)} onClick={onChoisir}>
      <span className="choix-icone"><i className={icone} /></span>
      <span>
        <span className="choix-titre" style={{ display: 'block' }}>{titre}</span>
        <span className="choix-sous">{!d ? 'Calcul…' : indispo ? 'Indisponible pour le moment' : `Total ${montant(d.total, d.devise)}`}</span>
      </span>
    </button>
  );
}

export default function Payer() {
  const { rdvId } = useParams();
  const navigate = useNavigate();
  const { connecte, statut, utilisateur } = useSession();
  const [rdv, setRdv] = useState(null);
  const [devis, setDevis] = useState({});
  const [moyen, setMoyen] = useState(null); // 'campay' | 'stripe'
  const [numero, setNumero] = useState('');
  const [phase, setPhase] = useState('choix'); // choix | attente | delai
  const [ussd, setUssd] = useState(null);
  const [erreur, setErreur] = useState(null);
  const [bloque, setBloque] = useState(false); // paiement déjà en cours
  const [envoi, setEnvoi] = useState(false);
  const minuteur = useRef(null);

  useEffect(() => () => clearTimeout(minuteur.current), []);

  useEffect(() => {
    if (!connecte) return undefined;
    let annule = false;
    api.obtenirRendezVous(rdvId)
      .then((r) => {
        if (annule) return;
        if (r?.statut && r.statut !== 'cree') { navigate(`/rdv-confirme/${rdvId}`, { replace: true }); return; }
        setRdv(r);
      })
      .catch((err) => { if (!annule) setErreur(err.message || 'Rendez-vous introuvable.'); });
    ['campay', 'stripe'].forEach((a) => {
      api.devisPaiement(rdvId, a)
        .then((d) => { if (!annule) setDevis((x) => ({ ...x, [a]: d })); })
        .catch((err) => { if (!annule) setDevis((x) => ({ ...x, [a]: { erreur: err.message || 'Indisponible' } })); });
    });
    return () => { annule = true; };
  }, [connecte, rdvId, navigate]);

  // Préremplit le numéro Mobile Money avec celui du compte (sans indicatif).
  useEffect(() => {
    if (!numero && utilisateur?.telephone) setNumero(String(utilisateur.telephone).replace(/^\+?237/, ''));
  }, [utilisateur?.telephone, numero]);

  const surveiller = useCallback(function boucle(essai = 0) {
    clearTimeout(minuteur.current);
    minuteur.current = setTimeout(async () => {
      try {
        const s = await api.statutPaiement(rdvId);
        if (s.paiement?.statut === 'reussie') { navigate(`/rdv-confirme/${rdvId}`, { replace: true }); return; }
        if (s.statut_rdv === 'annule') { setErreur('Ce rendez-vous a été annulé.'); setPhase('choix'); return; }
        if (s.tentative_campay?.statut === 'echouee') {
          setErreur(s.tentative_campay.motif === 'montant_incoherent'
            ? 'Paiement reçu mais montant incorrect : ne repayez pas, contactez le support.'
            : 'Paiement refusé ou annulé sur le téléphone. Réessayez.');
          setPhase('choix');
          return;
        }
      } catch { /* réseau instable : on réessaie */ }
      if (essai + 1 >= ESSAIS_MAX) { setPhase('delai'); return; }
      boucle(essai + 1);
    }, INTERVALLE_MS);
  }, [rdvId, navigate]);

  const payer = async () => {
    setErreur(null);
    setBloque(false);
    setEnvoi(true);
    try {
      if (moyen === 'stripe') {
        window.location.assign(await api.payerParCarte(rdvId));
        return;
      }
      const r = await api.payerParMobileMoney(rdvId, numero);
      setUssd(r?.ussd_code ?? null);
      setPhase('attente');
      surveiller();
    } catch (err) {
      if (enCours(err)) setBloque(true);
      setErreur(err?.status === 429 ? 'Trop de tentatives. Réessayez dans quelques minutes.' : err.message || 'Paiement impossible. Réessayez.');
    } finally {
      setEnvoi(false);
    }
  };

  const debloquer = async () => {
    setEnvoi(true);
    try {
      await api.annulerPaiementEnCours(rdvId);
      setBloque(false);
      setErreur(null);
    } catch (err) {
      setErreur(err.message);
    } finally {
      setEnvoi(false);
    }
  };

  if (statut === 'chargement') return (<><Entete /><main className="page"><Chargement /></main></>);

  if (!connecte) {
    return (
      <>
        <Entete />
        <main className="page pile" style={{ paddingTop: 20 }}>
          <h1>Connectez-vous pour payer</h1>
          <Identification />
        </main>
      </>
    );
  }

  if (erreur && !rdv) return (<><Entete /><main className="page pile" style={{ paddingTop: 20 }}><Alerte>{erreur}</Alerte></main></>);
  if (!rdv) return (<><Entete /><main className="page"><Chargement /></main></>);

  const choisi = moyen && devis[moyen] && !devis[moyen].erreur ? devis[moyen] : null;
  const pretAPayer = choisi && (moyen === 'stripe' || estNumeroCMValide(numero));

  return (
    <>
      <Entete />
      <main className="page pile-l" style={{ paddingTop: 8 }}>
        <Progression etape={3} total={3} libelle="Paiement" />

        <div className="carte">
          <div className="ligne"><span>Médecin</span><span>{nomMedecin(rdv.medecin)}</span></div>
          {rdv.date_creneau && <div className="ligne"><span>Quand</span><span>{dateHeureLisible(rdv.date_creneau)}</span></div>}
          <div className="ligne"><span>Où</span><span>{rdv.type_rdv === 'teleconsultation' ? 'En vidéo' : 'Au cabinet'}</span></div>
        </div>

        {phase === 'choix' && (
          <section className="pile">
            <h2>Comment payez-vous ?</h2>
            <ChoixPaiement devis={devis.campay} actif={moyen === 'campay'} onChoisir={() => setMoyen('campay')} icone="fa-solid fa-mobile-screen-button" titre="Mobile Money" />
            <ChoixPaiement devis={devis.stripe} actif={moyen === 'stripe'} onChoisir={() => setMoyen('stripe')} icone="fa-regular fa-credit-card" titre="Carte bancaire" />

            {moyen === 'campay' && (
              <label className="champ">
                <span>Numéro MTN ou Orange Money</span>
                <input type="tel" inputMode="tel" value={numero} onChange={(e) => setNumero(e.target.value)} placeholder="6 99 00 00 00" />
              </label>
            )}
            {choisi && (
              <p className="aide">
                Consultation {montant(choisi.honoraires, choisi.devise)} + frais {montant(Number(choisi.total) - Number(choisi.honoraires), choisi.devise)}.
              </p>
            )}
            <Alerte>{erreur}</Alerte>
            {bloque && (
              <button type="button" className="btn btn-second" onClick={debloquer} disabled={envoi}>Annuler le paiement en cours</button>
            )}
          </section>
        )}

        {phase === 'attente' && (
          <section className="pile centre" role="status">
            <div className="succes-icone" style={{ background: 'var(--vert-clair)', color: 'var(--vert-fonce)' }}>
              <i className="fa-solid fa-mobile-screen-button" />
            </div>
            <h2>Validez sur votre téléphone</h2>
            <p>Entrez votre code secret Mobile Money pour confirmer.</p>
            {ussd && <Info>Pas de message ? Composez <b>{ussd}</b></Info>}
            <p className="aide"><i className="fa-solid fa-spinner fa-spin" /> En attente de la confirmation…</p>
          </section>
        )}

        {phase === 'delai' && (
          <section className="pile">
            <Alerte>Pas encore de confirmation. Si vous avez validé, patientez un instant.</Alerte>
            <button type="button" className="btn" onClick={() => { setPhase('attente'); surveiller(); }}>Vérifier à nouveau</button>
            <button type="button" className="btn btn-second" onClick={() => setPhase('choix')}>Changer de moyen de paiement</button>
          </section>
        )}
      </main>

      {phase === 'choix' && (
        <div className="barre-bas">
          <div>
            <button type="button" className="btn" onClick={payer} disabled={!pretAPayer || envoi}>
              {envoi ? <><i className="fa-solid fa-spinner fa-spin" /> Un instant…</>
                : choisi ? `Payer ${montant(choisi.total, choisi.devise)}` : 'Choisissez un moyen de paiement'}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
