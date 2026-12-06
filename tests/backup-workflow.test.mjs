import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import test from "node:test";

// The privacy policy and docs/DATA_RETENTION.md describe this workflow. These
// checks fail when the workflow drifts from what users were told.
const workflow = await readFile(".github/workflows/backup.yml", "utf8");
const encryptScript = await readFile("scripts/backup/encrypt.sh", "utf8");
const drillScript = await readFile("scripts/backup/restore-drill.sh", "utf8");
const productionJob = workflow.slice(workflow.indexOf("\n  backup:\n"), workflow.indexOf("\n  backups-off:\n"));
const rehearsalJob = workflow.slice(workflow.indexOf("\n  rehearsal:\n"));
const offJob = workflow.slice(workflow.indexOf("\n  backups-off:\n"), workflow.indexOf("\n  rehearsal:\n"));

function stepIndex(name) {
  const index = workflow.indexOf(`- name: ${name}`);
  assert.ok(index >= 0, `missing step: ${name}`);
  return index;
}

test("backups are kept exactly 7 days, as the privacy policy states", () => {
  const retention = [...workflow.matchAll(/retention-days:\s*(\d+)/g)].map((m) => m[1]);
  assert.deepEqual(retention, ["7"]);
});

test("production backups stay off until the operator turns them on", () => {
  assert.match(productionJob, /vars\.BACKUP_ENABLED == 'true'/);
  assert.match(offJob, /if: github\.event_name != 'pull_request' && vars\.BACKUP_ENABLED != 'true'/);
  assert.match(offJob, /::warning::Production backups are off/);
  assert.doesNotMatch(offJob, /secrets\.|environment:/);
});

test("only the age-encrypted archive is uploaded", () => {
  assert.match(encryptScript, /age --encrypt --recipient "\$recipient"/);
  assert.match(productionJob, /name="molip-backup-\$\(date -u \+%Y%m%dT%H%M%SZ\)\.tar\.gz\.age"/);
  assert.match(productionJob, /path: \$\{\{ steps\.encrypt\.outputs\.path \}\}/);
  assert.doesNotMatch(workflow, /path:.*\.sql/);
});

test("the backup is uploaded before the restore drill and plaintext is always removed", () => {
  assert.ok(stepIndex("Upload encrypted backup") < stepIndex("Restore drill in an empty local Supabase"));
  const cleanup = workflow.slice(stepIndex("Remove plaintext copies and stop local services"));
  assert.match(cleanup, /if: always\(\)/);
  assert.match(cleanup, /rm -rf "\$RUNNER_TEMP\/molip-backup"/);
});

test("only main can reach the production credentials", () => {
  assert.match(productionJob, /if: github\.ref == 'refs\/heads\/main' && vars\.BACKUP_ENABLED == 'true'/);
  assert.match(workflow, /environment: backup/);
  assert.match(workflow, /permissions:\n  contents: read/);
});

test("every action is pinned to a full commit SHA", () => {
  const uses = [...workflow.matchAll(/uses:\s*(\S+)/g)].map((m) => m[1]);
  assert.ok(uses.length > 0);
  for (const reference of uses) {
    assert.match(reference, /@[0-9a-f]{40}$/, reference);
  }
});

test("restore errors are masked before they reach the log", () => {
  assert.match(drillScript, /2> "\$errors"/);
  assert.match(drillScript, /grep -E 'ERROR:'/);
  assert.doesNotMatch(drillScript, /cat "\$errors"/);
});

test("the rehearsal runs the production scripts without any production access", () => {
  assert.match(rehearsalJob, /if: github\.event_name == 'pull_request'/);
  for (const forbidden of [/secrets\./, /vars\./, /environment:/, /upload-artifact/]) {
    assert.doesNotMatch(rehearsalJob, forbidden);
  }
  for (const script of ["dump.sh", "encrypt.sh", "restore-drill.sh"]) {
    assert.match(productionJob, new RegExp(`scripts/backup/${script.replace(".", "\\.")}`));
    assert.match(rehearsalJob, new RegExp(`scripts/backup/${script.replace(".", "\\.")}`));
  }
  // The rehearsal restores from the decrypted archive, not the plaintext dump.
  assert.match(rehearsalJob, /age --decrypt/);
  assert.match(rehearsalJob, /restore-drill\.sh "\$RUNNER_TEMP\/restored"/);
});

