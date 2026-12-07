import {
  ApiError,
  createRequestContext,
  errorResponse,
  jsonResponse,
  logSlowRequest,
  redactedStackFrames,
  requireAllowedOrigin,
} from "../_shared/http.ts";
import {
  controlledDatabaseDetails,
  controlledDatabaseMessage,
} from "../_shared/database.ts";
import { databaseError } from "../_shared/database-error.ts";
import {
  hasGoogleOnlyProvider,
  requireGoogleOnlyAuthProvider,
} from "../_shared/auth-provider.ts";
import {
  dateValue,
  drainRequestBody,
  idempotencyKey,
  type JsonObject,
  localeValue,
  localTimeValue,
  MAX_JSON_BODY_BYTES,
  MAX_REJECTED_BODY_DRAIN_BYTES,
  readBoundedRequestBody,
  readJsonObject,
  timestampValue,
  timezoneValue,
  uuidValue,
} from "../_shared/validation.ts";
import {
  gptRoadmapImportKey,
  parseGptRoadmapImport,
  parseGptRoadmapImportResponse,
} from "./gpt-roadmap.ts";
import {
  approvalRedirect,
  authorizationIdResponse,
  denialRedirect,
  executeOAuthTokenGrant,
  mapOAuthAccessDatabaseError,
  mapOAuthTokenDatabaseError,
  normalizeOAuthTokenError,
  OAuthError,
  opaqueAccessToken,
  parseOAuthAuthorizationDetails,
  parseOAuthAuthorizationRequest,
  parseOAuthTokenRequest,
  parseOAuthTokenResponse,
  TOKEN_FORM_MAX_BYTES,
} from "./oauth-broker.ts";
import {
  parseOAuthGrantRevocationResponse,
  requireEmptyOAuthGrantRevokeBody,
} from "./oauth-grant-revoke.ts";
import {
  base64UrlDecode,
  base64UrlEncode,
  createVapidSigner,
  encryptPushMessage,
  isAllowedPushEndpoint,
  MAX_PUSH_PLAINTEXT_BYTES,
  pushOutcome,
  PushSubscriptionKeyError,
  sendPushMessage,
  VAPID_TOKEN_TTL_SECONDS,
  VapidKeyError,
} from "../_shared/web-push.ts";
import {
  PUSH_MESSAGE_KEYS,
  pushMessages,
  reminderNotification,
} from "../_shared/push-copy.ts";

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

function assertOAuthError(
  error: unknown,
  status: number,
  code: string,
): asserts error is OAuthError {
  assert(error instanceof OAuthError, "expected OAuthError");
  assert(
    error.status === status,
    `expected status ${status}, got ${error.status}`,
  );
  assert(
    error.errorCode === code,
    `expected code ${code}, got ${error.errorCode}`,
  );
}

async function assertOAuthRejection(
  promise: Promise<unknown>,
  status: number,
  code: string,
): Promise<void> {
  try {
    await promise;
  } catch (error) {
    assertOAuthError(error, status, code);
    return;
  }
  throw new Error("expected promise to reject");
}

function tokenRequest(
  body: URLSearchParams,
  authorization?: string,
): Request {
  return new Request("https://api.example.com/api/v1/oauth/token", {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      ...(authorization === undefined ? {} : { authorization }),
    },
    body,
  });
}

function basicClientAuthorization(
  clientId: string,
  clientSecret: string,
): string {
  return `Basic ${
    btoa(`${encodeURIComponent(clientId)}:${encodeURIComponent(clientSecret)}`)
  }`;
}

function providerClaims(
  provider: unknown,
  providers: unknown,
): Record<string, unknown> {
  return { app_metadata: { provider, providers } };
}

Deno.test("Auth provider policy accepts only a Google-only identity", () => {
  assert(hasGoogleOnlyProvider(providerClaims("google", ["google"])));

  for (
    const claims of [
      providerClaims("email", ["email"]),
      providerClaims("google", ["email"]),
      providerClaims("google", ["google", "email"]),
      providerClaims("email", ["email", "google"]),
      providerClaims("google", []),
      providerClaims("google", "google"),
      { app_metadata: { provider: "google" } },
      { app_metadata: null },
      {},
      null,
    ]
  ) {
    assert(!hasGoogleOnlyProvider(claims));
  }
});

Deno.test("Auth provider policy rejects legacy email and linked identities", () => {
  for (
    const claims of [
      providerClaims("email", ["email"]),
      providerClaims("email", ["email", "google"]),
      providerClaims("google", ["google", "email"]),
    ]
  ) {
    assertApiError(
      () => requireGoogleOnlyAuthProvider(claims),
      401,
      "authentication_provider_not_allowed",
    );
  }
});

