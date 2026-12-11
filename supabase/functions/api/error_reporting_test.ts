import {
  buildServerEvent,
  createServerErrorReporter,
  normalizeRoute,
  parseSentryDsn,
  parseServerStack,
  redactText,
  type ServerErrorDetails,
  type ServerErrorReporter,
  useServerErrorReporter,
} from "../_shared/error-reporting.ts";
import {
  ApiError,
  errorResponse,
  type RequestContext,
} from "../_shared/http.ts";

function assert(value: unknown, message = "Assertion failed"): asserts value {
  if (!value) throw new Error(message);
}

function assertEquals(
  actual: unknown,
  expected: unknown,
  message?: string,
): void {
  const left = JSON.stringify(actual);
  const right = JSON.stringify(expected);
  if (left !== right) {
    throw new Error(message ?? `Expected ${right}, received ${left}`);
  }
}

const DSN = "https://publickey123@o1.ingest.us.sentry.io/4507";

const baseDetails: ServerErrorDetails = {
  requestId: "req-1",
  method: "patch",
  path: "/api/v1/tasks/2b1d3f6e-8f0a-4c4e-9a43-1c2d3e4f5a6b",
  status: 500,
  code: "internal_error",
  category: "TypeError",
  errorName: "TypeError",
  stack: [
    'TypeError: cannot read title of task "Call mom" for jane@example.com',
    "    at loadTask (file:///var/tmp/sb-compile-edge-runtime/functions/api/index.ts:120:9)",
    "    at async route (file:///var/tmp/sb-compile-edge-runtime/functions/api/index.ts:40:3)",
  ].join("\n"),
  durationMs: 42,
};

function recordingFetch() {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fetchStub = ((input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    return Promise.resolve(new Response(null, { status: 200 }));
  }) as typeof fetch;
  return { calls, fetchStub };
}

Deno.test("parseSentryDsn builds the envelope URL and rejects unsafe DSNs", () => {
  const target = parseSentryDsn(DSN);
  assert(target);
  assertEquals(target.publicKey, "publickey123");
  assert(
    target.envelopeUrl.startsWith(
      "https://o1.ingest.us.sentry.io/api/4507/envelope/?",
    ),
    target.envelopeUrl,
  );
  assert(target.envelopeUrl.includes("sentry_key=publickey123"));
  assertEquals(parseSentryDsn(undefined), null);
  assertEquals(parseSentryDsn(""), null);
  assertEquals(parseSentryDsn("not a url"), null);
  assertEquals(parseSentryDsn("http://key@sentry.example/1"), null);
  assertEquals(parseSentryDsn("https://sentry.example/1"), null);
  assertEquals(parseSentryDsn("https://key@sentry.example/project"), null);
});

Deno.test("redactText removes personal values and quoted user content", () => {
  const redacted = redactText(
    "user jane@example.com task 2b1d3f6e-8f0a-4c4e-9a43-1c2d3e4f5a6b " +
      "token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl " +
      'phone 01012345678 title "Call mom"',
  );
  for (
    const secret of ["jane@", "2b1d3f6e", "eyJhbGci", "01012345678", "Call mom"]
  ) {
    assert(!redacted.includes(secret), `${secret} leaked: ${redacted}`);
  }
  assert(redacted.includes("[email]"));
  assert(redacted.includes("[id]"));
});

Deno.test("normalizeRoute groups routes by shape without identifiers", () => {
  assertEquals(
    normalizeRoute("/api/v1/tasks/2b1d3f6e-8f0a-4c4e-9a43-1c2d3e4f5a6b?x=1"),
    "/api/v1/tasks/:id",
  );
  assertEquals(
    normalizeRoute("/api/v1/reports/daily"),
    "/api/v1/reports/daily",
  );
  assertEquals(normalizeRoute("/api/v1/items/12345"), "/api/v1/items/:n");
  assertEquals(
    normalizeRoute("/api/v1/x/jane@example.com"),
    "/api/v1/x/:value",
  );
});

Deno.test("normalizeRoute takes a UUID in any case and near-UUIDs as tokens", () => {
  const id = "2b1d3f6e-8f0a-4c4e-9a43-1c2d3e4f5a6b";
  for (
    const segment of [
      id.toUpperCase(),
      "2b1D3f6E-8F0a-4C4e-9A43-1c2D3e4F5a6B",
      "00000000-0000-0000-0000-000000000000",
      "ffffffff-ffff-ffff-ffff-ffffffffffff",
      "2b1d3f6e-8f0a-0c4e-0a43-1c2d3e4f5a6b",
    ]
  ) {
    const route = normalizeRoute(`/api/v1/tasks/${segment}/completion`);
    assertEquals(route, "/api/v1/tasks/:id/completion", `${segment}: ${route}`);
  }
  for (
    const segment of [
      id.slice(0, 35),
      `${id.slice(0, 35)}g`,
      `${id}0`,
      id.replaceAll("-", ""),
    ]
  ) {
    const route = normalizeRoute(`/api/v1/tasks/${segment}`);
    assertEquals(route, "/api/v1/tasks/:token", `${segment}: ${route}`);
  }
  // Inside an ApiError message, too, a UUID in any case is an id.
  const redacted = redactText(`task ${id.toUpperCase()} failed`);
  assertEquals(redacted, "task [id] failed", redacted);
});

Deno.test("parseServerStack keeps frames only, oldest first, with short names", () => {
  const frames = parseServerStack(baseDetails.stack);
  assertEquals(frames.map((frame) => frame.function), [
    "async route",
    "loadTask",
  ]);
  assertEquals(frames[1].filename, "functions/api/index.ts");
  assertEquals(frames[1].lineno, 120);
  assertEquals(frames[1].in_app, true);
  for (const frame of frames) {
    assert(!JSON.stringify(frame).includes("Call mom"));
  }
});