function checkStepScript() {
  const lines = workflow.slice(stepIndex("Check backup configuration")).split("\n");
  const start = lines.findIndex((line) => line.trim() === "run: |");
  const body = [];
  for (const line of lines.slice(start + 1)) {
    if (line.trim() && !line.startsWith("          ")) break;
    body.push(line.slice(10));
  }
  return body.join("\n");
}

const recipient = `age1${"q".repeat(58)}`;
const pooler = "aws-0-ap-northeast-1.pooler.supabase.com:5432/postgres";
// Built at runtime so no literal in this file looks like a real credential to
// scripts/check-secrets.mjs.
const dbUrl = (password, host = pooler, user = "postgres.abc") =>
  `postgresql://${user}${password === null ? "" : `:${password}`}@${host}`;

function runCheck(env) {
  return spawnSync("bash", ["-c", checkStepScript()], {
    encoding: "utf8",
    env: { PATH: process.env.PATH, ...env },
  });
}

test("the configuration check accepts a percent-encoded session pooler URL", () => {
  const result = runCheck({
    BACKUP_DATABASE_URL: dbUrl("p%40ss%23w0rd%21"),
    BACKUP_AGE_RECIPIENT: recipient,
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.doesNotMatch(result.stdout, /::(error|warning)::/);
});

test("the configuration check explains each misconfiguration before any connection", () => {
  const cases = [
    [{ BACKUP_DATABASE_URL: dbUrl("p@ss"), BACKUP_AGE_RECIPIENT: recipient }, /Percent-encode/],
    [{ BACKUP_DATABASE_URL: dbUrl("pa#ss"), BACKUP_AGE_RECIPIENT: recipient }, /Percent-encode/],
    [{ BACKUP_DATABASE_URL: dbUrl("pa/ss"), BACKUP_AGE_RECIPIENT: recipient }, /Percent-encode/],
    [{ BACKUP_DATABASE_URL: dbUrl("50%off"), BACKUP_AGE_RECIPIENT: recipient }, /Percent-encode/],
    [{ BACKUP_DATABASE_URL: dbUrl("[YOUR-PASSWORD]"), BACKUP_AGE_RECIPIENT: recipient }, /Replace \[YOUR-PASSWORD\]/],
    [{ BACKUP_DATABASE_URL: dbUrl(null), BACKUP_AGE_RECIPIENT: recipient }, /has no password/],
    [{ BACKUP_DATABASE_URL: dbUrl("pw", "aws-0-ap-northeast-1.pooler.supabase.com:6543/postgres"), BACKUP_AGE_RECIPIENT: recipient }, /port 5432/],
    [{ BACKUP_DATABASE_URL: dbUrl("pw"), BACKUP_AGE_RECIPIENT: "" }, /Missing: variable BACKUP_AGE_RECIPIENT/],
    [{ BACKUP_DATABASE_URL: dbUrl("pw"), BACKUP_AGE_RECIPIENT: `AGE-SECRET-KEY-1${"Q".repeat(58)}` }, /never the private key/],
  ];
  for (const [env, message] of cases) {
    const result = runCheck(env);
    assert.equal(result.status, 1, `${env.BACKUP_DATABASE_URL} should fail`);
    assert.match(result.stdout, message);
    assert.doesNotMatch(result.stdout, /p@ss|pa#ss|pa\/ss|50%off/, "the secret never reaches the log");
  }
});

test("a direct database host passes with an IPv4 warning", () => {
  const result = runCheck({
    BACKUP_DATABASE_URL: dbUrl("pw", "db.abc.supabase.co:5432/postgres", "postgres"),
    BACKUP_AGE_RECIPIENT: recipient,
  });
  assert.equal(result.status, 0);
  assert.match(result.stdout, /::warning::.*IPv4/);
});
