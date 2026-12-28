#!/usr/bin/env bash
# Deploys the committed HEAD to the VPS (/opt/streamhub) and rebuilds the stack,
# the same way lampa-ua's stremio/deploy.sh does it.
# The VPS address is not stored in the repo:  STREAMHUB_VPS=root@<ip> deploy/deploy.sh
# /opt/streamhub/.env is created on the VPS by hand (see deploy/docker-compose.vps.yml).
#
# Only the services whose directory changed since the deployed REVISION are rebuilt and
# restarted: a restart cuts every stream that goes through that service (Traefik answers 404
# while it is down), and git archive gives every file a new mtime, so a plain
# `up --build` would rebuild and restart them all. A change to deploy/ or to anything outside
# core/, providers/ and adapters/ redeploys everything. ALL=1 forces that too.
set -euo pipefail
: "${STREAMHUB_VPS:?set STREAMHUB_VPS=user@host}"
cd "$(dirname "$0")/.."
DIR=/opt/streamhub
COMPOSE="docker compose -f deploy/docker-compose.vps.yml --env-file .env"
ssh -o BatchMode=yes "$STREAMHUB_VPS" "mkdir -p $DIR && test -f $DIR/.env"

prev=$(ssh -o BatchMode=yes "$STREAMHUB_VPS" "cat $DIR/REVISION 2>/dev/null || true")
services=""
if [ "${ALL:-0}" != 1 ] && [ -n "$prev" ] && git cat-file -e "$prev^{commit}" 2>/dev/null; then
  all=0
  for f in $(git diff --name-only "$prev" HEAD); do
    case "$f" in
      core/*) services="$services core";;
      providers/*/*|adapters/*/*) services="$services $(echo "$f" | cut -d/ -f2)";;
      deploy/deploy.sh|deploy/worker/*|*.md|package.json|package-lock.json|docker-compose.yml|docker-compose.dev.yml|docker-compose.prod.yml) ;;
      *) all=1;;
    esac
  done
  services=$(echo "$services" | tr ' ' '\n' | sort -u | tr '\n' ' ')
  [ $all = 1 ] && services=""
  [ $all = 0 ] && [ -z "$(echo "$services" | tr -d ' ')" ] && services="none"
fi

git archive --format=tar HEAD | ssh -o BatchMode=yes "$STREAMHUB_VPS" \
  "cd $DIR && find . -mindepth 1 -maxdepth 1 ! -name .env -exec rm -rf {} + && tar xf - && echo $(git rev-parse --short HEAD) > REVISION"

if [ "$services" = none ]; then
  echo "No service changed since $prev: nothing restarted"
elif [ -n "$services" ]; then
  # Directory names are the service names (providers/rezka-provider -> rezka-provider).
  known=$(ssh -o BatchMode=yes "$STREAMHUB_VPS" "cd $DIR && $COMPOSE config --services")
  pick=""
  for s in $services; do echo "$known" | grep -qx "$s" && pick="$pick $s"; done
  if [ -z "$(echo "$pick" | tr -d ' ')" ]; then
    echo "Changed directories are not services in the VPS stack: nothing restarted"
  else
    echo "Rebuilding:$pick"
    ssh -o BatchMode=yes "$STREAMHUB_VPS" "cd $DIR && $COMPOSE up -d --build --no-deps $pick && $COMPOSE ps"
  fi
else
  echo "Rebuilding everything"
  ssh -o BatchMode=yes "$STREAMHUB_VPS" "cd $DIR && $COMPOSE up -d --build --remove-orphans && $COMPOSE ps"
fi
echo "Deployed $(git rev-parse --short HEAD) to $DIR"
