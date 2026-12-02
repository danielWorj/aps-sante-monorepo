// src/components/patient/creerPatient.jsx
//
// Inscription patient — version courte de l'application simplifiée :
// prénom, nom, numéro, code PIN (et code reçu si la vérification du numéro
// est active), conditions. Le compte est créé et la session ouverte en une
// fois (POST /auth/register-express, voir InscriptionPatientExpress).
// E-mail et date de naissance se renseignent plus tard dans « Mon profil ».
import { useState } from 'react';
import { Link } from 'react-router-dom';
import '../../assets/styles/creer-medecin.css';
import InscriptionPatientExpress from './InscriptionPatientExpress';

export default function CreerPatient() {
  const [utilisateur, setUtilisateur] = useState(null);

  if (utilisateur) {
    return (
      <main>
        <section style={{ padding: '3.5rem 0' }}>
          <div className="container-aps">
            <div className="confirm-card">
              <div className="confirm-check-wrap">
                <div className="confirm-check-ring" />
                <div className="confirm-check-ring" />
                <div className="confirm-check-circle"><i className="fa-solid fa-check" /></div>
              </div>
              <h3 className="confirm-title">Compte créé</h3>
              <p className="confirm-subtitle">
                Bienvenue {utilisateur.prenom}. Vous êtes connecté(e) : vous pouvez prendre rendez-vous.
              </p>
              <Link to="/medecin" className="confirm-cta">
                Trouver un médecin <i className="fa-solid fa-arrow-right" />
              </Link>
              <div className="confirm-hint">
                <i className="fa-solid fa-mobile-screen" /> Pour vous reconnecter : votre numéro et votre code PIN.
              </div>
            </div>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main>
      <section style={{ padding: '2.5rem 0' }}>
        <div className="container-aps" style={{ maxWidth: 560 }}>
          <div className="form-header mb-3">
            <span className="eyebrow">Espace patient</span>
            <h1>Créer mon compte patient</h1>
            <p>Moins d’une minute : votre nom, votre numéro et un code PIN.</p>
          </div>
          <InscriptionPatientExpress
            idPrefixe="cp"
            libelleBouton="Créer mon compte"
            onCompteCree={(data) => setUtilisateur(data.utilisateur)}
          />
        </div>
      </section>
    </main>
  );
}
