#!/usr/bin/env bash
# Deploys the committed HEAD to the VPS (/opt/streamhub) and rebuilds the stack,
# the same way lampa-ua's stremio/deploy.sh does it.
# The VPS address is not stored in the repo:  STREAMHUB_VPS=root@<ip> deploy/deploy.sh
# /opt/streamhub/.env is created on the VPS by hand (see deploy/docker-compose.vps.yml).
set -euo pipefail
: "${STREAMHUB_VPS:?set STREAMHUB_VPS=user@host}"
cd "$(dirname "$0")/.."
DIR=/opt/streamhub
ssh -o BatchMode=yes "$STREAMHUB_VPS" "mkdir -p $DIR && test -f $DIR/.env"
git archive --format=tar HEAD | ssh -o BatchMode=yes "$STREAMHUB_VPS" \
  "cd $DIR && find . -mindepth 1 -maxdepth 1 ! -name .env -exec rm -rf {} + && tar xf - && echo $(git rev-parse --short HEAD) > REVISION"
ssh -o BatchMode=yes "$STREAMHUB_VPS" "cd $DIR && docker compose -f deploy/docker-compose.vps.yml --env-file .env up -d --build --remove-orphans && docker compose -f deploy/docker-compose.vps.yml --env-file .env ps"
echo "Deployed $(git rev-parse --short HEAD) to $DIR"
