// src/lib/liens.js
//
// Site complet (client-plateform) : pages non reprises ici (CGU, espace
// patient, code PIN oublié, inscriptions professionnelles pour l'instant).
// VITE_URL_SITE_COMPLET au build ; à défaut, le domaine racine de ce site
// (express.azasante-demo.com -> azasante-demo.com), sinon localhost:5173.
function siteParDefaut() {
  try {
    const { protocol, hostname, port } = window.location;
    if (hostname === 'localhost' || hostname === '127.0.0.1') return `${protocol}//${hostname}:5173`;
    return `${protocol}//${hostname.replace(/^express\./, '')}${port ? `:${port}` : ''}`;
  } catch {
    return '';
  }
}

export const URL_SITE_COMPLET = (import.meta.env.VITE_URL_SITE_COMPLET || siteParDefaut()).replace(/\/+$/, '');
