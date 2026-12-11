import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

import { extractFunction, latestDefinition, readMigration } from "./support/migrations.mjs";

// Runs the whole 20261208100000 migration, revoke included, in PostgreSQL
// WASM. Supabase's roles, auth.users, profiles and JWT helpers are minimal
// stand-ins with the real names, defined only here. pgTAP
// (supabase/tests/account_deletion_reauthentication.test.sql) covers the
// real schema, grants and the API RPCs that call the helper.
// Pinned, not latestDefinition: these tests compare this migration with the text it replaced.
// test.before fails once a later migration redefines the helper, so the pin cannot go stale.
const MIGRATION = "20261208100000_require_user_states.sql";
const PREVIOUS = "20260802010000_gpt_roadmap_import.sql";
let db;
let migration;
const member = "a1111111-1111-4111-8111-111111111111";
const deleted = "b2222222-2222-4222-8222-222222222222";
const orphan = "c3333333-3333-4333-8333-333333333333";

async function requireUser(claims) {
  await db.query("select set_config('request.jwt.claims', $1, false)", [claims ? JSON.stringify(claims) : ""]);
  return (await db.query("select public._molip_require_user() as id")).rows[0].id;
}
// The Edge Function maps errors by SQLSTATE and message prefix, so both are part of the contract.
const raises = (code, message) => (error) => {
  assert.equal(error.code, code);
  assert.match(error.message, message);
  return true;
};

test.before(async () => {
  const { file } = await latestDefinition("_molip_require_user");
  assert.equal(
    file,
    MIGRATION,
    `_molip_require_user is last defined in ${file}, not the pinned ${MIGRATION}: the behaviour tests must run the body in force, so move the pin when a later migration redefines the function`,
  );
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth;
    create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
    create table auth.users(id uuid primary key);
    create table public.profiles(id uuid primary key references auth.users on delete cascade);
    insert into auth.users values ('${member}'), ('${deleted}'), ('${orphan}');
    insert into public.profiles values ('${member}'), ('${deleted}');
    -- Account deletion removes the auth user and its profile with it; the
    -- orphan keeps its auth user but never got a profile row.
    delete from auth.users where id = '${deleted}';
  `);
  migration = await readMigration(MIGRATION);
  await db.exec(migration);
});
test.after(async () => { await db?.close(); });

test("an account with a profile resolves to its own id", async () => {
  assert.equal(await requireUser({ sub: member, role: "authenticated" }), member);
});

test("a token that outlives its account is an authentication failure", async () => {
  await assert.rejects(
    requireUser({ sub: deleted, role: "authenticated" }),
    raises("28000", /^MOLIP_AUTH: Authenticated account no longer exists$/),
  );
});

test("an account without a profile row is reported apart from a deleted one", async () => {
  await assert.rejects(
    requireUser({ sub: orphan, role: "authenticated" }),
    raises("28000", /^MOLIP_PROFILE_MISSING: Authenticated profile is unavailable$/),
  );
});

test("a request without a subject still needs authentication", async () => {
  for (const claims of [{ role: "authenticated" }, null]) {
    await assert.rejects(requireUser(claims), raises("28000", /^MOLIP_AUTH: Authentication is required$/));
  }
});

test("an action token is refused before the account checks", async () => {
  for (const sub of [member, deleted, orphan]) {
    await assert.rejects(
      requireUser({ sub, role: "authenticated", client_id: "synthetic-action-client" }),
      raises("42501", /^MOLIP_FORBIDDEN: OAuth action tokens are restricted to their action endpoint$/),
    );
  }
});

test("the helper is a stable definer function that no API role may execute", async () => {
  const { rows: [helper] } = await db.query(`
    select procedure.prosecdef as security_definer,
           procedure.provolatile::text as volatility,
           procedure.proconfig::text as config,
           procedure.prorettype::regtype::text as returns,
           procedure.proacl is not null as explicit_acl,
           (
               select count(*)::int
                 from aclexplode(procedure.proacl) as acl
                where acl.privilege_type = 'EXECUTE'
                  and acl.grantee in (0, 'anon'::regrole, 'authenticated'::regrole)
           ) as api_role_execute
      from pg_proc as procedure
     where procedure.oid = 'public._molip_require_user()'::regprocedure
  `);
  assert.deepEqual(helper, {
    security_definer: true,
    volatility: "s",
    config: '{"search_path=pg_catalog, public"}',
    returns: "uuid",
    explicit_acl: true,
    api_role_execute: 0,
  });
});

// Only the branch for a missing profile changes; everything around it must
// stay the 20260802010000 text, character for character.
test("outside the missing-profile branch the text equals 20260802010000", async () => {
  const open = "select 1 from public.profiles as profile where profile.id = v_user\n    ) then\n";
  const close = "    end if;\n    return v_user;\nend;\n$$;";
  const split = (definition) => {
    const start = definition.indexOf(open) + open.length;
    const end = definition.lastIndexOf(close);
    assert.ok(start >= open.length && end >= start, "missing-profile branch");
    return { outside: definition.slice(0, start) + definition.slice(end), branch: definition.slice(start, end) };
  };
  const before = split(extractFunction(await readMigration(PREVIOUS), "_molip_require_user", PREVIOUS));
  const after = split(extractFunction(migration, "_molip_require_user", MIGRATION));
  assert.equal(after.outside, before.outside);
  assert.notEqual(after.branch, before.branch);
});
