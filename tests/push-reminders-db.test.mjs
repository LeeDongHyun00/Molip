import assert from "node:assert/strict";
import test from "node:test";
import { readdir, readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

// Runs both push reminder migrations with the real identity, consent and plan
// generation migrations in PostgreSQL WASM. Supabase's auth schema, the
// profiles and tasks tables, and the pg_net, Vault and pg_cron objects the
// scheduler calls are minimal stand-ins with the real names, defined only
// here. pgTAP (supabase/tests/push_reminders.test.sql) covers the real ones.
let db;
const alice = "a1111111-1111-4111-8111-111111111111";
const bob = "b2222222-2222-4222-8222-222222222222";
const seoul = "c3333333-3333-4333-8333-333333333333";
const nowhere = "d4444444-4444-4444-8444-444444444444";
const stranger = "e5555555-5555-4555-8555-555555555555";

// Synthetic browser keys with the real shapes: 65 bytes starting 0x04, and 16 bytes.
const P256DH = `BB${"synthetic-p256dh-key".padEnd(85, "q")}`;
const AUTH = "synthetic-auth-secret0";
const endpoint = (name) => `https://fcm.googleapis.com/fcm/send/synthetic-${name}`;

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
async function rows(sql, params = []) {
  return (await db.query(sql, params)).rows;
}
async function count(table, where = "true", params = []) {
  return (await db.query(`select count(*)::int as n from ${table} where ${where}`, params)).rows[0].n;
}
const upsert = (url, { p256dh = P256DH, auth = AUTH, expires = null } = {}) =>
  call("select public.api_upsert_push_subscription($1, $2, $3, $4::timestamptz) as result", [url, p256dh, auth, expires]);
const removeDevice = (id) => call("select public.api_delete_push_subscription($1::uuid) as result", [id]);
const settings = () => call("select public.api_push_settings() as result");
const updateSettings = (value) => call("select public.api_update_push_settings($1) as result", [value]);
const claim = (now, limit = 50) => call("select public._molip_push_claim_batch($1::timestamptz, $2) as result", [now, limit]);
const apply = (batch, status, content, timedOut, now) =>
  call("select public._molip_push_apply_results($1::uuid, $2, $3, $4, $5::timestamptz) as result", [batch, status, content, timedOut, now]);
const purge = (now) => call("select public._molip_purge_expired_feature_data($1::timestamptz) as result", [now]);
const answer = (results) => JSON.stringify({ results });
const tick = () => call("select public._molip_push_dispatch_tick() as result");
const setDispatch = (enabled) => call("select public._molip_set_push_dispatch($1) as result", [enabled]);
const DISPATCH_URL = "https://synthetic-project.supabase.co/functions/v1/api/api/v1/internal/push/dispatch";
const DISPATCH_SECRET = "synthetic-dispatch-secret-for-tests-only-000";
async function secrets(values) {
  await db.exec("delete from vault.decrypted_secrets");
  for (const [name, value] of Object.entries(values)) {
    await db.query("insert into vault.decrypted_secrets(name, decrypted_secret) values ($1, $2)", [name, value]);
  }
}

// Adds a device directly, bypassing the RPC so a test can choose its timestamps.
async function device(user, name, columns = {}) {
  const keys = Object.keys(columns);
  return (await db.query(
    `insert into push_subscriptions(user_id, endpoint, endpoint_hash, p256dh, auth_secret${keys.map((key) => `, ${key}`).join("")})
     values ($1, $2, sha256(convert_to($2, 'UTF8')), $3, $4${keys.map((key) => `, ${columns[key]}`).join("")}) returning id`,
    [user, endpoint(name), P256DH, AUTH],
  )).rows[0].id;
}
async function task(user, values) {
  const fields = { title: "보고서 초안", scheduled_date: "2027-03-02", planned_start_time: "09:00", reminder_enabled: true, reminder_offset_minutes: 10, ...values };
  const keys = Object.keys(fields);
  return (await db.query(
    `insert into tasks(user_id, ${keys.join(", ")}) values ($1, ${keys.map((_, index) => `$${index + 2}`).join(", ")}) returning id`,
    [user, ...keys.map((key) => fields[key])],
  )).rows[0].id;
}
async function reset() {
  await db.exec("delete from reminder_deliveries; delete from push_dispatch_batches; delete from push_subscriptions; delete from tasks; update profiles set push_show_task_title = true; update push_reminder_settings set grace_minutes = 10, batch_limit = 50");
}

test.before(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create schema extensions;
    grant usage on schema auth to anon, authenticated;
    create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
    create function extensions.digest(value bytea, algorithm text) returns bytea language sql immutable as $$ select sha256(value) $$;
    create table profiles(id uuid primary key, timezone text not null default 'UTC', locale text not null default 'ko');
    create table account_consents(user_id uuid, terms_version text, privacy_version text);
    create table tasks(
      id uuid primary key default gen_random_uuid(),
      user_id uuid not null references profiles(id) on delete cascade,
      title text not null,
      scheduled_date date,
      planned_start_time time,
      reminder_enabled boolean not null default false,
      reminder_offset_minutes integer,
      completed_at timestamptz,
      deleted_at timestamptz,
      constraint tasks_owner_key unique (id, user_id)
    );
    insert into profiles values
      ('${alice}', 'UTC', 'en'), ('${bob}', 'UTC', 'ko'), ('${seoul}', 'Asia/Seoul', 'ko'),
      ('${nowhere}', 'Not/AZone', 'ja'), ('${stranger}', 'UTC', 'zh-CN');
  `);
  const gpt = await readFile("supabase/migrations/20260802010000_gpt_roadmap_import.sql", "utf8");
  const initial = await readFile("supabase/migrations/20260726082843_20260726000000_molip_initial.sql", "utf8");
  for (const name of ["_molip_require_user", "_molip_require_google_web_user"]) await db.exec(extract(gpt, name));
  for (const name of ["_molip_current_legal_version", "api_require_current_consent"]) await db.exec(await latestDefinition(name));
  // The stranger never accepted the current legal documents.
  await db.exec(`insert into account_consents select id, public._molip_current_legal_version(), public._molip_current_legal_version() from profiles where id <> '${stranger}'`);
  await db.exec(extract(initial, "_molip_request_hash"));
  await db.exec(await readFile("supabase/migrations/20261023010000_plan_generation.sql", "utf8"));
  await db.exec(await readFile("supabase/migrations/20261031010000_plan_generation_claude_consent.sql", "utf8"));
  await db.exec(await readFile("supabase/migrations/20261207100000_push_reminders.sql", "utf8"));
  await db.exec(`
    create schema vault;
    create table vault.decrypted_secrets(name text primary key, decrypted_secret text);
    create schema net;
    create table net.http_calls(
      id bigint generated always as identity primary key,
      url text, body jsonb, params jsonb, headers jsonb, timeout_milliseconds integer
    );
    create function net.http_post(
      url text, body jsonb default '{}'::jsonb, params jsonb default '{}'::jsonb,
      headers jsonb default '{"Content-Type": "application/json"}'::jsonb, timeout_milliseconds integer default 5000
    ) returns bigint language sql as $$
      insert into net.http_calls(url, body, params, headers, timeout_milliseconds) values ($1, $2, $3, $4, $5) returning id
    $$;
    create table net._http_response(
      id bigint primary key, status_code integer, content_type text, headers jsonb, content text,
      timed_out boolean, error_msg text, created timestamptz not null default now()
    );
    create schema cron;
    create table cron.job(
      jobid bigint generated always as identity primary key, jobname text unique,
      schedule text not null, command text not null, active boolean not null default true
    );
    create table cron.job_run_details(
      runid bigint generated always as identity primary key, jobid bigint, command text,
      status text, start_time timestamptz, end_time timestamptz
    );
    create function cron.schedule(job_name text, schedule text, command text) returns bigint language sql as $$
      insert into cron.job(jobname, schedule, command) values ($1, $2, $3)
      on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command
      returning jobid
    $$;
    -- Like pg_cron, unscheduling a job that does not exist is an error.
    create function cron.unschedule(job_name text) returns boolean language plpgsql as $$
    begin
      delete from cron.job where jobname = $1;
      if not found then raise exception 'could not find valid entry for job ''%''', $1; end if;
      return true;
    end $$;
  `);
  const schedule = await readFile("supabase/migrations/20261207100100_push_dispatch_schedule.sql", "utf8");
  const extension = "create extension if not exists pg_net with schema extensions;";
  assert.ok(schedule.includes(extension));
  await db.exec(schedule.replace(extension, ""));
});
test.after(async () => { await db?.close(); });

test("the migration ships dark: dispatch off, defaults in place, tables empty", async () => {
  assert.deepEqual(await rows("select dispatch_enabled, batch_limit, grace_minutes from push_reminder_settings"), [
    { dispatch_enabled: false, batch_limit: 50, grace_minutes: 10 },
  ]);
  assert.equal(await count("push_subscriptions") + await count("reminder_deliveries") + await count("push_dispatch_batches"), 0);
  assert.equal(await count("profiles", "push_show_task_title"), 5, "titles are shown unless the user turns them off");
});

test("a device registers once per browser; re-registering refreshes it", async () => {
  await reset();
  await as(alice);
  const first = await upsert(endpoint("alice-phone"));
  assert.deepEqual(Object.keys(first).sort(), ["created_at", "id", "updated_at"]);
  await db.query("update push_subscriptions set failure_count = 4 where id = $1", [first.id]);
  const second = await upsert(endpoint("alice-phone"));
  assert.equal(second.id, first.id);
  assert.equal((await rows("select $1::timestamptz > $2::timestamptz as later", [second.updated_at, first.updated_at]))[0].later, true);
  assert.equal(second.created_at, first.created_at);
  assert.deepEqual(await rows("select failure_count from push_subscriptions"), [{ failure_count: 0 }]);
  const hash = (await rows("select encode(endpoint_hash, 'hex') as h from push_subscriptions"))[0].h;
  assert.equal(hash, (await rows("select encode(sha256(convert_to($1, 'UTF8')), 'hex') as h", [endpoint("alice-phone")]))[0].h);
});

test("another account signing in on the same browser takes the device over", async () => {
  await reset();
  await as(alice);
  const previous = await upsert(endpoint("shared-laptop"));
  const aliceTask = await task(alice, {});
  await db.query(
    "insert into reminder_deliveries(user_id, task_id, subscription_id, fire_at) values ($1, $2, $3, '2027-03-02T08:50:00Z')",
    [alice, aliceTask, previous.id],
  );
  await as(bob);
  const taken = await upsert(endpoint("shared-laptop"));
  assert.notEqual(taken.id, previous.id, "the new owner gets a fresh row");
  assert.deepEqual(await rows("select user_id from push_subscriptions"), [{ user_id: bob }]);
  assert.equal(await count("reminder_deliveries"), 0, "the previous owner's delivery history goes with the row");
});

test("an account keeps at most ten devices, dropping the least recently refreshed", async () => {
  await reset();
  await as(alice);
  const ids = [];
  for (let index = 1; index <= 10; index += 1) ids.push((await upsert(endpoint(`device-${index}`))).id);
  await upsert(endpoint("device-1")); // refreshed, so device-2 is now the oldest
  const eleventh = await upsert(endpoint("device-11"));
  assert.equal(await count("push_subscriptions", "user_id = $1", [alice]), 10);
  assert.equal(await count("push_subscriptions", "id = $1", [ids[1]]), 0);
  assert.equal(await count("push_subscriptions", "id = any($1::uuid[])", [[ids[0], eleventh.id]]), 2);
});

test("only supported push services and well-formed keys are accepted", async () => {
  await reset();
  await as(alice);
  for (const url of [
    "https://fcm.googleapis.com/fcm/send/abc:APA91b-x_y",
    "https://web.push.apple.com/QGx-synthetic_endpoint",
    "https://updates.push.services.mozilla.com/wpush/v2/gAAAA-synthetic=",
    "https://wns2-par02p.notify.windows.com/w/?token=BQYAAA%2bsynthetic%3d",
  ]) assert.ok((await upsert(url)).id, url);
  for (const url of [
    "http://fcm.googleapis.com/fcm/send/plain-http",
    "https://push.example.com/fcm/send/other-host",
    "https://fcm.googleapis.com.example.com/send/suffix",
    "https://fcm.googleapis.com@example.com/send/userinfo",
    "https://fcm.googleapis.com:8443/fcm/send/port",
    "https://notify.windows.com/w/?token=bare-domain",
    "https://evilnotify.windows.com/w/?token=lookalike",
    "https://FCM.GOOGLEAPIS.COM/fcm/send/upper-case",
    "https://fcm.googleapis.com/fcm/send/with space",
    `https://fcm.googleapis.com/${"a".repeat(1000)}`,
    "https://fcm.googleapis.co",
  ]) await assert.rejects(upsert(url), /MOLIP_VALIDATION: endpoint/, url);
  assert.equal(await count("push_subscriptions"), 4);
  const bad = [
    [{ p256dh: P256DH.slice(1) }, /p256dh/],
    [{ p256dh: `BQ${P256DH.slice(2)}` }, /p256dh/], // second character above P: the first byte is not 0x04
    [{ p256dh: `AA${P256DH.slice(2)}` }, /p256dh/],
    [{ p256dh: `${P256DH.slice(0, 86)}=` }, /p256dh/],
    [{ auth: AUTH.slice(1) }, /auth/],
    [{ auth: `${AUTH}a` }, /auth/],
    [{ auth: "synthetic+auth/secret0" }, /auth/],
    [{ expires: "2000-01-01T00:00:00Z" }, /expires_at/],
    [{ expires: "infinity" }, /expires_at/],
  ];
  for (const [keys, message] of bad) await assert.rejects(upsert(endpoint("bad-keys"), keys), message);
  assert.ok((await upsert(endpoint("expiring"), { expires: "2999-01-01T00:00:00Z" })).id);
});