Deno.test("Auth provider policy accepts a Google-only identity", () => {
  requireGoogleOnlyAuthProvider(providerClaims("google", ["google"]));
});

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
  assert(localeValue("ko") === "ko");
  assert(localeValue("en") === "en");
  assert(localeValue("ja") === "ja");
  assert(localeValue("zh-CN") === "zh-CN");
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
  for (const value of ["zh", "zh-cn", "fr", "", null, 1]) {
    assertApiError(
      () => localeValue(value),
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

Deno.test("GPT roadmap import parser applies canonical defaults", () => {
  const parsed = parseGptRoadmapImport({
    request_id: "gpt-request-123",
    project: { name: "  Launch Molip  " },
    stages: [{
      title: "  Prepare  ",
      tasks: [{ title: "  Publish  " }],
    }],
  });

  assert(parsed.requestId === "gpt-request-123");
  const project = parsed.payload.project as JsonObject;
  assert(project.name === "Launch Molip");
  assert(project.color === null);
  const stages = parsed.payload.stages as JsonObject[];
  assert(stages.length === 1);
  assert(stages[0].title === "Prepare");
  assert(stages[0].description === "");
  assert(stages[0].start_date === null);
  assert(stages[0].target_date === null);
  const tasks = stages[0].tasks as JsonObject[];
  assert(tasks[0].title === "Publish");
  assert(tasks[0].notes === "");
  assert(tasks[0].estimate_minutes === 0);
  assert(tasks[0].priority === 2);
  assert(tasks[0].scheduled_date === null);
});

Deno.test("GPT roadmap import parser rejects unsupported and oversized input", () => {
  const base = {
    request_id: "gpt-request-123",
    project: { name: "Launch Molip" },
    stages: [{ title: "Prepare", tasks: [{ title: "Publish" }] }],
  };
  assertApiError(
    () => parseGptRoadmapImport({ ...base, unexpected: true }),
    422,
    "validation_error",
  );
  assertApiError(
    () => parseGptRoadmapImport({ ...base, request_id: "has space" }),
    422,
    "validation_error",
  );
  assertApiError(
    () =>
      parseGptRoadmapImport({
        ...base,
        stages: [{
          title: "Prepare",
          tasks: [{ title: "Publish", unexpected: true }],
        }],
      }),
    422,
    "validation_error",
  );
  assertApiError(
    () =>
      parseGptRoadmapImport({
        ...base,
        stages: [{
          title: "Prepare",
          tasks: Array.from({ length: 26 }, (_, index) => ({
            title: `Task ${index}`,
          })),
        }],
      }),
    422,
    "validation_error",
  );
  assertApiError(
    () =>
      parseGptRoadmapImport({
        ...base,
        stages: Array.from({ length: 5 }, (_, stageIndex) => ({
          title: `Stage ${stageIndex}`,
          tasks: Array.from({ length: 25 }, (_, taskIndex) => ({
            title: `Task ${taskIndex}`,
          })),
        })),
      }),
    422,
    "validation_error",
  );
});

Deno.test("GPT roadmap import parser enforces roadmap date bounds", () => {
  assertApiError(
    () =>
      parseGptRoadmapImport({
        request_id: "gpt-request-123",
        project: { name: "Launch Molip" },
        stages: [{
          title: "Prepare",
          start_date: "2026-08-10",
          target_date: "2026-08-01",
          tasks: [{ title: "Publish" }],
        }],
      }),
    422,
    "validation_error",
  );
  assertApiError(
    () =>
      parseGptRoadmapImport({
        request_id: "gpt-request-123",
        project: { name: "Launch Molip" },
        stages: [{
          title: "Prepare",
          start_date: "2026-08-01",
          target_date: "2026-08-10",
          tasks: [{
            title: "Publish",
            scheduled_date: "2026-08-11",
          }],
        }],
      }),
    422,
    "validation_error",
  );
});

Deno.test("GPT roadmap import uses request_id as its idempotency key", () => {
  const requestId = "gpt-request-123";
  assert(
    gptRoadmapImportKey(new Request("http://localhost"), requestId) ===
      requestId,
  );
  assert(
    gptRoadmapImportKey(
      new Request("http://localhost", {
        headers: { "idempotency-key": requestId },
      }),
      requestId,
    ) === requestId,
  );
  assertApiError(
    () =>
      gptRoadmapImportKey(
        new Request("http://localhost", {
          headers: { "idempotency-key": "different-request" },
        }),
        requestId,
      ),
    422,
    "validation_error",
  );
});

Deno.test("GPT roadmap import response excludes task content and internals", () => {
  const response = parseGptRoadmapImportResponse({
    project: {
      id: "11111111-1111-4111-8111-111111111111",
      name: "Launch Molip",
      color: null,
    },
    created: { stages: 2, tasks: 8 },
  });
  assert(response.project.name === "Launch Molip");
  assert(response.created.stages === 2);
  assert(response.created.tasks === 8);
  assertApiError(
    () =>
      parseGptRoadmapImportResponse({
        ...response,
        access_token_hash: "must-not-leak",
      }),
    500,
    "internal_error",
  );
});

Deno.test("GPT roadmap import rate limits map to a retryable response", () => {
  const error = databaseError({
    code: "P0001",
    message:
      "MOLIP_RATE_LIMIT: At most 10 roadmap imports are allowed per hour",
  });
  assert(error.status === 429);
  assert(error.code === "rate_limited");
  assert(new Headers(error.headers).get("retry-after") === "3600");
});

Deno.test("OAuth authorization claim limits map without leaking identity", () => {
  const error = databaseError({
    code: "P0001",
    message:
      "MOLIP_OAUTH_AUTHORIZATION_RATE_LIMIT: Too many authorization requests",
  });
  assert(error.status === 429);
  assert(error.code === "rate_limited");
  assert(error.message === "Too many authorization requests. Try again later");
  assert(new Headers(error.headers).get("retry-after") === "600");
});

Deno.test("OAuth authorization parser accepts exact scope and optional S256 PKCE", () => {
  const url = new URL("https://api.example.com/api/v1/oauth/authorize");
  url.searchParams.set("client_id", "molip-gpt-client");
  url.searchParams.set("redirect_uri", "https://chat.openai.com/aip/callback");
  url.searchParams.set("response_type", "code");
  url.searchParams.set("state", "opaque-state");
  url.searchParams.set("scope", "roadmap.write");
  url.searchParams.set("code_challenge", "A".repeat(43));
  url.searchParams.set("code_challenge_method", "S256");

  const parsed = parseOAuthAuthorizationRequest(url);
  assert(parsed.clientId === "molip-gpt-client");
  assert(parsed.scope === "roadmap.write");
  assert(parsed.codeChallenge === "A".repeat(43));
  assert(parsed.codeChallengeMethod === "S256");

  url.searchParams.delete("code_challenge");
  url.searchParams.delete("code_challenge_method");
  const withoutPkce = parseOAuthAuthorizationRequest(url);
  assert(withoutPkce.codeChallenge === null);
  assert(withoutPkce.codeChallengeMethod === null);
});

Deno.test("OAuth authorization parser rejects redirect, scope, and PKCE confusion", () => {
  const validUrl = () => {
    const url = new URL("https://api.example.com/api/v1/oauth/authorize");
    url.searchParams.set("client_id", "molip-gpt-client");
    url.searchParams.set(
      "redirect_uri",
      "https://chat.openai.com/aip/callback",
    );
    url.searchParams.set("response_type", "code");
    url.searchParams.set("state", "opaque-state");
    url.searchParams.set("scope", "roadmap.write");
    return url;
  };

  const insecure = validUrl();
  insecure.searchParams.set("redirect_uri", "http://chat.openai.com/callback");
  assertApiError(
    () => parseOAuthAuthorizationRequest(insecure),
    422,
    "validation_error",
  );

  const wrongScope = validUrl();
  wrongScope.searchParams.set("scope", "profile roadmap.write");
  assertApiError(
    () => parseOAuthAuthorizationRequest(wrongScope),
    422,
    "validation_error",
  );

  const partialPkce = validUrl();
  partialPkce.searchParams.set("code_challenge", "A".repeat(43));
  assertApiError(
    () => parseOAuthAuthorizationRequest(partialPkce),
    422,
    "validation_error",
  );

  const duplicate = validUrl();
  duplicate.searchParams.append("client_id", "other-client");
  assertApiError(
    () => parseOAuthAuthorizationRequest(duplicate),
    422,
    "validation_error",
  );
});

Deno.test("OAuth token parser supports Basic authorization_code with PKCE", async () => {
  const clientId = "molip-gpt-client";
  const clientSecret = "client-secret-value-123456";
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: clientId,
    code: "a".repeat(32),
    redirect_uri: "https://chat.openai.com/aip/callback",
    code_verifier: "v".repeat(43),
  });
  const grant = await parseOAuthTokenRequest(
    tokenRequest(body, basicClientAuthorization(clientId, clientSecret)),
  );
  assert(grant.grantType === "authorization_code");
  assert(grant.credentials.clientId === clientId);
  assert(grant.credentials.clientSecret === clientSecret);
  assert(grant.codeVerifier === "v".repeat(43));
});

