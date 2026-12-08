import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

import {
  buildCountQuery,
  compareCatalogs,
  compareCounts,
  countCopyRows,
  filterDump,
  formatCatalogSummary,
  formatSummary,
  parseCatalogSnapshot,
  parseCountOutput,
  splitQualifiedName,
} from "../scripts/backup/restore-check.mjs";

const script = "scripts/backup/restore-check.mjs";

const dump = [
  "SET statement_timeout = 0;",
  "COPY \"auth\".\"users\" (\"id\", \"email\") FROM stdin;",
  "11111111-1111-4111-8111-111111111111\tjane@example.com",
  "22222222-2222-4222-8222-222222222222\tjoe@example.com",
  "\\.",
  "COPY public.tasks (id, title) FROM stdin;",
  "1\ttitle with an escaped \\\\. marker",
  "2\tline one\\nline two",
  "3\t\\\\.",
  "\\.",
  "COPY public.projects (id) FROM stdin;",
  "\\.",
  "SELECT pg_catalog.setval('public.seq', 1, false);",
];

test("splitQualifiedName handles quoted and plain identifiers", () => {
  assert.deepEqual(splitQualifiedName("public.tasks"), { schema: "public", table: "tasks" });
  assert.deepEqual(splitQualifiedName("\"we\"\"ird\".\"a.b\""), { schema: "we\"ird", table: "a.b" });
});

test("countCopyRows counts one row per COPY line and keeps empty tables", async () => {
  const counts = await countCopyRows(dump);
  assert.deepEqual(Object.fromEntries(counts), {
    "auth.users": 2,
    "public.tasks": 3,
    "public.projects": 0,
  });
});

test("countCopyRows rejects a truncated dump", async () => {
  await assert.rejects(
    countCopyRows(["COPY public.tasks (id) FROM stdin;", "1"]),
    /never ended/,
  );
});

test("buildCountQuery quotes identifiers and labels each table", () => {
  const query = buildCountQuery(["public.tasks", "\"o'dd\".\"t\"\"x\""]);
  assert.match(query, /select 'public\.tasks', count\(\*\) from "public"\."tasks"/);
  assert.match(query, /from "o'dd"\."t""x"/);
  assert.match(query, /'"o''dd"\."t""x"'/);
  assert.throws(() => buildCountQuery([]), /No tables/);
});

test("compareCounts flags differing and missing tables", () => {
  const expected = new Map([["public.tasks", 3], ["auth.users", 2], ["public.x", 0]]);
  const ok = compareCounts(expected, parseCountOutput("public.tasks|3\nauth.users|2\npublic.x|0\n"));
  assert.equal(ok.ok, true);
  const bad = compareCounts(expected, parseCountOutput("public.tasks|2\nauth.users|2\n"));
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.mismatches.map((row) => row.table), ["public.tasks", "public.x"]);
  assert.match(formatSummary(bad), /Restore FAILED: 2 of 3 tables differ/);
  assert.match(formatSummary(bad), /\| public\.x \| 0 \| missing \|/);
  assert.equal(compareCounts(new Map(), new Map()).ok, false, "an empty dump is never verified");
});

const sha256 = (text) => createHash("sha256").update(text, "utf8").digest("hex");
const triggerDefinition = "CREATE TRIGGER molip_create_profile AFTER INSERT ON auth.users"
  + " FOR EACH ROW EXECUTE FUNCTION public._molip_handle_new_auth_user()";
const dailyCommand = "select public._molip_purge_expired_data();";
const oauthCommand = "select public._molip_purge_expired_oauth_data();";

