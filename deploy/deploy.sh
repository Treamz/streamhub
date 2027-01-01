#!/usr/bin/env bash
# Deploys the committed HEAD to the VPS (/opt/streamhub) and rebuilds the stack,
# the same way lampa-ua's stremio/deploy.sh does it.
# The VPS address is not stored in the repo:  STREAMHUB_VPS=root@<ip> deploy/deploy.sh
# /opt/streamhub/.env is created on the VPS by hand (see deploy/docker-compose.vps.yml).
#
# Only the services whose directory changed since the deployed REVISION are rebuilt, and each
# one is rolled onto its new container (deploy/roll.sh) instead of restarted in place: the new
# container starts beside the old one and takes the traffic only after it answers /health, so
# an open stream is not cut. git archive gives every file a new mtime, so a plain
# `up --build` would rebuild and restart them all. A change to deploy/ or to anything outside
# core/, providers/ and adapters/ redeploys everything. ALL=1 forces that too.
#
# providers/ is the private submodule Treamz/streamhub-providers: what ships is the commit the
# main repository's HEAD points it at, archived from the local checkout (the VPS needs no
# access to the private repository). The submodule must be checked out at that commit, and
# that commit pushed, so nobody deploys provider code that exists only here.
set -euo pipefail
: "${STREAMHUB_VPS:?set STREAMHUB_VPS=user@host}"
cd "$(dirname "$0")/.."
DIR=/opt/streamhub
COMPOSE="docker compose -f deploy/docker-compose.vps.yml --env-file .env"
ssh -o BatchMode=yes "$STREAMHUB_VPS" "mkdir -p $DIR && test -f $DIR/.env"

PROV=$(git rev-parse HEAD:providers)
[ "$(git -C providers rev-parse HEAD 2>/dev/null)" = "$PROV" ] || {
  echo "providers/ is not checked out at $PROV (the commit HEAD points it at): git submodule update, or commit the new pointer"; exit 1; }
# Untracked files (a provider being written) are not shipped anyway: only changed tracked ones stop it.
[ -z "$(git -C providers status --porcelain --untracked-files=no)" ] || { echo "providers/ has uncommitted changes"; exit 1; }
git -C providers fetch -q origin 2>/dev/null || true
git -C providers branch -r --contains "$PROV" | grep -q . || { echo "providers commit $PROV is not pushed"; exit 1; }

prev=$(ssh -o BatchMode=yes "$STREAMHUB_VPS" "cat $DIR/REVISION 2>/dev/null || true")
services=""
if [ "${ALL:-0}" != 1 ] && [ -n "$prev" ] && git cat-file -e "$prev^{commit}" 2>/dev/null; then
  all=0
  for f in $(git diff --name-only "$prev" HEAD); do
    case "$f" in
      providers)
        # The submodule moved: the providers whose directory changed between the two commits.
        # A deploy from before the split has a plain directory there: everything, once.
        # (mode 160000 = a submodule pointer; its commit lives in providers/, not here).
        set -- $(git ls-tree "$prev" providers); oldmode=${1:-}; old=${3:-}
        if [ "$oldmode" = 160000 ] && git -C providers cat-file -e "$old^{commit}" 2>/dev/null; then
          for g in $(git -C providers diff --name-only "$old" "$PROV"); do
            case "$g" in */*) services="$services $(echo "$g" | cut -d/ -f1)";; esac
          done
        else
          all=1
        fi;;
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
git -C providers archive --format=tar --prefix=providers/ "$PROV" | ssh -o BatchMode=yes "$STREAMHUB_VPS" "cd $DIR && tar xf -"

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
    for s in $pick; do ssh -o BatchMode=yes "$STREAMHUB_VPS" "cd $DIR && sh deploy/roll.sh $s"; done
    ssh -o BatchMode=yes "$STREAMHUB_VPS" "cd $DIR && $COMPOSE ps"
  fi
else
  echo "Rebuilding everything"
  ssh -o BatchMode=yes "$STREAMHUB_VPS" "cd $DIR && git restore-mtime --quiet 2>/dev/null || true && $COMPOSE build && $COMPOSE up -d --remove-orphans && $COMPOSE ps"
fi
# The build cache is what filled the disk (old npm-install layers). Cap it; do not
# prune images a container is using, or the base images the next build needs.
ssh -o BatchMode=yes "$STREAMHUB_VPS" "sh /usr/local/sbin/docker-prune" || true
echo "Deployed $(git rev-parse --short HEAD) to $DIR"
