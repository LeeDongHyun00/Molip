import { readFileSync } from "node:fs";

// src/legal.ts is the one source of the legal version in force, and the
// release that brings a revision into effect moves it to a new date. Tests
// read it from there instead of copying the date, so that release needs no
// test edits and no stale copy can keep passing. The read is synchronous
// because playwright.config.mjs imports the browser tests' backend while it
// loads, and it reads the source text because neither Node nor Playwright can
// import TypeScript without Vite.

export const LEGAL_SOURCE_URL = new URL("../../src/legal.ts", import.meta.url);

/** True only for a real calendar date written as YYYY-MM-DD. */
function isCalendarDate(value) {
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.toISOString().slice(0, 10) === value;
}

/**
 * The value of the single `export const currentLegalVersion = "YYYY-MM-DD";`
 * line in `source`. Throws, naming `origin`, when there is not exactly one
 * such line or its value is not a real date, so a reworded declaration fails
 * loudly instead of handing the tests an empty or stale version.
 */
export function parseCurrentLegalVersion(source, origin = "src/legal.ts") {
  const declarations = [
    ...source.matchAll(
      /^export const currentLegalVersion = "(\d{4}-\d{2}-\d{2})";$/gm,
    ),
  ];
  if (declarations.length !== 1) {
    throw new Error(
      `${origin}: expected exactly one line \`export const currentLegalVersion = "YYYY-MM-DD";\`, found ${declarations.length}`,
    );
  }
  const version = declarations[0][1];
  if (!isCalendarDate(version)) {
    throw new Error(
      `${origin}: currentLegalVersion "${version}" is not a real calendar date`,
    );
  }
  return version;
}

export const currentLegalVersion = parseCurrentLegalVersion(
  readFileSync(LEGAL_SOURCE_URL, "utf8"),
);