/** A snapshot shaped like the one catalog-snapshot.sql prints for Molip. */
function catalog() {
  return {
    version: 1,
    auth_triggers: { "auth.users molip_create_profile": triggerDefinition },
    privileges: {
      "table public.tasks": {
        authenticated: ["DELETE", "INSERT", "SELECT", "UPDATE"],
        service_role: ["DELETE", "INSERT", "SELECT", "UPDATE"],
      },
      "function public._molip_purge_expired_data()": { service_role: ["EXECUTE"] },
      "function public.api_create_task(jsonb,text)": { authenticated: ["EXECUTE"], service_role: ["EXECUTE"] },
      "default privileges of postgres on functions": {
        anon: ["EXECUTE"],
        authenticated: ["EXECUTE"],
        service_role: ["EXECUTE"],
      },
    },
    cron_jobs: {
      "molip-daily-data-retention": { schedule: "17 * * * *", command_sha256: sha256(dailyCommand) },
      "molip-oauth-data-retention": { schedule: "37 * * * *", command_sha256: sha256(oauthCommand) },
    },
  };
}

/** What the log and job summary must never show, whatever the verdict. */
function assertNoCatalogValues(text) {
  for (const value of [
    triggerDefinition,
    "EXECUTE FUNCTION",
    "17 * * * *",
    "37 * * * *",
    sha256(dailyCommand),
    sha256(oauthCommand),
    "_molip_purge_expired_data();",
    "example.com",
    "11111111-1111-4111-8111-111111111111",
  ]) {
    assert.ok(!text.includes(value), `output must not include ${value}`);
  }
}

test("compareCatalogs passes a restore whose catalog matches the dump", () => {
  const result = compareCatalogs(catalog(), catalog());
  assert.equal(result.ok, true);
  assert.equal(result.differences, 0);
  const summary = formatCatalogSummary(result);
  assert.equal(summary, [
    "Catalog verified: auth triggers, privileges and cron jobs match the dump.",
    "",
    "| Check | Name | Result |",
    "| --- | --- | --- |",
    "| auth trigger | auth.users molip_create_profile | match |",
    "| cron job | molip-daily-data-retention | match |",
    "| cron job | molip-oauth-data-retention | match |",
    "| privileges | anon, authenticated, service_role, PUBLIC in public | match |",
    "",
  ].join("\n"));
  assertNoCatalogValues(summary);
});

test("compareCatalogs fails when the auth trigger was not restored", () => {
  const restored = catalog();
  delete restored.auth_triggers["auth.users molip_create_profile"];
  const result = compareCatalogs(catalog(), restored);
  assert.equal(result.ok, false);
  assert.equal(result.differences, 1);
  const summary = formatCatalogSummary(result);
  assert.match(summary, /^Catalog FAILED: 1 differences from the dump\.\n/);
  assert.match(summary, /\n\| auth trigger \| auth\.users molip_create_profile \| missing \|\n/);
  assertNoCatalogValues(summary);
});

test("compareCatalogs fails when anon gained a privilege, naming only the privilege", () => {
  const restored = catalog();
  restored.privileges["table public.tasks"].anon = ["SELECT"];
  const result = compareCatalogs(catalog(), restored);
  assert.equal(result.ok, false);
  assert.equal(result.differences, 1);
  const summary = formatCatalogSummary(result);
  assert.match(summary, /^Catalog FAILED: /);
  assert.match(summary, /\n\| privileges \| table public\.tasks \(anon\) \| wider \(\+SELECT\) \|\n/);
  assert.doesNotMatch(summary, /PUBLIC in public/, "a privilege difference replaces the match row");
  assert.doesNotMatch(summary, /DELETE|INSERT|UPDATE/, "unchanged grants stay out of the summary");
  assertNoCatalogValues(summary);
});

test("compareCatalogs fails when a cron job was not restored", () => {
  const restored = catalog();
  delete restored.cron_jobs["molip-oauth-data-retention"];
  const result = compareCatalogs(catalog(), restored);
  assert.equal(result.ok, false);
  assert.equal(result.differences, 1);
  const summary = formatCatalogSummary(result);
  assert.match(summary, /^Catalog FAILED: /);
  assert.match(summary, /\n\| cron job \| molip-daily-data-retention \| match \|\n/);
  assert.match(summary, /\n\| cron job \| molip-oauth-data-retention \| missing \|\n/);
  assertNoCatalogValues(summary);
});

