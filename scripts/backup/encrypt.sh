#!/usr/bin/env bash
# Packs a dump directory with its manifest and table counts, then encrypts the
# archive for one age recipient. Only the encrypted file may leave the runner.
#
#   scripts/backup/encrypt.sh <dump-dir> <age-recipient> <output-file>
set -euo pipefail

work="$1"
recipient="$2"
output="$3"
umask 077

node scripts/backup/restore-check.mjs counts "$work/data.sql" > "$work/table-counts.json"

STAMP="$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
  MIGRATION_HEAD="$(cat "$work/migration-head.txt" 2> /dev/null || true)" \
  SUPABASE_CLI="$(supabase --version)" \
  node -e '
    const manifest = {
      created_at: process.env.STAMP,
      migration_head: process.env.MIGRATION_HEAD || null,
      commit: process.env.GITHUB_SHA || null,
      supabase_cli: process.env.SUPABASE_CLI,
      files: [
        "roles.sql", "schema.sql", "data.sql", "cron-jobs.sql", "auth-triggers.sql",
        "catalog-snapshot.json", "table-counts.json",
      ],
      restore: "docs/OPERATIONS.md",
    };
    process.stdout.write(JSON.stringify(manifest, null, 2) + "\n");
  ' > "$work/manifest.json"

tar -C "$work" -czf - manifest.json table-counts.json roles.sql schema.sql data.sql cron-jobs.sql \
    auth-triggers.sql catalog-snapshot.json \
  | age --encrypt --recipient "$recipient" --output "$output"
