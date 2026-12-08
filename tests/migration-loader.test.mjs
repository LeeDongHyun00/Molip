import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { PGlite } from "@electric-sql/pglite";

import { currentLegalVersion } from "./support/legal-version.mjs";
import {
  MIGRATIONS_URL,
  extractFunction,
  latestDefinition,
  loadConsentFunctions,
  loadFunctions,
  readMigration,
  requiredLegalVersion,
} from "./support/migrations.mjs";

// The PGlite tests load function bodies through tests/support/migrations.mjs.
// A loader that picked an old definition would leave them testing code that
// production no longer runs, so these tests pin its rules on synthetic
// migrations in temporary directories, never supabase/migrations, and then
// check what it picks from the real migrations.

const member = "a1111111-1111-4111-8111-111111111111";
const other = "b2222222-2222-4222-8222-222222222222";

/** Runs `check` on a temporary migrations directory holding `files`, then removes it. */
async function withMigrations(files, check) {
  const directory = await mkdtemp(join(tmpdir(), "molip-migrations-"));
  try {
    for (const [file, sql] of Object.entries(files)) await writeFile(join(directory, file), sql);
    return await check(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

const FIRST = `create or replace function public.probe()
returns text
language sql
as $$
    select 'first'
$$;`;
// Another spelling and a named tag: the "$$" and ";" inside the body do not end it.
const SECOND = `CREATE FUNCTION public.probe (
)
RETURNS text
LANGUAGE sql
AS $body$
    select 'second; $$ is text here'
$body$;`;
const EARLIER = { "20000101000000_probe.sql": `begin;\n\n${FIRST}\n\ncommit;\n` };
const LATER = { "20000102000000_probe_again.sql": `${SECOND}\n\nrevoke all on function public.probe() from public;\n` };

test("a later file's redefinition wins", async () => {
  await withMigrations({ ...EARLIER, ...LATER }, async (directory) => {
    const expected = { file: "20000102000000_probe_again.sql", sql: SECOND };
    assert.deepEqual(await latestDefinition("probe", { directory }), expected);
    assert.deepEqual(await latestDefinition("probe", { directory: pathToFileURL(directory) }), expected, "a file URL works too");
    const executed = [];
    const db = { exec: async (sql) => { executed.push(sql); } };
    assert.deepEqual(await loadFunctions(db, ["probe"], { directory }), [{ name: "probe", file: expected.file }]);
    assert.deepEqual(executed, [SECOND]);
  });
});

test("within one file the last definition wins, while extractFunction takes the first", async () => {
  const early = "create or replace function public.probe() returns text language sql as $$ select 'early' $$;";
  const late = "create or replace function public.probe() returns text language sql as $$ select 'late' $$;";
  // A longer name that starts the same is another function.
  const extra = "create or replace function public.probe_extra() returns text language sql as $$ select 'extra' $$;";
  const file = "20000101000000_probe_twice.sql";
  const sql = [early, late, extra].join("\n\n");
  await withMigrations({ [file]: sql }, async (directory) => {
    assert.deepEqual(await latestDefinition("probe", { directory }), { file, sql: late });
  });
  assert.equal(extractFunction(sql, "probe", file), early);
  assert.equal(extractFunction(sql, "probe_extra", file), extra);
});

test("without the later file the earlier body is read", async () => {
  await withMigrations(EARLIER, async (directory) => {
    assert.deepEqual(await latestDefinition("probe", { directory }), { file: "20000101000000_probe.sql", sql: FIRST });
  });
});

test("a function no migration defines throws, unless it is optional", async () => {
  await withMigrations({ ...EARLIER, ...LATER }, async (directory) => {
    await assert.rejects(latestDefinition("absent", { directory }), { message: "no migration defines public.absent" });
    assert.equal(await latestDefinition("absent", { directory, optional: true }), null);
    // A prefix of a defined name is not defined.
    assert.equal(await latestDefinition("prob", { directory, optional: true }), null);
  });
});

test("malformed migrations and arguments fail, naming what is wrong", async () => {
  const file = "20000101000000_unterminated.sql";
  await withMigrations({ [file]: "create function public.probe() returns int language sql as $$ select 1;\n" }, async (directory) => {
    await assert.rejects(latestDefinition("probe", { directory }), { message: `${file}: cannot find the end of public.probe` });
  });
  // No opening tag, and no ";" after the closing one.
  for (const sql of [
    "create function public.probe() returns int language sql return 1;",
    "create function public.probe() returns int language sql as $$ select 1 $$",
  ]) assert.throws(() => extractFunction(sql, "probe", "inline.sql"), { message: "inline.sql: cannot find the end of public.probe" });
  assert.throws(() => extractFunction("select 1;", "probe"), { message: "<sql>: does not define public.probe" });
  for (const path of ["../migrations/20000101000000_probe.sql", "nested/20000101000000_probe.sql", "..\\20000101000000_probe.sql", "notes.txt"]) {
    await assert.rejects(readMigration(path), /bare \*\.sql file name/, path);
  }
  for (const name of ["Probe", "probe()", "public.probe", ""]) {
    await assert.rejects(latestDefinition(name), /not a plain function name/, name);
  }
  await assert.rejects(latestDefinition("probe", { directory: "supabase/migrations" }), /file URL or an absolute path/);
});

test("a body that is not dollar-quoted fails instead of running on into the next function", async () => {
  // The dollar quote after each one belongs to the next function.
  const next = "create or replace function public.probe_next() returns int language sql as $$ select 2 $$;";
  for (const body of ["begin atomic select 1; end;", "as 'select 1';", "return 1;"]) {
    const sql = `create function public.probe() returns int language sql ${body}\n\n${next}\n`;
    assert.throws(() => extractFunction(sql, "probe", "inline.sql"), { message: "inline.sql: public.probe has no dollar-quoted body" }, body);
    assert.equal(extractFunction(sql, "probe_next", "inline.sql"), next, body);
  }
  // A later file that redefines it this way fails rather than falling back to the earlier body.
  const file = "20000103000000_probe_atomic.sql";
  await withMigrations({ ...EARLIER, [file]: `create or replace function public.probe() returns text language sql begin atomic select 'atomic'; end;\n\n${next}\n` }, async (directory) => {
    await assert.rejects(latestDefinition("probe", { directory }), { message: `${file}: public.probe has no dollar-quoted body` });
  });
});

/** A PGlite with the auth helpers, profiles and the consent ledger the consent functions read. */
async function consentDatabase() {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth;
    create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
    create table profiles(id uuid primary key);
    create table account_consents(user_id uuid, terms_version text, privacy_version text, accepted_at timestamptz);
    insert into profiles values ('${member}');
  `);
  return db;
}
async function signIn(db, user) {
  await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub: user })]);
}
// Consent functions shaped like the real ones, comparing with the SQL expression `version`.
const consentFunctions = (version) => `
create or replace function public.api_current_consent_status()
returns jsonb
language sql
stable
as $$
    select jsonb_build_object('required_version', ${version})
$$;

create or replace function public.api_require_current_consent()
returns void
language plpgsql
stable
as $$
begin
    if not exists (
        select 1
          from public.account_consents as consent
         where consent.user_id = auth.uid()
           and consent.terms_version = ${version}
           and consent.privacy_version = ${version}
    ) then
        raise exception 'MOLIP_CONSENT_REQUIRED: Current legal documents must be accepted';
    end if;
end;
$$;
`;
const LITERAL_VERSION = { "20000101000000_versioned_legal_consent.sql": consentFunctions("'2000-01-01'::text") };
// A later revision, the way the held one arrives: a helper the other two read.
const HELPER_VERSION = {
  ...LITERAL_VERSION,
  "20000202000000_legal_version_single_source.sql": `
create or replace function public._molip_current_legal_version()
returns text
language sql
immutable
as $$
    select '2000-02-02'::text
$$;
${consentFunctions("public._molip_current_legal_version()")}`,
};

test("the consent functions load and require their version with or without _molip_current_legal_version", async () => {
  const states = [
    { label: "without the helper", files: LITERAL_VERSION, helper: false, version: "2000-01-01", stale: "2000-02-02" },
    { label: "with the helper", files: HELPER_VERSION, helper: true, version: "2000-02-02", stale: "2000-01-01" },
  ];
  for (const { label, files, helper, version, stale } of states) {
    await withMigrations(files, async (directory) => {
      const db = await consentDatabase();
      try {
        assert.deepEqual(await loadConsentFunctions(db, { directory }), { helper }, label);
        const defined = await db.query("select to_regprocedure('public._molip_current_legal_version()') is not null as defined");
        assert.equal(defined.rows[0].defined, helper, label);
        const claims = () => db.query("select current_setting('request.jwt.claims', true) as claims");
        assert.equal((await claims()).rows[0].claims, null, `${label}: no claims are set yet`);
        assert.equal(await requiredLegalVersion(db, member), version, label);
        assert.equal((await claims()).rows[0].claims, "", `${label}: claims that were never set stay empty`);
        // A caller that is signed in stays signed in as itself.
        await signIn(db, other);
        const before = (await claims()).rows[0].claims;
        assert.equal(await requiredLegalVersion(db, member), version, label);
        assert.equal((await claims()).rows[0].claims, before, `${label}: the caller's claims survive`);
        assert.equal((await db.query("select auth.uid()::text as id")).rows[0].id, other, `${label}: the caller's identity survives`);
        await db.query("insert into account_consents(user_id, terms_version, privacy_version) values ($1, $2, $2), ($3, $4, $4)", [member, version, other, stale]);
        await signIn(db, member);
        await assert.doesNotReject(db.query("select public.api_require_current_consent()"), label);
        await signIn(db, other);
        await assert.rejects(db.query("select public.api_require_current_consent()"), /MOLIP_CONSENT_REQUIRED/, label);
      } finally {
        await db.close();
      }
    });
  }
});

