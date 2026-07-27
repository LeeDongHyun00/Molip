import assert from "node:assert/strict";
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
  const { getSupabaseClient } = await vite.ssrLoadModule("/src/supabase.ts");
  const client = getSupabaseClient();
  const apiModule = await vite.ssrLoadModule("/src/api.ts");
  return { vite, client, ...apiModule };
}

function session(accessToken = "access-token") {
  return { access_token: accessToken };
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
      const body = String(url).endsWith("/tasks") ? taskResponse() : {};
      return new Response(JSON.stringify(body), {
        status: 201,
        headers: { "content-type": "application/json" },
      });
    };

    await api.createProject("Project");
    await api.createTask({ title: "Task" });
    await api.timerAction("start", "00000000-0000-0000-0000-000000000001");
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
        tasks: [scheduledTask, dueOnlyTask, otherTask],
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
      [scheduledTask.id, dueOnlyTask.id],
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

  try {
    client.auth.getSession = async () => ({
      data: { session: session() },
      error: null,
    });
    globalThis.fetch = async (_url, init) => {
      keys.push(new Headers(init.headers).get("idempotency-key"));
      return new Response(JSON.stringify({
        timer: null,
        server_now: "2026-07-27T00:00:00Z",
        elapsed_seconds: 0,
      }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    await api.timerAction("stop", undefined, "stable-timer-key");
    await api.timerAction("stop", undefined, "stable-timer-key");

    assert.deepEqual(keys, ["stable-timer-key", "stable-timer-key"]);
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("a 401 refreshes once and retries with the replacement access token", async () => {
  const { vite, client, api } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const authorization = [];
  let refreshes = 0;

  try {
    client.auth.getSession = async () => ({
      data: { session: session("expired-token") },
      error: null,
    });
    client.auth.refreshSession = async () => {
      refreshes += 1;
      return {
        data: { session: session("fresh-token"), user: null },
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

  try {
    client.auth.getSession = async () => ({
      data: { session: session("expired-token") },
      error: null,
    });
    client.auth.refreshSession = async () => {
      refreshes += 1;
      return {
        data: { session: session("still-rejected-token"), user: null },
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
    client.auth.signOut = async () => {
      authCalls.push(["logout"]);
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
      ["logout"],
    ]);
  } finally {
    globalThis.fetch = originalFetch;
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

test("concurrent 401 responses share one token refresh flight", async () => {
  const { vite, client, api } = await apiHarness();
  const originalFetch = globalThis.fetch;
  let refreshes = 0;
  let expiredRequests = 0;
  let freshRequests = 0;

  try {
    client.auth.getSession = async () => ({
      data: { session: session("expired-concurrent-token") },
      error: null,
    });
    client.auth.refreshSession = async () => {
      refreshes += 1;
      await new Promise((resolve) => setTimeout(resolve, 10));
      return {
        data: { session: session("fresh-concurrent-token"), user: null },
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
        : taskResponse({ version: undefined });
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
        end_time: "10:15",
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
      start_time: "09:30",
      end_time: null,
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
      start_time: "09:30",
      end_time: null,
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