Deno.test("OAuth token parser supports client_secret_post refresh rotation", async () => {
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    client_id: "molip-gpt-client",
    client_secret: "client-secret-value-123456",
    refresh_token: "r".repeat(32),
    scope: "roadmap.write",
  });
  const grant = await parseOAuthTokenRequest(tokenRequest(body));
  assert(grant.grantType === "refresh_token");
  assert(grant.refreshToken === "r".repeat(32));
  assert(grant.scope === "roadmap.write");
});

Deno.test("OAuth token execution records a rate-limit attempt before exchange", async () => {
  const clientId = "molip-gpt-client";
  const clientSecret = "client-secret-value-123456";
  const code = "a".repeat(32);
  const redirectUri = "https://chat.openai.com/aip/callback";
  const grant = await parseOAuthTokenRequest(tokenRequest(
    new URLSearchParams({
      grant_type: "authorization_code",
      client_id: clientId,
      client_secret: clientSecret,
      code,
      redirect_uri: redirectUri,
    }),
  ));
  const calls: Array<{
    name: string;
    args: Record<string, unknown>;
  }> = [];

  const response = await executeOAuthTokenGrant(
    grant,
    (name, args) => {
      calls.push({ name, args });
      if (name === "api_oauth_record_token_attempt") {
        return Promise.resolve({ data: null, error: null });
      }
      return Promise.resolve({
        data: {
          access_token: "a".repeat(32),
          refresh_token: "r".repeat(32),
          token_type: "Bearer",
          expires_in: 3600,
          scope: "roadmap.write",
        },
        error: null,
      });
    },
  );

  assert(calls.length === 2);
  assert(calls[0].name === "api_oauth_record_token_attempt");
  assert(Object.keys(calls[0].args).length === 2);
  assert(calls[0].args.client_id === clientId);
  assert(calls[0].args.client_secret === clientSecret);
  assert(calls[1].name === "api_oauth_exchange_authorization_code");
  assert(calls[1].args.client_secret === clientSecret);
  assert(calls[1].args.code === code);
  assert(calls[1].args.redirect_uri === redirectUri);
  assert(response.access_token === "a".repeat(32));
});

Deno.test("OAuth token execution records a rate-limit attempt before refresh", async () => {
  const grant = await parseOAuthTokenRequest(tokenRequest(
    new URLSearchParams({
      grant_type: "refresh_token",
      client_id: "molip-gpt-client",
      client_secret: "client-secret-value-123456",
      refresh_token: "r".repeat(32),
      scope: "roadmap.write",
    }),
  ));
  const calls: string[] = [];

  await executeOAuthTokenGrant(grant, (name) => {
    calls.push(name);
    return Promise.resolve(
      name === "api_oauth_record_token_attempt"
        ? { data: null, error: null }
        : {
          data: {
            access_token: "a".repeat(32),
            refresh_token: "n".repeat(32),
            token_type: "Bearer",
            expires_in: 3600,
            scope: "roadmap.write",
          },
          error: null,
        },
    );
  });

  assert(calls.length === 2);
  assert(calls[0] === "api_oauth_record_token_attempt");
  assert(calls[1] === "api_oauth_refresh_access_token");
});

Deno.test("OAuth token rate limit stops issuance with a retryable 429", async () => {
  const grant = await parseOAuthTokenRequest(tokenRequest(
    new URLSearchParams({
      grant_type: "refresh_token",
      client_id: "molip-gpt-client",
      client_secret: "client-secret-value-123456",
      refresh_token: "r".repeat(32),
    }),
  ));
  const calls: string[] = [];

  try {
    await executeOAuthTokenGrant(grant, (name) => {
      calls.push(name);
      return Promise.resolve({
        data: null,
        error: {
          code: "P0001",
          message: "MOLIP_OAUTH_RATE_LIMIT: private database context",
        },
      });
    });
  } catch (error) {
    assertOAuthError(error, 429, "temporarily_unavailable");
    assert(
      new Headers(error.headers).get("retry-after") === "60",
      "rate limit must include Retry-After: 60",
    );
    assert(!error.message.includes("private database context"));
    assert(calls.length === 1);
    assert(calls[0] === "api_oauth_record_token_attempt");
    return;
  }
  throw new Error("expected token rate limit to reject issuance");
});

Deno.test("OAuth token issuance fails closed on rate-limit contract drift", async () => {
  const grant = await parseOAuthTokenRequest(tokenRequest(
    new URLSearchParams({
      grant_type: "refresh_token",
      client_id: "molip-gpt-client",
      client_secret: "client-secret-value-123456",
      refresh_token: "r".repeat(32),
    }),
  ));
  const calls: string[] = [];

  try {
    await executeOAuthTokenGrant(grant, (name) => {
      calls.push(name);
      return Promise.resolve({ data: { unexpected: true }, error: null });
    });
  } catch (error) {
    assert(error instanceof ApiError);
    assert(error.status === 500);
    assert(error.code === "internal_error");
    assert(calls.length === 1);
    assert(calls[0] === "api_oauth_record_token_attempt");
    return;
  }
  throw new Error("expected rate-limit response drift to stop token issuance");
});

Deno.test("OAuth token parser rejects mixed credentials and malformed grants", async () => {
  const mismatch = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: "different-client",
    code: "a".repeat(32),
    redirect_uri: "https://chat.openai.com/aip/callback",
  });
  await assertOAuthRejection(
    parseOAuthTokenRequest(
      tokenRequest(
        mismatch,
        basicClientAuthorization(
          "molip-gpt-client",
          "client-secret-value-123456",
        ),
      ),
    ),
    401,
    "invalid_client",
  );

  const incompatible = new URLSearchParams({
    grant_type: "refresh_token",
    client_id: "molip-gpt-client",
    client_secret: "client-secret-value-123456",
    refresh_token: "r".repeat(32),
    code: "a".repeat(32),
  });
  await assertOAuthRejection(
    parseOAuthTokenRequest(tokenRequest(incompatible)),
    400,
    "invalid_request",
  );

  const unsupported = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: "molip-gpt-client",
    client_secret: "client-secret-value-123456",
  });
  await assertOAuthRejection(
    parseOAuthTokenRequest(tokenRequest(unsupported)),
    400,
    "unsupported_grant_type",
  );
});

