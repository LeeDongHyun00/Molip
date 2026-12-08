import { readdir, readFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";

// PGlite tests run function bodies from supabase/migrations instead of copies
// of them. A later migration can redefine a function (a legal revision moves
// the consent version; 20261208100000 changed _molip_require_user), and a test
// that names the file it reads a body from goes on testing the old body after
// that. Tests therefore load functions by name from the latest migration that
// defines them, so the same test code runs whichever migrations are present.
//
// Limits, kept because the migrations need no more:
// - A definition is found by `create [or replace] function public.<name>(`
//   alone. Overloads of one name are not told apart, and `drop function` is
//   ignored: a dropped function is still found where it was last defined.
// - Bodies must be dollar-quoted ($$ or $tag$). A definition that reaches a
//   ";" before its opening tag (`begin atomic`, `as 'select 1'`, `return 1`)
//   throws instead of being cut through to a later statement's dollar quote.
// - Functions defined inside a migration that a test executes whole are not
//   re-checked. tests/browser-import-db.test.mjs executes
//   20261005010000_roadmap_import_numeric_casts.sql, which also defines
//   api_import_gpt_roadmap; the migration that brings the held legal revision
//   into effect redefines it, but that test never calls it. None of the
//   migrations the DB tests execute whole redefines a function they load by
//   name (checked with grep across supabase/migrations). Keep it that way, or
//   load such a function by name after the migration that is executed whole.
// - Files are read from the directory given, never from the working
//   directory, so the tests run from anywhere.

export const MIGRATIONS_URL = new URL("../../supabase/migrations/", import.meta.url);

const FUNCTION_NAME = /^[a-z_][a-z0-9_]*$/;
const MIGRATION_FILE = /^[^/\\]+\.sql$/;
// A dollar-quote tag: $$ or $tag$, where a tag is an identifier without "$".
const DOLLAR_TAG = /\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/;
const LEGAL_VERSION = /^\d{4}-\d{2}-\d{2}$/;

function directoryPath(directory) {
  if (directory instanceof URL) return fileURLToPath(directory);
  if (typeof directory === "string" && isAbsolute(directory)) return directory;
  throw new TypeError(
    `the migrations directory must be a file URL or an absolute path, not ${JSON.stringify(directory)}`,
  );
}

function headerPattern(name) {
  if (typeof name !== "string" || !FUNCTION_NAME.test(name)) {
    throw new TypeError(`not a plain function name: ${JSON.stringify(name)}`);
  }
  return new RegExp(String.raw`create\s+(?:or\s+replace\s+)?function\s+public\.${name}\s*\(`, "gi");
}

// The first definition of public.<name> that starts at or after `from`, as
// { start, end } with `end` just past its terminating ";", or null when there
// is none. The body ends at the tag that opened it, so "$$" or ";" inside a
// "$tag$" body does not end it early. A ";" before the opening tag ends the
// definition first, so that tag is not its body's but a later statement's.
function findDefinition(sql, name, from, origin) {
  const header = headerPattern(name);
  header.lastIndex = from;
  const match = header.exec(sql);
  if (!match) return null;
  const tag = new RegExp(DOLLAR_TAG.source, "g");
  tag.lastIndex = header.lastIndex;
  const open = tag.exec(sql);
  if (open && sql.slice(header.lastIndex, open.index).includes(";")) {
    throw new Error(`${origin}: public.${name} has no dollar-quoted body`);
  }
  const close = open ? sql.indexOf(open[0], tag.lastIndex) : -1;
  const end = close >= 0 ? sql.indexOf(";", close + open[0].length) : -1;
  if (end < 0) throw new Error(`${origin}: cannot find the end of public.${name}`);
  return { start: match.index, end: end + 1 };
}

/** The `*.sql` file names in `directory`, oldest first by their timestamp prefix. */
async function migrationFiles(directory) {
  return (await readdir(directoryPath(directory))).filter((file) => file.endsWith(".sql")).sort();
}

/**
 * The text of the migration `file`, a bare `*.sql` name inside `directory`
 * (a file URL or an absolute path).
 */
export async function readMigration(file, { directory = MIGRATIONS_URL } = {}) {
  if (typeof file !== "string" || !MIGRATION_FILE.test(file)) {
    throw new TypeError(`readMigration takes a bare *.sql file name, not ${JSON.stringify(file)}`);
  }
  return readFile(join(directoryPath(directory), file), "utf8");
}

/**
 * The first definition of public.<name> in `sql`, from "create" through the
 * ";" after the closing dollar quote. `origin` names the source in errors.
 */
export function extractFunction(sql, name, origin = "<sql>") {
  const found = findDefinition(sql, name, 0, origin);
  if (!found) throw new Error(`${origin}: does not define public.${name}`);
  return sql.slice(found.start, found.end);
}

/**
 * The definition of public.<name> that runs after every migration in
 * `directory`: from the latest file that defines it, that file's last
 * definition. Returns { file, sql }; when no file defines it, throws, or
 * returns null if `optional`.
 */
export async function latestDefinition(name, { directory = MIGRATIONS_URL, optional = false } = {}) {
  headerPattern(name);
  for (const file of (await migrationFiles(directory)).reverse()) {
    const sql = await readMigration(file, { directory });
    let last = null;
    for (let found = findDefinition(sql, name, 0, file); found; found = findDefinition(sql, name, found.end, file)) {
      last = found;
    }
    if (last) return { file, sql: sql.slice(last.start, last.end) };
  }
  if (optional) return null;
  throw new Error(`no migration defines public.${name}`);
}

async function execDefinition(db, name, { file, sql }) {
  try {
    await db.exec(sql);
  } catch (error) {
    throw new Error(`${file}: cannot create public.${name}: ${error.message}`, { cause: error });
  }
}

/**
 * Creates each function in `names`, in order, from its latest definition.
 * Returns which file each came from, as [{ name, file }].
 */
export async function loadFunctions(db, names, { directory = MIGRATIONS_URL } = {}) {
  const loaded = [];
  for (const name of names) {
    const definition = await latestDefinition(name, { directory });
    await execDefinition(db, name, definition);
    loaded.push({ name, file: definition.file });
  }
  return loaded;
}

/**
 * Creates the consent status and check from their latest definitions. A legal
 * revision may add or remove `_molip_current_legal_version()`, which the
 * other two then read, so it is created first, and only when a migration
 * defines it. The status is `language sql`, so the fixture must already have
 * what it reads: `_molip_require_user()` and `account_consents.accepted_at`.
 * Returns { helper } telling whether the helper was created.
 */
export async function loadConsentFunctions(db, { directory = MIGRATIONS_URL } = {}) {
  const helper = await latestDefinition("_molip_current_legal_version", { directory, optional: true });
  if (helper) await execDefinition(db, "_molip_current_legal_version", helper);
  await loadFunctions(db, ["api_current_consent_status", "api_require_current_consent"], { directory });
  return { helper: helper !== null };
}

/**
 * The legal version ("YYYY-MM-DD") the loaded consent status requires, read
 * as the Google user `userId`, so tests consent to it instead of naming a
 * date that the next revision makes stale. The session's JWT claims are
 * restored afterwards, so a signed-in caller keeps its identity; claims that
 * were never set are left empty ('').
 */
export async function requiredLegalVersion(db, userId) {
  const saved = (await db.query(
    "select coalesce(current_setting('request.jwt.claims', true), '') as claims",
  )).rows[0].claims;
  const claims = { sub: userId, app_metadata: { provider: "google", providers: ["google"] } };
  let version;
  try {
    await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify(claims)]);
    version = (await db.query(
      "select public.api_current_consent_status() ->> 'required_version' as version",
    )).rows[0].version;
  } finally {
    await db.query("select set_config('request.jwt.claims', $1, false)", [saved]);
  }
  if (typeof version !== "string" || !LEGAL_VERSION.test(version)) {
    throw new Error(`api_current_consent_status() requires ${JSON.stringify(version)}, not a YYYY-MM-DD version`);
  }
  return version;
}
