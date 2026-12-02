// src/pages/PriseRdv.jsx
//
// Réserver avec un médecin, en 3 étapes courtes :
//   1. Quand ?  jour puis heure (le prochain créneau est déjà choisi quand
//      on vient de la liste) ; cabinet ou vidéo seulement si la vidéo est
//      possible (après un 1er RDV au cabinet avec ce médecin) ;
//   2. Vous     identification (sautée si déjà connecté en patient) ;
//   3. Payer    récapitulatif -> le RDV est créé (créneau bloqué) puis /payer.
// Médecin sans créneau libre : le patient propose un jour et une heure, le
// médecin répond sous 24 h (demande directe, sans paiement à ce stade).
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import Identification from '../components/Identification';
import { Alerte, Avatar, Chargement, Entete, Info, Progression } from '../components/ui';
import { useSession } from '../context/Session';
import { estCreneauPerdu, grouperParJour, heureCabinet, jourCabinet, plageRecherche } from '../lib/creneaux';
import { jourRelatif, montant, nomMedecin } from '../lib/format';
import * as api from '../services/api';

const JOURS_AFFICHES = 14;

function libelleJour(iso) {
  const d = new Date(`${iso}T00:00:00Z`);
  return {
    court: d.toLocaleDateString('fr-FR', { weekday: 'short', timeZone: 'UTC' }).replace('.', ''),
    numero: d.getUTCDate(),
    mois: d.toLocaleDateString('fr-FR', { month: 'short', timeZone: 'UTC' }).replace('.', ''),
  };
}

