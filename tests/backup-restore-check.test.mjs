import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  buildCountQuery,
  compareCounts,
  countCopyRows,
  filterDump,
  formatSummary,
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

test("the verify command compares against the restored database through psql", async () => {
  await withTempDir(async (dir) => {
    const dataPath = join(dir, "data.sql");
    await writeFile(dataPath, `${dump.join("\n")}\n`);
    const fakePsql = join(dir, "psql");
    // Stands in for psql: prints whatever FAKE_COUNTS holds, as `psql -At` would.
    await writeFile(fakePsql, "#!/bin/sh\nprintf '%b' \"$FAKE_COUNTS\"\n");
    await chmod(fakePsql, 0o755);
    const summaryPath = join(dir, "summary.md");
    const run = (counts) =>
      spawnSync(
        process.execPath,
        [script, "verify", dataPath, "postgresql://postgres:postgres@127.0.0.1:54322/postgres"],
        {
          encoding: "utf8",
          env: {
            ...process.env,
            PATH: `${dir}:${process.env.PATH}`,
            FAKE_COUNTS: counts,
            GITHUB_STEP_SUMMARY: summaryPath,
          },
        },
      );

    const ok = run("auth.users|2\\npublic.tasks|3\\npublic.projects|0\\n");
    assert.equal(ok.status, 0, ok.stdout + ok.stderr);
    assert.match(ok.stdout, /Restore verified: 3 tables, 5 rows\./);
    assert.match(await readFile(summaryPath, "utf8"), /Restore verified/);

    const bad = run("auth.users|1\\npublic.tasks|3\\npublic.projects|0\\n");
    assert.equal(bad.status, 1);
    assert.match(bad.stdout, /Restore FAILED/);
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

