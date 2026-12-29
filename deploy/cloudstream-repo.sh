#!/usr/bin/env bash
# CloudStream repositories of the VPS's cloudstream-provider (its admin routes, reached inside
# the container: they are not published).
#
#   STREAMHUB_VPS=root@<ip> deploy/cloudstream-repo.sh status
#   STREAMHUB_VPS=root@<ip> deploy/cloudstream-repo.sh add <repo.json URL>
#   STREAMHUB_VPS=root@<ip> deploy/cloudstream-repo.sh remove <repo.json URL>
#   STREAMHUB_VPS=root@<ip> deploy/cloudstream-repo.sh refresh
#
# A repository's plugins are code that runs on the server: add only ones you trust. Repositories
# in CLOUDSTREAM_REPOS (.env) are always there; the ones added here live in the provider's volume.
set -euo pipefail
: "${STREAMHUB_VPS:?set STREAMHUB_VPS=root@<ip>}"
CMD="${1:-status}"
URL="${2:-}"
case "$CMD" in
  status) REQ="-s localhost:5600/admin/status" ;;
  add) [ -n "$URL" ] || { echo "url?"; exit 1; }; REQ="-s -X POST localhost:5600/admin/repos -H 'Content-Type: application/json' -d '{\"url\":\"$URL\"}'" ;;
  remove) [ -n "$URL" ] || { echo "url?"; exit 1; }; REQ="-s -X DELETE 'localhost:5600/admin/repos?url=$(python3 -c 'import sys,urllib.parse;print(urllib.parse.quote(sys.argv[1],safe=""))' "$URL")'" ;;
  refresh) REQ="-s -X POST localhost:5600/admin/refresh" ;;
  *) echo "status | add <url> | remove <url> | refresh"; exit 1 ;;
esac
case "$URL" in *\'*|*\"*|*' '*) echo "bad url"; exit 1;; esac
ssh -o BatchMode=yes "$STREAMHUB_VPS" "cd /opt/streamhub && K=\$(sed -n 's/^CLOUDSTREAM_ADMIN_KEY=//p' .env) && C=\$(docker compose -f deploy/docker-compose.vps.yml --env-file .env ps -q cloudstream-provider) && docker run --rm --network container:\$C curlimages/curl:latest $REQ -H \"Authorization: Bearer \$K\"" | python3 -m json.tool
