// src/components/geoloc/ModaleLieu.jsx
//
// Pop-up « Changer de lieu » : pays et ville, ou « Utiliser ma position
// actuelle ». Rien ne change avant « Valider ». Né dans la page Médecins
// mobile (pages/medecins/ParcoursMedecins.jsx), partagé avec la recherche
// guidée : c'est le seul moyen de choisir son pays et sa ville quand le GPS
// échoue (maquette mobile/modifications-client-express.html, point 3).
//
// Changer de pays change aussi le pays de tout le site (PaysContext).
// À afficher dans un conteneur .rg (variables de couleur du parcours).
import { useEffect, useState } from 'react';

import '../../pages/recherche/recherche.css';
import '../../pages/medecins/parcours-medecins.css';
import { usePays } from '../../context/PaysContext';
import { detecterVilleUtilisateur } from '../../lib/geoloc';
import { listerVilles } from '../../services/geoService';
import { resumeVille } from './resumeVille';


/**
 * @param ville            ville actuelle (pré-sélectionnée), ou null
 * @param compterMedecins  true : villes avec leur nombre de médecins, la plus
 *                         fournie d'abord ; false : villes par ordre alphabétique
 * @param onValider        (ville résumée, choisieParGps) => void
 */
export default function ModaleLieu({ ville, compterMedecins = true, onFermer, onValider }) {
  const { listePays, paysId, changerPays } = usePays();
  const [brouillon, setBrouillon] = useState({ paysId: ville?.pays_id || paysId || '', villeId: ville?.ville_id || '', gps: false });
  const [villes, setVilles] = useState({ paysId: null, liste: [] });
  const [localisation, setLocalisation] = useState(null); // null | 'en_cours' | message d'erreur

  useEffect(() => {
    if (!brouillon.paysId) return undefined;
    let annule = false;
    listerVilles(brouillon.paysId, compterMedecins ? { avecNombreMedecins: true } : undefined)
      .then((d) => {
        if (annule) return;
        const liste = [...(d.villes || [])];
        if (!compterMedecins) liste.sort((a, b) => (a.nom || '').localeCompare(b.nom || '', 'fr'));
        setVilles({ paysId: brouillon.paysId, liste });
        // Pays changé : la première ville (la plus fournie en médecins) par défaut.
        setBrouillon((b) => (liste.some((v) => v.ville_id === b.villeId) ? b : { ...b, villeId: liste[0]?.ville_id || '' }));
      })
      .catch(() => { if (!annule) setVilles({ paysId: brouillon.paysId, liste: [] }); });
    return () => { annule = true; };
  }, [brouillon.paysId, compterMedecins]);

  useEffect(() => {
    const echap = (e) => { if (e.key === 'Escape') onFermer(); };
    window.addEventListener('keydown', echap);
    return () => window.removeEventListener('keydown', echap);
  }, [onFermer]);

  const localiser = async () => {
    setLocalisation('en_cours');
    const v = await detecterVilleUtilisateur({ forcer: true });
    if (!v) { setLocalisation('Position indisponible : autorisez la localisation, ou choisissez la ville.'); return; }
    setLocalisation(null);
    setBrouillon({ paysId: v.pays_id, villeId: v.ville_id, gps: true });
  };

  const listeVilles = villes.paysId === brouillon.paysId ? villes.liste : [];
  const valider = () => {
    const v = listeVilles.find((x) => x.ville_id === brouillon.villeId);
    if (!v) return;
    if (brouillon.paysId !== paysId) changerPays(brouillon.paysId);
    onValider(resumeVille({ ...v, pays_id: v.pays_id || brouillon.paysId }), brouillon.gps);
  };

  return (
    <div className="mm-modal" role="presentation" onClick={(e) => { if (e.target === e.currentTarget) onFermer(); }}>
      <div className="mm-modal-c" role="dialog" aria-modal="true" aria-labelledby="mm-modal-titre">
        <div className="mm-modal-h">
          <b id="mm-modal-titre">Changer de lieu</b>
          <button type="button" className="rg-icon-btn" aria-label="Fermer" onClick={onFermer}><i className="fa-solid fa-xmark" /></button>
        </div>
        <div className="mm-sel">
          <label htmlFor="mm-pays">Pays</label>
          <div className="mm-sel-w">
            <select id="mm-pays" value={brouillon.paysId} onChange={(e) => setBrouillon({ paysId: e.target.value, villeId: '', gps: false })}>
              {!brouillon.paysId && <option value="">Choisir</option>}
              {listePays.map((p) => <option key={p.pays_id} value={p.pays_id}>{p.nom}</option>)}
            </select>
            <i className="fa-solid fa-chevron-down" />
          </div>
        </div>
        <div className="mm-sel">
          <label htmlFor="mm-ville">Ville</label>
          <div className="mm-sel-w">
            <select id="mm-ville" value={brouillon.villeId} disabled={!listeVilles.length}
              onChange={(e) => setBrouillon((b) => ({ ...b, villeId: e.target.value, gps: false }))}>
              {!listeVilles.length && <option value="">{brouillon.paysId ? 'Chargement…' : 'Choisissez un pays'}</option>}
              {listeVilles.map((v) => (
                <option key={v.ville_id} value={v.ville_id}>
                  {compterMedecins ? `${v.nom} (${Number(v.nombre_medecins) || 0})` : v.nom}
                </option>
              ))}
            </select>
            <i className="fa-solid fa-chevron-down" />
          </div>
        </div>
        <button type="button" className="mm-relocate" onClick={localiser} disabled={localisation === 'en_cours'}>
          <i className={`fa-solid ${localisation === 'en_cours' ? 'fa-spinner fa-spin' : 'fa-location-crosshairs'}`} />
          Utiliser ma position actuelle
        </button>
        {localisation && localisation !== 'en_cours' && <div className="rg-note-err" style={{ margin: 0 }}>{localisation}</div>}
        <div className="mm-modal-f">
          <button type="button" className="rg-cta is-ghost" onClick={onFermer}>Annuler</button>
          <button type="button" className="rg-cta" onClick={valider} disabled={!brouillon.villeId}>Valider</button>
        </div>
      </div>
    </div>
  );
}
