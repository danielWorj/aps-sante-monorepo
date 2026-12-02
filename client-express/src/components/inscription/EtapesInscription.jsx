// src/components/inscription/EtapesInscription.jsx
//
// Cadre commun des inscriptions courtes (médecin, établissements) : même
// apparence que les formulaires du site (form-shell, stepper, creer-medecin.css),
// mais 3 étapes au plus et une colonne latérale réduite à leur liste.
import { Fragment } from 'react';
import '../../assets/styles/creer-medecin.css';

export default function EtapesInscription({
  eyebrow = 'Espace professionnel', titre, intro, etapes, etape,
  erreur, enCours = false, onPrecedent, onSuivant, libelleFinal = 'Envoyer', masquerNavigation = false, children,
}) {
  const derniere = etape === etapes.length;
  return (
    <main>
      <section style={{ padding: '2.5rem 0' }}>
        <div className="container-aps">
          <div className="form-shell">
            <div className="form-shell-grid">
              <aside className="form-side">
                <h4>{etapes.length} étapes courtes</h4>
                <ul className="form-side-list">
                  {etapes.map((e) => (
                    <li key={e.titre}>
                      <i className={`fa-solid ${e.icone}`} />
                      <div>
                        <strong>{e.titre}</strong>
                        <span className="form-side-desc">{e.desc}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              </aside>

              <div className="form-main">
                <div className="form-header">
                  <span className="eyebrow">{eyebrow}</span>
                  <h1>{titre}</h1>
                  {intro && <p>{intro}</p>}
                </div>

                <div className="stepper">
                  {etapes.map((e, i) => {
                    const n = i + 1;
                    const cls = n === etape ? ' is-active' : n < etape ? ' is-done' : '';
                    return (
                      <Fragment key={e.titre}>
                        <div className={`step${cls}`}>
                          <div className="step-circle">{n}</div>
                          <div className="step-label">{e.titre}</div>
                        </div>
                        {n < etapes.length && <div className="step-line" />}
                      </Fragment>
                    );
                  })}
                </div>

                <div className="form-page active">{children}</div>

                {erreur && <div className="alert alert-danger mt-3" role="alert">{erreur}</div>}

                {!masquerNavigation && (
                  <div className="form-nav-actions">
                    {etape > 1 && onPrecedent ? (
                      <button type="button" className="btn btn-outline-primary" onClick={onPrecedent} disabled={enCours}>
                        <i className="fa-solid fa-arrow-left" /> Retour
                      </button>
                    ) : <div />}
                    <button type="button" className="btn btn-primary" onClick={onSuivant} disabled={enCours}>
                      {enCours ? 'Envoi en cours…' : derniere
                        ? <>{libelleFinal} <i className="fa-solid fa-paper-plane" /></>
                        : <>Continuer <i className="fa-solid fa-arrow-right" /></>}
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}
