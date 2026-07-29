import {
  ApiError,
  createRequestContext,
  jsonResponse,
  requireAllowedOrigin,
} from "../_shared/http.ts";
import {
  controlledDatabaseDetails,
  controlledDatabaseMessage,
} from "../_shared/database.ts";
import {
  dateValue,
  drainRequestBody,
  idempotencyKey,
  localTimeValue,
  MAX_JSON_BODY_BYTES,
  readJsonObject,
  timestampValue,
  timezoneValue,
  uuidValue,
} from "../_shared/validation.ts";

function assert(
  condition: unknown,
  message = "assertion failed",
): asserts condition {
  if (!condition) throw new Error(message);
}

function assertApiError(
  callback: () => unknown,
  status: number,
  code?: string,
): void {
  try {
    callback();
  } catch (error) {
    assert(error instanceof ApiError, "expected ApiError");
    assert(
      error.status === status,
      `expected status ${status}, got ${error.status}`,
    );
    if (code) {
      assert(error.code === code, `expected code ${code}, got ${error.code}`);
    }
    return;
  }
  throw new Error("expected callback to throw");
}

Deno.test("UUID, date, timestamp, and timezone validation accepts contract values", () => {
  assert(
    uuidValue("00000000-0000-0000-0000-000000000000", "id") ===
      "00000000-0000-0000-0000-000000000000",
  );
  assert(dateValue("2028-02-29", "date") === "2028-02-29");
  assert(localTimeValue("09:05", "start_time") === "09:05");
  assert(localTimeValue(null, "start_time") === null);
  assert(
    timestampValue("2026-07-26T12:34:56.123Z", "due_at") ===
      "2026-07-26T12:34:56.123Z",
  );
  assert(timezoneValue("Asia/Seoul") === "Asia/Seoul");
});

Deno.test("calendar and timestamp validation rejects invalid or timezone-less input", () => {
  assertApiError(
    () => dateValue("2026-02-29", "date"),
    422,
    "validation_error",
  );
  assertApiError(
    () => timestampValue("2026-07-26T12:34:56", "due_at"),
    422,
    "validation_error",
  );
  assertApiError(
    () => timestampValue("2026-02-29T12:34:56Z", "due_at"),
    422,
    "validation_error",
  );
  assertApiError(
    () => timestampValue("2026-07-26T24:00:00Z", "due_at"),
    422,
    "validation_error",
  );
  for (const value of ["9:05", "24:00", "09:60", "09:05:00"]) {
    assertApiError(
      () => localTimeValue(value, "start_time"),
      422,
      "validation_error",
    );
  }
});

Deno.test("idempotency key is required and constrained", () => {
  assertApiError(
    () => idempotencyKey(new Request("http://localhost")),
    400,
    "idempotency_key_required",
  );
  const request = new Request("http://localhost", {
    headers: { "idempotency-key": "request-123" },
  });
  assert(idempotencyKey(request) === "request-123");
});

Deno.test("JSON reader rejects a non-object request body", async () => {
  const request = new Request("http://localhost", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "[]",
  });
  try {
    await readJsonObject(request);
  } catch (error) {
    assert(error instanceof ApiError);
    assert(error.status === 422);
    return;
  }
  throw new Error("expected JSON reader to reject an array");
});

Deno.test("request body drain consumes the stream without canceling it", async () => {
  const chunks = [
    new TextEncoder().encode("first"),
    new TextEncoder().encode("second"),
  ];
  let pullCount = 0;
  let canceled = false;
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        const chunk = chunks[pullCount];
        pullCount += 1;
        if (chunk) controller.enqueue(chunk);
        else controller.close();
      },
      cancel() {
        canceled = true;
      },
    },
    { highWaterMark: 0 },
  );
  const request = new Request("http://localhost", {
    method: "POST",
    body,
  });

  await drainRequestBody(request);

  assert(pullCount === chunks.length + 1);
  assert(!canceled);
  assert(request.bodyUsed);
});

async function assertRejectedBodyIsDrained(
  chunks: Uint8Array[],
  headers: HeadersInit,
  expectedStatus: number,
  expectedCode: string,
): Promise<void> {
  let pullCount = 0;
  let canceled = false;
  let finishCancellation: (() => void) | undefined;
  const cancellationFinished = new Promise<void>((resolve) => {
    finishCancellation = resolve;
  });
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        const chunk = chunks[pullCount];
        pullCount += 1;
        if (chunk) controller.enqueue(chunk);
        else controller.close();
      },
      cancel() {
        canceled = true;
        return cancellationFinished;
      },
    },
    { highWaterMark: 0 },
  );
  const request = new Request("http://localhost", {
    method: "POST",
    headers,
    body,
  });

  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  try {
    const outcome = await Promise.race([
      readJsonObject(request).then(
        () => ({ type: "resolved" as const }),
        (error: unknown) => ({ type: "rejected" as const, error }),
      ),
      new Promise<{ type: "timed_out" }>((resolve) => {
        timeoutId = setTimeout(() => resolve({ type: "timed_out" }), 100);
      }),
    ]);

    assert(
      outcome.type === "rejected",
      "oversized request must reject without waiting for transport cancellation",
    );
    assert(outcome.error instanceof ApiError);
    assert(outcome.error.status === expectedStatus);
    assert(outcome.error.code === expectedCode);
    assert(
      !canceled,
      "oversized request handling must not cancel the upstream transport",
    );
    assert(
      pullCount === chunks.length + 1,
      "the reader must drain the remaining chunks without retaining them",
    );
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
    finishCancellation?.();
    await body.cancel();
  }
}