export default function PriseRdv() {
  const { medecinId } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { connecte, utilisateur, statut, fermer } = useSession();

  const [etape, setEtape] = useState(1);
  const [medecin, setMedecin] = useState(null);
  const [creneaux, setCreneaux] = useState(null);
  const [erreur, setErreur] = useState(null);
  const [jour, setJour] = useState('');
  const [creneauId, setCreneauId] = useState(params.get('creneau') || '');
  const [typeRdv, setTypeRdv] = useState('physique');
  const [videoPossible, setVideoPossible] = useState(false);
  const [envoi, setEnvoi] = useState(false);
  // Demande directe (aucun créneau libre)
  const [jourPropose, setJourPropose] = useState('');
  const [heureProposee, setHeureProposee] = useState('');
  const [demandeEnvoyee, setDemandeEnvoyee] = useState(false);

  const patient = connecte && utilisateur?.role === 'patient';
  const autreRole = connecte && utilisateur?.role && utilisateur.role !== 'patient';

  const chargerCreneaux = useCallback(async () => {
    const { date_debut, date_fin } = plageRecherche();
    return api.listerCreneauxLibres(medecinId, date_debut, date_fin);
  }, [medecinId]);

  useEffect(() => {
    let annule = false;
    Promise.all([api.obtenirMedecin(medecinId), chargerCreneaux()])
      .then(([m, liste]) => {
        if (annule) return;
        setMedecin(m);
        setCreneaux(liste);
      })
      .catch((err) => { if (!annule) setErreur(err.message || 'Médecin introuvable.'); });
    return () => { annule = true; };
  }, [medecinId, chargerCreneaux]);

  // Vidéo : seulement pour un patient connecté déjà vu au cabinet par ce médecin.
  useEffect(() => {
    if (!patient || !medecin?.teleconsultation_activee) return undefined;
    let annule = false;
    api.teleconsultationPossible(medecinId).then((p) => { if (!annule) setVideoPossible(p); }).catch(() => {});
    return () => { annule = true; };
  }, [patient, medecin?.teleconsultation_activee, medecinId]);

  const parJour = useMemo(() => grouperParJour(creneaux || []), [creneaux]);
  const jours = useMemo(() => [...parJour.keys()].slice(0, JOURS_AFFICHES), [parJour]);
  const creneau = useMemo(() => (creneaux || []).find((c) => c.creneau_id === creneauId) ?? null, [creneaux, creneauId]);
  const jourActif = jour || (creneau ? jourCabinet(creneau) : jours[0]) || '';
  const heuresDuJour = parJour.get(jourActif) || [];
  const demandeDirecte = creneaux !== null && parJour.size === 0;
  const video = Boolean(patient && medecin?.teleconsultation_activee && videoPossible);
  const type = typeRdv === 'teleconsultation' && !video ? 'physique' : typeRdv;

  const quandLisible = demandeDirecte
    ? (jourPropose && heureProposee ? `${jourRelatif(jourPropose)} vers ${heureProposee}` : '')
    : creneau ? `${jourRelatif(jourCabinet(creneau))} à ${heureCabinet(creneau)}` : '';

  const suivant = () => {
    setErreur(null);
    if (etape === 1) {
      if (demandeDirecte ? !(jourPropose && heureProposee) : !creneau) {
        return setErreur(demandeDirecte ? 'Choisissez un jour et une heure.' : 'Choisissez une heure.');
      }
      setEtape(patient ? 3 : 2);
    }
  };

  const reserver = async () => {
    setErreur(null);
    setEnvoi(true);
    try {
      if (demandeDirecte) {
        await api.publierDemandeDirecte({ medecin_id: medecinId, type_rdv: type, jour: jourPropose, heure: heureProposee });
        setDemandeEnvoyee(true);
        return;
      }
      const rdv = await api.creerRendezVous({ medecin_id: medecinId, type_rdv: type, creneau_id: creneauId });
      navigate(`/payer/${rdv.rdv_id}`, { replace: true });
    } catch (err) {
      if (estCreneauPerdu(err)) {
        setCreneauId('');
        setJour('');
        try { setCreneaux(await chargerCreneaux()); } catch { /* la grille affichée reste */ }
        setEtape(1);
        setErreur('Cette heure vient d’être prise. Choisissez-en une autre.');
        return;
      }
      setErreur(err.message || 'La réservation a échoué. Réessayez.');
    } finally {
      setEnvoi(false);
    }
  };

  if (demandeEnvoyee) {
    return (
      <>
        <Entete />
        <main className="page pile-l centre" style={{ paddingTop: 24 }}>
          <div className="succes-icone"><i className="fa-solid fa-paper-plane" /></div>
          <h1>Demande envoyée</h1>
          <p>{nomMedecin(medecin)} vous répond sous 24 h. Vous serez prévenu par message, puis vous paierez pour confirmer.</p>
          <Link to="/" className="btn btn-second">Retour à l’accueil</Link>
        </main>
      </>
    );
  }

  if (erreur && !medecin) {
    return (<><Entete retour /><main className="page pile" style={{ paddingTop: 20 }}><Alerte>{erreur}</Alerte></main></>);
  }
  if (!medecin || creneaux === null || statut === 'chargement') {
    return (<><Entete retour /><main className="page"><Chargement /></main></>);
  }

  const total = patient ? 2 : 3;
  const numeroEtape = etape === 1 ? 1 : etape === 2 ? 2 : total;

  return (
    <>
      <Entete retour />
      <main className="page pile-l" style={{ paddingTop: 8 }}>
        <Progression etape={numeroEtape} total={total} libelle={etape === 1 ? 'Quand ?' : etape === 2 ? 'Vous' : 'Confirmer'} />

        <div className="medecin">
          <Avatar medecin={medecin} />
          <div>
            <p className="medecin-nom">{nomMedecin(medecin)}</p>
            <p className="medecin-info">{[medecin.specialite?.nom, medecin.ville_exercice?.nom].filter(Boolean).join(' · ')}</p>
          </div>
        </div>

        {autreRole && (
          <div className="pile">
            <Alerte>Vous êtes connecté avec un compte professionnel. Pour réserver, utilisez un compte patient.</Alerte>
            <button type="button" className="btn btn-second" onClick={fermer}>Changer de compte</button>
          </div>
        )}

        {/* ── 1. Quand ? ── */}
        {etape === 1 && !autreRole && (
          <section className="pile-l">
            {video && (
              <div className="deux">
                <button type="button" className={`choix ${type === 'physique' ? 'actif' : ''}`} onClick={() => setTypeRdv('physique')}>
                  <span className="choix-titre"><i className="fa-solid fa-house-medical" /> Cabinet</span>
                </button>
                <button type="button" className={`choix ${type === 'teleconsultation' ? 'actif' : ''}`} onClick={() => setTypeRdv('teleconsultation')}>
                  <span className="choix-titre"><i className="fa-solid fa-video" /> Vidéo</span>
                </button>
              </div>
            )}

            {demandeDirecte ? (
              <div className="pile">
                <Info>Pas de créneau en ligne. Proposez un moment : le médecin répond sous 24 h.</Info>
                <div className="deux">
                  <label className="champ"><span>Jour</span>
                    <input type="date" value={jourPropose} min={new Date().toISOString().slice(0, 10)} onChange={(e) => setJourPropose(e.target.value)} />
                  </label>
                  <label className="champ"><span>Heure</span>
                    <input type="time" value={heureProposee} onChange={(e) => setHeureProposee(e.target.value)} />
                  </label>
                </div>
              </div>
            ) : (
              <>
                <div className="pile">
                  <h2>Quel jour ?</h2>
                  <div className="jours" role="listbox" aria-label="Jour">
                    {jours.map((j) => {
                      const l = libelleJour(j);
                      return (
                        <button key={j} type="button" role="option" aria-selected={j === jourActif}
                          className={`jour ${j === jourActif ? 'actif' : ''}`}
                          onClick={() => { setJour(j); setCreneauId(''); }}>
                          <small>{l.court}</small><b>{l.numero}</b><small>{l.mois}</small>
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="pile">
                  <h2>À quelle heure ?</h2>
                  <div className="heures">
                    {heuresDuJour.map((c) => (
                      <button key={c.creneau_id} type="button"
                        className={`heure ${c.creneau_id === creneauId ? 'actif' : ''}`}
                        onClick={() => setCreneauId(c.creneau_id)}>
                        {heureCabinet(c)}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}
            <Alerte>{erreur}</Alerte>
          </section>
        )}

        {/* ── 2. Vous ── */}
        {etape === 2 && (
          <section className="pile">
            <h2>Vos coordonnées</h2>
            <Identification onConnecte={(u) => {
              if (u?.role && u.role !== 'patient') setErreur('Ce compte n’est pas un compte patient.');
              else setEtape(3);
            }} />
            <Alerte>{erreur}</Alerte>
          </section>
        )}

        {/* ── 3. Confirmer ── */}
        {etape === 3 && (
          <section className="pile">
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
              <h2>Vérifiez et confirmez</h2>
              <button type="button" className="lien" onClick={() => setEtape(1)}>Modifier</button>
            </div>
            <div className="carte">
              <div className="ligne"><span>Quand</span><span>{quandLisible}</span></div>
              <div className="ligne"><span>Où</span><span>{type === 'teleconsultation' ? 'En vidéo' : 'Au cabinet'}</span></div>
              {medecin.tarif_indicatif != null && (
                <div className="ligne"><span>Consultation</span><span>{montant(medecin.tarif_indicatif)}</span></div>
              )}
              {utilisateur && <div className="ligne"><span>Patient</span><span>{utilisateur.prenom} {utilisateur.nom}</span></div>}
            </div>
            {type === 'physique' && !demandeDirecte && (
              <p className="aide">Le médecin confirme et vous envoie l’adresse après le paiement.</p>
            )}
            <Alerte>{erreur}</Alerte>
          </section>
        )}
      </main>

      {!autreRole && etape !== 2 && (
        <div className="barre-bas">
          <div>
            {etape === 1 && (
              <button type="button" className="btn" onClick={suivant}>
                {quandLisible ? `Continuer · ${quandLisible}` : 'Continuer'}
              </button>
            )}
            {etape === 3 && (
              <button type="button" className="btn" onClick={reserver} disabled={envoi}>
                {envoi ? <><i className="fa-solid fa-spinner fa-spin" /> Réservation…</>
                  : demandeDirecte ? 'Envoyer la demande' : 'Réserver et payer'}
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
}
