import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

import { createClient } from "@supabase/supabase-js";

const ORIGIN = process.env.TEST_FRONTEND_ORIGIN ?? "http://localhost:3000";
const PASSWORD = "correct horse battery staple";

function localStatus() {
  try {
    return JSON.parse(
      execFileSync(
        process.platform === "win32" ? "npx.cmd" : "npx",
        ["supabase", "status", "-o", "json"],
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
  assert.equal(boundaryTask.start_time, "09:15");
  assert.equal(boundaryTask.end_time, "10:45");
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
    ]
  ) {
    expectError(
      await rawRequest(alice, path),
      422,
      "validation_error",
    );
  }

  const rescheduledTask = await request(
    alice,
    `/tasks/${boundaryTask.id}`,
    {
      method: "PATCH",
      body: {
        start_time: "10:00",
        end_time: "10:30",
        estimate_minutes: 999,
      },
    },
  );
  assert.equal(rescheduledTask.data.start_time, "10:00");
  assert.equal(rescheduledTask.data.end_time, "10:30");
  assert.equal(
    rescheduledTask.data.estimate_minutes,
    30,
    "task updates must derive estimates in the database",
  );

  for (const body of [
    { start_time: "11:00" },
    { start_time: "11:00", end_time: null },
    { start_time: "11:00", end_time: "10:00" },
    { start_time: "9:00", end_time: "10:00" },
  ]) {
    expectError(
      await rawRequest(alice, `/tasks/${boundaryTask.id}`, {
        method: "PATCH",
        body,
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
    },
  });
  assert.equal(clearedTask.data.project_id, null);
  assert.equal(clearedTask.data.due_at, null);
  assert.equal(clearedTask.data.scheduled_date, null);
  assert.equal(clearedTask.data.start_time, null);
  assert.equal(clearedTask.data.end_time, null);

  for (const completed of [true, true, false, false, true]) {
    const completion = await request(
      alice,
      `/tasks/${boundaryTask.id}/completion`,
      { method: "POST", body: { completed } },
    );
    assert.equal(completion.data.completed_at === null, !completed);
  }

  const disposable = (
    await request(alice, "/tasks", {
      method: "POST",
      body: { title: "Disposable" },
      idempotencyKey: `disposable-${crypto.randomUUID()}`,
    })
  ).data;
  const deleted = await request(alice, `/tasks/${disposable.id}`, {
    method: "DELETE",
  });
  assert.equal(deleted.response.status, 204);
  const deletedRead = await rawRequest(alice, `/tasks/${disposable.id}`);
  expectError(deletedRead, 404, "not_found");

  const directTimerWrite = await alice.db.from("timers").insert({
    user_id: alice.id,
    task_id: boundaryTask.id,
    status: "running",
    started_at: new Date().toISOString(),
    segment_started_at: new Date().toISOString(),
  });
  assert.ok(
    directTimerWrite.error,
    "authenticated clients must not directly forge timer rows",
  );

  const timerStarts = await Promise.all([
    rawRequest(alice, "/timers/start", {
      method: "POST",
      body: { task_id: boundaryTask.id },
      idempotencyKey: `timer-start-a-${crypto.randomUUID()}`,
    }),
    rawRequest(alice, "/timers/start", {
      method: "POST",
      body: { task_id: secondTimerTask.id },
      idempotencyKey: `timer-start-b-${crypto.randomUUID()}`,
    }),
  ]);
  assert.deepEqual(
    timerStarts.map(({ response }) => response.status).sort(),
    [200, 409],
    timerStarts.map(({ data }) => JSON.stringify(data)).join("\n"),
  );
  const started = timerStarts.find(({ response }) => response.status === 200);
  assert.equal(started.data.timer.status, "running");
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
    body: {},
    idempotencyKey: `timer-pause-${crypto.randomUUID()}`,
  });
  assert.equal(paused.data.timer.status, "paused");
  const pausedElapsed = paused.data.elapsed_seconds;
  await delay(1_150);
  const stillPaused = await request(alice, "/timers/current");
  assert.equal(stillPaused.data.elapsed_seconds, pausedElapsed);

  await request(alice, "/timers/resume", {
    method: "POST",
    body: {},
    idempotencyKey: `timer-resume-${crypto.randomUUID()}`,
  });
  await delay(1_150);
  const stopped = await request(alice, "/timers/stop", {
    method: "POST",
    body: {},
    idempotencyKey: `timer-stop-${crypto.randomUUID()}`,
  });
  assert.equal(stopped.data.timer, null);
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

  const daily = await request(alice, `/reports/daily?date=${today}`);
  assert.ok(daily.data.total_seconds >= trackedTask.data.tracked_seconds);
  assert.ok(
    daily.data.tasks.some(
      ({ task_id, seconds }) =>
        task_id === trackedTaskId && seconds >= pausedElapsed + 1,
    ),
  );
  assert.equal(daily.data.completed_tasks, 1);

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

  const updatedProject = await request(
    alice,
    `/projects/${aliceProject.id}`,
    {
      method: "PATCH",
      body: { name: "Alice project updated", color: null },
    },
  );
  assert.equal(updatedProject.data.name, "Alice project updated");
  assert.equal(updatedProject.data.color, null);
  const projectDelete = await request(
    alice,
    `/projects/${aliceProject.id}`,
    { method: "DELETE" },
  );
  assert.equal(projectDelete.response.status, 204);

  console.log(
    "Edge E2E passed: auth, RLS, CRUD, schedules, timezone, timer, reports, CORS.",
  );
}

try {
  await main();
} finally {
  await cleanup();
}
