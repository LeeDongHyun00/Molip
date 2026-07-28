import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

import { createClient } from "@supabase/supabase-js";

const ORIGIN = process.env.TEST_FRONTEND_ORIGIN ?? "http://localhost:3000";
const PASSWORD = "correct horse battery staple";

function localStatus() {
  try {
    const configuredCli = process.env.SUPABASE_CLI_PATH;
    return JSON.parse(
      execFileSync(
        configuredCli ??
          (process.platform === "win32" ? "npx.cmd" : "npx"),
        configuredCli
          ? ["status", "-o", "json"]
          : ["supabase", "status", "-o", "json"],
        { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
      ),
    );
  } catch (error) {
    const stderr = error?.stderr?.toString().trim();
    throw new Error(
      [
        "The local Supabase stack is not available.",
        "Run `npx supabase start` and `npx supabase db reset --local` first.",
        stderr,
      ].filter(Boolean).join("\n"),
    );
  }
}

function firstValue(...values) {
  return values.find((value) => typeof value === "string" && value.length > 0);
}

function environment() {
  let status = {};
  if (
    !firstValue(
      process.env.SUPABASE_URL,
      process.env.API_URL,
      process.env.VITE_SUPABASE_URL,
    ) ||
    !firstValue(
      process.env.SUPABASE_PUBLISHABLE_KEY,
      process.env.SUPABASE_ANON_KEY,
      process.env.ANON_KEY,
      process.env.VITE_SUPABASE_PUBLISHABLE_KEY,
    )
  ) {
    status = localStatus();
  }

  const url = firstValue(
    process.env.SUPABASE_URL,
    process.env.API_URL,
    process.env.VITE_SUPABASE_URL,
    status.API_URL,
    status.api_url,
  );
  const publishableKey = firstValue(
    process.env.SUPABASE_PUBLISHABLE_KEY,
    process.env.SUPABASE_ANON_KEY,
    process.env.ANON_KEY,
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY,
    status.PUBLISHABLE_KEY,
    status.ANON_KEY,
    status.publishable_key,
    status.anon_key,
  );
  const secretKey = firstValue(
    process.env.SUPABASE_SECRET_KEY,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    process.env.SERVICE_ROLE_KEY,
    status.SECRET_KEY,
    status.SERVICE_ROLE_KEY,
    status.secret_key,
    status.service_role_key,
  );

  assert.ok(url, "A local SUPABASE_URL/API_URL is required");
  assert.ok(publishableKey, "A local publishable/anon key is required");
  return {
    url: url.replace(/\/$/, ""),
    publishableKey,
    secretKey,
  };
}

const env = environment();
const apiBase = `${env.url}/functions/v1/api/api/v1`;
const createdUserIds = [];
const localGateway = ["127.0.0.1", "localhost", "::1"].includes(
  new URL(env.url).hostname,
);

function client(key = env.publishableKey, authorization) {
  return createClient(env.url, key, {
    global: authorization
      ? { headers: { Authorization: `Bearer ${authorization}` } }
      : undefined,
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: false,
    },
  });
}

function waitForChannelSubscription(channel, timeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      callback(value);
    };
    const timeoutId = setTimeout(
      () =>
        finish(
          reject,
          new Error(
            `Realtime subscription did not settle within ${timeoutMs}ms`,
          ),
        ),
      timeoutMs,
    );

    channel.subscribe((status, error) => {
      if (status === "SUBSCRIBED") finish(resolve);
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        finish(
          reject,
          error ?? new Error(`Realtime channel ${status}`),
        );
      }
    });
  });
}

