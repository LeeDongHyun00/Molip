import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { createServer } from "vite";

import { currentLegalVersion } from "./support/legal-version.mjs";

process.env.VITE_SUPABASE_URL = "https://molip-test.supabase.co";
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = "test-publishable-key";

async function apiHarness() {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });
  const supabaseModule = await vite.ssrLoadModule("/src/supabase.ts");
  const { getSupabaseClient } = supabaseModule;
  const client = getSupabaseClient();
  const apiModule = await vite.ssrLoadModule("/src/api.ts");
  // Translations load on demand in the app; tests switch locales directly.
  await (await vite.ssrLoadModule("/src/i18n.tsx")).loadTranslations();
  return { vite, client, supabaseModule, ...apiModule };
}

function session(accessToken = "access-token", ownerId = "user-a") {
  return {
    access_token: accessToken,
    refresh_token: `refresh-${ownerId}`,
    user: { id: ownerId },
  };
}

function sessionWithLineage(accessToken, ownerId, sessionId) {
  const payload = Buffer.from(JSON.stringify({
    sub: ownerId,
    session_id: sessionId,
  })).toString("base64url");
  return session(`header.${payload}.${accessToken}`, ownerId);
}

function taskResponse(overrides = {}) {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    project_id: null,
    title: "Task",
    notes: "",
    estimate_minutes: 25,
    priority: 0,
    due_at: null,
    scheduled_date: null,
    start_time: null,
    end_time: null,
    end_day_offset: 0,
    schedule_input_mode: "end_time",
    duration_minutes: null,
    reminder_enabled: false,
    reminder_offset_minutes: null,
    repeat_frequency: "none",
    repeat_interval: 1,
    repeat_end_type: "never",
    repeat_end_date: null,
    repeat_end_count: null,
    recurrence_series_id: null,
    recurrence_sequence: 1,
    recurrence_anchor_date: null,
    next_occurrence_id: null,
    completed_at: null,
    tracked_seconds: 0,
    version: 1,
    updated_at: "2026-07-27T12:00:00Z",
    ...overrides,
  };
}

function timerSnapshot(overrides = {}) {
  return {
    timer: null,
    revision: 1,
    updated_at: "2026-07-27T00:00:00.000Z",
    server_now: "2026-07-27T00:00:00.000Z",
    elapsed_seconds: 0,
    ...overrides,
  };
}

