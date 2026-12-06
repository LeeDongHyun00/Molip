#!/usr/bin/env node
// Proves that a backup restores, by comparing what the dump says it holds with
// what a fresh database holds after the restore.
//
//   node scripts/backup/restore-check.mjs counts <data.sql>
//     Prints {"schema.table": rows} for every COPY block in the data dump.
//   node scripts/backup/restore-check.mjs verify <data.sql> <database-url>
//     Counts the same tables in the restored database and fails on a mismatch.
//
// Only table names and row counts are printed. Row data never reaches the log
// or the job summary.

import { spawnSync } from "node:child_process";
import { createReadStream } from "node:fs";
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
    "Usage: restore-check.mjs counts <data.sql> | verify <data.sql> <database-url>",
  );
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
