#!/usr/bin/env bash
# CloudStream repositories of the VPS's cloudstream-provider (its admin routes, reached inside
# the container: they are not published).
#
#   STREAMHUB_VPS=root@<ip> deploy/cloudstream-repo.sh status
#   STREAMHUB_VPS=root@<ip> deploy/cloudstream-repo.sh add <repo.json URL>
#   STREAMHUB_VPS=root@<ip> deploy/cloudstream-repo.sh remove <repo.json URL>
#   STREAMHUB_VPS=root@<ip> deploy/cloudstream-repo.sh refresh
#   STREAMHUB_VPS=root@<ip> deploy/cloudstream-repo.sh probe <source id> <imdb> [season episode]
#     (one source and title: raw links, headers and a fetch of each, from the provider)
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
  probe)
    [[ "$URL" =~ ^[a-z0-9-]+$ && "${3:-}" =~ ^tt[0-9]+$ ]] || { echo "probe <source id> <imdb> [season episode]"; exit 1; }
    if [ -n "${4:-}" ]; then BODY="{\\\"source\\\":\\\"$URL\\\",\\\"imdb\\\":\\\"$3\\\",\\\"type\\\":\\\"series\\\",\\\"season\\\":$((${4})),\\\"episode\\\":$((${5:-1}))}"
    else BODY="{\\\"source\\\":\\\"$URL\\\",\\\"imdb\\\":\\\"$3\\\",\\\"type\\\":\\\"movie\\\"}"; fi
    REQ="-s -m 60 -X POST localhost:5600/admin/probe -H 'Content-Type: application/json' -d \"$BODY\""; URL="" ;;
  *) echo "status | add <url> | remove <url> | refresh | probe <source> <imdb> [s e]"; exit 1 ;;
esac
case "$URL" in *\'*|*\"*|*' '*) echo "bad url"; exit 1;; esac
ssh -o BatchMode=yes "$STREAMHUB_VPS" "cd /opt/streamhub && K=\$(sed -n 's/^CLOUDSTREAM_ADMIN_KEY=//p' .env) && C=\$(docker compose -f deploy/docker-compose.vps.yml --env-file .env ps -q cloudstream-provider) && docker run --rm --network container:\$C curlimages/curl:latest $REQ -H \"Authorization: Bearer \$K\"" | python3 -m json.tool