Deno.test("OAuth broker validates one-time response shapes and callback redirects", () => {
  const authorizationId = "11111111-1111-4111-8111-111111111111";
  assert(
    authorizationIdResponse({ authorization_id: authorizationId }) ===
      authorizationId,
  );
  const details = parseOAuthAuthorizationDetails({
    authorization_id: authorizationId,
    client: {
      id: "molip-gpt-client",
      name: "Molip Roadmap",
      uri: "https://www.molip.app",
      logo_uri: null,
    },
    user: {
      id: "22222222-2222-4222-8222-222222222222",
      email: "owner@example.com",
    },
    scope: "roadmap.write",
    redirect_uri: "https://chat.openai.com/aip/callback",
  });
  assert(details.client.name === "Molip Roadmap");

  const approved = new URL(approvalRedirect({
    redirect_uri: "https://chat.openai.com/aip/callback?source=molip",
    code: "c".repeat(32),
    state: "opaque-state",
  }, "https://chat.openai.com/aip/callback?source=molip"));
  assert(approved.searchParams.get("source") === "molip");
  assert(approved.searchParams.get("code") === "c".repeat(32));
  assert(approved.searchParams.get("state") === "opaque-state");

  const denied = new URL(denialRedirect({
    redirect_uri: "https://chat.openai.com/aip/callback",
    state: "opaque-state",
  }, "https://chat.openai.com/aip/callback"));
  assert(denied.searchParams.get("error") === "access_denied");
  assert(denied.searchParams.get("state") === "opaque-state");

  assertApiError(
    () =>
      approvalRedirect({
        redirect_uri: "https://attacker.example/callback",
        code: "c".repeat(32),
        state: "opaque-state",
      }, "https://chat.openai.com/aip/callback"),
    500,
    "internal_error",
  );
});

Deno.test("OAuth broker validates opaque tokens and maps secret-safe errors", () => {
  const accessToken = "t".repeat(32);
  assert(
    opaqueAccessToken(
      new Request("https://api.example.com/gpt/roadmaps", {
        headers: { authorization: `Bearer ${accessToken}` },
      }),
    ) === accessToken,
  );
  assertApiError(
    () => opaqueAccessToken(new Request("https://api.example.com")),
    401,
    "invalid_token",
  );

  const tokenError = mapOAuthTokenDatabaseError({
    code: "P0001",
    message: "MOLIP_OAUTH_INVALID_GRANT: private database context",
  });
  assertOAuthError(tokenError, 400, "invalid_grant");
  assert(!tokenError.message.includes("private database context"));

  const accessError = mapOAuthAccessDatabaseError({
    code: "P0001",
    message: "MOLIP_OAUTH_INVALID_TOKEN: private token hash context",
  });
  assert(accessError.status === 401);
  assert(accessError.code === "invalid_token");
  assert(!accessError.message.includes("private token hash context"));

  const unexpected = normalizeOAuthTokenError(
    new Error("PRIVATE_CLIENT_SECRET_AND_TOKEN"),
  );
  assertOAuthError(unexpected, 503, "temporarily_unavailable");
  assert(new Headers(unexpected.headers).get("retry-after") === "3");
  assert(!unexpected.message.includes("PRIVATE_CLIENT_SECRET_AND_TOKEN"));
});

Deno.test("OAuth token response is exact and includes rotated opaque tokens", () => {
  const response = parseOAuthTokenResponse({
    access_token: "a".repeat(32),
    refresh_token: "r".repeat(32),
    token_type: "Bearer",
    expires_in: 3600,
    scope: "roadmap.write",
  });
  assert(response.access_token === "a".repeat(32));
  assert(response.refresh_token === "r".repeat(32));
  assert(response.expires_in === 3600);
  assertApiError(
    () =>
      parseOAuthTokenResponse({
        ...response,
        internal_token_hash: "must-not-leak",
      }),
    500,
    "internal_error",
  );

  let replayMarkerRejected = false;
  try {
    parseOAuthTokenResponse({ error: "invalid_grant" });
  } catch (error) {
    assertOAuthError(error, 400, "invalid_grant");
    replayMarkerRejected = true;
  }
  assert(replayMarkerRejected);
  assertApiError(
    () =>
      parseOAuthTokenResponse({
        error: "invalid_grant",
        internal_grant_id: "must-not-leak",
      }),
    500,
    "internal_error",
  );
});

Deno.test("OAuth all-grant revocation requires an empty body and exact response", async () => {
  await requireEmptyOAuthGrantRevokeBody(
    new Request("https://api.example.com/api/v1/oauth/grants/revoke", {
      method: "POST",
    }),
  );
  await requireEmptyOAuthGrantRevokeBody(
    new Request("https://api.example.com/api/v1/oauth/grants/revoke", {
      method: "POST",
      body: new Uint8Array(),
    }),
  );

  const nonEmpty = new Request(
    "https://api.example.com/api/v1/oauth/grants/revoke",
    { method: "POST", body: "{}" },
  );
  let rejection: unknown;
  try {
    await requireEmptyOAuthGrantRevokeBody(nonEmpty);
  } catch (error) {
    rejection = error;
  }
  assert(rejection instanceof ApiError);
  assert(rejection.status === 422);
  assert(rejection.code === "validation_error");
  assert(nonEmpty.bodyUsed, "a rejected request body must be fully drained");

  assert(
    parseOAuthGrantRevocationResponse({ disconnected: true }).disconnected ===
      true,
  );
  for (
    const malformed of [
      { disconnected: false },
      { disconnected: true, unexpected: true },
      null,
    ]
  ) {
    assertApiError(
      () => parseOAuthGrantRevocationResponse(malformed),
      500,
      "internal_error",
    );
  }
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

Deno.test("bounded request body reading abandons excess data without awaiting transport cancellation", async () => {
  const chunks = [new Uint8Array(8), new Uint8Array(5)];
  let pullCount = 0;
  let cancellationStarted = false;
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        const chunk = chunks[pullCount];
        pullCount += 1;
        if (chunk) controller.enqueue(chunk);
        else controller.close();
      },
      cancel() {
        cancellationStarted = true;
        return new Promise<void>(() => {});
      },
    },
    { highWaterMark: 0 },
  );
  const request = new Request("http://localhost", { method: "POST", body });

  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const outcome = await Promise.race([
    readBoundedRequestBody(request, { maxBytes: 8, maxDrainBytes: 4 }),
    new Promise<"timed_out">((resolve) => {
      timeoutId = setTimeout(() => resolve("timed_out"), 500);
    }),
  ]).finally(() => {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
  });

  assert(outcome !== "timed_out", "body limit must reject promptly");
  assert(outcome.oversized);
  assert(outcome.failure === "drain_limit");
  assert(outcome.byteLength === 13);
  assert(pullCount === 2);
  assert(cancellationStarted);
  assert(request.bodyUsed);
});

