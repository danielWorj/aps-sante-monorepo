// ApkPreteModal.jsx
//
// Modale « Téléchargement terminé » de l'APK (voir useTelechargementApk).
// Une page web ne peut pas lancer l'installateur Android elle-même : le
// bouton « Installer » enregistre le fichier (déjà en mémoire, donc
// instantané), le navigateur affiche alors sa barre « Ouvrir », et la
// modale guide l'utilisateur pour les dernières étapes.
//
// Pendant le téléchargement, la même modale affiche la progression
// (cercle + pourcentage), puis passe d'elle-même à « Téléchargement terminé ».
//
// Reprend la coquille .aps-dialog du module feedback.
import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './apk-prete-modal.css';
import { NOM_MARQUE } from '../../lib/marque';

const FOCUSABLES = 'button:not([disabled]), [tabindex]:not([tabindex="-1"])';

const estAndroid = () => typeof navigator !== 'undefined' && /android/i.test(navigator.userAgent);

const formaterTaille = (octets) => (octets ? `${(octets / 1024 / 1024).toFixed(1)} Mo` : '');

/** @param {{ apk: ReturnType<import('../../hooks/useTelechargementApk').useTelechargementApk> }} props */
export default function ApkPreteModal({ apk }) {
  if (apk.infoIos) return <InfoIos apk={apk} />;
  if (apk.enCours) return <Progression apk={apk} />;
  if (!apk.fichierPret) return null;
  return <Contenu apk={apk} />;
}

const RAYON = 44;
const CIRCONFERENCE = 2 * Math.PI * RAYON;

/** Téléchargement en cours : cercle de progression et pourcentage. */
function Progression({ apk }) {
  const ids = useId();
  const indetermine = apk.tailleInconnue;
  const pct = Math.min(100, Math.max(0, apk.progression ?? 0));

  useEffect(() => {
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = overflow; };
  }, []);

  return createPortal(
    <div className="aps-dialog-fond">
      <div className="aps-dialog apk-prete" role="dialog" aria-modal="true" aria-labelledby={`${ids}-titre`}>
        <div
          className={`apk-cercle ${indetermine ? 'is-indetermine' : ''}`}
          role="progressbar"
          aria-label="Progression du téléchargement"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={indetermine ? undefined : pct}
        >
          <svg viewBox="0 0 100 100" aria-hidden="true">
            <circle className="apk-cercle-fond" cx="50" cy="50" r={RAYON} />
            <circle
              className="apk-cercle-avance"
              cx="50" cy="50" r={RAYON}
              strokeDasharray={CIRCONFERENCE}
              strokeDashoffset={indetermine ? CIRCONFERENCE * 0.72 : CIRCONFERENCE * (1 - pct / 100)}
            />
          </svg>
          <span className="apk-cercle-valeur">{apk.libelleProgression}</span>
        </div>
        <h2 id={`${ids}-titre`} className="aps-dialog-titre apk-prete-titre">Téléchargement en cours…</h2>
        <p className="aps-dialog-message">
          L&apos;application {NOM_MARQUE} pour Android se télécharge. Gardez cette page ouverte.
        </p>
      </div>
    </div>,
    document.body,
  );
}

