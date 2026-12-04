#!/usr/bin/env bash
# scripts/installer-demo-vps.sh
#
# Installation initiale de l'environnement de DÉMO sur le VPS (à faire UNE
# fois ; ensuite le pipeline GitHub met la démo à jour à chaque push sur
# `test`, comme pour la production).
#
#   demo.azasante.com      -> client-express (port local 8186)
#   demoapi.azasante.com   -> API            (port local 3100)
#   admindemo.azasante.com -> back-office    (port local 8181)
#
# Ce que fait le script (chaque étape déjà faite est sautée : relançable) :
#   1. clone du dépôt, branche test, dans /root/aps-sante-demo ;
#   2. clés JWT propres à la démo ;
#   3. .env.demo à partir du .env de prod : base séparée, URL de démo,
#      secrets régénérés, aucun envoi réel (SMS/WhatsApp coupés), pas de
#      clés de paiement « live » ;
#   4. construction et démarrage de la pile (projet Docker aps-demo) ;
#   5. tables de référence copiées depuis la base de prod (pays, villes,
#      spécialités, tarifs, paramètres…) — AUCUNE donnée personnelle ;
#   6. données de test (médecins avec agenda, patients, établissements) ;
#   7. nginx (blocs de démo) puis certificats HTTPS si le DNS est prêt.
# La production n'est jamais modifiée : sa base est seulement LUE (étape 5).
#
# Lancement, depuis le PC (racine du dépôt) :
#   scp scripts/installer-demo-vps.sh vpsapssante:/root/
#   ssh vpsapssante bash /root/installer-demo-vps.sh
set -euo pipefail

PROD_DIR="${PROD_DIR:-/root/aps-sante-monorepo}"
DEMO_DIR="${DEMO_DIR:-/root/aps-sante-demo}"
BRANCHE="test"
SITE="demo.azasante.com"
API="demoapi.azasante.com"
ADMIN="admindemo.azasante.com"
COMPOSE="docker compose -p aps-demo -f docker-compose.demo.yaml --env-file .env.demo"

etape() { printf '\n\033[1;32m== %s\033[0m\n' "$*"; }
info()  { printf '   %s\n' "$*"; }
alerte(){ printf '   \033[1;33m⚠ %s\033[0m\n' "$*"; }
aleatoire() { openssl rand -hex "${1:-32}"; }

[ "$(id -u)" -eq 0 ] || { echo "À lancer en root."; exit 1; }
[ -f "$PROD_DIR/.env" ] || { echo "Introuvable : $PROD_DIR/.env (clone de production)."; exit 1; }
command -v docker >/dev/null || { echo "Docker absent."; exit 1; }

# Lit une variable du .env de prod (sans l'exécuter).
# Variable absente : chaîne vide (sans `|| true`, pipefail + set -e
# arrêteraient le script sans message).
lire_prod() { { grep -E "^$1=" "$PROD_DIR/.env" || true; } | tail -1 | cut -d= -f2- | sed -E 's/^"(.*)"$/\1/'; }

# Définit (ou remplace) une variable dans .env.demo.
definir() {
  local cle="$1" valeur="$2" fichier="$DEMO_DIR/.env.demo"
  if grep -qE "^$cle=" "$fichier"; then
    local echappee; echappee=$(printf '%s' "$valeur" | sed -e 's/[\/&|]/\\&/g')
    sed -i -E "s|^$cle=.*|$cle=$echappee|" "$fichier"
  else
    printf '%s=%s\n' "$cle" "$valeur" >> "$fichier"
  fi
}

# ─────────────────────────────────────────────────────────────────────
etape "1. Clone du dépôt (branche $BRANCHE) dans $DEMO_DIR"
if [ -d "$DEMO_DIR/.git" ]; then
  info "Déjà présent : mise à jour."
  git -C "$DEMO_DIR" fetch origin "$BRANCHE"
  git -C "$DEMO_DIR" checkout "$BRANCHE"
  git -C "$DEMO_DIR" merge --ff-only "origin/$BRANCHE"
