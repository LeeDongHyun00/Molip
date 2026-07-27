import {
  ApiError,
  createRequestContext,
  jsonResponse,
  requireAllowedOrigin,
} from "../_shared/http.ts";
import {
  dateValue,
  idempotencyKey,
  localTimeValue,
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