test("compareCatalogs names changed definitions and grants without their values", () => {
  const restored = catalog();
  restored.auth_triggers["auth.users molip_create_profile"] = triggerDefinition.replace("AFTER", "BEFORE");
  restored.auth_triggers["auth.users extra_trigger"] = triggerDefinition;
  restored.cron_jobs["molip-daily-data-retention"].schedule = "18 * * * *";
  restored.cron_jobs["molip-oauth-data-retention"].command_sha256 = sha256("select 1;");
  restored.privileges["function public.api_create_task(jsonb,text)"] = {
    authenticated: ["EXECUTE WITH GRANT OPTION"],
  };
  delete restored.privileges["table public.tasks"].service_role;
  // Order and repeats inside a privilege list carry no meaning.
  restored.privileges["default privileges of postgres on functions"].anon = ["EXECUTE", "EXECUTE"];
  restored.privileges["function public.odd|name()"] = { PUBLIC: ["EXECUTE"] };
  const result = compareCatalogs(catalog(), restored);
  assert.deepEqual(result.rows, [
    { check: "auth trigger", name: "auth.users extra_trigger", result: "unexpected" },
    { check: "auth trigger", name: "auth.users molip_create_profile", result: "differs" },
    { check: "cron job", name: "molip-daily-data-retention", result: "differs" },
    { check: "cron job", name: "molip-oauth-data-retention", result: "differs" },
    {
      check: "privileges",
      name: "function public.api_create_task(jsonb,text) (authenticated)",
      result: "differs (+EXECUTE WITH GRANT OPTION, -EXECUTE)",
    },
    {
      check: "privileges",
      name: "function public.api_create_task(jsonb,text) (service_role)",
      result: "narrower (-EXECUTE)",
    },
    { check: "privileges", name: "function public.odd|name() (PUBLIC)", result: "wider (+EXECUTE)" },
    {
      check: "privileges",
      name: "table public.tasks (service_role)",
      result: "narrower (-DELETE, -INSERT, -SELECT, -UPDATE)",
    },
  ]);
  assert.equal(result.differences, 8);
  const summary = formatCatalogSummary(result);
  assert.match(summary, /^Catalog FAILED: 8 differences from the dump\.\n/);
  assert.match(summary, /\| function public\.odd\\\|name\(\) \(PUBLIC\) \| wider \(\+EXECUTE\) \|/);
  assertNoCatalogValues(summary);
  assert.doesNotMatch(summary, /18 \* \* \* \*|BEFORE/);
});

test("compareCatalogs ignores keys inherited from Object.prototype", () => {
  const dumped = catalog();
  dumped.cron_jobs.constructor = { schedule: "0 0 * * *", command_sha256: sha256("select 2;") };
  const result = compareCatalogs(dumped, catalog());
  assert.deepEqual(result.rows.find((row) => row.name === "constructor"), {
    check: "cron job",
    name: "constructor",
    result: "missing",
  });
});

test("parseCatalogSnapshot accepts psql output and rejects anything else", () => {
  assert.deepEqual(parseCatalogSnapshot(`${JSON.stringify(catalog())}\n`), catalog());
  const secret = JSON.stringify(catalog());
  const rejected = [
    `${secret}\n${secret}\n`,
    "",
    `CREATE TRIGGER ${triggerDefinition}`,
    JSON.stringify({ ...catalog(), version: 2 }),
    JSON.stringify({ ...catalog(), cron_jobs: [] }),
    JSON.stringify({ ...catalog(), auth_triggers: null }),
    JSON.stringify({ ...catalog(), auth_triggers: { "auth.users t": 1 } }),
    JSON.stringify({ ...catalog(), privileges: { "table public.tasks": { anon: "SELECT" } } }),
    JSON.stringify({ ...catalog(), cron_jobs: { job: { schedule: "17 * * * *" } } }),
    "[1]",
  ];
  for (const text of rejected) {
    assert.throws(() => parseCatalogSnapshot(text), (error) => {
      assertNoCatalogValues(error.message);
      return true;
    });
  }
});

