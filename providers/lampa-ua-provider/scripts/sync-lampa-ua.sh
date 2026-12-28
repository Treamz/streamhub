#!/bin/sh
# Copies the lampa-ua engine (online.js + stremio server) into vendor/.
# The provider runs that code as is, so lampa-ua stays the one place it is edited.
# Usage: scripts/sync-lampa-ua.sh [path-to-lampa-ua]   (default ../../../lampa-ua)
set -eu
HERE=$(cd "$(dirname "$0")/.." && pwd)
SRC=${1:-$HERE/../../../lampa-ua}
SRC=$(cd "$SRC" && pwd)
mkdir -p "$HERE/vendor/stremio"
cp "$SRC/online.js" "$HERE/vendor/online.js"
for f in server.js egress.js animeon-catalog.js; do cp "$SRC/stremio/$f" "$HERE/vendor/stremio/$f"; done
{
  echo "source: lampa-ua"
  echo "commit: $(git -C "$SRC" rev-parse --short HEAD 2>/dev/null || echo unknown)"
  if [ -n "$(git -C "$SRC" status --porcelain -- online.js stremio 2>/dev/null)" ]; then echo "dirty: yes"; fi
  echo "synced: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
} > "$HERE/vendor/VERSION"
cat "$HERE/vendor/VERSION"
