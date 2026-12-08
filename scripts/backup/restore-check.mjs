#!/usr/bin/env node
// Proves that a backup restores, by comparing what the dump says it holds with
// what a fresh database holds after the restore.
//
//   node scripts/backup/restore-check.mjs counts <data.sql>
//     Prints {"schema.table": rows} for every COPY block in the data dump.
//   node scripts/backup/restore-check.mjs filter <data.sql> <out.sql> auth,public
//     Writes the dump restricted to those schemas and fails if a left-out
//     table holds rows.
//   node scripts/backup/restore-check.mjs verify <data.sql> <database-url> <catalog-snapshot.json>
//     Counts the same tables in the restored database, then reads its auth
//     triggers, API role privileges and pg_cron jobs with catalog-snapshot.sql
//     and compares them with the snapshot dump.sh took. Fails on any mismatch.
//
// This repository is public and so are its workflow logs, and the production
// backup prints through this same code. So only names and verdicts are
// printed: table names with row counts, and auth trigger, cron job and
// privilege object names with match or difference verdicts, naming privilege
// keywords only where a grant differs. Row data, trigger definitions, cron
// schedules, commands and their hashes never reach the log or the job summary.

import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { createReadStream, createWriteStream } from "node:fs";
import { appendFile, readFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";

const COPY_START = /^COPY\s+((?:"(?:[^"]|"")+"|[A-Za-z0-9_$]+)\.(?:"(?:[^"]|"")+"|[A-Za-z0-9_$]+))\s.*FROM stdin;$/;

function unquote(identifier) {
  return identifier.startsWith("\"")
    ? identifier.slice(1, -1).replaceAll("\"\"", "\"")
    : identifier;
}

/** Splits `schema.table` where either part may be a quoted identifier. */
export function splitQualifiedName(qualified) {
  const match = /^("(?:[^"]|"")+"|[^.]+)\.(.+)$/.exec(qualified);
  if (!match) throw new Error(`Not a qualified table name: ${qualified}`);
  return { schema: unquote(match[1]), table: unquote(match[2]) };
}

/**
 * Counts rows per table in a pg_dump COPY-format data dump. In COPY text
 * format every row is one line (embedded newlines are escaped), and a block
 * ends at a line that is exactly `\.`.
 */
export async function countCopyRows(lines) {
  const counts = new Map();
  let current = null;
  for await (const line of lines) {
    if (current === null) {
      const match = COPY_START.exec(line);
      if (match) {
        const { schema, table } = splitQualifiedName(match[1]);
        current = `${schema}.${table}`;
        if (!counts.has(current)) counts.set(current, 0);
      }
      continue;
    }
    if (line === "\\.") {
      current = null;
      continue;
    }
    counts.set(current, counts.get(current) + 1);
  }
  if (current !== null) {
    throw new Error(`COPY block for ${current} never ended; the dump is truncated.`);
  }
  return counts;
}

