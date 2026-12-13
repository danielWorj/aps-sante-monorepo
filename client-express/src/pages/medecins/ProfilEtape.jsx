// src/pages/medecins/ProfilEtape.jsx
// Profil du médecin dans le parcours mobile de la page Médecins
// (maquettes mobile/medecins-ui.html et mobile/modifications-client-express.html) :
// photo, Ordre, note / avis / tarif, onglets Bio / Avis / Horaires, bouton
// « Prendre rendez-vous » collé en bas. La page se suffit à elle-même : l'onglet
// Bio reprend tout ce qu'affiche la fiche complète (/profil/:id) —
// informations professionnelles, lieu avec carte et itinéraire, contact,
// partage, autres médecins de la même spécialité. Carte de chargement bien
// visible tant que les données ne sont pas arrivées.
import { useEffect, useMemo, useState } from 'react';

import { JOURS_SEMAINE_AGENDA, listerDisponibilitesMedecin, listerMedecins, obtenirMedecin } from '../../services/medecinService';
import { signalerEngagement } from '../../services/reputationMedecinService';
import AvisPublicsMedecin from '../../components/avis/AvisPublicsMedecin';
import GoogleMapView from '../../components/maps/GoogleMapView';
import CarteChargement from '../../components/ui/CarteChargement';
import { useToast } from '../../components/feedback';
import { Photo } from '../recherche/briques';
import { montant, nomMedecin, noteLisible, resumeMedecin, tarifDe } from './outils';

const NB_SIMILAIRES = 6;

// "09:00:00" | "1970-01-01T09:00:00.000Z" -> "09:00" (heure murale du médecin).
function heureMurale(valeur) {
  const m = String(valeur ?? '').match(/(\d{2}):(\d{2})/);
  return m ? `${m[1]}:${m[2]}` : '--:--';
}

// Gabarit hebdomadaire -> plages lisibles par jour (tranches consécutives fusionnées).
function plagesParJour(disponibilites) {
  const parJour = new Map();
  (disponibilites || []).forEach((d) => {
    if (!parJour.has(d.jour_semaine)) parJour.set(d.jour_semaine, []);
    parJour.get(d.jour_semaine).push({ debut: heureMurale(d.horaire?.heure_debut), fin: heureMurale(d.horaire?.heure_fin) });
  });
  const resultat = new Map();
  parJour.forEach((tranches, jour) => {
    const plages = [];
    tranches.sort((a, b) => a.debut.localeCompare(b.debut)).forEach((t) => {
      const derniere = plages[plages.length - 1];
      if (derniere && derniere.fin === t.debut) derniere.fin = t.fin;
      else plages.push({ ...t });
    });
    resultat.set(jour, plages);
  });
  return resultat;
}

