// src/pages/UrgencePaiement.jsx
//
// /urgence/:jeton — page ouverte par le lien WhatsApp d'une consultation
// urgente acceptée (ou d'un autre médecin proposé). Le patient voit le
// médecin, l'heure et le tarif du profil, puis paie avec les moyens habituels
// (carte, Mobile Money). Tant que le patient n'a pas choisi son code PIN
// (PIN provisoire reçu sur WhatsApp à la création du compte), le lien ouvre
// lui-même la session ; sinon, il se connecte avec son numéro et son PIN.
// Après paiement : rendez-vous confirmé et facture.
import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import ConnexionModale from '../components/auth/ConnexionModale';
import { useConfirmation, useToast } from '../components/feedback';
import ChoixMoyenPaiement from '../components/paiement/ChoixMoyenPaiement';
import PaiementMobileMoney from '../components/paiement/PaiementMobileMoney';
import { FactureRdv } from '../components/paiement/FactureRecapitulative';
import { useAuth } from '../context/AuthContext';
import { NOM_MARQUE } from '../lib/marque';
import { consulterLien, ouvrirSessionParLien, refuserPropositionParLien } from '../services/consultationUrgenteService';
import '../components/urgence/urgence.css';

const montant = (m) =>
  m?.tarif_indicatif == null ? '—' : `${new Intl.NumberFormat('fr-FR').format(m.tarif_indicatif)} ${m.devise || 'FCFA'}`;
function dateIci(iso, fuseau, options = {}) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString('fr-FR', {
      timeZone: fuseau || undefined, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', ...options,
    });
  } catch {
    return new Date(iso).toLocaleString('fr-FR');
  }
}

function CarteMedecin({ u }) {
  const m = u.medecin;
  return (
    <div className="urg-recap">
      <div className="urg-doc-h">
        <span className="urg-ph petit">{m?.photo_url ? <img src={m.photo_url} alt="" /> : <i className="fa-solid fa-user-doctor" />}</span>
        <div>
          <b>{m?.nom_complet}</b>
          <small>
            {u.specialite?.nom}
            {m?.nombre_avis ? ` · ${Number(m.note_moyenne).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} ★ (${m.nombre_avis} avis)` : ''}
          </small>
        </div>
      </div>
      <div className="urg-recap-ligne"><i className="fa-regular fa-calendar" /><b>{dateIci(u.rdv?.date_creneau, u.fuseau)}</b></div>
      <div className="urg-recap-ligne">
        <i className="fa-solid fa-location-dot" />
        {u.rdv?.lieu_rdv
          ? <b>{u.rdv.lieu_rdv}</b>
          : <span className="urg-attente">Cabinet, {u.ville?.nom} · adresse précisée par le médecin après paiement</span>}
      </div>
      <div className="urg-recap-ligne"><i className="fa-solid fa-wallet" />Consultation : <b>{montant(m)}</b>&nbsp;· tarif du profil</div>
    </div>
  );
}

