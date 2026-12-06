import assert from "node:assert/strict";
import test from "node:test";
import { readdir, readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

// Runs the plan generation migration and the real identity/consent helpers in
// PostgreSQL WASM. Surrounding tables are a minimal fixture.
let db;
const alice = "a1111111-1111-4111-8111-111111111111";
const bob = "b2222222-2222-4222-8222-222222222222";
const seoul = "c3333333-3333-4333-8333-333333333333";
const goal = { goal: "8주 동안 영어 회화, 평일 하루 60분", start_date: "2026-10-26" };
let consentVersion;

function extract(sql, name) {
  const start = sql.indexOf(`create or replace function public.${name}(`);
  const end = sql.indexOf("\n$$;", start);
  assert.ok(start >= 0 && end > start, name);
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
async function as(user, extra = {}) {
  await db.query("select set_config('request.jwt.claims', $1, false)", [
    JSON.stringify({ sub: user, app_metadata: { provider: "google", providers: ["google"] }, ...extra }),
  ]);
}
async function call(sql, params = []) {
  return (await db.query(sql, params)).rows[0]?.result;
}
const reserve = (key, payload = goal) =>
  call("select public.api_reserve_plan_generation($1::jsonb, $2) as result", [JSON.stringify(payload), key]);
const complete = (id, response = { plan: { project: { name: "p" } } }) =>
  call("select public.api_complete_plan_generation($1::uuid, $2::jsonb, $3::jsonb) as result", [
    id,
    JSON.stringify(response),
    JSON.stringify({ model: "claude-test", prompt_version: "v1", input_tokens: 10, output_tokens: 20 }),
  ]);
const release = (id) => call("select public.api_release_plan_generation($1::uuid) as result", [id]);
const status = () => call("select public.api_plan_generation_status() as result");
const accept = (version) => call("select public.api_accept_plan_generation_consent($1) as result", [version]);

test.before(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth; create schema extensions;
    create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
    create function extensions.digest(value bytea, algorithm text) returns bytea language sql immutable as $$ select sha256(value) $$;
    create table profiles(id uuid primary key, timezone text not null default 'UTC');
    create table account_consents(user_id uuid,terms_version text,privacy_version text);
    insert into profiles values ('${alice}','UTC'),('${bob}','Not/AZone'),('${seoul}','Asia/Seoul');
  `);
  const gpt = await readFile("supabase/migrations/20260802010000_gpt_roadmap_import.sql", "utf8");
  const initial = await readFile("supabase/migrations/20260726082843_20260726000000_molip_initial.sql", "utf8");
  for (const name of ["_molip_require_user", "_molip_require_google_web_user"]) await db.exec(extract(gpt, name));
  for (const name of ["_molip_current_legal_version", "api_require_current_consent"]) await db.exec(await latestDefinition(name));
  await db.exec(`insert into account_consents select id, public._molip_current_legal_version(), public._molip_current_legal_version() from profiles`);
  await db.exec(extract(initial, "_molip_request_hash"));
  await db.exec(await readFile("supabase/migrations/20261023010000_plan_generation.sql", "utf8"));
  await db.exec(await readFile("supabase/migrations/20261031010000_plan_generation_claude_consent.sql", "utf8"));
  consentVersion = (await db.query("select public._molip_plan_generation_consent_version() as v")).rows[0].v;
});
test.after(async () => { await db?.close(); });

test("generation needs the feature consent, at its current version", async () => {
  await as(alice);
  assert.equal((await status()).consent.accepted, false);
  await assert.rejects(reserve("consent-check-01"), /MOLIP_AI_CONSENT_REQUIRED/);
  await assert.rejects(accept("2000-01-01"), /MOLIP_VALIDATION/);
  const accepted = await accept(consentVersion);
  assert.equal(accepted.consent.accepted, true);
  assert.deepEqual(accepted.quota, { limit: 5, used: 0, remaining: 5, usage_date: accepted.quota.usage_date });
});

test("a consent given for the earlier provider no longer allows generation", async () => {
  assert.equal(consentVersion, "2026-10-31");
  await db.query(
    "insert into ai_feature_consents(user_id, feature, version) values ($1, 'plan_generation', '2026-10-23')",
    [seoul],
  );
  await as(seoul);
  assert.equal((await status()).consent.accepted, false);
  await assert.rejects(reserve("old-consent-01"), /MOLIP_AI_CONSENT_REQUIRED/);
  await db.query("delete from ai_feature_consents where user_id = $1", [seoul]);
});

test("five generations a day, then a quota error; release returns the unit", async () => {
  await as(alice);
  const ids = [];
  for (let index = 1; index <= 5; index += 1) {
    const reserved = await reserve(`daily-${index}-key`);
    assert.equal(reserved.replay, null);
    assert.equal(reserved.quota.remaining, 5 - index);
    ids.push(reserved.request_id);
  }
  await assert.rejects(reserve("daily-6-key"), /MOLIP_PLAN_QUOTA/);
  const released = await release(ids[4]);
  assert.equal(released.remaining, 1);
  // Releasing twice is harmless and the released key may run again.
  await release(ids[4]);
  const retried = await reserve("daily-5-key");
  assert.equal(retried.request_id, ids[4]);
  assert.equal(retried.quota.remaining, 0);
  await release(ids[4]);
});

test("a completed request replays its draft without using quota; reuse rules hold", async () => {
  await db.exec("delete from plan_generation_requests");
  await as(alice);
  const first = await reserve("replay-key-01");
  await assert.rejects(reserve("replay-key-01"), /already running/);
  const quota = await complete(first.request_id, { plan: { project: { name: "draft" } } });
  assert.equal(quota.used, 1);
  const replay = await reserve("replay-key-01");
  assert.deepEqual(replay.replay, { plan: { project: { name: "draft" } } });
  assert.equal(replay.quota.used, 1);
  await assert.rejects(reserve("replay-key-01", { ...goal, goal: "다른 목표" }), /different request/);
  await assert.rejects(complete(first.request_id), /MOLIP_NOT_FOUND/);
  const row = (await db.query("select input_tokens, output_tokens, model, request_hash is not null as hashed from plan_generation_requests where id = $1", [first.request_id])).rows[0];
  assert.deepEqual(row, { input_tokens: 10, output_tokens: 20, model: "claude-test", hashed: true });
  // The goal text itself is never stored.
  const stored = (await db.query("select row_to_json(item)::text as text from plan_generation_requests as item")).rows.map((item) => item.text).join("");
  assert.doesNotMatch(stored, /영어 회화/);
});

test("stale reservations stop counting, and old drafts and rows are cleared", async () => {
  await db.exec("delete from plan_generation_requests");
  await as(alice);
  for (let index = 1; index <= 5; index += 1) await reserve(`stale-${index}-key`);
  await db.exec("update plan_generation_requests set updated_at = clock_timestamp() - interval '11 minutes'");
  const fresh = await reserve("stale-6-key");
  assert.equal(fresh.quota.used, 1);
  await complete(fresh.request_id);
  await db.exec(`update plan_generation_requests set created_at = clock_timestamp() - interval '2 days' where id = '${fresh.request_id}'`);
  await db.exec(`insert into plan_generation_requests(user_id, idempotency_key, request_hash, usage_date, service_date, status, created_at)
    values ('${alice}', 'ancient-key-1', '\\x00', current_date - 40, current_date - 40, 'completed', clock_timestamp() - interval '40 days')`);
  await reserve("cleanup-trigger-key");
  const rows = (await db.query("select idempotency_key, response is null as cleared from plan_generation_requests order by idempotency_key")).rows;
  assert.equal(rows.some((row) => row.idempotency_key === "ancient-key-1"), false);
  assert.equal(rows.find((row) => row.idempotency_key === "stale-6-key").cleared, true);
  await assert.rejects(reserve("stale-6-key"), /expired/);
});

test("the service-wide cap applies across users, and users cannot touch each other's requests", async () => {
  await db.exec("delete from plan_generation_requests");
  await as(alice);
  const mine = await reserve("global-cap-alice");
  await db.exec("update plan_generation_settings set global_daily_limit = 1");
  await as(bob);
  await accept(consentVersion);
  await assert.rejects(reserve("global-cap-bob1"), /MOLIP_PLAN_CAPACITY/);
  await assert.rejects(complete(mine.request_id), /MOLIP_NOT_FOUND/);
  await release(mine.request_id);
  await as(alice);
  assert.equal((await status()).quota.used, 1, "bob's release did not free alice's unit");
  await db.exec("update plan_generation_settings set global_daily_limit = 300");
});

test("quota dates follow the profile time zone, with a UTC fallback", async () => {
  await db.exec("delete from plan_generation_requests");
  await as(seoul);
  await accept(consentVersion);
  const reserved = await reserve("seoul-date-key");
  const expected = (await db.query("select (clock_timestamp() at time zone 'Asia/Seoul')::date::text as d")).rows[0].d;
  assert.equal(reserved.quota.usage_date, expected);
  await as(bob);
  const fallback = (await db.query("select (clock_timestamp() at time zone 'UTC')::date::text as d")).rows[0].d;
  assert.equal((await status()).quota.usage_date, fallback);
});

test("action-client tokens, other providers and malformed input are rejected", async () => {
  await as(alice, { client_id: "mcp-client" });
  await assert.rejects(reserve("action-token-1"), /MOLIP_FORBIDDEN/);
  await as(alice, { app_metadata: { provider: "email", providers: ["email"] } });
  await assert.rejects(reserve("email-user-01"), /Google-only/);
  await as(alice);
  await assert.rejects(reserve("short"), /MOLIP_VALIDATION/);
  await assert.rejects(reserve("extra-field-1", { ...goal, saved: true }), /MOLIP_VALIDATION/);
  await assert.rejects(reserve("long-goal-key", { ...goal, goal: "가".repeat(2401) }), /MOLIP_VALIDATION/);
});

test("only authenticated users can call the RPCs, and the tables stay private", async () => {
  const privileges = (await db.query(`select
    has_function_privilege('anon', 'public.api_reserve_plan_generation(jsonb,text)', 'execute') as anon_reserve,
    has_function_privilege('authenticated', 'public.api_reserve_plan_generation(jsonb,text)', 'execute') as authed_reserve,
    has_function_privilege('authenticated', 'public._molip_plan_generation_quota(uuid,date)', 'execute') as authed_helper,
    has_table_privilege('authenticated', 'public.plan_generation_requests', 'select') as authed_select,
    has_table_privilege('authenticated', 'public.plan_generation_settings', 'update') as authed_settings`)).rows[0];
  assert.deepEqual(privileges, { anon_reserve: false, authed_reserve: true, authed_helper: false, authed_select: false, authed_settings: false });
});
