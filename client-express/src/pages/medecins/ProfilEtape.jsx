// src/pages/medecins/ProfilEtape.jsx
// Profil du médecin dans le parcours mobile de la page Médecins
// (maquette mobile/medecins-ui.html) : photo, Ordre, note / avis / tarif,
// onglets Bio / Avis / Horaires, bouton « Prendre rendez-vous » collé en bas.
// Mêmes données que la fiche complète (/profil/:id, ProfilMedecin.jsx).
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';

import { JOURS_SEMAINE_AGENDA, listerDisponibilitesMedecin, obtenirMedecin } from '../../services/medecinService';
import { signalerEngagement } from '../../services/reputationMedecinService';
import AvisPublicsMedecin from '../../components/avis/AvisPublicsMedecin';
import { montant, nomMedecin, noteLisible, tarifDe } from './outils';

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

export default function ProfilEtape({ rep, demarrerRdv }) {
  const id = rep.medecin.medecin_id;
  const [medecin, setMedecin] = useState({ id: null, donnees: null, erreur: null });
  const [horaires, setHoraires] = useState({ id: null, liste: null });
  const [onglet, setOnglet] = useState('bio');

  useEffect(() => {
    let annule = false;
    obtenirMedecin(id)
      .then((d) => { if (!annule) setMedecin({ id, donnees: d, erreur: null }); })
      .catch((err) => { if (!annule) setMedecin({ id, donnees: null, erreur: err?.message || 'Impossible de charger ce profil.' }); });
    listerDisponibilitesMedecin(id)
      .then((l) => { if (!annule) setHoraires({ id, liste: l || [] }); })
      .catch(() => { if (!annule) setHoraires({ id, liste: [] }); });
    return () => { annule = true; };
  }, [id]);

  const plages = useMemo(() => plagesParJour(horaires.id === id ? horaires.liste : []), [horaires, id]);
  const choisirOnglet = (o) => {
    if (o === 'avis') signalerEngagement(id, 'lecture_avis');
    setOnglet(o);
  };

  if (medecin.id !== id) {
    return <><div className="mm-hero"><i className="fa-solid fa-user" /></div><div className="rg-skel" style={{ marginTop: 14 }} /></>;
  }
  if (medecin.erreur) return <div className="rg-note-err">{medecin.erreur}</div>;

  const m = medecin.donnees;
  const tarif = tarifDe(m);
  const avis = Number(m.nombre_avis) || 0;
  const rdvEnLigne = m.droits?.prise_rdv_en_ligne !== false;
  const telephone = m.contact_telephone ?? null;
  const lieu = [m.ville_exercice?.nom, m.pays_exercice?.nom].filter(Boolean).join(', ');

  return (
    <>
      <div className="mm-hero">
        <i className="fa-solid fa-user" />
        {m.photo_url && <img src={m.photo_url} alt="" onError={(e) => { e.currentTarget.style.display = 'none'; }} />}
      </div>
      <h1 className="rg-q is-sm" style={{ marginTop: 14 }}>{nomMedecin(m)}</h1>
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
        {[['bio', 'Bio'], ['avis', 'Avis'], ['horaires', 'Horaires']].map(([cle, libelle]) => (
          <button type="button" key={cle} role="tab" aria-selected={onglet === cle} className={onglet === cle ? 'is-sel' : ''} onClick={() => choisirOnglet(cle)}>
            {libelle}{cle === 'avis' && <span> ({avis})</span>}
          </button>
        ))}
      </div>

      {onglet === 'bio' && (
        <>
          <div className="rg-lbl" style={{ marginTop: 0 }}>À propos</div>
          <p className="mm-bio">{m.biographie?.trim() || 'Ce médecin n’a pas encore rédigé sa présentation.'}</p>
          <div className="rg-lbl">Lieu d&apos;exercice</div>
          <div className="mm-info">
            {lieu && <div className="mm-info-row"><i className="fa-solid fa-house-medical" /><span><b>Consultation au cabinet</b><small>{lieu}</small></span></div>}
            {m.teleconsultation_activee && <div className="mm-info-row"><i className="fa-solid fa-video" /><span><b>Téléconsultation</b><small>En vidéo, après une première consultation au cabinet</small></span></div>}
          </div>
          <div className="rg-note"><i className="fa-solid fa-circle-info" />Pour un RDV au cabinet, le médecin confirme le lieu exact après le paiement.</div>
          <Link to={`/profil/${id}`} className="rg-link">Voir la fiche complète</Link>
        </>
      )}

      {onglet === 'avis' && (
        <div className="mm-avis"><AvisPublicsMedecin medecinId={id} nomMedecin={nomMedecin(m)} /></div>
      )}

      {onglet === 'horaires' && (
        horaires.id !== id ? <div className="rg-skel" /> : (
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
        )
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