async function withTempDir(run) {
  const dir = await mkdtemp(join(tmpdir(), "molip-restore-check-"));
  try {
    return await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("the counts command prints table counts and no row data", async () => {
  await withTempDir(async (dir) => {
    const dataPath = join(dir, "data.sql");
    await writeFile(dataPath, `${dump.join("\n")}\n`);
    const result = spawnSync(process.execPath, [script, "counts", dataPath], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), {
      "auth.users": 2,
      "public.tasks": 3,
      "public.projects": 0,
    });
    assert.doesNotMatch(result.stdout, /example\.com/);
  });
});

test("the verify command compares rows and the catalog with the restored database through psql", async () => {
  await withTempDir(async (dir) => {
    const dataPath = join(dir, "data.sql");
    await writeFile(dataPath, `${dump.join("\n")}\n`);
    const snapshotPath = join(dir, "catalog-snapshot.json");
    await writeFile(snapshotPath, `${JSON.stringify(catalog())}\n`);
    const fakePsql = join(dir, "psql");
    // Stands in for psql, printing what `psql -At` would: FAKE_CATALOG for the
    // catalog query (or FAKE_CATALOG_ERROR on stderr), FAKE_COUNTS otherwise.
    await writeFile(fakePsql, [
      "#!/bin/sh",
      "case \"$*\" in",
      "  *catalog-snapshot.sql*)",
      "    if [ -n \"$FAKE_CATALOG_ERROR\" ]; then printf '%s\\n' \"$FAKE_CATALOG_ERROR\" >&2; exit 3; fi",
      "    printf '%s\\n' \"$FAKE_CATALOG\" ;;",
      "  *) printf '%b' \"$FAKE_COUNTS\" ;;",
      "esac",
      "",
    ].join("\n"));
    await chmod(fakePsql, 0o755);
    const goodCounts = "auth.users|2\\npublic.tasks|3\\npublic.projects|0\\n";
    let runs = 0;
    const run = async ({ counts = goodCounts, restored = catalog(), args = [snapshotPath], env = {} } = {}) => {
      runs += 1;
      const summaryPath = join(dir, `summary-${runs}.md`);
      const result = spawnSync(
        process.execPath,
        [script, "verify", dataPath, "postgresql://postgres:postgres@127.0.0.1:54322/postgres", ...args],
        {
          encoding: "utf8",
          env: {
            ...process.env,
            PATH: `${dir}:${process.env.PATH}`,
            FAKE_COUNTS: counts,
            FAKE_CATALOG: JSON.stringify(restored),
            GITHUB_STEP_SUMMARY: summaryPath,
            ...env,
          },
        },
      );
      const summary = await readFile(summaryPath, "utf8").catch(() => "");
      assertNoCatalogValues(result.stdout + result.stderr + summary);
      return { ...result, summary };
    };

    const ok = await run();
    assert.equal(ok.status, 0, ok.stdout + ok.stderr);
    assert.match(ok.stdout, /^Restore verified: 3 tables, 5 rows\.\n/);
    assert.match(ok.stdout, /\| public\.tasks \| 3 \| 3 \|\n\nCatalog verified: auth triggers, privileges and cron jobs match the dump\.\n/);
    assert.match(ok.stdout, /\| privileges \| anon, authenticated, service_role, PUBLIC in public \| match \|\n$/);
    assert.match(ok.summary, /\nRestore verified: 3 tables, 5 rows\.\n[^]*\nCatalog verified: /);

    // Both results are always printed, and both must pass.
    const badRows = await run({ counts: "auth.users|1\\npublic.tasks|3\\npublic.projects|0\\n" });
    assert.equal(badRows.status, 1);
    assert.match(badRows.stdout, /Restore FAILED/);
    assert.match(badRows.stdout, /Catalog verified/);

    const widened = catalog();
    widened.privileges["function public._molip_purge_expired_data()"].anon = ["EXECUTE"];
    delete widened.auth_triggers["auth.users molip_create_profile"];
    const badCatalog = await run({ restored: widened });
    assert.equal(badCatalog.status, 1);
    assert.match(badCatalog.stdout, /Restore verified: 3 tables, 5 rows\./);
    assert.match(badCatalog.stdout, /Catalog FAILED: 2 differences from the dump\./);
    assert.match(badCatalog.stdout, /\| privileges \| function public\._molip_purge_expired_data\(\) \(anon\) \| wider \(\+EXECUTE\) \|/);
    assert.match(badCatalog.summary, /Catalog FAILED: 2 differences/);

    const psqlFails = await run({ env: { FAKE_CATALOG_ERROR: "psql: error: relation \"cron.job\" does not exist" } });
    assert.equal(psqlFails.status, 1);
    assert.match(psqlFails.stdout, /Restore verified/, "the row counts are still reported");
    assert.match(psqlFails.stderr, /relation "cron\.job" does not exist/);

    const garbled = await run({ env: { FAKE_CATALOG: "SET" } });
    assert.equal(garbled.status, 1);
    assert.match(garbled.stderr, /did not return a version 1 catalog snapshot/);

    const noSnapshot = await run({ args: [] });
    assert.equal(noSnapshot.status, 2);
    assert.match(noSnapshot.stderr, /verify <data\.sql> <database-url> <catalog-snapshot\.json>/);

    // A Molip snapshot never lacks grants, the profile trigger or the
    // retention jobs; an empty section is a failed capture, not a match.
    for (const [section, label] of [
      ["privileges", "privileges"],
      ["auth_triggers", "auth triggers"],
      ["cron_jobs", "cron jobs"],
    ]) {
      await writeFile(snapshotPath, `${JSON.stringify({ ...catalog(), [section]: {} })}\n`);
      const empty = await run({ restored: { ...catalog(), [section]: {} } });
      assert.equal(empty.status, 1, section);
      assert.equal(
        empty.stderr,
        `The catalog snapshot holds no ${label}; refusing to call it verified.\n`,
      );
      assert.equal(empty.stdout, "", "the snapshot is checked before the database is read");
    }

    await writeFile(snapshotPath, `${JSON.stringify({ ...catalog(), version: 2 })}\n`);
    const wrongVersion = await run();
    assert.equal(wrongVersion.status, 1);
    assert.equal(
      wrongVersion.stderr.trim(),
      `The catalog snapshot is not a version 1 snapshot: ${snapshotPath}`,
    );

    const missing = await run({ args: [join(dir, "absent.json")] });
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /Cannot read the catalog snapshot/);
  });
});