Deno.test("JSON reader drains a streamed oversized body", async () => {
  await assertRejectedBodyIsDrained(
    [
      new Uint8Array(MAX_JSON_BODY_BYTES),
      new Uint8Array([0]),
      new Uint8Array([0]),
    ],
    { "content-type": "application/json" },
    413,
    "payload_too_large",
  );
});

Deno.test("JSON reader drains a declared oversized body", async () => {
  await assertRejectedBodyIsDrained(
    [new TextEncoder().encode("{}")],
    {
      "content-type": "application/json",
      "content-length": String(MAX_JSON_BODY_BYTES + 1),
    },
    413,
    "payload_too_large",
  );
});

Deno.test("JSON reader drains an unsupported media type body", async () => {
  await assertRejectedBodyIsDrained(
    [new TextEncoder().encode("{}")],
    { "content-type": "text/plain" },
    415,
    "unsupported_media_type",
  );
});

Deno.test("database messages are public only with an explicit MOLIP prefix", () => {
  assert(
    controlledDatabaseMessage(
      "MOLIP_CONFLICT: Task version is stale",
      "fallback",
    ) === "Task version is stale",
  );
  assert(
    controlledDatabaseMessage(
      'duplicate key value violates unique constraint "secret_internal_key"',
      "Request conflicts with current state",
    ) === "Request conflicts with current state",
  );
  assert(
    controlledDatabaseMessage(
      "MOLIP_VALIDATION: update public.tasks",
      "Request data is invalid",
    ) === "Request data is invalid",
  );
});

Deno.test("only validated canonical focus conflict details are public", () => {
  const current = {
    timer: {
      id: "11111111-1111-4111-8111-111111111111",
      task_id: "22222222-2222-4222-8222-222222222222",
      status: "paused",
      started_at: "2026-07-28T00:00:00.000Z",
      segment_started_at: null,
      accumulated_seconds: 42,
    },
    server_now: "2026-07-28T00:01:00.000Z",
    elapsed_seconds: 42,
    revision: 3,
    updated_at: "2026-07-28T00:00:42.000Z",
  };
  const details = controlledDatabaseDetails(
    "MOLIP_CONFLICT: Focus state is stale",
    JSON.stringify({ current }),
  );
  assert(details?.current.revision === 3);

  assert(
    controlledDatabaseDetails(
      "duplicate key value violates secret_internal_key",
      JSON.stringify({ current }),
    ) === undefined,
  );
  assert(
    controlledDatabaseDetails(
      "MOLIP_CONFLICT: Focus state is stale",
      JSON.stringify({ current, sql: "select * from secret" }),
    ) === undefined,
  );
  assert(
    controlledDatabaseDetails(
      "MOLIP_CONFLICT: Focus state is stale",
      JSON.stringify({
        current: {
          ...current,
          revision: -1,
        },
      }),
    ) === undefined,
  );
  assert(
    controlledDatabaseDetails(
      "MOLIP_CONFLICT: Focus state is stale",
      JSON.stringify({
        current: {
          ...current,
          internal_sql: "select * from secret",
        },
      }),
    ) === undefined,
  );
});

Deno.test({
  name:
    "CORS uses an exact configured origin and rejects wildcard configuration",
  permissions: { env: true },
  fn() {
    const previous = Deno.env.get("ALLOWED_ORIGINS");
    try {
      Deno.env.set(
        "ALLOWED_ORIGINS",
        "https://app.example.com, https://preview.example.com",
      );
      const allowed = createRequestContext(
        new Request("https://edge.example.com", {
          headers: { origin: "https://app.example.com" },
        }),
      );
      requireAllowedOrigin(allowed);
      const response = jsonResponse(allowed, { ok: true });
      assert(
        response.headers.get("access-control-allow-origin") ===
          "https://app.example.com",
      );
      assert(
        response.headers.get("access-control-allow-credentials") === "true",
      );
      assert(response.headers.get("cache-control") === "no-store");
      assert(Boolean(response.headers.get("x-request-id")));
      assert(
        response.headers.get("access-control-expose-headers") ===
          "x-request-id, retry-after",
      );

      const disallowed = createRequestContext(
        new Request("https://edge.example.com", {
          headers: { origin: "https://other.example.com" },
        }),
      );
      assertApiError(
        () => requireAllowedOrigin(disallowed),
        403,
        "origin_not_allowed",
      );

      Deno.env.set("ALLOWED_ORIGINS", "*");
      assertApiError(
        () =>
          createRequestContext(
            new Request("https://edge.example.com", {
              headers: { origin: "https://app.example.com" },
            }),
          ),
        500,
        "configuration_error",
      );
    } finally {
      if (previous === undefined) Deno.env.delete("ALLOWED_ORIGINS");
      else Deno.env.set("ALLOWED_ORIGINS", previous);
    }
  },
});