test("registering and settings need the current legal consent; removing a device does not", async () => {
  await reset();
  await as(alice);
  const device = await upsert(endpoint("consent-check"));
  await db.query("update push_subscriptions set user_id = $1 where id = $2", [stranger, device.id]);
  await as(stranger);
  await assert.rejects(upsert(endpoint("stranger")), /MOLIP_CONSENT_REQUIRED/);
  await assert.rejects(settings(), /MOLIP_CONSENT_REQUIRED/);
  await assert.rejects(updateSettings(false), /MOLIP_CONSENT_REQUIRED/);
  await removeDevice(device.id);
  assert.equal(await count("push_subscriptions"), 0);
});

test("a device can only be removed by its owner", async () => {
  await reset();
  await as(alice);
  const mine = await upsert(endpoint("alice-tablet"));
  await as(bob);
  await assert.rejects(removeDevice(mine.id), /MOLIP_NOT_FOUND: Push subscription/);
  await assert.rejects(removeDevice("f6666666-6666-4666-8666-666666666666"), /MOLIP_NOT_FOUND/);
  await as(alice);
  assert.equal(await removeDevice(mine.id), "");
  await assert.rejects(removeDevice(mine.id), /MOLIP_NOT_FOUND/);
});

test("the title setting is per account and rejects null", async () => {
  await reset();
  await as(alice);
  assert.deepEqual(await settings(), { show_task_title: true });
  assert.deepEqual(await updateSettings(false), { show_task_title: false });
  assert.deepEqual(await settings(), { show_task_title: false });
  await assert.rejects(updateSettings(null), /MOLIP_VALIDATION: show_task_title/);
  await as(bob);
  assert.deepEqual(await settings(), { show_task_title: true });
});

