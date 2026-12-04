#!/bin/bash
# Lance une vraie base PostgreSQL temporaire, y applique toutes les
# migrations, puis execute les tests de concurrence (supabase/tests/pg/).
# Usage : bash tool/test_db.sh   (aucune donnee de production touchee)
set -euo pipefail
cd "$(dirname "$0")/.."
PGBIN=$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)
[ -n "$PGBIN" ] || { echo "PostgreSQL introuvable (/usr/lib/postgresql/*/bin)"; exit 1; }
DIR=$(mktemp -d)
PORT=${PGPORT_TEST:-54329}
RUNAS=""
if [ "$(id -u)" = "0" ]; then
  id pgtest >/dev/null 2>&1 || useradd -M pgtest
  chown pgtest "$DIR"
  RUNAS="runuser -u pgtest --"
fi
$RUNAS "$PGBIN/initdb" -D "$DIR/data" -U postgres -A trust >/dev/null
$RUNAS "$PGBIN/pg_ctl" -D "$DIR/data" -o "-p $PORT -k $DIR -c listen_addresses=127.0.0.1" -l "$DIR/log" -w start >/dev/null
trap '$RUNAS "$PGBIN/pg_ctl" -D "$DIR/data" -m immediate stop >/dev/null 2>&1; rm -rf "$DIR"' EXIT
export PGTEST_URL="postgres://postgres@127.0.0.1:$PORT/postgres"
psql -q "$PGTEST_URL" -c "create role anon; create role authenticated; create role service_role;" >/dev/null
psql -q -v ON_ERROR_STOP=1 "$PGTEST_URL" -f supabase/tests/auth_stub.sql >/dev/null
for f in supabase/migrations/*.sql; do psql -q -v ON_ERROR_STOP=1 -v VERBOSITY=terse -c "set client_min_messages=warning" "$PGTEST_URL" -f "$f" >/dev/null; done
# Deuxieme passage : les migrations doivent etre rejouables.
for f in supabase/migrations/*.sql; do psql -q -v ON_ERROR_STOP=1 -v VERBOSITY=terse -c "set client_min_messages=warning" "$PGTEST_URL" -f "$f" >/dev/null; done
deno test -A supabase/tests/pg/
