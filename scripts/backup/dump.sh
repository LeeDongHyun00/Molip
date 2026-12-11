#!/usr/bin/env bash
# Dumps roles, schema, and data the way Supabase documents for moving a
# project, plus the migration head the dump was taken at and what a restore
# has to recreate or check separately: pg_cron jobs, auth triggers, and a
# catalog snapshot that restore-check.mjs verify compares the restore with.
#
#   scripts/backup/dump.sh <database-url> <output-dir>
#
# The production run and the pull request rehearsal both call this, so the
# rehearsal exercises the same commands that back up production.
set -euo pipefail

db_url="$1"
out="$2"
# Callers may run this from another directory, so the shared catalog query is
# found next to this script rather than from the working directory. CDPATH is
# cleared because cd prints the directory it finds through CDPATH, and that
# output would end up in the path.
script_dir="$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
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
# Triggers on auth tables, such as the one that creates a profile for each new
# user, live in the auth schema, which the dump leaves out too. With an empty
# search_path, pg_get_triggerdef schema-qualifies the trigger function, so the
# statement works whatever search_path the restoring session has.
psql --no-psqlrc -At --quiet --variable ON_ERROR_STOP=1 --dbname "$db_url" \
  -c "set search_path = ''" \
  -c "select regexp_replace(pg_get_triggerdef(t.oid), '^CREATE TRIGGER ', 'CREATE OR REPLACE TRIGGER ') || ';'
        from pg_trigger t join pg_class c on c.oid = t.tgrelid
       where c.relnamespace = 'auth'::regnamespace and not t.tgisinternal
       order by c.relname, t.tgname" \
  > "$out/auth-triggers.sql"
# restore-check.mjs verify runs the same file with the same flags on the
# restored database, so both snapshots come from one definition.
psql --no-psqlrc -At --quiet --variable ON_ERROR_STOP=1 --dbname "$db_url" \
  --file "$script_dir/catalog-snapshot.sql" \
  > "$out/catalog-snapshot.json"

wc -c "$out"/*.sql
