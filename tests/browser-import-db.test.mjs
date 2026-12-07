import assert from "node:assert/strict";
import test from "node:test";
import { readdir, readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

// Runs the actual migration and identity/consent helpers in PostgreSQL WASM.
// The surrounding tables are a minimal fixture, not a full Supabase instance.
let db;
const alice = "a1111111-1111-4111-8111-111111111111";
const bob = "b2222222-2222-4222-8222-222222222222";
const payload = { project: { name: "브라우저 검증" }, stages: [{ title: "준비", tasks: [{ title: "첫 할 일", estimate_minutes: 20 }] }] };
function extract(sql, name) {
  const start = sql.indexOf(`create or replace function public.${name}(`);
  const end = sql.indexOf("\n$$;", start);
  assert.ok(start >= 0 && end > start);
  return sql.slice(start, end + 4);
}
// A legal revision redefines the consent helpers in a new migration, so read
// the newest definition instead of naming the file.
async function latestDefinition(name) {
  const marker = `create or replace function public.${name}(`;
  const files = (await readdir("supabase/migrations")).filter((file) => file.endsWith(".sql")).sort().reverse();
  for (const file of files) {
    const sql = await readFile(`supabase/migrations/${file}`, "utf8");
    if (sql.includes(marker)) return extract(sql.slice(sql.lastIndexOf(marker)), name);
  }
  throw new Error(`no migration defines ${name}`);
}
async function identity(user = alice, extra = {}) {
  await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub: user, app_metadata: { provider: "google", providers: ["google"] }, ...extra })]);
}
async function run(value = payload, key = "browser-test-0001") {
  const result = await db.query("select public.api_import_browser_roadmap($1::jsonb, $2) as result", [JSON.stringify(value), key]);
  return result.rows[0].result;
}
test.before(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth; create schema extensions;
    create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
    create function extensions.digest(value bytea, algorithm text) returns bytea language sql immutable as $$ select sha256(value) $$;
    create table profiles(id uuid primary key);
    create table account_consents(user_id uuid,terms_version text,privacy_version text);
    create table projects(id uuid primary key default gen_random_uuid(),user_id uuid references profiles(id),name text,color text);
    create table roadmap_stages(id uuid primary key default gen_random_uuid(),user_id uuid,project_id uuid references projects(id),title text,description text,start_date date,target_date date,position bigint);
    create table tasks(id uuid primary key default gen_random_uuid(),user_id uuid,project_id uuid references projects(id),roadmap_stage_id uuid references roadmap_stages(id),roadmap_position bigint,title text,notes text,estimate_minutes integer,priority smallint,scheduled_date date);
    create table idempotency_keys(user_id uuid,key text,method text,path text,request_hash bytea,status_code integer,response_body jsonb,resource_kind text,resource_id uuid,created_at timestamptz default clock_timestamp(),expires_at timestamptz default clock_timestamp()+interval '24 hours',primary key(user_id,key));
    insert into profiles values ('${alice}'),('${bob}');
  `);
  const original = await readFile("supabase/migrations/20260802010000_gpt_roadmap_import.sql", "utf8");
  const initial = await readFile("supabase/migrations/20260726082843_20260726000000_molip_initial.sql", "utf8");
  for (const name of ["_molip_require_user", "_molip_require_google_web_user"]) await db.exec(extract(original, name));
  for (const name of ["_molip_current_legal_version", "api_require_current_consent"]) await db.exec(await latestDefinition(name));
  await db.exec(`insert into account_consents select id, public._molip_current_legal_version(), public._molip_current_legal_version() from profiles`);
  await db.exec(extract(initial, "_molip_request_hash"));
  await db.exec(await readFile("supabase/migrations/20260930010000_browser_roadmap_import.sql", "utf8"));
  await db.exec(await readFile("supabase/migrations/20261005010000_roadmap_import_numeric_casts.sql", "utf8"));
  await identity();
});
test.after(async () => { await db?.close(); });
test("creates one atomic roadmap and identical retry returns same project", async () => {
  const first = await run(), second = await run();
  assert.equal(first.project.id, second.project.id);
  assert.deepEqual(first.created, { stages: 1, tasks: 1 });
  assert.equal((await db.query("select count(*)::int as n from projects")).rows[0].n, 1);
  assert.equal((await db.query("select user_id from tasks")).rows[0].user_id, alice);
});
test("same key with changed payload is rejected", async () => {
  await assert.rejects(run({ ...payload, project: { name: "changed" } }), /MOLIP_CONFLICT/);
});
test("invalid final task creates no partial project or stage", async () => {
  const before = (await db.query("select count(*)::int as n from projects")).rows[0].n;
  const invalid = structuredClone(payload); invalid.stages[0].tasks.push({ title: "invalid", scheduled_date: "2026-02-30" });
  await assert.rejects(run(invalid, "browser-invalid-0001"), /MOLIP_VALIDATION/);
  assert.equal((await db.query("select count(*)::int as n from projects")).rows[0].n, before);
});
test("rejects action identities, non-Google identities and absent session", async () => {
  await identity(alice, { client_id: "mcp-client" }); await assert.rejects(run(payload,"browser-auth-001"), /MOLIP_FORBIDDEN/);
  await identity(alice, { app_metadata: { provider:"email", providers:["email"] } }); await assert.rejects(run(payload,"browser-auth-002"), /Google-only/);
  await identity(null); await assert.rejects(run(payload,"browser-auth-003"), /MOLIP_AUTH/);
  await identity();
});
test("requires current consent", async () => {
  // 2026-08-02 is the document pair the current revision replaced.
  await db.query("update account_consents set terms_version='2026-08-02' where user_id=$1",[bob]); await identity(bob);
  await assert.rejects(run(payload,"browser-consent-01"), /MOLIP_CONSENT_REQUIRED/);
  await db.query("update account_consents set terms_version=public._molip_current_legal_version() where user_id=$1",[bob]); await identity();
});
test("same key is isolated per user and cannot overwrite existing data", async () => {
  await identity(bob); const created=await run();
  assert.equal((await db.query("select user_id from projects where id=$1",[created.project.id])).rows[0].user_id,bob);
  const invalid=structuredClone(payload); invalid.project.id=created.project.id;
  await assert.rejects(run(invalid,"browser-overwrite-1"), /MOLIP_VALIDATION/);
  await identity();
});
test("anonymous has no EXECUTE permission, authenticated does", async () => {
  const result = await db.query("select has_function_privilege('anon','public.api_import_browser_roadmap(jsonb,text)','execute') as anon, has_function_privilege('authenticated','public.api_import_browser_roadmap(jsonb,text)','execute') as authed");
  assert.deepEqual(result.rows[0],{anon:false,authed:true});
});
test("integral numbers written with a fraction are stored instead of failing with 22P02", async () => {
  await identity(bob);
  // JSON.stringify would print 30 and 2, so send the raw text a direct RPC caller could.
  const raw = '{"project":{"name":"소수점 숫자"},"stages":[{"title":"준비","tasks":[{"title":"정리","estimate_minutes":30.0,"priority":2.0}]}]}';
  const result = (await db.query("select public.api_import_browser_roadmap($1::jsonb, $2) as result", [raw, "browser-fraction-01"])).rows[0].result;
  const task = (await db.query("select estimate_minutes, priority from tasks where project_id=$1", [result.project.id])).rows[0];
  assert.deepEqual(task, { estimate_minutes: 30, priority: 2 });
  await assert.rejects(
    db.query("select public.api_import_browser_roadmap($1::jsonb, $2)", [raw.replace("30.0", "30.5"), "browser-fraction-02"]),
    /MOLIP_VALIDATION/,
  );
  await identity();
});
test("rate limit caps new imports while an idempotent retry remains available", async () => {
  for(let i=1;i<10;i++) await run(payload,`browser-rate-${i.toString().padStart(4,"0")}`);
  await assert.rejects(run(payload,"browser-rate-over"), /MOLIP_RATE_LIMIT/);
  assert.equal((await run()).created.tasks,1);
});
