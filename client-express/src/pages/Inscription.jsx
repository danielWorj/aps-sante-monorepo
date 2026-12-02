// src/pages/Inscription.jsx
//
// « Vous êtes… » : un choix, un parcours.
//   - Patient : création express ici même (nom, numéro, code PIN) ;
//   - Médecin : /pro/medecin (3 écrans, dossier vérifié avant activation) ;
//   - Établissements : /pro/:type (compte, fiche, pièces).
import { useState } from 'react';
import { Link } from 'react-router-dom';
import Identification from '../components/Identification';
import { Entete, Info } from '../components/ui';
import { useSession } from '../context/Session';

const PROFILS = [
  { cle: 'medecin', icone: 'fa-user-doctor', titre: 'Médecin', sous: 'Recevez des patients', lien: '/pro/medecin' },
  { cle: 'pharmacie', icone: 'fa-prescription-bottle-medical', titre: 'Pharmacie', sous: 'Soyez trouvé près de chez eux', lien: '/pro/pharmacie' },
  { cle: 'structure', icone: 'fa-hospital', titre: 'Centre de santé', sous: 'Clinique, hôpital, dispensaire', lien: '/pro/structure' },
  { cle: 'labo', icone: 'fa-flask-vial', titre: 'Laboratoire', sous: 'Analyses et examens', lien: '/pro/laboratoire' },
  { cle: 'assurance', icone: 'fa-shield-heart', titre: 'Assurance', sous: 'Proposez vos offres', lien: '/pro/assurance' },
];

export default function Inscription() {
  const { connecte, utilisateur } = useSession();
  const [patient, setPatient] = useState(false);

  return (
    <>
      <Entete retour />
      <main className="page pile-l" style={{ paddingTop: 20 }}>
        <h1>Vous êtes…</h1>

        {!patient && (
          <div className="pile">
            <button type="button" className="choix" onClick={() => setPatient(true)}>
              <span className="choix-icone"><i className="fa-solid fa-user" /></span>
              <span><span className="choix-titre" style={{ display: 'block' }}>Patient</span><span className="choix-sous">Prendre rendez-vous</span></span>
              <i className="fa-solid fa-chevron-right" />
            </button>
            {PROFILS.map((p) => (
              <Link key={p.cle} className="choix" to={p.lien}>
                <span className="choix-icone"><i className={`fa-solid ${p.icone}`} /></span>
                <span><span className="choix-titre" style={{ display: 'block' }}>{p.titre}</span><span className="choix-sous">{p.sous}</span></span>
                <i className="fa-solid fa-chevron-right" />
              </Link>
            ))}
          </div>
        )}

        {patient && (
          connecte ? (
            <div className="pile">
              <Info icone="fa-circle-check">Compte prêt : {utilisateur?.prenom} {utilisateur?.nom}</Info>
              <Link to="/medecins" className="btn">Trouver un médecin</Link>
            </div>
          ) : (
            <div className="pile">
              <Identification modeInitial="nouveau" />
              <button type="button" className="lien" onClick={() => setPatient(false)}>Autre profil</button>
            </div>
          )
        )}
      </main>
    </>
  );
}
