import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { checkRepository, findSecrets } from "../scripts/check-secrets.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// Fake values, assembled at run time so this file never holds a matching string.
const fake = (prefix, length, alphabet = "aB3dE5fG7hJ9kL1mN") =>
  prefix + Array.from({ length }, (_, index) => alphabet[index % alphabet.length]).join("");

test("credential-shaped strings are found by kind and line, without the value", () => {
  const samples = [
    ["Anthropic API key", fake("sk-ant-" + "api03-", 60)],
    ["Google API key", fake("AI" + "za", 35)],
    ["Supabase secret key", fake("sb_" + "secret_", 30)],
    ["GitHub token", fake("gh" + "p_", 36)],
    ["private key", "-----BEGIN RSA " + "PRIVATE KEY-----"],
    ["signed JWT", [fake("eyJhbGci" + "Oi", 20), fake("", 40), fake("", 30)].join(".")],
    ["database URL with a password", "postgresql://app:" + fake("", 16) + "@db.example.com:5432/app"],
  ];
  for (const [kind, value] of samples) {
    const hits = findSecrets(`# config\nKEY=${value}\n`);
    assert.deepEqual(hits, [{ kind, line: 2 }], kind);
  }
});

test("placeholders, publishable keys and the local database default are not flagged", () => {
  const harmless = [
    "ANTHROPIC_API_KEY=",
    "ANTHROPIC_API_KEY=sk-ant-…",
    "VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_" + fake("", 30),
    "DATABASE_URL=postgresql://postgres:postgres@localhost:5432/molip",
    "DATABASE_URL=postgresql://user:${DB_PASSWORD}@db.example.com/app",
    "VITE_GOOGLE_CLIENT_ID=1234567890-abc.apps.googleusercontent.com",
  ];
  assert.deepEqual(findSecrets(harmless.join("\n")), []);
});

test("a tracked .env file is a problem even when it holds no key; .env.example is not", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "molip-secrets-"));
  try {
    await writeFile(path.join(dir, ".env.example"), "ANTHROPIC_API_KEY=\n");
    await writeFile(path.join(dir, ".env.local"), "PORT=3000\n");
    await writeFile(path.join(dir, "notes.md"), `key: ${fake("sk-ant-" + "api03-", 60)}\n`);
    const problems = checkRepository(dir, [".env.example", ".env.local", "notes.md", "missing.txt"]);
    assert.deepEqual(problems, [
      { file: ".env.local", line: 0, kind: "tracked .env file" },
      { file: "notes.md", line: 1, kind: "Anthropic API key" },
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("this repository's tracked files hold no credentials", () => {
  assert.deepEqual(checkRepository(root), []);
});
