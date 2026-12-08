// src/lib/image.js
//
// Photos prises au téléphone : souvent 4 à 12 Mo, alors que le serveur
// refuse au-delà de 5 Mo (JPEG, PNG, WEBP ou PDF). On réduit donc toute
// image à 1600 px de côté en JPEG avant l'envoi. Un PDF est envoyé tel quel.

const COTE_MAX = 1600;
export const TAILLE_MAX = 5 * 1024 * 1024;

function chargerImage(fichier) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(fichier);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Image illisible : reprenez la photo.')); };
    img.src = url;
  });
}

/** @returns {Promise<File>} fichier prêt à envoyer (JPEG réduit, ou PDF d'origine). */
export async function preparerFichier(fichier) {
  if (!fichier) return null;
  if (fichier.type === 'application/pdf') {
    if (fichier.size > TAILLE_MAX) throw new Error('PDF trop lourd (5 Mo maximum).');
    return fichier;
  }
  const img = await chargerImage(fichier);
  const echelle = Math.min(1, COTE_MAX / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.naturalWidth * echelle);
  canvas.height = Math.round(img.naturalHeight * echelle);
  canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82));
  if (!blob) throw new Error('Image illisible : reprenez la photo.');
  const nom = (fichier.name || 'photo').replace(/\.[^.]+$/, '') + '.jpg';
  return new File([blob], nom, { type: 'image/jpeg' });
}