function deferred() {
  let resolve;
  const promise = new Promise((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

function memoryLocalStorage(entries = []) {
  const values = new Map(entries);
  return {
    values,
    storage: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, String(value)),
      removeItem: (key) => values.delete(key),
      clear: () => values.clear(),
      key: (index) => [...values.keys()][index] ?? null,
      get length() {
        return values.size;
      },
    },
  };
}

test("product requests use the Edge Function URL and Supabase bearer headers", async () => {
  const { vite, client, api } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const calls = [];

  try {
    client.auth.getSession = async () => ({
      data: { session: session() },
      error: null,
    });
    globalThis.fetch = async (url, init) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify({ projects: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    await api.projects();

    assert.equal(
      calls[0].url,
      "https://molip-test.supabase.co/functions/v1/api/api/v1/projects",
    );
    const headers = new Headers(calls[0].init.headers);
    assert.equal(headers.get("authorization"), "Bearer access-token");
    assert.equal(headers.get("apikey"), "test-publishable-key");
    assert.equal(headers.has("x-csrf-token"), false);
    assert.equal(calls[0].init.credentials, undefined);
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("public API capabilities gate a rolling Roadmap backend release", async () => {
  const { vite, client, api } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const calls = [];

  try {
    client.auth.getSession = async () => {
      throw new Error("capabilities must not need a user session");
    };
    globalThis.fetch = async (url, init) => {
      calls.push({ url: String(url), init });
      const body = calls.length === 1
        ? { status: "ok", server_now: "2026-07-31T00:00:00.000Z" }
        : calls.length === 2
          ? {
            status: "ok",
            server_now: "2026-07-31T00:00:00.000Z",
            capabilities: { roadmap: true },
          }
          : calls.length === 3
            ? {
              status: "ok",
              server_now: "2026-07-31T00:00:00.000Z",
              capabilities: {
                roadmap: true,
                roadmap_today: true,
                roadmap_stage_update: true,
              },
            }
            : calls.length === 4 ? {
              status: "ok",
              server_now: "2026-07-31T00:00:00.000Z",
              capabilities: { roadmap: true, roadmap_today: "yes" },
            } : {
              status: "ok",
              server_now: "2026-07-31T00:00:00.000Z",
              capabilities: {
                roadmap: true,
                roadmap_stage_update: "yes",
              },
            };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    assert.deepEqual(await api.capabilities(), {
      roadmap: false,
      roadmap_today: false,
      roadmap_stage_update: false,
      push_reminders: false,
      plan_generation: false,
      browser_roadmap_import: false,
    });
    assert.deepEqual(await api.capabilities(), {
      roadmap: true,
      roadmap_today: false,
      roadmap_stage_update: false,
      push_reminders: false,
      plan_generation: false,
      browser_roadmap_import: false,
    });
    assert.deepEqual(await api.capabilities(), {
      roadmap: true,
      roadmap_today: true,
      roadmap_stage_update: true,
      push_reminders: false,
      plan_generation: false,
      browser_roadmap_import: false,
    });
    await assert.rejects(
      api.capabilities(),
      /서버가 올바른 JSON 응답을 반환하지 않았습니다/,
    );
    await assert.rejects(
      api.capabilities(),
      /서버가 올바른 JSON 응답을 반환하지 않았습니다/,
    );
    assert.equal(
      calls[0].url,
      "https://molip-test.supabase.co/functions/v1/api/api/v1/health",
    );
    const headers = new Headers(calls[0].init.headers);
    assert.equal(headers.get("authorization"), null);
    assert.equal(headers.get("apikey"), "test-publishable-key");
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("browser development uses a same-origin API proxy without weakening production CORS", async () => {
  const [apiSource, viteConfig] = await Promise.all([
    readFile(new URL("../src/api.ts", import.meta.url), "utf8"),
    readFile(new URL("../vite.config.ts", import.meta.url), "utf8"),
  ]);

  assert.match(
    apiSource,
    /import\.meta\.env\.DEV && typeof window !== "undefined"[\s\S]*?"\/__molip_api"/,
  );
  assert.match(viteConfig, /"\/__molip_api"/);
  assert.match(viteConfig, /functions\/v1\/api\/api\/v1/);
  assert.match(viteConfig, /proxyRequest\.removeHeader\("origin"\)/);
});

test("expected owner rejects a switched account before fetch", async () => {
  const {
    vite,
    client,
    api,
    ApiAccountChangedError,
  } = await apiHarness();
  const originalFetch = globalThis.fetch;
  let requests = 0;

  try {
    client.auth.getSession = async () => ({
      data: { session: session("b-token", "user-b") },
      error: null,
    });
    globalThis.fetch = async () => {
      requests += 1;
      return new Response(JSON.stringify({ projects: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    await assert.rejects(
      api.projects({ expectedOwnerId: "user-a" }),
      (error) =>
        error instanceof ApiAccountChangedError
        && error.kind === "account_changed"
        && error.retryable === false
        && error.expectedOwnerId === "user-a"
        && error.actualOwnerId === "user-b",
    );
    assert.equal(requests, 0);
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("account deletion reconciles one lost success through an idempotent retry", async () => {
  const { vite, client, api, supabaseModule } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const originalWindow = globalThis.window;
  const originalLocalStorage = globalThis.localStorage;
  const originalBroadcastChannel = globalThis.BroadcastChannel;
  const accountA = sessionWithLineage("delete-token", "user-a", "session-a");
  const { values, storage } = memoryLocalStorage([
    [supabaseModule.supabaseAuthStorageKey, JSON.stringify(accountA)],
  ]);
  let requests = 0;

  try {
    globalThis.window = {
      location: { origin: "http://localhost:3000" },
    };
    globalThis.localStorage = storage;
    globalThis.BroadcastChannel = undefined;
    client.auth.getSession = async () => ({
      data: {
        session: values.has(supabaseModule.supabaseAuthStorageKey)
          ? JSON.parse(values.get(supabaseModule.supabaseAuthStorageKey))
          : null,
      },
      error: null,
    });
    globalThis.fetch = async () => {
      requests += 1;
      if (requests === 1) {
        throw new TypeError("response was lost after commit");
      }
      return new Response(null, { status: 204 });
    };

    await api.deleteMe({ expectedOwnerId: "user-a" });

    assert.equal(requests, 2);
    assert.equal(
      values.has(supabaseModule.supabaseAuthStorageKey),
      false,
      "only the uncertain deletion's session is cleared after confirmed replay",
    );
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.window = originalWindow;
    globalThis.localStorage = originalLocalStorage;
    globalThis.BroadcastChannel = originalBroadcastChannel;
    await vite.close();
  }
});

test("account deletion keeps the session when both outcomes remain unknown", async () => {
  const {
    vite,
    client,
    api,
    ApiConnectionError,
    supabaseModule,
  } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const originalWindow = globalThis.window;
  const originalLocalStorage = globalThis.localStorage;
  const originalBroadcastChannel = globalThis.BroadcastChannel;
  const accountA = sessionWithLineage("delete-token", "user-a", "session-a");
  const { values, storage } = memoryLocalStorage([
    [supabaseModule.supabaseAuthStorageKey, JSON.stringify(accountA)],
  ]);
  let requests = 0;

  try {
    globalThis.window = {
      location: { origin: "http://localhost:3000" },
    };
    globalThis.localStorage = storage;
    globalThis.BroadcastChannel = undefined;
    client.auth.getSession = async () => ({
      data: { session: JSON.parse(values.get(supabaseModule.supabaseAuthStorageKey)) },
      error: null,
    });
    globalThis.fetch = async () => {
      requests += 1;
      throw new TypeError("network unavailable");
    };

    await assert.rejects(
      api.deleteMe({ expectedOwnerId: "user-a" }),
      (error) => error instanceof ApiConnectionError,
    );

    assert.equal(requests, 2);
    assert.deepEqual(
      JSON.parse(values.get(supabaseModule.supabaseAuthStorageKey)),
      accountA,
      "an unresolved deletion must not falsely clear the local session",
    );
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.window = originalWindow;
    globalThis.localStorage = originalLocalStorage;
    globalThis.BroadcastChannel = originalBroadcastChannel;
    await vite.close();
  }
});

test("account deletion never retries an uncertain request on a replacement account", async () => {
  const {
    vite,
    client,
    api,
    ApiAccountChangedError,
    supabaseModule,
  } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const originalWindow = globalThis.window;
  const originalLocalStorage = globalThis.localStorage;
  const originalBroadcastChannel = globalThis.BroadcastChannel;
  const accountA = sessionWithLineage("delete-a-token", "user-a", "session-a");
  const accountB = sessionWithLineage("delete-b-token", "user-b", "session-b");
  const { values, storage } = memoryLocalStorage([
    [supabaseModule.supabaseAuthStorageKey, JSON.stringify(accountA)],
  ]);
  let requests = 0;

  try {
    globalThis.window = {
      location: { origin: "http://localhost:3000" },
    };
    globalThis.localStorage = storage;
    globalThis.BroadcastChannel = undefined;
    client.auth.getSession = async () => ({
      data: {
        session: JSON.parse(values.get(supabaseModule.supabaseAuthStorageKey)),
      },
      error: null,
    });
    globalThis.fetch = async () => {
      requests += 1;
      values.set(
        supabaseModule.supabaseAuthStorageKey,
        JSON.stringify(accountB),
      );
      throw new TypeError("first outcome unknown");
    };

    await assert.rejects(
      api.deleteMe({ expectedOwnerId: "user-a" }),
      (error) =>
        error instanceof ApiAccountChangedError
        && error.expectedOwnerId === "user-a"
        && error.actualOwnerId === "user-b",
    );

    assert.equal(requests, 1);
    assert.deepEqual(
      JSON.parse(values.get(supabaseModule.supabaseAuthStorageKey)),
      accountB,
      "the replacement account must remain signed in",
    );
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.window = originalWindow;
    globalThis.localStorage = originalLocalStorage;
    globalThis.BroadcastChannel = originalBroadcastChannel;
    await vite.close();
  }
});

test("account deletion never retries on a newer session for the same owner", async () => {
  const {
    vite,
    client,
    api,
    ApiAccountChangedError,
    supabaseModule,
  } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const originalWindow = globalThis.window;
  const originalLocalStorage = globalThis.localStorage;
  const originalBroadcastChannel = globalThis.BroadcastChannel;
  const oldLogin = sessionWithLineage(
    "delete-old-token",
    "user-a",
    "session-old",
  );
  const newLogin = sessionWithLineage(
    "delete-new-token",
    "user-a",
    "session-new",
  );
  const { values, storage } = memoryLocalStorage([
    [supabaseModule.supabaseAuthStorageKey, JSON.stringify(oldLogin)],
  ]);
  let requests = 0;

  try {
    globalThis.window = {
      location: { origin: "http://localhost:3000" },
    };
    globalThis.localStorage = storage;
    globalThis.BroadcastChannel = undefined;
    client.auth.getSession = async () => ({
      data: {
        session: JSON.parse(values.get(supabaseModule.supabaseAuthStorageKey)),
      },
      error: null,
    });
    globalThis.fetch = async () => {
      requests += 1;
      values.set(
        supabaseModule.supabaseAuthStorageKey,
        JSON.stringify(newLogin),
      );
      throw new TypeError("first outcome unknown");
    };

    await assert.rejects(
      api.deleteMe({ expectedOwnerId: "user-a" }),
      (error) =>
        error instanceof ApiAccountChangedError
        && error.expectedOwnerId === "user-a"
        && error.actualOwnerId === "user-a",
    );

    assert.equal(requests, 1);
    assert.deepEqual(
      JSON.parse(values.get(supabaseModule.supabaseAuthStorageKey)),
      newLogin,
      "a newer login for the same user must not inherit the destructive retry",
    );
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.window = originalWindow;
    globalThis.localStorage = originalLocalStorage;
    globalThis.BroadcastChannel = originalBroadcastChannel;
    await vite.close();
  }
});

test("a reauthentication error after an unknown outcome is never treated as deletion", async () => {
  const { vite, client, api, ApiError, supabaseModule } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const originalWindow = globalThis.window;
  const originalLocalStorage = globalThis.localStorage;
  const originalBroadcastChannel = globalThis.BroadcastChannel;
  const accountA = sessionWithLineage("delete-token", "user-a", "session-a");
  const { values, storage } = memoryLocalStorage([
    [supabaseModule.supabaseAuthStorageKey, JSON.stringify(accountA)],
  ]);
  let requests = 0;

  try {
    globalThis.window = {
      location: { origin: "http://localhost:3000" },
    };
    globalThis.localStorage = storage;
    globalThis.BroadcastChannel = undefined;
    client.auth.getSession = async () => ({
      data: { session: JSON.parse(values.get(supabaseModule.supabaseAuthStorageKey)) },
      error: null,
    });
    client.auth.refreshSession = async () => ({
      data: { session: null, user: null },
      error: { message: "session is valid but too old" },
    });
    globalThis.fetch = async () => {
      requests += 1;
      if (requests === 1) {
        throw new TypeError("first outcome unknown");
      }
      return new Response(JSON.stringify({
        error: {
          code: "reauth_required",
          message: "Sign in again before deleting your account",
        },
      }), {
        status: 401,
        headers: { "content-type": "application/json" },
      });
    };

    await assert.rejects(
      api.deleteMe({ expectedOwnerId: "user-a" }),
      (error) =>
        error instanceof ApiError
        && error.status === 401
        && error.code === "reauth_required"
        && error.retryable === false,
    );

    assert.equal(requests, 2);
    assert.deepEqual(
      JSON.parse(values.get(supabaseModule.supabaseAuthStorageKey)),
      accountA,
      "reauth_required is not a revoked session and must not sign the user out",
    );
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.window = originalWindow;
    globalThis.localStorage = originalLocalStorage;
    globalThis.BroadcastChannel = originalBroadcastChannel;
    await vite.close();
  }
});

test("network failures explain the current origin instead of exposing Failed to fetch", async () => {
  const { vite, client, api, ApiConnectionError } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const originalWindow = globalThis.window;

  try {
    globalThis.window = {
      location: { origin: "http://localhost:3000" },
    };
    client.auth.getSession = async () => ({
      data: { session: session() },
      error: null,
    });
    globalThis.fetch = async () => {
      throw new TypeError("Failed to fetch");
    };

    await assert.rejects(
      api.projects(),
      (error) =>
        error instanceof ApiConnectionError &&
        error.origin === "http://localhost:3000" &&
        error.message.includes("서버 허용 목록") &&
        !error.message.includes("Failed to fetch"),
    );
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.window = originalWindow;
    await vite.close();
  }
});

test("create and timer writes keep stable or unique idempotency keys", async () => {
  const { vite, client, api } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const calls = [];

  try {
    client.auth.getSession = async () => ({
      data: { session: session() },
      error: null,
    });
    globalThis.fetch = async (url, init) => {
      calls.push({ url: String(url), init });
      // Every write here is decoded, so each gets a body the server sends.
      const body = String(url).endsWith("/tasks")
        ? taskResponse()
        : String(url).includes("/timers/")
          ? timerSnapshot()
          : {
            id: "00000000-0000-4000-8000-0000000000c1",
            name: "Project",
            color: null,
          };
      return new Response(JSON.stringify(body), {
        status: 201,
        headers: { "content-type": "application/json" },
      });
    };

    await api.createProject("Project");
    await api.createTask({ title: "Task" });
    await api.timerAction(
      "start",
      "00000000-0000-0000-0000-000000000001",
      {
        expectedTimerId: null,
        baseRevision: 0,
        effectiveAt: "2026-07-30T00:00:00.000Z",
        effectiveElapsedSeconds: 0,
      },
    );
    await api.createProject("Retry project", null, "stable-project-retry-key");
    await api.createProject("Retry project", null, "stable-project-retry-key");

    assert.equal(calls.length, 5);
    const keys = calls.map(({ init }) =>
      new Headers(init.headers).get("idempotency-key"),
    );
    assert.ok(keys.every((key) => typeof key === "string" && key.length >= 8));
    assert.equal(new Set(keys.slice(0, 3)).size, 3);
    assert.deepEqual(keys.slice(3), [
      "stable-project-retry-key",
      "stable-project-retry-key",
    ]);
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("day plans and activity reports use explicit calendar query parameters", async () => {
  const { vite, client, api } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const calls = [];

  try {
    client.auth.getSession = async () => ({
      data: { session: session() },
      error: null,
    });
    globalThis.fetch = async (url) => {
      calls.push(String(url));
      // Each report is decoded, so each gets a body of its own shape.
      const body = String(url).includes("/reports/weekly")
        ? weeklyReport({ week_start: "2026-07-27" })
        : String(url).includes("/reports/daily")
          ? dailyReport({ date: "2026-07-27" })
          : String(url).includes("/reports/tasks")
            ? taskActivityReport({
              period: "month",
              anchor: "2026-07-27",
              start_date: "2026-07-01",
              end_date_exclusive: "2026-08-01",
            })
            : { date: "2026-07-27", tasks: [] };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    await api.tasksForDate("2026-07-27");
    await api.taskActivity("month", "2026-07-27");
    await api.daily("2026-07-27");
    await api.weekly("2026-07-27");

    assert.match(calls[0], /\/tasks\/day\?date=2026-07-27$/);
    assert.match(calls[1], /\/reports\/tasks\?period=month&anchor=2026-07-27$/);
    assert.match(calls[2], /\/reports\/daily\?date=2026-07-27$/);
    assert.match(calls[3], /\/reports\/weekly\?week_start=2026-07-27$/);
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

/** A weekly report as _molip_report_json returns it. */
function weeklyReport(overrides = {}) {
  return {
    week_start: "2026-12-07",
    total_seconds: 15_300,
    completed_tasks: 6,
    tasks: [
      {
        task_id: "00000000-0000-4000-8000-000000000001",
        title: "SQL 기출 20문제 풀기",
        seconds: 9_000,
      },
      {
        task_id: "00000000-0000-4000-8000-000000000002",
        title: "오답 노트 정리",
        seconds: 6_300,
      },
    ],
    ...overrides,
  };
}

/** A daily report as _molip_report_json returns it. */
function dailyReport(overrides = {}) {
  return {
    date: "2026-12-07",
    total_seconds: 4_200,
    completed_tasks: 1,
    tasks: [
      {
        task_id: "00000000-0000-4000-8000-000000000001",
        title: "SQL 기출 20문제 풀기",
        seconds: 3_000,
      },
      {
        task_id: "00000000-0000-4000-8000-000000000002",
        title: "오답 노트 정리",
        seconds: 1_200,
      },
    ],
    ...overrides,
  };
}

/**
 * A task activity report as api_task_activity_report returns it: one entry
 * for every day from start_date up to end_date_exclusive, and their sums.
 */
function taskActivityReport({
  period = "week",
  anchor = "2026-12-09",
  start_date = "2026-12-07",
  end_date_exclusive = "2026-12-14",
} = {}) {
  const days = [];
  const end = Date.parse(`${end_date_exclusive}T00:00:00.000Z`);
  for (
    let at = Date.parse(`${start_date}T00:00:00.000Z`);
    at < end;
    at += 86_400_000
  ) {
    const total = days.length % 3;
    const completed = Math.min(total, 1);
    days.push({
      date: new Date(at).toISOString().slice(0, 10),
      total_tasks: total,
      completed_tasks: completed,
      incomplete_tasks: total - completed,
    });
  }
  const sum = (field) => days.reduce((count, day) => count + day[field], 0);
  return {
    period,
    anchor,
    start_date,
    end_date_exclusive,
    timezone: "Asia/Seoul",
    summary: {
      total_tasks: sum("total_tasks"),
      completed_tasks: sum("completed_tasks"),
      incomplete_tasks: sum("incomplete_tasks"),
    },
    days,
  };
}

test("weekly and daily reports are decoded strictly", async () => {
  const { vite, client, api, ApiInvalidResponseError } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const { completed_tasks: _completed, ...withoutCompleted } = weeklyReport();
  const malformed = {
    "negative total_seconds": weeklyReport({ total_seconds: -1 }),
    "string total_seconds": weeklyReport({ total_seconds: "15300" }),
    "missing completed_tasks": withoutCompleted,
    "tasks that are not an array": weeklyReport({ tasks: {} }),
    "a task with negative seconds": weeklyReport({
      tasks: [{ ...weeklyReport().tasks[0], seconds: -5 }],
    }),
    "a task without a title": weeklyReport({
      tasks: [{ task_id: weeklyReport().tasks[0].task_id, seconds: 10 }],
    }),
    "a week_start that is not a date": weeklyReport({ week_start: "this week" }),
    "an array body": [weeklyReport()],
  };
  const {
    completed_tasks: _dailyCompleted,
    ...dailyWithoutCompleted
  } = dailyReport();
  const { date: _date, ...dailyWithoutDate } = dailyReport();
  const malformedDaily = {
    "string total_seconds and object tasks": {
      date: "2026-12-07",
      total_seconds: "4200",
      tasks: {},
    },
    "negative total_seconds": dailyReport({ total_seconds: -1 }),
    "string total_seconds": dailyReport({ total_seconds: "4200" }),
    "missing completed_tasks": dailyWithoutCompleted,
    "tasks that are not an array": dailyReport({ tasks: {} }),
    "a task with negative seconds": dailyReport({
      tasks: [{ ...dailyReport().tasks[0], seconds: -5 }],
    }),
    "a task without a title": dailyReport({
      tasks: [{ task_id: dailyReport().tasks[0].task_id, seconds: 10 }],
    }),
    "a date that is not a date": dailyReport({ date: "today" }),
    "a week_start in place of the date": {
      ...dailyWithoutDate,
      week_start: "2026-12-07",
    },
    "an array body": [dailyReport()],
  };
  let nextBody;

  try {
    client.auth.getSession = async () => ({
      data: { session: session() },
      error: null,
    });
    globalThis.fetch = async () =>
      new Response(JSON.stringify(nextBody), {
        status: 200,
        headers: { "content-type": "application/json" },
      });

    // A well-formed body comes back as it was sent, including an empty week.
    for (const body of [weeklyReport(), weeklyReport({
      total_seconds: 0,
      completed_tasks: 0,
      tasks: [],
    })]) {
      nextBody = body;
      assert.deepStrictEqual(await api.weekly("2026-12-07"), body);
    }

    for (const [name, body] of Object.entries(malformed)) {
      nextBody = body;
      await assert.rejects(
        api.weekly("2026-12-07"),
        (error) =>
          error instanceof ApiInvalidResponseError
          && error.kind === "invalid_response"
          && error.cause instanceof TypeError
          && error.cause.message.startsWith("weekly report"),
        `rejects ${name}`,
      );
    }

    // The daily report is held to the same shape under its own date field,
    // and a well-formed one also comes back as it was sent, empty day too.
    for (const body of [dailyReport(), dailyReport({
      total_seconds: 0,
      completed_tasks: 0,
      tasks: [],
    })]) {
      nextBody = body;
      assert.deepStrictEqual(await api.daily("2026-12-07"), body);
    }

    for (const [name, body] of Object.entries(malformedDaily)) {
      nextBody = body;
      await assert.rejects(
        api.daily("2026-12-07"),
        (error) =>
          error instanceof ApiInvalidResponseError
          && error.kind === "invalid_response"
          && error.cause instanceof TypeError
          && error.cause.message.startsWith("daily report"),
        `rejects daily ${name}`,
      );
    }
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("day plans tolerate an older Edge Function that treats day as a task id", async () => {
  const { vite, client, api } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const calls = [];
  const scheduledTask = taskResponse({
    id: "00000000-0000-4000-8000-000000000001",
    scheduled_date: "2026-07-27",
    due_at: null,
  });
  const dueOnlyTask = taskResponse({
    id: "00000000-0000-4000-8000-000000000002",
    scheduled_date: null,
    due_at: "2026-07-26T15:30:00Z",
  });
  const otherTask = taskResponse({
    id: "00000000-0000-4000-8000-000000000003",
    scheduled_date: null,
    due_at: "2026-07-27T15:30:00Z",
  });
  const overnightCarryOverTask = taskResponse({
    id: "00000000-0000-4000-8000-000000000004",
    scheduled_date: "2026-07-26",
    start_time: "23:30",
    end_time: "00:30",
    end_day_offset: 1,
    due_at: null,
  });

  try {
    client.auth.getSession = async () => ({
      data: { session: session() },
      error: null,
    });
    globalThis.fetch = async (url) => {
      const requestUrl = String(url);
      calls.push(requestUrl);
      if (requestUrl.includes("/tasks/day?")) {
        return new Response(JSON.stringify({
          error: {
            code: "validation_error",
            message: "task id must be a valid UUID",
          },
        }), {
          status: 422,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({
        tasks: [
          scheduledTask,
          dueOnlyTask,
          otherTask,
          overnightCarryOverTask,
        ],
        has_more: false,
        next_offset: null,
      }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const response = await api.tasksForDate("2026-07-27", "Asia/Seoul");

    assert.deepEqual(
      response.tasks.map((task) => task.id),
      [overnightCarryOverTask.id, scheduledTask.id, dueOnlyTask.id],
    );
    assert.match(calls[0], /\/tasks\/day\?date=2026-07-27$/);
    assert.match(calls[1], /\/tasks\?limit=100&offset=0$/);
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("legacy day pagination continues from a cursor to the advertised offset", async () => {
  const { vite, client, api } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const calls = [];
  const cursor = "legacy-page-2";
  const first = taskResponse({
    id: "00000000-0000-4000-8000-000000000001",
    scheduled_date: "2026-07-27",
    priority: 3,
  });
  const second = taskResponse({
    id: "00000000-0000-4000-8000-000000000002",
    scheduled_date: "2026-07-27",
    priority: 2,
  });
  const third = taskResponse({
    id: "00000000-0000-4000-8000-000000000003",
    scheduled_date: "2026-07-27",
    priority: 1,
  });

  try {
    client.auth.getSession = async () => ({
      data: { session: session() },
      error: null,
    });
    globalThis.fetch = async (url) => {
      const requestUrl = String(url);
      calls.push(requestUrl);
      if (requestUrl.includes("/tasks/day?")) {
        return new Response(JSON.stringify({
          error: {
            code: "validation_error",
            message: "task id must be a valid UUID",
          },
        }), {
          status: 422,
          headers: { "content-type": "application/json" },
        });
      }

      const query = new URL(requestUrl).searchParams;
      const body = query.get("cursor") === cursor
        ? {
          tasks: [second],
          has_more: true,
          next_offset: 2,
        }
        : query.get("offset") === "2"
          ? {
            tasks: [third],
            has_more: false,
            next_offset: null,
          }
          : {
            tasks: [first],
            has_more: true,
            next_cursor: cursor,
            next_offset: 1,
          };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const response = await api.tasksForDate("2026-07-27", "UTC");

    assert.deepEqual(
      response.tasks.map((task) => task.id),
      [first.id, second.id, third.id],
    );
    assert.equal(new URL(calls[1]).searchParams.get("offset"), "0");
    assert.equal(new URL(calls[2]).searchParams.get("cursor"), cursor);
    assert.equal(new URL(calls[3]).searchParams.get("offset"), "2");
    assert.equal(new URL(calls[3]).searchParams.has("cursor"), false);
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("legacy day pagination rejects a non-advancing offset", async () => {
  const { vite, client, api, ApiInvalidResponseError } = await apiHarness();
  const originalFetch = globalThis.fetch;

  try {
    client.auth.getSession = async () => ({
      data: { session: session() },
      error: null,
    });
    globalThis.fetch = async (url) => {
      if (String(url).includes("/tasks/day?")) {
        return new Response(JSON.stringify({
          error: {
            code: "validation_error",
            message: "task id must be a valid UUID",
          },
        }), {
          status: 422,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({
        tasks: [taskResponse({ scheduled_date: "2026-07-27" })],
        has_more: true,
        next_offset: 0,
      }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    await assert.rejects(
      api.tasksForDate("2026-07-27", "UTC"),
      (error) =>
        error instanceof ApiInvalidResponseError
        && error.cause?.message === "task pagination did not advance",
    );
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("timer action accepts a caller-stable idempotency key", async () => {
  const { vite, client, api } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const keys = [];
  const timerBodies = [];

  try {
    client.auth.getSession = async () => ({
      data: { session: session() },
      error: null,
    });
    globalThis.fetch = async (_url, init) => {
      keys.push(new Headers(init.headers).get("idempotency-key"));
      timerBodies.push(JSON.parse(init.body));
      return new Response(JSON.stringify(timerSnapshot({
        revision: 2,
      })), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const options = {
      idempotencyKey: "stable-timer-key",
      expectedTimerId: "00000000-0000-4000-8000-000000000099",
      baseRevision: 1,
      effectiveAt: "2026-07-30T00:00:15.000Z",
      effectiveElapsedSeconds: 15,
    };
    await api.timerAction(
      "stop",
      "00000000-0000-4000-8000-000000000001",
      options,
    );
    await api.timerAction("stop", undefined, options);

    assert.deepEqual(keys, ["stable-timer-key", "stable-timer-key"]);
    assert.deepEqual(timerBodies, [
      {
        expected_timer_id: options.expectedTimerId,
        base_revision: options.baseRevision,
        effective_at: options.effectiveAt,
        effective_elapsed_seconds: options.effectiveElapsedSeconds,
      },
      {
        expected_timer_id: options.expectedTimerId,
        base_revision: options.baseRevision,
        effective_at: options.effectiveAt,
        effective_elapsed_seconds: options.effectiveElapsedSeconds,
      },
    ]);
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("timer actions require a server-relative click instant and elapsed value", async () => {
  const { vite, api } = await apiHarness();
  try {
    assert.throws(
      () => api.timerAction("start", "00000000-0000-4000-8000-000000000001", {
        expectedTimerId: null,
        baseRevision: 0,
        effectiveAt: "not-a-timestamp",
        effectiveElapsedSeconds: 0,
      }),
      RangeError,
    );
    assert.throws(
      () => api.timerAction("start", "00000000-0000-4000-8000-000000000001", {
        expectedTimerId: null,
        baseRevision: 0,
        effectiveAt: "2026-07-30T00:00:00.000Z",
        effectiveElapsedSeconds: -1,
      }),
      RangeError,
    );
  } finally {
    await vite.close();
  }
});

test("a 401 refreshes once and retries with the replacement access token", async () => {
  const { vite, client, api } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const authorization = [];
  let refreshes = 0;
  let currentSession = session("expired-token");

  try {
    client.auth.getSession = async () => ({
      data: { session: currentSession },
      error: null,
    });
    client.auth.refreshSession = async () => {
      refreshes += 1;
      currentSession = session("fresh-token");
      return {
        data: { session: currentSession, user: currentSession.user },
        error: null,
      };
    };
    globalThis.fetch = async (_url, init) => {
      authorization.push(new Headers(init.headers).get("authorization"));
      const status = authorization.length === 1 ? 401 : 200;
      return new Response(
        JSON.stringify(
          status === 200
            ? { projects: [] }
            : { error: { code: "unauthorized", message: "expired" } },
        ),
        { status, headers: { "content-type": "application/json" } },
      );
    };

    await api.projects();

    assert.equal(refreshes, 1);
    assert.deepEqual(authorization, [
      "Bearer expired-token",
      "Bearer fresh-token",
    ]);
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("a repeated 401 stops after the single refresh attempt", async () => {
  const { vite, client, api, ApiError } = await apiHarness();
  const originalFetch = globalThis.fetch;
  let requests = 0;
  let refreshes = 0;
  let currentSession = session("expired-token");

  try {
    client.auth.getSession = async () => ({
      data: { session: currentSession },
      error: null,
    });
    client.auth.refreshSession = async () => {
      refreshes += 1;
      currentSession = session("still-rejected-token");
      return {
        data: { session: currentSession, user: currentSession.user },
        error: null,
      };
    };
    globalThis.fetch = async () => {
      requests += 1;
      return new Response(
        JSON.stringify({
          error: { code: "unauthorized", message: "unauthorized" },
        }),
        { status: 401, headers: { "content-type": "application/json" } },
      );
    };

    await assert.rejects(
      api.projects(),
      (error) => error instanceof ApiError && error.status === 401,
    );
    assert.equal(refreshes, 1);
    assert.equal(requests, 2);
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("terminal auth profile 401 clears only its stored session lineage", async () => {
  const { vite, client, supabaseModule, api, ApiError } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const originalWindow = globalThis.window;
  const originalLocalStorage = globalThis.localStorage;
  const originalBroadcastChannel = globalThis.BroadcastChannel;
  const rejected = sessionWithLineage(
    "expired-profile-token",
    "user-a",
    "session-a",
  );
  const storage = new Map([
    [supabaseModule.supabaseAuthStorageKey, JSON.stringify(rejected)],
  ]);
  let refreshes = 0;

  try {
    globalThis.window = {};
    globalThis.localStorage = {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, String(value)),
      removeItem: (key) => storage.delete(key),
      clear: () => storage.clear(),
      key: (index) => [...storage.keys()][index] ?? null,
      get length() {
        return storage.size;
      },
    };
    globalThis.BroadcastChannel = undefined;
    client.auth.getSession = async () => ({
      data: { session: rejected },
      error: null,
    });
    client.auth.refreshSession = async () => {
      refreshes += 1;
      return {
        data: { session: null, user: null },
        error: { message: "refresh token rejected" },
      };
    };
    globalThis.fetch = async () =>
      new Response(JSON.stringify({
        error: { code: "unauthorized", message: "expired" },
      }), {
        status: 401,
        headers: { "content-type": "application/json" },
      });

    await assert.rejects(
      api.me({ expectedOwnerId: "user-a" }),
      (error) => error instanceof ApiError && error.status === 401,
    );
    assert.equal(refreshes, 1);
    assert.equal(
      storage.has(supabaseModule.supabaseAuthStorageKey),
      false,
      "the next explicit login must not inherit a terminal bootstrap session",
    );
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.window = originalWindow;
    globalThis.localStorage = originalLocalStorage;
    globalThis.BroadcastChannel = originalBroadcastChannel;
    await vite.close();
  }
});

test("terminal profile cleanup preserves a newer same-owner login", async () => {
  const {
    vite,
    client,
    supabaseModule,
    api,
    ApiAccountChangedError,
  } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const originalWindow = globalThis.window;
  const originalLocalStorage = globalThis.localStorage;
  const originalBroadcastChannel = globalThis.BroadcastChannel;
  const rejected = sessionWithLineage(
    "old-profile-token",
    "user-a",
    "session-a-old",
  );
  const replacement = sessionWithLineage(
    "new-profile-token",
    "user-a",
    "session-a-new",
  );
  const storage = new Map([
    [supabaseModule.supabaseAuthStorageKey, JSON.stringify(rejected)],
  ]);
  let currentSession = rejected;
  let refreshes = 0;

  try {
    globalThis.window = {};
    globalThis.localStorage = {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, String(value)),
      removeItem: (key) => storage.delete(key),
      clear: () => storage.clear(),
      key: (index) => [...storage.keys()][index] ?? null,
      get length() {
        return storage.size;
      },
    };
    globalThis.BroadcastChannel = undefined;
    client.auth.getSession = async () => ({
      data: { session: currentSession },
      error: null,
    });
    client.auth.refreshSession = async () => {
      refreshes += 1;
      return {
        data: { session: currentSession, user: currentSession.user },
        error: null,
      };
    };
    globalThis.fetch = async () => {
      currentSession = replacement;
      storage.set(
        supabaseModule.supabaseAuthStorageKey,
        JSON.stringify(replacement),
      );
      return new Response(JSON.stringify({
        error: { code: "unauthorized", message: "expired" },
      }), {
        status: 401,
        headers: { "content-type": "application/json" },
      });
    };

    await assert.rejects(
      api.me({ expectedOwnerId: "user-a" }),
      (error) =>
        error instanceof ApiAccountChangedError
        && error.expectedOwnerId === "user-a"
        && error.actualOwnerId === "user-a",
    );
    assert.equal(refreshes, 0);
    assert.deepEqual(
      JSON.parse(storage.get(supabaseModule.supabaseAuthStorageKey)),
      replacement,
      "the CAS must not clear a distinct stable session_id for the same owner",
    );
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.window = originalWindow;
    globalThis.localStorage = originalLocalStorage;
    globalThis.BroadcastChannel = originalBroadcastChannel;
    await vite.close();
  }
});

test("the public auth client exposes Google entry points without email-password methods", async () => {
  const { vite, api } = await apiHarness();

  try {
    const source = await readFile(
      new URL("../src/api.ts", import.meta.url),
      "utf8",
    );

    assert.equal(api.login, undefined);
    assert.equal(api.register, undefined);
    assert.equal(typeof api.loginWithGoogle, "function");
    assert.equal(typeof api.loginWithGoogleIdToken, "function");
    assert.doesNotMatch(source, /\.auth\.signInWithPassword\s*\(/);
    assert.doesNotMatch(source, /\.auth\.signUp\s*\(/);
  } finally {
    await vite.close();
  }
});

test("profile responses use rolling-deploy defaults and reject malformed users", async () => {
  const {
    vite,
    client,
    api,
    ApiInvalidResponseError,
  } = await apiHarness();
  const i18nRuntime = await vite.ssrLoadModule("/src/i18nRuntime.js");
  const originalFetch = globalThis.fetch;
  const originalLocale = i18nRuntime.getI18nRuntimeLocale();
  const responses = [
    {
      user: {
        id: "user-a",
        email: "me@example.com",
        timezone: "Asia/Seoul",
      },
    },
    {
      user: {
        id: "user-a",
        email: "me@example.com",
        timezone: "Europe/London",
        locale: "en",
        preferences_initialized: false,
      },
    },
    {
      user: {
        id: "user-a",
        email: "me@example.com",
        timezone: "Mars/Olympus",
        locale: "ko",
        preferences_initialized: true,
      },
    },
    {
      user: {
        id: "user-a",
        email: "me@example.com",
        timezone: "UTC",
        locale: "fr",
        preferences_initialized: true,
      },
    },
    {
      user: {
        id: "user-a",
        timezone: "UTC",
        locale: "ko",
        preferences_initialized: true,
      },
    },
  ];

  try {
    i18nRuntime.setI18nRuntimeLocale("ja");
    client.auth.getSession = async () => ({
      data: { session: session() },
      error: null,
    });
    globalThis.fetch = async () =>
      new Response(JSON.stringify(responses.shift()), {
        status: 200,
        headers: { "content-type": "application/json" },
      });

    const legacyProfile = await api.me();
    assert.equal(legacyProfile.user.locale, "ja");
    assert.equal(legacyProfile.user.preferences_initialized, true);
    assert.equal(legacyProfile.user.consent_required, false);
    assert.equal(legacyProfile.user.consent_version, null);
    assert.equal(legacyProfile.user.required_consent_version, currentLegalVersion);

    const updated = await api.updateLocale("en");
    assert.equal(updated.user.locale, "en");
    assert.equal(updated.user.preferences_initialized, false);

    await assert.rejects(
      api.updateMe("UTC"),
      (error) =>
        error instanceof ApiInvalidResponseError
        && error.kind === "invalid_response",
    );
    await assert.rejects(
      api.claimInitialPreferences({ timezone: "UTC", locale: "ko" }),
      (error) => error instanceof ApiInvalidResponseError,
    );
    await assert.rejects(
      api.me(),
      (error) => error instanceof ApiInvalidResponseError,
    );
  } finally {
    i18nRuntime.setI18nRuntimeLocale(originalLocale);
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("current legal consent sends the exact version and decodes server status", async () => {
  const { vite, client, api } = await apiHarness();
  const originalFetch = globalThis.fetch;
  let request;

  try {
    client.auth.getSession = async () => ({
      data: { session: session() },
      error: null,
    });
    globalThis.fetch = async (url, init = {}) => {
      request = {
        url: String(url),
        method: init.method,
        body: JSON.parse(init.body),
      };
      return new Response(JSON.stringify({
        user: {
          id: "user-a",
          email: "me@example.com",
          timezone: "Asia/Seoul",
          locale: "ja",
          preferences_initialized: true,
          consent_required: false,
          consent_version: currentLegalVersion,
          required_consent_version: currentLegalVersion,
          consent_accepted_at: `${currentLegalVersion}T03:00:00.000Z`,
        },
      }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const response = await api.acceptCurrentConsent("ja", {
      expectedOwnerId: "user-a",
    });

    assert.equal(
      new URL(request.url).pathname,
      "/functions/v1/api/api/v1/auth/me/consent",
    );
    assert.equal(request.method, "POST");
    assert.deepEqual(request.body, {
      document_version: currentLegalVersion,
      locale: "ja",
      age_confirmed_14_plus: true,
      terms_accepted: true,
      privacy_acknowledged: true,
    });
    assert.equal(response.user.consent_required, false);
    assert.equal(response.user.consent_version, currentLegalVersion);
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("OAuth consent broker uses the Molip web session and exact wire contract", async () => {
  const { vite, client, api } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const calls = [];
  const authorizationId = "authorization_request-1";
  const ownerId = "00000000-0000-4000-8000-00000000000a";
  const responses = [
    {
      authorization_id: authorizationId,
      client: {
        id: "molip-roadmap-gpt",
        name: "Molip Roadmap GPT",
        uri: "https://chatgpt.com/",
        logo_uri: null,
      },
      user: {
        id: ownerId,
        email: "me@example.com",
      },
      scope: "roadmap.write",
      redirect_uri: "https://chat.openai.com/aip/callback",
    },
    {
      redirect_url:
        "https://chat.openai.com/aip/callback?code=approved&state=state-1",
    },
    {
      redirect_url:
        "https://chat.openai.com/aip/callback?error=access_denied&state=state-1",
    },
  ];

  try {
    client.auth.getSession = async () => ({
      data: { session: session("access-token", ownerId) },
      error: null,
    });
    globalThis.fetch = async (url, init = {}) => {
      calls.push({
        url: String(url),
        method: init.method ?? "GET",
        body: init.body === undefined ? null : JSON.parse(init.body),
        headers: new Headers(init.headers),
      });
      return new Response(JSON.stringify(responses.shift()), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const details = await api.oauthAuthorization(authorizationId, {
      expectedOwnerId: ownerId,
    });
    const approved = await api.approveOAuthAuthorization(authorizationId, {
      expectedOwnerId: ownerId,
    });
    const denied = await api.denyOAuthAuthorization(authorizationId, {
      expectedOwnerId: ownerId,
    });

    assert.equal(details.client.name, "Molip Roadmap GPT");
    assert.equal(details.client.logo_uri, null);
    assert.match(approved.redirect_url, /code=approved/);
    assert.match(denied.redirect_url, /error=access_denied/);
    assert.deepEqual(
      calls.map((call) => new URL(call.url).pathname),
      [
        `/functions/v1/api/api/v1/oauth/authorization/${authorizationId}`,
        `/functions/v1/api/api/v1/oauth/authorization/${authorizationId}/approve`,
        `/functions/v1/api/api/v1/oauth/authorization/${authorizationId}/deny`,
      ],
    );
    assert.deepEqual(calls.map((call) => call.method), ["GET", "POST", "POST"]);
    assert.deepEqual(calls.map((call) => call.body), [null, {}, {}]);
    assert.equal(calls[0].headers.get("authorization"), "Bearer access-token");
    assert.equal(calls[1].headers.get("content-type"), "application/json");
    assert.equal(calls[2].headers.get("content-type"), "application/json");
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("OAuth consent broker rejects unsafe IDs and malformed success responses", async () => {
  const { vite, client, api, ApiInvalidResponseError } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const authorizationId = "authorization-request-2";
  const validDetails = {
    authorization_id: authorizationId,
    client: {
      id: "molip-roadmap-gpt",
      name: "Molip Roadmap GPT",
      uri: "https://chatgpt.com/",
      logo_uri: "https://www.molip.app/icon.svg",
    },
    user: {
      id: "00000000-0000-4000-8000-00000000000a",
      email: "me@example.com",
    },
    scope: "roadmap.write",
    redirect_uri: "https://chat.openai.com/aip/callback",
  };
  const responses = [
    { ...validDetails, unexpected: true },
    { ...validDetails, authorization_id: "different-request" },
    { redirect_url: "javascript:alert(1)" },
    {
      redirect_url: "https://chat.openai.com/aip/callback?code=ok",
      extra: true,
    },
  ];
  let fetches = 0;

  try {
    client.auth.getSession = async () => ({
      data: { session: session() },
      error: null,
    });
    globalThis.fetch = async () => {
      fetches += 1;
      return new Response(JSON.stringify(responses.shift()), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    assert.throws(
      () => api.oauthAuthorization("unsafe/request"),
      (error) => error instanceof RangeError,
    );
    assert.equal(fetches, 0);

    for (const operation of [
      () => api.oauthAuthorization(authorizationId),
      () => api.oauthAuthorization(authorizationId),
      () => api.approveOAuthAuthorization(authorizationId),
      () => api.denyOAuthAuthorization(authorizationId),
    ]) {
      await assert.rejects(
        operation(),
        (error) =>
          error instanceof ApiInvalidResponseError
          && error.cause instanceof TypeError
          && error.cause.message.includes("OAuth authorization"),
      );
    }
    assert.equal(fetches, 4);
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("OAuth consent broker accepts loopback redirects through the consent screen's rule only", async () => {
  const { vite, client, api, ApiInvalidResponseError } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const authorizationId = "authorization-request-3";
  const details = (overrides = {}, clientOverrides = {}) => ({
    authorization_id: authorizationId,
    client: {
      id: "loopback-client",
      name: "Example CLI",
      uri: "https://connector.example/",
      logo_uri: null,
      ...clientOverrides,
    },
    user: {
      id: "00000000-0000-4000-8000-00000000000a",
      email: "me@example.com",
    },
    scope: "roadmap.write",
    redirect_uri: "http://127.0.0.1:53682/callback",
    ...overrides,
  });
  const responses = [];
  const malformed = (error) =>
    error instanceof ApiInvalidResponseError
    && error.cause instanceof TypeError
    && /OAuth authorization (?:response|redirect) is malformed/.test(
      error.cause.message,
    );

  try {
    client.auth.getSession = async () => ({
      data: { session: session() },
      error: null,
    });
    globalThis.fetch = async () =>
      new Response(JSON.stringify(responses.shift()), {
        status: 200,
        headers: { "content-type": "application/json" },
      });

    for (const redirectUri of [
      "http://127.0.0.1:53682/callback",
      "http://[::1]:8080/cb",
    ]) {
      responses.push(details({ redirect_uri: redirectUri }));
      assert.equal(
        (await api.oauthAuthorization(authorizationId)).redirect_uri,
        redirectUri,
      );
    }
    for (const redirectUrl of [
      "http://127.0.0.1:53682/callback?code=approved&state=state-1",
      "http://[::1]:8080/cb?error=access_denied&state=state-1",
    ]) {
      responses.push({ redirect_url: redirectUrl });
      assert.equal(
        (await api.approveOAuthAuthorization(authorizationId)).redirect_url,
        redirectUrl,
      );
      responses.push({ redirect_url: redirectUrl });
      assert.equal(
        (await api.denyOAuthAuthorization(authorizationId)).redirect_url,
        redirectUrl,
      );
    }

    for (const unsafe of [
      "http://evil.example/cb",
      "http://LOCALHOST/cb",
      "http://user@127.0.0.1:53682/cb",
      "http://127.0.0.1:53682/cb#fragment",
      42,
      null,
    ]) {
      responses.push(details({ redirect_uri: unsafe }));
      await assert.rejects(
        api.oauthAuthorization(authorizationId),
        malformed,
        `redirect_uri ${String(unsafe)}`,
      );
      responses.push({ redirect_url: unsafe });
      await assert.rejects(
        api.approveOAuthAuthorization(authorizationId),
        malformed,
        `redirect_url ${String(unsafe)}`,
      );
    }
    // The client's own pages stay HTTPS only.
    for (const clientOverrides of [
      { uri: "http://127.0.0.1:53682/" },
      { logo_uri: "http://127.0.0.1:53682/logo.png" },
    ]) {
      responses.push(details({}, clientOverrides));
      await assert.rejects(
        api.oauthAuthorization(authorizationId),
        malformed,
        JSON.stringify(clientOverrides),
      );
    }
    assert.equal(responses.length, 0);
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("GPT Action disconnect sends an authenticated empty POST and strictly decodes success", async () => {
  const { vite, client, api, ApiInvalidResponseError } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const ownerId = "00000000-0000-4000-8000-00000000000a";
  const responses = [
    { disconnected: true },
    { disconnected: false },
    { disconnected: true, unexpected: true },
    null,
  ];
  const calls = [];

  try {
    client.auth.getSession = async () => ({
      data: { session: session("access-token", ownerId) },
      error: null,
    });
    globalThis.fetch = async (url, init = {}) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify(responses.shift()), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    assert.deepEqual(
      await api.revokeAllOAuthActionGrants({ expectedOwnerId: ownerId }),
      { disconnected: true },
    );

    const first = calls[0];
    const headers = new Headers(first.init.headers);
    assert.equal(
      new URL(first.url).pathname,
      "/functions/v1/api/api/v1/oauth/grants/revoke",
    );
    assert.equal(first.init.method, "POST");
    assert.equal(Object.hasOwn(first.init, "body"), false);
    assert.equal(headers.get("content-type"), null);
    assert.equal(headers.get("authorization"), "Bearer access-token");

    for (let attempt = 0; attempt < 3; attempt += 1) {
      await assert.rejects(
        api.revokeAllOAuthActionGrants({ expectedOwnerId: ownerId }),
        (error) =>
          error instanceof ApiInvalidResponseError
          && error.cause instanceof TypeError
          && error.cause.message.includes("OAuth Action grant revocation"),
      );
    }
    assert.equal(calls.length, 4);
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("logout preserves a replacement account that arrives during revocation", async () => {
  const {
    vite,
    client,
    supabaseModule,
    api,
  } = await apiHarness();
  const originalWindow = globalThis.window;
  const originalLocalStorage = globalThis.localStorage;
  const originalBroadcastChannel = globalThis.BroadcastChannel;
  const revoke = deferred();
  const revokeStarted = deferred();
  const accountA = sessionWithLineage("a-token", "user-a", "session-a");
  const accountB = sessionWithLineage("b-token", "user-b", "session-b");
  let currentSession = accountA;
  let publicSignOutCalls = 0;
  const storage = new Map([
    [supabaseModule.supabaseAuthStorageKey, JSON.stringify(accountA)],
  ]);

  try {
    globalThis.window = {};
    globalThis.localStorage = {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, String(value)),
      removeItem: (key) => storage.delete(key),
      clear: () => storage.clear(),
      key: (index) => [...storage.keys()][index] ?? null,
      get length() {
        return storage.size;
      },
    };
    globalThis.BroadcastChannel = undefined;
    client.auth.getSession = async () => ({
      data: { session: currentSession },
      error: null,
    });
    client.auth.admin.signOut = async (accessToken, scope) => {
      assert.equal(accessToken, accountA.access_token);
      assert.equal(scope, "local");
      revokeStarted.resolve();
      await revoke.promise;
      return { data: null, error: null };
    };
    client.auth.signOut = async () => {
      publicSignOutCalls += 1;
      return { error: null };
    };

    const logout = api.logout({ expectedOwnerId: "user-a" });
    await revokeStarted.promise;
    currentSession = accountB;
    storage.set(
      supabaseModule.supabaseAuthStorageKey,
      JSON.stringify(accountB),
    );
    revoke.resolve();

    assert.deepEqual(
      await logout,
      { remoteRevocationFailed: false },
    );
    assert.deepEqual(
      JSON.parse(storage.get(supabaseModule.supabaseAuthStorageKey)),
      accountB,
    );
    assert.equal(publicSignOutCalls, 0);

    const lateRefreshA = sessionWithLineage(
      "a-late-token",
      "user-a",
      "session-a",
    );
    await assert.rejects(
      supabaseModule.supabaseAuthStorage.setItem(
        supabaseModule.supabaseAuthStorageKey,
        JSON.stringify(lateRefreshA),
      ),
      (error) => error instanceof DOMException && error.name === "AbortError",
    );
    assert.deepEqual(
      JSON.parse(storage.get(supabaseModule.supabaseAuthStorageKey)),
      accountB,
      "a late refresh cannot overwrite the replacement account",
    );
  } finally {
    globalThis.window = originalWindow;
    globalThis.localStorage = originalLocalStorage;
    globalThis.BroadcastChannel = originalBroadcastChannel;
    await vite.close();
  }
});

test("first v2 boot retires legacy auth without copying its tokens", async () => {
  const { vite, client, supabaseModule } = await apiHarness();
  const originalWindow = globalThis.window;
  const originalLocalStorage = globalThis.localStorage;
  const originalBroadcastChannel = globalThis.BroadcastChannel;
  const legacyAccount = sessionWithLineage(
    "legacy-token",
    "legacy-user",
    "legacy-session",
  );
  const currentAccount = sessionWithLineage(
    "current-token",
    "current-user",
    "current-session",
  );
  const broadcasts = [];
  const revocations = [];
  const { user: legacyUser, ...legacyMainSession } = legacyAccount;
  const storage = new Map([
    [
      supabaseModule.legacySupabaseAuthStorageKey,
      JSON.stringify(legacyMainSession),
    ],
    [
      `${supabaseModule.legacySupabaseAuthStorageKey}-code-verifier`,
      "legacy-code-verifier",
    ],
    [
      `${supabaseModule.legacySupabaseAuthStorageKey}-user`,
      JSON.stringify({ user: legacyUser }),
    ],
  ]);

  try {
    globalThis.window = {};
    globalThis.localStorage = {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, String(value)),
      removeItem: (key) => storage.delete(key),
      clear: () => storage.clear(),
      key: (index) => [...storage.keys()][index] ?? null,
      get length() {
        return storage.size;
      },
    };
    globalThis.BroadcastChannel = class {
      constructor(name) {
        this.name = name;
      }
      postMessage(value) {
        broadcasts.push({ name: this.name, value });
      }
      close() {}
    };
    client.auth.admin.signOut = async (...args) => {
      revocations.push(args);
      return { data: null, error: null };
    };

    assert.notEqual(
      supabaseModule.legacySupabaseAuthStorageKey,
      supabaseModule.supabaseAuthStorageKey,
    );
    supabaseModule.getSupabaseClient();
    await Promise.resolve();

    assert.equal(
      storage.has(supabaseModule.legacySupabaseAuthStorageKey),
      false,
    );
    assert.equal(
      storage.has(
        `${supabaseModule.legacySupabaseAuthStorageKey}-code-verifier`,
      ),
      false,
    );
    assert.equal(
      storage.has(`${supabaseModule.legacySupabaseAuthStorageKey}-user`),
      false,
    );
    assert.equal(
      storage.has(supabaseModule.supabaseAuthStorageKey),
      false,
      "legacy access and refresh tokens must never be copied into v2",
    );
    assert.equal(
      storage.get(
        supabaseModule.legacyAuthRetirementRequiredStorageKey,
      ),
      "1",
    );
    assert.equal(
      storage.has(
        supabaseModule.legacyAuthRetirementCompletedStorageKey,
      ),
      false,
    );
    assert.equal(supabaseModule.hasLegacyAuthRetirementNotice(), true);
    assert.equal(
      supabaseModule.hasLegacySupabaseSession(),
      true,
      "the compatibility alias reports the one-time notice marker, not raw legacy state",
    );
    assert.deepEqual(broadcasts, [{
      name: supabaseModule.legacySupabaseAuthStorageKey,
      value: { event: "SIGNED_OUT", session: null },
    }]);
    assert.deepEqual(revocations, [[legacyAccount.access_token, "local"]]);

    await supabaseModule.supabaseAuthStorage.setItem(
      supabaseModule.supabaseAuthStorageKey,
      JSON.stringify(currentAccount),
    );
    assert.equal(
      storage.get(
        supabaseModule.legacyAuthRetirementCompletedStorageKey,
      ),
      "1",
    );
    assert.equal(
      storage.has(
        supabaseModule.legacyAuthRetirementRequiredStorageKey,
      ),
      false,
    );
    assert.equal(supabaseModule.hasLegacyAuthRetirementNotice(), false);

    const returnedLegacyAccount = sessionWithLineage(
      "legacy-replacement-token",
      "other-legacy-user",
      "other-legacy-session",
    );
    storage.set(
      supabaseModule.legacySupabaseAuthStorageKey,
      JSON.stringify(returnedLegacyAccount),
    );
    supabaseModule.getSupabaseClient();
    await Promise.resolve();

    assert.deepEqual(
      await supabaseModule.readStoredSupabaseSession(),
      currentAccount,
      "a legacy account replacement cannot overwrite the current release",
    );
    assert.equal(
      storage.has(supabaseModule.legacySupabaseAuthStorageKey),
      false,
      "a returning old writer is retired again",
    );
    assert.equal(
      supabaseModule.hasLegacyAuthRetirementNotice(),
      false,
      "completed retirement suppresses repeat upgrade notices",
    );
    assert.deepEqual(revocations, [
      [legacyAccount.access_token, "local"],
      [returnedLegacyAccount.access_token, "local"],
    ]);
  } finally {
    globalThis.window = originalWindow;
    globalThis.localStorage = originalLocalStorage;
    globalThis.BroadcastChannel = originalBroadcastChannel;
    await vite.close();
  }
});

test("a cross-realm logout tombstone wins between auth precheck and commit", async () => {
  const { vite, supabaseModule } = await apiHarness();
  const originalWindow = globalThis.window;
  const originalLocalStorage = globalThis.localStorage;
  const originalBroadcastChannel = globalThis.BroadcastChannel;
  const refreshed = sessionWithLineage(
    "late-refresh",
    "user-a",
    "session-a",
  );
  const revokedSessionsKey =
    `${supabaseModule.supabaseAuthStorageKey}-molip-revoked-sessions`;
  const storage = new Map();
  let injectIndependentRealmLogout = true;

  try {
    globalThis.window = {};
    globalThis.localStorage = {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => {
        if (
          key === supabaseModule.supabaseAuthStorageKey
          && injectIndependentRealmLogout
        ) {
          injectIndependentRealmLogout = false;
          storage.set(revokedSessionsKey, JSON.stringify([{
            ownerId: "user-a",
            sessionId: "session-a",
            expiresAt: Date.now() + 60_000,
          }]));
        }
        storage.set(key, String(value));
      },
      removeItem: (key) => storage.delete(key),
      clear: () => storage.clear(),
      key: (index) => [...storage.keys()][index] ?? null,
      get length() {
        return storage.size;
      },
    };
    globalThis.BroadcastChannel = undefined;

    await assert.rejects(
      supabaseModule.supabaseAuthStorage.setItem(
        supabaseModule.supabaseAuthStorageKey,
        JSON.stringify(refreshed),
      ),
      (error) => error instanceof DOMException && error.name === "AbortError",
    );
    assert.equal(
      storage.has(supabaseModule.supabaseAuthStorageKey),
      false,
      "the post-write shared tombstone check removes only the stale value",
    );
    assert.equal(
      storage.has(
        supabaseModule.legacyAuthRetirementCompletedStorageKey,
      ),
      false,
    );
  } finally {
    globalThis.window = originalWindow;
    globalThis.localStorage = originalLocalStorage;
    globalThis.BroadcastChannel = originalBroadcastChannel;
    await vite.close();
  }
});

test("logout clears locally even when remote revocation hangs", async () => {
  const { vite, client, supabaseModule, api } = await apiHarness();
  const originalWindow = globalThis.window;
  const originalLocalStorage = globalThis.localStorage;
  const originalBroadcastChannel = globalThis.BroadcastChannel;
  const accountA = sessionWithLineage("a-token", "user-a", "session-a");
  const storage = new Map([
    [supabaseModule.supabaseAuthStorageKey, JSON.stringify(accountA)],
  ]);

  try {
    globalThis.window = {};
    globalThis.localStorage = {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, String(value)),
      removeItem: (key) => storage.delete(key),
      clear: () => storage.clear(),
      key: (index) => [...storage.keys()][index] ?? null,
      get length() {
        return storage.size;
      },
    };
    globalThis.BroadcastChannel = undefined;
    client.auth.admin.signOut = async () => new Promise(() => undefined);

    const result = await api.logout({
      expectedOwnerId: "user-a",
      timeoutMs: 30,
    });

    assert.deepEqual(result, { remoteRevocationFailed: true });
    assert.equal(
      storage.has(supabaseModule.supabaseAuthStorageKey),
      false,
    );
  } finally {
    globalThis.window = originalWindow;
    globalThis.localStorage = originalLocalStorage;
    globalThis.BroadcastChannel = originalBroadcastChannel;
    await vite.close();
  }
});

test("a revoked session lineage cannot be restored by a late token refresh", async () => {
  const { vite, supabaseModule } = await apiHarness();
  const originalWindow = globalThis.window;
  const originalLocalStorage = globalThis.localStorage;
  const originalBroadcastChannel = globalThis.BroadcastChannel;
  const accountA = sessionWithLineage("a-token", "user-a", "session-a");
  const refreshedA = sessionWithLineage(
    "a-refreshed-token",
    "user-a",
    "session-a",
  );
  const newLoginA = sessionWithLineage(
    "a-new-login-token",
    "user-a",
    "session-a-new",
  );
  const storage = new Map([
    [supabaseModule.supabaseAuthStorageKey, JSON.stringify(accountA)],
  ]);

  try {
    globalThis.window = {};
    globalThis.localStorage = {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, String(value)),
      removeItem: (key) => storage.delete(key),
      clear: () => storage.clear(),
      key: (index) => [...storage.keys()][index] ?? null,
      get length() {
        return storage.size;
      },
    };
    globalThis.BroadcastChannel = undefined;

    const cleared = await supabaseModule.clearStoredSupabaseSessionIf(
      (stored) => stored.user.id === "user-a",
    );
    assert.equal(cleared, "cleared");
    assert.equal(storage.has(supabaseModule.supabaseAuthStorageKey), false);

    await assert.rejects(
      supabaseModule.supabaseAuthStorage.setItem(
        supabaseModule.supabaseAuthStorageKey,
        JSON.stringify(refreshedA),
      ),
      (error) => error instanceof DOMException && error.name === "AbortError",
    );
    assert.equal(
      storage.has(supabaseModule.supabaseAuthStorageKey),
      false,
      "a late refresh from the revoked session must be discarded",
    );

    await supabaseModule.supabaseAuthStorage.setItem(
      supabaseModule.supabaseAuthStorageKey,
      JSON.stringify(newLoginA),
    );
    assert.deepEqual(
      JSON.parse(storage.get(supabaseModule.supabaseAuthStorageKey)),
      newLoginA,
      "a new same-user login with a different session lineage remains valid",
    );
  } finally {
    globalThis.window = originalWindow;
    globalThis.localStorage = originalLocalStorage;
    globalThis.BroadcastChannel = originalBroadcastChannel;
    await vite.close();
  }
});

test("a legacy account switch cannot be overwritten by a late refresh", async () => {
  const { vite, supabaseModule } = await apiHarness();
  const originalWindow = globalThis.window;
  const originalLocalStorage = globalThis.localStorage;
  const originalBroadcastChannel = globalThis.BroadcastChannel;
  const accountA = sessionWithLineage("a-token", "user-a", "session-a");
  const accountB = sessionWithLineage("b-token", "user-b", "session-b");
  const refreshedA = sessionWithLineage(
    "a-late-token",
    "user-a",
    "session-a",
  );
  const refreshedB = sessionWithLineage(
    "b-refreshed-token",
    "user-b",
    "session-b",
  );
  const storage = new Map([
    [supabaseModule.supabaseAuthStorageKey, JSON.stringify(accountA)],
  ]);

  try {
    globalThis.window = {};
    globalThis.localStorage = {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, String(value)),
      removeItem: (key) => storage.delete(key),
      clear: () => storage.clear(),
      key: (index) => [...storage.keys()][index] ?? null,
      get length() {
        return storage.size;
      },
    };
    globalThis.BroadcastChannel = undefined;

    await supabaseModule.supabaseAuthStorage.getItem(
      supabaseModule.supabaseAuthStorageKey,
    );
    storage.set(
      supabaseModule.supabaseAuthStorageKey,
      JSON.stringify(accountB),
    );
    await assert.rejects(
      supabaseModule.supabaseAuthStorage.setItem(
        supabaseModule.supabaseAuthStorageKey,
        JSON.stringify(refreshedA),
      ),
      (error) => error instanceof DOMException && error.name === "AbortError",
    );
    await supabaseModule.supabaseAuthStorage.setItem(
      supabaseModule.supabaseAuthStorageKey,
      JSON.stringify(refreshedB),
    );
    assert.deepEqual(
      JSON.parse(storage.get(supabaseModule.supabaseAuthStorageKey)),
      refreshedB,
      "same-lineage token rotation remains valid for the stored account",
    );

    await supabaseModule.supabaseAuthStorage.getItem(
      supabaseModule.supabaseAuthStorageKey,
    );
    storage.delete(supabaseModule.supabaseAuthStorageKey);
    const lateRefreshB = sessionWithLineage(
      "b-late-after-clear",
      "user-b",
      "session-b",
    );
    await assert.rejects(
      supabaseModule.supabaseAuthStorage.setItem(
        supabaseModule.supabaseAuthStorageKey,
        JSON.stringify(lateRefreshB),
      ),
      (error) => error instanceof DOMException && error.name === "AbortError",
    );
    assert.equal(
      storage.has(supabaseModule.supabaseAuthStorageKey),
      false,
      "an old tab's direct clear cannot be undone by a late refresh",
    );
    const newLoginA = sessionWithLineage(
      "a-new-login-token",
      "user-a",
      "session-a-new",
    );
    await supabaseModule.supabaseAuthStorage.setItem(
      supabaseModule.supabaseAuthStorageKey,
      JSON.stringify(newLoginA),
    );
    assert.deepEqual(
      JSON.parse(storage.get(supabaseModule.supabaseAuthStorageKey)),
      newLoginA,
      "a distinct explicit login remains valid after conditional removal",
    );
  } finally {
    globalThis.window = originalWindow;
    globalThis.localStorage = originalLocalStorage;
    globalThis.BroadcastChannel = originalBroadcastChannel;
    await vite.close();
  }
});

test("a rejected auth storage action releases the Web Lock", async () => {
  const { vite, supabaseModule } = await apiHarness();

  try {
    await assert.rejects(
      supabaseModule.withSupabaseAuthStorageLock(() => {
        throw new Error("storage action failed");
      }),
      /storage action failed/,
    );
    assert.equal(
      await supabaseModule.withSupabaseAuthStorageLock(() => "available"),
      "available",
    );
  } finally {
    await vite.close();
  }
});

test("Supabase Auth fetches abort instead of leaving initialization pending", async () => {
  const { vite, supabaseModule } = await apiHarness();

  try {
    const boundedFetch = supabaseModule.createBoundedSupabaseFetch(
      async () => new Promise(() => undefined),
      10,
    );
    await assert.rejects(
      boundedFetch("https://molip-test.supabase.co/auth/v1/token"),
      (error) => error instanceof DOMException && error.name === "TimeoutError",
    );
  } finally {
    await vite.close();
  }
});

test("Google login distinguishes a successful Auth session from an unreachable product API", async () => {
  const { vite, client, api } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const originalWindow = globalThis.window;

  try {
    globalThis.window = {
      location: { origin: "https://preview.example" },
    };
    const activeSession = session("login-token");
    client.auth.signInWithIdToken = async () => ({
      data: { user: { id: "user-id" }, session: activeSession },
      error: null,
    });
    client.auth.getSession = async () => ({
      data: { session: activeSession },
      error: null,
    });
    globalThis.fetch = async () => {
      throw new TypeError("Failed to fetch");
    };

    await assert.rejects(
      api.loginWithGoogleIdToken(
        "google-id-token",
        "raw-nonce",
        { timezone: "Asia/Seoul", locale: "ko" },
      ),
      /로그인은 완료됐지만 앱 서버에 연결하지 못했습니다.*https:\/\/preview\.example.*서버 허용 목록/,
    );
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.window = originalWindow;
    await vite.close();
  }
});

test("Google login starts Supabase OAuth with the current origin", async () => {
  const { vite, client, api } = await apiHarness();
  const originalWindow = globalThis.window;
  let oauthInput;
  const sessionStorage = memoryLocalStorage();

  try {
    globalThis.window = {
      location: { origin: "https://molip.example" },
      sessionStorage: sessionStorage.storage,
    };
    client.auth.signInWithOAuth = async (input) => {
      oauthInput = input;
      return {
        data: {
          provider: "google",
          url: "https://accounts.google.com/o/oauth2/v2/auth",
        },
        error: null,
      };
    };

    const result = await api.loginWithGoogle("ja");

    assert.deepEqual(oauthInput, {
      provider: "google",
      options: { redirectTo: "https://molip.example" },
    });
    assert.equal(result.provider, "google");
    assert.equal(api.pendingGoogleOAuthConsentLocale(), "ja");
    api.clearGoogleOAuthConsentIntent();
    assert.equal(api.pendingGoogleOAuthConsentLocale(), null);
  } finally {
    globalThis.window = originalWindow;
    await vite.close();
  }
});

test("Google OAuth consent intent expires and is cleared before it can be recorded", async () => {
  const { vite, api } = await apiHarness();
  const originalWindow = globalThis.window;
  const sessionStorage = memoryLocalStorage();

  try {
    globalThis.window = { sessionStorage: sessionStorage.storage };
    sessionStorage.storage.setItem(
      "molip.google-oauth-consent.v1",
      JSON.stringify({
        createdAt: Date.now() - 16 * 60 * 1_000,
        locale: "ko",
        version: "2026-08-01",
      }),
    );

    assert.equal(api.pendingGoogleOAuthConsentLocale(), null);
    assert.equal(sessionStorage.storage.length, 0);
  } finally {
    globalThis.window = originalWindow;
    await vite.close();
  }
});

test("Google ID token login keeps the nonce and loads the product profile", async () => {
  const { vite, client, api } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const activeSession = session("google-login-token");
  let idTokenInput;
  const profileRequests = [];

  try {
    client.auth.signInWithIdToken = async (input) => {
      idTokenInput = input;
      return {
        data: { user: { id: "user-id" }, session: activeSession },
        error: null,
      };
    };
    client.auth.getSession = async () => ({
      data: { session: activeSession },
      error: null,
    });
    globalThis.fetch = async (url, init = {}) => {
      profileRequests.push({
        url: String(url),
        method: init.method ?? "GET",
        body: init.body ? JSON.parse(init.body) : null,
      });
      const initialized = profileRequests.length > 1;
      return new Response(
        JSON.stringify({
          user: {
            id: "user-id",
            email: "google@example.com",
            timezone: initialized ? "Asia/Tokyo" : "UTC",
            locale: initialized ? "ja" : "ko",
            preferences_initialized: initialized,
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };

    const response = await api.loginWithGoogleIdToken(
      "google-id-token",
      "raw-nonce",
      { timezone: "Asia/Tokyo", locale: "ja" },
    );

    assert.deepEqual(idTokenInput, {
      provider: "google",
      token: "google-id-token",
      nonce: "raw-nonce",
    });
    assert.equal(response.user.email, "google@example.com");
    assert.equal(response.user.timezone, "Asia/Tokyo");
    assert.equal(response.user.locale, "ja");
    assert.deepEqual(profileRequests.map((request) => ({
      path: new URL(request.url).pathname,
      method: request.method,
      body: request.body,
    })), [
      {
        path: "/functions/v1/api/api/v1/auth/me",
        method: "GET",
        body: null,
      },
      {
        path: "/functions/v1/api/api/v1/auth/me/preferences/claim",
        method: "POST",
        body: { timezone: "Asia/Tokyo", locale: "ja" },
      },
    ]);
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("Auth failures use stable localized messages without provider error text", async () => {
  const { vite, client, api } = await apiHarness();
  const originalWindow = globalThis.window;
  const i18nRuntime = await vite.ssrLoadModule("/src/i18nRuntime.js");
  const providerMessage = "provider-secret-diagnostic";

  try {
    globalThis.window = {
      location: { origin: "https://molip.example" },
    };
    client.auth.signInWithOAuth = async () => ({
      data: { provider: "google", url: null },
      error: {
        code: "provider_disabled",
        message: providerMessage,
        status: 400,
      },
    });

    const localizedCases = [
      {
        locale: "ko",
        message:
          "Google로 로그인하지 못했습니다: 로그인 서비스를 사용할 수 없습니다. 잠시 후 다시 시도해 주세요.",
      },
      {
        locale: "en",
        message:
          "Could not sign in with Google: The sign-in service is unavailable. Try again shortly.",
      },
      {
        locale: "ja",
        message:
          "Googleでログインできませんでした: ログインサービスを利用できません。しばらくしてからお試しください。",
      },
      {
        locale: "zh-CN",
        message:
          "无法使用 Google 登录: 登录服务暂时不可用，请稍后重试。",
      },
    ];

    for (const item of localizedCases) {
      i18nRuntime.setI18nRuntimeLocale(item.locale);
      await assert.rejects(
        api.loginWithGoogle(item.locale),
        (error) =>
          error instanceof Error
          && error.message === item.message
          && !error.message.includes(providerMessage),
      );
    }
  } finally {
    i18nRuntime.setI18nRuntimeLocale("ko");
    globalThis.window = originalWindow;
    await vite.close();
  }
});

test("Auth error codes and statuses map to bounded public categories", async () => {
  const { vite, client, api } = await apiHarness();
  const providerMessage = "raw-provider-message-must-not-be-public";

  try {
    client.auth.signInWithIdToken = async () => ({
      data: { user: null, session: null },
      error: {
        code: "future_server_code",
        message: providerMessage,
        status: 503,
      },
    });
    await assert.rejects(
      api.loginWithGoogleIdToken(
        "google-id-token",
        "raw-nonce",
        { timezone: "Asia/Seoul", locale: "ko" },
      ),
      (error) =>
        error instanceof Error
        && error.message
          === "Google로 로그인하지 못했습니다: 로그인 서비스를 사용할 수 없습니다. 잠시 후 다시 시도해 주세요."
        && !error.message.includes(providerMessage),
    );
  } finally {
    await vite.close();
  }
});

test("caller cancellation is forwarded to fetch and classified separately", async () => {
  const {
    vite,
    client,
    api,
    ApiRequestAbortedError,
  } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const controller = new AbortController();
  let fetchSignal;

  try {
    client.auth.getSession = async () => ({
      data: { session: session() },
      error: null,
    });
    globalThis.fetch = async (_url, init) => {
      fetchSignal = init.signal;
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener(
          "abort",
          () => reject(init.signal.reason),
          { once: true },
        );
      });
    };

    const pending = api.projects({ signal: controller.signal });
    await new Promise((resolve) => setTimeout(resolve, 0));
    controller.abort("view changed");

    await assert.rejects(
      pending,
      (error) =>
        error instanceof ApiRequestAbortedError
        && error.kind === "aborted"
        && error.retryable === false,
    );
    assert.equal(fetchSignal.aborted, true);
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("the common request deadline aborts hanging fetches as a timeout", async () => {
  const { vite, client, api, ApiTimeoutError } = await apiHarness();
  const originalFetch = globalThis.fetch;

  try {
    client.auth.getSession = async () => ({
      data: { session: session() },
      error: null,
    });
    globalThis.fetch = async (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener(
          "abort",
          () => reject(init.signal.reason),
          { once: true },
        );
      });

    await assert.rejects(
      api.projects({ timeoutMs: 5 }),
      (error) =>
        error instanceof ApiTimeoutError
        && error.kind === "timeout"
        && error.timeoutMs === 5
        && error.retryable === true,
    );
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("the request deadline includes the initial stored session lookup", async () => {
  const { vite, client, api, ApiTimeoutError } = await apiHarness();
  const originalFetch = globalThis.fetch;
  let fetches = 0;

  try {
    client.auth.getSession = async () => new Promise(() => {});
    globalThis.fetch = async () => {
      fetches += 1;
      return new Response(JSON.stringify({ projects: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    await assert.rejects(
      api.projects({ timeoutMs: 5 }),
      (error) =>
        error instanceof ApiTimeoutError
        && error.kind === "timeout"
        && error.timeoutMs === 5,
    );
    assert.equal(fetches, 0);
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("a caller deadline stops waiting without cancelling the shared refresh flight", async () => {
  const { vite, client, api, ApiTimeoutError } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const refreshStarted = deferred();
  const releaseRefresh = deferred();
  const secondUnauthorized = deferred();
  const freshSession = session("fresh-shared-deadline-token");
  let currentSession = session("expired-shared-deadline-token");
  let refreshes = 0;
  let expiredRequests = 0;
  let freshRequests = 0;
  let longRequest;

  try {
    client.auth.getSession = async () => ({
      data: { session: currentSession },
      error: null,
    });
    client.auth.refreshSession = async () => {
      refreshes += 1;
      refreshStarted.resolve();
      await releaseRefresh.promise;
      currentSession = freshSession;
      return {
        data: { session: freshSession, user: freshSession.user },
        error: null,
      };
    };
    globalThis.fetch = async (_url, init) => {
      const authorization = new Headers(init.headers).get("authorization");
      if (authorization === "Bearer expired-shared-deadline-token") {
        expiredRequests += 1;
        if (expiredRequests === 2) secondUnauthorized.resolve();
        return new Response(JSON.stringify({
          error: { code: "unauthorized", message: "expired" },
        }), {
          status: 401,
          headers: { "content-type": "application/json" },
        });
      }
      freshRequests += 1;
      return new Response(JSON.stringify({ projects: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    longRequest = api.projects({ timeoutMs: 1_000 });
    await refreshStarted.promise;
    const shortRequest = api.projects({ timeoutMs: 50 });
    await secondUnauthorized.promise;

    await assert.rejects(
      shortRequest,
      (error) =>
        error instanceof ApiTimeoutError
        && error.kind === "timeout"
        && error.timeoutMs === 50,
    );
    assert.equal(refreshes, 1);

    releaseRefresh.resolve();
    await longRequest;

    assert.equal(refreshes, 1);
    assert.equal(expiredRequests, 2);
    assert.equal(freshRequests, 1);
  } finally {
    releaseRefresh.resolve();
    if (longRequest) await Promise.allSettled([longRequest]);
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("concurrent 401 responses share one token refresh flight", async () => {
  const { vite, client, api } = await apiHarness();
  const originalFetch = globalThis.fetch;
  let refreshes = 0;
  let expiredRequests = 0;
  let freshRequests = 0;
  let currentSession = session("expired-concurrent-token");

  try {
    client.auth.getSession = async () => ({
      data: { session: currentSession },
      error: null,
    });
    client.auth.refreshSession = async () => {
      refreshes += 1;
      await new Promise((resolve) => setTimeout(resolve, 10));
      currentSession = session("fresh-concurrent-token");
      return {
        data: { session: currentSession, user: currentSession.user },
        error: null,
      };
    };
    globalThis.fetch = async (_url, init) => {
      const authorization = new Headers(init.headers).get("authorization");
      if (authorization === "Bearer expired-concurrent-token") {
        expiredRequests += 1;
        return new Response(JSON.stringify({
          error: { code: "unauthorized", message: "expired" },
        }), {
          status: 401,
          headers: { "content-type": "application/json" },
        });
      }
      freshRequests += 1;
      return new Response(JSON.stringify({ projects: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    await Promise.all([api.projects(), api.projects(), api.projects()]);

    assert.equal(refreshes, 1);
    assert.equal(expiredRequests, 3);
    assert.equal(freshRequests, 3);
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("an A request does not refresh or retry after storage switches to B", async () => {
  const {
    vite,
    client,
    api,
    ApiAccountChangedError,
  } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const authorization = [];
  let currentSession = session("a-expired", "user-a");
  let refreshes = 0;

  try {
    client.auth.getSession = async () => ({
      data: { session: currentSession },
      error: null,
    });
    client.auth.refreshSession = async () => {
      refreshes += 1;
      currentSession = session("b-fresh", "user-b");
      return {
        data: { session: currentSession, user: currentSession.user },
        error: null,
      };
    };
    globalThis.fetch = async (_url, init) => {
      authorization.push(new Headers(init.headers).get("authorization"));
      currentSession = session("b-current", "user-b");
      return new Response(JSON.stringify({
        error: { code: "unauthorized", message: "expired" },
      }), {
        status: 401,
        headers: { "content-type": "application/json" },
      });
    };

    await assert.rejects(
      api.projects({ expectedOwnerId: "user-a" }),
      (error) =>
        error instanceof ApiAccountChangedError
        && error.expectedOwnerId === "user-a"
        && error.actualOwnerId === "user-b",
    );
    assert.equal(refreshes, 0);
    assert.deepEqual(authorization, ["Bearer a-expired"]);
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("an A request does not retry when storage switches to B after refresh", async () => {
  const { vite, client, api, ApiError } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const authorization = [];
  let currentSession = session("a-expired", "user-a");
  let sessionReads = 0;
  let refreshes = 0;

  try {
    client.auth.getSession = async () => {
      sessionReads += 1;
      if (sessionReads === 4) {
        currentSession = session("b-current", "user-b");
      }
      return { data: { session: currentSession }, error: null };
    };
    client.auth.refreshSession = async () => {
      refreshes += 1;
      currentSession = session("a-fresh", "user-a");
      return {
        data: { session: currentSession, user: currentSession.user },
        error: null,
      };
    };
    globalThis.fetch = async (_url, init) => {
      authorization.push(new Headers(init.headers).get("authorization"));
      return new Response(JSON.stringify({
        error: { code: "unauthorized", message: "expired" },
      }), {
        status: 401,
        headers: { "content-type": "application/json" },
      });
    };

    await assert.rejects(
      api.projects(),
      (error) => error instanceof ApiError && error.status === 401,
    );
    assert.equal(refreshes, 1);
    assert.equal(sessionReads, 4);
    assert.deepEqual(authorization, ["Bearer a-expired"]);
    assert.equal(currentSession.user.id, "user-b");
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("a refresh replacement from another token lineage is never retried", async () => {
  const { vite, client, api, ApiError } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const authorization = [];
  let currentSession = sessionWithLineage(
    "a-expired",
    "user-a",
    "login-session-one",
  );
  let refreshes = 0;

  try {
    client.auth.getSession = async () => ({
      data: { session: currentSession },
      error: null,
    });
    client.auth.refreshSession = async () => {
      refreshes += 1;
      currentSession = sessionWithLineage(
        "a-other-login",
        "user-a",
        "login-session-two",
      );
      return {
        data: { session: currentSession, user: currentSession.user },
        error: null,
      };
    };
    globalThis.fetch = async (_url, init) => {
      authorization.push(new Headers(init.headers).get("authorization"));
      return new Response(JSON.stringify({
        error: { code: "unauthorized", message: "expired" },
      }), {
        status: 401,
        headers: { "content-type": "application/json" },
      });
    };

    await assert.rejects(
      api.projects(),
      (error) => error instanceof ApiError && error.status === 401,
    );
    assert.equal(refreshes, 1);
    assert.equal(authorization.length, 1);
    assert.match(authorization[0], /a-expired$/);
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("A and B 401 responses use separate owner-bound refresh flights", async () => {
  const { vite, client, api, ApiError } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const authorization = [];
  const aRelease = deferred();
  const bRelease = deferred();
  const aStarted = deferred();
  const bStarted = deferred();
  const refreshOwners = [];
  let currentSession = session("a-expired", "user-a");

  try {
    client.auth.getSession = async () => ({
      data: { session: currentSession },
      error: null,
    });
    client.auth.refreshSession = async () => {
      const ownerId = currentSession.user.id;
      refreshOwners.push(ownerId);
      const release = ownerId === "user-a" ? aRelease : bRelease;
      (ownerId === "user-a" ? aStarted : bStarted).resolve();
      const replacement = await release.promise;
      if (currentSession.user.id === ownerId) currentSession = replacement;
      return {
        data: { session: replacement, user: replacement.user },
        error: null,
      };
    };
    globalThis.fetch = async (_url, init) => {
      const token = new Headers(init.headers)
        .get("authorization")
        ?.replace("Bearer ", "");
      authorization.push(token);
      const status = token?.endsWith("-expired") ? 401 : 200;
      return new Response(JSON.stringify(
        status === 200
          ? { projects: [] }
          : { error: { code: "unauthorized", message: "expired" } },
      ), {
        status,
        headers: { "content-type": "application/json" },
      });
    };

    const aRequest = api.projects();
    await aStarted.promise;
    currentSession = session("b-expired", "user-b");
    const bRequest = api.projects();
    await Promise.race([
      bStarted.promise,
      new Promise((_, reject) => {
        setTimeout(
          () => reject(new Error("B incorrectly joined A's refresh flight")),
          100,
        );
      }),
    ]);

    bRelease.resolve(session("b-fresh", "user-b"));
    await bRequest;
    aRelease.resolve(session("a-fresh", "user-a"));
    await assert.rejects(
      aRequest,
      (error) => error instanceof ApiError && error.status === 401,
    );

    assert.deepEqual(refreshOwners, ["user-a", "user-b"]);
    assert.deepEqual(authorization, [
      "a-expired",
      "b-expired",
      "b-fresh",
    ]);
    assert.equal(currentSession.user.id, "user-b");
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("consent_required responses notify the signed-in owner and keep a specific message", async () => {
  const { vite, client, api, ApiError, onConsentRequired } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const notified = [];
  const unsubscribe = onConsentRequired((ownerId) => notified.push(ownerId));

  try {
    client.auth.getSession = async () => ({
      data: { session: session("access-token", "user-a") },
      error: null,
    });
    globalThis.fetch = async () => new Response(JSON.stringify({
      error: { code: "consent_required", message: "accept first" },
    }), {
      status: 403,
      headers: { "content-type": "application/json" },
    });

    await assert.rejects(
      api.projects(),
      (error) =>
        error instanceof ApiError
        && error.status === 403
        && error.code === "consent_required"
        && error.message
          === "최신 이용약관과 개인정보 처리방침에 동의한 뒤 계속 이용할 수 있습니다.",
    );
    assert.deepEqual(notified, ["user-a"]);

    await assert.rejects(api.projects({ reportConsentRequired: false }));
    assert.deepEqual(notified, ["user-a"], "speculative reads never open the consent gate");

    unsubscribe();
    await assert.rejects(api.projects());
    assert.deepEqual(notified, ["user-a"], "unsubscribed listeners stay silent");

    globalThis.fetch = async () => new Response(JSON.stringify({
      error: { code: "forbidden", message: "no" },
    }), {
      status: 403,
      headers: { "content-type": "application/json" },
    });
    const forbiddenNotices = [];
    const stop = onConsentRequired((ownerId) => forbiddenNotices.push(ownerId));
    await assert.rejects(api.projects());
    stop();
    assert.deepEqual(forbiddenNotices, [], "other 403 codes are not consent prompts");
  } finally {
    unsubscribe();
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("a rate-limited account deletion is not replayed immediately", async () => {
  const {
    vite,
    client,
    api,
    ApiRateLimitError,
    supabaseModule,
  } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const originalWindow = globalThis.window;
  const originalLocalStorage = globalThis.localStorage;
  const originalBroadcastChannel = globalThis.BroadcastChannel;
  const accountA = sessionWithLineage("delete-token", "user-a", "session-a");
  const { values, storage } = memoryLocalStorage([
    [supabaseModule.supabaseAuthStorageKey, JSON.stringify(accountA)],
  ]);
  let requests = 0;

  try {
    globalThis.window = {
      location: { origin: "http://localhost:3000" },
    };
    globalThis.localStorage = storage;
    globalThis.BroadcastChannel = undefined;
    client.auth.getSession = async () => ({
      data: {
        session: JSON.parse(values.get(supabaseModule.supabaseAuthStorageKey)),
      },
      error: null,
    });
    globalThis.fetch = async () => {
      requests += 1;
      return new Response(JSON.stringify({
        error: { code: "rate_limited", message: "slow down" },
      }), {
        status: 429,
        headers: { "content-type": "application/json", "retry-after": "5" },
      });
    };

    await assert.rejects(
      api.deleteMe({ expectedOwnerId: "user-a" }),
      (error) => error instanceof ApiRateLimitError && error.retryAfterMs === 5_000,
    );
    assert.equal(requests, 1);
    assert.equal(
      values.has(supabaseModule.supabaseAuthStorageKey),
      true,
      "a refused deletion keeps the session",
    );
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.window = originalWindow;
    globalThis.localStorage = originalLocalStorage;
    globalThis.BroadcastChannel = originalBroadcastChannel;
    await vite.close();
  }
});

test("task mutations require a base version before any request is sent", async () => {
  const { vite, client, api } = await apiHarness();
  const originalFetch = globalThis.fetch;
  let requests = 0;
  const id = "00000000-0000-4000-8000-000000000001";

  try {
    client.auth.getSession = async () => ({
      data: { session: session() },
      error: null,
    });
    globalThis.fetch = async () => {
      requests += 1;
      return new Response(null, { status: 500 });
    };
    for (const baseVersion of [undefined, Number.NaN, -1, 1.5]) {
      const options = { baseVersion, idempotencyKey: "missing-version-key" };
      await assert.rejects(api.updateTask(id, { title: "x" }, options), RangeError);
      await assert.rejects(api.complete(id, true, options), RangeError);
      await assert.rejects(api.deleteTask(id, options), RangeError);
    }
    assert.equal(requests, 0);
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("reauth_required is returned without a token refresh or replay", async () => {
  const { vite, client, api, ApiError } = await apiHarness();
  const originalFetch = globalThis.fetch;
  let requests = 0;
  let refreshes = 0;

  try {
    client.auth.getSession = async () => ({
      data: { session: session() },
      error: null,
    });
    client.auth.refreshSession = async () => {
      refreshes += 1;
      return { data: { session: session("fresh-token") }, error: null };
    };
    globalThis.fetch = async () => {
      requests += 1;
      return new Response(JSON.stringify({
        error: { code: "reauth_required", message: "sign in again" },
      }), {
        status: 401,
        headers: { "content-type": "application/json" },
      });
    };

    await assert.rejects(
      api.projects(),
      (error) => error instanceof ApiError && error.code === "reauth_required",
    );
    assert.equal(requests, 1);
    assert.equal(refreshes, 0);
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

function generatedPlanBody(overrides = {}) {
  return {
    plan: { project: { name: "영어", color: null }, stages: [] },
    analysis: {
      missing_inputs: [],
      goal_summary: "",
      weekly_capacity_minutes: 300,
      availability_summary: "평일 하루 1시간",
      total_minutes: 120,
      feasibility: "feasible",
      feasibility_basis: "capacity",
      scope: { level: "realistic", reason: "" },
      window_end_date: "2026-12-20",
      projected_end_date: "2026-11-02",
      trimmed_sessions: 0,
      ignored_instructions: 0,
      scrubbed_fields: 0,
      assumptions: [],
      questions: [],
      safety_notes: [],
      rules: [],
      warnings: [],
    },
    model: "claude-test",
    prompt_version: "v1",
    quota: { limit: 5, used: 1, remaining: 4, usage_date: "2026-10-23" },
    ...overrides,
  };
}

test("server plan generation sends the goal with a replay key and decodes strictly", async () => {
  const { vite, client, api, ApiInvalidResponseError } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const calls = [];
  let body = generatedPlanBody();

  try {
    client.auth.getSession = async () => ({ data: { session: session() }, error: null });
    globalThis.fetch = async (url, init) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    };

    const generated = await api.generatePlan("8주 영어", "2026-10-23", "plan-key-0001");
    assert.match(calls[0].url, /\/plans\/generate$/);
    assert.equal(calls[0].init.method, "POST");
    assert.equal(new Headers(calls[0].init.headers).get("idempotency-key"), "plan-key-0001");
    assert.deepEqual(JSON.parse(calls[0].init.body), { goal: "8주 영어", start_date: "2026-10-23" });
    assert.equal(generated.analysis.availability_summary, "평일 하루 1시간");
    assert.equal(generated.quota.remaining, 4);
    assert.deepEqual(generated.analysis.missing_inputs, []);
    for (const missing_inputs of [undefined, null, "availability", ["deadline"], [1], ["period", null]]) {
      body = generatedPlanBody({ analysis: { ...generatedPlanBody().analysis, missing_inputs } });
      await assert.rejects(api.generatePlan("x", "2026-10-23", "plan-key-0002"), ApiInvalidResponseError);
    }
    body = generatedPlanBody({ analysis: { ...generatedPlanBody().analysis, missing_inputs: ["availability", "period"] } });
    assert.deepEqual((await api.generatePlan("x", "2026-10-23", "plan-key-0002")).analysis.missing_inputs, ["availability", "period"]);

    for (const trimmed_sessions of [undefined, null, -1, 1.5, "2"]) {
      body = generatedPlanBody({ analysis: { ...generatedPlanBody().analysis, trimmed_sessions } });
      await assert.rejects(api.generatePlan("x", "2026-10-23", "plan-key-0002"), ApiInvalidResponseError);
    }
    body = generatedPlanBody({ analysis: { ...generatedPlanBody().analysis, trimmed_sessions: 3 } });
    assert.equal((await api.generatePlan("x", "2026-10-23", "plan-key-0002")).analysis.trimmed_sessions, 3);
    for (const field of ["ignored_instructions", "scrubbed_fields"]) {
      for (const bad of [undefined, null, -1, 1.5, "2"]) {
        body = generatedPlanBody({ analysis: { ...generatedPlanBody().analysis, [field]: bad } });
        await assert.rejects(api.generatePlan("x", "2026-10-23", "plan-key-0002"), ApiInvalidResponseError, field);
      }
      body = generatedPlanBody({ analysis: { ...generatedPlanBody().analysis, [field]: 2 } });
      assert.equal((await api.generatePlan("x", "2026-10-23", "plan-key-0002")).analysis[field], 2);
    }
    body = generatedPlanBody({ analysis: { ...generatedPlanBody().analysis, feasibility: "unclear" } });
    await assert.rejects(api.generatePlan("x", "2026-10-23", "plan-key-0002"), ApiInvalidResponseError);
    body = generatedPlanBody({ quota: { limit: 5, used: -1, remaining: 4, usage_date: "2026-10-23" } });
    await assert.rejects(api.generatePlan("x", "2026-10-23", "plan-key-0003"), ApiInvalidResponseError);

    body = { quota: { limit: 5, used: 0, remaining: 5, usage_date: "2026-10-23" }, consent: { version: "2026-10-23", accepted: false } };
    const status = await api.planGenerationStatus();
    assert.equal(status.consent.accepted, false);
    await api.acceptPlanGenerationConsent("2026-10-23");
    assert.match(calls.at(-1).url, /\/plans\/generation\/consent$/);
    assert.deepEqual(JSON.parse(calls.at(-1).init.body), { version: "2026-10-23" });
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("plan generation errors get specific messages instead of generic ones", async () => {
  const { vite, client, api, ApiError } = await apiHarness();
  const originalFetch = globalThis.fetch;
  try {
    client.auth.getSession = async () => ({ data: { session: session() }, error: null });
    for (const [status, code, pattern] of [
      [429, "plan_quota_exceeded", /오늘 쓸 수 있는 서버 AI 계획 생성을 모두 사용했습니다/],
      [403, "ai_consent_required", /목표 전송에 먼저 동의해 주세요/],
      [503, "plan_generation_unavailable", /AI가 지금 계획을 만들지 못했습니다/],
      [422, "plan_generation_blocked", /이 목표로는 AI가 계획을 만들 수 없습니다/],
    ]) {
      globalThis.fetch = async () => new Response(JSON.stringify({ error: { code, message: "provider detail" } }), {
        status,
        headers: { "content-type": "application/json" },
      });
      await assert.rejects(
        api.generatePlan("x", "2026-10-23", "plan-key-0004"),
        (error) => error instanceof ApiError && error.code === code && pattern.test(error.message) && !error.message.includes("provider"),
      );
    }
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("429 and 5xx responses have retry-aware error taxonomy", async () => {
  const {
    vite,
    client,
    api,
    ApiRateLimitError,
    ApiServerError,
  } = await apiHarness();
  const originalFetch = globalThis.fetch;
  let responseNumber = 0;

  try {
    client.auth.getSession = async () => ({
      data: { session: session() },
      error: null,
    });
    globalThis.fetch = async () => {
      responseNumber += 1;
      if (responseNumber === 1) {
        return new Response(JSON.stringify({
          error: { code: "rate_limited", message: "slow down" },
        }), {
          status: 429,
          headers: {
            "content-type": "application/json",
            "retry-after": "2",
          },
        });
      }
      return new Response(JSON.stringify({
        error: { code: "unavailable", message: "try later" },
      }), {
        status: 503,
        headers: { "content-type": "application/json" },
      });
    };

    await assert.rejects(
      api.projects(),
      (error) =>
        error instanceof ApiRateLimitError
        && error.status === 429
        && error.kind === "rate_limit"
        && error.retryable === true
        && error.retryAfterMs === 2_000
        && error.message === "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요."
        && !error.message.includes("slow down")
        && !("serverMessage" in error),
    );
    await assert.rejects(
      api.projects(),
      (error) =>
        error instanceof ApiServerError
        && error.status === 503
        && error.kind === "server"
        && error.retryable === true
        && error.message
          === "서버에서 요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요."
        && !error.message.includes("try later")
        && !("serverMessage" in error),
    );
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("API error messages are localized by stable codes without exposing server text", async () => {
  const { vite, ApiError } = await apiHarness();
  const i18nRuntime = await vite.ssrLoadModule("/src/i18nRuntime.js");
  const originalLocale = i18nRuntime.getI18nRuntimeLocale();
  const expected = new Map([
    ["ko", "입력한 내용을 확인해 주세요."],
    ["en", "Check the information you entered."],
    ["ja", "入力内容を確認してください。"],
    ["zh-CN", "请检查输入内容。"],
  ]);

  try {
    for (const [locale, message] of expected) {
      i18nRuntime.setI18nRuntimeLocale(locale);
      const error = new ApiError(422, {
        error: {
          code: "validation_error",
          message: "Sensitive English database detail",
        },
      });
      assert.equal(error.message, message);
      assert.doesNotMatch(error.message, /Sensitive|database/i);
      assert.equal("serverMessage" in error, false);
    }

    i18nRuntime.setI18nRuntimeLocale("en");
    const malformed = new ApiError(500, {
      error: {
        code: 123,
        message: { private: "do not expose" },
      },
    });
    assert.equal(
      malformed.message,
      "The server could not process the request. Try again shortly.",
    );
    assert.equal(malformed.code, undefined);
    assert.equal("serverMessage" in malformed, false);
  } finally {
    i18nRuntime.setI18nRuntimeLocale(originalLocale);
    await vite.close();
  }
});

test("malformed successful JSON is rejected instead of returned as undefined", async () => {
  const { vite, client, api, ApiInvalidResponseError } = await apiHarness();
  const originalFetch = globalThis.fetch;

  try {
    client.auth.getSession = async () => ({
      data: { session: session() },
      error: null,
    });
    globalThis.fetch = async () =>
      new Response("{not-json", {
        status: 200,
        headers: { "content-type": "application/json" },
      });

    await assert.rejects(
      api.projects(),
      (error) =>
        error instanceof ApiInvalidResponseError
        && error.status === 200
        && error.kind === "invalid_response",
    );
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("task list and mutation responses reject structurally invalid canonical tasks", async () => {
  const { vite, client, api, ApiInvalidResponseError } = await apiHarness();
  const originalFetch = globalThis.fetch;
  let requestNumber = 0;

  try {
    client.auth.getSession = async () => ({
      data: { session: session() },
      error: null,
    });
    globalThis.fetch = async () => {
      requestNumber += 1;
      const body = requestNumber === 1
        ? {
          tasks: [taskResponse({ repeat_frequency: "fortnightly" })],
          has_more: false,
          next_offset: null,
        }
        : requestNumber === 2
          ? taskResponse({ version: undefined })
          : taskResponse({ end_day_offset: 2 });
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    await assert.rejects(
      api.tasks(),
      (error) =>
        error instanceof ApiInvalidResponseError
        && error.status === 200
        && error.cause instanceof TypeError
        && error.cause.message.includes("repeat_frequency"),
    );
    await assert.rejects(
      api.updateTask(
        "00000000-0000-4000-8000-000000000001",
        { title: "Changed" },
        { baseVersion: 1, idempotencyKey: "strict-response-key" },
      ),
      (error) =>
        error instanceof ApiInvalidResponseError
        && error.status === 200
        && error.cause instanceof TypeError
        && error.cause.message.includes("version"),
    );
    await assert.rejects(
      api.task("00000000-0000-4000-8000-000000000001"),
      (error) =>
        error instanceof ApiInvalidResponseError
        && error.status === 200
        && error.cause instanceof TypeError
        && error.cause.message.includes("end_day_offset"),
    );
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("task pages reject malformed opaque cursors", async () => {
  const { vite, client, api, ApiInvalidResponseError } = await apiHarness();
  const originalFetch = globalThis.fetch;

  try {
    client.auth.getSession = async () => ({
      data: { session: session() },
      error: null,
    });
    globalThis.fetch = async () =>
      new Response(JSON.stringify({
        tasks: [],
        has_more: true,
        next_cursor: "not/a/base64url cursor",
        next_offset: 1,
      }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });

    await assert.rejects(
      api.tasks(),
      (error) =>
        error instanceof ApiInvalidResponseError
        && error.cause instanceof TypeError
        && error.cause.message.includes("next_cursor"),
    );
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("task pagination and conditional idempotent writes preserve the wire contract", async () => {
  const { vite, client, api } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const calls = [];
  const taskId = "00000000-0000-4000-8000-000000000001";

  try {
    client.auth.getSession = async () => ({
      data: { session: session() },
      error: null,
    });
    globalThis.fetch = async (url, init) => {
      calls.push({ url: String(url), init });
      if (String(url).includes("/tasks?")) {
        return new Response(JSON.stringify({
          tasks: [],
          has_more: true,
          next_cursor: "next-task",
          next_offset: 75,
        }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (init.method === "DELETE") {
        return new Response(null, { status: 204 });
      }
      return new Response(JSON.stringify(taskResponse({
        id: taskId,
        version: 8,
        updated_at: "2026-07-27T12:00:00Z",
      })), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const page = await api.tasks({
      limit: 25,
      offset: 50,
    });
    await api.updateTask(
      taskId,
      { title: "Revised" },
      { baseVersion: 7, idempotencyKey: "update-key" },
    );
    await api.complete(
      taskId,
      true,
      { baseVersion: 8, idempotencyKey: "complete-key" },
    );
    await api.deleteTask(
      taskId,
      { baseVersion: 9, idempotencyKey: "delete-key" },
    );

    assert.equal(page.has_more, true);
    assert.equal(page.next_cursor, "next-task");
    assert.match(
      calls[0].url,
      /\/tasks\?limit=25&offset=50$/,
    );
    assert.deepEqual(JSON.parse(calls[1].init.body), {
      title: "Revised",
      base_version: 7,
    });
    assert.equal(
      new Headers(calls[1].init.headers).get("idempotency-key"),
      "update-key",
    );
    assert.deepEqual(JSON.parse(calls[2].init.body), {
      completed: true,
      base_version: 8,
    });
    assert.equal(
      new Headers(calls[2].init.headers).get("idempotency-key"),
      "complete-key",
    );
    assert.match(calls[3].url, /\?base_version=9$/);
    assert.equal(
      new Headers(calls[3].init.headers).get("idempotency-key"),
      "delete-key",
    );
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("allTasks prefers keyset cursors, deduplicates entities, and restores product order", async () => {
  const { vite, client, api } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const calls = [];
  const cursor = "eyJ2IjoxLCJpZCI6InBhZ2UtMSJ9";
  const first = taskResponse({
    priority: 0,
  });
  const second = taskResponse({
    id: "00000000-0000-4000-8000-000000000002",
    title: "Second",
    priority: 4,
  });
  const third = taskResponse({
    id: "00000000-0000-4000-8000-000000000003",
    title: "Third",
    priority: 2,
  });

  try {
    client.auth.getSession = async () => ({
      data: { session: session() },
      error: null,
    });
    globalThis.fetch = async (url) => {
      calls.push(String(url));
      const isSecondPage = String(url).includes(`cursor=${cursor}`);
      return new Response(JSON.stringify(isSecondPage
        ? {
          tasks: [taskResponse({ ...second, version: 2 }), third],
          has_more: false,
          next_cursor: null,
          next_offset: null,
        }
        : {
          tasks: [first, second],
          has_more: true,
          next_cursor: cursor,
          next_offset: 2,
        }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const page = await api.allTasks({ completed: false, limit: 2 });

    assert.deepEqual(
      page.tasks.map((task) => task.id),
      [second.id, third.id, first.id],
    );
    assert.equal(page.tasks[0].version, 2);
    assert.equal(page.has_more, false);
    assert.equal(page.next_cursor, null);
    assert.equal(page.next_offset, null);
    assert.equal(calls.length, 2);
    assert.match(calls[0], /completed=false&limit=2$/);
    assert.match(
      calls[1],
      new RegExp(`completed=false&limit=2&cursor=${cursor}$`),
    );
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("allTasks continues cursor pagination with offsets and rejects empty progress", async () => {
  const { vite, client, api, ApiInvalidResponseError } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const calls = [];
  const cursor = "mixed-page-2";
  let returnEmptyPage = false;
  const first = taskResponse({
    id: "00000000-0000-4000-8000-000000000001",
    priority: 3,
  });
  const second = taskResponse({
    id: "00000000-0000-4000-8000-000000000002",
    priority: 2,
  });
  const third = taskResponse({
    id: "00000000-0000-4000-8000-000000000003",
    priority: 1,
  });

  try {
    client.auth.getSession = async () => ({
      data: { session: session() },
      error: null,
    });
    globalThis.fetch = async (url) => {
      const requestUrl = String(url);
      calls.push(requestUrl);
      if (returnEmptyPage) {
        return new Response(JSON.stringify({
          tasks: [],
          has_more: true,
          next_cursor: "empty-page-2",
          next_offset: 0,
        }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      const query = new URL(requestUrl).searchParams;
      const body = query.get("cursor") === cursor
        ? {
          tasks: [second],
          has_more: true,
          next_offset: 2,
        }
        : query.get("offset") === "2"
          ? {
            tasks: [third],
            has_more: false,
            next_cursor: null,
            next_offset: null,
          }
          : {
            tasks: [first],
            has_more: true,
            next_cursor: cursor,
            next_offset: 1,
          };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const page = await api.allTasks({ completed: false, limit: 2 });

    assert.deepEqual(
      page.tasks.map((task) => task.id),
      [first.id, second.id, third.id],
    );
    assert.equal(new URL(calls[1]).searchParams.get("cursor"), cursor);
    assert.equal(new URL(calls[2]).searchParams.get("offset"), "2");
    assert.equal(new URL(calls[2]).searchParams.has("cursor"), false);

    returnEmptyPage = true;
    await assert.rejects(
      api.allTasks({ completed: false, limit: 2 }),
      (error) =>
        error instanceof ApiInvalidResponseError
        && error.cause?.message === "task pagination did not advance",
    );
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("allTasks rejects a cursor-to-offset transition without an advertised offset", async () => {
  const { vite, client, api, ApiInvalidResponseError } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const cursor = "opaque-page-2";

  try {
    client.auth.getSession = async () => ({
      data: { session: session() },
      error: null,
    });
    globalThis.fetch = async (url) => {
      const isCursorPage = new URL(String(url)).searchParams.get("cursor") === cursor;
      return new Response(JSON.stringify(isCursorPage
        ? {
          tasks: [taskResponse({
            id: "00000000-0000-4000-8000-000000000002",
          })],
          has_more: true,
          next_cursor: null,
          next_offset: null,
        }
        : {
          tasks: [taskResponse()],
          has_more: true,
          next_cursor: cursor,
          next_offset: 1,
        }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    await assert.rejects(
      api.allTasks({ completed: false, limit: 1 }),
      (error) =>
        error instanceof ApiInvalidResponseError
        && error.cause?.message
          === "task pagination transition did not provide an offset",
    );
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("task scheduling, reminder, and recurrence metadata are sent losslessly", async () => {
  const { vite, client, api } = await apiHarness();
  const originalFetch = globalThis.fetch;
  let sentBody;

  try {
    client.auth.getSession = async () => ({
      data: { session: session() },
      error: null,
    });
    globalThis.fetch = async (_url, init) => {
      sentBody = JSON.parse(init.body);
      return new Response(JSON.stringify(taskResponse({
        ...sentBody,
        id: "00000000-0000-4000-8000-000000000001",
        end_time: "00:15",
        version: 1,
        updated_at: "2026-07-27T12:00:00Z",
      })), {
        status: 201,
        headers: { "content-type": "application/json" },
      });
    };

    await api.createTask({
      title: "Plan",
      scheduled_date: "2026-07-28",
      start_time: "23:30",
      end_time: null,
      end_day_offset: 1,
      schedule_input_mode: "duration",
      duration_minutes: 45,
      reminder_enabled: true,
      reminder_offset_minutes: 10,
      repeat_frequency: "weekly",
      repeat_interval: 2,
      repeat_end_type: "count",
      repeat_end_date: null,
      repeat_end_count: 6,
    }, "schedule-key");

    assert.deepEqual(sentBody, {
      title: "Plan",
      scheduled_date: "2026-07-28",
      start_time: "23:30",
      end_time: null,
      end_day_offset: 1,
      schedule_input_mode: "duration",
      duration_minutes: 45,
      reminder_enabled: true,
      reminder_offset_minutes: 10,
      repeat_frequency: "weekly",
      repeat_interval: 2,
      repeat_end_type: "count",
      repeat_end_date: null,
      repeat_end_count: 6,
    });
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("canonical tasks accept zero estimates and expose recurrence identity", async () => {
  const { vite, client, api } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const seriesId = "00000000-0000-4000-8000-000000000010";
  const nextId = "00000000-0000-4000-8000-000000000011";

  try {
    client.auth.getSession = async () => ({
      data: { session: session() },
      error: null,
    });
    globalThis.fetch = async () =>
      new Response(JSON.stringify(taskResponse({
        estimate_minutes: 0,
        scheduled_date: "2026-07-28",
        repeat_frequency: "daily",
        recurrence_series_id: seriesId,
        recurrence_sequence: 2,
        recurrence_anchor_date: "2026-07-27",
        next_occurrence_id: nextId,
      })), {
        status: 200,
        headers: { "content-type": "application/json" },
      });

    const task = await api.task(
      "00000000-0000-4000-8000-000000000001",
    );

    assert.equal(task.estimate_minutes, 0);
    assert.equal(task.recurrence_series_id, seriesId);
    assert.equal(task.recurrence_sequence, 2);
    assert.equal(task.recurrence_anchor_date, "2026-07-27");
    assert.equal(task.next_occurrence_id, nextId);
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("roadmap views and inline creates keep one canonical task identity", async () => {
  const { vite, client, api } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const projectId = "00000000-0000-4000-8000-000000000020";
  const stageId = "00000000-0000-4000-8000-000000000021";
  const taskId = "00000000-0000-4000-8000-000000000022";
  const calls = [];
  const stage = {
    id: stageId,
    project_id: projectId,
    title: "Build",
    description: "",
    start_date: null,
    target_date: null,
    position: 1024,
    version: 1,
    created_at: "2026-07-30T00:00:00Z",
    updated_at: "2026-07-30T00:00:00Z",
  };
  const updatedStage = {
    ...stage,
    title: "Build and verify",
    description: "Ship the canonical flow",
    start_date: "2026-07-30",
    target_date: "2026-08-15",
    version: 2,
    updated_at: "2026-07-30T01:00:00Z",
  };
  const task = taskResponse({
    id: taskId,
    project_id: projectId,
    roadmap_stage_id: stageId,
    roadmap_position: 1024,
    title: "Implement navigation",
  });

  try {
    client.auth.getSession = async () => ({
      data: { session: session() },
      error: null,
    });
    globalThis.fetch = async (url, init = {}) => {
      calls.push({ url: String(url), init });
      if (String(url).endsWith(`/projects/${projectId}/roadmap`)) {
        return new Response(JSON.stringify({
          project: { id: projectId, name: "Web launch", color: "#2563EB" },
          stages: [stage],
          tasks: [task],
        }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (String(url).endsWith(`/projects/${projectId}/roadmap/stages`)) {
        return new Response(JSON.stringify(stage), {
          status: 201,
          headers: { "content-type": "application/json" },
        });
      }
      if (
        String(url).endsWith(`/roadmap/stages/${stageId}`)
        && init.method === "PATCH"
      ) {
        return new Response(JSON.stringify(updatedStage), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify(task), {
        status: 201,
        headers: { "content-type": "application/json" },
      });
    };

    const snapshot = await api.roadmap(projectId);
    const createdStage = await api.createRoadmapStage(
      projectId,
      { title: "Build", after_stage_id: null },
      "roadmap-stage-key",
    );
    const editedStage = await api.updateRoadmapStage(
      stageId,
      {
        title: "Build and verify",
        description: "Ship the canonical flow",
        start_date: "2026-07-30",
        target_date: "2026-08-15",
      },
      {
        baseVersion: 1,
        idempotencyKey: "roadmap-stage-update-key",
      },
    );
    const createdTask = await api.createRoadmapTask(
      stageId,
      { title: "Implement navigation" },
      "roadmap-task-key",
    );

    assert.equal(snapshot.stages[0].id, stageId);
    assert.equal(snapshot.tasks[0].id, taskId);
    assert.equal(snapshot.tasks[0].roadmap_stage_id, stageId);
    assert.equal(createdStage.id, stageId);
    assert.equal(editedStage.version, 2);
    assert.equal(editedStage.title, "Build and verify");
    assert.equal(createdTask.id, snapshot.tasks[0].id);

    assert.equal(new URL(calls[0].url).pathname.endsWith(
      `/projects/${projectId}/roadmap`,
    ), true);
    assert.equal(calls[1].init.method, "POST");
    assert.equal(
      new Headers(calls[1].init.headers).get("idempotency-key"),
      "roadmap-stage-key",
    );
    assert.deepEqual(JSON.parse(calls[1].init.body), {
      title: "Build",
      after_stage_id: null,
    });
    assert.equal(calls[2].init.method, "PATCH");
    assert.equal(
      new Headers(calls[2].init.headers).get("idempotency-key"),
      "roadmap-stage-update-key",
    );
    assert.deepEqual(JSON.parse(calls[2].init.body), {
      title: "Build and verify",
      description: "Ship the canonical flow",
      start_date: "2026-07-30",
      target_date: "2026-08-15",
      base_version: 1,
    });
    assert.equal(calls[3].init.method, "POST");
    assert.equal(
      new Headers(calls[3].init.headers).get("idempotency-key"),
      "roadmap-task-key",
    );
    assert.deepEqual(JSON.parse(calls[3].init.body), {
      title: "Implement navigation",
    });
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("Today roadmaps return every overlapping project in one canonical response", async () => {
  const { vite, client, api } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const projectIds = [
    "00000000-0000-4000-8000-000000000030",
    "00000000-0000-4000-8000-000000000031",
  ];
  const stageIds = [
    "00000000-0000-4000-8000-000000000032",
    "00000000-0000-4000-8000-000000000033",
  ];
  const requestUrls = [];
  let malformed = false;

  const roadmap = (index) => ({
    project: {
      id: projectIds[index],
      name: index === 0 ? "Web launch" : "Portfolio",
      color: index === 0 ? "#2563EB" : null,
    },
    stages: [{
      id: stageIds[index],
      project_id: projectIds[index],
      title: index === 0 ? "Build" : "Review",
      description: "",
      start_date: "2026-07-30",
      target_date: "2026-08-15",
      position: 1024,
      version: 1,
      created_at: "2026-07-30T00:00:00Z",
      updated_at: "2026-07-30T00:00:00Z",
    }],
    tasks: [taskResponse({
      id: `00000000-0000-4000-8000-00000000003${4 + index}`,
      project_id: projectIds[index],
      roadmap_stage_id: stageIds[index],
      roadmap_position: 1024,
      title: index === 0 ? "Implement" : "Polish",
    })],
  });

  try {
    client.auth.getSession = async () => ({
      data: { session: session() },
      error: null,
    });
    globalThis.fetch = async (url) => {
      requestUrls.push(String(url));
      const roadmaps = [roadmap(0), roadmap(1)];
      if (malformed) roadmaps[1] = { ...roadmaps[1], stages: "partial" };
      return new Response(JSON.stringify({ roadmaps }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const response = await api.todayRoadmaps("2026-08-01");
    assert.deepEqual(
      response.roadmaps.map((item) => item.project.id),
      projectIds,
    );
    assert.deepEqual(
      response.roadmaps.map((item) => item.tasks[0].roadmap_stage_id),
      stageIds,
    );
    const requestUrl = new URL(requestUrls[0]);
    assert.equal(requestUrl.pathname.endsWith("/roadmap/today"), true);
    assert.equal(requestUrl.searchParams.get("date"), "2026-08-01");

    malformed = true;
    await assert.rejects(
      api.todayRoadmaps("2026-08-01"),
      /서버가 올바른 JSON 응답을 반환하지 않았습니다/,
    );
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("push reminders and plan generation stay off unless /health names them", async () => {
  const { vite, client, api } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const bodies = [
    { status: "ok", server_now: "2026-12-07T00:00:00.000Z" },
    { status: "ok", capabilities: { roadmap: true } },
    {
      status: "ok",
      capabilities: { roadmap: true, push_reminders: false, plan_generation: false },
    },
    {
      status: "ok",
      capabilities: { roadmap: true, push_reminders: true, plan_generation: true },
    },
    { status: "ok", capabilities: { roadmap: true, push_reminders: "true" } },
    { status: "ok", capabilities: { roadmap: true, plan_generation: 1 } },
    { status: "ok", capabilities: { roadmap: true, push_reminders: null } },
  ];

  try {
    client.auth.getSession = async () => {
      throw new Error("capabilities must not need a user session");
    };
    globalThis.fetch = async () =>
      new Response(JSON.stringify(bodies.shift()), {
        status: 200,
        headers: { "content-type": "application/json" },
      });

    for (const expected of [false, false, false, true]) {
      const capabilities = await api.capabilities();
      assert.equal(capabilities.push_reminders, expected);
      assert.equal(capabilities.plan_generation, expected);
    }
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await assert.rejects(
        api.capabilities(),
        /서버가 올바른 JSON 응답을 반환하지 않았습니다/,
      );
    }
    assert.equal(bodies.length, 0);
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("browser plan saving stays off unless /health names it as a boolean", async () => {
  const { vite, client, api, ApiInvalidResponseError } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const bodies = [
    { status: "ok", server_now: "2026-12-07T00:00:00.000Z" },
    { status: "ok", capabilities: { roadmap: true } },
    { status: "ok", capabilities: { roadmap: true, browser_roadmap_import: false } },
    { status: "ok", capabilities: { roadmap: true, browser_roadmap_import: true } },
    { status: "ok", capabilities: { roadmap: true, browser_roadmap_import: "true" } },
    { status: "ok", capabilities: { roadmap: true, browser_roadmap_import: 1 } },
    { status: "ok", capabilities: { roadmap: true, browser_roadmap_import: null } },
  ];

  try {
    client.auth.getSession = async () => {
      throw new Error("capabilities must not need a user session");
    };
    globalThis.fetch = async () =>
      new Response(JSON.stringify(bodies.shift()), {
        status: 200,
        headers: { "content-type": "application/json" },
      });

    // A body from before capabilities, then the key absent, false and true.
    for (const expected of [false, false, false, true]) {
      const capabilities = await api.capabilities();
      assert.equal(capabilities.browser_roadmap_import, expected);
    }
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await assert.rejects(
        api.capabilities(),
        (error) =>
          error instanceof ApiInvalidResponseError
          && error.cause instanceof TypeError
          && error.cause.message
            === "health browser_roadmap_import capability must be boolean",
      );
    }
    assert.equal(bodies.length, 0);
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("the import page's two flags share one /health read for a minute", async (t) => {
  const { vite, client, api, ApiConnectionError } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const realNow = Date.now;
  let skew = 0;
  t.mock.method(Date, "now", () => realNow() + skew);
  let reads = 0;
  let online = false;
  // /import asks for both flags together, on load and on every window focus.
  const bothFlags = () => Promise.allSettled([
    api.browserImportAvailable(),
    api.planGenerationAvailable(),
  ]);

  try {
    client.auth.getSession = async () => {
      throw new Error("capabilities must not need a user session");
    };
    globalThis.fetch = async (url) => {
      reads += 1;
      assert.equal(
        new URL(String(url)).pathname,
        "/functions/v1/api/api/v1/health",
      );
      if (!online) throw new TypeError("Failed to fetch");
      return new Response(JSON.stringify({
        status: "ok",
        capabilities: {
          roadmap: true,
          browser_roadmap_import: true,
          plan_generation: false,
        },
      }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const answered = [
      { status: "fulfilled", value: true },
      { status: "fulfilled", value: false },
    ];

    // A read that fails rejects both callers and is not kept.
    const failed = await bothFlags();
    assert.deepEqual(failed.map((result) => result.status), [
      "rejected",
      "rejected",
    ]);
    for (const result of failed) {
      assert.ok(result.reason instanceof ApiConnectionError);
    }
    assert.equal(reads, 1);

    online = true;
    assert.deepEqual(await bothFlags(), answered);
    assert.equal(reads, 2);

    // Asked again within the minute, both answer from that read.
    assert.deepEqual(await bothFlags(), answered);
    assert.equal(reads, 2);

    // Once the minute has passed, the pair reads /health once more.
    skew = 61_000;
    assert.deepEqual(await bothFlags(), answered);
    assert.equal(reads, 3);
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

const PUSH_OWNER = "00000000-0000-4000-8000-0000000000aa";
const PUSH_SUBSCRIPTION_ID = "00000000-0000-4000-8000-0000000000bb";
// A synthetic P-256 point (0x04 and 64 counting bytes), never a real key.
const PUSH_KEY = Buffer.from([
  4,
  ...Array.from({ length: 64 }, (_, index) => index + 1),
]).toString("base64url");
const PUSH_INPUT = {
  endpoint: "https://fcm.googleapis.com/fcm/send/browser-test-device",
  keys: {
    p256dh: Buffer.from([4, ...new Array(64).fill(7)]).toString("base64url"),
    auth: Buffer.from(new Array(16).fill(9)).toString("base64url"),
  },
  expiration_time: null,
  refresh_only: false,
};

function pushHarnessFetch(calls, responses) {
  return async (url, init = {}) => {
    calls.push({ url: String(url), init });
    const [status, body] = responses.shift();
    return new Response(body === undefined ? null : JSON.stringify(body), {
      status,
      headers: body === undefined ? {} : { "content-type": "application/json" },
    });
  };
}

test("push settings and subscriptions keep the wire contract and decode strictly", async () => {
  const { vite, client, api, ApiInvalidResponseError } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const calls = [];
  const record = {
    id: PUSH_SUBSCRIPTION_ID,
    created_at: "2026-12-07T01:00:00.000Z",
    updated_at: "2026-12-07T01:00:00.000Z",
  };
  const responses = [
    [200, { vapid_public_key: PUSH_KEY, show_task_title: true }],
    [200, { vapid_public_key: PUSH_KEY, show_task_title: false }],
    [200, { subscription: record }],
    // Strictness: a key the contract does not name, a short key, a missing
    // flag, a leaked endpoint, a non-UUID id and an unreadable timestamp.
    [200, { vapid_public_key: PUSH_KEY, show_task_title: true, extra: 1 }],
    [200, { vapid_public_key: PUSH_KEY.slice(1), show_task_title: true }],
    [200, { vapid_public_key: PUSH_KEY }],
    [200, { subscription: { ...record, endpoint: PUSH_INPUT.endpoint } }],
    [200, { subscription: { ...record, id: "device-1" } }],
    [200, { subscription: { ...record, updated_at: "yesterday" } }],
  ];

  try {
    client.auth.getSession = async () => ({
      data: { session: session("access-token", PUSH_OWNER) },
      error: null,
    });
    globalThis.fetch = pushHarnessFetch(calls, responses);
    const options = { expectedOwnerId: PUSH_OWNER };

    assert.deepEqual(await api.pushSettings(options), {
      vapid_public_key: PUSH_KEY,
      show_task_title: true,
    });
    assert.deepEqual(
      await api.updatePushSettings({ show_task_title: false }, options),
      { vapid_public_key: PUSH_KEY, show_task_title: false },
    );
    assert.deepEqual(await api.putPushSubscription(PUSH_INPUT, options), record);

    const [read, patch, put] = calls;
    assert.equal(
      new URL(read.url).pathname,
      "/functions/v1/api/api/v1/push/settings",
    );
    assert.equal(read.init.method, "GET");
    assert.equal(
      new Headers(read.init.headers).get("authorization"),
      "Bearer access-token",
    );
    assert.equal(patch.init.method, "PATCH");
    assert.equal(patch.init.body, JSON.stringify({ show_task_title: false }));
    assert.equal(
      new URL(put.url).pathname,
      "/functions/v1/api/api/v1/push/subscriptions",
    );
    assert.equal(put.init.method, "PUT");
    assert.equal(put.init.body, JSON.stringify(PUSH_INPUT));
    for (const call of calls) {
      assert.equal(new Headers(call.init.headers).get("idempotency-key"), null);
    }

    for (const malformed of [
      () => api.pushSettings(options),
      () => api.pushSettings(options),
      () => api.pushSettings(options),
      () => api.putPushSubscription(PUSH_INPUT, options),
      () => api.putPushSubscription(PUSH_INPUT, options),
      () => api.putPushSubscription(PUSH_INPUT, options),
    ]) {
      await assert.rejects(malformed(), ApiInvalidResponseError);
    }
    assert.equal(responses.length, 0);
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("the start-up refresh sends refresh_only and its 404 reads as a missing row", async () => {
  const { vite, client, api, isMissingEndpointError } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const calls = [];
  const record = {
    id: PUSH_SUBSCRIPTION_ID,
    created_at: "2026-12-07T01:00:00.000Z",
    updated_at: "2026-12-07T01:00:00.000Z",
  };
  const responses = [
    [200, { subscription: record }],
    [404, { error: { code: "not_found", message: "Push subscription" } }],
    [500, { error: { code: "internal_error", message: "Internal error" } }],
  ];

  try {
    client.auth.getSession = async () => ({
      data: { session: session("access-token", PUSH_OWNER) },
      error: null,
    });
    globalThis.fetch = pushHarnessFetch(calls, responses);
    const options = { expectedOwnerId: PUSH_OWNER };
    const refresh = { ...PUSH_INPUT, refresh_only: true };

    assert.deepEqual(await api.putPushSubscription(refresh, options), record);
    assert.equal(
      calls[0].init.body,
      JSON.stringify({
        endpoint: PUSH_INPUT.endpoint,
        keys: PUSH_INPUT.keys,
        expiration_time: null,
        refresh_only: true,
      }),
    );
    await assert.rejects(
      api.putPushSubscription(refresh, options),
      (error) => isMissingEndpointError(error),
    );
    // Only not_found clears a device; a server failure is not a missing row.
    await assert.rejects(
      api.putPushSubscription(refresh, options),
      (error) => !isMissingEndpointError(error) && error.status === 500,
    );
    for (const call of calls) {
      assert.equal(JSON.parse(call.init.body).refresh_only, true);
    }
    assert.equal(responses.length, 0);
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("push and consent deletions accept only an empty 204", async () => {
  const { vite, client, api, ApiInvalidResponseError } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const calls = [];
  const responses = [
    [204, undefined],
    [204, undefined],
    [200, {}],
    [200, { deleted: true }],
  ];

  try {
    client.auth.getSession = async () => ({
      data: { session: session("access-token", PUSH_OWNER) },
      error: null,
    });
    globalThis.fetch = pushHarnessFetch(calls, responses);
    const options = { expectedOwnerId: PUSH_OWNER, timeoutMs: 3_000 };

    assert.equal(
      await api.deletePushSubscription(PUSH_SUBSCRIPTION_ID, options),
      undefined,
    );
    assert.equal(await api.withdrawPlanGenerationConsent(options), undefined);
    await assert.rejects(
      api.deletePushSubscription(PUSH_SUBSCRIPTION_ID, options),
      ApiInvalidResponseError,
    );
    await assert.rejects(
      api.withdrawPlanGenerationConsent(options),
      ApiInvalidResponseError,
    );

    assert.equal(
      new URL(calls[0].url).pathname,
      `/functions/v1/api/api/v1/push/subscriptions/${PUSH_SUBSCRIPTION_ID}`,
    );
    assert.equal(
      new URL(calls[1].url).pathname,
      "/functions/v1/api/api/v1/plans/generation/consent",
    );
    for (const call of calls) {
      assert.equal(call.init.method, "DELETE");
      assert.equal(Object.hasOwn(call.init, "body"), false);
      assert.equal(new Headers(call.init.headers).get("content-type"), null);
    }

    // An id that is not a UUID never reaches the network.
    await assert.rejects(
      api.deletePushSubscription("../push/settings", options),
      RangeError,
    );
    assert.equal(calls.length, 4);
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("push and consent calls refuse a switched account before sending", async () => {
  const { vite, client, api, ApiAccountChangedError } = await apiHarness();
  const originalFetch = globalThis.fetch;
  let requests = 0;

  try {
    client.auth.getSession = async () => ({
      data: { session: session("b-token", "user-b") },
      error: null,
    });
    globalThis.fetch = async () => {
      requests += 1;
      return new Response(null, { status: 204 });
    };
    const options = { expectedOwnerId: "user-a" };
    for (const call of [
      () => api.pushSettings(options),
      () => api.updatePushSettings({ show_task_title: true }, options),
      () => api.putPushSubscription(PUSH_INPUT, options),
      () => api.deletePushSubscription(PUSH_SUBSCRIPTION_ID, options),
      () => api.withdrawPlanGenerationConsent(options),
    ]) {
      await assert.rejects(
        call(),
        (error) =>
          error instanceof ApiAccountChangedError
          && error.expectedOwnerId === "user-a"
          && error.actualOwnerId === "user-b",
      );
    }
    assert.equal(requests, 0);
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

/** POST /roadmap/import's receipt as parseGptRoadmapImportResponse builds it. */
function browserImportReceipt({ project = {}, created = {} } = {}) {
  return {
    project: {
      id: "00000000-0000-4000-8000-0000000000d1",
      name: "이사 준비",
      color: "#2563eb",
      ...project,
    },
    created: { stages: 1, tasks: 2, ...created },
  };
}

test("browser plan imports keep the saved project and counts and refuse other bodies", async () => {
  const { vite, client, api, ApiInvalidResponseError } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const requestId = "00000000-0000-4000-8000-0000000000d9";
  const plan = {
    project: { name: "이사 준비", color: null },
    stages: [{
      title: "짐 정리",
      description: "",
      start_date: null,
      target_date: null,
      tasks: [
        {
          title: "옷 정리하기",
          notes: "",
          estimate_minutes: 30,
          priority: 0,
          scheduled_date: null,
        },
        {
          title: "책 상자 싸기",
          notes: "",
          estimate_minutes: 45,
          priority: 0,
          scheduled_date: null,
        },
      ],
    }],
  };
  const { created: _created, ...withoutCreated } = browserImportReceipt();
  const malformed = [
    [
      "an array body",
      [browserImportReceipt()],
      "browser plan import must be an object",
    ],
    ["a null body", null, "browser plan import must be an object"],
    [
      "no project",
      { created: { stages: 1, tasks: 2 } },
      "browser plan import project must be an object",
    ],
    [
      "a project id that is not a UUID",
      browserImportReceipt({ project: { id: "project-1" } }),
      "browser plan import project.id must be a UUID",
    ],
    [
      "a project without a name",
      browserImportReceipt({ project: { name: null } }),
      "browser plan import project.name must be a string",
    ],
    [
      "no created counts",
      withoutCreated,
      "browser plan import created must be an object",
    ],
    [
      "a negative stage count",
      browserImportReceipt({ created: { stages: -1 } }),
      "browser plan import created.stages must be a non-negative integer",
    ],
    [
      "a stage count in a string",
      browserImportReceipt({ created: { stages: "1" } }),
      "browser plan import created.stages must be a non-negative integer",
    ],
    [
      "a fractional task count",
      browserImportReceipt({ created: { tasks: 1.5 } }),
      "browser plan import created.tasks must be a non-negative integer",
    ],
  ];
  let nextBody;

  try {
    client.auth.getSession = async () => ({
      data: { session: session() },
      error: null,
    });
    globalThis.fetch = async () =>
      new Response(JSON.stringify(nextBody), {
        status: 201,
        headers: { "content-type": "application/json" },
      });

    // /import links to the new project, so only its id, name and the counts
    // are kept, whatever color the server gave it and whatever else it adds.
    for (const body of [
      browserImportReceipt(),
      browserImportReceipt({ project: { color: null } }),
      {
        ...browserImportReceipt({
          project: { position: 3 },
          created: { milestones: 0 },
        }),
        request_id: requestId,
      },
    ]) {
      nextBody = body;
      assert.deepStrictEqual(await api.importBrowserPlan(plan, requestId), {
        project: { id: "00000000-0000-4000-8000-0000000000d1", name: "이사 준비" },
        created: { stages: 1, tasks: 2 },
      });
    }

    for (const [name, body, message] of malformed) {
      nextBody = body;
      await assert.rejects(
        api.importBrowserPlan(plan, requestId),
        (error) =>
          error instanceof ApiInvalidResponseError
          && error.status === 201
          && error.cause instanceof TypeError
          && error.cause.message === message,
        `rejects ${name}`,
      );
    }
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("projects keep the id, name and color the server selects and refuse other shapes", async () => {
  const { vite, client, api, ApiInvalidResponseError } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const study = {
    id: "00000000-0000-4000-8000-0000000000e1",
    name: "SQL 공부",
    color: "#16a34a",
  };
  const moving = {
    id: "00000000-0000-4000-8000-0000000000e2",
    name: "이사 준비",
    color: null,
  };
  const { color: _color, ...withoutColor } = study;
  const malformed = [
    [
      "an id that is not a UUID",
      { ...study, id: "project-1" },
      "project.id must be a UUID",
    ],
    ["a null name", { ...study, name: null }, "project.name must be a string"],
    [
      "a numeric color",
      { ...study, color: 3 },
      "project.color must be a string or null",
    ],
    ["no color key", withoutColor, "project.color must be a string or null"],
  ];
  const refused = (message) => (error) =>
    error instanceof ApiInvalidResponseError
    && error.cause instanceof TypeError
    && error.cause.message === message;
  let nextBody;

  try {
    client.auth.getSession = async () => ({
      data: { session: session() },
      error: null,
    });
    globalThis.fetch = async (_url, init = {}) =>
      new Response(JSON.stringify(nextBody), {
        status: init.method === "POST" ? 201 : 200,
        headers: { "content-type": "application/json" },
      });
    const create = () =>
      api.createProject(moving.name, moving.color, "project-create-key");
    const update = () =>
      api.updateProject(study.id, { name: study.name, color: study.color });

    nextBody = { projects: [] };
    assert.deepStrictEqual(await api.projects(), { projects: [] });

    // Fields beyond the three are not kept.
    nextBody = {
      projects: [{ ...study, position: 1 }, { ...moving, archived: false }],
    };
    assert.deepStrictEqual(await api.projects(), { projects: [study, moving] });
    nextBody = { ...moving, created_at: "2026-12-07T00:00:00.000Z" };
    assert.deepStrictEqual(await create(), moving);
    nextBody = { ...study, updated_at: "2026-12-07T00:00:00.000Z" };
    assert.deepStrictEqual(await update(), study);

    for (const [name, project, message] of malformed) {
      nextBody = { projects: [moving, project] };
      await assert.rejects(api.projects(), refused(message), `lists ${name}`);
      nextBody = project;
      await assert.rejects(create(), refused(message), `creates ${name}`);
      await assert.rejects(update(), refused(message), `updates ${name}`);
    }
    nextBody = { projects: { [study.id]: study } };
    await assert.rejects(
      api.projects(),
      refused("project list projects must be an array"),
    );
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

/** One day of a task activity report with `total` tasks, `completed` done. */
function activityDay(date, total = 0, completed = 0) {
  return {
    date,
    total_tasks: total,
    completed_tasks: completed,
    incomplete_tasks: total - completed,
  };
}

test("task activity reports pass through in the server's shapes and refuse others", async () => {
  const { vite, client, api, ApiInvalidResponseError } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const week = taskActivityReport();
  const passing = {
    "a day": taskActivityReport({
      period: "day",
      anchor: "2026-12-09",
      start_date: "2026-12-09",
      end_date_exclusive: "2026-12-10",
    }),
    "a week": week,
    "a month": taskActivityReport({
      period: "month",
      anchor: "2026-12-09",
      start_date: "2026-12-01",
      end_date_exclusive: "2027-01-01",
    }),
    // The server takes anchors up to 9999-12-31, and what follows the last
    // of them is in year 10000.
    "the last day it takes": {
      period: "day",
      anchor: "9999-12-31",
      start_date: "9999-12-31",
      end_date_exclusive: "10000-01-01",
      timezone: "Asia/Seoul",
      summary: { total_tasks: 1, completed_tasks: 1, incomplete_tasks: 0 },
      days: [activityDay("9999-12-31", 1, 1)],
    },
    "the week that runs into year 10000": {
      period: "week",
      anchor: "9999-12-31",
      start_date: "9999-12-27",
      end_date_exclusive: "10000-01-03",
      timezone: "Asia/Seoul",
      summary: { total_tasks: 2, completed_tasks: 1, incomplete_tasks: 1 },
      days: [
        activityDay("9999-12-27"),
        activityDay("9999-12-28"),
        activityDay("9999-12-29"),
        activityDay("9999-12-30"),
        activityDay("9999-12-31", 1, 1),
        activityDay("10000-01-01"),
        activityDay("10000-01-02", 1),
      ],
    },
    "a period without days": {
      ...week,
      summary: { total_tasks: 0, completed_tasks: 0, incomplete_tasks: 0 },
      days: [],
    },
  };
  const { start_date: _start, ...withoutStart } = week;
  const { summary: _summary, ...withoutSummary } = week;
  const { date: _date, ...dayWithoutDate } = week.days[0];
  const malformed = {
    "an array body": [week],
    "a year period": { ...week, period: "year" },
    "an anchor with slashes": { ...week, anchor: "2026/12/09" },
    "no start_date": withoutStart,
    "an end_date_exclusive with a time": {
      ...week,
      end_date_exclusive: "2026-12-14T00:00:00Z",
    },
    "no time zone": { ...week, timezone: null },
    "no summary": withoutSummary,
    "a negative summary count": {
      ...week,
      summary: { ...week.summary, total_tasks: -1 },
    },
    "a summary count in a string": {
      ...week,
      summary: { ...week.summary, completed_tasks: "3" },
    },
    "days that are not an array": { ...week, days: {} },
    "a day without a date": {
      ...week,
      days: [dayWithoutDate, ...week.days.slice(1)],
    },
    "a day with a fractional count": {
      ...week,
      days: [{ ...week.days[0], incomplete_tasks: 0.5 }, ...week.days.slice(1)],
    },
    "a null day": { ...week, days: [null] },
  };
  let nextBody;

  try {
    client.auth.getSession = async () => ({
      data: { session: session() },
      error: null,
    });
    globalThis.fetch = async () =>
      new Response(JSON.stringify(nextBody), {
        status: 200,
        headers: { "content-type": "application/json" },
      });

    for (const [name, body] of Object.entries(passing)) {
      nextBody = body;
      assert.deepStrictEqual(
        await api.taskActivity(body.period, body.anchor),
        body,
        `passes ${name}`,
      );
    }
    for (const [name, body] of Object.entries(malformed)) {
      nextBody = body;
      await assert.rejects(
        api.taskActivity("week", "2026-12-09"),
        (error) =>
          error instanceof ApiInvalidResponseError
          && error.status === 200
          && error.cause instanceof TypeError
          && error.cause.message.startsWith("task activity report"),
        `rejects ${name}`,
      );
    }
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("task reads take an uppercase UUID and a date-only updated_at and refuse others", async () => {
  const { vite, client, api, ApiInvalidResponseError } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const uppercaseId = "ABCDEF01-2345-4678-89AB-CDEF01234567";
  let nextBody;

  try {
    client.auth.getSession = async () => ({
      data: { session: session() },
      error: null,
    });
    globalThis.fetch = async () =>
      new Response(JSON.stringify(nextBody), {
        status: 200,
        headers: { "content-type": "application/json" },
      });

    nextBody = taskResponse({ id: uppercaseId, updated_at: "2026-12-07" });
    const task = await api.task(uppercaseId);
    assert.equal(task.id, uppercaseId);
    assert.equal(task.updated_at, "2026-12-07");

    for (const [name, overrides, message] of [
      ["a numeric id", { id: 1 }, "task.id must be a UUID"],
      ["an id that is not a UUID", { id: "not-a-uuid" }, "task.id must be a UUID"],
      [
        "an updated_at that is not a time",
        { updated_at: "nope" },
        "task.updated_at must be an ISO timestamp",
      ],
      [
        "an updated_at in epoch milliseconds",
        { updated_at: Date.parse("2026-12-07T00:00:00.000Z") },
        "task.updated_at must be an ISO timestamp",
      ],
    ]) {
      nextBody = taskResponse(overrides);
      await assert.rejects(
        api.task("00000000-0000-4000-8000-000000000001"),
        (error) =>
          error instanceof ApiInvalidResponseError
          && error.cause instanceof TypeError
          && error.cause.message === message,
        `rejects ${name}`,
      );
    }
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("profile consent times take a timestamp, null or none and refuse others", async () => {
  const { vite, client, api, ApiInvalidResponseError } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const profileBody = (consent) => ({
    user: {
      id: "user-a",
      email: "me@example.com",
      timezone: "Asia/Seoul",
      locale: "ko",
      preferences_initialized: true,
      consent_required: false,
      consent_version: currentLegalVersion,
      required_consent_version: currentLegalVersion,
      ...consent,
    },
  });
  let nextBody;

  try {
    client.auth.getSession = async () => ({
      data: { session: session() },
      error: null,
    });
    globalThis.fetch = async () =>
      new Response(JSON.stringify(nextBody), {
        status: 200,
        headers: { "content-type": "application/json" },
      });

    for (const [consent, expected] of [
      [
        { consent_accepted_at: "2026-12-07T01:00:00.000Z" },
        "2026-12-07T01:00:00.000Z",
      ],
      [{ consent_accepted_at: null }, null],
      [{}, null],
    ]) {
      nextBody = profileBody(consent);
      assert.equal((await api.me()).user.consent_accepted_at, expected);
    }
    for (const value of ["nope", Date.parse("2026-12-07T01:00:00.000Z")]) {
      nextBody = profileBody({ consent_accepted_at: value });
      await assert.rejects(
        api.me(),
        (error) =>
          error instanceof ApiInvalidResponseError
          && error.cause instanceof TypeError
          && error.cause.message
            === "profile user.consent_accepted_at must be a timestamp or null",
        `rejects ${JSON.stringify(value)}`,
      );
    }
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("timer actions naming a malformed instant or timer send nothing", async () => {
  const { vite, client, api } = await apiHarness();
  const originalFetch = globalThis.fetch;
  let requests = 0;
  const running = {
    idempotencyKey: "malformed-timer-key",
    expectedTimerId: "00000000-0000-4000-8000-000000000099",
    baseRevision: 1,
    effectiveAt: "2026-07-30T00:00:15.000Z",
    effectiveElapsedSeconds: 15,
  };

  try {
    client.auth.getSession = async () => ({
      data: { session: session() },
      error: null,
    });
    globalThis.fetch = async () => {
      requests += 1;
      return new Response(JSON.stringify(timerSnapshot()), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    await assert.rejects(
      async () =>
        api.timerAction("start", "00000000-0000-4000-8000-000000000001", {
          ...running,
          expectedTimerId: null,
          baseRevision: 0,
          effectiveAt: "nope",
          effectiveElapsedSeconds: 0,
        }),
      RangeError,
    );
    for (const action of ["pause", "resume", "stop"]) {
      await assert.rejects(
        async () =>
          api.timerAction(action, undefined, { ...running, effectiveAt: "nope" }),
        RangeError,
        `${action} refuses an effectiveAt that is not a time`,
      );
      await assert.rejects(
        async () =>
          api.timerAction(action, undefined, {
            ...running,
            expectedTimerId: "nope",
          }),
        RangeError,
        `${action} refuses an expectedTimerId that is not a UUID`,
      );
    }
    assert.equal(requests, 0);
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});