Deno.test("buildServerEvent never carries the raw message of an unexpected error", () => {
  const event = buildServerEvent(baseDetails, {
    eventId: "e".repeat(32),
    timestamp: "2026-12-06T00:00:00.000Z",
    environment: "production",
    release: "abc123",
  });
  const serialized = JSON.stringify(event);
  for (const secret of ["Call mom", "jane@example.com", "2b1d3f6e"]) {
    assert(!serialized.includes(secret), `${secret} leaked: ${serialized}`);
  }
  assertEquals(event.transaction, "PATCH /api/v1/tasks/:id");
  assertEquals(event.exception.values[0].value, "internal_error (TypeError)");
  assertEquals(event.tags.request_id, "req-1");
  assertEquals(event.tags.status, "500");
  assertEquals(event.release, "abc123");
  assertEquals(event.extra.duration_ms, 42);
});

Deno.test("buildServerEvent redacts a developer-written ApiError message", () => {
  const event = buildServerEvent(
    { ...baseDetails, message: "Config for owner@example.com is missing" },
    {
      eventId: "e".repeat(32),
      timestamp: "2026-12-06T00:00:00.000Z",
      environment: "production",
    },
  );
  assertEquals(
    event.exception.values[0].value,
    "internal_error: Config for [email] is missing",
  );
  assert(!("release" in event));
});

Deno.test("a reporter without a DSN stays disabled and sends nothing", () => {
  const { calls, fetchStub } = recordingFetch();
  const reporter = createServerErrorReporter({ fetch: fetchStub });
  assertEquals(reporter.enabled, false);
  assertEquals(reporter.report(baseDetails), false);
  assertEquals(calls.length, 0);
});

Deno.test("a reporter posts one Sentry envelope and hands it to waitUntil", async () => {
  const { calls, fetchStub } = recordingFetch();
  const pending: Promise<unknown>[] = [];
  const reporter = createServerErrorReporter({
    dsn: DSN,
    fetch: fetchStub,
    now: () => Date.parse("2026-12-06T00:00:00.000Z"),
    randomId: () => "f".repeat(32),
    waitUntil: (promise) => pending.push(promise),
  });
  assertEquals(reporter.report(baseDetails), true);
  await Promise.all(pending);
  assertEquals(calls.length, 1);
  assert(calls[0].url.includes("/api/4507/envelope/"));
  assertEquals(
    new Headers(calls[0].init?.headers).get("content-type"),
    "application/x-sentry-envelope",
  );
  const lines = String(calls[0].init?.body).trim().split("\n");
  assertEquals(lines.length, 3);
  assertEquals(JSON.parse(lines[0]).event_id, "f".repeat(32));
  assertEquals(JSON.parse(lines[1]).type, "event");
  assertEquals(JSON.parse(lines[2]).environment, "production");
});

Deno.test("a reporter drops duplicates and caps events per minute", () => {
  const { fetchStub } = recordingFetch();
  let clock = 0;
  const reporter = createServerErrorReporter({
    dsn: DSN,
    fetch: fetchStub,
    now: () => clock,
    maxEventsPerMinute: 2,
  });
  assertEquals(reporter.report(baseDetails), true);
  assertEquals(reporter.report(baseDetails), false, "duplicate within window");
  assertEquals(reporter.report({ ...baseDetails, code: "other_a" }), true);
  assertEquals(
    reporter.report({ ...baseDetails, code: "other_b" }),
    false,
    "capped",
  );
  clock = 61_000;
  assertEquals(reporter.report({ ...baseDetails, code: "other_b" }), true);
});

Deno.test("delivery failures never escape the reporter", async () => {
  const pending: Promise<unknown>[] = [];
  const rejecting = createServerErrorReporter({
    dsn: DSN,
    fetch: (() => Promise.reject(new Error("network down"))) as typeof fetch,
    waitUntil: (promise) => pending.push(promise),
  });
  const throwing = createServerErrorReporter({
    dsn: DSN,
    fetch: (() => {
      throw new Error("sync failure");
    }) as typeof fetch,
    waitUntil: (promise) => pending.push(promise),
  });
  assertEquals(rejecting.report(baseDetails), true);
  assertEquals(throwing.report(baseDetails), true);
  await Promise.all(pending);
});

Deno.test("errorResponse reports unexpected errors without their message", () => {
  const reported: ServerErrorDetails[] = [];
  const reporter: ServerErrorReporter = {
    enabled: true,
    report(details) {
      reported.push(details);
      return true;
    },
  };
  const context: RequestContext = {
    requestId: "req-2",
    origin: null,
    allowedOrigin: null,
    method: "GET",
    path: "/api/v1/tasks",
  };
  const originalError = console.error;
  console.error = () => {};
  useServerErrorReporter(reporter);
  try {
    const unexpected = errorResponse(
      context,
      new TypeError("secret task title"),
    );
    assertEquals(unexpected.status, 500);
    errorResponse(
      context,
      new ApiError(503, "temporarily_unavailable", "Service is busy"),
    );
    errorResponse(
      context,
      new ApiError(404, "not_found", "Endpoint not found"),
    );
  } finally {
    useServerErrorReporter(null);
    console.error = originalError;
  }
  assertEquals(reported.length, 2, "4xx ApiErrors are not reported");
  assertEquals(reported[0].message, undefined);
  assertEquals(reported[0].errorName, "TypeError");
  assertEquals(reported[1].message, "Service is busy");
  assertEquals(reported[1].status, 503);
});