const mixedDump = [
  "SET statement_timeout = 0;",
  "COPY \"auth\".\"users\" (\"id\") FROM stdin;",
  "11111111-1111-4111-8111-111111111111",
  "\\.",
  "COPY \"storage\".\"buckets_vectors\" (\"id\") FROM stdin;",
  "\\.",
  "COPY \"public\".\"tasks\" (\"id\") FROM stdin;",
  "1",
  "\\.",
  "SELECT pg_catalog.setval('\"storage\".\"seq\"', 1, false);",
  "SELECT pg_catalog.setval('\"public\".\"seq\"', 5, true);",
];

async function collect(lines) {
  const out = [];
  for await (const line of lines) out.push(line);
  return out;
}

test("filterDump keeps auth and public and reports what it left out", async () => {
  const skipped = new Map();
  const kept = await collect(filterDump(mixedDump, new Set(["auth", "public"]), skipped));
  assert.deepEqual(Object.fromEntries(await countCopyRows(kept)), {
    "auth.users": 1,
    "public.tasks": 1,
  });
  assert.ok(kept.includes("SET statement_timeout = 0;"));
  assert.ok(kept.some((line) => line.includes("'\"public\".\"seq\"'")));
  assert.ok(!kept.some((line) => line.includes("storage")));
  assert.deepEqual(Object.fromEntries(skipped), { "storage.buckets_vectors": 0 });
});