Deno.test("bounded request body accepts content exactly at its documented limit", async () => {
  const body = new Uint8Array(8);
  const request = new Request("http://localhost", { method: "POST", body });
  const outcome = await readBoundedRequestBody(request, {
    maxBytes: 8,
    maxDrainBytes: 0,
  });

  assert(outcome.complete);
  assert(!outcome.oversized);
  assert(outcome.failure === null);
  assert(outcome.byteLength === 8);
});

Deno.test("bounded request body reading applies an absolute slow-body deadline", async () => {
  let cancellationStarted = false;
  const body = new ReadableStream<Uint8Array>({
    pull() {
      return new Promise<void>(() => {});
    },
    cancel() {
      cancellationStarted = true;
    },
  });
  const request = new Request("http://localhost", { method: "POST", body });

  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const outcome = await Promise.race([
    readBoundedRequestBody(request, { maxBytes: 8, timeoutMs: 10 }),
    new Promise<"timed_out">((resolve) => {
      timeoutId = setTimeout(() => resolve("timed_out"), 500);
    }),
  ]).finally(() => {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
  });

  assert(outcome !== "timed_out", "slow body deadline must reject promptly");
  assert(outcome.failure === "timeout");
  assert(!outcome.complete);
  assert(cancellationStarted);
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

Deno.test("JSON reader caps rejected-body draining", async () => {
  const chunks = [
    new Uint8Array(MAX_JSON_BODY_BYTES),
    new Uint8Array(MAX_REJECTED_BODY_DRAIN_BYTES + 1),
  ];
  let pullCount = 0;
  let cancellationStarted = false;
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        const chunk = chunks[pullCount];
        pullCount += 1;
        if (chunk) controller.enqueue(chunk);
        else controller.close();
      },
      cancel() {
        cancellationStarted = true;
        return new Promise<void>(() => {});
      },
    },
    { highWaterMark: 0 },
  );
  const request = new Request("http://localhost", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
  });

  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const outcome = await Promise.race([
    readJsonObject(request).then(
      () => ({ type: "resolved" as const }),
      (error: unknown) => ({ type: "rejected" as const, error }),
    ),
    new Promise<{ type: "timed_out" }>((resolve) => {
      timeoutId = setTimeout(() => resolve({ type: "timed_out" }), 500);
    }),
  ]).finally(() => {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
  });

  assert(outcome.type === "rejected");
  assert(outcome.error instanceof ApiError);
  assert(outcome.error.status === 413);
  assert(outcome.error.code === "payload_too_large");
  assert(pullCount === 2);
  assert(cancellationStarted);
  assert(request.bodyUsed);
});

