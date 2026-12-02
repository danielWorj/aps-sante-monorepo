// src/components/inscription/ChampFichier.jsx
//
// Pièce justificative (même apparence que les « upload-box » du site). Une
// photo prise au téléphone est réduite (1600 px, JPEG) avant l'envoi : le
// serveur refuse au-delà de 5 Mo. Un PDF est gardé tel quel.
import { useState } from 'react';
import { preparerFichier } from '../../lib/image';

export default function ChampFichier({ libelle, fichier, onChange, facultatif = false, pdf = true }) {
  const [erreur, setErreur] = useState(null);
  const [travail, setTravail] = useState(false);

  const choisir = async (e) => {
    const brut = e.target.files?.[0];
    e.target.value = '';
    if (!brut) return;
    setErreur(null);
    setTravail(true);
    try {
      onChange(await preparerFichier(brut));
    } catch (err) {
      setErreur(err.message);
    } finally {
      setTravail(false);
    }
  };

  return (
    <div>
      <label className="form-label-aps">
        {libelle} {facultatif ? <span className="text-faint">(facultatif)</span> : <span className="required-mark">*</span>}
      </label>
      <div className={`upload-box ${fichier ? 'has-file' : ''}`}>
        <input type="file" accept={pdf ? 'image/*,application/pdf' : 'image/*'} onChange={choisir} />
        <i className={`fa-solid ${travail ? 'fa-spinner fa-spin' : 'fa-camera'}`} />
        <strong>{fichier ? 'Remplacer' : 'Prendre une photo ou choisir un fichier'}</strong>
        <span className="upload-default-text">{pdf ? 'Photo ou PDF' : 'Photo'}</span>
        <span className="upload-filename">{fichier?.name}</span>
        {fichier && (
          <button type="button" className="upload-remove" onClick={() => onChange(null)} aria-label="Retirer">
            <i className="fa-solid fa-xmark" />
          </button>
        )}
      </div>
      {erreur && <div className="text-danger" style={{ fontSize: '.78rem' }}>{erreur}</div>}
    </div>
  );
}
