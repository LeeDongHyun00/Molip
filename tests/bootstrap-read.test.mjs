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
  const client = supabaseModule.getSupabaseClient();
  client.auth.getSession = async () => ({
    data: {
      session: {
        access_token: "access-token",
        refresh_token: "refresh-token",
        user: { id: "user-a" },
      },
    },
    error: null,
  });
  const apiModule = await vite.ssrLoadModule("/src/api.ts");
  return { vite, client, ...apiModule };
}

function task(overrides = {}) {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    project_id: null,
    roadmap_stage_id: null,
    roadmap_position: null,
    title: "Task",
    notes: "",
    estimate_minutes: 25,
    priority: 0,
    due_at: null,
    scheduled_date: "2030-05-10",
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
    version: 1,
    updated_at: "2030-05-10T00:00:00.000Z",
    tracked_seconds: 0,
    ...overrides,
  };
}

function bootstrapBody(overrides = {}) {
  return {
    date: "2030-05-10",
    timezone: "Asia/Seoul",
    projects: [{ id: "22222222-2222-4222-8222-222222222222", name: "P", color: null }],
    timer: {
      timer: null,
      server_now: "2030-05-10T00:00:00.000Z",
      elapsed_seconds: 0,
      revision: 3,
      updated_at: "2030-05-10T00:00:00.000Z",
    },
    tasks: {
      tasks: [task()],
      has_more: false,
      next_cursor: null,
      next_offset: null,
    },
    days: [
      { date: "2030-05-09", tasks: [] },
      { date: "2030-05-10", tasks: [task()] },
      { date: "2030-05-11", tasks: [] },
    ],
    ...overrides,
  };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

test("one bootstrap request carries the date and the task filters", async () => {
  const { vite, api } = await apiHarness();
  const originalFetch = globalThis.fetch;
  const calls = [];
  try {
    globalThis.fetch = async (url) => {
      calls.push(String(url));
      return jsonResponse(bootstrapBody());
    };

    const result = await api.bootstrap("2030-05-10", { today: true });

    assert.equal(calls.length, 1, "the first screen must cost one request");
    const url = new URL(calls[0]);
    assert.equal(url.pathname, "/functions/v1/api/api/v1/bootstrap");
    assert.equal(url.searchParams.get("date"), "2030-05-10");
    assert.equal(url.searchParams.get("today"), "true");
    assert.equal(result.timezone, "Asia/Seoul");
    assert.equal(result.projects[0].name, "P");
    assert.equal(result.timer.revision, 3);
    assert.equal(result.tasks.tasks[0].id, task().id);
    assert.deepEqual(
      result.days.map(({ date }) => date),
      ["2030-05-09", "2030-05-10", "2030-05-11"],
    );
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("a malformed bootstrap payload never reaches the screen", async () => {
  const { vite, api, ApiInvalidResponseError } = await apiHarness();
  const originalFetch = globalThis.fetch;
  try {
    for (
      const body of [
        bootstrapBody({ days: [{ date: "2030-05-10", tasks: [] }] }),
        bootstrapBody({ timezone: "" }),
        bootstrapBody({ projects: [{ id: "not-a-uuid", name: "P", color: null }] }),
        bootstrapBody({ timer: { revision: -1 } }),
      ]
    ) {
      globalThis.fetch = async () => jsonResponse(body);
      await assert.rejects(
        () => api.bootstrap("2030-05-10"),
        ApiInvalidResponseError,
      );
    }
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("an older deployment without the route is reported as a missing endpoint", async () => {
  const { vite, api, isMissingEndpointError } = await apiHarness();
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () =>
      jsonResponse(
        { error: { code: "not_found", message: "Endpoint not found" } },
        404,
      );

    const error = await api.bootstrap("2030-05-10").catch((reason) => reason);
    assert.equal(
      isMissingEndpointError(error),
      true,
      "the client must be able to fall back to the individual reads",
    );
    assert.equal(isMissingEndpointError(new Error("offline")), false);
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test("the dashboard prefers one bootstrap read and keeps a fallback path", async () => {
  const app = await readFile(
    new URL("../src/App.tsx", import.meta.url),
    "utf8",
  );

  assert.match(
    app,
    /bootstrap = prefetchedBootstrap \?\? await api\.bootstrap\(\s*today,\s*apiFilters\(nextFilters\),/,
  );
  // Sign-in may start the read before /auth/me answers, but the result is
  // reused only for the confirmed date, a failed speculative read is retried,
  // and it can never open the consent gate by itself.
  assert.match(app, /if \(prefetched\?\.today === today\) \{/);
  assert.match(
    app,
    /prefetchedBootstrap = await prefetched\.response;\s*\} catch \{/,
  );
  assert.match(
    app,
    /response: api\.bootstrap\(guessedToday, apiFilters\(initialFilters\), \{\s*expectedOwnerId: ownerId,\s*reportConsentRequired: false,/,
  );
  // A missing route falls back; any other failure still surfaces to the user.
  assert.match(
    app,
    /if \(!isMissingEndpointError\(nextError\)\) bootstrapFailure = nextError;/,
  );
  assert.match(
    app,
    /if \(bootstrap && !bootstrap\.tasks\.has_more\) \{[\s\S]*?value: \{ projects: bootstrap\.projects \}[\s\S]*?value: bootstrap\.tasks[\s\S]*?value: bootstrap\.timer/,
  );
  assert.match(
    app,
    /\} else \{\s*bootstrap = null;\s*\[projectResult, taskResult, timerResult\] = await Promise\.allSettled\(\[\s*api\.projects/,
  );

  // The three-day plan window is seeded once instead of refetched on paint.
  assert.match(
    app,
    /seededDayPlansRef\.current = \{[\s\S]*?responses: bootstrap\.days/,
  );
  assert.match(
    app,
    /const seeded = seededDayPlansRef\.current;\s*seededDayPlansRef\.current = null;/,
  );
  assert.match(
    app,
    /seeded\.ownerId === ownerId[\s\S]*?seeded\.baseDate === baseDate[\s\S]*?seeded\.generation === taskDataGeneration\.current/,
  );
});
