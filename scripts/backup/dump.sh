#!/usr/bin/env bash
# Dumps roles, schema, and data the way Supabase documents for moving a
# project, plus the migration head the dump was taken at.
#
#   scripts/backup/dump.sh <database-url> <output-dir>
#
# The production run and the pull request rehearsal both call this, so the
# rehearsal exercises the same commands that back up production.
set -euo pipefail

db_url="$1"
out="$2"
umask 077
mkdir -p "$out"

supabase db dump --db-url "$db_url" --role-only -f "$out/roles.sql"
supabase db dump --db-url "$db_url" -f "$out/schema.sql"
supabase db dump --db-url "$db_url" --data-only --use-copy -f "$out/data.sql"
psql --no-psqlrc -At --dbname "$db_url" \
  -c 'select max(version) from supabase_migrations.schema_migrations' \
  > "$out/migration-head.txt"
# pg_cron jobs live in the cron schema, which the dump leaves out. Keeping them
# as re-runnable statements lets a restore schedule the same cleanup jobs.
psql --no-psqlrc -At --dbname "$db_url" \
  -c "select format('select cron.schedule(%L, %L, %L);', jobname, schedule, command)
        from cron.job order by jobname" \
  > "$out/cron-jobs.sql"

wc -c "$out"/*.sql
