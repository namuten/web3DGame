#!/usr/bin/env bash
# server/src/surface 를 client/src/surface, admin/src/surface 로 그대로 복사한다. (복사본은 직접 고치지 않는다)
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC="$ROOT/server/src/surface"
for app in client admin; do
  DST="$ROOT/$app/src/surface"
  rm -rf "$DST"
  mkdir -p "$DST"
  cp "$SRC"/*.ts "$DST"/
  echo "synced $(ls "$DST" | wc -l | tr -d ' ') files -> $app/src/surface"
done