function Contenu({ apk }) {
  const android = estAndroid();
  const [etape, setEtape] = useState('pret'); // 'pret' | 'guide'
  const boite = useRef(null);
  const btnPrincipal = useRef(null);
  const ids = useId();
  const { nomFichier, taille } = apk.fichierPret;

  useEffect(() => {
    const precedent = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = overflow;
      if (precedent && typeof precedent.focus === 'function') precedent.focus();
    };
  }, []);

  useEffect(() => { btnPrincipal.current?.focus(); }, [etape]);

  const installer = () => {
    apk.installer();
    setEtape('guide');
  };

  const surTouche = (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); apk.fermer(); return; }
    if (e.key !== 'Tab') return;
    const elements = boite.current?.querySelectorAll(FOCUSABLES);
    if (!elements?.length) return;
    const premier = elements[0];
    const dernier = elements[elements.length - 1];
    if (e.shiftKey && document.activeElement === premier) { e.preventDefault(); dernier.focus(); }
    else if (!e.shiftKey && document.activeElement === dernier) { e.preventDefault(); premier.focus(); }
  };

  const etapesGuide = android
    ? [
        <>Touchez <strong>Ouvrir</strong> dans la barre du navigateur, ou la notification <strong>{nomFichier}</strong>.</>,
        <>Si Android le demande, autorisez votre navigateur à <strong>installer des applications inconnues</strong>, puis revenez en arrière.</>,
        <>Touchez <strong>Installer</strong> : {NOM_MARQUE} apparaît dans vos applications.</>,
      ]
    : [
        <>Le fichier <strong>{nomFichier}</strong> est enregistré dans vos téléchargements.</>,
        <>Transférez-le sur votre téléphone Android (câble, e-mail, WhatsApp…), ou ouvrez ce site directement depuis le téléphone.</>,
        <>Sur le téléphone, ouvrez le fichier puis touchez <strong>Installer</strong>.</>,
      ];

  return createPortal(
    <div className="aps-dialog-fond" onMouseDown={(e) => { if (e.target === e.currentTarget) apk.fermer(); }}>
      <div
        ref={boite}
        className="aps-dialog apk-prete"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${ids}-titre`}
        onKeyDown={surTouche}
      >
        {etape === 'pret' ? (
          <>
            <span className="apk-prete-icone" aria-hidden="true"><i className="fa-solid fa-check" /></span>
            <h2 id={`${ids}-titre`} className="aps-dialog-titre apk-prete-titre">Téléchargement terminé</h2>
            <p className="aps-dialog-message">
              L&apos;application {NOM_MARQUE} est prête à être installée sur votre téléphone.
            </p>
            <div className="apk-prete-fichier">
              <i className="fa-brands fa-android" aria-hidden="true" />
              <span className="apk-prete-nom">{nomFichier}</span>
              {taille ? <span className="apk-prete-taille">{formaterTaille(taille)}</span> : null}
            </div>
            <div className="aps-dialog-actions">
              <button type="button" className="aps-dialog-btn aps-dialog-btn--neutre" onClick={apk.fermer}>
                Plus tard
              </button>
              <button ref={btnPrincipal} type="button" className="aps-dialog-btn aps-dialog-btn--primaire" onClick={installer}>
                <i className={`fa-solid ${android ? 'fa-mobile-screen-button' : 'fa-floppy-disk'}`} aria-hidden="true" />
                {android ? 'Installer' : 'Enregistrer le fichier'}
              </button>
            </div>
          </>
        ) : (
          <>
            <span className="apk-prete-icone" aria-hidden="true"><i className="fa-solid fa-mobile-screen-button" /></span>
            <h2 id={`${ids}-titre`} className="aps-dialog-titre apk-prete-titre">
              {android ? 'Plus qu’une étape' : `Installez ${NOM_MARQUE} sur votre téléphone`}
            </h2>
            <ol className="apk-prete-etapes">
              {etapesGuide.map((texte, i) => <li key={i}>{texte}</li>)}
            </ol>
            <div className="aps-dialog-actions">
              <button type="button" className="aps-dialog-btn aps-dialog-btn--neutre" onClick={apk.installer}>
                <i className="fa-solid fa-rotate-right" aria-hidden="true" /> Relancer
              </button>
              <button ref={btnPrincipal} type="button" className="aps-dialog-btn aps-dialog-btn--primaire" onClick={apk.fermer}>
                Terminé
              </button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}

/**
 * Modale affichée sur iPhone / iPad : l'APK ne s'installe que sur Android,
 * on propose d'envoyer le lien vers un téléphone Android ou d'utiliser le site.
 */
function InfoIos({ apk }) {
  const ids = useId();
  const btnPrincipal = useRef(null);
  const [lienCopie, setLienCopie] = useState(false);
  const lienSite = typeof window !== 'undefined' ? window.location.origin : '';

  useEffect(() => {
    const precedent = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    btnPrincipal.current?.focus();
    return () => {
      document.body.style.overflow = overflow;
      if (precedent && typeof precedent.focus === 'function') precedent.focus();
    };
  }, []);

  const partager = async () => {
    const donnees = { title: `${NOM_MARQUE}`, text: `Téléchargez l’application ${NOM_MARQUE} sur Android :`, url: lienSite };
    try {
      if (navigator.share) { await navigator.share(donnees); return; }
      await navigator.clipboard.writeText(lienSite);
      setLienCopie(true);
    } catch {
      // Partage annulé par l'utilisateur : rien à faire.
    }
  };

  return createPortal(
    <div className="aps-dialog-fond" onMouseDown={(e) => { if (e.target === e.currentTarget) apk.fermer(); }}>
      <div
        className="aps-dialog apk-prete"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${ids}-titre`}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); apk.fermer(); } }}
      >
        <span className="apk-prete-icone" aria-hidden="true"><i className="fa-brands fa-apple" /></span>
        <h2 id={`${ids}-titre`} className="aps-dialog-titre apk-prete-titre">Bientôt sur iPhone</h2>
        <p className="aps-dialog-message">
          L&apos;application {NOM_MARQUE} est pour l&apos;instant disponible uniquement sur <strong>Android</strong> :
          un fichier APK ne peut pas s&apos;installer sur iPhone ou iPad.
        </p>
        <ol className="apk-prete-etapes">
          <li>Continuez sur ce site : toutes les fonctionnalités (rendez-vous, téléconsultation, paiement) y sont disponibles.</li>
          <li>Pour un téléphone Android, envoyez-lui le lien du site puis téléchargez l&apos;application depuis ce téléphone.</li>
        </ol>
        <div className="aps-dialog-actions">
          <button type="button" className="aps-dialog-btn aps-dialog-btn--neutre" onClick={partager}>
            <i className={`fa-solid ${lienCopie ? 'fa-check' : 'fa-share-from-square'}`} aria-hidden="true" />
            {lienCopie ? 'Lien copié' : 'Envoyer le lien'}
          </button>
          <button ref={btnPrincipal} type="button" className="aps-dialog-btn aps-dialog-btn--primaire" onClick={apk.fermer}>
            Compris
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