test("action-client tokens, other providers and anonymous callers are refused", async () => {
  await as(alice, { client_id: "mcp-client" });
  await assert.rejects(upsert(endpoint("action")), /MOLIP_FORBIDDEN/);
  await assert.rejects(removeDevice(alice), /MOLIP_FORBIDDEN/);
  await as(alice, { app_metadata: { provider: "email", providers: ["email"] } });
  await assert.rejects(settings(), /Google-only/);
  await assert.rejects(call("select public.api_withdraw_plan_generation_consent() as result"), /Google-only/);
  await as(null);
  await assert.rejects(upsert(endpoint("anonymous")), /MOLIP_AUTH/);
});

test("Asia/Seoul 09:00 with a 10-minute reminder is due from 08:50 to 08:59 KST", async () => {
  await reset();
  await as(seoul);
  await upsert(endpoint("seoul-phone"));
  const id = await task(seoul, {});
  assert.equal(await claim("2027-03-02T08:49:59+09:00"), null, "08:49 is too early");
  assert.equal(await claim("2027-03-02T09:00:00+09:00"), null, "the grace window ends just before 09:00");
  assert.equal(await claim("2027-03-02T09:01:00+09:00"), null, "09:01 is past the 10-minute grace");
  const batch = await claim("2027-03-02T08:50:00+09:00");
  assert.equal(batch.messages.length, 1);
  const message = batch.messages[0];
  assert.deepEqual(Object.keys(batch).sort(), ["batch_id", "messages"]);
  assert.deepEqual(Object.keys(message).sort(), [
    "auth", "delivery_id", "endpoint", "locale", "offset_minutes", "p256dh", "starts_at", "task_id", "time_zone", "title",
  ]);
  assert.deepEqual({ ...message, delivery_id: undefined }, {
    delivery_id: undefined,
    task_id: id,
    endpoint: endpoint("seoul-phone"),
    p256dh: P256DH,
    auth: AUTH,
    locale: "ko",
    time_zone: "Asia/Seoul",
    title: "보고서 초안",
    starts_at: "2027-03-02T00:00:00Z",
    offset_minutes: 10,
  });
  assert.deepEqual(await rows("select message_count, status, net_request_id from push_dispatch_batches where id = $1", [batch.batch_id]), [
    { message_count: 1, status: "posted", net_request_id: null },
  ]);
  assert.deepEqual(await rows("select status, attempts, batch_id, fire_at = '2027-03-01T23:50:00Z'::timestamptz as at from reminder_deliveries"), [
    { status: "pending", attempts: 1, batch_id: batch.batch_id, at: true },
  ]);
  assert.equal(await claim("2027-03-02T08:51:00+09:00"), null, "a delivery in flight is not picked again");
});