test("the filter command refuses to drop rows outside the restored schemas", async () => {
  await withTempDir(async (dir) => {
    const run = async (lines) => {
      const dataPath = join(dir, "data.sql");
      const outPath = join(dir, "data.app.sql");
      await writeFile(dataPath, `${lines.join("\n")}\n`);
      const result = spawnSync(
        process.execPath,
        [script, "filter", dataPath, outPath, "auth,public"],
        { encoding: "utf8" },
      );
      return { result, output: await readFile(outPath, "utf8") };
    };

    const empty = await run(mixedDump);
    assert.equal(empty.result.status, 0, empty.result.stderr);
    assert.doesNotMatch(empty.output, /storage/);

    const withRows = mixedDump.slice();
    withRows.splice(5, 0, "42");
    const refused = await run(withRows);
    assert.equal(refused.result.status, 1);
    assert.match(refused.result.stderr, /storage\.buckets_vectors \(1\)/);
  });
});

// Runs the real catalog-snapshot.sql in PostgreSQL WASM. The fixture copies
// what matters from Supabase and Molip's migrations: default privileges that
// grant the API roles everything, migrations that revoke from anon, an auth
// trigger calling a public function, and a stand-in for pg_cron's job table.
const catalogQuery = await readFile("scripts/backup/catalog-snapshot.sql", "utf8");
const pgliteFixture = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin;
  alter default privileges for role postgres in schema public
    grant all on tables to anon, authenticated, service_role;
  alter default privileges for role postgres in schema public
    grant all on sequences to anon, authenticated, service_role;
  alter default privileges for role postgres in schema public
    grant all on functions to anon, authenticated, service_role;
  create schema auth;
  create table auth.users (id uuid primary key);
  create schema cron;
  create table cron.job (
    jobid bigserial primary key, jobname text, schedule text not null, command text not null
  );
  insert into cron.job (jobname, schedule, command) values
    ('molip-daily-data-retention', '17 * * * *', '${dailyCommand}'),
    ('molip-oauth-data-retention', '37 * * * *', '${oauthCommand}');
  create table public.tasks (id bigint generated always as identity primary key);
  revoke all on table public.tasks from anon;
  create function public._molip_handle_new_auth_user() returns trigger
    language plpgsql as $$ begin return new; end $$;
  revoke all on function public._molip_handle_new_auth_user() from public, anon, authenticated;
  create function public.api_ping() returns integer language sql as 'select 1';
  create trigger molip_create_profile after insert on auth.users
    for each row execute function public._molip_handle_new_auth_user();