export default function UrgencePaiement() {
  const { jeton } = useParams();
  const { isAuthenticated, user, ouvrirSession } = useAuth();
  const toast = useToast();
  const confirmer = useConfirmation();
  const [etat, setEtat] = useState({ chargement: true });
  const [connexion, setConnexion] = useState(false);
  const [choix, setChoix] = useState(false);
  const [momo, setMomo] = useState(false);
  const [action, setAction] = useState(false);

  const charger = useCallback(async () => {
    try {
      const d = await consulterLien(jeton);
      setEtat({ chargement: false, ...d });
    } catch (err) {
      setEtat({ chargement: false, erreur: err.message || 'Lien invalide.', expire: err?.status === 410 });
    }
  }, [jeton]);

  useEffect(() => {
    let actif = true;
    (async () => {
      try {
        const d = await consulterLien(jeton);
        if (actif) setEtat({ chargement: false, ...d });
      } catch (err) {
        if (actif) setEtat({ chargement: false, erreur: err.message || 'Lien invalide.', expire: err?.status === 410 });
      }
    })();
    return () => { actif = false; };
  }, [jeton]);

  // Session du patient : déjà ouverte, ouverte par le lien (compte sans PIN),
  // ou connexion numéro + PIN. `ensuite` s'exécute une fois connecté.
  const [apresConnexion, setApresConnexion] = useState(null);
  const seConnecter = async (ensuite) => {
    if (isAuthenticated && user?.role === 'patient') {
      ensuite();
      return;
    }
    if (etat.compte?.a_un_pin) {
      setApresConnexion(() => ensuite);
      setConnexion(true);
      return;
    }
    setAction(true);
    try {
      ouvrirSession(await ouvrirSessionParLien(jeton));
      ensuite();
    } catch (err) {
      if (err?.data?.code === 'PIN_REQUIS') {
        setApresConnexion(() => ensuite);
        setConnexion(true);
      } else {
        toast.erreur(err.message || 'Ouverture de la session impossible.');
      }
    } finally {
      setAction(false);
    }
  };
  const payer = () => seConnecter(() => setChoix(true));

  const refuser = async () => {
    const ok = await confirmer({
      titre: 'Refuser ce médecin',
      message: `L'équipe ${NOM_MARQUE} recherchera un autre médecin et vous recontactera sur WhatsApp.`,
      labelConfirmer: 'Refuser',
      variante: 'danger',
    });
    if (!ok) return;
    setAction(true);
    try {
      const r = await refuserPropositionParLien(jeton);
      toast.succes(r.message || 'Proposition refusée.');
      setEtat({ chargement: false, refusee_par_vous: true });
    } catch (err) {
      toast.erreur(err.message || 'Action impossible.');
    } finally {
      setAction(false);
    }
  };

  let corps;
  if (etat.chargement) {
    corps = <div className="urg-chargement"><span /><span /></div>;
  } else if (etat.refusee_par_vous) {
    corps = (
      <div className="urg-carte">
        <h1 className="urg-q">Proposition refusée</h1>
        <p className="urg-sub">L'équipe {NOM_MARQUE} recherche un autre médecin et vous recontacte sur WhatsApp.</p>
        <Link to="/medecin" className="urg-cta" style={{ maxWidth: 320 }}>Voir les médecins</Link>
      </div>
    );
  } else if (etat.erreur) {
    corps = (
      <div className="urg-carte">
        <h1 className="urg-q">{etat.expire ? 'Lien expiré' : 'Lien invalide'}</h1>
        <p className="urg-sub">{etat.erreur}</p>
        <p className="urg-sub">Vous pouvez signaler une nouvelle consultation urgente depuis la page des médecins.</p>
        <Link to="/medecin" className="urg-cta" style={{ maxWidth: 320 }}>Voir les médecins</Link>
      </div>
    );
  } else {
    const u = etat.urgence;
    const attente = ['lien_envoye', 'proposee'].includes(u.statut) && u.rdv?.statut === 'cree';
    if (attente) {
      corps = (
        <>
          <span className="urg-prog-lbl" style={{ display: 'block' }}>Consultation urgente {u.numero}</span>
          <h1 className="urg-q">Paiement</h1>
          {u.proposee ? (
            <div className="urg-bandeau am">
              {u.medecin_choisi ? <>{u.medecin_choisi.nom_complet} n'était pas disponible. </> : null}
              L'équipe vous propose <b>{u.medecin?.nom_complet}</b>.
            </div>
          ) : (
            <div className="urg-bandeau"><b>{u.medecin?.nom_complet}</b> a accepté votre consultation urgente.</div>
          )}
          <div className="urg-page-grille">
            <div>
              <CarteMedecin u={u} />
              {u.rdv?.echeance_paiement && (
                <div className="urg-note">
                  <i className="fa-regular fa-clock" />
                  Payez avant le {dateIci(u.rdv.echeance_paiement, u.fuseau)} : passé ce délai, le rendez-vous est annulé et le créneau libéré.
                </div>
              )}
              {u.proposee && (
                <button type="button" className="urg-lien" style={{ textAlign: 'left', paddingLeft: 0 }} disabled={action} onClick={refuser}>
                  Refuser ce médecin
                </button>
              )}
            </div>
            <div className="urg-carte">
              <div className="urg-note" style={{ marginTop: 0 }}>
                <i className="fa-solid fa-lock" />Carte bancaire ou Mobile Money : la facture détaillée s'affiche avant de payer. Remboursé si le médecin annule.
              </div>
              <button type="button" className="urg-cta" disabled={action} onClick={payer}>
                <i className="fa-solid fa-lock" />Payer {montant(u.medecin)}
              </button>
              {etat.compte?.a_un_pin && !isAuthenticated && (
                <p className="urg-note" style={{ marginTop: 10, marginBottom: 0 }}>
                  <i className="fa-solid fa-circle-info" />Vous avez déjà un compte : connectez-vous avec votre numéro et votre code PIN pour payer.
                </p>
              )}
            </div>
          </div>
        </>
      );
    } else if (u.statut === 'payee') {
      corps = (
        <div className="urg-fini" style={{ display: 'flex', flexDirection: 'column' }}>
          <div className="ok"><i className="fa-solid fa-check" /></div>
          <h1 className="urg-q">Rendez-vous confirmé</h1>
          <p className="urg-sub">Facture et détails envoyés sur WhatsApp. Le médecin vous indiquera le lieu de consultation.</p>
          <div style={{ width: '100%', maxWidth: 460, textAlign: 'left' }}>
            <CarteMedecin u={u} />
            {isAuthenticated && u.rdv?.rdv_id && <FactureRdv rdvId={u.rdv.rdv_id} compact />}
            {!etat.compte?.a_un_pin && (
              <div className="urg-acces">
                <h3><i className="fa-solid fa-lock" />Votre espace patient</h3>
                <p>
                  Pour suivre ce rendez-vous, connectez-vous avec votre numéro et le code PIN provisoire reçu sur WhatsApp.
                  Vous choisirez votre propre code à la première connexion.
                </p>
              </div>
            )}
          </div>
          <div className="urg-deux">
            <Link to="/portail/patient-rdv" className="urg-cta">Mes rendez-vous</Link>
            <Link to="/medecin" className="urg-cta ghost">Accueil médecins</Link>
          </div>
        </div>
      );
    } else {
      const messages = {
        nouvelle: "Votre demande est en cours de traitement par l'équipe : vous recevrez un message WhatsApp.",
        en_cours: "L'équipe contacte un médecin : vous recevrez un message WhatsApp.",
        refusee: `Nous n'avons pas pu organiser cette consultation${u.motif_refus ? ` : ${u.motif_refus}` : ''}.`,
        annulee: 'Ce rendez-vous a été annulé avant paiement.',
        expiree: "Le délai de paiement est passé : le rendez-vous a été annulé et le créneau libéré.",
      };
      corps = (
        <div className="urg-carte">
          <h1 className="urg-q">Consultation urgente {u.numero}</h1>
          <p className="urg-sub">{messages[u.statut] || 'Cette demande n’attend plus de paiement.'}</p>
          <Link to="/medecin" className="urg-cta" style={{ maxWidth: 320 }}>Voir les médecins</Link>
        </div>
      );
    }
  }

  const rdvId = etat.urgence?.rdv?.rdv_id;
  return (
    <section className="urg-racine">
      <div className="urg-page">{corps}</div>

      {connexion && (
        <ConnexionModale
          titre="Connectez-vous pour payer"
          sousTitre="Utilisez le numéro qui a reçu le message WhatsApp."
          onFermer={() => setConnexion(false)}
          onConnecte={() => { setConnexion(false); apresConnexion?.(); setApresConnexion(null); }}
        />
      )}
      {choix && rdvId && (
        <ChoixMoyenPaiement
          rdvId={rdvId}
          onFermer={() => { setChoix(false); charger(); }}
          onChoisirMobileMoney={() => { setChoix(false); setMomo(true); }}
        />
      )}
      {momo && rdvId && (
        <PaiementMobileMoney
          rdvId={rdvId}
          telephoneInitial={user?.telephone || ''}
          onFermer={() => { setMomo(false); charger(); }}
        />
      )}
    </section>
  );
}
