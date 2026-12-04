import { Link } from 'react-router-dom';
import logoApsa from '../assets/img/logoapsa.jpeg';
import '../assets/styles/footer-2026.css';
import { useTelechargementApk } from '../hooks/useTelechargementApk';
import { useToast } from './feedback';
import ApkPreteModal from './apk/ApkPreteModal';
import BadgesStores from './apk/BadgesStores';
import mobileApp from '../assets/img/mobileapp.png';
import { NOM_MARQUE, RAISON_SOCIALE } from '../lib/marque';

// Pied de page public. Colonne de gauche : l'application (aperçu + badges) ;
// le badge Android télécharge l'APK active publiée depuis le back-office.
export default function Footer() {
  const apk = useTelechargementApk();
  const toast = useToast();

  async function telecharger() {
    if (!(await apk.lancer())) {
      toast.erreur('Le téléchargement de l’application a échoué. Réessayez dans quelques instants.');
    }
  }

  return (
    <footer className="aps-footer">
      <div className="container-aps">
        <div className="aps-footer-grid">
          <div className="aps-footer-marque">
            <Link to="/home" className="aps-footer-logo" aria-label={`${NOM_MARQUE} — accueil`}>
              <img src={logoApsa} alt={`${NOM_MARQUE} — ${RAISON_SOCIALE}`} />
            </Link>
            <p className="aps-footer-app-titre">Prolongez votre expérience sur mobile</p>
            <div className="aps-footer-app-visuel" aria-hidden="true">
              <img src={mobileApp} alt="" />
            </div>
            <BadgesStores apk={apk} onAndroid={telecharger} className="is-sm" />
            <ApkPreteModal apk={apk} />
          </div>

          <div>
            <h5>Patients</h5>
            <ul className="footer-links">
              <li><Link to="/medecin">Trouver un médecin</Link></li>
              <li><Link to="/demande-rapide">Demande express</Link></li>
              <li><Link to="/urgences">Urgences</Link></li>
              <li><Link to="/creer-patient">Créer un compte patient</Link></li>
            </ul>
          </div>

          <div>
            <h5>Annuaires</h5>
            <ul className="footer-links">
              <li><Link to="/pharmacie">Pharmacies</Link></li>
              <li><Link to="/structure-sante">Structures de santé</Link></li>
              <li><Link to="/laboratoires">Laboratoires d'analyses</Link></li>
              <li><Link to="/assurance">Assurances</Link></li>
            </ul>
          </div>

          <div>
            <h5>Professionnels</h5>
            <ul className="footer-links">
              <li><Link to="/inscription">Devenir partenaire</Link></li>
              <li><Link to="/pricing">Abonnements</Link></li>
              <li><Link to="/publicite/reserver">Publicité</Link></li>
              <li><Link to="/login">Espace pro</Link></li>
            </ul>
          </div>

          <div>
            <h5>{NOM_MARQUE}</h5>
            <ul className="footer-links">
              <li><Link to="/a-propos">À propos</Link></li>
              <li><Link to="/contact">Contactez-nous</Link></li>
              <li><Link to="/contact#faq">Questions fréquentes</Link></li>
              <li><Link to="/urgences">Numéros d&apos;urgence</Link></li>
              <li><Link to="/cgu">Conditions d&apos;utilisation</Link></li>
              <li><Link to="/confidentialite">Confidentialité</Link></li>
            </ul>
          </div>

        </div>

        <div className="footer-bottom">
          <span>© 2026 {RAISON_SOCIALE} ({NOM_MARQUE}). Tous droits réservés.</span>
          <div className="footer-lang">
            <i className="fa-solid fa-earth-africa" />
            <select aria-label="Choisir le pays" defaultValue="Cameroun">
              <option>Cameroun</option>
              <option>Sénégal</option>
              <option>Côte d'Ivoire</option>
              <option>Gabon</option>
            </select>
            <select aria-label="Choisir la langue" defaultValue="Français">
              <option>Français</option>
              <option>English</option>
            </select>
          </div>
        </div>
      </div>
    </footer>
  );
}