const SETVAL = /^SELECT pg_catalog\.setval\('("(?:[^"]|"")+"|[A-Za-z0-9_$]+)\./;

/**
 * Keeps only the COPY blocks and sequence positions of the given schemas.
 * Supabase-managed schemas such as storage belong to service roles that the
 * restoring postgres role cannot write, and Molip keeps no data there, so a
 * restore carries auth and public only. Excluded tables are reported with
 * their row counts so a caller can refuse to drop real data.
 */
export async function* filterDump(lines, schemas, skipped = new Map()) {
  let skipping = null;
  for await (const line of lines) {
    if (skipping !== null) {
      if (line === "\\.") skipping = null;
      else skipped.set(skipping, skipped.get(skipping) + 1);
      continue;
    }
    const copy = COPY_START.exec(line);
    if (copy) {
      const { schema, table } = splitQualifiedName(copy[1]);
      if (!schemas.has(schema)) {
        skipping = `${schema}.${table}`;
        if (!skipped.has(skipping)) skipped.set(skipping, 0);
        continue;
      }
    }
    const setval = SETVAL.exec(line);
    if (setval && !schemas.has(unquote(setval[1]))) continue;
    yield line;
  }
  if (skipping !== null) {
    throw new Error(`COPY block for ${skipping} never ended; the dump is truncated.`);
  }
}

function quoteIdentifier(name) {
  return `"${name.replaceAll("\"", "\"\"")}"`;
}

/** One query that counts every table, so the restored database is read once. */
export function buildCountQuery(tableNames) {
  if (tableNames.length === 0) throw new Error("No tables to count.");
  return tableNames
    .map((name) => {
      const { schema, table } = splitQualifiedName(name);
      const literal = `'${name.replaceAll("'", "''")}'`;
      return `select ${literal}, count(*) from ${quoteIdentifier(schema)}.${quoteIdentifier(table)}`;
    })
    .join("\nunion all\n");
}

/** Parses `psql -At` output of the count query: `schema.table|rows` per line. */
export function parseCountOutput(output) {
  const counts = new Map();
  for (const line of output.split("\n")) {
    if (!line.trim()) continue;
    const separator = line.lastIndexOf("|");
    if (separator < 0) throw new Error(`Unexpected psql output line: ${line}`);
    counts.set(line.slice(0, separator), Number(line.slice(separator + 1)));
  }
  return counts;
}

export function compareCounts(expected, actual) {
  const rows = [...expected.keys()].sort().map((table) => ({
    table,
    expected: expected.get(table),
    actual: actual.has(table) ? actual.get(table) : null,
  }));
  const mismatches = rows.filter((row) => row.actual !== row.expected);
  return { rows, mismatches, ok: rows.length > 0 && mismatches.length === 0 };
}

export function formatSummary(result) {
  const lines = [
    "| Table | Rows in dump | Rows restored |",
    "| --- | ---: | ---: |",
    ...result.rows.map((row) =>
      `| ${row.table} | ${row.expected} | ${row.actual ?? "missing"} |`
    ),
  ];
  const total = result.rows.reduce((sum, row) => sum + row.expected, 0);
  const verdict = result.ok
    ? `Restore verified: ${result.rows.length} tables, ${total} rows.`
    : `Restore FAILED: ${result.mismatches.length} of ${result.rows.length} tables differ.`;
  return `${verdict}\n\n${lines.join("\n")}\n`;
}

// dump.sh runs the same file against the source database; see its header.
const CATALOG_QUERY = fileURLToPath(new URL("./catalog-snapshot.sql", import.meta.url));
const CATALOG_SECTIONS = ["auth_triggers", "privileges", "cron_jobs"];
const COMPARED_GRANTEES = "anon, authenticated, service_role, PUBLIC in public";

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringList(value) {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

/**
 * Parses the one line of JSON that catalog-snapshot.sql prints through
 * `psql -At`. Errors name the broken part, never its content: the snapshot
 * holds trigger definitions and cron schedules that must stay out of logs.
 */
export function parseCatalogSnapshot(text) {
  const lines = text.split("\n").filter((line) => line.trim());
  if (lines.length !== 1) throw new Error(`Expected one line of JSON, found ${lines.length}.`);
  let snapshot;
  try {
    snapshot = JSON.parse(lines[0]);
  } catch {
    throw new Error("The catalog snapshot is not JSON.");
  }
  if (!isPlainObject(snapshot) || snapshot.version !== 1) {
    throw new Error("The catalog snapshot is not version 1.");
  }
  for (const section of CATALOG_SECTIONS) {
    if (!isPlainObject(snapshot[section])) throw new Error(`The catalog snapshot has no ${section} object.`);
  }
  if (!Object.values(snapshot.auth_triggers).every((definition) => typeof definition === "string")) {
    throw new Error("An auth trigger definition is not a string.");
  }
  if (!Object.values(snapshot.privileges).every((byGrantee) =>
    isPlainObject(byGrantee) && Object.values(byGrantee).every(isStringList)
  )) {
    throw new Error("A privilege entry is not a list of privileges per role.");
  }
  if (!Object.values(snapshot.cron_jobs).every((job) =>
    isPlainObject(job) && typeof job.schedule === "string" && typeof job.command_sha256 === "string"
  )) {
    throw new Error("A cron job entry has no schedule or command hash.");
  }
  return snapshot;
}

// Own keys only, so a cron job or trigger named like an Object.prototype
// member is never mistaken for one that exists.
function own(record, key) {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

function unionOfKeys(left, right) {
  return [...new Set([...Object.keys(left), ...Object.keys(right)])].sort();
}

function presence(name, expected, actual, same) {
  if (own(actual, name) === undefined) return "missing";
  if (own(expected, name) === undefined) return "unexpected";
  return same(own(expected, name), own(actual, name)) ? "match" : "differs";
}

/**
 * Compares the snapshot taken at dump time with the restored database's.
 * Every auth trigger and cron job gets a row so the summary shows what was
 * checked; privileges get a row per differing (object, role) pair, or one
 * `match` row, because listing every matching grant would bury a real change.
 */
export function compareCatalogs(expected, actual) {
  const rows = [];
  for (const name of unionOfKeys(expected.auth_triggers, actual.auth_triggers)) {
    const result = presence(name, expected.auth_triggers, actual.auth_triggers, (a, b) => a === b);
    rows.push({ check: "auth trigger", name, result });
  }
  for (const name of unionOfKeys(expected.cron_jobs, actual.cron_jobs)) {
    const result = presence(name, expected.cron_jobs, actual.cron_jobs, (a, b) =>
      a.schedule === b.schedule && a.command_sha256 === b.command_sha256
    );
    rows.push({ check: "cron job", name, result });
  }
  let privilegeDifferences = 0;
  for (const object of unionOfKeys(expected.privileges, actual.privileges)) {
    const before = own(expected.privileges, object) ?? {};
    const after = own(actual.privileges, object) ?? {};
    for (const grantee of unionOfKeys(before, after)) {
      const had = new Set(own(before, grantee) ?? []);
      const has = new Set(own(after, grantee) ?? []);
      const added = [...has].filter((privilege) => !had.has(privilege)).sort();
      const removed = [...had].filter((privilege) => !has.has(privilege)).sort();
      if (added.length === 0 && removed.length === 0) continue;
      const verdict = removed.length === 0 ? "wider" : added.length === 0 ? "narrower" : "differs";
      const changes = [
        ...added.map((privilege) => `+${privilege}`),
        ...removed.map((privilege) => `-${privilege}`),
      ];
      rows.push({
        check: "privileges",
        name: `${object} (${grantee})`,
        result: `${verdict} (${changes.join(", ")})`,
      });
      privilegeDifferences += 1;
    }
  }
  if (privilegeDifferences === 0) {
    rows.push({ check: "privileges", name: COMPARED_GRANTEES, result: "match" });
  }
  const differences = rows.filter((row) => row.result !== "match").length;
  return { ok: differences === 0, differences, rows };
}

// A pipe would split a Markdown table cell, and a line break would end the
// row and could start a workflow command in the log, so neither passes
// through from a catalog name.
function tableCell(text) {
  return text.replaceAll("|", "\\|").replace(/\s*[\r\n]+\s*/g, " ");
}

export function formatCatalogSummary(result) {
  const verdict = result.ok
    ? "Catalog verified: auth triggers, privileges and cron jobs match the dump."
    : `Catalog FAILED: ${result.differences} differences from the dump.`;
  const lines = [
    "| Check | Name | Result |",
    "| --- | --- | --- |",
    ...result.rows.map((row) => `| ${tableCell(row.check)} | ${tableCell(row.name)} | ${tableCell(row.result)} |`),
  ];
  return `${verdict}\n\n${lines.join("\n")}\n`;
}

function readLines(path) {
  return createInterface({
    input: createReadStream(path, { encoding: "utf8" }),
    crlfDelay: Infinity,
  });
}

/** Runs catalog-snapshot.sql on the restored database, as dump.sh ran it on the source. */
function readRestoredCatalog(databaseUrl) {
  const psql = spawnSync(
    "psql",
    ["--no-psqlrc", "--quiet", "-v", "ON_ERROR_STOP=1", "-At", "-f", CATALOG_QUERY, "--dbname", databaseUrl],
    { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  );
  if (psql.status !== 0) {
    console.error(psql.stderr || "psql failed while reading the restored catalog.");
    return null;
  }
  try {
    return parseCatalogSnapshot(psql.stdout);
  } catch {
    console.error("The restored database did not return a version 1 catalog snapshot.");
    return null;
  }
}

async function main(argv) {
  const [command, dataPath, databaseUrl, snapshotPath] = argv;
  if (command === "filter" && dataPath && argv[2] && argv[3]) {
    const [, , outputPath, schemaList] = argv;
    const schemas = new Set(schemaList.split(",").map((name) => name.trim()).filter(Boolean));
    const skipped = new Map();
    const output = createWriteStream(outputPath, { encoding: "utf8", mode: 0o600 });
    for await (const line of filterDump(readLines(dataPath), schemas, skipped)) {
      if (!output.write(`${line}\n`)) await once(output, "drain");
    }
    output.end();
    await once(output, "finish");
    const withRows = [...skipped].filter(([, rows]) => rows > 0);
    console.log(`Restoring schemas ${[...schemas].join(", ")}; left out ${skipped.size} tables.`);
    if (withRows.length > 0) {
      console.error(
        `::error::Rows exist outside the restored schemas: ${withRows
          .map(([table, rows]) => `${table} (${rows})`)
          .join(", ")}. Extend the backup scope in docs/OPERATIONS.md before relying on it.`,
      );
      return 1;
    }
    return 0;
  }
  if (command === "counts" && dataPath) {
    const counts = await countCopyRows(readLines(dataPath));
    process.stdout.write(`${JSON.stringify(Object.fromEntries(counts), null, 2)}\n`);
    return 0;
  }
  if (command === "verify" && dataPath && databaseUrl && snapshotPath) {
    // The snapshot is checked first so a broken backup fails before any query.
    let snapshotText;
    try {
      snapshotText = await readFile(snapshotPath, "utf8");
    } catch (error) {
      console.error(`Cannot read the catalog snapshot: ${error.message}`);
      return 1;
    }
    let expectedCatalog;
    try {
      expectedCatalog = parseCatalogSnapshot(snapshotText);
    } catch {
      console.error(`The catalog snapshot is not a version 1 snapshot: ${snapshotPath}`);
      return 1;
    }
    // Every Molip database grants something to the API roles, has the trigger
    // that creates a profile for each auth user, and schedules the retention
    // cron jobs. An empty section means the dump could not see them (cron.job
    // shows a role only its own jobs, for one) or production lost them, and
    // comparing nothing with nothing must not pass as verified.
    for (const [section, label] of [
      ["privileges", "privileges"],
      ["auth_triggers", "auth triggers"],
      ["cron_jobs", "cron jobs"],
    ]) {
      if (Object.keys(expectedCatalog[section]).length === 0) {
        console.error(`The catalog snapshot holds no ${label}; refusing to call it verified.`);
        return 1;
      }
    }
    const expected = await countCopyRows(readLines(dataPath));
    if (expected.size === 0) {
      console.error("The data dump holds no COPY blocks; refusing to call it verified.");
      return 1;
    }
    const query = buildCountQuery([...expected.keys()]);
    // This is the throwaway local database the backup was restored into, never
    // production, so its URL carries only the local default password.
    const psql = spawnSync(
      "psql",
      ["--no-psqlrc", "-v", "ON_ERROR_STOP=1", "-At", "-c", query, "--dbname", databaseUrl],
      { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
    );
    if (psql.status !== 0) {
      console.error(psql.stderr || "psql failed while counting restored rows.");
      return 1;
    }
    const result = compareCounts(expected, parseCountOutput(psql.stdout));
    const summary = formatSummary(result);
    process.stdout.write(summary);
    if (process.env.GITHUB_STEP_SUMMARY) {
      await appendFile(process.env.GITHUB_STEP_SUMMARY, `\n${summary}`);
    }
    // Runs even when row counts differ, so one drill reports both problems.
    const actualCatalog = readRestoredCatalog(databaseUrl);
    if (actualCatalog === null) return 1;
    const catalog = compareCatalogs(expectedCatalog, actualCatalog);
    const catalogSummary = formatCatalogSummary(catalog);
    process.stdout.write(`\n${catalogSummary}`);
    if (process.env.GITHUB_STEP_SUMMARY) {
      await appendFile(process.env.GITHUB_STEP_SUMMARY, `\n${catalogSummary}`);
    }
    return result.ok && catalog.ok ? 0 : 1;
  }
  console.error(
    "Usage: restore-check.mjs counts <data.sql> | filter <data.sql> <out.sql> <schemas>"
      + " | verify <data.sql> <database-url> <catalog-snapshot.json>",
  );
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