else
  REMOTE=$(git -C "$PROD_DIR" remote get-url origin)
  git clone --branch "$BRANCHE" "$REMOTE" "$DEMO_DIR"
fi
cd "$DEMO_DIR"

# ─────────────────────────────────────────────────────────────────────
etape "2. Clés JWT de la démo"
# Dossier propre à la démo (hors git), monté dans /app/keys par
# docker-compose.demo.yaml : server/keys contient une clé publique suivie
# par git, qu'on ne doit pas écraser (sinon les mises à jour du clone
# échouent dès que ce fichier change dans le dépôt).
CLES=server/keys-demo
mkdir -p "$CLES"
if [ ! -f "$CLES/jwt_access_private.pem" ] && [ -f server/keys/jwt_access_private.pem ]    && ! git diff --quiet -- server/keys/jwt_access_public.pem 2>/dev/null; then
  # Ancienne installation : clés générées dans server/keys -> déplacées.
  cp server/keys/jwt_access_private.pem server/keys/jwt_access_public.pem "$CLES/"
  rm -f server/keys/jwt_access_private.pem
  git checkout -- server/keys/jwt_access_public.pem
  info "Clés existantes déplacées dans $CLES (server/keys rendu à git)."
fi
if [ -f "$CLES/jwt_access_private.pem" ]; then
  info "Déjà présentes."
