import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// The privacy policy and docs/DATA_RETENTION.md describe this workflow. These
// checks fail when the workflow drifts from what users were told.
const workflow = await readFile(".github/workflows/backup.yml", "utf8");

function stepIndex(name) {
  const index = workflow.indexOf(`- name: ${name}`);
  assert.ok(index >= 0, `missing step: ${name}`);
  return index;
}

test("backups are kept exactly 7 days, as the privacy policy states", () => {
  const retention = [...workflow.matchAll(/retention-days:\s*(\d+)/g)].map((m) => m[1]);
  assert.deepEqual(retention, ["7"]);
});

test("only the age-encrypted archive is uploaded", () => {
  assert.match(workflow, /age --encrypt --recipient "\$BACKUP_AGE_RECIPIENT"/);
  assert.match(workflow, /name="molip-backup-\$stamp\.tar\.gz\.age"/);
  assert.match(workflow, /path: \$\{\{ steps\.encrypt\.outputs\.path \}\}/);
  assert.doesNotMatch(workflow, /path:.*\.sql/);
});

test("the backup is uploaded before the restore drill and plaintext is always removed", () => {
  assert.ok(stepIndex("Upload encrypted backup") < stepIndex("Start an empty local Supabase for the restore drill"));
  const cleanup = workflow.slice(stepIndex("Remove plaintext copies and stop local services"));
  assert.match(cleanup, /if: always\(\)/);
  assert.match(cleanup, /rm -rf "\$RUNNER_TEMP\/molip-backup"/);
});

test("only main can reach the production credentials", () => {
  assert.match(workflow, /if: github\.ref == 'refs\/heads\/main'/);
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
  const restore = workflow.slice(stepIndex("Restore the backup into the empty database"));
  assert.match(restore, /2> "\$errors"/);
  assert.match(restore, /grep -E 'ERROR:'/);
  assert.doesNotMatch(restore, /cat "\$errors"/);
});
