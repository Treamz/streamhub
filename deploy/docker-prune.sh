#!/bin/sh
# Keep Docker's build cache from filling the disk.
#
# A build keeps the previous npm-install layer. Left alone, that cache grew to
# 36 GB here. Images used by a running container are never removed, and base
# images (node, postgres) are kept too: `image prune -a` is not used, because
# it forces the next build to download them again.
set -eu
used=$(df -P / | awk 'NR==2 { gsub(/%/, "", $5); print $5 }')
# Newest 4 GB of unused cache stays, so the next build of an unchanged layer is fast.
docker builder prune -af --keep-storage 4GB >/dev/null 2>&1 || true
docker image prune -f >/dev/null 2>&1 || true
if [ "$used" -ge 80 ]; then
  docker builder prune -af >/dev/null 2>&1 || true
  logger -t docker-prune "disk at ${used}%: unused build cache removed"
fi
