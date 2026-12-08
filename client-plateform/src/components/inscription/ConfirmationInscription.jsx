// src/components/inscription/ConfirmationInscription.jsx — carte « demande envoyée » (style du site).
import { Link } from 'react-router-dom';
import '../../assets/styles/creer-medecin.css';

export default function ConfirmationInscription({ titre, texte, etapesSuivantes = [], lien, libelleLien, indice }) {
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
            <h3 className="confirm-title">{titre}</h3>
            <p className="confirm-subtitle">{texte}</p>
            {etapesSuivantes.length > 0 && (
              <div className="confirm-credentials">
                <div className="confirm-credentials-title"><i className="fa-solid fa-list-check" /> Ensuite, dans votre espace</div>
                {etapesSuivantes.map((t, i) => (
                  <div className="cred-row" key={t}>
                    <div className="cred-icon">{i + 1}</div>
                    <div className="cred-body"><span className="cred-value" style={{ fontWeight: 600 }}>{t}</span></div>
                  </div>
                ))}
              </div>
            )}
            {lien && <Link to={lien} className="confirm-cta">{libelleLien} <i className="fa-solid fa-arrow-right" /></Link>}
            {indice && <div className="confirm-hint"><i className="fa-solid fa-mobile-screen" /> {indice}</div>}
          </div>
        </div>
      </section>
    </main>
  );
}
