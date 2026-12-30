#!/usr/bin/env bash
# Daily backup of the database and the pictures, safe while the site is running.
# Every day gets its own folder. A picture that did not change since the last backup
# takes no extra space (hard link). The newest 14 days are kept.
#
# crontab -e:
#   27 3 * * * $HOME/indieshelf/scripts/backup.sh >> $HOME/indieshelf-backups/backup.log 2>&1
set -euo pipefail

CONTAINER="${CONTAINER:-indieshelf}"
DEST="${DEST:-$HOME/indieshelf-backups}"
KEEP=14
DAY="$(date +%F_%H%M%S)"
NEW="$DEST/.unfinished"

mkdir -p "$DEST"
rm -rf "$NEW"
LAST="$(find "$DEST" -mindepth 1 -maxdepth 1 -type d -name '20*' | sort | tail -n 1)"
mkdir "$NEW"

# The database, through SQLite's own backup, so it is never caught halfway a change.
docker exec "$CONTAINER" node -e '
  const db = require("better-sqlite3")("/data/indieshelf.db", { readonly: true });
  db.backup("/data/snapshot.db").then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });'
docker cp -q "$CONTAINER:/data/snapshot.db" "$NEW/indieshelf.db"
docker exec "$CONTAINER" rm -f /data/snapshot.db

# The pictures. A file never changes once it has a name, so only new ones are copied.
if [ -n "$LAST" ]; then cp -al "$LAST/pictures" "$NEW/pictures"; else mkdir "$NEW/pictures"; fi
docker exec "$CONTAINER" tar -C /data/pictures -cf - . | tar -C "$NEW/pictures" --skip-old-files --no-same-owner -xf -
# Pictures that were deleted on the site do not belong in today's backup.
LC_ALL=C comm -13 <(docker exec "$CONTAINER" ls /data/pictures | LC_ALL=C sort) <(ls "$NEW/pictures" | LC_ALL=C sort) | while IFS= read -r file; do rm -f -- "$NEW/pictures/$file"; done

mv "$NEW" "$DEST/$DAY" # only a finished backup gets a date
find "$DEST" -mindepth 1 -maxdepth 1 -type d -name '20*' | sort | head -n "-$KEEP" | xargs -r rm -rf --
echo "$DAY backup ok, $(ls "$DEST/$DAY/pictures" | wc -l) picture files"
