# Application simplifiée (client-express)

Copie du site de départ (`client-plateform`) : même apparence, mêmes pages
(onboarding, accueil, annuaires, fiches, espaces, paiement), avec seulement
les parcours suivants allégés.

| Parcours | Ce qui change | Fichiers |
|---|---|---|
| Liste des médecins | Disponibles le plus tôt d'abord, « Disponible aujourd'hui à 14:30 » (information), bouton RDV vers le calendrier | `src/pages/Medecin.jsx` |
| Fiche médecin | Plus de choix de créneau sur la fiche (colonne retirée) : « Prendre rendez-vous » ouvre le calendrier, seul endroit où l'on choisit mois, jour et heure ; onglet Tarifs, texte générique et encart paiement retirés | `src/pages/ProfilMedecin.jsx` |
| Prise de RDV | Compte patient : prénom, nom, numéro, PIN (plus d'e-mail, mot de passe, date de naissance, pays) ; motif retiré ; connexion sans quitter la page | `src/pages/RendezVous.jsx`, `src/components/patient/InscriptionPatientExpress.jsx` |
| Inscription patient | Même version courte | `src/components/patient/creerPatient.jsx` |
| Inscription médecin | 7 étapes → 3 (vous, métier, pièces) ; biographie, trésorerie, position à compléter dans l'espace | `src/components/medecin/creationMedecin.jsx` |
| Pharmacie, centre de santé, labo, assurance | 3 étapes (vous, établissement, pièces), seuls les champs exigés par le serveur | `src/components/inscription/InscriptionEtablissement.jsx` |

Photos de documents réduites dans le navigateur (1600 px, JPEG) avant l'envoi : `src/lib/image.js`.

Routes serveur utilisées en plus du site :
- `POST /api/auth/register-express` : patient minimal, session ouverte directement ;
- `GET /api/medecins?prochain_creneau=true` : prochain créneau libre, tri par disponibilité ;
- `POST /api/medecins` : biographie facultative.

## Lancer

Avec Docker, depuis ce dossier :
```bash
docker compose build
docker compose up -d      # http://localhost:8186
docker compose down
```
L'API visée est `VITE_API_URL` (fichier `.env` de ce dossier ; défaut :
serveur local `http://localhost:3000/api`, qui doit autoriser
`http://localhost:8186` dans `CORS_ORIGINS`).

Sans Docker : `npm install` puis `npm run dev` (http://localhost:5174).
