-- Catalog facts a restore must reproduce, printed as one line of JSON.
--
-- dump.sh runs this file against the source database and keeps the result in
-- the backup as catalog-snapshot.json. restore-check.mjs verify runs the same
-- file, with the same psql flags, against the restored database and compares
-- the two, so both snapshots come from one definition and any difference is a
-- difference between the databases, not between two queries. Raise 'version'
-- here and in parseCatalogSnapshot together whenever the output shape or what
-- is compared changes, so an older backup's snapshot is never read under the
-- new rules.
--
-- The schema and data dumps leave out auth triggers, pg_cron jobs, and the
-- privileges pg_dump only writes as differences from PostgreSQL's defaults,
-- which is where a restore can quietly lose or widen something. Only the API
-- roles are compared because Supabase-managed roles differ between a hosted
-- project and a local stack. Cron commands are kept as SHA-256 hashes, which is
-- enough to notice a change. An empty search_path makes every name, and the
-- functions inside trigger definitions, come out schema-qualified on both sides.
set search_path = '';
with grantees(oid, name) as (
    select 0::oid, 'PUBLIC'
    union all
    select oid, rolname from pg_catalog.pg_roles
     where rolname in ('anon', 'authenticated', 'service_role')
), objects(name, acl) as (
    select case c.relkind when 'S' then 'sequence ' when 'v' then 'view '
                          when 'm' then 'materialized view ' when 'f' then 'foreign table '
                          else 'table ' end || c.oid::pg_catalog.regclass::text,
           coalesce(c.relacl, pg_catalog.acldefault(case c.relkind when 'S' then 's' else 'r' end::"char", c.relowner))
      from pg_catalog.pg_class c
     where c.relnamespace = 'public'::pg_catalog.regnamespace
       and c.relkind in ('r', 'p', 'v', 'm', 'f', 'S')
    union all
    select case p.prokind when 'p' then 'procedure ' else 'function ' end || p.oid::pg_catalog.regprocedure::text,
           coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))
      from pg_catalog.pg_proc p
     where p.pronamespace = 'public'::pg_catalog.regnamespace
    union all
    select 'default privileges of ' || r.rolname || ' on '
           || case d.defaclobjtype when 'r' then 'tables' when 'S' then 'sequences'
                                   when 'f' then 'functions' when 'T' then 'types'
                                   else 'schemas' end,
           d.defaclacl
      from pg_catalog.pg_default_acl d
      join pg_catalog.pg_roles r on r.oid = d.defaclrole
     where d.defaclnamespace = 'public'::pg_catalog.regnamespace
       and r.rolname = 'postgres'
), grants as (
    -- A privilege granted by two grantors explodes into two rows; distinct
    -- keeps each list a set, so equal privileges always compare equal.
    select o.name as object, g.name as grantee,
           pg_catalog.jsonb_agg(distinct p.privilege order by p.privilege) as privileges
      from objects o
     cross join lateral pg_catalog.aclexplode(o.acl) a
     cross join lateral (select a.privilege_type
                                || case when a.is_grantable then ' WITH GRANT OPTION' else '' end) p(privilege)
      join grantees g on g.oid = a.grantee
     group by o.name, g.name
)
select pg_catalog.jsonb_build_object(
    'version', 1,
    'auth_triggers', coalesce((
        select pg_catalog.jsonb_object_agg(t.tgrelid::pg_catalog.regclass::text || ' ' || t.tgname,
                                           pg_catalog.pg_get_triggerdef(t.oid))
          from pg_catalog.pg_trigger t
          join pg_catalog.pg_class c on c.oid = t.tgrelid
         where c.relnamespace = 'auth'::pg_catalog.regnamespace and not t.tgisinternal), '{}'),
    'privileges', coalesce((
        select pg_catalog.jsonb_object_agg(object, by_grantee)
          from (select object, pg_catalog.jsonb_object_agg(grantee, privileges) as by_grantee
                  from grants group by object) per_object), '{}'),
    'cron_jobs', coalesce((
        select pg_catalog.jsonb_object_agg(coalesce(j.jobname, '(unnamed job ' || j.jobid || ')'), pg_catalog.jsonb_build_object(
                   'schedule', j.schedule,
                   'command_sha256', pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(j.command, 'UTF8')), 'hex')))
          from cron.job j), '{}'))
;
