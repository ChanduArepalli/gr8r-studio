#!/bin/sh
# Nightly logical backup: pg_dump (custom format, compressed) into /backups (a VM folder),
# keeping BACKUP_KEEP_DAYS days. Restore with deploy/backup/restore.sh.
set -eu
HOUR="${BACKUP_HOUR:-2}"
KEEP="${BACKUP_KEEP_DAYS:-14}"
echo "[backup] scheduler started: daily at ${HOUR}:00 UTC, keeping ${KEEP} days"

run() {
  ts=$(date -u +%Y%m%dT%H%M%SZ)
  out="/backups/gr8r-${ts}.dump"
  if pg_dump --format=custom --compress=9 --no-owner --file="${out}.partial"; then
    mv "${out}.partial" "${out}"
    sha256sum "${out}" > "${out}.sha256"
    echo "[backup] ok ${out} ($(du -h "${out}" | cut -f1))"
    find /backups -name 'gr8r-*.dump*' -mtime +"${KEEP}" -delete
  else
    rm -f "${out}.partial"
    echo "[backup] FAILED" >&2
  fi
}

[ "${1:-}" = "now" ] && { run; exit 0; }
while true; do
  now_h=$(date -u +%H | sed 's/^0//'); now_m=$(date -u +%M | sed 's/^0//')
  wait=$(( ((HOUR - ${now_h:-0} + 24) % 24) * 3600 - ${now_m:-0} * 60 ))
  [ "$wait" -le 0 ] && wait=$((wait + 86400))
  sleep "$wait"
  run
done
