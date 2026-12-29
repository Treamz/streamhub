#!/usr/bin/env bash
# Runs one StreamHub module (a provider) on its own server, to plug into StreamHub by address:
# in PROVIDERS as `URL/query#KEY`, or on the settings page under "Your modules".
#
#   deploy/module/deploy-module.sh <provider> <user@host> [domain]
#
#   provider  rezka | kodik | miruro | lampa-ua | sweetfox | anikoto | cinejoy | huhu | anime | cloudstream | ru | vidup
#   domain    optional: a name pointed at the server; Caddy then serves it over HTTPS on 443
#             (ports 80 and 443 must be free). Without it the module answers on
#             http://<host>:<port> (the provider's own port).
#
# Ships the committed HEAD of providers/<provider>-provider to /opt/streamhub-<provider>.
# Its .env is made on the first run (PROVIDER_KEY and media-link secrets, random) and kept
# afterwards: add tokens there by hand (KODIK_TOKEN, TMDB_API_KEY, UA_PROXY_URL…) and run again.
set -euo pipefail
NAME="${1:?provider name}"
HOST="${2:?user@host}"
DOMAIN="${3:-}"
cd "$(dirname "$0")/../.."
SRC="providers/${NAME}-provider"
[ -d "$SRC" ] || { echo "no $SRC"; exit 1; }
PORT=$(sed -n 's/^ENV PORT=//p' "$SRC/Dockerfile" | head -1)
DIR="/opt/streamhub-${NAME}"
IP="${HOST#*@}"
PUBLIC="${DOMAIN:+https://$DOMAIN}"
PUBLIC="${PUBLIC:-http://$IP:$PORT}"
# The env var each provider builds its media links (/hls, /vs, /proxy) from.
case "$NAME" in
  rezka) PUBVAR=REZKA_PUBLIC_URL ;;
  miruro) PUBVAR=MIRURO_PUBLIC_URL ;;
  sweetfox) PUBVAR=SWEETFOX_PUBLIC_URL ;;
  anikoto) PUBVAR=ANIKOTO_PUBLIC_URL ;;
  cinejoy) PUBVAR=CINEJOY_PUBLIC_URL ;;
  huhu) PUBVAR=HUHU_PUBLIC_URL ;;
  cloudstream) PUBVAR=CLOUDSTREAM_PUBLIC_URL ;;
  ru) PUBVAR=RU_PUBLIC_URL ;;
  vidup) PUBVAR=VIDUP_PUBLIC_URL ;;
  *) PUBVAR="" ;;
esac
SECRETVAR=""
case "$NAME" in sweetfox|anikoto|cinejoy|huhu|cloudstream|ru|vidup) SECRETVAR="$(echo "$NAME" | tr a-z A-Z)_SECRET" ;; esac

ssh -o BatchMode=yes "$HOST" "command -v docker >/dev/null || { echo 'docker is not installed on $HOST'; exit 1; }; mkdir -p $DIR/app"
# providers/ is a submodule: the module comes from the commit the main repository points it at.
git -C providers archive --format=tar "$(git rev-parse HEAD:providers)" "${NAME}-provider" | ssh -o BatchMode=yes "$HOST" \
  "cd $DIR && rm -rf app && mkdir app && tar xf - --strip-components=1 -C app"

# compose + Caddyfile, rewritten on every run; .env only gets keys it lacks.
ssh -o BatchMode=yes "$HOST" "cd $DIR && cat > docker-compose.yml" <<EOF
services:
  module:
    build: ./app
    env_file: .env
    environment:
      - PORT=$PORT
${PUBVAR:+      - $PUBVAR=$PUBLIC}
      - NODE_ENV=production
    restart: unless-stopped
$( [ -z "$DOMAIN" ] && printf '    ports:\n      - "%s:%s"\n' "$PORT" "$PORT" || true )
$( ( [ -n "$DOMAIN" ] && cat <<CADDY
  caddy:
    image: caddy:2-alpine
    ports: ["80:80", "443:443"]
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy-data:/data
    restart: unless-stopped
volumes:
  caddy-data:
CADDY
) || true )
EOF
[ -n "$DOMAIN" ] && printf '%s {\n  reverse_proxy module:%s\n}\n' "$DOMAIN" "$PORT" | ssh -o BatchMode=yes "$HOST" "cat > $DIR/Caddyfile"

ssh -o BatchMode=yes "$HOST" "cd $DIR && touch .env && chmod 600 .env &&
  grep -q '^PROVIDER_KEY=' .env || echo PROVIDER_KEY=\$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n') >> .env
  ${SECRETVAR:+grep -q '^$SECRETVAR=' .env || echo $SECRETVAR=\$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n') >> .env}
  docker compose up -d --build --remove-orphans >/dev/null && docker compose ps --format '{{.Service}} {{.Status}}'"
KEY=$(ssh -o BatchMode=yes "$HOST" "sed -n 's/^PROVIDER_KEY=//p' $DIR/.env")
cat <<EOF

Module "$NAME" runs at $PUBLIC
  Settings page, "Your modules":  address $PUBLIC   key $KEY
  Or in PROVIDERS on the main server:  $PUBLIC/query#$KEY
  Tokens it may need go into $HOST:$DIR/.env (then run this again).
EOF
