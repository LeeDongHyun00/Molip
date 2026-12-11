-- Empties the default privileges postgres has in public while a backup's
-- schema.sql loads. restore-drill.sh and the manual restore in
-- docs/OPERATIONS.md run it right before schema.sql, in the same transaction.
--
-- pg_dump writes an object's privileges only as the difference from
-- PostgreSQL's built-in default, which for tables and sequences is the owner
-- alone. A table a migration revoked from anon therefore comes out with GRANTs
-- to the other roles and no REVOKE for anon. A new Supabase project grants
-- anon, authenticated and service_role everything on what postgres creates in
-- public, so the dump loaded as is would give anon back what the migration
-- took away. With these defaults empty, every object starts from the built-in
-- default and the dump's own GRANTs decide. The ALTER DEFAULT PRIVILEGES
-- statements at the end of schema.sql then put back the defaults as they were
-- at backup time, and restore-check.mjs verify compares both with the dump.
alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated, service_role;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated, service_role;
alter default privileges for role postgres in schema public revoke all on functions from anon, authenticated, service_role;