test("completed, deleted and switched-off tasks, and expired devices, are skipped", async () => {
  await reset();
  await as(alice);
  const phone = await upsert(endpoint("alice-phone"));
  await task(alice, { completed_at: "2027-03-01T00:00:00Z" });
  await task(alice, { deleted_at: "2027-03-01T00:00:00Z" });
  await task(alice, { reminder_enabled: false, reminder_offset_minutes: null });
  assert.equal(await claim("2027-03-02T08:55:00Z"), null);
  await task(alice, {});
  await db.query("update push_subscriptions set expires_at = '2027-03-02T08:54:00Z' where id = $1", [phone.id]);
  assert.equal(await claim("2027-03-02T08:55:00Z"), null, "an expired device is not used");
  await db.query("update push_subscriptions set expires_at = null where id = $1", [phone.id]);
  assert.equal((await claim("2027-03-02T08:55:00Z")).messages.length, 1);
});

test("an invalid profile time zone falls back to UTC", async () => {
  await reset();
  await as(nowhere);
  await upsert(endpoint("nowhere"));
  await task(nowhere, { reminder_offset_minutes: 0 });
  assert.equal(await claim("2027-03-02T08:59:00Z"), null);
  const message = (await claim("2027-03-02T09:00:00Z")).messages[0];
  assert.deepEqual([message.time_zone, message.locale, message.starts_at, message.offset_minutes], ["UTC", "ja", "2027-03-02T09:00:00Z", 0]);
});

test("titles are hidden when the user says so, and cut to 100 characters", async () => {
  await reset();
  await as(alice);
  await upsert(endpoint("alice-phone"));
  const exact = "가".repeat(100);
  const long = `${"나".repeat(100)}다`;
  await task(alice, { title: exact });
  await task(alice, { title: long, planned_start_time: "09:01" });
  const titles = (await claim("2027-03-02T08:51:00Z")).messages.map((message) => message.title);
  assert.deepEqual(titles, [exact, `${"나".repeat(99)}…`]);
  await updateSettings(false);
  await task(alice, { title: "잠금 화면에 보이면 안 되는 제목", planned_start_time: "10:00" });
  const hidden = (await claim("2027-03-02T09:50:00Z")).messages[0];
  assert.equal(hidden.title, null);
  assert.doesNotMatch(JSON.stringify(hidden), /잠금 화면/);
});

test("each device gets its own message, each only once, and a batch holds at most 50", async () => {
  await reset();
  await as(alice);
  await upsert(endpoint("alice-phone"));
  await upsert(endpoint("alice-laptop"));
  await as(bob);
  await upsert(endpoint("bob-phone"));
  await task(alice, {});
  const first = await claim("2027-03-02T08:50:00Z");
  assert.equal(first.messages.length, 2, "one message per device of the owner only");
  assert.deepEqual(new Set(first.messages.map((message) => message.endpoint)), new Set([endpoint("alice-phone"), endpoint("alice-laptop")]));
  await apply(first.batch_id, 200, answer(first.messages.map((message) => ({ delivery_id: message.delivery_id, outcome: "sent", http_status: 201 }))), false, "2027-03-02T08:50:05Z");
  assert.equal(await claim("2027-03-02T08:51:00Z"), null, "a sent reminder is never repeated");
  await db.query(`insert into tasks(user_id, title, scheduled_date, planned_start_time, reminder_enabled, reminder_offset_minutes)
    select $1, 'bulk ' || n, '2027-03-03', '12:00', true, 0 from generate_series(1, 60) as n`, [bob]);
  assert.equal((await claim("2027-03-03T12:00:00Z")).messages.length, 50);
  assert.equal((await claim("2027-03-03T12:00:30Z")).messages.length, 10);
  assert.equal(await claim("2027-03-03T12:01:00Z"), null);
  await assert.rejects(claim("2027-03-03T12:00:00Z", 51), /MOLIP_VALIDATION: limit/);
  await assert.rejects(claim("infinity", 10), /MOLIP_VALIDATION: now/);
});

test("a task moved after its reminder was queued is not announced at the old time", async () => {
  await reset();
  await as(alice);
  await upsert(endpoint("alice-phone"));
  const id = await task(alice, {});
  const batch = await claim("2027-03-02T08:50:00Z");
  await apply(batch.batch_id, 200, answer([{ delivery_id: batch.messages[0].delivery_id, outcome: "retry", http_status: 503 }]), false, "2027-03-02T08:50:10Z");
  await db.query("update tasks set planned_start_time = '15:00' where id = $1", [id]);
  assert.equal(await claim("2027-03-02T08:51:00Z"), null);
  assert.equal(await claim("2027-03-02T09:00:00Z"), null);
  assert.deepEqual(await rows("select status from reminder_deliveries"), [{ status: "failed" }], "the stale retry closes once its window passes");
  assert.equal((await claim("2027-03-02T14:50:00Z")).messages[0].starts_at, "2027-03-02T15:00:00Z");
});