Deno.test("OAuth token reader caps rejected-body draining", async () => {
  const chunks = [
    new Uint8Array(TOKEN_FORM_MAX_BYTES),
    new Uint8Array(TOKEN_FORM_MAX_BYTES + 1),
  ];
  let pullCount = 0;
  let cancellationStarted = false;
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        const chunk = chunks[pullCount];
        pullCount += 1;
        if (chunk) controller.enqueue(chunk);
        else controller.close();
      },
      cancel() {
        cancellationStarted = true;
        return new Promise<void>(() => {});
      },
    },
    { highWaterMark: 0 },
  );
  const request = new Request("https://api.example.com/api/v1/oauth/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });

  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const outcome = await Promise.race([
    parseOAuthTokenRequest(request).then(
      () => ({ type: "resolved" as const }),
      (error: unknown) => ({ type: "rejected" as const, error }),
    ),
    new Promise<{ type: "timed_out" }>((resolve) => {
      timeoutId = setTimeout(() => resolve({ type: "timed_out" }), 500);
    }),
  ]).finally(() => {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
  });

  assert(outcome.type === "rejected");
  assertOAuthError(outcome.error, 400, "invalid_request");
  assert(pullCount === 2);
  assert(cancellationStarted);
  assert(request.bodyUsed);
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

Deno.test("fresh-login database failures map to one safe Edge error", () => {
  const mapped = databaseError({
    code: "P0001",
    message: "MOLIP_REAUTH: internal session lookup failed",
    details: "PRIVATE_SESSION_ROW",
    hint: "PRIVATE_AUTH_SCHEMA",
  }, "User");

  assert(mapped.status === 401);
  assert(mapped.code === "reauth_required");
  assert(mapped.message === "Sign in again before deleting your account");
  assert(mapped.details === undefined);
});

Deno.test("missing legal acceptance maps to an explicit non-retryable gate", () => {
  const mapped = databaseError({
    code: "P0001",
    message: "MOLIP_CONSENT_REQUIRED: Current legal documents must be accepted",
  });

  assert(mapped.status === 403);
  assert(mapped.code === "consent_required");
  assert(
    mapped.message ===
      "Accept the current legal documents before using the service",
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

Deno.test("server error logs never include raw error content", () => {
  const sensitive = "PRIVATE_TASK_TITLE_DO_NOT_LOG";
  const records: string[] = [];
  const original = console.error;
  console.error = (...values: unknown[]) => {
    records.push(values.map(String).join(" "));
  };

  try {
    const context = {
      requestId: "request-redaction-test",
      origin: null,
      allowedOrigin: null,
    };
    const response = errorResponse(context, new Error(sensitive));
    assert(response.status === 500);
    assert(records.length === 1);
    assert(!records[0].includes(sensitive));
    assert(records[0].includes("request-redaction-test"));
    assert(records[0].includes("internal_error"));

    records.length = 0;
    errorResponse(
      context,
      new ApiError(
        500,
        "internal_error",
        "The request could not be completed",
        undefined,
        undefined,
        "database:23514",
      ),
    );
    assert(records.length === 1);
    assert(records[0].includes("database:23514"));
  } finally {
    console.error = original;
  }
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
          "x-request-id, retry-after, www-authenticate",
      );

      const serverToServer = createRequestContext(
        new Request("https://edge.example.com"),
      );
      requireAllowedOrigin(serverToServer);
      const serverResponse = jsonResponse(serverToServer, { ok: true });
      assert(
        serverResponse.headers.get("access-control-allow-origin") === null,
      );
      assert(
        serverResponse.headers.get("access-control-allow-credentials") ===
          null,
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

Deno.test("server error logs carry method, path, latency, and frames only", () => {
  const sensitive = "PRIVATE_TASK_TITLE_DO_NOT_LOG";
  const records: string[] = [];
  const original = console.error;
  console.error = (...values: unknown[]) => {
    records.push(values.map(String).join(" "));
  };

  try {
    const context = createRequestContext(
      new Request(
        "https://example.test/functions/v1/api/api/v1/tasks?q=" +
          sensitive,
        { method: "PATCH" },
      ),
    );
    const error = new Error(
      `${sensitive}\n    at fake (file:///x.ts?token=${sensitive}:1:1)`,
    );
    errorResponse(context, error);
    assert(records.length === 1);
    const record = JSON.parse(records[0]);
    assert(!records[0].includes(sensitive));
    assert(record.method === "PATCH");
    assert(record.path === "/functions/v1/api/api/v1/tasks");
    assert(record.status === 500);
    assert(record.code === "internal_error");
    assert(record.error_name === "Error");
    assert(typeof record.duration_ms === "number");
    assert(Array.isArray(record.stack));
    assert(record.stack.length > 0);
    assert(record.stack.every((frame: string) => frame.startsWith("at ")));
  } finally {
    console.error = original;
  }
});

Deno.test("stack redaction keeps frame lines and drops query strings", () => {
  const frames = redactedStackFrames(
    [
      "Error: PRIVATE_MESSAGE",
      "    at handler (file:///srv/index.ts?secret=1:10:5)",
      "    at async route (file:///srv/index.ts:20:3)",
      "unrelated line",
    ].join("\n"),
  );
  assert(frames.length === 2);
  assert(frames[0] === "at handler (file:///srv/index.ts:10:5)");
  assert(frames[1] === "at async route (file:///srv/index.ts:20:3)");
  assert(redactedStackFrames(undefined).length === 0);
});

Deno.test("slow request logging is silent below the threshold", () => {
  const records: string[] = [];
  const recorded = () => records.length;
  const original = console.warn;
  console.warn = (...values: unknown[]) => {
    records.push(values.map(String).join(" "));
  };
  try {
    const fast = createRequestContext(
      new Request("https://example.test/api/v1/health"),
    );
    logSlowRequest(fast, 200);
    assert(recorded() === 0);

    logSlowRequest(
      { ...fast, startedAt: performance.now() - 10_000 },
      200,
    );
    assert(recorded() === 1);
    const record = JSON.parse(records[0]);
    assert(record.slow === true);
    assert(record.status === 200);
    assert(record.path === "/api/v1/health");
    assert(record.duration_ms >= 10_000);

    logSlowRequest(
      { requestId: "no-timing", origin: null, allowedOrigin: null },
      500,
    );
    assert(recorded() === 1);
  } finally {
    console.warn = original;
  }
});

// Web Push reminders: message encryption, VAPID and notification copy.

function assertSameJson(
  actual: unknown,
  expected: unknown,
  message?: string,
): void {
  const actualJson = JSON.stringify(actual);
  const expectedJson = JSON.stringify(expected);
  assert(
    actualJson === expectedJson,
    message ?? `expected ${expectedJson}, got ${actualJson}`,
  );
}

async function rejectsWith(
  run: () => Promise<unknown>,
  check: (error: unknown) => boolean,
): Promise<void> {
  try {
    await run();
  } catch (error) {
    assert(check(error), `unexpected error: ${String(error)}`);
    return;
  }
  throw new Error("expected a rejection");
}

const textBytes = (value: string) => new TextEncoder().encode(value);
const decodedText = (value: string) =>
  new TextDecoder().decode(base64UrlDecode(value));

// RFC 8291 section 5 and appendix A. Published test vectors, not credentials.
const RFC8291 = {
  plaintext: "When I grow up, I want to be a watermelon",
  authSecret: "BTBZMqHH6r4Tts7J_aSIgg",
  receiverPublicKey:
    "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  receiverPrivateKey: "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94",
  senderPublicKey:
    "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
  senderPrivateKey: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  body:
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};

/** A browser's side of one subscription, in the format browsers report. */
interface TestReceiver {
  publicKey: string;
  privateKey: string;
  auth: string;
}

async function testReceiver(): Promise<TestReceiver> {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  );
  const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  return {
    publicKey: base64UrlEncode(
      new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)),
    ),
    privateKey: jwk.d as string,
    auth: base64UrlEncode(crypto.getRandomValues(new Uint8Array(16))),
  };
}

/** A VAPID key pair in the format scripts/generate-push-keys.mjs prints. */
async function testVapidKeys(): Promise<
  { publicKey: string; privateKey: string }
> {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  return {
    publicKey: base64UrlEncode(
      new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)),
    ),
    privateKey: jwk.d as string,
  };
}

async function testHkdf(
  salt: Uint8Array<ArrayBuffer>,
  inputKey: Uint8Array<ArrayBuffer>,
  info: string | Uint8Array<ArrayBuffer>,
  length: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const key = await crypto.subtle.importKey(
    "raw",
    inputKey,
    "HKDF",
    false,
    ["deriveBits"],
  );
  return new Uint8Array(
    await crypto.subtle.deriveBits(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt,
        info: typeof info === "string" ? textBytes(info) : info,
      },
      key,
      length * 8,
    ),
  );
}

/**
 * Decrypts a push message the way a browser does (RFC 8291), written apart
 * from web-push.ts so the two can check each other.
 */
async function decryptPushMessage(
  body: Uint8Array<ArrayBuffer>,
  receiver: TestReceiver,
): Promise<string> {
  const salt = body.slice(0, 16);
  assert(new DataView(body.buffer).getUint32(16) === 4096, "record size");
  assert(body[20] === 65, "key id length");
  const senderPublicKey = body.slice(21, 86);
  const receiverPublicKey = base64UrlDecode(receiver.publicKey);
  const privateKey = await crypto.subtle.importKey(
    "jwk",
    {
      kty: "EC",
      crv: "P-256",
      d: receiver.privateKey,
      x: base64UrlEncode(receiverPublicKey.subarray(1, 33)),
      y: base64UrlEncode(receiverPublicKey.subarray(33)),
    },
    { name: "ECDH", namedCurve: "P-256" },
    false,
    ["deriveBits"],
  );
  const senderKey = await crypto.subtle.importKey(
    "raw",
    senderPublicKey,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const shared = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "ECDH", public: senderKey },
      privateKey,
      256,
    ),
  );
  const keyInfo = new Uint8Array([
    ...textBytes("WebPush: info\0"),
    ...receiverPublicKey,
    ...senderPublicKey,
  ]);
  const keyMaterial = await testHkdf(
    base64UrlDecode(receiver.auth),
    shared,
    keyInfo,
    32,
  );
  const contentKey = await crypto.subtle.importKey(
    "raw",
    await testHkdf(salt, keyMaterial, "Content-Encoding: aes128gcm\0", 16),
    "AES-GCM",
    false,
    ["decrypt"],
  );
  const record = new Uint8Array(
    await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: await testHkdf(salt, keyMaterial, "Content-Encoding: nonce\0", 12),
      },
      contentKey,
      body.slice(86),
    ),
  );
  assert(record[record.length - 1] === 2, "last-record delimiter");
  return new TextDecoder().decode(record.subarray(0, -1));
}

