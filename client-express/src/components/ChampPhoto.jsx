// src/components/ChampPhoto.jsx
//
// « Prendre une photo » d'un document (ou choisir un fichier / un PDF).
// La photo est réduite avant l'envoi (lib/image.js).
import { useEffect, useId, useMemo, useState } from 'react';
import { preparerFichier } from '../lib/image';

export default function ChampPhoto({ libelle, aide, fichier, onChange, facultatif = false, pdf = true }) {
  const id = useId();
  const [erreur, setErreur] = useState(null);
  const [travail, setTravail] = useState(false);

  const apercu = useMemo(
    () => (fichier && fichier.type !== 'application/pdf' ? URL.createObjectURL(fichier) : null),
    [fichier]
  );
  useEffect(() => () => { if (apercu) URL.revokeObjectURL(apercu); }, [apercu]);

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
    <div className="carte pile">
      <div>
        <strong>{libelle}</strong>{facultatif && <span className="aide"> · facultatif</span>}
        {aide && <p className="aide" style={{ marginTop: 2 }}>{aide}</p>}
      </div>
      {fichier && (
        apercu
          ? <img src={apercu} alt="" style={{ width: '100%', maxHeight: 180, objectFit: 'contain', borderRadius: 10, background: 'var(--fond)' }} />
          : <p className="dispo"><i className="fa-solid fa-file-pdf" /> {fichier.name}</p>
      )}
      <label htmlFor={id} className={`btn ${fichier ? 'btn-second' : ''}`} style={{ minHeight: 48 }}>
        {travail
          ? <><i className="fa-solid fa-spinner fa-spin" /> Préparation…</>
          : <><i className="fa-solid fa-camera" /> {fichier ? 'Reprendre' : 'Prendre une photo'}</>}
      </label>
      <input
        id={id} type="file" hidden
        accept={pdf ? 'image/*,application/pdf' : 'image/*'}
        onChange={choisir}
      />
      {erreur && <p className="aide" style={{ color: 'var(--rouge-fonce)' }}>{erreur}</p>}
    </div>
  );
}