test("results: sent, gone, failed and retries update deliveries and devices", async () => {
  await reset();
  await as(alice);
  const phone = (await upsert(endpoint("alice-phone"))).id;
  const laptop = (await upsert(endpoint("alice-laptop"))).id;
  const tablet = (await upsert(endpoint("alice-tablet"))).id;
  await db.query("update push_subscriptions set failure_count = 3 where id = $1", [phone]);
  await db.query("update push_subscriptions set failure_count = 2 where id = $1", [tablet]);
  await task(alice, {});
  const batch = await claim("2027-03-02T08:50:00Z");
  const byDevice = Object.fromEntries((await rows("select subscription_id, id from reminder_deliveries")).map((row) => [row.subscription_id, row.id]));
  const result = await apply(batch.batch_id, 200, answer([
    { delivery_id: byDevice[phone], outcome: "sent", http_status: 201 },
    { delivery_id: byDevice[laptop], outcome: "gone", http_status: 410 },
    { delivery_id: byDevice[tablet], outcome: "failed", http_status: 403 },
  ]), false, "2027-03-02T08:50:05Z");
  assert.deepEqual(result, { applied: true, batch_status: "applied", sent: 1, retry: 0, failed: 1, subscriptions_removed: 1 });
  assert.deepEqual(await rows("select id, failure_count, last_success_at is not null as reached from push_subscriptions order by failure_count"), [
    { id: phone, failure_count: 0, reached: true },
    { id: tablet, failure_count: 3, reached: false },
  ]);
  assert.deepEqual(await rows("select subscription_id, status, http_status, sent_at is not null as stamped from reminder_deliveries order by status desc"), [
    { subscription_id: phone, status: "sent", http_status: 201, stamped: true },
    { subscription_id: tablet, status: "failed", http_status: 403, stamped: false },
  ]);
  assert.deepEqual(await rows("select status, applied_at from push_dispatch_batches"), [{ status: "applied", applied_at: new Date("2027-03-02T08:50:05Z") }]);
  assert.deepEqual(await apply(batch.batch_id, 200, answer([]), false, "2027-03-02T08:50:06Z"), { applied: false }, "a batch is applied once");
});

test("a device that fails five times in a row is removed", async () => {
  await reset();
  await as(alice);
  const phone = (await upsert(endpoint("alice-phone"))).id;
  await db.query("update push_subscriptions set failure_count = 4 where id = $1", [phone]);
  await task(alice, {});
  const batch = await claim("2027-03-02T08:50:00Z");
  const result = await apply(batch.batch_id, 200, answer([{ delivery_id: batch.messages[0].delivery_id, outcome: "failed", http_status: 400 }]), false, "2027-03-02T08:50:05Z");
  assert.equal(result.subscriptions_removed, 1);
  assert.equal(await count("push_subscriptions") + await count("reminder_deliveries"), 0);
});

test("a retry goes out again up to three attempts inside the grace window", async () => {
  await reset();
  await as(alice);
  await upsert(endpoint("alice-phone"));
  await task(alice, {});
  const retry = async (now, then) => {
    const batch = await claim(now);
    return apply(batch.batch_id, 200, answer([{ delivery_id: batch.messages[0].delivery_id, outcome: "retry", http_status: 503 }]), false, then);
  };
  assert.equal((await retry("2027-03-02T08:50:00Z", "2027-03-02T08:50:20Z")).retry, 1);
  assert.deepEqual(await rows("select status, attempts, batch_id from reminder_deliveries"), [{ status: "pending", attempts: 1, batch_id: null }]);
  assert.equal((await retry("2027-03-02T08:51:00Z", "2027-03-02T08:51:20Z")).retry, 1);
  const third = await retry("2027-03-02T08:52:00Z", "2027-03-02T08:52:20Z");
  assert.deepEqual([third.retry, third.failed], [0, 1], "the third attempt is the last");
  assert.deepEqual(await rows("select status, attempts, http_status from reminder_deliveries"), [{ status: "failed", attempts: 3, http_status: 503 }]);
  assert.equal(await claim("2027-03-02T08:53:00Z"), null);

  await reset();
  await as(alice);
  await upsert(endpoint("alice-phone"));
  await task(alice, {});
  const late = await retry("2027-03-02T08:59:00Z", "2027-03-02T09:00:00Z");
  assert.deepEqual([late.retry, late.failed], [0, 1], "a retry that would arrive after the grace window is dropped");
});

test("no answer, a failed request or a malformed answer fails the batch without a resend", async () => {
  const cases = [
    ["timed out or no answer", [null, null, true]],
    ["server error", [500, answer([]), false]],
    ["not JSON", [200, "<html>gateway</html>", false]],
    ["wrong shape", [200, JSON.stringify({ result: [] }), false]],
    ["unknown outcome", [200, "DELIVERY:delivered", false]],
    ["duplicate delivery", [200, "DELIVERY:duplicate", false]],
    ["bad id", [200, answer([{ delivery_id: "not-a-uuid", outcome: "sent" }]), false]],
    ["too many", [200, answer(Array.from({ length: 51 }, () => ({ delivery_id: alice, outcome: "sent" }))), false]],
  ];
  for (const [name, [status, content, timedOut]] of cases) {
    await reset();
    await as(alice);
    const phone = (await upsert(endpoint("alice-phone"))).id;
    await db.query("update push_subscriptions set failure_count = 2 where id = $1", [phone]);
    await task(alice, {});
    const batch = await claim("2027-03-02T08:50:00Z");
    const id = batch.messages[0].delivery_id;
    const body = content === "DELIVERY:delivered"
      ? answer([{ delivery_id: id, outcome: "delivered" }])
      : content === "DELIVERY:duplicate"
        ? answer([{ delivery_id: id, outcome: "sent" }, { delivery_id: id.toUpperCase(), outcome: "retry" }])
        : content;
    const result = await apply(batch.batch_id, status, body, timedOut, "2027-03-02T08:53:00Z");
    assert.deepEqual(result, { applied: true, batch_status: "lost", sent: 0, retry: 0, failed: 1, subscriptions_removed: 0 }, name);
    assert.deepEqual(await rows("select status from reminder_deliveries"), [{ status: "failed" }], name);
    assert.deepEqual(await rows("select failure_count from push_subscriptions"), [{ failure_count: 2 }], name);
    assert.equal(await claim("2027-03-02T08:54:00Z"), null, name);
  }
});