export default function ProfilEtape({ rep, maj, demarrerRdv }) {
  const id = rep.medecin.medecin_id;
  const toast = useToast();
  const [essai, setEssai] = useState(0);
  const [medecin, setMedecin] = useState({ cle: null, donnees: null, erreur: null });
  const [horaires, setHoraires] = useState({ cle: null, liste: null });
  const [similaires, setSimilaires] = useState({ id: null, liste: [] });
  const [onglet, setOnglet] = useState('bio');
  const cle = `${id}|${essai}`;

  useEffect(() => {
    let annule = false;
    obtenirMedecin(id)
      .then((d) => { if (!annule) setMedecin({ cle, donnees: d, erreur: null }); })
      .catch((err) => { if (!annule) setMedecin({ cle, donnees: null, erreur: err?.message || 'Impossible de charger ce profil.' }); });
    listerDisponibilitesMedecin(id)
      .then((l) => { if (!annule) setHoraires({ cle, liste: l || [] }); })
      .catch(() => { if (!annule) setHoraires({ cle, liste: [] }); });
    return () => { annule = true; };
  }, [id, cle]);

  // Autres médecins de la même spécialité (hors médecin affiché).
  const specialiteId = medecin.cle === cle ? (medecin.donnees?.specialite_id ?? medecin.donnees?.specialite?.specialite_id) : null;
  useEffect(() => {
    if (!specialiteId) return undefined;
    let annule = false;
    listerMedecins({ specialite_id: specialiteId, statut_verification: 'publie' })
      .then((l) => { if (!annule) setSimilaires({ id, liste: (l || []).filter((x) => String(x.medecin_id) !== String(id)).slice(0, NB_SIMILAIRES) }); })
      .catch(() => { if (!annule) setSimilaires({ id, liste: [] }); });
    return () => { annule = true; };
  }, [specialiteId, id]);

  const plages = useMemo(() => plagesParJour(horaires.cle === cle ? horaires.liste : []), [horaires, cle]);
  const choisirOnglet = (o) => {
    if (o === 'avis') signalerEngagement(id, 'lecture_avis');
    setOnglet(o);
  };

  const infosChargees = medecin.cle === cle;
  const horairesCharges = horaires.cle === cle;
  if (!infosChargees || (!medecin.erreur && !horairesCharges)) {
    return (
      <CarteChargement
        titre="Chargement du profil du médecin…"
        etapes={[
          { libelle: 'Informations du médecin', fait: infosChargees },
          { libelle: 'Horaires de consultation', fait: horairesCharges },
          { libelle: 'Avis des patients', fait: false },
        ]}
        onReessayer={() => setEssai((e) => e + 1)}
      />
    );
  }
  if (medecin.erreur) {
    return (
      <div className="rg-noresult">
        {medecin.erreur}
        <button type="button" className="rg-cta" onClick={() => setEssai((e) => e + 1)}><i className="fa-solid fa-rotate-right" /> Réessayer</button>
      </div>
    );
  }

  const m = medecin.donnees;
  const nom = nomMedecin(m);
  const tarif = tarifDe(m);
  const avis = Number(m.nombre_avis) || 0;
  const rdvEnLigne = m.droits?.prise_rdv_en_ligne !== false;
  const telephone = m.contact_telephone ?? null;
  const lieu = [m.ville_exercice?.nom, m.pays_exercice?.nom].filter(Boolean).join(', ');
  const lat = m.geolocalisation?.latitude;
  const lng = m.geolocalisation?.longitude;
  const aUnePosition = lat != null && lng != null;
  const listeSimilaires = similaires.id === id ? similaires.liste : [];

  const partager = async () => {
    const url = `${window.location.origin}/profil/${id}`;
    try {
      if (navigator.share) await navigator.share({ title: nom, url });
      else {
        await navigator.clipboard.writeText(url);
        toast.succes('Lien du profil copié.');
      }
    } catch { /* partage annulé */ }
  };
  const ouvrirSimilaire = (doc) => {
    maj({ medecin: resumeMedecin(doc) });
    setOnglet('bio');
    window.scrollTo(0, 0);
  };

  return (
    <>
      <div className="mm-hero">
        <i className="fa-solid fa-user" />
        {m.photo_url && <img src={m.photo_url} alt="" onError={(e) => { e.currentTarget.style.display = 'none'; }} />}
      </div>
      <h1 className="rg-q is-sm" style={{ marginTop: 14 }}>{nom}</h1>
      <p className="rg-sub" style={{ margin: 0 }}>{[m.specialite?.nom, m.ville_exercice?.nom].filter(Boolean).join(' · ')}</p>

      {/* Tableau de l'Ordre (ONMC) : rien tant que la fiche n'a pas été vérifiée. */}
      {m.statut_ordre === 'inscrit' && (
        <div className="mm-ordre"><i className="fa-solid fa-shield-halved" />Inscrit au Tableau de l&apos;Ordre des médecins</div>
      )}
      {m.statut_ordre === 'non_inscrit' && (
        <div className="mm-ordre is-ko"><i className="fa-solid fa-circle-xmark" />Numéro introuvable au Tableau de l&apos;Ordre</div>
      )}

      <div className="mm-kv">
        <div><small>Note</small><b>{avis ? `${noteLisible(m.note_moyenne)} ★` : '—'}</b></div>
        <div><small>Avis</small><b>{avis}</b></div>
        <div><small>Consultation</small><b>{tarif ? montant(tarif).replace(' FCFA', '') : '—'}</b></div>
      </div>

      <div className="mm-tabs" role="tablist">
        {[['bio', 'Bio'], ['avis', 'Avis'], ['horaires', 'Horaires']].map(([c, libelle]) => (
          <button type="button" key={c} role="tab" aria-selected={onglet === c} className={onglet === c ? 'is-sel' : ''} onClick={() => choisirOnglet(c)}>
            {libelle}{c === 'avis' && <span> ({avis})</span>}
          </button>
        ))}
      </div>

      {onglet === 'bio' && (
        <>
          <div className="rg-lbl" style={{ marginTop: 0 }}>À propos</div>
          <p className="mm-bio">{m.biographie?.trim() || 'Ce médecin n’a pas encore rédigé sa présentation.'}</p>

          <div className="rg-lbl">Informations professionnelles</div>
          <div className="mm-info">
            <div className="mm-info-row"><i className="fa-solid fa-stethoscope" /><span><b>{m.specialite?.nom || 'Spécialité non renseignée'}</b><small>Spécialité</small></span></div>
            {m.numero_ordre && (
              <div className="mm-info-row"><i className="fa-solid fa-id-card" /><span><b>N° d&apos;ordre : {m.numero_ordre}</b><small>Ordre national des médecins</small></span></div>
            )}
            {m.statut_verification === 'publie' && (
              <div className="mm-info-row"><i className="fa-solid fa-circle-check" /><span><b>Profil vérifié</b><small>Membre inscrit à l&apos;Ordre national des médecins</small></span></div>
            )}
          </div>

          <div className="rg-lbl">Lieu d&apos;exercice</div>
          <div className="mm-info">
            <div className="mm-info-row"><i className="fa-solid fa-house-medical" /><span><b>Consultation au cabinet</b><small>{lieu || 'Lieu non renseigné'}</small></span></div>
            {m.teleconsultation_activee && <div className="mm-info-row"><i className="fa-solid fa-video" /><span><b>Téléconsultation</b><small>En vidéo, après une première consultation au cabinet</small></span></div>}
          </div>
          {aUnePosition && (
            <>
              <div className="mm-carte"><GoogleMapView latitude={lat} longitude={lng} nom={nom} /></div>
              <a className="rg-cta is-ghost" style={{ height: 42, fontSize: 14, marginBottom: 6 }}
                href={`https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`} target="_blank" rel="noopener noreferrer"
                onClick={() => signalerEngagement(id, 'clic_itineraire')}>
                <i className="fa-solid fa-route" /> Itinéraire
              </a>
            </>
          )}
          <div className="rg-note"><i className="fa-solid fa-circle-info" />Pour un RDV au cabinet, le médecin confirme le lieu exact après le paiement.</div>

          <div className="rg-lbl">Contact</div>
          <div className={telephone ? 'mm-contact' : ''}>
            {telephone && <a className="rg-btn-sm is-ghost" href={`tel:${telephone}`}><i className="fa-solid fa-phone" />Appeler</a>}
            <button type="button" className="rg-btn-sm is-ghost" style={telephone ? undefined : { width: '100%', height: 42, justifyContent: 'center' }} onClick={partager}>
              <i className="fa-solid fa-share-nodes" />Partager ce profil
            </button>
          </div>

          {listeSimilaires.length > 0 && (
            <>
              <div className="rg-lbl">Autres médecins en {(m.specialite?.nom || 'même spécialité').toLowerCase()}</div>
              <div className="mm-similaires">
                {listeSimilaires.map((doc) => (
                  <button type="button" key={doc.medecin_id} onClick={() => ouvrirSimilaire(doc)}>
                    <Photo url={doc.photo_url} taille={38} icone="fa-user" />
                    <b>{nomMedecin(doc)}</b>
                    {doc.ville_exercice?.nom || ''}
                    {tarifDe(doc) ? <><br />{montant(tarifDe(doc))}</> : null}
                  </button>
                ))}
              </div>
            </>
          )}
        </>
      )}

      {onglet === 'avis' && (
        <div className="mm-avis"><AvisPublicsMedecin medecinId={id} nomMedecin={nom} /></div>
      )}

      {onglet === 'horaires' && (
        <div className="mm-info mm-hrs">
          {JOURS_SEMAINE_AGENDA.map((j) => {
            const p = plages.get(j.valeur);
            return (
              <div key={j.valeur}>
                <span>{j.libelle}</span>
                {p?.length ? <b>{p.map((x) => `${x.debut} – ${x.fin}`).join(' · ')}</b> : <b className="is-off">Fermé</b>}
              </div>
            );
          })}
        </div>
      )}

      <div className="rg-spacer" />
      <div className="mm-sticky">
        <span><span className="rg-price-lbl">Consultation</span><span className="rg-price">{tarif ? montant(tarif) : 'Tarif à confirmer'}</span></span>
        {rdvEnLigne ? (
          <button type="button" className="rg-cta" onClick={() => { signalerEngagement(id, 'clic_rdv'); demarrerRdv(m, 'profil'); }}>
            <i className="fa-solid fa-calendar-check" /> Prendre rendez-vous
          </button>
        ) : telephone ? (
          <a className="rg-cta" href={`tel:${telephone}`}><i className="fa-solid fa-phone" /> Appeler</a>
        ) : (
          <span className="rg-adr" style={{ whiteSpace: 'normal' }}>Prise de rendez-vous en ligne indisponible pour ce médecin.</span>
        )}
      </div>
    </>
  );
}
