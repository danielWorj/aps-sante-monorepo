# syntax=docker/dockerfile:1
# Application simplifiée : copie du site (client-plateform) avec les parcours
# allégés (pages médecins, prise de RDV, inscriptions).
# Étape 1 : build
FROM node:20-alpine AS build
WORKDIR /app
COPY package*.json ./
# Cache npm conservé d'un build à l'autre (BuildKit) ; nouvelles tentatives
# et délais allongés pour les connexions instables.
RUN --mount=type=cache,target=/root/.npm \
    npm config set fetch-retries 5 && \
    npm config set fetch-retry-mintimeout 20000 && \
    npm config set fetch-retry-maxtimeout 120000 && \
    npm ci --prefer-offline --no-audit --no-fund
COPY . .

# Injectées au build : baked dans le bundle JS par Vite.
# VITE_GOOGLE_MAPS_API_KEY : clé publique Maps JavaScript API (restreinte
# par HTTP referrer côté Google Cloud Console). Ne JAMAIS y mettre la clé
# serveur Geocoding/Routes (GOOGLE_MAPS_API_KEY, côté server/.env).
#
# Pas de `ENV X=${X}` : un argument vide (variable absente du .env racine
# lu par docker compose) deviendrait une variable d'environnement VIDE,
# prioritaire pour Vite sur le fichier client-plateform/.env — la carte
# partait alors en production sans clé (« NoApiKeys »). Ici, un argument
# vide est retiré de l'environnement : le .env du dossier sert de repli.
ARG VITE_API_URL
ARG VITE_GOOGLE_MAPS_API_KEY
ARG VITE_STRIPE_PUBLISHABLE_KEY
# Marque affichée (src/lib/marque.js) : vides -> défauts du code.
ARG VITE_NOM_MARQUE
ARG VITE_RAISON_SOCIALE
RUN for v in VITE_API_URL VITE_GOOGLE_MAPS_API_KEY VITE_STRIPE_PUBLISHABLE_KEY VITE_NOM_MARQUE VITE_RAISON_SOCIALE; do \
      eval "val=\${$v}"; [ -n "$val" ] || unset "$v"; \
    done; \
    npm run build

# Étape 2 : serveur statique
FROM nginx:alpine
COPY --from=build /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]