`;
let pglite;

async function fixtureDatabase() {
  if (!pglite) {
    pglite = new PGlite();
    await pglite.exec(pgliteFixture);
  }
  return pglite;
}

test.after(async () => {
  await pglite?.close();
});

/** Runs the file as psql would and reads its output through the CLI's parser. */
async function snapshot(db) {
  const results = await db.exec(catalogQuery);
  // The file empties search_path for the session; later statements need it back.
  await db.exec("reset search_path");
  const [value] = Object.values(results.at(-1).rows[0]);
  return parseCatalogSnapshot(JSON.stringify(value));
}

/** Takes a snapshot after a change, then rolls the change back. */
async function snapshotAfter(db, change) {
  await db.exec("begin");
  try {
    await db.exec(change);
    return await snapshot(db);
  } finally {
    await db.exec("rollback");
  }
}

test("catalog-snapshot.sql records qualified triggers, API role grants and cron hashes", async () => {
  const db = await fixtureDatabase();
  const taken = await snapshot(db);
  assert.deepEqual(taken.auth_triggers, { "auth.users molip_create_profile": triggerDefinition });
  assert.deepEqual(taken.cron_jobs, catalog().cron_jobs);
  assert.equal(taken.privileges["table public.tasks"].anon, undefined, "the migration's revoke holds");
  assert.ok(taken.privileges["table public.tasks"].authenticated.includes("SELECT"));
  assert.ok(taken.privileges["sequence public.tasks_id_seq"].anon.includes("USAGE"));
  assert.deepEqual(taken.privileges["function public._molip_handle_new_auth_user()"], {
    service_role: ["EXECUTE"],
  });
  assert.deepEqual(taken.privileges["function public.api_ping()"].PUBLIC, ["EXECUTE"]);
  for (const kind of ["tables", "sequences", "functions"]) {
    const grants = taken.privileges[`default privileges of postgres on ${kind}`];
    assert.deepEqual(Object.keys(grants).sort(), ["anon", "authenticated", "service_role"], kind);
  }
  for (const list of Object.values(taken.privileges).flatMap((byRole) => Object.values(byRole))) {
    assert.deepEqual(list, [...new Set(list)].sort(), "privilege lists are sorted sets");
  }

  const again = compareCatalogs(taken, await snapshot(db));
  assert.equal(again.ok, true, formatCatalogSummary(again));
  assert.deepEqual(again.rows.map((row) => row.result), ["match", "match", "match", "match"]);
});

test("catalog-snapshot.sql catches a widened grant, a dropped trigger and a deleted cron job", async () => {
  const db = await fixtureDatabase();
  const dumped = await snapshot(db);
  const cases = [
    ["grant select on public.tasks to anon", "privileges", "table public.tasks (anon)", "wider (+SELECT)"],
    ["drop trigger molip_create_profile on auth.users", "auth trigger", "auth.users molip_create_profile", "missing"],
    ["delete from cron.job where jobname = 'molip-oauth-data-retention'", "cron job", "molip-oauth-data-retention", "missing"],
  ];
  for (const [change, check, name, verdict] of cases) {
    const result = compareCatalogs(dumped, await snapshotAfter(db, change));
    assert.equal(result.ok, false, change);
    assert.equal(result.differences, 1, change);
    assert.deepEqual(result.rows.find((row) => row.name === name), { check, name, result: verdict }, change);
  }
  assert.equal(compareCatalogs(dumped, await snapshot(db)).ok, true, "each change was rolled back");
});

test("the dump's auth trigger query writes statements a restore can run as is", async () => {
  // The -c commands dump.sh passes to psql for auth-triggers.sql, in order.
  const dumpScript = await readFile("scripts/backup/dump.sh", "utf8");
  const end = dumpScript.indexOf("> \"$out/auth-triggers.sql\"");
  const call = dumpScript.slice(dumpScript.lastIndexOf("psql ", end), end);
  const commands = [...call.matchAll(/-c "([^"]*)"/g)].map((match) => match[1]);
  assert.equal(commands.length, 2);
  const db = await fixtureDatabase();
  const results = await db.exec(commands.join(";\n"));
  await db.exec("reset search_path");
  const statements = results.at(-1).rows.map((row) => Object.values(row)[0]).join("\n");
  assert.equal(statements, `${triggerDefinition.replace(/^CREATE TRIGGER /, "CREATE OR REPLACE TRIGGER ")};`);

  const dumped = await snapshot(db);
  await db.exec("begin");
  try {
    // schema.sql leaves search_path empty, so only qualified names resolve.
    await db.exec("drop trigger molip_create_profile on auth.users; set search_path = ''");
    await db.exec(statements);
    await db.exec(statements);
    assert.equal(compareCatalogs(dumped, await snapshot(db)).ok, true, "replayed twice, the trigger is back once");
  } finally {
    await db.exec("rollback");
  }
});

// The fixture's public objects as pg_dump --schema-only writes them (shape
// taken from PostgreSQL 16's pg_dump): grants only as differences from
// PostgreSQL's built-in defaults, so nothing revokes anon, and the default
// privileges at the very end.
const schemaDump = `
  SELECT pg_catalog.set_config('search_path', '', false);
  CREATE OR REPLACE FUNCTION "public"."_molip_handle_new_auth_user"() RETURNS "trigger"
      LANGUAGE "plpgsql" AS $$ begin return new; end $$;
  CREATE OR REPLACE FUNCTION "public"."api_ping"() RETURNS integer
      LANGUAGE "sql" AS 'select 1';
  CREATE TABLE IF NOT EXISTS "public"."tasks" ("id" bigint NOT NULL);
  ALTER TABLE "public"."tasks" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY (
      SEQUENCE NAME "public"."tasks_id_seq" START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1
  );
  ALTER TABLE ONLY "public"."tasks" ADD CONSTRAINT "tasks_pkey" PRIMARY KEY ("id");
  REVOKE ALL ON FUNCTION "public"."_molip_handle_new_auth_user"() FROM PUBLIC;
  GRANT ALL ON FUNCTION "public"."_molip_handle_new_auth_user"() TO "service_role";
  GRANT ALL ON FUNCTION "public"."api_ping"() TO "anon";
  GRANT ALL ON FUNCTION "public"."api_ping"() TO "authenticated";
  GRANT ALL ON FUNCTION "public"."api_ping"() TO "service_role";
  GRANT ALL ON TABLE "public"."tasks" TO "authenticated";
  GRANT ALL ON TABLE "public"."tasks" TO "service_role";
  GRANT ALL ON SEQUENCE "public"."tasks_id_seq" TO "anon";
  GRANT ALL ON SEQUENCE "public"."tasks_id_seq" TO "authenticated";
  GRANT ALL ON SEQUENCE "public"."tasks_id_seq" TO "service_role";
  ${["SEQUENCES", "FUNCTIONS", "TABLES"].flatMap((kind) => ["anon", "authenticated", "service_role"].map((role) =>
    `ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON ${kind} TO "${role}";`)).join("\n  ")}