test("a required version that is not YYYY-MM-DD is refused", async () => {
  await withMigrations({ "20000101000000_versioned_legal_consent.sql": consentFunctions("'2000-1-1'::text") }, async (directory) => {
    const db = await consentDatabase();
    try {
      await loadConsentFunctions(db, { directory });
      await assert.rejects(requiredLegalVersion(db, member), /requires "2000-1-1", not a YYYY-MM-DD version/);
    } finally {
      await db.close();
    }
  });
});

test("from the real migrations each function comes from the latest file that defines it", async () => {
  const files = (await readdir(MIGRATIONS_URL)).filter((file) => file.endsWith(".sql")).sort();
  const texts = new Map();
  for (const file of files) texts.set(file, await readFile(new URL(file, MIGRATIONS_URL), "utf8"));
  // An independent plain scan: the last file with a line that starts a
  // definition the way these migrations write one.
  const plainLatest = (name) => files.filter((file) => texts.get(file).split("\n")
    .some((line) => line.startsWith(`create or replace function public.${name}(`))).at(-1) ?? null;
  for (const name of ["_molip_require_user", "_molip_require_google_web_user", "_molip_request_hash", "api_current_consent_status", "api_require_current_consent"]) {
    const { file, sql } = await latestDefinition(name);
    assert.equal(file, plainLatest(name), name);
    // The slice is that file's last definition: it starts at the last header
    // and ends with the ";" after the tag that closes the body. The tag occurs
    // only twice, so a slice that ran on into the next function fails too.
    const text = texts.get(file);
    const last = text.lastIndexOf(`create or replace function public.${name}(`);
    assert.ok(text.startsWith(sql, last), `${name} is cut from ${file} at its last definition`);
    const tag = /\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql)?.[0];
    assert.ok(tag && sql.split(tag).length === 3 && sql.endsWith(`${tag};`),
      `${name} from ${file} ends with the ";" after the dollar quote that closes its only body`);
  }
  // Defined only once the held legal revision takes effect.
  const helper = await latestDefinition("_molip_current_legal_version", { optional: true });
  assert.equal(helper?.file ?? null, plainLatest("_molip_current_legal_version"));
  const { file } = await latestDefinition("_molip_require_user");
  assert.ok(file > "20260802010000_gpt_roadmap_import.sql", `_molip_require_user comes from ${file}`);
});

test("the latest consent migrations require the legal version src/legal.ts exports", async () => {
  const db = await consentDatabase();
  try {
    await loadFunctions(db, ["_molip_require_user"]);
    await loadConsentFunctions(db);
    const required = await requiredLegalVersion(db, member);
    assert.equal(required, currentLegalVersion,
      `the database requires ${required} but src/legal.ts exports ${currentLegalVersion}; a legal release moves both`);
  } finally {
    await db.close();
  }
});