Deno.test("push encryption reproduces the RFC 8291 example", async () => {
  const body = await encryptPushMessage(
    textBytes(RFC8291.plaintext),
    { p256dh: RFC8291.receiverPublicKey, auth: RFC8291.authSecret },
    {
      salt: base64UrlDecode(RFC8291.salt),
      senderPublicKey: base64UrlDecode(RFC8291.senderPublicKey),
      senderPrivateKey: base64UrlDecode(RFC8291.senderPrivateKey),
    },
  );
  assert(base64UrlEncode(body) === RFC8291.body);

  // The example also proves the decryption helper the other tests rely on.
  const decrypted = await decryptPushMessage(
    base64UrlDecode(RFC8291.body),
    {
      publicKey: RFC8291.receiverPublicKey,
      privateKey: RFC8291.receiverPrivateKey,
      auth: RFC8291.authSecret,
    },
  );
  assert(decrypted === RFC8291.plaintext);
});

Deno.test("every push message gets a fresh salt and sender key", async () => {
  const receiver = await testReceiver();
  const keys = { p256dh: receiver.publicKey, auth: receiver.auth };
  const first = await encryptPushMessage(textBytes("reminder"), keys);
  const second = await encryptPushMessage(textBytes("reminder"), keys);
  assert(
    base64UrlEncode(first.subarray(0, 16)) !==
      base64UrlEncode(second.subarray(0, 16)),
    "salt is reused",
  );
  assert(
    base64UrlEncode(first.subarray(21, 86)) !==
      base64UrlEncode(second.subarray(21, 86)),
    "sender key is reused",
  );
  for (const body of [first, second]) {
    assert(body.length === 86 + "reminder".length + 1 + 16);
    assert(body[21] === 4, "uncompressed sender key");
    assert(await decryptPushMessage(body, receiver) === "reminder");
  }
});

Deno.test("unusable subscription keys and oversized messages are refused", async () => {
  const receiver = await testReceiver();
  const offCurve = base64UrlEncode(
    new Uint8Array([4, ...new Array(64).fill(1)]),
  );
  for (
    const keys of [
      { p256dh: receiver.publicKey.slice(0, 86), auth: receiver.auth },
      { p256dh: `${receiver.publicKey.slice(0, 86)}=`, auth: receiver.auth },
      { p256dh: offCurve, auth: receiver.auth },
      { p256dh: receiver.publicKey, auth: receiver.auth.slice(0, 21) },
      { p256dh: receiver.publicKey, auth: `${receiver.auth}AA` },
    ]
  ) {
    await rejectsWith(
      () => encryptPushMessage(textBytes("x"), keys),
      (error) => error instanceof PushSubscriptionKeyError,
    );
  }

  const keys = { p256dh: receiver.publicKey, auth: receiver.auth };
  await rejectsWith(
    () =>
      encryptPushMessage(new Uint8Array(MAX_PUSH_PLAINTEXT_BYTES + 1), keys),
    (error) => error instanceof RangeError,
  );
  // The largest message still fits the 4096 bytes every push service takes.
  const largest = await encryptPushMessage(
    new Uint8Array(MAX_PUSH_PLAINTEXT_BYTES),
    keys,
  );
  assert(largest.length === 4096);
});

Deno.test("VAPID tokens verify with the public key and name the push service", async () => {
  const keys = await testVapidKeys();
  const now = Date.parse("2027-03-02T00:00:00Z");
  const signer = await createVapidSigner(
    { ...keys, subject: "https://www.molip.app" },
    () => now,
  );
  const header = await signer.authorization("https://fcm.googleapis.com");
  const match =
    /^vapid t=([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+), k=([A-Za-z0-9_-]+)$/
      .exec(header);
  assert(match, "expected vapid t=<jwt>, k=<key>");
  const [, encodedHeader, encodedClaims, encodedSignature, key] = match;
  assert(key === keys.publicKey);
  assertSameJson(JSON.parse(decodedText(encodedHeader)), {
    typ: "JWT",
    alg: "ES256",
  });
  const claims = JSON.parse(decodedText(encodedClaims));
  assertSameJson(Object.keys(claims).sort(), ["aud", "exp", "sub"]);
  assert(claims.aud === "https://fcm.googleapis.com");
  assert(claims.sub === "https://www.molip.app");
  assert(claims.exp === now / 1000 + VAPID_TOKEN_TTL_SECONDS);
  assert(claims.exp > now / 1000 && claims.exp <= now / 1000 + 24 * 60 * 60);

  const signature = base64UrlDecode(encodedSignature);
  assert(signature.length === 64, "JWS uses the raw r || s signature");
  const verifier = await crypto.subtle.importKey(
    "raw",
    base64UrlDecode(keys.publicKey),
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["verify"],
  );
  assert(
    await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      verifier,
      signature,
      textBytes(`${encodedHeader}.${encodedClaims}`),
    ),
  );
});

Deno.test("VAPID keys that are malformed or not one pair are refused", async () => {
  const keys = await testVapidKeys();
  const other = await testVapidKeys();
  for (
    const credentials of [
      { publicKey: other.publicKey, privateKey: keys.privateKey },
      { publicKey: keys.publicKey, privateKey: keys.privateKey.slice(0, 42) },
      { publicKey: keys.publicKey.slice(1), privateKey: keys.privateKey },
      { publicKey: `${keys.publicKey}=`, privateKey: keys.privateKey },
      { publicKey: "", privateKey: "" },
    ]
  ) {
    await rejectsWith(
      () =>
        createVapidSigner({ ...credentials, subject: "https://www.molip.app" }),
      (error) => error instanceof VapidKeyError,
    );
  }
});

Deno.test("push service answers map to delivery outcomes", () => {
  const expected: Record<string, number[]> = {
    sent: [200, 201, 202],
    gone: [404, 410],
    retry: [429, 500, 502, 503, 504],
    failed: [0, 204, 301, 302, 400, 401, 403, 413],
  };
  for (const [outcome, statuses] of Object.entries(expected)) {
    for (const status of statuses) {
      assert(pushOutcome(status) === outcome, `${status} should be ${outcome}`);
    }
  }
});

