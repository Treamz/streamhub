#!/bin/sh
# Rolls one service onto a new container without cutting its traffic.
#
# `docker compose up` replaces the container, and Traefik answers 404 until the new one is
# serving. Instead the new container is started beside the old one, and the Traefik labels
# move to it only after it answers /health; the old one is stopped a little later, so
# connections already open on it finish.
#
# Run on the VPS, from /opt/streamhub:  deploy/roll.sh <service>
set -eu
SVC="$1"
COMPOSE="docker compose -f deploy/docker-compose.vps.yml --env-file .env"
PROJECT=$($COMPOSE config --format json | python3 -c 'import sys,json; print(json.load(sys.stdin)["name"])')
# `config --format json` gives labels as a dict, not a list, so the value is the dict's.
PORT=$($COMPOSE config --format json | python3 -c '
import sys, json
svc = json.load(sys.stdin)["services"][sys.argv[1]]
labels = svc.get("labels", {})
ports = [v for k, v in labels.items() if k.endswith("loadbalancer.server.port")]
print(ports[0] if ports else "")
' "$SVC")
[ -n "$PORT" ] || { echo "roll: $SVC publishes no port, falling back"; $COMPOSE up -d --no-deps "$SVC"; exit 0; }

CUR=$($COMPOSE ps -q "$SVC" | head -1)
SLOT=blue
[ -n "$CUR" ] && echo "$($COMPOSE ps --format '{{.Name}}' "$SVC")" | grep -q -- '-green' && SLOT=green
NEXT=blue; [ "$SLOT" = blue ] && NEXT=green

echo "roll: $SVC $SLOT -> $NEXT (port $PORT)"
# The shipped tree is unpacked from git archive, so every file has a fresh mtime and Docker
# would rebuild from the first COPY. Restoring the committed timestamps keeps unchanged
# layers cached, so only a service whose files really changed is rebuilt.
git restore-mtime --quiet 2>/dev/null || true
$COMPOSE build "$SVC" >/dev/null
$COMPOSE up -d --no-deps --scale "$SVC"=2 --no-recreate "$SVC" >/dev/null

# The container compose just added is the one not running a moment ago.
NEW=""
for i in $($COMPOSE ps -q "$SVC"); do [ "$i" = "$CUR" ] || NEW="$i"; done
[ -n "$NEW" ] || { echo "roll: no new container"; exit 1; }
docker rename "$NEW" "${PROJECT}-${SVC}-${NEXT}" >/dev/null 2>&1 || true
NEW=$(docker ps -aqf "name=${PROJECT}-${SVC}-${NEXT}")

ok=0
for i in $(seq 1 30); do
  sleep 2
  if docker run --rm --network "container:$NEW" curlimages/curl:latest -sf -m 3 "localhost:$PORT/health" >/dev/null 2>&1; then ok=1; break; fi
done
if [ "$ok" != 1 ]; then
  echo "roll: $SVC did not answer /health, keeping the old container"
  docker rm -f "$NEW" >/dev/null
  exit 1
fi

# Move the router to the new container. A label change is read by Traefik only on start, so
# the new one is recreated once, already healthy, and the old one loses its router first.
if [ -n "$CUR" ]; then
  docker inspect "$CUR" --format '{{json .Config.Labels}}' | python3 -c '
import sys, json, subprocess
labels = json.load(sys.stdin)
drop = [k for k in labels if k.startswith("traefik.")]
subprocess.run(["docker", "container", "update", "--label-rm", ",".join(drop), sys.argv[1]], check=False)
' "$CUR" >/dev/null 2>&1 || true
fi
docker restart "$NEW" >/dev/null
for i in $(seq 1 30); do
  sleep 2
  docker run --rm --network "container:$NEW" curlimages/curl:latest -sf -m 3 "localhost:$PORT/health" >/dev/null 2>&1 && break
done

# Let connections opened on the old container finish, then remove it.
if [ -n "$CUR" ]; then
  sleep 15
  docker rm -f "$CUR" >/dev/null 2>&1 || true
fi
echo "roll: $SVC now on $NEXT"
