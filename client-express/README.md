# Application simplifiée (client-express)

Parcours courts, pensés pour le téléphone et l'urgence : trouver un médecin,
réserver, payer. Même API et même charte que `client-plateform`.

| Écran | Route |
|---|---|
| Accueil (recherche, spécialités, Urgence) | `/` |
| Médecins, disponibles le plus tôt d'abord | `/medecins` |
| Réserver : quand ? → vous → confirmer | `/rdv/:medecinId` |
| Payer (Mobile Money / carte) | `/payer/:rdvId` |
| RDV confirmé | `/rdv-confirme/:rdvId` |
| Urgence (numéros + médecins libres sous 24 h) | `/urgence` |
| Connexion / inscription | `/connexion`, `/inscription` |

Routes serveur propres à cette application :
- `POST /api/auth/register-express` : patient avec prénom, nom, numéro, PIN (e-mail et date de naissance facultatifs), session ouverte directement ;
- `GET /api/medecins?prochain_creneau=true` : prochain créneau libre de chaque médecin, liste triée par disponibilité ;
- `POST /api/paiement/rendez-vous/:id/paiement` accepte `{ retour }` (origine présente dans `CORS_ORIGINS`) pour revenir ici après Stripe.

## Développement

```bash
npm install
npm run dev        # http://localhost:5174
```

`.env` du dossier : `VITE_API_URL=http://localhost:3000/api` et, facultatif,
`VITE_URL_SITE_COMPLET=http://localhost:5173`. Ajouter `http://localhost:5174`
à `CORS_ORIGINS` du serveur.
