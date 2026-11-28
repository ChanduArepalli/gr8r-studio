#!/bin/sh
# Restore a backup into the running stack (DESTRUCTIVE: replaces the current database).
#   ./deploy/backup/restore.sh data/backups/gr8r-20261127T020000Z.dump
set -eu
FILE="${1:?usage: restore.sh <path-to-.dump>}"
[ -f "$FILE" ] || { echo "no such file: $FILE"; exit 1; }
if [ -f "$FILE.sha256" ]; then (cd "$(dirname "$FILE")" && sha256sum -c "$(basename "$FILE").sha256"); fi
printf "This replaces the current database with %s. Type RESTORE to continue: " "$FILE"; read -r ok
[ "$ok" = "RESTORE" ] || { echo "aborted"; exit 1; }
docker compose stop api worker
docker compose exec -T db sh -c 'dropdb -U "$POSTGRES_USER" --if-exists --force "$POSTGRES_DB" && createdb -U "$POSTGRES_USER" "$POSTGRES_DB"'
docker compose exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --exit-on-error' < "$FILE"
docker compose up -d migrate api worker
echo "restored $FILE"
