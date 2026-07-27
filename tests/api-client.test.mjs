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
      return new Response(JSON.stringify({}), {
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
  const scheduledTask = {
    id: "00000000-0000-4000-8000-000000000001",
    scheduled_date: "2026-07-27",
    due_at: null,
  };
  const dueOnlyTask = {
    id: "00000000-0000-4000-8000-000000000002",
    scheduled_date: null,
    due_at: "2026-07-26T15:30:00Z",
  };
  const otherTask = {
    id: "00000000-0000-4000-8000-000000000003",
    scheduled_date: null,
    due_at: "2026-07-27T15:30:00Z",
  };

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