test("a delivery missing from an otherwise valid answer is failed, not resent", async () => {
  await reset();
  await as(alice);
  await upsert(endpoint("alice-phone"));
  await task(alice, {});
  await task(alice, { title: "두 번째" });
  const batch = await claim("2027-03-02T08:50:00Z");
  const result = await apply(batch.batch_id, 200, answer([{ delivery_id: batch.messages[0].delivery_id, outcome: "sent", http_status: 201 }]), false, "2027-03-02T08:50:05Z");
  assert.deepEqual([result.sent, result.failed], [1, 1]);
  assert.equal(await claim("2027-03-02T08:51:00Z"), null);
});

test("retention removes old rows at each boundary, at most 5,000 per table per run", async () => {
  await reset();
  await db.exec("delete from plan_generation_requests; delete from ai_feature_consents");
  const now = "2027-06-01T12:00:00Z";
  const at = (interval) => `('${now}'::timestamptz - interval '${interval}')`;
  await as(alice);
  const oldDevice = await device(alice, "stale", { updated_at: at("90 days 1 second") });
  const keptDevice = await device(alice, "recent", { updated_at: at("90 days") });
  const expired = await device(alice, "expired", { expires_at: `'${now}'::timestamptz` });
  const id = await task(alice, {});
  await db.query(`insert into reminder_deliveries(user_id, task_id, subscription_id, fire_at, status)
    select $1, $2, $3, ${at("7 days")} - make_interval(secs => n), 'sent' from generate_series(1, 5001) as n`, [alice, id, keptDevice]);
  await db.query(`insert into reminder_deliveries(user_id, task_id, subscription_id, fire_at) values ($1, $2, $3, ${at("7 days")})`, [alice, id, keptDevice]);
  await db.exec(`insert into push_dispatch_batches(message_count, status, created_at) values
    (1, 'applied', ${at("1 day 1 second")}), (1, 'applied', ${at("1 day")})`);
  // A user who never generates again still loses the draft after 24 hours and the record after 30 days.
  await db.exec(`insert into plan_generation_requests(user_id, idempotency_key, request_hash, usage_date, service_date, status, response, created_at) values
    ('${bob}', 'draft-expired-1', '\\x00', '2027-05-31', '2027-05-31', 'completed', '{"plan":{}}', ${at("24 hours 1 second")}),
    ('${bob}', 'draft-current-1', '\\x00', '2027-05-31', '2027-05-31', 'completed', '{"plan":{}}', ${at("24 hours")}),
    ('${bob}', 'record-expired', '\\x00', '2027-05-01', '2027-05-01', 'completed', null, ${at("30 days 1 second")}),
    ('${bob}', 'record-current', '\\x00', '2027-05-02', '2027-05-02', 'completed', null, ${at("30 days")})`);

  const first = await purge(now);
  assert.deepEqual(first, {
    reminder_deliveries: 5000,
    push_dispatch_batches: 1,
    push_subscriptions: 2,
    plan_generation_drafts: 1,
    plan_generation_requests: 1,
    batch_limit: 5000,
  });
  assert.deepEqual((await rows("select id from push_subscriptions")).map((row) => row.id), [keptDevice]);
  assert.equal(await count("push_subscriptions", "id = any($1::uuid[])", [[oldDevice, expired]]), 0);
  assert.equal(await count("reminder_deliveries"), 2, "one over-age row waits for the next run, the boundary row stays");
  assert.equal(await count("push_dispatch_batches"), 1);
  assert.deepEqual(await rows("select idempotency_key, response is null as cleared from plan_generation_requests order by idempotency_key"), [
    { idempotency_key: "draft-current-1", cleared: false },
    { idempotency_key: "draft-expired-1", cleared: true },
    { idempotency_key: "record-current", cleared: true },
  ]);
  const second = await purge(now);
  assert.equal(second.reminder_deliveries, 1);
  assert.equal(await count("reminder_deliveries", "fire_at = $1::timestamptz - interval '7 days'", [now]), 1);
  await assert.rejects(purge("infinity"), /MOLIP_VALIDATION/);
});

test("withdrawing the server AI consent removes only the caller's consent", async () => {
  const version = (await rows("select public._molip_plan_generation_consent_version() as v"))[0].v;
  await db.query("insert into ai_feature_consents(user_id, feature, version) values ($1, 'plan_generation', $3), ($2, 'plan_generation', $3) on conflict do nothing", [alice, bob, version]);
  await as(alice);
  assert.equal(await call("select public.api_withdraw_plan_generation_consent() as result"), "");
  assert.equal(await call("select public.api_withdraw_plan_generation_consent() as result"), "", "withdrawing twice is harmless");
  assert.deepEqual(await rows("select user_id from ai_feature_consents"), [{ user_id: bob }]);
  await as(stranger);
  assert.equal(await call("select public.api_withdraw_plan_generation_consent() as result"), "", "works before the legal consent too");
});

