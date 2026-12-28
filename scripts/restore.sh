#!/usr/bin/env bash
# Puts a backup back. Everything on the site now is replaced by it.
#   scripts/restore.sh ~/indieshelf-backups/2027-01-31_032701
set -euo pipefail
cd "$(dirname "$0")/.."

FROM="$(realpath "${1:?Say which backup: scripts/restore.sh <folder>}")"
[ -f "$FROM/indieshelf.db" ] && [ -d "$FROM/pictures" ] || { echo "$FROM is not a backup"; exit 1; }
read -rp "Replace everything on the site with $(basename "$FROM")? Type yes: " answer
[ "$answer" = yes ] || exit 1

docker compose stop indieshelf
docker compose run --rm --no-deps -T --user root -v "$FROM:/backup:ro" indieshelf sh -c '
  rm -rf /data/* && cp /backup/indieshelf.db /data/ && cp -r /backup/pictures /data/ && chown -R node:node /data'
docker compose up -d indieshelf
