#!/usr/bin/env bash
# Restores a dump directory into an empty local Supabase, the way a disaster
# restore into a new project would, then checks that row counts, auth
# triggers, API role privileges and pg_cron jobs match the dump.
#
#   scripts/backup/restore-drill.sh <dump-dir>
#
# Run from the repository root. The caller stops the drill stack afterwards:
#   supabase stop --workdir "$RUNNER_TEMP/restore-drill" --no-backup
set -euo pipefail

work="$1"
drill="${RUNNER_TEMP:?RUNNER_TEMP must point at a scratch directory}/restore-drill"
local_db="postgresql://postgres:postgres@127.0.0.1:54322/postgres"

# A backup without these files cannot show that its triggers, privileges and
# cron jobs came back, so it fails here instead of after the slow stack start.
for name in auth-triggers.sql cron-jobs.sql catalog-snapshot.json; do
  if [[ ! -f "$work/$name" ]]; then
    echo "::error::The backup has no $name; it predates the restore fidelity checks."
    exit 1
  fi
done
# The two SQL files are empty for a database without auth triggers or cron
# jobs, and verify judges that. The snapshot is one line of JSON in every
# backup, so an empty one means the dump broke.
if [[ ! -s "$work/catalog-snapshot.json" ]]; then
  echo "::error::The backup's catalog-snapshot.json is empty."
  exit 1
fi

# An empty project directory: no migrations and no seed, like the new project a
# disaster restore would target. [functions.api] in the config expects its
# directory even though edge-runtime is excluded; it holds code only.
rm -rf "$drill"
mkdir -p "$drill/supabase"
cp supabase/config.toml "$drill/supabase/config.toml"
cp -R supabase/functions "$drill/supabase/functions"
: > "$drill/supabase/seed.sql"
supabase start --workdir "$drill" \
  --exclude edge-runtime,logflare,mailpit,postgres-meta,realtime,studio,supavisor,vector

# Molip keeps its data in auth and public. Supabase-managed schemas such as
# storage belong to service roles the postgres role cannot write, so they are
# left out, and the filter fails if any of them ever holds rows.
node scripts/backup/restore-check.mjs filter "$work/data.sql" "$work/data.app.sql" auth,public

# The new project's default privileges would widen what migrations revoked,
# because pg_dump writes grants only as differences from PostgreSQL's defaults;
# clear-default-privileges.sql explains. Auth triggers and cron jobs, which the
# schema dump leaves out, are created after the data and back in origin mode,
# as in any normal session: pg_cron's job table has a trigger replica mode skips.
errors="$(mktemp)"
if ! psql --no-psqlrc --quiet \
  --single-transaction \
  --variable ON_ERROR_STOP=1 \
  --file "$work/roles.sql" \
  --file scripts/backup/clear-default-privileges.sql \
  --file "$work/schema.sql" \
  --command 'SET session_replication_role = replica' \
  --file "$work/data.app.sql" \
  --command 'SET session_replication_role = origin' \
  --file "$work/auth-triggers.sql" \
  --file "$work/cron-jobs.sql" \
  --dbname "$local_db" \
  > /dev/null 2> "$errors"
then
  # DETAIL lines quote row values, so only ERROR lines are shown, with quoted
  # values masked. pg_cron names a rejected schedule without quotes, so that
  # is masked too.
  echo "::error::The backup did not restore into an empty database."
  { grep -E 'ERROR:' "$errors" || true; } | head -5 \
    | sed -E "s/\"[^\"]*\"/\"…\"/g; s/'[^']*'/'…'/g; s/\([^)]*\)=\([^)]*\)/(…)=(…)/g; s/(invalid schedule: ).*/\1…/"
  rm -f "$errors"
  exit 1
fi
rm -f "$errors"

node scripts/backup/restore-check.mjs verify "$work/data.app.sql" "$local_db" "$work/catalog-snapshot.json"