test("API roles reach only their own device list, and no internal function", async () => {
  const internal = [
    "_molip_push_endpoint_allowed(text)",
    "_molip_push_claim_batch(timestamptz,integer)",
    "_molip_push_apply_results(uuid,integer,text,boolean,timestamptz)",
    "_molip_purge_expired_feature_data(timestamptz)",
    "_molip_push_dispatch_target()",
    "_molip_push_dispatch_tick()",
    "_molip_set_push_dispatch(boolean)",
    "_molip_purge_push_cron_history()",
  ];
  const api = [
    "api_push_settings()",
    "api_update_push_settings(boolean)",
    "api_upsert_push_subscription(text,text,text,timestamptz)",
    "api_delete_push_subscription(uuid)",
    "api_withdraw_plan_generation_consent()",
  ];
  for (const role of ["public", "anon", "authenticated", "service_role"]) {
    for (const name of internal) {
      assert.equal((await rows("select has_function_privilege($1, $2, 'execute') as ok", [role, `public.${name}`]))[0].ok, false, `${role} ${name}`);
    }
    for (const name of api) {
      assert.equal((await rows("select has_function_privilege($1, $2, 'execute') as ok", [role, `public.${name}`]))[0].ok, role === "authenticated", `${role} ${name}`);
    }
    for (const table of ["push_subscriptions", "reminder_deliveries", "push_dispatch_batches", "push_reminder_settings"]) {
      const granted = await rows(`select privilege from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) as privilege
        where has_table_privilege($1, $2, privilege)`, [role, `public.${table}`]);
      assert.deepEqual(granted, [], `${role} ${table}`);
    }
  }
  const columns = await rows(`select attname as name, has_column_privilege('authenticated', 'public.push_subscriptions', attname, 'select') as readable
    from pg_attribute where attrelid = 'public.push_subscriptions'::regclass and attnum > 0 and not attisdropped order by attnum`);
  assert.deepEqual(columns.filter((column) => column.readable).map((column) => column.name), ["id", "user_id", "created_at", "updated_at", "last_success_at"]);

  await reset();
  await as(alice);
  await upsert(endpoint("alice-phone"));
  await as(bob);
  await upsert(endpoint("bob-phone"));
  await db.exec("set role authenticated");
  try {
    assert.deepEqual(await rows("select user_id from push_subscriptions"), [{ user_id: bob }]);
    await assert.rejects(db.query("select endpoint from push_subscriptions"), /permission denied/);
    await assert.rejects(db.query("delete from push_subscriptions"), /permission denied/);
    await as(bob, { client_id: "mcp-client" });
    assert.deepEqual(await rows("select id from push_subscriptions"), [], "action-client tokens see no devices");
  } finally {
    await db.exec("reset role");
  }
});

// A reminder due in the current minute, for the tick, which reads the real clock.
async function dueNow(user = alice) {
  return (await db.query(`insert into tasks(user_id, title, scheduled_date, planned_start_time, reminder_enabled, reminder_offset_minutes)
    select $1, '지금 알림', soon.start::date, soon.start::time, true, 10
      from (select date_trunc('minute', clock_timestamp() at time zone 'UTC') + interval '5 minutes' as start) as soon
    returning id`, [user])).rows[0].id;
}
async function writes() {
  return { deliveries: await count("reminder_deliveries"), batches: await count("push_dispatch_batches"), posts: await count("net.http_calls") };
}
async function freshDispatch() {
  await reset();
  await db.exec("delete from net.http_calls; delete from net._http_response; delete from vault.decrypted_secrets");
  await as(alice);
  return (await upsert(endpoint("alice-phone"))).id;
}
const bothSecrets = { molip_push_dispatch_url: DISPATCH_URL, molip_push_dispatch_secret: DISPATCH_SECRET };

test("the scheduler migration adds only the hourly retention job", async () => {
  assert.deepEqual(await rows("select jobname, schedule, command, active from cron.job order by jobname"), [{
    jobname: "molip-feature-data-retention",
    schedule: "47 * * * *",
    command: "select public._molip_purge_expired_feature_data(); select public._molip_purge_push_cron_history();",
    active: true,
  }]);
  assert.deepEqual(await rows("select dispatch_enabled from push_reminder_settings"), [{ dispatch_enabled: false }]);
});

test("the tick writes and posts nothing while dispatch is off or a Vault secret is missing or malformed", async () => {
  await freshDispatch();
  await dueNow();
  await secrets(bothSecrets);
  assert.deepEqual(await tick(), { status: "disabled" });
  assert.deepEqual(await writes(), { deliveries: 0, batches: 0, posts: 0 });
  await db.exec("update push_reminder_settings set dispatch_enabled = true");
  try {
    for (const [name, values] of [
      ["no secrets", {}],
      ["no shared secret", { molip_push_dispatch_url: DISPATCH_URL }],
      ["no address", { molip_push_dispatch_secret: DISPATCH_SECRET }],
      ["plain http", { ...bothSecrets, molip_push_dispatch_url: DISPATCH_URL.replace("https:", "http:") }],
      ["another route", { ...bothSecrets, molip_push_dispatch_url: `${DISPATCH_URL}/extra` }],
      ["short secret", { ...bothSecrets, molip_push_dispatch_secret: "too-short-to-be-random" }],
      ["header break", { ...bothSecrets, molip_push_dispatch_secret: `${DISPATCH_SECRET}\r\nx-extra: 1` }],
    ]) {
      await secrets(values);
      assert.deepEqual(await tick(), { status: "unconfigured" }, name);
      assert.deepEqual(await writes(), { deliveries: 0, batches: 0, posts: 0 }, name);
    }
  } finally {
    await db.exec("update push_reminder_settings set dispatch_enabled = false");
  }
});

test("turning dispatch on needs valid secrets and keeps one per-minute job; turning it off removes it", async () => {
  await freshDispatch();
  await secrets({ molip_push_dispatch_url: DISPATCH_URL });
  await assert.rejects(setDispatch(true), /MOLIP_VALIDATION: create valid Vault secrets/);
  assert.equal(await count("cron.job", "jobname = 'molip-push-dispatch'"), 0);
  assert.deepEqual(await rows("select dispatch_enabled from push_reminder_settings"), [{ dispatch_enabled: false }]);
  await secrets(bothSecrets);
  assert.deepEqual(await setDispatch(true), { dispatch_enabled: true, scheduled: true });
  assert.deepEqual(await setDispatch(true), { dispatch_enabled: true, scheduled: true });
  assert.deepEqual(await rows("select schedule, command from cron.job where jobname = 'molip-push-dispatch'"), [
    { schedule: "* * * * *", command: "select public._molip_push_dispatch_tick();" },
  ]);
  assert.deepEqual(await setDispatch(false), { dispatch_enabled: false, scheduled: false });
  assert.deepEqual(await setDispatch(false), { dispatch_enabled: false, scheduled: false }, "turning off twice is harmless");
  assert.deepEqual((await rows("select jobname from cron.job")).map((row) => row.jobname), ["molip-feature-data-retention"]);
  await assert.rejects(setDispatch(null), /MOLIP_VALIDATION/);
});

