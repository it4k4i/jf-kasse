#!/usr/bin/env bash
# Startet eine Wegwerf-PostgreSQL-Instanz (oder nutzt $DATABASE_URL),
# spielt Supabase-Stub + Schema ein und führt die Sicherheitstests aus.
set -euo pipefail
cd "$(dirname "$0")/../.."

run() {
  psql "$1" -v ON_ERROR_STOP=1 -q -f tests/sql/supabase_stub.sql
  psql "$1" -v ON_ERROR_STOP=1 -q -f supabase/schema.sql
  psql "$1" -v ON_ERROR_STOP=1 -q -f supabase/schema.sql   # idempotent?
  psql "$1" -v ON_ERROR_STOP=1 -q -f tests/sql/test_security.sql
  psql "$1" -v ON_ERROR_STOP=1 -q -f tests/sql/test_report.sql
  psql "$1" -v ON_ERROR_STOP=1 -q -f tests/sql/test_events.sql
  psql "$1" -v ON_ERROR_STOP=1 -q -f tests/sql/test_admin.sql
  psql "$1" -v ON_ERROR_STOP=1 -q -f tests/sql/test_categories.sql
  psql "$1" -v ON_ERROR_STOP=1 -q -f tests/sql/test_newline.sql
  # Startdaten müssen gültig und wiederholbar sein (wird zurückgerollt)
  psql "$1" -v ON_ERROR_STOP=1 -q -f tests/sql/test_seed.sql
}

if [[ -n "${DATABASE_URL:-}" ]]; then
  run "$DATABASE_URL"
  exit 0
fi

PGBIN="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)"
DIR="$(mktemp -d)"
chmod 755 "$DIR"
cleanup() { su postgres -c "$PGBIN/pg_ctl -D $DIR/data stop -m immediate" >/dev/null 2>&1 || true; rm -rf "$DIR"; }
trap cleanup EXIT
chown postgres "$DIR"
su postgres -c "$PGBIN/initdb -D $DIR/data -A trust -U postgres" >/dev/null
su postgres -c "$PGBIN/pg_ctl -D $DIR/data -o '-k $DIR -p 54329 -c listen_addresses=' -l $DIR/log -w start" >/dev/null
run "host=$DIR port=54329 user=postgres dbname=postgres"
