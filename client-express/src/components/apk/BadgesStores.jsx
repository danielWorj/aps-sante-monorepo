// src/components/apk/BadgesStores.jsx
//
// Deux badges noirs façon boutiques d'applications (accueil + pied de page).
//  - Android : télécharge l'APK active (pas de fiche Google Play : le
//    libellé ne la mentionne pas) ;
//  - iPhone  : grisé tant que la version iPhone n'existe pas ;
//  - le téléchargement Android affiche sa progression dans ApkPreteModal.
// Le parent fournit `apk` (useTelechargementApk) et affiche ApkPreteModal.
export default function BadgesStores({ apk, onAndroid, className = '' }) {
  const androidIndispo = !apk.disponible || apk.enCours;
  return (
    <div className={`aps-stores ${className}`}>
      <button
        type="button"
        className="aps-store is-bientot"
        disabled
        title="Version iPhone bientôt disponible"
        aria-label="Version iPhone : bientôt sur l'App Store (indisponible)"
      >
        <i className="fa-brands fa-apple" />
        <span><small>Bientôt dans</small>l&apos;App Store</span>
      </button>
      <button
        type="button"
        className="aps-store"
        onClick={onAndroid ?? apk.lancer}
        disabled={androidIndispo}
        title={apk.disponible ? undefined : 'Application momentanément indisponible au téléchargement'}
        aria-label="Télécharger l'application Android"
      >
        <i className={apk.enCours ? 'fa-solid fa-spinner fa-spin' : 'fa-brands fa-android'} />
        <span>
          <small>{apk.enCours ? 'Téléchargement…' : 'Télécharger pour'}</small>
          {apk.enCours ? apk.libelleProgression : 'Android'}
        </span>
      </button>
    </div>
  );
}
