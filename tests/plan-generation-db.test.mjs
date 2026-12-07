import assert from "node:assert/strict";
import test from "node:test";
import { readdir, readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

// Runs the plan generation migrations and the real identity/consent helpers in
// PostgreSQL WASM. Surrounding tables are a minimal fixture. The push reminder
// migration is loaded too: it adds consent withdrawal and the hourly purge
// that enforces draft and record retention for every user.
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
    create role anon; create role authenticated; create role service_role;
    create schema auth; create schema extensions;
    create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
    create function extensions.digest(value bytea, algorithm text) returns bytea language sql immutable as $$ select sha256(value) $$;
    create table profiles(id uuid primary key, timezone text not null default 'UTC');
    create table tasks(
      id uuid primary key, user_id uuid, scheduled_date date, planned_start_time time,
      reminder_enabled boolean not null default false, reminder_offset_minutes integer,
      completed_at timestamptz, deleted_at timestamptz, unique (id, user_id)
    );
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
  await db.exec(await readFile("supabase/migrations/20261207100000_push_reminders.sql", "utf8"));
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

const withdraw = () => call("select public.api_withdraw_plan_generation_consent() as result");
const consenting = async () =>
  (await db.query("select user_id from ai_feature_consents where feature = 'plan_generation'")).rows.map((row) => row.user_id);

test("the server AI consent can be withdrawn at any time, and only the caller's goes", async () => {
  await as(bob);
  await accept(consentVersion);
  await as(alice);
  await accept(consentVersion);
  await withdraw();
  await withdraw();
  assert.equal((await status()).consent.accepted, false);
  await assert.rejects(reserve("withdrawn-key-01"), /MOLIP_AI_CONSENT_REQUIRED/);
  assert.equal((await consenting()).includes(alice), false);
  assert.equal((await consenting()).includes(bob), true, "another user's consent stays");
  // Withdrawing needs neither the current legal consent nor a feature consent.
  await db.query("update account_consents set terms_version = '2026-08-02' where user_id = $1", [bob]);
  await as(bob);
  await withdraw();
  await withdraw();
  assert.equal((await consenting()).includes(bob), false);
  await db.query("update account_consents set terms_version = privacy_version where user_id = $1", [bob]);
  await as(alice, { client_id: "mcp-client" });
  await assert.rejects(withdraw(), /MOLIP_FORBIDDEN/);
});

test("withdrawing deletes the caller's drafts at once; records and other users' drafts stay", async () => {
  await db.exec("delete from plan_generation_requests");
  for (const user of [alice, bob]) {
    await as(user);
    await accept(consentVersion);
  }
  await as(alice);
  const mine = await reserve("withdraw-draft-01");
  await complete(mine.request_id, { plan: { project: { name: "alice draft" } } });
  await reserve("withdraw-running-02");
  await as(bob);
  const theirs = await reserve("withdraw-draft-03");
  await complete(theirs.request_id, { plan: { project: { name: "bob draft" } } });
  await as(alice);
  await withdraw();
  const stored = async () => (await db.query(`select idempotency_key as key, status, response is not null as draft, input_tokens
    from plan_generation_requests order by idempotency_key`)).rows;
  assert.deepEqual(await stored(), [
    { key: "withdraw-draft-01", status: "completed", draft: false, input_tokens: 10 },
    { key: "withdraw-draft-03", status: "completed", draft: true, input_tokens: 10 },
    { key: "withdraw-running-02", status: "reserved", draft: false, input_tokens: null },
  ]);
  await withdraw();
  assert.equal((await stored()).length, 3, "withdrawing again deletes no record");
  await as(bob);
  await accept(consentVersion);
  const replay = await reserve("withdraw-draft-03");
  assert.deepEqual(replay.replay, { plan: { project: { name: "bob draft" } } }, "another user's draft still replays");
});

test("a generation that finishes after withdrawal keeps its record and quota unit but stores no draft", async () => {
  await db.exec("delete from plan_generation_requests");
  await as(alice);
  await accept(consentVersion);
  const stored = async (key) => (await db.query(`select status, response, model, prompt_version, input_tokens, output_tokens
    from plan_generation_requests where idempotency_key = $1`, [key])).rows;
  const record = { status: "completed", model: "claude-test", prompt_version: "v1", input_tokens: 10, output_tokens: 20 };
  const kept = await reserve("late-finish-01");
  await complete(kept.request_id, { plan: { project: { name: "kept draft" } } });
  assert.deepEqual(await stored("late-finish-01"), [{ ...record, response: { plan: { project: { name: "kept draft" } } } }],
    "with the consent in place the draft is stored");
  // Another tab withdraws while this generation is still running.
  const running = await reserve("late-finish-02");
  await withdraw();
  const quota = await complete(running.request_id, { plan: { project: { name: "late draft" } } });
  assert.deepEqual(quota, { limit: 5, used: 2, remaining: 3, usage_date: running.quota.usage_date });
  assert.deepEqual(await stored("late-finish-02"), [{ ...record, response: null }]);
  await assert.rejects(complete(running.request_id), /MOLIP_NOT_FOUND/, "the late completion cannot be repeated to store the draft");
  const grants = (await db.query(`select
    has_function_privilege('public', 'public.api_complete_plan_generation(uuid,jsonb,jsonb)', 'execute') as public,
    has_function_privilege('anon', 'public.api_complete_plan_generation(uuid,jsonb,jsonb)', 'execute') as anon,
    has_function_privilege('authenticated', 'public.api_complete_plan_generation(uuid,jsonb,jsonb)', 'execute') as authenticated`)).rows[0];
  assert.deepEqual(grants, { public: false, anon: false, authenticated: true }, "the redefinition keeps the grants");
});

test("drafts go after 24 hours and records after 30 days, even for users who never generate again", async () => {
  await db.exec("delete from plan_generation_requests");
  const now = "2027-06-01T12:00:00Z";
  const at = (interval) => `('${now}'::timestamptz - interval '${interval}')`;
  await db.exec(`insert into plan_generation_requests(user_id, idempotency_key, request_hash, usage_date, service_date, status, response, created_at) values
    ('${bob}', 'draft-expired-1', '\\x00', '2027-05-31', '2027-05-31', 'completed', '{"plan":{}}', ${at("24 hours 1 second")}),
    ('${bob}', 'draft-current-1', '\\x00', '2027-05-31', '2027-05-31', 'completed', '{"plan":{}}', ${at("24 hours")}),
    ('${bob}', 'record-expired', '\\x00', '2027-05-01', '2027-05-01', 'completed', null, ${at("30 days 1 second")}),
    ('${bob}', 'record-current', '\\x00', '2027-05-02', '2027-05-02', 'completed', null, ${at("30 days")})`);
  const result = await call("select public._molip_purge_expired_feature_data($1::timestamptz) as result", [now]);
  assert.deepEqual([result.plan_generation_drafts, result.plan_generation_requests], [1, 1]);
  assert.deepEqual((await db.query("select idempotency_key, response is null as cleared from plan_generation_requests order by idempotency_key")).rows, [
    { idempotency_key: "draft-current-1", cleared: false },
    { idempotency_key: "draft-expired-1", cleared: true },
    { idempotency_key: "record-current", cleared: true },
  ]);
  assert.deepEqual(
    (await db.query("select user_daily_limit, global_daily_limit from plan_generation_settings")).rows,
    [{ user_daily_limit: 5, global_daily_limit: 300 }],
    "the generation limits are unchanged",
  );
});
