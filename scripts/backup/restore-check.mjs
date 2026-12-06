#!/usr/bin/env node
// Proves that a backup restores, by comparing what the dump says it holds with
// what a fresh database holds after the restore.
//
//   node scripts/backup/restore-check.mjs counts <data.sql>
//     Prints {"schema.table": rows} for every COPY block in the data dump.
//   node scripts/backup/restore-check.mjs filter <data.sql> <out.sql> auth,public
//     Writes the dump restricted to those schemas and fails if a left-out
//     table holds rows.
//   node scripts/backup/restore-check.mjs verify <data.sql> <database-url>
//     Counts the same tables in the restored database and fails on a mismatch.
//
// Only table names and row counts are printed. Row data never reaches the log
// or the job summary.

import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { createReadStream, createWriteStream } from "node:fs";
import { appendFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";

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

function readLines(path) {
  return createInterface({
    input: createReadStream(path, { encoding: "utf8" }),
    crlfDelay: Infinity,
  });
}

async function main(argv) {
  const [command, dataPath, databaseUrl] = argv;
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
  if (command === "verify" && dataPath && databaseUrl) {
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
    return result.ok ? 0 : 1;
  }
  console.error(
    "Usage: restore-check.mjs counts <data.sql> | filter <data.sql> <out.sql> <schemas>"
      + " | verify <data.sql> <database-url>",
  );
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
