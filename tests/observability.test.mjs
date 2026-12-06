import assert from "node:assert/strict";
import test from "node:test";

import { createServer } from "vite";

process.env.VITE_SUPABASE_URL = "https://molip-test.supabase.co";
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = "test-publishable-key";

async function observabilityModule() {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });
  const module = await vite.ssrLoadModule("/src/observability.ts");
  return { vite, ...module };
}

function clientErrorEvent(overrides = {}) {
  return {
    message: "Timer snapshot is stale",
    name: "ApiError",
    stack: [
      "ApiError: Timer snapshot is stale",
      "    at applyTimerSnapshot (https://www.molip.app/assets/App-abc.js?v=3:12:345)",
      "    at https://www.molip.app/assets/index-def.js:4:56",
    ].join("\n"),
    context: { source: "focus-sync-task-refresh", extra: { attempt: 2 } },
    path: "/today",
    occurredAt: "2026-08-19T05:00:00.000Z",
    ...overrides,
  };
}

test("a Sentry DSN resolves to the envelope endpoint without the secret path", async () => {
  const { vite, parseSentryDsn } = await observabilityModule();
  try {
    const dsn = parseSentryDsn("https://abc123@o4507.ingest.us.sentry.io/98765");
    assert.equal(dsn.publicKey, "abc123");
    assert.match(
      dsn.envelopeUrl,
      /^https:\/\/o4507\.ingest\.us\.sentry\.io\/api\/98765\/envelope\/\?sentry_key=abc123&sentry_version=7&sentry_client=molip\.client/,
    );
    assert.equal(
      parseSentryDsn("https://key@sentry.example.com/prefix/42").envelopeUrl
        .startsWith("https://sentry.example.com/prefix/api/42/envelope/"),
      true,
    );
    assert.equal(parseSentryDsn(""), null);
    assert.equal(parseSentryDsn("https://sentry.example.com/42"), null);
    assert.equal(parseSentryDsn("not a url"), null);
  } finally {
    await vite.close();
  }
});

test("stack frames are parsed from V8 and Gecko formats without query strings", async () => {
  const { vite, parseStackFrames } = await observabilityModule();
  try {
    const v8 = parseStackFrames(clientErrorEvent().stack);
    assert.deepEqual(v8, [
      {
        filename: "https://www.molip.app/assets/App-abc.js",
        function: "applyTimerSnapshot",
        lineno: 12,
        colno: 345,
      },
      {
        filename: "https://www.molip.app/assets/index-def.js",
        lineno: 4,
        colno: 56,
      },
    ]);

    const gecko = parseStackFrames(
      "startTimer@https://www.molip.app/assets/App.js:7:8\n@https://www.molip.app/assets/index.js:1:2",
    );
    assert.equal(gecko.length, 2);
    assert.equal(gecko[0].function, "startTimer");
    assert.equal(gecko[1].function, undefined);
    assert.deepEqual(parseStackFrames(undefined), []);
  } finally {
    await vite.close();
  }
});

test("reports keep only primitive context and never include query strings", async () => {
  const { vite, buildErrorReport } = await observabilityModule();
  try {
    const report = buildErrorReport(
      clientErrorEvent({
        path: "/today?secret=1",
        context: {
          source: "react-error-boundary",
          componentStack: "\n    at TaskList\n    at App",
          extra: {
            attempt: 2,
            taskId: "11111111-1111-4111-8111-111111111111",
            task: { title: "PRIVATE_TASK_TITLE" },
            long: "word ".repeat(100),
            missing: null,
          },
        },
      }),
      { release: "abc123", environment: "production", eventId: "e".repeat(32) },
    );
    assert.equal(report.event_id, "e".repeat(32));
    assert.equal(report.release, "abc123");
    assert.equal(report.exception.values[0].type, "ApiError");
    assert.equal(report.exception.values[0].value, "Timer snapshot is stale");
    assert.equal(report.exception.values[0].stacktrace.frames.length, 2);
    assert.equal(report.tags.source, "react-error-boundary");
    assert.equal(report.tags.path, "/today");
    assert.equal(report.extra.attempt, 2);
    assert.equal(report.extra.task, "[object]");
    assert.equal(report.extra.long.length, 200);
    assert.equal(report.extra.taskId, "[id]");
    assert.equal(report.extra.missing, null);
    assert.equal(report.extra.component_stack.includes("TaskList"), true);
    assert.equal(JSON.stringify(report).includes("PRIVATE_TASK_TITLE"), false);
    assert.equal(JSON.stringify(report).includes("secret=1"), false);
  } finally {
    await vite.close();
  }
});

