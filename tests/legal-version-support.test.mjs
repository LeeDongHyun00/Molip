import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { createServer } from "vite";

import { BUILD_LEGAL_VERSION, createWorld } from "./e2e/support/backend.mjs";
import {
  currentLegalVersion,
  parseCurrentLegalVersion,
} from "./support/legal-version.mjs";

test("tests read the legal version that src/legal.ts exports", async () => {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    // Vite resolves /src from its root, which defaults to the working
    // directory; the repository root lets this test run from anywhere.
    root: fileURLToPath(new URL("..", import.meta.url)),
    server: { middlewareMode: true },
  });
  try {
    const legal = await vite.ssrLoadModule("/src/legal.ts");
    assert.equal(currentLegalVersion, legal.currentLegalVersion);
  } finally {
    await vite.close();
  }
});

test("the legal version parser takes one real date and rejects anything else", () => {
  const declare = (value) => `export const currentLegalVersion = "${value}";`;
  const source = (...lines) => `${lines.join("\n")}\n`;
  const rejects = (text, message) =>
    assert.throws(() => parseCurrentLegalVersion(text, "fixture.ts"), {
      name: "Error",
      message,
    });

  assert.equal(
    parseCurrentLegalVersion(
      source(declare("2027-01-18"), "", 'export type LegalPageKind = "terms";'),
    ),
    "2027-01-18",
  );
  // A CRLF checkout: under the m flag "$" also matches before "\r", which
  // JavaScript counts as a line terminator.
  assert.equal(
    parseCurrentLegalVersion(
      ['export type LegalPageKind = "terms";', declare("2031-05-06"), ""]
        .join("\r\n"),
    ),
    "2031-05-06",
  );

  rejects(
    source('export const legalVersion = "2027-01-18";'),
    /^fixture\.ts: expected exactly one line .*, found 0$/,
  );
  rejects(
    source(declare("2026-08-02"), declare("2027-01-18")),
    /^fixture\.ts: expected exactly one line .*, found 2$/,
  );
  rejects(
    source(declare("2026-8-2")),
    /^fixture\.ts: expected exactly one line .*, found 0$/,
  );
  rejects(
    source(declare("2026-02-30")),
    /^fixture\.ts: currentLegalVersion "2026-02-30" is not a real calendar date$/,
  );
  // Without an origin the error names the file the version comes from.
  assert.throws(() => parseCurrentLegalVersion(""), {
    message: /^src\/legal\.ts: .*, found 0$/,
  });
});

test("the browser tests' backend uses the legal version in force", () => {
  assert.equal(BUILD_LEGAL_VERSION, currentLegalVersion);
  const { profile } = createWorld();
  assert.equal(profile.consent_version, currentLegalVersion);
  assert.equal(profile.required_consent_version, currentLegalVersion);
});
