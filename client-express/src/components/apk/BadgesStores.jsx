// src/components/apk/BadgesStores.jsx
//
// Deux badges noirs façon boutiques d'applications (accueil + pied de page).
//  - Android : télécharge l'APK active (pas de fiche Google Play : le
//    libellé ne la mentionne pas) ;
//  - iPhone  : grisé tant que la version iPhone n'existe pas ;
//  - le téléchargement Android affiche sa progression dans ApkPreteModal ;
//  - lien discret vers l'APK 32 bits (anciens téléphones) quand elle existe.
// Le parent fournit `apk` (useTelechargementApk) et affiche ApkPreteModal.
export default function BadgesStores({ apk, onAndroid, className = '' }) {
  const androidIndispo = !apk.disponible || apk.enCours;
  return (
    <>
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
    {/* Anciens téléphones 32 bits : l'APK par défaut (64 bits) ne s'y installe pas. */}
    {apk.disponible32 && !apk.ios && (
      <button type="button" className="aps-store-32" onClick={apk.lancer32} disabled={apk.enCours}>
        Ancien téléphone ? Télécharger la version 32 bits
      </button>
    )}
    </>
  );
}