async function openFocusChannel(actor, receiveUpdate, timeoutMs) {
  const expiresAt = Date.now() + timeoutMs;
  let attempt = 0;
  let lastError;

  while (Date.now() < expiresAt) {
    const realtimeDb = client(env.publishableKey, actor.accessToken);
    await realtimeDb.realtime.setAuth(actor.accessToken);
    const channel = realtimeDb
      .channel(`focus-e2e:${actor.id}:${crypto.randomUUID()}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "focus_states",
          filter: `user_id=eq.${actor.id}`,
        },
        receiveUpdate,
      );
    const remainingMs = expiresAt - Date.now();

    try {
      await waitForChannelSubscription(
        channel,
        Math.min(4_000, remainingMs),
      );
      return { channel, realtimeDb };
    } catch (error) {
      lastError = error;
      channel.teardown();
      realtimeDb.realtime.disconnect();
    }

    attempt += 1;
    const backoffMs = Math.min(250 * 2 ** (attempt - 1), 2_000);
    const delayMs = Math.min(backoffMs, expiresAt - Date.now());
    if (delayMs > 0) await delay(delayMs);
  }

  throw new Error(
    `Realtime did not become ready within ${timeoutMs}ms`,
    { cause: lastError },
  );
}

async function observeFocusUpdate(
  actor,
  action,
  payloadMatches,
  timeoutMs = 12_000,
) {
  const updates = [];
  let wakeUpdate = null;
  const receiveUpdate = (payload) => {
    updates.push(payload);
    wakeUpdate?.();
    wakeUpdate = null;
  };
  const waitForUpdate = async (predicate, label, waitMs = timeoutMs) => {
    const expiresAt = Date.now() + waitMs;
    while (true) {
      const matchIndex = updates.findIndex(predicate);
      if (matchIndex >= 0) {
        return updates.splice(matchIndex, 1)[0];
      }
      const remainingMs = expiresAt - Date.now();
      if (remainingMs <= 0) {
        throw new Error(`Timed out waiting for Realtime ${label}`);
      }
      const received = await Promise.race([
        new Promise((resolve) => {
          wakeUpdate = () => resolve(true);
        }),
        delay(remainingMs).then(() => false),
      ]);
      wakeUpdate = null;
      if (!received) {
        throw new Error(`Timed out waiting for Realtime ${label}`);
      }
    }
  };
  const readinessTimeoutMs = localGateway ? 20_000 : timeoutMs;
  const { channel, realtimeDb } = await openFocusChannel(
    actor,
    receiveUpdate,
    readinessTimeoutMs,
  );

  try {
    assert.ok(
      env.secretKey,
      "Realtime readiness probing requires the local secret/service-role key",
    );
    const admin = client(env.secretKey);
    let ready = false;
    let readinessError;
    for (let attempt = 0; attempt < 5 && !ready; attempt += 1) {
      const probeAt = new Date(Date.now() + attempt).toISOString();
      const { error } = await admin
        .from("focus_states")
        .update({ updated_at: probeAt })
        .eq("user_id", actor.id);
      assert.ifError(error);
      try {
        await waitForUpdate(
          (payload) =>
            Date.parse(payload.new.updated_at) === Date.parse(probeAt),
          "readiness probe",
          4_000,
        );
        ready = true;
      } catch (error) {
        readinessError = error;
      }
    }
    if (!ready) throw readinessError;

    const result = await action();
    const payload = await waitForUpdate(
      (candidate) => payloadMatches(result, candidate),
      "focus update",
    );
    return { result, payload };
  } finally {
    await realtimeDb.removeChannel(channel);
    realtimeDb.realtime.disconnect();
  }
}

async function signUp(label, timezone) {
  const suffix = `${Date.now()}-${crypto.randomUUID()}`;
  const email = `molip-e2e-${label}-${suffix}@example.com`;
  const supabase = client();
  const { data, error } = await supabase.auth.signUp({
    email,
    password: PASSWORD,
    options: { data: { timezone } },
  });
  assert.ifError(error);
  assert.ok(
    data.session?.access_token,
    "Local Auth must have email confirmation disabled for this E2E test",
  );
  assert.ok(data.user?.id);
  createdUserIds.push(data.user.id);
  return {
    id: data.user.id,
    email,
    accessToken: data.session.access_token,
    db: client(env.publishableKey, data.session.access_token),
  };
}

async function rawRequest(
  actor,
  path,
  {
    method = "GET",
    body,
    idempotencyKey,
    origin = ORIGIN,
    authorization = actor?.accessToken,
    apikey = true,
    contentType = body === undefined ? undefined : "application/json",
    extraHeaders,
  } = {},
) {
  const headers = new Headers(extraHeaders);
  headers.set("accept", "application/json");
  if (apikey) headers.set("apikey", env.publishableKey);
  if (authorization) headers.set("authorization", `Bearer ${authorization}`);
  if (origin !== null) headers.set("origin", origin);
  if (idempotencyKey) headers.set("idempotency-key", idempotencyKey);
  if (contentType) headers.set("content-type", contentType);

  const response = await fetch(`${apiBase}${path}`, {
    method,
    headers,
    body: body === undefined
      ? undefined
      : typeof body === "string"
      ? body
      : JSON.stringify(body),
  });
  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  return { response, data };
}

async function request(actor, path, options = {}) {
  const result = await rawRequest(actor, path, options);
  if (!result.response.ok) {
    throw new Error(
      `${options.method ?? "GET"} ${path} returned ${result.response.status}: ${
        JSON.stringify(result.data)
      }`,
    );
  }
  return result;
}

function expectError(result, status, code) {
  assert.equal(result.response.status, status, JSON.stringify(result.data));
  assert.equal(result.data?.error?.code, code, JSON.stringify(result.data));
  assert.equal(typeof result.data?.error?.message, "string");
  assert.equal(
    result.response.headers.get("cache-control"),
    "no-store",
    "error responses must not be cached",
  );
}

function localDate(timezone, instant = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant);
  const value = Object.fromEntries(
    parts.filter(({ type }) => type !== "literal").map(({ type, value }) => [
      type,
      value,
    ]),
  );
  return `${value.year}-${value.month}-${value.day}`;
}

function mondayOf(date) {
  const instant = new Date(`${date}T00:00:00.000Z`);
  const daysFromMonday = (instant.getUTCDay() + 6) % 7;
  instant.setUTCDate(instant.getUTCDate() - daysFromMonday);
  return instant.toISOString().slice(0, 10);
}

function shiftDate(date, days) {
  const instant = new Date(`${date}T00:00:00.000Z`);
  instant.setUTCDate(instant.getUTCDate() + days);
  return instant.toISOString().slice(0, 10);
}

function assertTaskContract(task) {
  assert.ok(task && typeof task === "object");
  assert.ok(
    Number.isSafeInteger(task.version) && task.version >= 1,
    `task version must be a positive safe integer: ${JSON.stringify(task)}`,
  );
  assert.ok(
    !Number.isNaN(Date.parse(task.updated_at)),
    `task updated_at must be an RFC3339 timestamp: ${JSON.stringify(task)}`,
  );
  for (
    const field of [
      "schedule_input_mode",
      "duration_minutes",
      "reminder_enabled",
      "reminder_offset_minutes",
      "repeat_frequency",
      "repeat_interval",
      "repeat_end_type",
      "repeat_end_date",
      "repeat_end_count",
      "recurrence_series_id",
      "recurrence_sequence",
      "recurrence_anchor_date",
      "next_occurrence_id",
    ]
  ) {
    assert.ok(
      Object.hasOwn(task, field),
      `task response is missing ${field}: ${JSON.stringify(task)}`,
    );
  }
}

async function cleanup() {
  if (!env.secretKey) {
    console.warn(
      "No local secret/service-role key was found; test users will be removed by the next db reset.",
    );
    return;
  }
  const admin = client(env.secretKey);
  for (const id of createdUserIds.reverse()) {
    const { error } = await admin.auth.admin.deleteUser(id);
    if (error) {
      console.warn(`Could not remove local test user ${id}: ${error.message}`);
    }
  }
}

async function main() {
  console.log(`Molip Edge E2E: ${apiBase}`);

  const health = await request(null, "/health", {
    origin: null,
    authorization: null,
  });
  assert.equal(health.data.status, "ok");
  assert.ok(!Number.isNaN(Date.parse(health.data.server_now)));

  const corsHealth = await request(null, "/health", {
    authorization: null,
  });
  assert.match(
    corsHealth.response.headers.get("access-control-expose-headers") ?? "",
    /retry-after/i,
    "browser clients must be able to read Retry-After",
  );

  const preflight = await rawRequest(null, "/projects", {
    method: "OPTIONS",
    authorization: null,
    apikey: false,
    extraHeaders: {
      "access-control-request-method": "POST",
      "access-control-request-headers":
        "authorization, apikey, content-type, idempotency-key",
    },
  });
  assert.ok(
    [200, 204].includes(preflight.response.status),
    `unexpected preflight status ${preflight.response.status}`,
  );
  const preflightOrigin = preflight.response.headers.get(
    "access-control-allow-origin",
  );
  if (localGateway) {
    assert.ok(
      [ORIGIN, "*"].includes(preflightOrigin),
      `unexpected local gateway origin ${preflightOrigin}`,
    );
  } else {
    assert.equal(preflightOrigin, ORIGIN);
  }
  assert.match(
    preflight.response.headers.get("access-control-allow-headers") ?? "",
    /authorization/i,
  );
  assert.match(
    preflight.response.headers.get("access-control-allow-headers") ?? "",
    /idempotency-key/i,
  );

  const rejectedOrigin = await rawRequest(null, "/health", {
    origin: "https://attacker.invalid",
    authorization: null,
  });
  expectError(rejectedOrigin, 403, "origin_not_allowed");
  const rejectedAllowOrigin = rejectedOrigin.response.headers.get(
    "access-control-allow-origin",
  );
  if (localGateway) {
    assert.ok(
      rejectedAllowOrigin === null || rejectedAllowOrigin === "*",
      `unexpected local gateway origin ${rejectedAllowOrigin}`,
    );
  } else {
    assert.equal(rejectedAllowOrigin, null);
  }

  const unauthorized = await rawRequest(null, "/projects", {
    authorization: null,
  });
  expectError(unauthorized, 401, "unauthorized");

  const alice = await signUp("alice", "Asia/Seoul");
  const bob = await signUp("bob", "UTC");

  const me = await request(alice, "/auth/me");
  assert.deepEqual(me.data.user, {
    id: alice.id,
    email: alice.email,
    timezone: "Asia/Seoul",
  });

  const timezoneUpdate = await request(alice, "/auth/me", {
    method: "PATCH",
    body: { timezone: "America/New_York" },
  });
  assert.equal(timezoneUpdate.data.user.timezone, "America/New_York");
  await request(alice, "/auth/me", {
    method: "PATCH",
    body: { timezone: "Asia/Seoul" },
  });
  const badTimezone = await rawRequest(alice, "/auth/me", {
    method: "PATCH",
    body: { timezone: "Mars/Olympus_Mons" },
  });
  expectError(badTimezone, 422, "validation_error");

  const malformed = await rawRequest(alice, "/projects", {
    method: "POST",
    body: "{",
    idempotencyKey: "malformed-json-key",
  });
  expectError(malformed, 400, "invalid_json");
  const oversized = await rawRequest(alice, "/projects", {
    method: "POST",
    body: `"${"x".repeat(64 * 1024)}"`,
    idempotencyKey: "oversized-json-key",
  });
  expectError(oversized, 413, "payload_too_large");
  const wrongMediaType = await rawRequest(alice, "/projects", {
    method: "POST",
    body: "{}",
    contentType: "text/plain",
    idempotencyKey: "wrong-media-type-key",
  });
  expectError(wrongMediaType, 415, "unsupported_media_type");

  const sharedProjectKey = `shared-project-${crypto.randomUUID()}`;
  const aliceProjectRequests = await Promise.all([
    rawRequest(alice, "/projects", {
      method: "POST",
      body: { name: "Alice project", color: "#123ABC" },
      idempotencyKey: sharedProjectKey,
    }),
    rawRequest(alice, "/projects", {
      method: "POST",
      body: { name: "Alice project", color: "#123ABC" },
      idempotencyKey: sharedProjectKey,
    }),
  ]);
  for (const result of aliceProjectRequests) {
    assert.equal(result.response.status, 201, JSON.stringify(result.data));
  }
  assert.deepEqual(aliceProjectRequests[0].data, aliceProjectRequests[1].data);
  const aliceProject = aliceProjectRequests[0].data;

  const changedReplay = await rawRequest(alice, "/projects", {
    method: "POST",
    body: { name: "Different payload" },
    idempotencyKey: sharedProjectKey,
  });
  expectError(changedReplay, 409, "conflict");

  const bobProject = (
    await request(bob, "/projects", {
      method: "POST",
      body: { name: "Bob project" },
      idempotencyKey: sharedProjectKey,
    })
  ).data;
  assert.notEqual(bobProject.id, aliceProject.id);

  const aliceProjects = await request(alice, "/projects");
  assert.equal(
    aliceProjects.data.projects.filter(({ id }) => id === aliceProject.id)
      .length,
    1,
  );
  assert.ok(
    aliceProjects.data.projects.every(({ id }) => id !== bobProject.id),
  );

  const bobProjectAsAlice = await rawRequest(
    alice,
    `/projects/${bobProject.id}`,
  );
  expectError(bobProjectAsAlice, 404, "not_found");
  const { data: rlsHiddenProjects, error: rlsReadError } = await alice.db
    .from("projects")
    .select("id")
    .eq("id", bobProject.id);
  assert.ifError(rlsReadError);
  assert.deepEqual(rlsHiddenProjects, []);

  const { error: spoofOwnerError } = await alice.db.from("projects").insert({
    user_id: bob.id,
    name: "spoofed owner",
  });
  assert.ok(spoofOwnerError, "RLS must reject a forged project user_id");

  const today = localDate("Asia/Seoul");
  const dayStart = new Date(`${today}T00:00:00+09:00`);
  const dayEnd = new Date(dayStart.getTime() + 86_400_000);
  const createTaskKey = `boundary-task-${crypto.randomUUID()}`;
  const boundaryTaskBody = {
    project_id: aliceProject.id,
    title: "Boundary task",
    notes: "searchable needle",
    estimate_minutes: 25,
    priority: 4,
    due_at: dayStart.toISOString(),
    scheduled_date: null,
    start_time: "09:15",
    end_time: "10:45",
  };
  const boundaryTask = (
    await request(alice, "/tasks", {
      method: "POST",
      body: boundaryTaskBody,
      idempotencyKey: createTaskKey,
    })
  ).data;
  assertTaskContract(boundaryTask);
  assert.equal(boundaryTask.start_time, "09:15");
  assert.equal(boundaryTask.end_time, "10:45");
  assert.equal(boundaryTask.schedule_input_mode, "end_time");
  assert.equal(boundaryTask.duration_minutes, 90);
  assert.equal(
    boundaryTask.estimate_minutes,
    90,
    "the server must derive estimates from the planned time range",
  );
  assert.ok(!("planned_start_time" in boundaryTask));
  assert.ok(!("planned_end_time" in boundaryTask));
  const boundaryReplay = await request(alice, "/tasks", {
    method: "POST",
    body: boundaryTaskBody,
    idempotencyKey: createTaskKey,
  });
  assert.deepEqual(boundaryReplay.data, boundaryTask);

  const outsideTask = (
    await request(alice, "/tasks", {
      method: "POST",
      body: {
        title: "Exact next-day boundary",
        due_at: dayEnd.toISOString(),
      },
      idempotencyKey: `outside-task-${crypto.randomUUID()}`,
    })
  ).data;
  const secondTimerTask = (
    await request(alice, "/tasks", {
      method: "POST",
      body: { title: "Timer competitor", priority: 1 },
      idempotencyKey: `timer-task-${crypto.randomUUID()}`,
    })
  ).data;
  const scheduledOnlyTask = (
    await request(alice, "/tasks", {
      method: "POST",
      body: { title: "Scheduled-only task", scheduled_date: today },
      idempotencyKey: `scheduled-task-${crypto.randomUUID()}`,
    })
  ).data;
  const futureDate = shiftDate(today, 7);
  const scheduleContractTask = (
    await request(alice, "/tasks", {
      method: "POST",
      body: {
        title: "Duration, reminder, and repeat contract",
        scheduled_date: futureDate,
        start_time: "09:15",
        schedule_input_mode: "duration",
        duration_minutes: 90,
        reminder_enabled: true,
        reminder_offset_minutes: 15,
        repeat_frequency: "weekly",
        repeat_interval: 2,
        repeat_end_type: "count",
        repeat_end_count: 3,
      },
      idempotencyKey: `schedule-contract-${crypto.randomUUID()}`,
    })
  ).data;
  assertTaskContract(scheduleContractTask);
  assert.equal(scheduleContractTask.scheduled_date, futureDate);
  assert.equal(scheduleContractTask.start_time, "09:15");
  assert.equal(scheduleContractTask.end_time, "10:45");
  assert.equal(scheduleContractTask.schedule_input_mode, "duration");
  assert.equal(scheduleContractTask.duration_minutes, 90);
  assert.equal(scheduleContractTask.estimate_minutes, 90);
  assert.equal(scheduleContractTask.reminder_enabled, true);
  assert.equal(scheduleContractTask.reminder_offset_minutes, 15);
  assert.equal(scheduleContractTask.repeat_frequency, "weekly");
  assert.equal(scheduleContractTask.repeat_interval, 2);
  assert.equal(scheduleContractTask.repeat_end_type, "count");
  assert.equal(scheduleContractTask.repeat_end_count, 3);
  assert.equal(scheduleContractTask.recurrence_series_id, scheduleContractTask.id);
  assert.equal(scheduleContractTask.recurrence_sequence, 1);
  assert.equal(scheduleContractTask.recurrence_anchor_date, futureDate);
  assert.equal(scheduleContractTask.next_occurrence_id, null);

  const finalSupportedDateTask = (
    await request(alice, "/tasks", {
      method: "POST",
      body: {
        title: "Final supported recurrence date",
        scheduled_date: "9999-12-31",
        repeat_frequency: "daily",
      },
      idempotencyKey: `final-date-task-${crypto.randomUUID()}`,
    })
  ).data;
  const finalSupportedDateCompletion = await request(
    alice,
    `/tasks/${finalSupportedDateTask.id}/completion`,
    {
      method: "POST",
      body: {
        completed: true,
        base_version: finalSupportedDateTask.version,
      },
      idempotencyKey: `final-date-complete-${crypto.randomUUID()}`,
    },
  );
  assert.ok(finalSupportedDateCompletion.data.completed_at);
  assert.equal(finalSupportedDateCompletion.data.next_occurrence_id, null);
  const completedRecurrenceChange = await rawRequest(
    alice,
    `/tasks/${finalSupportedDateTask.id}`,
    {
      method: "PATCH",
      body: {
        repeat_interval: 2,
        base_version: finalSupportedDateCompletion.data.version,
      },
      idempotencyKey: `completed-recurrence-${crypto.randomUUID()}`,
    },
  );
  expectError(completedRecurrenceChange, 409, "conflict");

  const atomicTimerTask = (
    await request(alice, "/tasks", {
      method: "POST",
      body: { title: "Atomic completion timer" },
      idempotencyKey: `atomic-timer-task-${crypto.randomUUID()}`,
    })
  ).data;
  const bobCalendarTask = (
    await request(bob, "/tasks", {
      method: "POST",
      body: { title: "Bob private calendar task", scheduled_date: today },
      idempotencyKey: `bob-calendar-task-${crypto.randomUUID()}`,
    })
  ).data;

  const crossOwnerTask = await rawRequest(alice, "/tasks", {
    method: "POST",
    body: { title: "Cross owner", project_id: bobProject.id },
    idempotencyKey: `cross-task-${crypto.randomUUID()}`,
  });
  assert.ok(
    [403, 404, 422].includes(crossOwnerTask.response.status),
    JSON.stringify(crossOwnerTask.data),
  );

  const firstPage = await request(alice, "/tasks?limit=2&offset=0");
  assert.equal(firstPage.data.tasks.length, 2);
  assert.equal(firstPage.data.has_more, true);
  assert.equal(firstPage.data.next_offset, 2);
  firstPage.data.tasks.forEach(assertTaskContract);
  const secondPage = await request(
    alice,
    `/tasks?limit=2&offset=${firstPage.data.next_offset}`,
  );
  assert.equal(secondPage.data.tasks.length, 2);
  assert.equal(secondPage.data.next_offset, 4);
  assert.equal(
    new Set([
      ...firstPage.data.tasks.map(({ id }) => id),
      ...secondPage.data.tasks.map(({ id }) => id),
    ]).size,
    4,
    "offset pages must not repeat tasks",
  );

  const keysetFirstPage = await request(alice, "/tasks?limit=2");
  assert.equal(keysetFirstPage.data.tasks.length, 2);
  assert.equal(keysetFirstPage.data.has_more, true);
  assert.match(keysetFirstPage.data.next_cursor, /^[A-Za-z0-9_-]+$/);
  const insertedAfterFirstPage = (
    await request(alice, "/tasks", {
      method: "POST",
      body: { title: "Inserted during keyset traversal" },
      idempotencyKey: `keyset-insert-${crypto.randomUUID()}`,
    })
  ).data;
  const keysetSecondPage = await request(
    alice,
    `/tasks?limit=2&cursor=${encodeURIComponent(keysetFirstPage.data.next_cursor)}`,
  );
  assert.equal(keysetSecondPage.data.tasks.length, 2);
  assert.equal(keysetSecondPage.data.next_offset, null);
  assert.equal(
    new Set([
      ...keysetFirstPage.data.tasks.map(({ id }) => id),
      ...keysetSecondPage.data.tasks.map(({ id }) => id),
    ]).size,
    4,
    "keyset pages must not repeat tasks after a concurrent insert",
  );
  assert.ok(
    !keysetSecondPage.data.tasks.some(
      ({ id }) => id === insertedAfterFirstPage.id,
    ),
    "a task inserted ahead of the cursor must not shift the remaining traversal",
  );

  const filteredToday = await request(
    alice,
    "/tasks?today=true&q=needle&priority=4",
  );
  assert.deepEqual(
    filteredToday.data.tasks.map(({ id }) => id),
    [boundaryTask.id],
  );
  const allToday = await request(alice, "/tasks?today=true");
  const todayIds = allToday.data.tasks.map(({ id }) => id);
  assert.ok(todayIds.includes(boundaryTask.id));
  assert.ok(todayIds.includes(scheduledOnlyTask.id));
  assert.ok(!todayIds.includes(outsideTask.id));

  const tasksForToday = await request(alice, `/tasks/day?date=${today}`);
  assert.equal(tasksForToday.data.date, today);
  assert.equal(tasksForToday.data.timezone, "Asia/Seoul");
  assert.deepEqual(
    tasksForToday.data.tasks.map(({ id }) => id).sort(),
    [boundaryTask.id, scheduledOnlyTask.id].sort(),
  );
  assert.ok(
    tasksForToday.data.tasks.every(({ id }) => id !== bobCalendarTask.id),
  );

  const bobTasksForToday = await request(bob, `/tasks/day?date=${today}`);
  assert.deepEqual(
    bobTasksForToday.data.tasks.map(({ id }) => id),
    [bobCalendarTask.id],
  );

  for (const period of ["day", "week", "month"]) {
    const activity = await request(
      alice,
      `/reports/tasks?period=${period}&anchor=${today}`,
    );
    assert.equal(activity.data.period, period);
    assert.equal(activity.data.anchor, today);
    assert.equal(activity.data.timezone, "Asia/Seoul");
    assert.equal(
      activity.data.summary.total_tasks,
      activity.data.summary.completed_tasks +
        activity.data.summary.incomplete_tasks,
    );
    assert.equal(
      activity.data.summary.total_tasks,
      activity.data.days.reduce(
        (total, day) => total + day.total_tasks,
        0,
      ),
    );
    assert.ok(activity.data.days.some(({ date }) => date === today));
  }

  const dailyActivity = await request(
    alice,
    `/reports/tasks?period=day&anchor=${today}`,
  );
  assert.deepEqual(dailyActivity.data.summary, {
    total_tasks: 2,
    completed_tasks: 0,
    incomplete_tasks: 2,
  });
  assert.equal(dailyActivity.data.days.length, 1);

  const bobActivity = await request(
    bob,
    `/reports/tasks?period=day&anchor=${today}`,
  );
  assert.deepEqual(bobActivity.data.summary, {
    total_tasks: 1,
    completed_tasks: 0,
    incomplete_tasks: 1,
  });

  for (
    const path of [
      "/reports/tasks",
      `/reports/tasks?period=year&anchor=${today}`,
      "/reports/tasks?period=month&anchor=2026-02-29",
      `/reports/tasks?period=day&period=week&anchor=${today}`,
      `/reports/tasks?period=day&anchor=${today}&extra=true`,
      "/tasks/day?date=2026-02-29",
      `/tasks/day?date=${today}&date=${today}`,
      `/tasks/day?date=${today}&extra=true`,
      "/tasks?limit=0",
      "/tasks?limit=101",
      "/tasks?offset=-1",
      "/tasks?cursor=not%2Fbase64",
      "/tasks?cursor=abcde",
      `/tasks?cursor=${encodeURIComponent(keysetFirstPage.data.next_cursor)}&offset=0`,
      "/tasks?limit=2&limit=3",
    ]
  ) {
    expectError(
      await rawRequest(alice, path),
      422,
      "validation_error",
    );
  }

  const rescheduleKey = `reschedule-${crypto.randomUUID()}`;
  const rescheduleBody = {
    start_time: "10:00",
    end_time: "10:30",
    estimate_minutes: 999,
    base_version: boundaryTask.version,
  };
  const rescheduledTask = await request(alice, `/tasks/${boundaryTask.id}`, {
    method: "PATCH",
    body: rescheduleBody,
    idempotencyKey: rescheduleKey,
  });
  assertTaskContract(rescheduledTask.data);
  assert.ok(rescheduledTask.data.version > boundaryTask.version);
  assert.equal(rescheduledTask.data.start_time, "10:00");
  assert.equal(rescheduledTask.data.end_time, "10:30");
  assert.equal(
    rescheduledTask.data.estimate_minutes,
    30,
    "task updates must derive estimates in the database",
  );
  const rescheduleReplay = await request(
    alice,
    `/tasks/${boundaryTask.id}`,
    {
      method: "PATCH",
      body: rescheduleBody,
      idempotencyKey: rescheduleKey,
    },
  );
  assert.deepEqual(
    rescheduleReplay.data,
    rescheduledTask.data,
    "a retried task patch must replay the original response",
  );

  const stalePatch = await rawRequest(alice, `/tasks/${boundaryTask.id}`, {
    method: "PATCH",
    body: {
      title: "A stale client must not overwrite the current task",
      base_version: boundaryTask.version,
    },
    idempotencyKey: `stale-patch-${crypto.randomUUID()}`,
  });
  expectError(stalePatch, 409, "conflict");

  for (
    const body of [
      { start_time: "11:00" },
      { start_time: "11:00", end_time: null },
      { start_time: "11:00", end_time: "10:00" },
      { start_time: "9:00", end_time: "10:00" },
    ]
  ) {
    expectError(
      await rawRequest(alice, `/tasks/${boundaryTask.id}`, {
        method: "PATCH",
        body: {
          ...body,
          base_version: rescheduledTask.data.version,
        },
        idempotencyKey: `invalid-patch-${crypto.randomUUID()}`,
      }),
      422,
      "validation_error",
    );
  }

  const clearedTask = await request(alice, `/tasks/${boundaryTask.id}`, {
    method: "PATCH",
    body: {
      project_id: null,
      due_at: null,
      scheduled_date: null,
      start_time: null,
      end_time: null,
      title: "Boundary task updated",
      base_version: rescheduledTask.data.version,
    },
    idempotencyKey: `clear-task-${crypto.randomUUID()}`,
  });
  assertTaskContract(clearedTask.data);
  assert.ok(clearedTask.data.version > rescheduledTask.data.version);
  assert.equal(clearedTask.data.project_id, null);
  assert.equal(clearedTask.data.due_at, null);
  assert.equal(clearedTask.data.scheduled_date, null);
  assert.equal(clearedTask.data.start_time, null);
  assert.equal(clearedTask.data.end_time, null);

  const completionKey = `complete-task-${crypto.randomUUID()}`;
  const completionBody = {
    completed: true,
    base_version: clearedTask.data.version,
  };
  const completion = await request(
    alice,
    `/tasks/${boundaryTask.id}/completion`,
    {
      method: "POST",
      body: completionBody,
      idempotencyKey: completionKey,
    },
  );
  assertTaskContract(completion.data);
  assert.ok(completion.data.completed_at);
  assert.ok(completion.data.version > clearedTask.data.version);
  const completionTimestamp = completion.data.completed_at;
  const completionReplay = await request(
    alice,
    `/tasks/${boundaryTask.id}/completion`,
    {
      method: "POST",
      body: completionBody,
      idempotencyKey: completionKey,
    },
  );
  assert.deepEqual(
    completionReplay.data,
    completion.data,
    "an idempotency-key replay must preserve the completion timestamp",
  );
  const completionNoOp = await request(
    alice,
    `/tasks/${boundaryTask.id}/completion`,
    {
      method: "POST",
      body: {
        completed: true,
        base_version: completion.data.version,
      },
      idempotencyKey: `complete-no-op-${crypto.randomUUID()}`,
    },
  );
  assert.equal(completionNoOp.data.completed_at, completionTimestamp);
  assert.equal(
    completionNoOp.data.version,
    completion.data.version,
    "setting the same completion state must not increment task version",
  );
  const staleCompletion = await rawRequest(
    alice,
    `/tasks/${boundaryTask.id}/completion`,
    {
      method: "POST",
      body: {
        completed: false,
        base_version: clearedTask.data.version,
      },
      idempotencyKey: `stale-completion-${crypto.randomUUID()}`,
    },
  );
  expectError(staleCompletion, 409, "conflict");

  const disposable = (
    await request(alice, "/tasks", {
      method: "POST",
      body: { title: "Disposable" },
      idempotencyKey: `disposable-${crypto.randomUUID()}`,
    })
  ).data;
  const deleteKey = `delete-task-${crypto.randomUUID()}`;
  const deletePath = `/tasks/${disposable.id}?base_version=${disposable.version}`;
  const deleted = await request(alice, deletePath, {
    method: "DELETE",
    idempotencyKey: deleteKey,
  });
  assert.equal(deleted.response.status, 204);
  const deleteReplay = await request(alice, deletePath, {
    method: "DELETE",
    idempotencyKey: deleteKey,
  });
  assert.equal(deleteReplay.response.status, 204);
  const deletedRead = await rawRequest(alice, `/tasks/${disposable.id}`);
  expectError(deletedRead, 404, "not_found");

  const focusBeforeInvalidStarts = await request(alice, "/timers/current");
  const completedTimerStart = await rawRequest(alice, "/timers/start", {
    method: "POST",
    body: {
      task_id: boundaryTask.id,
      expected_timer_id: null,
      base_revision: focusBeforeInvalidStarts.data.revision,
    },
    idempotencyKey: `completed-timer-start-${crypto.randomUUID()}`,
  });
  expectError(completedTimerStart, 409, "conflict");
  const deletedTimerStart = await rawRequest(alice, "/timers/start", {
    method: "POST",
    body: {
      task_id: disposable.id,
      expected_timer_id: null,
      base_revision: focusBeforeInvalidStarts.data.revision,
    },
    idempotencyKey: `deleted-timer-start-${crypto.randomUUID()}`,
  });
  expectError(deletedTimerStart, 404, "not_found");

  const directTimerWrite = await alice.db.from("timers").insert({
    user_id: alice.id,
    task_id: secondTimerTask.id,
    status: "running",
    started_at: new Date().toISOString(),
    segment_started_at: new Date().toISOString(),
  });
  assert.ok(
    directTimerWrite.error,
    "authenticated clients must not directly forge timer rows",
  );
  const ownFocusState = await alice.db
    .from("focus_states")
    .select("user_id, current_timer_id, revision");
  assert.ifError(ownFocusState.error);
  assert.equal(ownFocusState.data.length, 1);
  assert.equal(ownFocusState.data[0].user_id, alice.id);
  const directFocusWrite = await alice.db
    .from("focus_states")
    .update({ revision: ownFocusState.data[0].revision + 1 })
    .eq("user_id", alice.id);
  assert.ok(
    directFocusWrite.error,
    "authenticated clients must not forge canonical focus revisions",
  );
  const unversionedPause = await rawRequest(alice, "/timers/pause", {
    method: "POST",
    body: { task_id: null },
    idempotencyKey: `unversioned-pause-${crypto.randomUUID()}`,
  });
  expectError(
    unversionedPause,
    409,
    "conflict",
  );

  const observedTimerStarts = await observeFocusUpdate(
    alice,
    () =>
      Promise.all([
        rawRequest(alice, "/timers/start", {
          method: "POST",
          body: {
            task_id: outsideTask.id,
            expected_timer_id: null,
            base_revision: focusBeforeInvalidStarts.data.revision,
          },
          idempotencyKey: `timer-start-a-${crypto.randomUUID()}`,
        }),
        rawRequest(alice, "/timers/start", {
          method: "POST",
          body: {
            task_id: secondTimerTask.id,
            expected_timer_id: null,
            base_revision: focusBeforeInvalidStarts.data.revision,
          },
          idempotencyKey: `timer-start-b-${crypto.randomUUID()}`,
        }),
      ]),
    (results, payload) =>
      results.some(
        ({ response, data }) =>
          response.status === 200
          && data.revision === payload.new.revision,
      ),
  );
  const timerStarts = observedTimerStarts.result;
  assert.deepEqual(
    timerStarts.map(({ response }) => response.status).sort(),
    [200, 409],
    timerStarts.map(({ data }) => JSON.stringify(data)).join("\n"),
  );
  const started = timerStarts.find(({ response }) => response.status === 200);
  const rejectedStart = timerStarts.find(
    ({ response }) => response.status === 409,
  );
  assert.equal(started.data.timer.status, "running");
  assert.equal(started.data.revision, focusBeforeInvalidStarts.data.revision + 1);
  assert.equal(
    observedTimerStarts.payload.new.revision,
    started.data.revision,
    "the other client receives the winning focus revision through Realtime",
  );
  assert.equal(
    rejectedStart.data.error.details.current.timer.id,
    started.data.timer.id,
    "a stale client receives the canonical winning timer in conflict details",
  );
  assert.ok(!Number.isNaN(Date.parse(started.data.server_now)));

  await delay(1_150);
  const recovered = await request(alice, "/timers/current");
  assert.equal(recovered.data.timer.id, started.data.timer.id);
  assert.ok(
    recovered.data.elapsed_seconds >= started.data.elapsed_seconds + 1,
    "current timer must advance from server wall-clock timestamps",
  );

  const paused = await request(alice, "/timers/pause", {
    method: "POST",
    body: {
      expected_timer_id: recovered.data.timer.id,
      base_revision: recovered.data.revision,
    },
    idempotencyKey: `timer-pause-${crypto.randomUUID()}`,
  });
  assert.equal(paused.data.timer.status, "paused");
  assert.equal(paused.data.revision, started.data.revision + 1);
  const pausedElapsed = paused.data.elapsed_seconds;
  await delay(1_150);
  const stillPaused = await request(alice, "/timers/current");
  assert.equal(stillPaused.data.elapsed_seconds, pausedElapsed);

  const resumed = await request(alice, "/timers/resume", {
    method: "POST",
    body: {
      expected_timer_id: paused.data.timer.id,
      base_revision: paused.data.revision,
    },
    idempotencyKey: `timer-resume-${crypto.randomUUID()}`,
  });
  await delay(1_150);
  const stopped = await request(alice, "/timers/stop", {
    method: "POST",
    body: {
      expected_timer_id: resumed.data.timer.id,
      base_revision: resumed.data.revision,
    },
    idempotencyKey: `timer-stop-${crypto.randomUUID()}`,
  });
  assert.equal(stopped.data.timer, null);
  assert.equal(stopped.data.revision, resumed.data.revision + 1);
  assert.ok(stopped.data.elapsed_seconds >= pausedElapsed + 1);

  const activeRows = await alice.db
    .from("timers")
    .select("id")
    .in("status", ["running", "paused"]);
  assert.ifError(activeRows.error);
  assert.equal(activeRows.data.length, 0);

  const trackedTaskId = started.data.timer.task_id;
  const trackedTask = await request(alice, `/tasks/${trackedTaskId}`);
  assert.ok(trackedTask.data.tracked_seconds >= pausedElapsed + 1);

  const legacyStart = await rawRequest(alice, "/timers/start", {
    method: "POST",
    body: { task_id: secondTimerTask.id },
    idempotencyKey: `legacy-timer-start-${crypto.randomUUID()}`,
  });
  expectError(legacyStart, 409, "conflict");
  assert.match(legacyStart.data.error.message, /upgrade|required|reload/i);
  const currentAfterLegacyReject = await request(alice, "/timers/current");
  assert.equal(currentAfterLegacyReject.data.timer, null);
  assert.equal(
    currentAfterLegacyReject.data.revision,
    stopped.data.revision,
    "a fresh revision-less start must not advance focus state",
  );

  const atomicStart = await request(alice, "/timers/start", {
    method: "POST",
    body: {
      task_id: atomicTimerTask.id,
      expected_timer_id: null,
      base_revision: currentAfterLegacyReject.data.revision,
    },
    idempotencyKey: `atomic-timer-start-${crypto.randomUUID()}`,
  });
  assert.equal(atomicStart.data.timer.task_id, atomicTimerTask.id);
  assert.equal(
    atomicStart.data.revision,
    currentAfterLegacyReject.data.revision + 1,
    "a revisioned start atomically advances the canonical revision",
  );

  const delayedLegacyStop = await rawRequest(alice, "/timers/stop", {
    method: "POST",
    body: {},
    idempotencyKey: `legacy-timer-stop-${crypto.randomUUID()}`,
  });
  expectError(delayedLegacyStop, 409, "conflict");
  const currentAfterLegacyStop = await request(alice, "/timers/current");
  assert.equal(currentAfterLegacyStop.data.timer.id, atomicStart.data.timer.id);
  assert.equal(
    currentAfterLegacyStop.data.revision,
    atomicStart.data.revision,
    "a delayed revision-less stop cannot stop a newer device's timer",
  );

  await delay(1_150);
  const atomicTimerCompletion = await request(
    alice,
    `/tasks/${atomicTimerTask.id}/completion`,
    {
      method: "POST",
      body: {
        completed: true,
        base_version: atomicTimerTask.version,
      },
      idempotencyKey: `atomic-timer-completion-${crypto.randomUUID()}`,
    },
  );
  assert.ok(atomicTimerCompletion.data.completed_at);
  assert.ok(
    atomicTimerCompletion.data.tracked_seconds >= 1,
    "completing a running task must finalize its active timer segment",
  );
  const currentAfterCompletion = await request(alice, "/timers/current");
  assert.equal(
    currentAfterCompletion.data.timer,
    null,
    "task completion and active timer stop must commit atomically",
  );
  const { data: atomicTimerRows, error: atomicTimerRowsError } = await alice.db
    .from("timers")
    .select("status, stopped_at, segment_started_at")
    .eq("task_id", atomicTimerTask.id);
  assert.ifError(atomicTimerRowsError);
  assert.equal(atomicTimerRows.length, 1);
  assert.equal(atomicTimerRows[0].status, "stopped");
  assert.ok(!Number.isNaN(Date.parse(atomicTimerRows[0].stopped_at)));
  assert.equal(atomicTimerRows[0].segment_started_at, null);
  const resumeAfterCompletion = await rawRequest(alice, "/timers/resume", {
    method: "POST",
    body: {
      expected_timer_id: atomicStart.data.timer.id,
      base_revision: atomicStart.data.revision,
    },
    idempotencyKey: `completed-timer-resume-${crypto.randomUUID()}`,
  });
  expectError(resumeAfterCompletion, 409, "conflict");
  const restartAfterCompletion = await rawRequest(alice, "/timers/start", {
    method: "POST",
    body: {
      task_id: atomicTimerTask.id,
      expected_timer_id: null,
      base_revision: currentAfterCompletion.data.revision,
    },
    idempotencyKey: `completed-timer-restart-${crypto.randomUUID()}`,
  });
  expectError(restartAfterCompletion, 409, "conflict");

  const daily = await request(alice, `/reports/daily?date=${today}`);
  assert.ok(daily.data.total_seconds >= trackedTask.data.tracked_seconds);
  assert.ok(
    daily.data.tasks.some(
      ({ task_id, seconds }) =>
        task_id === trackedTaskId && seconds >= pausedElapsed + 1,
    ),
  );
  assert.ok(
    daily.data.tasks.some(
      ({ task_id, seconds }) => task_id === atomicTimerTask.id && seconds >= 1,
    ),
  );
  assert.equal(daily.data.completed_tasks, 3);

  const weekly = await request(
    alice,
    `/reports/weekly?week_start=${mondayOf(today)}`,
  );
  assert.ok(weekly.data.total_seconds >= daily.data.total_seconds);
  const badWeek = await rawRequest(
    alice,
    `/reports/weekly?week_start=${today}`,
  );
  if (mondayOf(today) !== today) {
    expectError(badWeek, 422, "validation_error");
  }

  const bobDaily = await request(bob, "/reports/daily");
  assert.equal(bobDaily.data.total_seconds, 0);
  assert.equal(bobDaily.data.completed_tasks, 0);
  assert.deepEqual(bobDaily.data.tasks, []);

  const updateProjectKey = `project-update-${crypto.randomUUID()}`;
  const updateProjectOptions = {
    method: "PATCH",
    body: { name: "Alice project updated", color: null },
    idempotencyKey: updateProjectKey,
  };
  const updatedProject = await request(
    alice,
    `/projects/${aliceProject.id}`,
    updateProjectOptions,
  );
  assert.equal(updatedProject.data.name, "Alice project updated");
  assert.equal(updatedProject.data.color, null);
  const updatedProjectReplay = await request(
    alice,
    `/projects/${aliceProject.id}`,
    updateProjectOptions,
  );
  assert.deepEqual(updatedProjectReplay.data, updatedProject.data);

  const missingProjectUpdateKey = await rawRequest(
    alice,
    `/projects/${aliceProject.id}`,
    {
      method: "PATCH",
      body: { name: "Must not update" },
    },
  );
  expectError(
    missingProjectUpdateKey,
    400,
    "idempotency_key_required",
  );

  const directProjectUpdate = await alice.db
    .from("projects")
    .update({ name: "Direct update must fail" })
    .eq("id", aliceProject.id);
  assert.ok(
    directProjectUpdate.error,
    "authenticated callers must not update projects directly",
  );
  const directProjectDelete = await alice.db
    .from("projects")
    .delete()
    .eq("id", aliceProject.id);
  assert.ok(
    directProjectDelete.error,
    "authenticated callers must not delete projects directly",
  );

  const deleteProjectKey = `project-delete-${crypto.randomUUID()}`;
  const missingProjectDeleteKey = await rawRequest(
    alice,
    `/projects/${aliceProject.id}`,
    { method: "DELETE" },
  );
  expectError(
    missingProjectDeleteKey,
    400,
    "idempotency_key_required",
  );
  const projectDelete = await request(
    alice,
    `/projects/${aliceProject.id}`,
    {
      method: "DELETE",
      idempotencyKey: deleteProjectKey,
    },
  );
  assert.equal(projectDelete.response.status, 204);
  const projectDeleteReplay = await request(
    alice,
    `/projects/${aliceProject.id}`,
    {
      method: "DELETE",
      idempotencyKey: deleteProjectKey,
    },
  );
  assert.equal(projectDeleteReplay.response.status, 204);

  console.log(
    "Edge E2E passed: auth, RLS, Realtime, versioned CRUD, pagination, schedules, timer invariants, reports, CORS.",
  );
}

try {
  await main();
} finally {
  await cleanup();
}