`;

test("clearing default privileges keeps a restore from widening what migrations revoked", async () => {
  const db = await fixtureDatabase();
  const dumped = await snapshot(db);
  const clearDefaults = await readFile("scripts/backup/clear-default-privileges.sql", "utf8");
  // Restores into a project that still has Supabase's default privileges, as
  // restore-drill.sh does, with or without the clearing step.
  const restore = (steps) => snapshotAfter(db, `
    drop trigger molip_create_profile on auth.users;
    drop table public.tasks;
    drop function public._molip_handle_new_auth_user();
    drop function public.api_ping();
    ${steps.join("\n")}
    CREATE OR REPLACE TRIGGER molip_create_profile AFTER INSERT ON auth.users
      FOR EACH ROW EXECUTE FUNCTION public._molip_handle_new_auth_user();
  `);

  const cleared = compareCatalogs(dumped, await restore([clearDefaults, schemaDump]));
  assert.equal(cleared.ok, true, formatCatalogSummary(cleared));

  const widened = compareCatalogs(dumped, await restore([schemaDump]));
  assert.equal(widened.ok, false);
  assert.deepEqual(
    widened.rows.filter((row) => row.check === "privileges").map((row) => `${row.name}: ${row.result.split(" ")[0]}`),
    [
      "function public._molip_handle_new_auth_user() (anon): wider",
      "function public._molip_handle_new_auth_user() (authenticated): wider",
      "table public.tasks (anon): wider",
    ],
  );

  // The cleared defaults come back only through schema.sql's own ALTER DEFAULT
  // PRIVILEGES lines; if a dump ever lacks them, verify must fail, not pass.
  const withoutDefaults = schemaDump.split("\n").filter((line) => !line.includes("ALTER DEFAULT PRIVILEGES"));
  const narrowed = compareCatalogs(dumped, await restore([clearDefaults, withoutDefaults.join("\n")]));
  assert.equal(narrowed.ok, false);
  assert.match(formatCatalogSummary(narrowed), /^Catalog FAILED: 9 differences from the dump\.\n/);
  assert.deepEqual(
    narrowed.rows.filter((row) => row.check === "privileges").map((row) => `${row.name}: ${row.result.split(" ")[0]}`),
    ["functions", "sequences", "tables"].flatMap((kind) => ["anon", "authenticated", "service_role"].map((role) =>
      `default privileges of postgres on ${kind} (${role}): narrower`)),
  );
});

test("catalog-snapshot.sql lists a privilege granted by two grantors once", async () => {
  const db = await fixtureDatabase();
  const taken = await snapshotAfter(db, `
    create role second_grantor nologin;
    grant select on public.tasks to second_grantor with grant option;
    grant select on public.tasks to anon;
    set role second_grantor;
    grant select on public.tasks to anon;
    reset role;
  `);
  assert.deepEqual(taken.privileges["table public.tasks"].anon, ["SELECT"]);
});

