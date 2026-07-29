import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { createServer } from "vite";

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
      const body = String(url).endsWith("/tasks")
        ? taskResponse()
        : String(url).includes("/timers/")
          ? timerSnapshot()
          : {};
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
      return new Response(JSON.stringify({ date: "2026-07-27", tasks: [] }), {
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

test("sign up stores timezone metadata and explains email confirmation", async () => {
  const { vite, client, api } = await apiHarness();
  let credentials;

  try {
    client.auth.signUp = async (input) => {
      credentials = input;
      return {
        data: {
          user: { id: "user-id" },
          session: null,
        },
        error: null,
      };
    };

    await assert.rejects(
      api.register("me@example.com", "long-enough-password", "Asia/Seoul"),
      /확인 링크를 누른 뒤 로그인/,
    );
    assert.equal(credentials.email, "me@example.com");
    assert.equal(credentials.options.data.timezone, "Asia/Seoul");
  } finally {
    await vite.close();
  }
});

test("login and logout use Supabase Auth before profile loading", async () => {
  const { vite, client, api } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const authCalls = [];
  const activeSession = session("login-token");

  try {
    client.auth.signInWithPassword = async (input) => {
      authCalls.push(["login", input]);
      return {
        data: { user: { id: "user-id" }, session: activeSession },
        error: null,
      };
    };
    client.auth.getSession = async () => ({
      data: { session: activeSession },
      error: null,
    });
    client.auth.admin.signOut = async (accessToken, scope) => {
      authCalls.push(["revoke", accessToken, scope]);
      return { data: null, error: null };
    };
    client.auth.signOut = async (options) => {
      authCalls.push(["logout", options]);
      return { error: null };
    };
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          user: {
            id: "user-id",
            email: "me@example.com",
            timezone: "Asia/Seoul",
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );

    const response = await api.login("me@example.com", "password");
    await api.logout();

    assert.equal(response.user.timezone, "Asia/Seoul");
    assert.deepEqual(authCalls, [
      [
        "login",
        { email: "me@example.com", password: "password" },
      ],
      ["revoke", "login-token", "local"],
    ]);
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

test("login distinguishes a successful Auth session from an unreachable product API", async () => {
  const { vite, client, api } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const originalWindow = globalThis.window;

  try {
    globalThis.window = {
      location: { origin: "https://preview.example" },
    };
    const activeSession = session("login-token");
    client.auth.signInWithPassword = async () => ({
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
      api.login("me@example.com", "password"),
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

  try {
    globalThis.window = {
      location: { origin: "https://molip.example" },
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

    const result = await api.loginWithGoogle();

    assert.deepEqual(oauthInput, {
      provider: "google",
      options: { redirectTo: "https://molip.example" },
    });
    assert.equal(result.provider, "google");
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
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          user: {
            id: "user-id",
            email: "google@example.com",
            timezone: "Asia/Seoul",
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );

    const response = await api.loginWithGoogleIdToken(
      "google-id-token",
      "raw-nonce",
    );

    assert.deepEqual(idTokenInput, {
      provider: "google",
      token: "google-id-token",
      nonce: "raw-nonce",
    });
    assert.equal(response.user.email, "google@example.com");
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("Google login surfaces the Supabase OAuth error", async () => {
  const { vite, client, api } = await apiHarness();
  const originalWindow = globalThis.window;

  try {
    globalThis.window = {
      location: { origin: "https://molip.example" },
    };
    client.auth.signInWithOAuth = async () => ({
      data: { provider: "google", url: null },
      error: { message: "provider is not enabled" },
    });

    await assert.rejects(
      api.loginWithGoogle(),
      /Google로 로그인하지 못했습니다: provider is not enabled/,
    );
  } finally {
    globalThis.window = originalWindow;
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
        && error.retryAfterMs === 2_000,
    );
    await assert.rejects(
      api.projects(),
      (error) =>
        error instanceof ApiServerError
        && error.status === 503
        && error.kind === "server"
        && error.retryable === true,
    );
  } finally {
    globalThis.fetch = originalFetch;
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