else
  ALGO=$(lire_prod JWT_ACCESS_ALGORITHM); ALGO=${ALGO:-ES256}
  if [ "$ALGO" = "RS256" ]; then
    openssl genrsa -out "$CLES/jwt_access_private.pem" 2048
    openssl rsa -in "$CLES/jwt_access_private.pem" -pubout -out "$CLES/jwt_access_public.pem"
  else
    openssl ecparam -genkey -name prime256v1 -noout -out "$CLES/jwt_access_private.pem"
    openssl ec -in "$CLES/jwt_access_private.pem" -pubout -out "$CLES/jwt_access_public.pem"
  fi
  chmod 600 "$CLES"/*.pem
  info "Paire $ALGO générée dans $CLES."
fi
mkdir -p server/storage/apk

# ─────────────────────────────────────────────────────────────────────
etape "3. Fichier .env.demo"
if [ -f .env.demo ]; then
  info "Déjà présent : conservé (supprimez-le pour le régénérer)."
else
  cp "$PROD_DIR/.env" .env.demo
  chmod 600 .env.demo
  MDP_DB=$(aleatoire 24)
  definir POSTGRES_USER aps_demo
  definir POSTGRES_DB aps_sante_demo
  definir POSTGRES_PASSWORD "$MDP_DB"
  definir DATABASE_URL "postgresql://aps_demo:$MDP_DB@db:5432/aps_sante_demo?schema=public"
  definir VITE_API_URL_PLATEFORM "https://$API/api"
  definir VITE_API_URL_BACKOFFICE "https://$API/api"
  definir API_PUBLIC_URL "https://$API"
  definir FRONTEND_URL "https://$SITE"
  definir CORS_ORIGINS "https://$SITE,https://$ADMIN"
  for s in JWT_SECRET VERIFICATION_CODE_SECRET VUES_FICHE_SECRET SETUP_TOKEN; do definir "$s" "$(aleatoire)"; done
  # Aucun envoi réel depuis la démo : SMS simulés, WhatsApp coupé, numéro
  # non vérifié par code (inscriptions de test sans téléphone réel).
  definir SMS_MODE test
  definir VERIFICATION_TELEPHONE_ACTIVE false
  definir WHATSAPP_ACCESS_TOKEN ""
  definir TWILIO_AUTH_TOKEN ""
  definir ONMC_SYNCHRO_AU_DEMARRAGE false
  # Paiements : bac à sable CamPay ; jamais de clés Stripe « live ».
  definir CAMPAY_BASE_URL "https://demo.campay.net/api"
  if [[ "$(lire_prod STRIPE_SECRET_KEY)" == sk_live* ]]; then
    for s in STRIPE_SECRET_KEY STRIPE_PUBLISHABLE_KEY VITE_STRIPE_PUBLISHABLE_KEY STRIPE_WEBHOOK_SECRET; do definir "$s" ""; done
    alerte "Clés Stripe de prod « live » retirées : renseignez des clés de TEST (sk_test_/pk_test_) dans .env.demo pour payer par carte."
  fi
  info "Créé (base aps_sante_demo, secrets régénérés)."
fi
# Clés JWT de la démo (étape 2), montées en lecture seule dans /app/keys.
# En prod ces chemins viennent de server/.env (hors git) : absent du clone
# de démo, on les fixe ici à chaque passage, même si .env.demo existait.
grep -qE '^JWT_ACCESS_ALGORITHM=.' .env.demo || definir JWT_ACCESS_ALGORITHM "${ALGO:-$(lire_prod JWT_ACCESS_ALGORITHM)}"
grep -qE '^JWT_ACCESS_ALGORITHM=.' .env.demo || definir JWT_ACCESS_ALGORITHM ES256
definir JWT_ACCESS_PRIVATE_KEY_PATH /app/keys/jwt_access_private.pem
definir JWT_ACCESS_PUBLIC_KEY_PATH /app/keys/jwt_access_public.pem
grep -qE '^JWT_ACCESS_EXPIRES_IN=.' .env.demo || definir JWT_ACCESS_EXPIRES_IN 15m
info "Chemins des clés JWT renseignés."

# ─────────────────────────────────────────────────────────────────────
etape "4. Construction et démarrage (projet aps-demo)"
$COMPOSE up -d --build
info "Attente de la base et des migrations…"
for i in $(seq 1 60); do
  if $COMPOSE exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tAc "select count(*) from _prisma_migrations where finished_at is not null"' >/dev/null 2>&1 \
     && $COMPOSE exec -T server sh -c 'wget -qO- http://localhost:3000/api/referentiels/pays >/dev/null 2>&1 || node -e "fetch(\"http://localhost:3000/api/referentiels/pays\").then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"' >/dev/null 2>&1; then
    info "API prête."; break
  fi
  sleep 5
  [ "$i" -eq 60 ] && { alerte "L'API ne répond pas : voir « $COMPOSE logs server »."; exit 1; }
done

# ─────────────────────────────────────────────────────────────────────
etape "5. Tables de référence copiées depuis la prod (lecture seule)"
TABLES="langue devise pays ville role specialite horaire type_urgence urgence type_mobile_money
ligne_tarifaire frais_agregateur parametre_amende parametre_delai_liberation parametre_delai_confirmation
parametre_duree_teleconsultation niveau_abonnement_presence niveau_abonnement_assurance
emplacement_publicitaire forfait_publicitaire version_document_legal"
NB_PAYS=$($COMPOSE exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tAc "select count(*) from pays"' | tr -d '[:space:]')
if [ "${NB_PAYS:-0}" -gt 0 ]; then
  info "Déjà fait ($NB_PAYS pays en base)."
else
  PROD_DB=$(cd "$PROD_DIR" && docker compose -f docker-compose.yaml ps -q db)
  [ -n "$PROD_DB" ] || { alerte "Conteneur db de prod introuvable."; exit 1; }
  ARGS=""; for t in $TABLES; do ARGS="$ARGS -t public.$t"; done
  docker exec "$PROD_DB" sh -c "pg_dump -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" --data-only --inserts --on-conflict-do-nothing --disable-triggers $ARGS" \
    | $COMPOSE exec -T db sh -c 'psql -q -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=0' >/dev/null
  info "$($COMPOSE exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tAc "select count(*) from pays"' | tr -d '[:space:]') pays, $($COMPOSE exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tAc "select count(*) from specialite"' | tr -d '[:space:]') spécialités copiés."
fi

# ─────────────────────────────────────────────────────────────────────
etape "6. Données de test"
$COMPOSE exec -T server node prisma/scripts/donnees-test.js --force | grep -v VERIFICATION || alerte "Données de test non chargées (voir le message ci-dessus)."

# ─────────────────────────────────────────────────────────────────────
etape "7. nginx (http + https)"
# Les blocs écoutent aussi en 443 : Cloudflare joint le VPS en https ; sans
# bloc 443 pour ces noms, nginx sert le premier bloc https chargé (un AUTRE
# site du VPS). Certificat d'azasante.com en attendant un certificat dédié.
CONF=/etc/nginx/sites-available/aps-demo
CERT=/etc/letsencrypt/live/azasante.com
if [ -f "$CONF" ] && grep -q "listen 443" "$CONF"; then
  info "Blocs de démo déjà en place ($CONF)."
elif grep -rqs "server_name $SITE" /etc/nginx/ --exclude=aps-demo; then
  alerte "$SITE est déjà déclaré ailleurs dans /etc/nginx : à vérifier à la main."
  exit 1
else
  [ -f "$CONF" ] && cp "$CONF" "/root/aps-demo.nginx.sauvegarde-$(date +%Y%m%d%H%M)"
  bloc() { # nom port [directives en plus]
    cat <<BLOC
server {
    listen 80;
    listen 443 ssl;
    server_name $1;
    ssl_certificate $CERT/fullchain.pem;
    ssl_certificate_key $CERT/privkey.pem;
    include /etc/letsencrypt/options-ssl-nginx.conf;
    ssl_dhparam /etc/letsencrypt/ssl-dhparams.pem;
    client_max_body_size 120M;
    location / {
        proxy_pass http://127.0.0.1:$2;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection \$aps_demo_connexion;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
}
BLOC
  }
  {
    echo "# Démo AzaSanté (scripts/installer-demo-vps.sh) : http et https."
    echo 'map $http_upgrade $aps_demo_connexion { default upgrade; "" close; }'
    bloc "$SITE" 8186; bloc "$ADMIN" 8181; bloc "$API" 3100
  } > "$CONF"
  ln -sf "$CONF" /etc/nginx/sites-enabled/aps-demo
  nginx -t && systemctl reload nginx
  info "Blocs écrits ($CONF)."
fi
for h in "$SITE" "$API" "$ADMIN"; do
  code=$(curl -sk -o /dev/null -w "%{http_code}" --resolve "$h:443:127.0.0.1" "https://$h/")
  info "https://$h -> $code (local)"
done

IP=$(curl -s -4 --max-time 10 https://ifconfig.me || hostname -I | awk '{print $1}')
DNS_OK=1
for d in $SITE $API $ADMIN; do
  r=$(getent hosts "$d" | awk '{print $1}' | head -1)
  if [ "$r" != "$IP" ]; then DNS_OK=0; alerte "DNS : $d -> ${r:-introuvable} (attendu $IP)"; fi
done
if [ "$DNS_OK" -eq 1 ]; then
  if command -v certbot >/dev/null; then
    certbot --nginx --non-interactive --redirect -d "$SITE" -d "$API" -d "$ADMIN" || alerte "certbot a échoué : relancez-le à la main."
  else
    alerte "certbot absent."
  fi
else
  alerte "HTTPS non configuré : créez les enregistrements DNS (A) vers $IP, puis :"
  info "certbot --nginx --redirect -d $SITE -d $API -d $ADMIN"
fi

# ─────────────────────────────────────────────────────────────────────
etape "Terminé"
$COMPOSE ps
cat <<FIN

   Site    : https://$SITE      (test : http://127.0.0.1:8186)
   API     : https://$API
   Admin   : https://$ADMIN
   Comptes de test : 690000001 à 690000014 (médecins), 690000051 à 690000053 (patients), PIN 482915.

   Super-administrateur du back-office de démo : le jeton est SETUP_TOKEN
   dans $DEMO_DIR/.env.demo (voir l'étape 6 de deploiement/deploy.md).

   Ensuite, chaque push sur la branche test met la démo à jour automatiquement.
FIN
