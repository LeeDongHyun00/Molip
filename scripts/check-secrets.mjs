// Fails when a tracked file looks like it holds a live credential.
//
//   node scripts/check-secrets.mjs
//
// The repository is meant to be safe to publish: keys live in GitHub
// environment secrets, Supabase function secrets and untracked .env files.
// GitHub's own push protection only covers public repositories, so this check
// runs in CI for every push and pull request. It reads tracked files only and
// prints the file, line and kind of match, never the value.

import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const MAX_BYTES = 2_000_000;

/** Credential shapes that have no reason to be in a tracked file. */
export const SECRET_PATTERNS = [
  ["Anthropic API key", /sk-ant-[A-Za-z0-9_-]{20,}/],
  ["OpenAI API key", /sk-(?:proj-)?[A-Za-z0-9]{32,}/],
  ["Google API key", /AIza[0-9A-Za-z_-]{35}/],
  ["Google OAuth client secret", /GOCSPX-[A-Za-z0-9_-]{20,}/],
  ["Supabase secret key", /sb_secret_[A-Za-z0-9_-]{10,}/],
  ["Supabase access token", /sbp_[a-f0-9]{40}/],
  ["GitHub token", /gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}/],
  ["Vercel token", /vercel_[A-Za-z0-9]{20,}/],
  ["Slack token", /xox[baprs]-[A-Za-z0-9-]{10,}/],
  ["private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  // A signed JWT. Supabase service_role and legacy anon keys have this shape.
  ["signed JWT", /eyJhbGciOi[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{30,}\.[A-Za-z0-9_-]{20,}/],
  // A database URL with a password, except the local development default.
  ["database URL with a password", /postgres(?:ql)?:\/\/[^:@/\s]+:(?!postgres@|password@|\$\{|<)[^@/\s]{6,}@/],
];

/** Tracked files that may only ever be examples. */
const ENV_FILE = /(^|\/)\.env(\.|$)/;
const ENV_EXAMPLE = /(^|\/)\.env\.example$/;

/** Returns `{ kind, line }` for each credential-shaped match in the text. */
export function findSecrets(text) {
  const hits = [];
  const lines = text.split("\n");
  lines.forEach((content, index) => {
    for (const [kind, pattern] of SECRET_PATTERNS) {
      if (pattern.test(content)) hits.push({ kind, line: index + 1 });
    }
  });
  return hits;
}

/** Checks tracked files under `root`. `files` can be injected for tests. */
export function checkRepository(root, files = trackedFiles(root)) {
  const problems = [];
  for (const file of files) {
    if (ENV_FILE.test(file) && !ENV_EXAMPLE.test(file)) {
      problems.push({ file, line: 0, kind: "tracked .env file" });
    }
    const absolute = path.join(root, file);
    let buffer;
    try {
      if (statSync(absolute).size > MAX_BYTES) continue;
      buffer = readFileSync(absolute);
    } catch {
      continue; // Deleted in the working tree, or a submodule entry.
    }
    if (buffer.includes(0)) continue; // Binary.
    for (const hit of findSecrets(buffer.toString("utf8"))) {
      problems.push({ file, ...hit });
    }
  }
  return problems;
}

function trackedFiles(root) {
  return execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
    .split("\0")
    .filter(Boolean);
}

function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const problems = checkRepository(root);
  if (!problems.length) {
    console.log("No credentials found in tracked files.");
    return;
  }
  for (const { file, line, kind } of problems) {
    console.error(`${file}${line ? `:${line}` : ""}: ${kind}`);
  }
  console.error(
    `\n${problems.length} possible credential(s) in tracked files. Remove the value, rotate the key, ` +
      "and keep it in an untracked .env file or a GitHub or Supabase secret.",
  );
  process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) main();