Deno.test("only the four browser push services are allowed endpoints", () => {
  for (
    const endpoint of [
      "https://fcm.googleapis.com/fcm/send/abc:APA91b-x_y",
      "https://web.push.apple.com/QGf3x_abc-def",
      "https://updates.push.services.mozilla.com/wpush/v2/gAAAAABh",
      "https://wns2-par02p.notify.windows.com/w/?token=BQYAAAB%2b",
      `https://fcm.googleapis.com/${"a".repeat(997)}`,
    ]
  ) {
    assert(isAllowedPushEndpoint(endpoint), `should allow ${endpoint}`);
  }
  for (
    const endpoint of [
      "http://fcm.googleapis.com/fcm/send/abc",
      "https://fcm.googleapis.com:443/fcm/send/abc",
      "https://user@fcm.googleapis.com/fcm/send/abc",
      "https://FCM.googleapis.com/fcm/send/abc",
      "https://fcm.googleapis.com.example.com/fcm/send/abc",
      "https://example.com/fcm.googleapis.com/send/abc",
      "https://notify.windows.com/w/?token=abc",
      "https://a.notify.windows.com.example.com/w",
      "https://fcm.googleapis.com",
      "https://fcm.googleapis.com/fcm/send/a b",
      "https://fcm.googleapis.com/fcm/send/abc#fragment",
      `https://fcm.googleapis.com/${"a".repeat(998)}`,
    ]
  ) {
    assert(!isAllowedPushEndpoint(endpoint), `should refuse ${endpoint}`);
  }
});

Deno.test("a push request posts the encrypted body with VAPID and never follows redirects", async () => {
  const endpoint = "https://fcm.googleapis.com/fcm/send/abc";
  const body = new Uint8Array([1, 2, 3]);
  const seen: Request[] = [];
  for (const status of [201, 410, 503, 400, 302]) {
    const attempt = await sendPushMessage(
      endpoint,
      body,
      "vapid t=a.b.c, k=key",
      {
        fetch: (input, init) => {
          seen.push(new Request(input, init));
          return Promise.resolve(new Response("ignored", { status }));
        },
      },
    );
    assert(attempt.outcome === pushOutcome(status));
    assert(attempt.httpStatus === status);
  }
  const request = seen[0];
  assert(request.url === endpoint);
  assert(request.method === "POST");
  assert(request.redirect === "manual");
  assert(request.headers.get("ttl") === "600");
  assert(request.headers.get("urgency") === "high");
  assert(request.headers.get("content-encoding") === "aes128gcm");
  assert(request.headers.get("content-type") === "application/octet-stream");
  assert(request.headers.get("authorization") === "vapid t=a.b.c, k=key");
  assertSameJson([...new Uint8Array(await request.arrayBuffer())], [1, 2, 3]);

  const unreachable = await sendPushMessage(endpoint, body, "vapid", {
    fetch: () => Promise.reject(new TypeError("connection refused")),
  });
  assertSameJson(unreachable, { outcome: "retry", httpStatus: null });

  const slow = await sendPushMessage(endpoint, body, "vapid", {
    timeoutMs: 5,
    fetch: (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("aborted", "AbortError"));
        });
      }),
  });
  assertSameJson(slow, { outcome: "retry", httpStatus: null });
});

const PUSH_TASK_ID = "2f1d4c9e-8a7b-4c3d-9e1f-0a1b2c3d4e5f";
// ICU versions differ on the space before AM/PM.
const plainSpaces = (value: string) => value.replace(/[  ]/g, " ");

Deno.test("reminder copy follows the catalog in every language, with and without the title", () => {
  const cases = [
    {
      locale: "ko",
      timeZone: "Asia/Seoul",
      app: "몰입",
      soon: "오전 9:00에 시작해요",
      now: "지금 시작할 시간이에요",
      hiddenSoon: "오전 9:00에 시작하는 할 일이 있어요",
      hiddenNow: "지금 시작하는 할 일이 있어요",
    },
    {
      locale: "en",
      timeZone: "America/New_York",
      app: "Molip",
      soon: "Starts at 7:00 PM",
      now: "Time to start",
      hiddenSoon: "You have a task starting at 7:00 PM",
      hiddenNow: "A task is starting now",
    },
    {
      locale: "ja",
      timeZone: "Asia/Tokyo",
      app: "Molip",
      soon: "9:00に開始",
      now: "開始の時間です",
      hiddenSoon: "9:00に始まるタスクがあります",
      hiddenNow: "今から始まるタスクがあります",
    },
    {
      locale: "zh-CN",
      timeZone: "Asia/Shanghai",
      app: "Molip",
      soon: "8:00 开始",
      now: "该开始了",
      hiddenSoon: "有一项任务将在 8:00 开始",
      hiddenNow: "有一项任务现在开始",
    },
  ] as const;

  for (const expected of cases) {
    const base = {
      task_id: PUSH_TASK_ID,
      locale: expected.locale,
      time_zone: expected.timeZone,
      starts_at: "2027-03-02T00:00:00Z",
    };
    const shown = { title: "보고서 초안" };
    const hidden = { title: null };
    for (
      const [input, title, body] of [
        [
          { ...base, ...shown, offset_minutes: 10 },
          "보고서 초안",
          expected.soon,
        ],
        [{ ...base, ...shown, offset_minutes: 0 }, "보고서 초안", expected.now],
        [
          { ...base, ...hidden, offset_minutes: 10 },
          expected.app,
          expected.hiddenSoon,
        ],
        [
          { ...base, ...hidden, offset_minutes: 0 },
          expected.app,
          expected.hiddenNow,
        ],
      ] as const
    ) {
      const notification = reminderNotification(input);
      assertSameJson(
        { ...notification, body: plainSpaces(notification.body) },
        {
          v: 1,
          title,
          body,
          tag: `task-${PUSH_TASK_ID}`,
          url: "/today",
          lang: expected.locale,
        },
      );
    }
  }

  // A zone Intl does not know is read as UTC, as the database does.
  const unknownZone = {
    task_id: PUSH_TASK_ID,
    locale: "en",
    time_zone: "posixrules",
    title: null,
    starts_at: "2027-03-02T13:05:00Z",
    offset_minutes: 5,
  } as const;
  const fallback = reminderNotification(unknownZone);
  assert(plainSpaces(fallback.body) === "You have a task starting at 1:05 PM");

  // The longest title still leaves the payload far below the 4 KB limit.
  const longest = reminderNotification({
    ...unknownZone,
    title: "\u{1F600}".repeat(100),
  });
  assert(textBytes(JSON.stringify(longest)).length <= 2048);
});

Deno.test("the push copy catalog has every key in every language with the same placeholders", () => {
  const placeholders = (value: string) =>
    [...value.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((match) => match[1])
      .sort();
  const keys = [...PUSH_MESSAGE_KEYS].sort();
  assert(new Set(keys).size === keys.length, "duplicate catalog keys");
  for (const locale of ["en", "ja", "zh-CN"] as const) {
    assertSameJson(Object.keys(pushMessages[locale]).sort(), keys);
    for (const key of keys) {
      const value = pushMessages[locale][key];
      assert(
        typeof value === "string" && value.trim() !== "",
        `${locale} is empty for: ${key}`,
      );
      assertSameJson(
        placeholders(value),
        placeholders(key),
        `${locale} placeholders differ for: ${key}`,
      );
    }
  }
});