test("the transport ships a Sentry envelope, dedupes repeats, and caps volume", async () => {
  const { vite, createErrorTransport } = await observabilityModule();
  try {
    const requests = [];
    let nowMs = 1_000;
    const transport = createErrorTransport({
      sentryDsn: "https://abc123@o1.ingest.sentry.io/7",
      fetch: async (url, init) => {
        requests.push({ url: String(url), init });
        return new Response(null, { status: 200 });
      },
      now: () => nowMs,
      randomId: () => "f".repeat(32),
      maxReportsPerSession: 2,
      dedupeWindowMs: 10_000,
      release: "rel-1",
      environment: "test",
    });

    assert.equal(transport.enabled, true);
    assert.equal(transport.send(clientErrorEvent()), true);
    assert.equal(requests.length, 1);
    assert.equal(
      requests[0].url.startsWith("https://o1.ingest.sentry.io/api/7/envelope/"),
      true,
    );
    assert.equal(requests[0].init.method, "POST");
    assert.equal(requests[0].init.keepalive, true);
    assert.equal(requests[0].init.credentials, "omit");
    assert.equal(
      requests[0].init.headers["content-type"],
      "text/plain;charset=UTF-8",
    );
    const lines = requests[0].init.body.trimEnd().split("\n");
    assert.equal(lines.length, 3);
    assert.equal(JSON.parse(lines[0]).event_id, "f".repeat(32));
    assert.equal(JSON.parse(lines[0]).sent_at, "1970-01-01T00:00:01.000Z");
    assert.equal(JSON.parse(lines[1]).type, "event");
    const event = JSON.parse(lines[2]);
    assert.equal(event.release, "rel-1");
    assert.equal(event.environment, "test");
    assert.equal(event.exception.values[0].type, "ApiError");

    // Same error again inside the dedupe window is dropped.
    assert.equal(transport.send(clientErrorEvent()), false);
    assert.equal(requests.length, 1);

    // A different error still ships; the session cap then closes the sink.
    nowMs += 1;
    assert.equal(
      transport.send(clientErrorEvent({ message: "Another failure" })),
      true,
    );
    nowMs += 20_000;
    assert.equal(
      transport.send(clientErrorEvent({ message: "Third failure" })),
      false,
    );
    assert.equal(requests.length, 2);
  } finally {
    await vite.close();
  }
});

test("a generic endpoint receives the JSON report and a missing sink is a no-op", async () => {
  const { vite, createErrorTransport } = await observabilityModule();
  try {
    const requests = [];
    const transport = createErrorTransport({
      endpoint: "https://errors.example.com/ingest",
      fetch: async (url, init) => {
        requests.push({ url: String(url), init });
        throw new Error("network down");
      },
    });
    assert.equal(transport.send(clientErrorEvent()), true);
    assert.equal(requests[0].url, "https://errors.example.com/ingest");
    const report = JSON.parse(requests[0].init.body);
    assert.equal(report.platform, "javascript");
    assert.equal(report.tags.source, "focus-sync-task-refresh");

    const disabled = createErrorTransport({ fetch: async () => new Response() });
    assert.equal(disabled.enabled, false);
    assert.equal(disabled.send(clientErrorEvent()), false);
  } finally {
    await vite.close();
  }
});

test("reportClientError hands every event to the configured sink", async () => {
  const {
    vite,
    configureErrorReporting,
    reportClientError,
  } = await observabilityModule();
  const originalConsoleError = console.error;
  const originalWindow = globalThis.window;
  const originalCustomEvent = globalThis.CustomEvent;
  const dispatched = [];
  console.error = () => {};
  globalThis.window = {
    location: {
      origin: "https://www.molip.app",
      pathname: "/today",
    },
    dispatchEvent: (event) => {
      dispatched.push(event);
      return true;
    },
  };
  globalThis.CustomEvent = class CustomEvent {
    constructor(type, init) {
      this.type = type;
      this.detail = init?.detail;
    }
  };
  try {
    const received = [];
    configureErrorReporting({
      enabled: true,
      send: (event) => {
        received.push(event);
        return true;
      },
    });
    const event = reportClientError(new RangeError("bad range"), {
      source: "unit-test",
      extra: { attempt: 1 },
    });
    assert.equal(event.name, "RangeError");
    assert.equal(event.path, "/today");
    assert.equal(received.length, 1);
    assert.equal(received[0].message, "bad range");
    assert.equal(dispatched.length, 1);
    assert.equal(dispatched[0].type, "molip:client-error");

    configureErrorReporting({
      enabled: true,
      send: () => {
        throw new Error("sink exploded");
      },
    });
    assert.doesNotThrow(() =>
      reportClientError("string reason", { source: "unit-test" })
    );
  } finally {
    configureErrorReporting(null);
    console.error = originalConsoleError;
    globalThis.window = originalWindow;
    globalThis.CustomEvent = originalCustomEvent;
    await vite.close();
  }
});

test("reports mask emails, identifiers, tokens, and JSON values in free text", async () => {
  const { vite, buildErrorReport, redactSensitiveText } = await observabilityModule();
  try {
    const report = buildErrorReport(
      clientErrorEvent({
        message:
          'Request failed for jane@example.com: {"title":"PRIVATE_TASK_TITLE"} '
          + "task 11111111-1111-4111-8111-111111111111 "
          + "token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln phone 01012345678",
        path: "/tasks/22222222-2222-4222-8222-222222222222",
        context: { source: "api", extra: { detail: "owner jane@example.com" } },
      }),
      { environment: "production", eventId: "e".repeat(32) },
    );
    const serialized = JSON.stringify(report);
    for (const secret of [
      "jane@example.com",
      "PRIVATE_TASK_TITLE",
      "11111111-1111",
      "22222222-2222",
      "eyJhbGci",
      "01012345678",
    ]) {
      assert.equal(serialized.includes(secret), false, `${secret} leaked`);
    }
    assert.equal(report.tags.path, "/tasks/[id]");
    assert.equal(report.extra.detail, "owner [email]");
    // V8 property names use single quotes and stay readable for debugging.
    assert.equal(
      redactSensitiveText("Cannot read properties of undefined (reading 'title')"),
      "Cannot read properties of undefined (reading 'title')",
    );
  } finally {
    await vite.close();
  }
});
