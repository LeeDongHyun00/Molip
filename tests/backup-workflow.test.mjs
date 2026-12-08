import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

// The privacy policy and docs/DATA_RETENTION.md describe this workflow. These
// checks fail when the workflow drifts from what users were told.
const workflow = await readFile(".github/workflows/backup.yml", "utf8");
const dumpScript = await readFile("scripts/backup/dump.sh", "utf8");
const encryptScript = await readFile("scripts/backup/encrypt.sh", "utf8");
const drillScript = await readFile("scripts/backup/restore-drill.sh", "utf8");
const checkScript = await readFile("scripts/backup/restore-check.mjs", "utf8");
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

// Files dump.sh writes, read from the script itself so a new one cannot be
// forgotten. migration-head.txt travels as the manifest's migration_head.
const dumpedFiles = [...new Set([...dumpScript.matchAll(/"\$out\/([\w.-]+)"/g)].map((m) => m[1]))]
  .filter((name) => name !== "migration-head.txt");

test("every file the dump writes is archived and listed in the manifest", async () => {
  assert.ok(dumpedFiles.includes("auth-triggers.sql"));
  assert.ok(dumpedFiles.includes("catalog-snapshot.json"));
  const dir = await mkdtemp(join(tmpdir(), "molip-encrypt-"));
  try {
    const work = join(dir, "dump");
    const bin = join(dir, "bin");
    await mkdir(work);
    await mkdir(bin);
    for (const name of [...dumpedFiles, "migration-head.txt"]) await writeFile(join(work, name), "");
    // Stand-ins: age passes the archive through unencrypted, and supabase only
    // reports its version for the manifest.
    await writeFile(
      join(bin, "age"),
      "#!/bin/sh\nwhile [ $# -gt 0 ]; do [ \"$1\" = --output ] && out=\"$2\"; shift; done\ncat > \"$out\"\n",
    );
    await writeFile(join(bin, "supabase"), "#!/bin/sh\necho 2.109.1\n");
    await chmod(join(bin, "age"), 0o755);
    await chmod(join(bin, "supabase"), 0o755);
    const archive = join(dir, "backup.tar.gz");
    const result = spawnSync("bash", ["scripts/backup/encrypt.sh", work, "age1test", archive], {
      encoding: "utf8",
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
    });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const archived = spawnSync("tar", ["-tzf", archive], { encoding: "utf8" }).stdout.split("\n").filter(Boolean);
    const manifest = JSON.parse(spawnSync("tar", ["-xzOf", archive, "manifest.json"], { encoding: "utf8" }).stdout);
    for (const name of dumpedFiles) {
      assert.ok(archived.includes(name), `${name} is archived`);
      assert.ok(manifest.files.includes(name), `${name} is listed in the manifest`);
    }
    assert.deepEqual(archived.sort(), [...manifest.files, "manifest.json"].sort());
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

/** The psql call in dump.sh that writes the named file. */
function dumpCommandFor(name) {
  const end = dumpScript.indexOf(`> "$out/${name}"`);
  assert.ok(end >= 0, `dump.sh writes ${name}`);
  return dumpScript.slice(dumpScript.lastIndexOf("psql ", end), end);
}

test("the dump and the restore check read the catalog with one query and the same flags", () => {
  const triggers = dumpCommandFor("auth-triggers.sql");
  const snapshot = dumpCommandFor("catalog-snapshot.json");
  // A failing statement must fail the dump before anything is uploaded.
  for (const command of [triggers, snapshot]) {
    assert.match(command, /^psql --no-psqlrc -At --quiet --variable ON_ERROR_STOP=1 /);
  }
  assert.match(triggers, /-c "set search_path = ''"/);
  assert.match(triggers, /'CREATE OR REPLACE TRIGGER '/);
  // Callers may run dump.sh from any directory, so the query is found beside
  // it, with CDPATH cleared so cd cannot print into the path.
  assert.match(
    dumpScript,
    /^script_dir="\$\(CDPATH= cd -- "\$\(dirname -- "\$\{BASH_SOURCE\[0\]\}"\)" && pwd\)"$/m,
  );
  assert.match(snapshot, /--file "\$script_dir\/catalog-snapshot\.sql"/);
  assert.match(checkScript, /new URL\("\.\/catalog-snapshot\.sql", import\.meta\.url\)/);
  assert.match(checkScript, /\["--no-psqlrc", "--quiet", "-v", "ON_ERROR_STOP=1", "-At", "-f", CATALOG_QUERY,/);
});

test("the restore drill loads the dump in the order that keeps grants, triggers and cron jobs", () => {
  const start = drillScript.indexOf("if ! psql ");
  const call = drillScript.slice(start, drillScript.indexOf("--dbname \"$local_db\"", start));
  assert.match(call, /--single-transaction/);
  assert.match(call, /--variable ON_ERROR_STOP=1/);
  const steps = [...call.matchAll(/--(?:file|command) ('[^']*'|\S+)/g)].map((m) => m[1]);
  assert.deepEqual(steps, [
    "\"$work/roles.sql\"",
    // Before schema.sql, or the new project's default grants widen what
    // migrations revoked; schema.sql's own default privileges come last.
    "scripts/backup/clear-default-privileges.sql",
    "\"$work/schema.sql\"",
    "'SET session_replication_role = replica'",
    "\"$work/data.app.sql\"",
    "'SET session_replication_role = origin'",
    "\"$work/auth-triggers.sql\"",
    "\"$work/cron-jobs.sql\"",
  ]);
  assert.match(
    drillScript,
    /\nnode scripts\/backup\/restore-check\.mjs verify "\$work\/data\.app\.sql" "\$local_db" "\$work\/catalog-snapshot\.json"\n/,
  );
});

test("a backup missing a restore fidelity file, or with an empty snapshot, fails before the drill stack starts", async () => {
  const dir = await mkdtemp(join(tmpdir(), "molip-drill-"));
  try {
    const bin = join(dir, "bin");
    const calls = join(dir, "supabase-calls");
    await mkdir(bin);
    // Records any call and stops there, so no real stack is ever started.
    await writeFile(join(bin, "supabase"), `#!/bin/sh\necho "$*" >> "${calls}"\nexit 99\n`);
    await chmod(join(bin, "supabase"), 0o755);
    /** Runs the drill on a backup holding every dumped file but `absent`. */
    const drill = async (label, { absent = null, snapshot = "" } = {}) => {
      const work = join(dir, label);
      await mkdir(work);
      for (const name of [...dumpedFiles, "data.app.sql"].filter((name) => name !== absent)) {
        await writeFile(join(work, name), name === "catalog-snapshot.json" ? snapshot : "");
      }
      return spawnSync("bash", ["scripts/backup/restore-drill.sh", work], {
        encoding: "utf8",
        env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, RUNNER_TEMP: dir },
      });
    };

    for (const absent of ["auth-triggers.sql", "cron-jobs.sql", "catalog-snapshot.json"]) {
      const result = await drill(`without-${absent}`, { absent, snapshot: "{}\n" });
      assert.equal(result.status, 1, result.stdout + result.stderr);
      assert.equal(
        result.stdout,
        `::error::The backup has no ${absent}; it predates the restore fidelity checks.\n`,
      );
    }
    const emptySnapshot = await drill("empty-snapshot");
    assert.equal(emptySnapshot.status, 1, emptySnapshot.stdout + emptySnapshot.stderr);
    assert.equal(emptySnapshot.stdout, "::error::The backup's catalog-snapshot.json is empty.\n");
    assert.equal(await readFile(calls, "utf8").catch(() => ""), "");
    assert.equal(
      await readFile(join(dir, "restore-drill", "supabase", "config.toml"), "utf8").catch(() => null),
      null,
      "nothing was prepared for the drill stack",
    );

    // Empty trigger and cron files pass this check; verify judges them later.
    const complete = await drill("complete", { snapshot: "{}\n" });
    assert.equal(complete.status, 99, complete.stdout + complete.stderr);
    assert.match(await readFile(calls, "utf8"), /^start --workdir /);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("restore errors are masked before they reach the log", async () => {
  assert.match(drillScript, /2> "\$errors"/);
  assert.match(drillScript, /grep -E 'ERROR:'/);
  assert.doesNotMatch(drillScript, /cat "\$errors"/);
  // The drill's own masking pipeline, run on errors a failed restore can print.
  const start = drillScript.indexOf("{ grep -E 'ERROR:' \"$errors\"");
  const pipeline = drillScript.slice(start, drillScript.indexOf("\n", drillScript.indexOf("| sed -E ", start)));
  const dir = await mkdtemp(join(tmpdir(), "molip-mask-"));
  try {
    const errors = join(dir, "errors");
    await writeFile(errors, [
      "psql:/backup/cron-jobs.sql:2: ERROR:  invalid schedule: 17 * * * * *x",
      "HINT:  Use cron format (e.g. 5 4 * * *), or interval format '[1-59] seconds'",
      "psql:/backup/data.app.sql:40: ERROR:  duplicate key value violates unique constraint \"users_pkey\"",
      "DETAIL:  Key (id)=(11111111-1111-4111-8111-111111111111) already exists.",
      "psql:/backup/data.app.sql:41: ERROR:  invalid input syntax for type uuid: \"jane@example.com\"",
      "psql:/backup/schema.sql:9: ERROR:  value 'secret-value' is out of range",
      "",
    ].join("\n"));
    const result = spawnSync("bash", ["-c", pipeline], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, errors },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, [
      "psql:/backup/cron-jobs.sql:2: ERROR:  invalid schedule: …",
      "psql:/backup/data.app.sql:40: ERROR:  duplicate key value violates unique constraint \"…\"",
      "psql:/backup/data.app.sql:41: ERROR:  invalid input syntax for type uuid: \"…\"",
      "psql:/backup/schema.sql:9: ERROR:  value '…' is out of range",
      "",
    ].join("\n"));
    assert.doesNotMatch(result.stdout, /\* \* \*|example\.com|secret-value|11111111-/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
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
