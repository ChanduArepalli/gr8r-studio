#!/bin/sh
set -e
# Migrations are normally run once by the dedicated `migrate` service (RUN_MIGRATIONS=false on api replicas).
# Running them here too is safe: the runner serializes with a Postgres advisory lock.
if [ "${RUN_MIGRATIONS:-true}" = "true" ]; then
  node dist-scripts/migrate.mjs
fi
if [ "${SEED_DEMO:-false}" = "true" ]; then
  node dist-scripts/seed.mjs
fi
exec "$@"
