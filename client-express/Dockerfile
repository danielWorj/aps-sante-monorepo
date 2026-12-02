# Application simplifiée (parcours patient + création de comptes).
# Étape 1 : build
FROM node:20-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .

# Injectées au build (voir client-plateform/Dockerfile) : un argument vide
# est retiré de l'environnement pour laisser le .env du dossier servir de repli.
ARG VITE_API_URL
ARG VITE_STRIPE_PUBLISHABLE_KEY
ARG VITE_NOM_MARQUE
ARG VITE_URL_SITE_COMPLET
RUN for v in VITE_API_URL VITE_STRIPE_PUBLISHABLE_KEY VITE_NOM_MARQUE VITE_URL_SITE_COMPLET; do \
      eval "val=\${$v}"; [ -n "$val" ] || unset "$v"; \
    done; \
    npm run build

# Étape 2 : serveur statique
FROM nginx:alpine
COPY --from=build /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