test("a tick posts one batch with the shared secret and a 30-second limit; the next tick applies the answer", async () => {
  await freshDispatch();
  const id = await dueNow();
  await secrets(bothSecrets);
  await setDispatch(true);
  try {
    assert.deepEqual(await tick(), { status: "posted", settled: 0, messages: 1 });
    const posts = await rows("select id, url, headers, timeout_milliseconds, body from net.http_calls");
    assert.equal(posts.length, 1);
    const [post] = posts;
    assert.equal(post.url, DISPATCH_URL);
    assert.deepEqual(post.headers, { "content-type": "application/json", "x-molip-dispatch-secret": DISPATCH_SECRET });
    assert.equal(post.timeout_milliseconds, 30000);
    assert.equal(post.body.messages[0].task_id, id);
    const [batch] = await rows("select id, net_request_id::text as request, status from push_dispatch_batches");
    assert.deepEqual(batch, { id: post.body.batch_id, request: String(post.id), status: "posted" });
    assert.deepEqual(await tick(), { status: "idle", settled: 0 }, "an unanswered batch waits and nothing is sent again");
    await db.query("insert into net._http_response(id, status_code, content) values ($1, 200, $2)", [
      post.id,
      answer([{ delivery_id: post.body.messages[0].delivery_id, outcome: "sent", http_status: 201 }]),
    ]);
    assert.deepEqual(await tick(), { status: "idle", settled: 1 });
    assert.deepEqual(await rows("select status, attempts from reminder_deliveries"), [{ status: "sent", attempts: 1 }]);
    assert.deepEqual(await rows("select status from push_dispatch_batches"), [{ status: "applied" }]);
    assert.equal(await count("net.http_calls"), 1);
  } finally {
    await setDispatch(false);
  }
});

test("a batch with no answer after three minutes, or a pg_net error, fails without a resend", async () => {
  await freshDispatch();
  await dueNow();
  await secrets(bothSecrets);
  await setDispatch(true);
  try {
    await tick();
    await db.exec("update push_dispatch_batches set created_at = created_at - interval '2 minutes 30 seconds'");
    assert.deepEqual(await tick(), { status: "idle", settled: 0 });
    await db.exec("update push_dispatch_batches set created_at = created_at - interval '30 seconds'");
    assert.deepEqual(await tick(), { status: "idle", settled: 1 });
    assert.deepEqual(await rows("select status from push_dispatch_batches"), [{ status: "lost" }]);
    assert.deepEqual(await rows("select status from reminder_deliveries"), [{ status: "failed" }]);

    for (const [name, columns] of [["timed out", "timed_out = true"], ["connection error", "error_msg = 'Couldn''t connect to server'"]]) {
      await db.exec("delete from reminder_deliveries; delete from push_dispatch_batches; delete from tasks");
      await dueNow();
      await tick();
      const [post] = await rows("select id from net.http_calls order by id desc limit 1");
      await db.query(`insert into net._http_response(id, status_code, content) values ($1, null, null)`, [post.id]);
      await db.exec(`update net._http_response set ${columns}`);
      assert.deepEqual(await tick(), { status: "idle", settled: 1 }, name);
      assert.deepEqual(await rows("select status from reminder_deliveries"), [{ status: "failed" }], name);
      await db.exec("delete from net._http_response");
    }
    assert.equal(await count("net.http_calls"), 3, "one post per batch, never a resend");
  } finally {
    await setDispatch(false);
  }
});

test("the hourly retention command keeps the feature purge when the cron history purge is refused", async () => {
  const phone = await freshDispatch();
  const id = await task(alice, {});
  await db.query(
    "insert into reminder_deliveries(user_id, task_id, subscription_id, fire_at, status) values ($1, $2, $3, clock_timestamp() - interval '8 days', 'sent')",
    [alice, id, phone],
  );
  await secrets(bothSecrets);
  await setDispatch(true);
  const [{ command: tickCommand }] = await rows("select command from cron.job where jobname = 'molip-push-dispatch'");
  await setDispatch(false);
  await db.exec("delete from cron.job_run_details");
  await db.query(`insert into cron.job_run_details(command, status, start_time, end_time) values
    ($1, 'succeeded', clock_timestamp() - interval '2 days', clock_timestamp() - interval '2 days'),
    ($1, 'succeeded', clock_timestamp() - interval '1 hour', clock_timestamp() - interval '1 hour'),
    ('select public._molip_purge_expired_data();', 'succeeded', clock_timestamp() - interval '2 days', clock_timestamp() - interval '2 days')`, [tickCommand]);
  const [{ command }] = await rows("select command from cron.job where jobname = 'molip-feature-data-retention'");
  // Stands in for a hosted database that does not let postgres delete pg_cron's history.
  await db.exec(`
    create function cron.refuse() returns trigger language plpgsql as $$
    begin raise exception using errcode = '42501', message = 'permission denied for table job_run_details'; end $$;
    create trigger refuse before delete on cron.job_run_details for each statement execute function cron.refuse();
  `);
  try {
    // Like pg_cron, run the whole command as one multi-statement query, which is one transaction.
    const results = await db.exec(command);
    assert.equal(results[0].rows[0]._molip_purge_expired_feature_data.reminder_deliveries, 1);
    assert.deepEqual(results[1].rows[0]._molip_purge_push_cron_history, { job_run_details: 0, skipped: "42501" });
    assert.equal(await count("reminder_deliveries"), 0, "the feature data purge was not rolled back");
    assert.equal(await count("cron.job_run_details"), 3);
  } finally {
    await db.exec("drop trigger refuse on cron.job_run_details; drop function cron.refuse()");
  }
  assert.deepEqual(await call("select public._molip_purge_push_cron_history() as result"), { job_run_details: 1 });
  assert.deepEqual((await rows("select command from cron.job_run_details order by runid")).map((row) => row.command), [
    tickCommand,
    "select public._molip_purge_expired_data();",
  ], "only tick runs older than a day are removed");
});
