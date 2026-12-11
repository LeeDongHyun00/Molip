import { createClient } from "@supabase/supabase-js";

import {
  ApiError,
  createRequestContext,
  errorResponse,
  internalError,
  jsonResponse,
  logSlowRequest,
  redactedStackFrames,
  requireAllowedOrigin,
} from "../_shared/http.ts";
import {
  parseServerStack,
  type ServerErrorDetails,
  useServerErrorReporter,
} from "../_shared/error-reporting.ts";
import {
  controlledDatabaseDetails,
  controlledDatabaseMessage,
} from "../_shared/database.ts";
import {
  type DatabaseError,
  databaseError,
} from "../_shared/database-error.ts";
import {
  POSTGREST_DEADLINE_MESSAGE,
  UPSTREAM_DEADLINE_MESSAGE,
  UPSTREAM_FETCH_FAILED_MESSAGE,
  UPSTREAM_REQUEST_BUDGET_MS,
  upstreamFetch,
} from "../_shared/upstream-deadline.ts";
import {
  hasGoogleOnlyProvider,
  requireGoogleOnlyAuthProvider,
} from "../_shared/auth-provider.ts";
import {
  baseVersionValue,
  dateValue,
  drainRequestBody,
  idempotencyKey,
  type JsonObject,
  localeValue,
  localTimeValue,
  MAX_JSON_BODY_BYTES,
  MAX_REJECTED_BODY_DRAIN_BYTES,
  queryBaseVersion,
  readBoundedRequestBody,
  readJsonObject,
  requireBaseVersion,
  timestampValue,
  timezoneValue,
  uuidValue,
} from "../_shared/validation.ts";
import {
  TASK_WRITE_FIELDS,
  type TaskWriteField,
} from "../_shared/data-contract.ts";
import { UUID_PATTERN } from "../_shared/uuid.ts";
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
import { MCP_RESOURCE } from "./mcp.ts";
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
import {
  dispatchPushMessages,
  dispatchSecretMatches,
  parsePushDispatch,
  PUSH_DISPATCH_MAX_LEAD_MS,
  pushConfig,
  type PushDispatchMessage,
  pushSettingsResponse,
  pushSubscriptionResponse,
  resolvePushConfig,
} from "./push.ts";
import { generatePushKeys } from "../../../scripts/generate-push-keys.mjs";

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

Deno.test("identity, missing-profile and outage database errors map to 401, 500 and 503", () => {
  const outage = (code: string) => ({
    error: { code, message: "PRIVATE_DATABASE_TEXT" },
    status: 503,
    code: "unavailable",
    category: `database:${code}`,
  });
  const cases: Array<{
    error: DatabaseError;
    status: number;
    code: string;
    category?: string;
    message?: string;
  }> = [
    // The web recognizes a stale consent version by exactly this 422, code
    // and message, so no rule above the validation mapping may take it.
    {
      error: {
        code: "22023",
        message: "MOLIP_VALIDATION: document_version is not current",
      },
      status: 422,
      code: "validation_error",
      message: "document_version is not current",
    },
    // A JWT outlives a deleted account, so MOLIP_AUTH: 28000 is a 401.
    ...[
      "MOLIP_AUTH: Authenticated account no longer exists",
      "MOLIP_AUTH: Authentication is required",
    ].map((message) => ({
      error: { code: "28000", message },
      status: 401,
      code: "unauthorized",
    })),
    // A missing profile row is an operator fault, under the new text and the
    // text older functions still raise.
    ...[
      "MOLIP_PROFILE_MISSING: Authenticated profile is unavailable",
      "MOLIP_AUTH: Authenticated profile is unavailable",
    ].map((message) => ({
      error: { code: "28000", message },
      status: 500,
      code: "profile_missing",
      category: "database:profile_missing",
    })),
    // api_delete_account raises MOLIP_AUTH: as a 42501.
    {
      error: { code: "42501", message: "MOLIP_AUTH: Authentication required" },
      status: 403,
      code: "forbidden",
    },
    ...[
      "57014",
      "53300",
      "08000",
      "08006",
      "08P01",
      "PGRST000",
      "PGRST001",
      "PGRST002",
      "PGRST003",
    ].map(outage),
    // postgrest-js reports a fetch without an answer with an empty code.
    {
      error: { code: "", message: POSTGREST_DEADLINE_MESSAGE },
      status: 503,
      code: "unavailable",
      category: "upstream_timeout",
    },
    ...[
      "TypeError: error sending request for url",
      `AbortError: ${UPSTREAM_FETCH_FAILED_MESSAGE}`,
      // Transport text is never read as a database message.
      "TypeError: already running",
    ].map((message) => ({
      error: { code: "", message },
      status: 503,
      code: "unavailable",
      category: "database:fetch_failed",
    })),
    // A body that is not JSON has no code at all.
    {
      error: { message: "<html>PRIVATE_GATEWAY_PAGE</html>" },
      status: 500,
      code: "internal_error",
      category: "database:unknown",
    },
    // Signing in again cannot give an account the email it lacks.
    {
      error: {
        code: "28000",
        message: "MOLIP_AUTH: Authenticated email is unavailable",
      },
      status: 500,
      code: "internal_error",
      category: "database:28000",
    },
    {
      error: { code: "28000", message: "PRIVATE role is not permitted" },
      status: 500,
      code: "internal_error",
      category: "database:28000",
    },
  ];
  for (const item of cases) {
    const mapped = databaseError(item.error, "User");
    const label = JSON.stringify(item.error);
    assert(mapped.status === item.status, `${label}: ${mapped.status}`);
    assert(mapped.code === item.code, `${label}: ${mapped.code}`);
    assert(
      mapped.logCategory === item.category,
      `${label}: ${mapped.logCategory}`,
    );
    assert(mapped.details === undefined, label);
    assert(!mapped.message.includes("PRIVATE"), label);
    if (item.message !== undefined) {
      assert(mapped.message === item.message, `${label}: ${mapped.message}`);
    }
    if (item.status === 503) {
      assertSameJson(mapped.headers, { "retry-after": "3" }, label);
      assert(
        mapped.message ===
          "The service is temporarily unavailable. Try again shortly",
        label,
      );
    } else {
      assert(mapped.headers === undefined, `${label}: has headers`);
    }
  }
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

// Web Push reminder routes and the server AI consent withdrawal, driven
// through the real router in index.ts.

// index.ts hands its handler to Deno.serve when it is imported. Capturing the
// handler lets these tests drive the real router without a listener.
type RouteHandler = (request: Request) => Promise<Response>;
let routeHandler: RouteHandler | undefined;
{
  const serve = Deno.serve;
  (Deno as unknown as { serve: unknown }).serve = (handler: RouteHandler) => {
    routeHandler = handler;
    return { finished: Promise.resolve() };
  };
  try {
    await import("./index.ts");
  } finally {
    (Deno as unknown as { serve: unknown }).serve = serve;
  }
}

const API_BASE = "https://api.example.com/api/v1";
const TEST_DATABASE_URL = "https://database.example.test";
const SERVICE_ROLE_SENTINEL = "service-role-key-that-push-must-not-use";
const PUSH_USER_ID = "8f0c2e1a-4b5d-4e6f-8a9b-0c1d2e3f4a5b";
const PUSH_SUBSCRIPTION_ID = "1b2c3d4e-5f60-4718-8293-a4b5c6d7e8f9";
const PUSH_BATCH_ID = "6a7b8c9d-0e1f-4a2b-8c3d-4e5f6a7b8c9d";
const PUSH_KEYS = await testVapidKeys();
const DISPATCH_SECRET = base64UrlEncode(
  crypto.getRandomValues(new Uint8Array(32)),
);
const ROUTE_ENVIRONMENT = [
  "SUPABASE_URL",
  "SUPABASE_ANON_KEY",
  "SUPABASE_PUBLISHABLE_KEY",
  "SUPABASE_PUBLISHABLE_KEYS",
  "SUPABASE_SERVICE_ROLE_KEY",
  "ALLOWED_ORIGINS",
  "SENTRY_DSN",
  "PUSH_REMINDERS_ENABLED",
  "PUSH_VAPID_PUBLIC_KEY",
  "PUSH_VAPID_PRIVATE_KEY",
  "PUSH_VAPID_SUBJECT",
  "PUSH_DISPATCH_SECRET",
  "PLAN_GENERATION_ENABLED",
  "ANTHROPIC_API_KEY",
] as const;

function pushEnvironment(
  overrides: Record<string, string | undefined> = {},
): Record<string, string | undefined> {
  return {
    PUSH_REMINDERS_ENABLED: "true",
    PUSH_VAPID_PUBLIC_KEY: PUSH_KEYS.publicKey,
    PUSH_VAPID_PRIVATE_KEY: PUSH_KEYS.privateKey,
    PUSH_DISPATCH_SECRET: DISPATCH_SECRET,
    ...overrides,
  };
}

/** Settings under which both features stay dark. */
const DARK_ENVIRONMENTS: Array<Record<string, string | undefined>> = [
  {},
  pushEnvironment({ PUSH_REMINDERS_ENABLED: "false" }),
  pushEnvironment({ PUSH_VAPID_PUBLIC_KEY: undefined }),
  pushEnvironment({ PUSH_VAPID_PRIVATE_KEY: "short" }),
  pushEnvironment({ PUSH_DISPATCH_SECRET: undefined }),
  pushEnvironment({ PUSH_DISPATCH_SECRET: "too-short" }),
  pushEnvironment({ PUSH_VAPID_SUBJECT: "ftp://molip.app" }),
  pushEnvironment({
    PUSH_VAPID_PRIVATE_KEY: (await testVapidKeys()).privateKey,
  }),
];

/** A not_after as _molip_push_claim_batches writes it, `aheadMs` from `now`. */
function notAfterText(aheadMs = 60_000, now = Date.now()): string {
  return `${new Date(now + aheadMs).toISOString().slice(0, 19)}Z`;
}

interface RecordedCall {
  url: URL;
  method: string;
  headers: Headers;
  redirect: RequestRedirect;
  body: Uint8Array<ArrayBuffer>;
}

interface FakeServices {
  /** Whether the caller accepted the current legal documents. */
  legalConsent?: boolean;
  /** Answers Auth's GET /user; the signed-in test user by default. */
  user?: () => Response;
  /** Database functions the route may call; any other call fails. */
  rpc?: Record<string, (args: JsonObject) => Response>;
  /** Table reads (`/rest/v1/<table>`) the route may make. */
  tables?: Record<string, () => Response>;
  /** Answers the model provider's Messages API. */
  model?: (call: RecordedCall) => Response;
  /** Answers requests to push services. */
  pushService?: (call: RecordedCall) => Response;
  /**
   * Opts in to the service role, which every other test must not use. Runs
   * each time the route reads its key, that is, makes a service client.
   */
  serviceRole?: () => void;
}

interface RouteRun {
  send(request: Request): Promise<Response>;
  /** Database functions called, in order, except the legal consent gate. */
  rpcCalls(): Array<{ name: string; args: JsonObject }>;
  consentChecks(): number;
  pushCalls(): RecordedCall[];
  databaseCalls(): RecordedCall[];
  logs: string[];
}

function postgrestError(
  status: number,
  code: string,
  message: string,
): Response {
  return Response.json({ code, message, details: null, hint: null }, {
    status,
  });
}

function rpcName(call: RecordedCall): string | null {
  return /^\/rest\/v1\/rpc\/([a-z_]+)$/.exec(call.url.pathname)?.[1] ?? null;
}

function signedInUser(): Response {
  return Response.json({
    id: PUSH_USER_ID,
    aud: "authenticated",
    role: "authenticated",
  });
}

function databaseAnswer(call: RecordedCall, services: FakeServices): Response {
  if (call.url.pathname === "/auth/v1/user") {
    return services.user?.() ?? signedInUser();
  }
  const table = /^\/rest\/v1\/([a-z_]+)$/.exec(call.url.pathname)?.[1];
  const read = table === undefined ? undefined : services.tables?.[table];
  if (read) return read();
  const name = rpcName(call);
  if (
    name === "api_require_current_consent" &&
    !services.rpc?.api_require_current_consent
  ) {
    return services.legalConsent === false
      ? postgrestError(
        400,
        "P0001",
        "MOLIP_CONSENT_REQUIRED: accept the current legal documents",
      )
      : new Response(null, { status: 204 });
  }
  const answer = name === null ? undefined : services.rpc?.[name];
  if (!answer) {
    return postgrestError(500, "XX000", `unexpected ${call.url.pathname}`);
  }
  return answer(JSON.parse(new TextDecoder().decode(call.body) || "{}"));
}

/**
 * Runs routes with a fake database and push services behind fetch, and fails
 * if anything on the way reads or sends the service role key.
 */
async function withRoutes(
  environment: Record<string, string | undefined>,
  services: FakeServices,
  run: (routes: RouteRun) => Promise<void>,
): Promise<void> {
  const handler = routeHandler;
  assert(handler, "index.ts did not hand its handler to Deno.serve");
  const saved: Array<[string, string | undefined]> = ROUTE_ENVIRONMENT.map((
    name,
  ) => [name, Deno.env.get(name)]);
  const settings: Record<string, string | undefined> = {
    SUPABASE_URL: TEST_DATABASE_URL,
    SUPABASE_ANON_KEY: "test-publishable-key",
    SUPABASE_SERVICE_ROLE_KEY: SERVICE_ROLE_SENTINEL,
    ALLOWED_ORIGINS: "https://www.molip.app",
    ...environment,
  };
  const calls: RecordedCall[] = [];
  const logs: string[] = [];
  let serviceRoleReads = 0;
  const env = Deno.env as { get: (name: string) => string | undefined };
  const realGet = env.get;
  const realFetch = globalThis.fetch;
  const realConsole = {
    log: console.log,
    warn: console.warn,
    error: console.error,
  };
  try {
    for (const name of ROUTE_ENVIRONMENT) {
      const value = settings[name];
      if (value === undefined) Deno.env.delete(name);
      else Deno.env.set(name, value);
    }
    env.get = (name: string) => {
      if (name === "SUPABASE_SERVICE_ROLE_KEY") {
        serviceRoleReads += 1;
        services.serviceRole?.();
      }
      return realGet.call(Deno.env, name);
    };
    const capture = (...values: unknown[]) => {
      logs.push(values.map(String).join(" "));
    };
    console.log = capture;
    console.warn = capture;
    console.error = capture;
    globalThis.fetch = async (input, init) => {
      const request = new Request(input, init);
      const call: RecordedCall = {
        url: new URL(request.url),
        method: request.method,
        headers: request.headers,
        redirect: request.redirect,
        body: new Uint8Array(await request.arrayBuffer()),
      };
      calls.push(call);
      if (call.url.origin === TEST_DATABASE_URL) {
        return databaseAnswer(call, services);
      }
      if (services.model && call.url.pathname === "/v1/messages") {
        return services.model(call);
      }
      if (services.pushService) return services.pushService(call);
      throw new TypeError("unexpected network request");
    };

    await run({
      send: (request) => handler(request),
      rpcCalls: () =>
        calls.flatMap((call) => {
          const name = rpcName(call);
          return name === null || name === "api_require_current_consent"
            ? []
            : [{
              name,
              args: JSON.parse(new TextDecoder().decode(call.body) || "{}"),
            }];
        }),
      consentChecks: () =>
        calls.filter((call) => rpcName(call) === "api_require_current_consent")
          .length,
      pushCalls: () =>
        calls.filter((call) => call.url.origin !== TEST_DATABASE_URL),
      databaseCalls: () =>
        calls.filter((call) => call.url.origin === TEST_DATABASE_URL),
      logs,
    });

    // The push routes and the consent withdrawal never use the service role;
    // only a test that opts in may.
    assert(
      services.serviceRole !== undefined || serviceRoleReads === 0,
      "the service role key was read",
    );
    for (const call of services.serviceRole ? [] : calls) {
      const sent = [
        call.url.href,
        ...[...call.headers].map(([, value]) => value),
        new TextDecoder().decode(call.body),
      ].join("\n");
      assert(
        !sent.includes(SERVICE_ROLE_SENTINEL),
        "a request carried the service role key",
      );
    }
  } finally {
    globalThis.fetch = realFetch;
    env.get = realGet;
    Object.assign(console, realConsole);
    for (const [name, value] of saved) {
      if (value === undefined) Deno.env.delete(name);
      else Deno.env.set(name, value);
    }
  }
}

/** `claims` replaces default claims; an undefined value leaves one out. */
function testAccessToken(
  provider = "google",
  claims: Record<string, unknown> = {},
): string {
  const part = (value: unknown) =>
    base64UrlEncode(textBytes(JSON.stringify(value)));
  return [
    part({ alg: "HS256", typ: "JWT" }),
    part({
      sub: PUSH_USER_ID,
      role: "authenticated",
      aud: "authenticated",
      exp: Math.floor(Date.now() / 1000) + 3600,
      app_metadata: { provider, providers: [provider] },
      ...claims,
    }),
    part("test-signature"),
  ].join(".");
}

function apiRequest(
  method: string,
  path: string,
  options: { body?: unknown; headers?: HeadersInit; signedIn?: boolean } = {},
): Request {
  const headers = new Headers(options.headers);
  if (options.signedIn !== false) {
    headers.set("authorization", `Bearer ${testAccessToken()}`);
  }
  let body: string | undefined;
  if (options.body !== undefined) {
    if (!headers.has("content-type")) {
      headers.set("content-type", "application/json");
    }
    body = typeof options.body === "string"
      ? options.body
      : JSON.stringify(options.body);
  }
  return new Request(`${API_BASE}${path}`, { method, headers, body });
}

function dispatchRequest(
  body: unknown,
  secret: string | null = DISPATCH_SECRET,
  method = "POST",
): Request {
  return apiRequest(method, "/internal/push/dispatch", {
    body,
    signedIn: false,
    headers: secret === null ? {} : { "x-molip-dispatch-secret": secret },
  });
}

async function errorCode(response: Response): Promise<string> {
  const body = await response.json();
  return body.error.code;
}

let nextPushDelivery = 1;

function pushDeliveryId(): string {
  const sequence = String(nextPushDelivery).padStart(12, "0");
  nextPushDelivery += 1;
  return `3c4d5e6f-7a8b-4c9d-8e0f-${sequence}`;
}

function dispatchMessage(
  receiver: TestReceiver,
  overrides: Partial<PushDispatchMessage> = {},
): PushDispatchMessage {
  return {
    delivery_id: pushDeliveryId(),
    task_id: PUSH_TASK_ID,
    endpoint: "https://fcm.googleapis.com/fcm/send/device",
    p256dh: receiver.publicKey,
    auth: receiver.auth,
    locale: "ko",
    time_zone: "Asia/Seoul",
    title: "보고서 초안",
    starts_at: "2027-03-02T00:00:00Z",
    offset_minutes: 10,
    ...overrides,
  };
}

async function browserSubscription(): Promise<{
  receiver: TestReceiver;
  body: JsonObject;
}> {
  const receiver = await testReceiver();
  return {
    receiver,
    body: {
      endpoint: "https://fcm.googleapis.com/fcm/send/device-1",
      keys: { p256dh: receiver.publicKey, auth: receiver.auth },
      expiration_time: null,
    },
  };
}

Deno.test("push settings stay dark unless enabled with well-formed keys and secret", async () => {
  const base = pushEnvironment();
  assert(pushConfig(() => undefined).enabled === false);
  const enabled = pushConfig((name) => base[name]);
  assert(enabled.enabled);
  assertSameJson(enabled.problems, []);
  assert(enabled.vapid.subject === "https://www.molip.app");
  assert(enabled.vapid.publicKey === PUSH_KEYS.publicKey);
  assert(enabled.dispatchSecret === DISPATCH_SECRET);

  const padded = pushConfig((name) =>
    ({
      ...base,
      PUSH_VAPID_PUBLIC_KEY: ` ${PUSH_KEYS.publicKey}\n`,
      PUSH_VAPID_SUBJECT: "mailto:push@molip.app",
    })[name]
  );
  assert(padded.enabled, "surrounding whitespace is trimmed");
  assert(padded.vapid.subject === "mailto:push@molip.app");

  const cases: Array<[Record<string, string | undefined>, string[]]> = [
    [{ PUSH_REMINDERS_ENABLED: "TRUE" }, []],
    [{ PUSH_REMINDERS_ENABLED: "1" }, []],
    [{ PUSH_VAPID_PUBLIC_KEY: undefined }, ["PUSH_VAPID_PUBLIC_KEY"]],
    [
      { PUSH_VAPID_PUBLIC_KEY: PUSH_KEYS.publicKey.slice(0, 86) },
      ["PUSH_VAPID_PUBLIC_KEY"],
    ],
    [
      { PUSH_VAPID_PUBLIC_KEY: `C${PUSH_KEYS.publicKey.slice(1)}` },
      ["PUSH_VAPID_PUBLIC_KEY"],
    ],
    [
      { PUSH_VAPID_PRIVATE_KEY: `${PUSH_KEYS.privateKey}A` },
      ["PUSH_VAPID_PRIVATE_KEY"],
    ],
    [{ PUSH_DISPATCH_SECRET: undefined }, ["PUSH_DISPATCH_SECRET"]],
    [
      { PUSH_DISPATCH_SECRET: DISPATCH_SECRET.slice(0, 42) },
      ["PUSH_DISPATCH_SECRET"],
    ],
    [
      { PUSH_DISPATCH_SECRET: `${DISPATCH_SECRET.slice(0, 42)}+/` },
      ["PUSH_DISPATCH_SECRET"],
    ],
    [{ PUSH_VAPID_SUBJECT: "http://www.molip.app" }, ["PUSH_VAPID_SUBJECT"]],
    [{ PUSH_VAPID_SUBJECT: "www.molip.app" }, ["PUSH_VAPID_SUBJECT"]],
    [{ PUSH_VAPID_SUBJECT: "mailto:" }, ["PUSH_VAPID_SUBJECT"]],
    [
      { PUSH_VAPID_SUBJECT: "https://user:pass@www.molip.app" },
      ["PUSH_VAPID_SUBJECT"],
    ],
  ];
  for (const [overrides, problems] of cases) {
    const settings = { ...base, ...overrides };
    const config = pushConfig((name) => settings[name]);
    assert(!config.enabled, `${JSON.stringify(overrides)} should be off`);
    assertSameJson(config.problems, problems);
  }

  // Well-formed keys that are not one pair keep the feature off as well.
  const other = await testVapidKeys();
  const mismatched = await resolvePushConfig((name) =>
    ({ ...base, PUSH_VAPID_PRIVATE_KEY: other.privateKey })[name]
  );
  assert(!mismatched.enabled);
  assertSameJson(mismatched.problems, [
    "PUSH_VAPID_PUBLIC_KEY",
    "PUSH_VAPID_PRIVATE_KEY",
  ]);
  assert((await resolvePushConfig((name) => base[name])).enabled);
});

Deno.test("keys from scripts/generate-push-keys.mjs turn the feature on", async () => {
  const keys = await generatePushKeys();
  assertSameJson(Object.keys(keys), [
    "PUSH_VAPID_PUBLIC_KEY",
    "PUSH_VAPID_PRIVATE_KEY",
    "PUSH_DISPATCH_SECRET",
  ]);
  assert(/^[A-Za-z0-9_-]{87}$/.test(keys.PUSH_VAPID_PUBLIC_KEY));
  assert(/^[A-Za-z0-9_-]{43}$/.test(keys.PUSH_VAPID_PRIVATE_KEY));
  assert(/^[A-Za-z0-9_-]{43}$/.test(keys.PUSH_DISPATCH_SECRET));
  const settings: Record<string, string> = {
    PUSH_REMINDERS_ENABLED: "true",
    ...keys,
  };
  const config = await resolvePushConfig((name) => settings[name]);
  assert(config.enabled, config.problems.join(", "));

  const again = await generatePushKeys();
  assert(again.PUSH_VAPID_PRIVATE_KEY !== keys.PUSH_VAPID_PRIVATE_KEY);
  assert(again.PUSH_DISPATCH_SECRET !== keys.PUSH_DISPATCH_SECRET);
});

Deno.test("every new route but the two DELETEs is a 404 and /health says false while the features are off", async () => {
  const { body: subscription } = await browserSubscription();
  const receiver = await testReceiver();
  const batch = {
    batch_id: PUSH_BATCH_ID,
    not_after: notAfterText(),
    messages: [dispatchMessage(receiver)],
  };
  for (const environment of DARK_ENVIRONMENTS) {
    await withRoutes(environment, {}, async (routes) => {
      const health = await routes.send(apiRequest("GET", "/health"));
      assert(health.status === 200);
      const { capabilities } = await health.json();
      assert(capabilities.push_reminders === false);
      assert(capabilities.plan_generation === false);

      for (
        const request of [
          apiRequest("GET", "/push/settings"),
          apiRequest("PATCH", "/push/settings", {
            body: { show_task_title: false },
          }),
          apiRequest("PUT", "/push/subscriptions", { body: subscription }),
          apiRequest("PUT", "/push/subscriptions", {
            body: { ...subscription, refresh_only: true },
          }),
          // Only DELETE works on a device while the feature is off.
          apiRequest("GET", `/push/subscriptions/${PUSH_SUBSCRIPTION_ID}`),
          dispatchRequest(batch),
          apiRequest("GET", "/plans/generation"),
          apiRequest("POST", "/plans/generation/consent", {
            body: { version: "2026-10-31" },
          }),
          apiRequest("GET", "/plans/generation/consent"),
        ]
      ) {
        const response = await routes.send(request);
        assert(
          response.status === 404,
          `${request.method} ${request.url} answered ${response.status}`,
        );
        assert(await errorCode(response) === "not_found");
      }
      assertSameJson(routes.rpcCalls(), []);
      assertSameJson(routes.pushCalls(), []);
      for (const line of routes.logs) {
        assert(!line.includes(PUSH_KEYS.privateKey), "logged a private key");
        assert(!line.includes(DISPATCH_SECRET), "logged the dispatch secret");
      }
    });
  }
});

Deno.test("turning a device off and withdrawing the server AI consent work while the features are off", async () => {
  const missingDevice = "00000000-0000-4000-8000-000000000000";
  for (const environment of DARK_ENVIRONMENTS) {
    await withRoutes(environment, {
      // Both still come before the legal consent gate.
      legalConsent: false,
      rpc: {
        api_delete_push_subscription: (args) =>
          args.subscription_id === PUSH_SUBSCRIPTION_ID
            ? new Response(null, { status: 204 })
            : postgrestError(
              404,
              "P0002",
              "MOLIP_NOT_FOUND: Push subscription",
            ),
        api_withdraw_plan_generation_consent: () =>
          new Response(null, { status: 204 }),
      },
    }, async (routes) => {
      const health = await routes.send(apiRequest("GET", "/health"));
      const { capabilities } = await health.json();
      assert(capabilities.push_reminders === false);
      assert(capabilities.plan_generation === false);

      const removed = await routes.send(
        apiRequest("DELETE", `/push/subscriptions/${PUSH_SUBSCRIPTION_ID}`),
      );
      assert(removed.status === 204, `answered ${removed.status}`);
      assert(await removed.text() === "");
      const missing = await routes.send(
        apiRequest("DELETE", `/push/subscriptions/${missingDevice}`),
      );
      assert(missing.status === 404);
      assert(await errorCode(missing) === "not_found");
      const malformed = await routes.send(
        apiRequest("DELETE", "/push/subscriptions/not-a-uuid"),
      );
      assert(malformed.status === 422);
      assert(await errorCode(malformed) === "validation_error");

      const withdrawn = await routes.send(
        apiRequest("DELETE", "/plans/generation/consent"),
      );
      assert(withdrawn.status === 204, `answered ${withdrawn.status}`);
      assert(await withdrawn.text() === "");

      assertSameJson(routes.rpcCalls(), [
        {
          name: "api_delete_push_subscription",
          args: { subscription_id: PUSH_SUBSCRIPTION_ID },
        },
        {
          name: "api_delete_push_subscription",
          args: { subscription_id: missingDevice },
        },
        { name: "api_withdraw_plan_generation_consent", args: {} },
      ]);
      assert(routes.consentChecks() === 0, "the consent gate was consulted");
      assertSameJson(routes.pushCalls(), []);
    });
  }

  // Signed-out and non-Google callers are still refused before any database
  // function runs.
  await withRoutes({}, {}, async (routes) => {
    const emailSession = {
      signedIn: false,
      headers: { authorization: `Bearer ${testAccessToken("email")}` },
    };
    for (
      const path of [
        `/push/subscriptions/${PUSH_SUBSCRIPTION_ID}`,
        "/plans/generation/consent",
      ]
    ) {
      const signedOut = await routes.send(
        apiRequest("DELETE", path, { signedIn: false }),
      );
      assert(signedOut.status === 401, `answered ${signedOut.status}`);
      const email = await routes.send(apiRequest("DELETE", path, emailSession));
      assert(email.status === 401, `answered ${email.status}`);
      assert(await errorCode(email) === "authentication_provider_not_allowed");
    }
    assertSameJson(routes.rpcCalls(), []);
  });
});

Deno.test("push settings return the VAPID key and the account's title choice", async () => {
  await withRoutes(pushEnvironment(), {
    rpc: {
      api_push_settings: () => Response.json({ show_task_title: true }),
      api_update_push_settings: (args) =>
        Response.json({ show_task_title: args.show_task_title }),
    },
  }, async (routes) => {
    const health = await routes.send(apiRequest("GET", "/health"));
    assert((await health.json()).capabilities.push_reminders === true);

    const read = await routes.send(apiRequest("GET", "/push/settings"));
    assert(read.status === 200);
    assertSameJson(await read.json(), {
      vapid_public_key: PUSH_KEYS.publicKey,
      show_task_title: true,
    });

    const update = await routes.send(
      apiRequest("PATCH", "/push/settings", {
        body: { show_task_title: false },
      }),
    );
    assert(update.status === 200);
    assertSameJson(await update.json(), {
      vapid_public_key: PUSH_KEYS.publicKey,
      show_task_title: false,
    });
    assertSameJson(routes.rpcCalls(), [
      { name: "api_push_settings", args: {} },
      { name: "api_update_push_settings", args: { show_task_title: false } },
    ]);

    for (
      const body of [
        {},
        { show_task_title: "false" },
        { show_task_title: null },
        { show_task_title: false, device: "phone" },
      ]
    ) {
      const response = await routes.send(
        apiRequest("PATCH", "/push/settings", { body }),
      );
      assert(response.status === 422, JSON.stringify(body));
      assert(await errorCode(response) === "validation_error");
    }
    const wrongMethod = await routes.send(apiRequest("POST", "/push/settings"));
    assert(wrongMethod.status === 405);
    assert(wrongMethod.headers.get("allow") === "GET, PATCH");
    assert(
      routes.rpcCalls().length === 2,
      "invalid input reached the database",
    );
  });

  await withRoutes(
    pushEnvironment(),
    { legalConsent: false },
    async (routes) => {
      for (
        const request of [
          apiRequest("GET", "/push/settings"),
          apiRequest("PATCH", "/push/settings", {
            body: { show_task_title: false },
          }),
        ]
      ) {
        const response = await routes.send(request);
        assert(response.status === 403);
        assert(await errorCode(response) === "consent_required");
      }
      assertSameJson(routes.rpcCalls(), []);
    },
  );
});

Deno.test("a device subscription is stored without its endpoint or keys coming back", async () => {
  const { receiver, body } = await browserSubscription();
  const stored = {
    id: PUSH_SUBSCRIPTION_ID,
    created_at: "2027-03-01T23:00:00.123456+00:00",
    updated_at: "2027-03-01T23:00:00.123456+00:00",
  };
  await withRoutes(pushEnvironment(), {
    rpc: { api_upsert_push_subscription: () => Response.json(stored) },
  }, async (routes) => {
    const response = await routes.send(
      apiRequest("PUT", "/push/subscriptions", { body }),
    );
    assert(response.status === 200);
    const text = await response.text();
    assertSameJson(JSON.parse(text), { subscription: stored });
    for (const secret of [body.endpoint as string, receiver.publicKey]) {
      assert(!text.includes(secret), "the response echoed the subscription");
    }
    assert(!text.includes(receiver.auth));

    const expiring = await routes.send(
      apiRequest("PUT", "/push/subscriptions", {
        body: { ...body, expiration_time: Date.UTC(2027, 5, 1) },
      }),
    );
    assert(expiring.status === 200);
    const withoutExpiry = { ...body };
    delete withoutExpiry.expiration_time;
    const omitted = await routes.send(
      apiRequest("PUT", "/push/subscriptions", { body: withoutExpiry }),
    );
    assert(omitted.status === 200);

    assertSameJson(routes.rpcCalls(), [
      {
        name: "api_upsert_push_subscription",
        args: {
          endpoint: body.endpoint,
          p256dh: receiver.publicKey,
          auth_secret: receiver.auth,
          expires_at: null,
          refresh_only: false,
        },
      },
      {
        name: "api_upsert_push_subscription",
        args: {
          endpoint: body.endpoint,
          p256dh: receiver.publicKey,
          auth_secret: receiver.auth,
          expires_at: "2027-06-01T00:00:00.000Z",
          refresh_only: false,
        },
      },
      {
        name: "api_upsert_push_subscription",
        args: {
          endpoint: body.endpoint,
          p256dh: receiver.publicKey,
          auth_secret: receiver.auth,
          expires_at: null,
          refresh_only: false,
        },
      },
    ]);

    const keys = body.keys as JsonObject;
    for (
      const invalid of [
        { ...body, device: "phone" },
        { keys, expiration_time: null },
        { ...body, endpoint: "http://fcm.googleapis.com/fcm/send/device-1" },
        { ...body, endpoint: "https://push.example.com/fcm/send/device-1" },
        {
          ...body,
          endpoint: `https://fcm.googleapis.com/${"a".repeat(998)}`,
        },
        { ...body, keys: [receiver.publicKey, receiver.auth] },
        { ...body, keys: { ...keys, extra: "x" } },
        { ...body, keys: { auth: receiver.auth } },
        { ...body, keys: { ...keys, p256dh: receiver.publicKey.slice(1) } },
        {
          ...body,
          keys: { ...keys, p256dh: `C${receiver.publicKey.slice(1)}` },
        },
        { ...body, keys: { ...keys, auth: receiver.auth.slice(1) } },
        { ...body, expiration_time: "2027-06-01" },
        { ...body, expiration_time: 1.5 },
        { ...body, expiration_time: -1 },
      ]
    ) {
      const rejected = await routes.send(
        apiRequest("PUT", "/push/subscriptions", { body: invalid }),
      );
      assert(rejected.status === 422, JSON.stringify(invalid).slice(0, 120));
      assert(await errorCode(rejected) === "validation_error");
    }
    assert(
      routes.rpcCalls().length === 3,
      "invalid input reached the database",
    );

    const wrongMethod = await routes.send(
      apiRequest("POST", "/push/subscriptions", { body }),
    );
    assert(wrongMethod.status === 405);
    assert(wrongMethod.headers.get("allow") === "PUT");
  });

  // Database refusals keep their meaning.
  await withRoutes(pushEnvironment(), {
    rpc: {
      api_upsert_push_subscription: () =>
        postgrestError(
          400,
          "22023",
          "MOLIP_VALIDATION: expires_at must be a future time or null",
        ),
    },
  }, async (routes) => {
    const response = await routes.send(
      apiRequest("PUT", "/push/subscriptions", { body }),
    );
    assert(response.status === 422);
    assert(
      (await response.json()).error.message ===
        "expires_at must be a future time or null",
    );
  });
});

Deno.test("start-up sync sends refresh_only and an unknown or foreign device is a 404", async () => {
  const { receiver, body } = await browserSubscription();
  const stored = {
    id: PUSH_SUBSCRIPTION_ID,
    created_at: "2027-03-01T23:00:00+00:00",
    updated_at: "2027-03-01T23:00:00+00:00",
  };
  // Like api_upsert_push_subscription: a refresh only touches a row the
  // caller already owns, and only the "알림 켜기" click creates or takes one.
  let owned = false;
  await withRoutes(pushEnvironment(), {
    rpc: {
      api_upsert_push_subscription: (args) => {
        if (args.refresh_only === true && !owned) {
          return postgrestError(
            404,
            "P0002",
            "MOLIP_NOT_FOUND: Push subscription",
          );
        }
        owned = true;
        return Response.json(stored);
      },
    },
  }, async (routes) => {
    const put = (changes: JsonObject) =>
      routes.send(
        apiRequest("PUT", "/push/subscriptions", {
          body: { ...body, ...changes },
        }),
      );

    // Start-up sync on a browser this account never turned on, or one
    // another account owns.
    const unknown = await put({ refresh_only: true });
    assert(unknown.status === 404);
    const text = await unknown.text();
    assertSameJson(JSON.parse(text).error, {
      code: "not_found",
      message: "Push subscription not found",
    });
    assert(!text.includes(body.endpoint as string));
    assert(!text.includes(receiver.auth));

    // The click, start-up sync, and a client that sends no flag.
    for (
      const changes of [{ refresh_only: false }, { refresh_only: true }, {}]
    ) {
      const response = await put(changes);
      assert(response.status === 200, JSON.stringify(changes));
      assertSameJson(await response.json(), { subscription: stored });
    }
    const calls = routes.rpcCalls();
    assertSameJson(
      calls.map((call) => call.args.refresh_only),
      [true, false, true, false],
    );
    for (const call of calls) {
      assertSameJson(call.args, {
        endpoint: body.endpoint,
        p256dh: receiver.publicKey,
        auth_secret: receiver.auth,
        expires_at: null,
        refresh_only: call.args.refresh_only,
      });
    }

    for (const refreshOnly of ["true", 1, 0, null, [], {}]) {
      const rejected = await put({ refresh_only: refreshOnly });
      assert(rejected.status === 422, JSON.stringify(refreshOnly));
      assert(await errorCode(rejected) === "validation_error");
    }
    assert(
      routes.rpcCalls().length === 4,
      "invalid input reached the database",
    );
  });
});

Deno.test("turning a device off works before the current legal consent", async () => {
  const deletions: JsonObject[] = [];
  await withRoutes(pushEnvironment(), {
    legalConsent: false,
    rpc: {
      api_delete_push_subscription: (args) => {
        deletions.push(args);
        return args.subscription_id === PUSH_SUBSCRIPTION_ID
          ? new Response(null, { status: 204 })
          : postgrestError(404, "P0002", "MOLIP_NOT_FOUND: Push subscription");
      },
    },
  }, async (routes) => {
    const removed = await routes.send(
      apiRequest("DELETE", `/push/subscriptions/${PUSH_SUBSCRIPTION_ID}`),
    );
    assert(removed.status === 204);
    assert(await removed.text() === "");

    const missing = await routes.send(
      apiRequest(
        "DELETE",
        "/push/subscriptions/00000000-0000-4000-8000-000000000000",
      ),
    );
    assert(missing.status === 404);
    assert(await errorCode(missing) === "not_found");

    const malformed = await routes.send(
      apiRequest("DELETE", "/push/subscriptions/not-a-uuid"),
    );
    assert(malformed.status === 422);
    assert(await errorCode(malformed) === "validation_error");

    const wrongMethod = await routes.send(
      apiRequest("GET", `/push/subscriptions/${PUSH_SUBSCRIPTION_ID}`),
    );
    assert(wrongMethod.status === 405);
    assert(wrongMethod.headers.get("allow") === "DELETE");

    assertSameJson(deletions, [
      { subscription_id: PUSH_SUBSCRIPTION_ID },
      { subscription_id: "00000000-0000-4000-8000-000000000000" },
    ]);
    assert(routes.consentChecks() === 0, "the consent gate was consulted");
  });
});

Deno.test("withdrawing the server AI consent works before the current legal consent", async () => {
  const planGeneration = {
    PLAN_GENERATION_ENABLED: "true",
    ANTHROPIC_API_KEY: "test-model-key",
  };
  await withRoutes(planGeneration, {
    legalConsent: false,
    rpc: {
      api_withdraw_plan_generation_consent: () =>
        new Response(null, { status: 204 }),
    },
  }, async (routes) => {
    const health = await routes.send(apiRequest("GET", "/health"));
    assert((await health.json()).capabilities.plan_generation === true);

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const withdrawn = await routes.send(
        apiRequest("DELETE", "/plans/generation/consent"),
      );
      assert(withdrawn.status === 204);
      assert(await withdrawn.text() === "");
    }
    assertSameJson(routes.rpcCalls(), [
      { name: "api_withdraw_plan_generation_consent", args: {} },
      { name: "api_withdraw_plan_generation_consent", args: {} },
    ]);
    assert(routes.consentChecks() === 0, "the consent gate was consulted");

    // Giving consent still needs the current legal documents.
    const accept = await routes.send(
      apiRequest("POST", "/plans/generation/consent", {
        body: { version: "2026-11-01" },
      }),
    );
    assert(accept.status === 403);
    assert(await errorCode(accept) === "consent_required");
  });
});

Deno.test("a repeated PUT for the same browser answers the stored device's id", async () => {
  const { body } = await browserSubscription();
  const rows = new Map<string, JsonObject>();
  await withRoutes(pushEnvironment(), {
    rpc: {
      // An upsert by endpoint, as api_upsert_push_subscription does.
      api_upsert_push_subscription: (args) => {
        const endpoint = args.endpoint as string;
        const existing = rows.get(endpoint);
        const row = existing
          ? { ...existing, updated_at: "2027-03-02T08:00:00+00:00" }
          : {
            id: PUSH_SUBSCRIPTION_ID,
            created_at: "2027-03-01T23:00:00+00:00",
            updated_at: "2027-03-01T23:00:00+00:00",
          };
        rows.set(endpoint, row);
        return Response.json(row);
      },
    },
  }, async (routes) => {
    const put = async () =>
      (await routes.send(apiRequest("PUT", "/push/subscriptions", { body })))
        .json();
    const first = await put();
    const second = await put();
    assert(first.subscription.id === PUSH_SUBSCRIPTION_ID);
    assert(second.subscription.id === first.subscription.id);
    assert(second.subscription.updated_at !== first.subscription.updated_at);
    const calls = routes.rpcCalls();
    assert(calls.length === 2);
    assertSameJson(calls[1].args, calls[0].args);
  });
});

Deno.test("after withdrawal the plan generation status reads consent as not accepted", async () => {
  let accepted = true;
  const status = () => ({
    consent: { version: "2026-11-01", accepted },
    quota: { limit: 5, used: 0, remaining: 5, usage_date: "2027-03-02" },
  });
  await withRoutes({
    PLAN_GENERATION_ENABLED: "true",
    ANTHROPIC_API_KEY: "test-model-key",
  }, {
    rpc: {
      api_plan_generation_status: () => Response.json(status()),
      api_withdraw_plan_generation_consent: () => {
        accepted = false;
        return new Response(null, { status: 204 });
      },
    },
  }, async (routes) => {
    const before = await routes.send(apiRequest("GET", "/plans/generation"));
    assert((await before.json()).consent.accepted === true);
    const withdrawn = await routes.send(
      apiRequest("DELETE", "/plans/generation/consent"),
    );
    assert(withdrawn.status === 204);
    const after = await routes.send(apiRequest("GET", "/plans/generation"));
    assert(after.status === 200);
    assertSameJson(await after.json(), {
      consent: { version: "2026-11-01", accepted: false },
      quota: { limit: 5, used: 0, remaining: 5, usage_date: "2027-03-02" },
    });
    assertSameJson(routes.rpcCalls().map((call) => call.name), [
      "api_plan_generation_status",
      "api_withdraw_plan_generation_consent",
      "api_plan_generation_status",
    ]);
  });
});

Deno.test("the CORS preflight allows PUT for device subscriptions", async () => {
  await withRoutes(pushEnvironment(), {}, async (routes) => {
    const response = await routes.send(
      new Request(`${API_BASE}/push/subscriptions`, {
        method: "OPTIONS",
        headers: {
          origin: "https://www.molip.app",
          "access-control-request-method": "PUT",
        },
      }),
    );
    assert(response.status === 204);
    const methods = response.headers.get("access-control-allow-methods") ?? "";
    assert(methods.split(", ").includes("PUT"), methods);
    assert(
      response.headers.get("access-control-allow-origin") ===
        "https://www.molip.app",
    );
  });
});

Deno.test("a JSON body may use a route's own size limit", async () => {
  const body = JSON.stringify({ text: "x".repeat(100 * 1024) });
  const request = () =>
    new Request("https://api.example.com/api/v1/internal/push/dispatch", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
    });
  try {
    await readJsonObject(request());
    throw new Error("expected the default limit to refuse 100 KiB");
  } catch (error) {
    assert(error instanceof ApiError && error.status === 413);
  }
  const parsed = await readJsonObject(request(), { maxBytes: 256 * 1024 });
  assert((parsed.text as string).length === 100 * 1024);
});

Deno.test("the dispatch secret is compared in full", async () => {
  assert(await dispatchSecretMatches(DISPATCH_SECRET, DISPATCH_SECRET));
  const lastChanged = `${DISPATCH_SECRET.slice(0, -1)}${
    DISPATCH_SECRET.endsWith("A") ? "B" : "A"
  }`;
  for (
    const given of [
      lastChanged,
      DISPATCH_SECRET.slice(0, -1),
      `${DISPATCH_SECRET}A`,
      "",
      null,
    ]
  ) {
    assert(!await dispatchSecretMatches(given, DISPATCH_SECRET));
  }
  assert(!await dispatchSecretMatches("", ""));
});

Deno.test("dispatch refuses callers without the shared secret before reading the batch", async () => {
  const receiver = await testReceiver();
  const batch = {
    batch_id: PUSH_BATCH_ID,
    not_after: notAfterText(),
    messages: [dispatchMessage(receiver)],
  };
  const lastChanged = `${DISPATCH_SECRET.slice(0, -1)}${
    DISPATCH_SECRET.endsWith("A") ? "B" : "A"
  }`;
  await withRoutes(pushEnvironment(), {
    pushService: () => new Response(null, { status: 201 }),
  }, async (routes) => {
    for (
      const request of [
        dispatchRequest(batch, null),
        dispatchRequest(batch, lastChanged),
        dispatchRequest(batch, DISPATCH_SECRET.slice(0, -1)),
        dispatchRequest("{not json", lastChanged),
        // A signed-in user is not the database.
        apiRequest("POST", "/internal/push/dispatch", { body: batch }),
      ]
    ) {
      const response = await routes.send(request);
      assert(response.status === 401, `answered ${response.status}`);
      assert(await errorCode(response) === "unauthorized");
    }
    const wrongMethod = await routes.send(
      dispatchRequest(undefined, DISPATCH_SECRET, "GET"),
    );
    assert(wrongMethod.status === 405);
    assertSameJson(routes.pushCalls(), []);
    assertSameJson(routes.databaseCalls(), []);
  });
});

Deno.test("dispatch refuses a batch that breaks the contract and sends nothing", async () => {
  const receiver = await testReceiver();
  const message = dispatchMessage(receiver);
  const batch = {
    batch_id: PUSH_BATCH_ID,
    not_after: notAfterText(),
    messages: [message],
  };
  const withMessage = (changes: Record<string, unknown>) => ({
    ...batch,
    messages: [{ ...message, ...changes }],
  });
  const withoutBatchId: Record<string, unknown> = { ...batch };
  delete withoutBatchId.batch_id;
  const withoutTitle: Record<string, unknown> = { ...message };
  delete withoutTitle.title;
  await withRoutes(pushEnvironment(), {
    pushService: () => new Response(null, { status: 201 }),
  }, async (routes) => {
    for (
      const invalid of [
        { ...batch, extra: true },
        withoutBatchId,
        { ...batch, batch_id: "not-a-uuid" },
        { ...batch, messages: [] },
        { ...batch, messages: {} },
        {
          ...batch,
          messages: Array.from({ length: 51 }, () => dispatchMessage(receiver)),
        },
        { ...batch, messages: [message, { ...message }] },
        { ...batch, messages: ["message"] },
        withMessage({ user_id: PUSH_USER_ID }),
        { ...batch, messages: [withoutTitle] },
        withMessage({ delivery_id: "1" }),
        withMessage({ task_id: null }),
        withMessage({
          endpoint: `https://fcm.googleapis.com/${"a".repeat(998)}`,
        }),
        withMessage({ p256dh: receiver.publicKey.slice(1) }),
        withMessage({ auth: `${receiver.auth}A` }),
        withMessage({ locale: "fr" }),
        withMessage({ time_zone: "" }),
        withMessage({ title: "가".repeat(101) }),
        withMessage({ title: "" }),
        withMessage({ title: 42 }),
        withMessage({ starts_at: "2027-03-02 00:00" }),
        withMessage({ offset_minutes: -1 }),
        withMessage({ offset_minutes: 525_601 }),
        withMessage({ offset_minutes: 1.5 }),
      ]
    ) {
      const response = await routes.send(dispatchRequest(invalid));
      assert(
        response.status === 422,
        `${JSON.stringify(invalid).slice(0, 100)} answered ${response.status}`,
      );
      assert(await errorCode(response) === "validation_error");
    }

    const oversized = await routes.send(
      dispatchRequest({ ...batch, padding: "x".repeat(256 * 1024) }),
    );
    assert(oversized.status === 413);
    const wrongType = await routes.send(
      apiRequest("POST", "/internal/push/dispatch", {
        body: JSON.stringify(batch),
        signedIn: false,
        headers: {
          "content-type": "text/plain",
          "x-molip-dispatch-secret": DISPATCH_SECRET,
        },
      }),
    );
    assert(wrongType.status === 415);
    assertSameJson(routes.pushCalls(), []);
  });
});

Deno.test("dispatch refuses a batch whose not_after is missing, malformed, past or too far ahead", async () => {
  const receiver = await testReceiver();
  const message = dispatchMessage(receiver);
  const format =
    "not_after must be a UTC time in the form YYYY-MM-DDTHH:MM:SSZ";
  await withRoutes(pushEnvironment(), {
    pushService: () => new Response(null, { status: 201 }),
  }, async (routes) => {
    const soon = notAfterText();
    const cases: Array<[unknown, string]> = [
      [undefined, format],
      [null, format],
      [Date.now() + 60_000, format],
      [soon.replace("Z", ".000Z"), format],
      [soon.replace("Z", "+00:00"), format],
      [soon.replace("Z", "z"), format],
      [soon.replace("T", " "), format],
      [`${soon.slice(0, 16)}Z`, format],
      // pg_net held the request until its reminders were no longer due.
      [notAfterText(-10_000), "not_after has passed"],
      [
        notAfterText(PUSH_DISPATCH_MAX_LEAD_MS + 10_000),
        "not_after is more than 5 minutes ahead",
      ],
    ];
    for (const [notAfter, reason] of cases) {
      const batch: JsonObject = {
        batch_id: PUSH_BATCH_ID,
        messages: [message],
      };
      if (notAfter !== undefined) batch.not_after = notAfter;
      const response = await routes.send(dispatchRequest(batch));
      assert(
        response.status === 422,
        `${JSON.stringify(notAfter)} answered ${response.status}`,
      );
      assertSameJson((await response.json()).error, {
        code: "validation_error",
        message: reason,
      });
    }
    assertSameJson(routes.pushCalls(), []);

    // Just inside both limits.
    for (const ahead of [5_000, PUSH_DISPATCH_MAX_LEAD_MS - 10_000]) {
      const response = await routes.send(dispatchRequest({
        batch_id: PUSH_BATCH_ID,
        not_after: notAfterText(ahead),
        messages: [dispatchMessage(receiver)],
      }));
      assert(response.status === 200, `answered ${response.status}`);
      const { results } = await response.json();
      assert(results.length === 1 && results[0].outcome === "sent");
    }
    assert(routes.pushCalls().length === 2);
    assertSameJson(routes.databaseCalls(), []);
  });
});

Deno.test("not_after is accepted from five minutes before it until the moment it names", async () => {
  const receiver = await testReceiver();
  const batch = {
    batch_id: PUSH_BATCH_ID,
    not_after: "2027-03-02T00:00:00Z",
    messages: [dispatchMessage(receiver)],
  };
  const limit = Date.UTC(2027, 2, 2);
  const refusal = (changes: JsonObject, now: number): string | null => {
    try {
      parsePushDispatch({ ...batch, ...changes }, now);
      return null;
    } catch (error) {
      assert(error instanceof ApiError, "expected ApiError");
      assert(error.status === 422 && error.code === "validation_error");
      return error.message;
    }
  };

  assert(refusal({}, limit) === null);
  assert(refusal({}, limit + 1) === "not_after has passed");
  assert(refusal({}, limit - PUSH_DISPATCH_MAX_LEAD_MS) === null);
  assert(
    refusal({}, limit - PUSH_DISPATCH_MAX_LEAD_MS - 1) ===
      "not_after is more than 5 minutes ahead",
  );
  assert(PUSH_DISPATCH_MAX_LEAD_MS === 5 * 60 * 1000);

  // Impossible times are malformed, not merely early or late.
  for (
    const [notAfter, now] of [
      ["2027-02-29T00:00:00Z", Date.UTC(2027, 1, 28, 23, 59, 30)],
      ["2027-03-01T24:00:00Z", Date.UTC(2027, 2, 1, 23, 59, 30)],
      ["2027-03-01T23:59:60Z", Date.UTC(2027, 2, 1, 23, 59, 30)],
      ["2027-13-01T00:00:00Z", limit],
    ] as const
  ) {
    assert(
      refusal({ not_after: notAfter }, now) ===
        "not_after must be a UTC time in the form YYYY-MM-DDTHH:MM:SSZ",
      notAfter,
    );
  }
});

Deno.test("dispatch accepts the largest batch the database can build", async () => {
  const receiver = await testReceiver();
  // Fifty messages with 1024-character endpoints and 100-character titles:
  // more than the 64 KiB other routes allow.
  const messages = Array.from(
    { length: 50 },
    (_, index) =>
      dispatchMessage(receiver, {
        endpoint: `https://fcm.googleapis.com/fcm/send/${index}-`.padEnd(
          1024,
          "x",
        ),
        title: "가".repeat(100),
      }),
  );
  const body = JSON.stringify({
    batch_id: PUSH_BATCH_ID,
    not_after: notAfterText(),
    messages,
  });
  assert(textBytes(body).length > 64 * 1024);
  assert(textBytes(body).length < 256 * 1024);
  await withRoutes(pushEnvironment(), {
    pushService: () => new Response(null, { status: 201 }),
  }, async (routes) => {
    const response = await routes.send(dispatchRequest(body));
    assert(response.status === 200);
    const { results } = await response.json();
    assert(results.length === 50);
    assert(
      results.every((result: { outcome: string }) => result.outcome === "sent"),
    );
    assert(routes.pushCalls().length === 50);
  });
});

Deno.test("dispatch encrypts each reminder for its device and answers outcomes only", async () => {
  const devices = [
    {
      endpoint: "https://fcm.googleapis.com/fcm/send/device-sent",
      status: 201,
      outcome: "sent",
      title: "보고서 초안",
    },
    {
      endpoint: "https://web.push.apple.com/device-gone",
      status: 410,
      outcome: "gone",
      title: null,
    },
    {
      endpoint: "https://updates.push.services.mozilla.com/wpush/v2/busy",
      status: 503,
      outcome: "retry",
      title: "운동하기",
    },
    {
      endpoint: "https://wns2-par02p.notify.windows.com/w/?token=refused",
      status: 400,
      outcome: "failed",
      title: "독서",
    },
    {
      endpoint: "https://push.example.com/not-a-push-service",
      status: null,
      outcome: "failed",
      title: "이메일 정리",
    },
  ];
  const receivers = await Promise.all(devices.map(() => testReceiver()));
  const messages = devices.map((device, index) =>
    dispatchMessage(receivers[index], {
      endpoint: device.endpoint,
      title: device.title,
    })
  );
  const statusFor = new Map(
    devices.map((device) => [device.endpoint, device.status]),
  );

  await withRoutes(pushEnvironment(), {
    pushService: (call) =>
      new Response(null, { status: statusFor.get(call.url.href) ?? 599 }),
  }, async (routes) => {
    const response = await routes.send(
      dispatchRequest({
        batch_id: PUSH_BATCH_ID,
        not_after: notAfterText(),
        messages,
      }),
    );
    assert(response.status === 200);
    const text = await response.text();
    assertSameJson(JSON.parse(text), {
      results: devices.map((device, index) => ({
        delivery_id: messages[index].delivery_id,
        outcome: device.outcome,
        http_status: device.status,
      })),
    });
    for (const message of messages) {
      for (
        const value of [message.endpoint, message.p256dh, message.auth]
      ) {
        assert(!text.includes(value), "the answer carried a device secret");
      }
      if (message.title) assert(!text.includes(message.title));
    }

    // The service outside the allowlist was never contacted.
    const calls = routes.pushCalls();
    assertSameJson(
      calls.map((call) => call.url.href).sort(),
      devices.slice(0, 4).map((device) => device.endpoint).sort(),
    );
    assertSameJson(routes.databaseCalls(), []);

    const verifier = await crypto.subtle.importKey(
      "raw",
      base64UrlDecode(PUSH_KEYS.publicKey),
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    for (const call of calls) {
      const index = devices.findIndex((device) =>
        device.endpoint === call.url.href
      );
      assert(call.method === "POST");
      assert(call.redirect === "manual");
      assert(call.headers.get("ttl") === "600");
      assert(call.headers.get("urgency") === "high");
      assert(call.headers.get("content-encoding") === "aes128gcm");
      const vapid =
        /^vapid t=([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+), k=([A-Za-z0-9_-]+)$/
          .exec(call.headers.get("authorization") ?? "");
      assert(vapid, "VAPID authorization");
      assert(vapid[4] === PUSH_KEYS.publicKey);
      const claims = JSON.parse(decodedText(vapid[2]));
      assert(claims.aud === call.url.origin);
      assert(claims.sub === "https://www.molip.app");
      assert(claims.exp <= Date.now() / 1000 + 24 * 60 * 60);
      assert(
        await crypto.subtle.verify(
          { name: "ECDSA", hash: "SHA-256" },
          verifier,
          base64UrlDecode(vapid[3]),
          textBytes(`${vapid[1]}.${vapid[2]}`),
        ),
      );

      const payload = JSON.parse(
        await decryptPushMessage(call.body, receivers[index]),
      );
      assertSameJson(payload, reminderNotification(messages[index]));
    }
    const first = calls.find((call) => call.url.href === devices[0].endpoint);
    assert(first);
    assertSameJson(
      JSON.parse(await decryptPushMessage(first.body, receivers[0])),
      {
        v: 1,
        title: "보고서 초안",
        body: "오전 9:00에 시작해요",
        tag: `task-${PUSH_TASK_ID}`,
        url: "/today",
        lang: "ko",
      },
    );

    const summaries = routes.logs.filter((line) =>
      line.includes('"push_dispatch"')
    );
    assert(summaries.length === 1);
    const summary = JSON.parse(summaries[0]);
    assertSameJson(
      { ...summary, request_id: undefined },
      {
        request_id: undefined,
        category: "push_dispatch",
        messages: 5,
        sent: 1,
        gone: 1,
        retry: 1,
        failed: 2,
      },
    );
    for (const line of routes.logs) {
      for (const message of messages) {
        assert(!line.includes(message.endpoint), "logged an endpoint");
        assert(!line.includes(message.p256dh), "logged a device key");
        if (message.title) assert(!line.includes(message.title));
      }
    }
  });
});

Deno.test("dispatch keeps ten pushes in flight and starts none after its deadline", async () => {
  const receiver = await testReceiver();
  const messages = Array.from(
    { length: 25 },
    () => dispatchMessage(receiver),
  );
  let clock = 0;
  let requests = 0;
  let inFlight = 0;
  let mostInFlight = 0;
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const pending = dispatchPushMessages(messages, {
    vapid: { ...PUSH_KEYS, subject: "https://www.molip.app" },
    deadline: 20_000,
    now: () => clock,
    fetch: async () => {
      requests += 1;
      inFlight += 1;
      mostInFlight = Math.max(mostInFlight, inFlight);
      await gate;
      inFlight -= 1;
      return new Response(null, { status: 201 });
    },
  });
  for (let turn = 0; turn < 500 && requests < 10; turn += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert(requests === 10, `expected 10 pushes in flight, saw ${requests}`);
  assert(mostInFlight === 10);

  // The deadline passes while the first ten are still out.
  clock = 20_000;
  release();
  const results = await pending;
  assert(requests === 10, "a push started after the deadline");
  assertSameJson(
    results.map((result) => result.delivery_id),
    messages.map((message) => message.delivery_id),
  );
  assert(results.slice(0, 10).every((result) => result.outcome === "sent"));
  assertSameJson(
    results.slice(10),
    messages.slice(10).map((message) => ({
      delivery_id: message.delivery_id,
      outcome: "retry",
      http_status: null,
    })),
  );

  // A push service that does not answer in time is retried later.
  const [timedOut] = await dispatchPushMessages([dispatchMessage(receiver)], {
    vapid: { ...PUSH_KEYS, subject: "https://www.molip.app" },
    deadline: Number.POSITIVE_INFINITY,
    timeoutMs: 5,
    fetch: (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("aborted", "AbortError"));
        });
      }),
  });
  assert(timedOut.outcome === "retry" && timedOut.http_status === null);

  // Keys a browser could never decrypt with count against the device.
  const [broken] = await dispatchPushMessages([
    dispatchMessage(receiver, {
      p256dh: base64UrlEncode(new Uint8Array([4, ...new Array(64).fill(1)])),
    }),
  ], {
    vapid: { ...PUSH_KEYS, subject: "https://www.molip.app" },
    deadline: Number.POSITIVE_INFINITY,
    fetch: () => Promise.reject(new Error("must not be called")),
  });
  assert(broken.outcome === "failed" && broken.http_status === null);
});

// Upstream deadlines: the wrapper alone, inside supabase-js, and through the
// real router.

/** Replaces the global fetch, which the wrapper reads on every call. */
async function withGlobalFetch(
  fake: typeof fetch,
  run: () => Promise<void>,
): Promise<void> {
  const realFetch = globalThis.fetch;
  globalThis.fetch = fake;
  try {
    await run();
  } finally {
    globalThis.fetch = realFetch;
  }
}

/** A fetch that never answers and ignores its signal, and counts calls. */
function silentFetch(): { fetch: typeof fetch; calls(): number } {
  let calls = 0;
  return {
    fetch: () => {
      calls += 1;
      return new Promise<Response>(() => {});
    },
    calls: () => calls,
  };
}

function isAbortError(error: unknown, message: string): boolean {
  return error instanceof DOMException && error.name === "AbortError" &&
    error.message === message;
}

const isDeadline = (error: unknown) =>
  isAbortError(error, UPSTREAM_DEADLINE_MESSAGE);

interface TestClock {
  /** Moves the clock forward once. */
  advance(ms: number): void;
  /** Moves the clock forward by `ms` on every later read. */
  advanceOnEveryRead(ms: number): void;
}

/**
 * Replaces performance.now(), which the request context and the deadlines
 * read, for one test. Timers keep real time, so no test waits for seconds.
 */
async function withClock(
  run: (clock: TestClock) => Promise<void>,
): Promise<void> {
  const realNow = performance.now;
  let offset = 0;
  let step = 0;
  performance.now = () => {
    offset += step;
    return realNow.call(performance) + offset;
  };
  try {
    await run({
      advance: (ms) => {
        offset += ms;
      },
      advanceOnEveryRead: (ms) => {
        step = ms;
      },
    });
  } finally {
    performance.now = realNow;
  }
}

/** The structured lines errorResponse wrote for 5xx answers. */
function errorLogs(logs: string[]): Array<Record<string, unknown>> {
  return logs.flatMap((line) => {
    try {
      const record = JSON.parse(line);
      return typeof record === "object" && record !== null &&
          typeof record.category === "string" &&
          typeof record.status === "number" && typeof record.code === "string"
        ? [record]
        : [];
    } catch {
      return [];
    }
  });
}

Deno.test("an upstream call that never answers ends at its deadline as an AbortError", async () => {
  const silent = silentFetch();
  await withGlobalFetch(
    silent.fetch,
    async () => {
      const started = performance.now();
      await rejectsWith(
        () =>
          upstreamFetch(null, { callTimeoutMs: 20 })(
            `${TEST_DATABASE_URL}/rest/v1/rpc/api_require_current_consent`,
            { method: "POST" },
          ),
        isDeadline,
      );
      assert(silent.calls() === 1);

      // What is left of the budget caps a longer per-call limit.
      await rejectsWith(
        () =>
          upstreamFetch(performance.now() + 20, { callTimeoutMs: 60_000 })(
            TEST_DATABASE_URL,
          ),
        isDeadline,
      );
      assert(silent.calls() === 2);
      assert(performance.now() - started < 1_000, "a deadline was late");

      // A call that would start after the budget never reaches the network.
      await rejectsWith(
        () => upstreamFetch(performance.now() - 1)(TEST_DATABASE_URL),
        isDeadline,
      );
      assert(silent.calls() === 2, "a call started after the budget");
    },
  );
});

Deno.test("a caller's abort keeps the caller's reason and is not a deadline", async () => {
  const silent = silentFetch();
  await withGlobalFetch(
    silent.fetch,
    async () => {
      const reason = new Error("the caller gave up");
      const before = new AbortController();
      before.abort(reason);
      await rejectsWith(
        () => upstreamFetch(null)(TEST_DATABASE_URL, { signal: before.signal }),
        (error) => error === reason,
      );
      assert(silent.calls() === 0);

      const during = new AbortController();
      const pending = upstreamFetch(null)(TEST_DATABASE_URL, {
        signal: during.signal,
      });
      during.abort(reason);
      await rejectsWith(() => pending, (error) => error === reason);
      assert(silent.calls() === 1);
    },
  );
});

Deno.test("near the end of the budget a failure is not left to postgrest-js to retry", async () => {
  const outage = new TypeError("PRIVATE connection reset");
  let answer: () => Promise<Response> = () => Promise.reject(outage);
  let cancelled = 0;
  const unavailable = (status: number, retryAfter: string | null) =>
    new Response(
      new ReadableStream({
        cancel() {
          cancelled += 1;
        },
      }),
      {
        status,
        headers: retryAfter === null
          ? undefined
          : { "retry-after": retryAfter },
      },
    );
  const isFailed = (error: unknown) =>
    isAbortError(error, UPSTREAM_FETCH_FAILED_MESSAGE);
  await withGlobalFetch(() => answer(), async () => {
    // A rejected fetch: postgrest-js would back off up to 4 s before a retry.
    await rejectsWith(
      () => upstreamFetch(performance.now() + 3_000)(TEST_DATABASE_URL),
      isFailed,
    );
    await rejectsWith(
      () =>
        upstreamFetch(performance.now() + UPSTREAM_REQUEST_BUDGET_MS)(
          TEST_DATABASE_URL,
        ),
      (error) => error === outage,
    );

    // A GET answered 503 or 520, with or without Retry-After.
    for (
      const { status, retryAfter, remainingMs } of [
        { status: 503, retryAfter: null, remainingMs: 3_000 },
        { status: 520, retryAfter: null, remainingMs: 3_000 },
        { status: 503, retryAfter: "5", remainingMs: 4_500 },
      ]
    ) {
      answer = () => Promise.resolve(unavailable(status, retryAfter));
      await rejectsWith(
        () =>
          upstreamFetch(performance.now() + remainingMs)(TEST_DATABASE_URL, {
            method: "GET",
          }),
        isFailed,
      );
    }
    assert(cancelled === 3, "an abandoned answer kept its connection");

    // Answers postgrest-js returns as they are, or retries in time, pass.
    for (
      const { method, retryAfter, remainingMs } of [
        { method: "GET", retryAfter: null, remainingMs: 12_000 },
        { method: "GET", retryAfter: "1", remainingMs: 3_000 },
        { method: "POST", retryAfter: null, remainingMs: 3_000 },
      ]
    ) {
      const response = unavailable(503, retryAfter);
      answer = () => Promise.resolve(response);
      const passed = await upstreamFetch(performance.now() + remainingMs)(
        TEST_DATABASE_URL,
        { method },
      );
      assert(passed === response, `${method} ${retryAfter} was replaced`);
      await passed.body?.cancel();
    }
  });
});

Deno.test("a finished upstream call leaves no timer or abort listener behind", async () => {
  const answer = new Response("[]");
  let forwarded: RequestInit | undefined;
  await withGlobalFetch((_input, init) => {
    forwarded = init;
    return Promise.resolve(answer);
  }, async () => {
    const caller = new AbortController();
    const response = await upstreamFetch(
      performance.now() + UPSTREAM_REQUEST_BUDGET_MS,
    )(`${TEST_DATABASE_URL}/rest/v1/profiles`, {
      method: "GET",
      headers: { apikey: "test-publishable-key" },
      signal: caller.signal,
    });
    assert(response === answer);
    assert(forwarded?.method === "GET");
    assert(
      new Headers(forwarded?.headers).get("apikey") === "test-publishable-key",
    );
    // The call ran on its own signal, which a later abort no longer reaches.
    assert(forwarded?.signal && forwarded.signal !== caller.signal);
    caller.abort();
    assert(forwarded.signal.aborted === false, "the listener was left behind");
  });
  // Deno's op sanitizer fails this test if the 8 s call timer still runs.
});

Deno.test("supabase-js turns a deadline into one aborted call for PostgREST and Auth", async () => {
  const silent = silentFetch();
  await withGlobalFetch(
    silent.fetch,
    async () => {
      const client = createClient(TEST_DATABASE_URL, "test-publishable-key", {
        global: { fetch: upstreamFetch(null, { callTimeoutMs: 20 }) },
        auth: {
          autoRefreshToken: false,
          detectSessionInUrl: false,
          persistSession: false,
        },
      });
      // rpc() is a POST.
      const write = await client.rpc("api_current_consent_status");
      assert(write.error?.code === "", JSON.stringify(write.error));
      assert(write.error.message === POSTGREST_DEADLINE_MESSAGE);
      assert(silent.calls() === 1);
      assert(databaseError(write.error).logCategory === "upstream_timeout");

      // postgrest-js retries a failed GET after 1, 2 and 4 s, unless the
      // failure is an AbortError.
      const started = performance.now();
      const read = await client.from("profiles").select("timezone")
        .maybeSingle();
      assert(read.error?.code === "", JSON.stringify(read.error));
      assert(read.error.message === POSTGREST_DEADLINE_MESSAGE);
      assert(
        silent.calls() === 2,
        `the GET was sent ${silent.calls() - 1} times`,
      );
      assert(performance.now() - started < 900, "the GET was retried");

      // An HS256 token makes getClaims ask Auth's GET /user.
      const claims = await client.auth.getClaims(testAccessToken());
      assert(
        claims.error?.name === "AuthRetryableFetchError",
        String(claims.error),
      );
      assert(claims.error.status === 0);
      assert(claims.error.message === UPSTREAM_DEADLINE_MESSAGE);
      assert(silent.calls() === 3);
    },
  );
});

Deno.test("a call that would start after the request budget answers 503 without reaching the database", async () => {
  await withClock(async (clock) => {
    await withRoutes({}, {
      // Auth answers just after the budget ends.
      user: () => {
        clock.advance(UPSTREAM_REQUEST_BUDGET_MS + 1);
        return signedInUser();
      },
    }, async (routes) => {
      const response = await routes.send(apiRequest("GET", "/tasks"));
      assert(response.status === 503, `answered ${response.status}`);
      assert(response.headers.get("retry-after") === "3");
      assert(await errorCode(response) === "unavailable");
      assert(routes.consentChecks() === 0, "the consent gate was sent");
      assertSameJson(routes.rpcCalls(), []);
      const logged = errorLogs(routes.logs);
      assert(logged.length === 1, JSON.stringify(logged));
      assert(logged[0].category === "upstream_timeout");
      assert(logged[0].status === 503 && logged[0].code === "unavailable");
    });
  });
});

Deno.test("Auth past the request budget answers 503 authentication_unavailable", async () => {
  await withRoutes({}, {}, async (routes) => {
    // Every read of the clock moves past the whole budget, so it is spent
    // before authentication could start.
    await withClock(async (clock) => {
      clock.advanceOnEveryRead(UPSTREAM_REQUEST_BUDGET_MS + 1);
      const response = await routes.send(apiRequest("GET", "/tasks"));
      assert(response.status === 503, `answered ${response.status}`);
      assert(response.headers.get("retry-after") === "3");
      assert(await errorCode(response) === "authentication_unavailable");
    });
    assertSameJson(routes.databaseCalls(), []);
    const logged = errorLogs(routes.logs);
    assert(logged.length === 1, JSON.stringify(logged));
    assert(logged[0].category === "upstream_timeout");
  });

  // An Auth outage that does answer keeps its 503 and its old category.
  await withRoutes({}, {
    user: () => new Response("{}", { status: 503 }),
  }, async (routes) => {
    const response = await routes.send(apiRequest("GET", "/tasks"));
    assert(response.status === 503, `answered ${response.status}`);
    assert(response.headers.get("retry-after") === "3");
    assert(await errorCode(response) === "authentication_unavailable");
    assert(routes.databaseCalls().length === 1, "Auth was asked again");
    const logged = errorLogs(routes.logs);
    assert(logged.length === 1, JSON.stringify(logged));
    assert(logged[0].category === "ApiError");
  });
});

Deno.test("GET /auth/me lets the identity check answer before the profile row", async () => {
  const consent = {
    consent_required: false,
    consent_version: "2026-08-02",
    required_version: "2026-08-02",
    accepted_at: "2026-08-02T00:00:00+00:00",
  };
  const row = {
    timezone: "Asia/Seoul",
    locale: "ko",
    preferences_initialized: true,
  };
  const deleted = () =>
    postgrestError(
      403,
      "28000",
      "MOLIP_AUTH: Authenticated account no longer exists",
    );
  const cases: Array<{
    name: string;
    consent: () => Response;
    profiles: () => Response;
    status: number;
    code: string;
    category: string | null;
  }> = [
    {
      name: "deleted account",
      consent: deleted,
      profiles: () => Response.json([]),
      status: 401,
      code: "unauthorized",
      category: null,
    },
    {
      name: "deleted account while profile reads fail",
      consent: deleted,
      // Retry-After: 0 keeps postgrest-js's GET retries immediate.
      profiles: () =>
        Response.json({
          code: "PGRST001",
          message: "PRIVATE pool error",
          details: null,
          hint: null,
        }, { status: 503, headers: { "retry-after": "0" } }),
      status: 401,
      code: "unauthorized",
      category: null,
    },
    {
      name: "account without its profile row",
      consent: () =>
        postgrestError(
          403,
          "28000",
          "MOLIP_PROFILE_MISSING: Authenticated profile is unavailable",
        ),
      profiles: () => Response.json([]),
      status: 500,
      code: "profile_missing",
      category: "database:profile_missing",
    },
    {
      name: "readable consent but no profile row",
      consent: () => Response.json(consent),
      profiles: () => Response.json([]),
      status: 500,
      code: "profile_missing",
      category: "ApiError",
    },
  ];
  for (const item of cases) {
    await withRoutes({}, {
      rpc: { api_current_consent_status: item.consent },
      tables: { profiles: item.profiles },
    }, async (routes) => {
      const response = await routes.send(apiRequest("GET", "/auth/me"));
      assert(
        response.status === item.status,
        `${item.name}: ${response.status}`,
      );
      assert(await errorCode(response) === item.code, item.name);
      const logged = errorLogs(routes.logs);
      if (item.category === null) {
        assertSameJson(logged, [], `${item.name} was logged`);
      } else {
        assert(
          logged.length === 1 && logged[0].category === item.category,
          `${item.name}: ${JSON.stringify(logged)}`,
        );
      }
      assertSameJson(
        routes.rpcCalls().map((call) => call.name),
        ["api_current_consent_status"],
      );
      assert(
        routes.databaseCalls().some((call) =>
          call.url.pathname === "/rest/v1/profiles"
        ),
        `${item.name}: the profile was not read`,
      );
    });
  }

  await withRoutes({}, {
    rpc: { api_current_consent_status: () => Response.json(consent) },
    tables: { profiles: () => Response.json([row]) },
  }, async (routes) => {
    const response = await routes.send(apiRequest("GET", "/auth/me"));
    assert(response.status === 200, `answered ${response.status}`);
    assertSameJson(await response.json(), {
      user: {
        id: PUSH_USER_ID,
        email: "",
        ...row,
        consent_required: false,
        consent_version: "2026-08-02",
        required_consent_version: "2026-08-02",
        consent_accepted_at: "2026-08-02T00:00:00+00:00",
      },
    });
    assertSameJson(
      routes.rpcCalls().map((call) => call.name),
      ["api_current_consent_status"],
    );
    assert(
      routes.databaseCalls().filter((call) =>
        call.url.pathname === "/rest/v1/profiles"
      )
        .length === 1,
    );
  });
});

Deno.test("a stale consent version stays a 422 validation_error", async () => {
  await withRoutes({}, {
    rpc: {
      api_record_current_consent: () =>
        postgrestError(
          400,
          "22023",
          "MOLIP_VALIDATION: document_version is not current",
        ),
    },
  }, async (routes) => {
    const response = await routes.send(
      apiRequest("POST", "/auth/me/consent", {
        body: {
          document_version: "2026-07-01",
          locale: "ko",
          age_confirmed_14_plus: true,
          terms_accepted: true,
          privacy_acknowledged: true,
        },
      }),
    );
    assert(response.status === 422, `answered ${response.status}`);
    assert(response.headers.get("retry-after") === null);
    assertSameJson((await response.json()).error, {
      code: "validation_error",
      message: "document_version is not current",
    });
    assertSameJson(errorLogs(routes.logs), []);
  });
});

/** A Messages API answer with a plan the shared plan core accepts. */
function planModelAnswer(): Response {
  const task = (title: string, sessions: number) => ({
    title,
    notes: "",
    minutes_min: 30,
    minutes_max: 30,
    sessions,
    priority: 2,
    days: [],
  });
  const extraction = {
    project_name: "영어",
    goal_summary: "",
    availability: {
      known: true,
      blocks: [{ scope: "weekdays", per: "day", sessions: null, minutes: 60 }],
      rest_days: [],
      source_quote: "평일 하루 60분",
    },
    horizon: { value: 8, unit: "weeks", source_quote: "8주" },
    deadline: null,
    scope_assessment: { level: "realistic", reason: "" },
    assumptions: [],
    questions: [],
    safety_notes: [],
    rules: [],
    stages: [
      { title: "준비", goal: "", done_when: "", tasks: [task("점검", 1)] },
      { title: "연습", goal: "", done_when: "", tasks: [task("연습", 2)] },
    ],
  };
  return Response.json({
    id: "msg_test",
    type: "message",
    role: "assistant",
    model: "claude-haiku-5-5",
    content: [{ type: "text", text: JSON.stringify(extraction) }],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: { input_tokens: 1, output_tokens: 2 },
  });
}

Deno.test("plan generation records its result after the model even past the request budget", async () => {
  const today = new Date().toISOString().slice(0, 10);
  const quota = { limit: 5, used: 1, remaining: 4, usage_date: today };
  const reserve = () =>
    Response.json({
      request_id: "00000000-0000-4000-8000-000000000001",
      replay: null,
      quota,
    });
  const generate = (key: string) =>
    apiRequest("POST", "/plans/generate", {
      body: { goal: "8주 동안 영어 회화, 평일 하루 60분", start_date: today },
      headers: { "idempotency-key": key },
    });
  const planGeneration = {
    PLAN_GENERATION_ENABLED: "true",
    ANTHROPIC_API_KEY: "test-model-key",
  };
  await withClock(async (clock) => {
    // The model answers 13 s into the request.
    await withRoutes(planGeneration, {
      rpc: {
        api_reserve_plan_generation: reserve,
        api_complete_plan_generation: () =>
          Response.json({ ...quota, used: 2, remaining: 3 }),
      },
      model: () => {
        clock.advance(13_000);
        return planModelAnswer();
      },
    }, async (routes) => {
      const response = await routes.send(generate("plan-budget-complete"));
      assert(response.status === 200, `answered ${response.status}`);
      const body = await response.json();
      assertSameJson(body.quota, { ...quota, used: 2, remaining: 3 });
      assertSameJson(routes.rpcCalls().map((call) => call.name), [
        "api_reserve_plan_generation",
        "api_complete_plan_generation",
      ]);
      assert(
        !routes.logs.some((line) =>
          line.includes("plan_generation_complete_failed")
        ),
        "the result was not recorded",
      );
    });

    // A model failure at the same point still gives the unit back.
    await withRoutes(planGeneration, {
      rpc: {
        api_reserve_plan_generation: reserve,
        api_release_plan_generation: () => new Response(null, { status: 204 }),
      },
      model: () => {
        clock.advance(13_000);
        return Response.json({
          type: "error",
          error: { type: "overloaded_error", message: "Overloaded" },
        }, { status: 529 });
      },
    }, async (routes) => {
      const response = await routes.send(generate("plan-budget-release"));
      assert(response.status === 503, `answered ${response.status}`);
      assert(await errorCode(response) === "plan_generation_unavailable");
      assertSameJson(routes.rpcCalls().map((call) => call.name), [
        "api_reserve_plan_generation",
        "api_release_plan_generation",
      ]);
      assert(
        !routes.logs.some((line) =>
          line.includes("plan_generation_release_failed")
        ),
        "the unit was not given back",
      );
    });
  });
});

Deno.test("the consent gate's identity check answers 401 for a deleted account and 500 for a missing profile", async () => {
  const cases = [
    {
      message: "MOLIP_AUTH: Authenticated account no longer exists",
      status: 401,
      code: "unauthorized",
      category: null,
    },
    {
      message: "MOLIP_PROFILE_MISSING: Authenticated profile is unavailable",
      status: 500,
      code: "profile_missing",
      category: "database:profile_missing",
    },
  ];
  for (const item of cases) {
    await withRoutes({}, {
      rpc: {
        api_require_current_consent: () =>
          postgrestError(403, "28000", item.message),
      },
    }, async (routes) => {
      const response = await routes.send(apiRequest("GET", "/tasks"));
      assert(
        response.status === item.status,
        `${item.message}: ${response.status}`,
      );
      assert(await errorCode(response) === item.code, item.message);
      assert(routes.consentChecks() === 1);
      assertSameJson(routes.rpcCalls(), [], `${item.message}: went on`);
      const logged = errorLogs(routes.logs);
      if (item.category === null) {
        assertSameJson(logged, [], `${item.message} was logged`);
      } else {
        assert(
          logged.length === 1 && logged[0].category === item.category,
          `${item.message}: ${JSON.stringify(logged)}`,
        );
      }
    });
  }
});

// Service-role routes: OAuth authorize, the GPT import and MCP stop at the
// request budget, while the token exchange deliberately has no deadline.

const OAUTH_CLIENT_ID = "molip-gpt-client";
const OAUTH_CLIENT_SECRET = "client-secret-value-123456";

/**
 * Opts a test in to the service role and spends the request budget when the
 * route makes its `nth` service client, so before that client's first call.
 */
function spendBudgetAtServiceClient(clock: TestClock, nth = 1): () => void {
  let made = 0;
  return () => {
    made += 1;
    if (made === nth) clock.advance(UPSTREAM_REQUEST_BUDGET_MS + 1);
  };
}

function endpointBinding(mcp: boolean): Record<string, () => Response> {
  return {
    oauth_action_endpoint_clients: () =>
      Response.json([{
        endpoint: mcp ? "mcp.roadmaps.create" : "gpt.roadmaps.create",
      }]),
  };
}

function authorizeRequest(mcp: boolean): Request {
  const url = new URL(`${API_BASE}${mcp ? "/mcp" : ""}/oauth/authorize`);
  url.search = new URLSearchParams({
    client_id: OAUTH_CLIENT_ID,
    redirect_uri: "https://chat.openai.com/aip/callback",
    response_type: "code",
    state: "budget-test-state",
    scope: "roadmap.write",
    ...(mcp
      ? {
        resource: MCP_RESOURCE,
        code_challenge: "a".repeat(43),
        code_challenge_method: "S256",
      }
      : {}),
  }).toString();
  return new Request(url);
}

const CREATE_AUTHORIZATION = {
  api_oauth_create_authorization_request: () =>
    Response.json({ authorization_id: "5d7e8f90-1a2b-4c3d-8e4f-5a6b7c8d9e0f" }),
};

Deno.test("OAuth authorize makes no service-role call after the request budget", async () => {
  for (const mcp of [false, true]) {
    await withClock(async (clock) => {
      await withRoutes({}, {
        serviceRole: spendBudgetAtServiceClient(clock),
        tables: endpointBinding(mcp),
        rpc: CREATE_AUTHORIZATION,
      }, async (routes) => {
        const response = await routes.send(authorizeRequest(mcp));
        assert(response.status === 503, `mcp=${mcp}: ${response.status}`);
        assert((await response.json()).error === "temporarily_unavailable");
        assertSameJson(routes.databaseCalls(), [], `mcp=${mcp} was sent`);
      });
    });
  }

  // The authorization request is bounded on its own: the client check fits
  // in the budget, which ends before the request is made.
  await withClock(async (clock) => {
    await withRoutes({}, {
      serviceRole: spendBudgetAtServiceClient(clock, 2),
      tables: endpointBinding(false),
      rpc: CREATE_AUTHORIZATION,
    }, async (routes) => {
      const response = await routes.send(authorizeRequest(false));
      assert(response.status === 503, `answered ${response.status}`);
      assert(response.headers.get("retry-after") === "3");
      assert(await errorCode(response) === "unavailable");
      assert(routes.databaseCalls().length === 1, "no client check was sent");
      assertSameJson(routes.rpcCalls(), []);
      const logged = errorLogs(routes.logs);
      assert(
        logged.length === 1 && logged[0].category === "upstream_timeout",
        JSON.stringify(logged),
      );
    });
  });
});

Deno.test("GPT and MCP saves make no service-role call after the request budget", async () => {
  const receipt = {
    project: {
      id: "d6347f15-3b31-4471-a867-f6ea79a14c70",
      name: "Budget",
      color: null,
    },
    created: { stages: 1, tasks: 1 },
  };
  const stages = [{ title: "Start", tasks: [{ title: "First step" }] }];
  const requests = [
    () =>
      apiRequest("POST", "/gpt/roadmaps", {
        signedIn: false,
        headers: { authorization: `Bearer ${"g".repeat(40)}` },
        body: {
          request_id: "gpt-budget-request",
          project: { name: "Budget" },
          stages,
        },
      }),
    () =>
      new Request(`${API_BASE}/mcp`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${"m".repeat(40)}`,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": "2025-11-25",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: {
            name: "save_roadmap",
            arguments: {
              request_id: "bcb1b74f-7a76-4ab8-a7f0-836a3c07e952",
              project: { name: "Budget" },
              stages,
            },
          },
        }),
      }),
  ];
  for (const request of requests) {
    await withClock(async (clock) => {
      await withRoutes({}, {
        serviceRole: spendBudgetAtServiceClient(clock),
        rpc: {
          api_import_gpt_roadmap_oauth: () =>
            Response.json(receipt, { status: 201 }),
          _molip_mcp_user: () => Response.json(PUSH_USER_ID),
          api_import_mcp_roadmap_oauth: () => Response.json(receipt),
        },
      }, async (routes) => {
        const sent = request();
        const path = new URL(sent.url).pathname;
        const response = await routes.send(sent);
        assert(response.status === 503, `${path}: ${response.status}`);
        assert(response.headers.get("retry-after") === "3", path);
        assert(await errorCode(response) === "unavailable", path);
        assertSameJson(routes.databaseCalls(), [], `${path} was sent`);
        const logged = errorLogs(routes.logs);
        assert(
          logged.length === 1 && logged[0].category === "upstream_timeout",
          `${path}: ${JSON.stringify(logged)}`,
        );
      });
    });
  }
});

Deno.test("the OAuth token exchange keeps running after the request budget", async () => {
  const token = {
    access_token: "a".repeat(32),
    refresh_token: "r".repeat(32),
    token_type: "Bearer",
    expires_in: 3600,
    scope: "roadmap.write",
  };
  const cases: Array<{
    path: string;
    mcp: boolean;
    grant: Record<string, string>;
    exchange: string;
  }> = [
    {
      path: "/oauth/token",
      mcp: false,
      grant: {
        grant_type: "authorization_code",
        code: "c".repeat(32),
        redirect_uri: "https://chat.openai.com/aip/callback",
      },
      exchange: "api_oauth_exchange_authorization_code",
    },
    {
      path: "/mcp/oauth/token",
      mcp: true,
      grant: {
        grant_type: "refresh_token",
        refresh_token: "r".repeat(64),
        resource: MCP_RESOURCE,
      },
      exchange: "api_oauth_refresh_access_token",
    },
  ];
  for (const item of cases) {
    await withClock(async (clock) => {
      await withRoutes({}, {
        // Spent before the client check, the first call of the route.
        serviceRole: spendBudgetAtServiceClient(clock),
        tables: endpointBinding(item.mcp),
        rpc: {
          api_oauth_record_token_attempt: () =>
            new Response(null, { status: 204 }),
          [item.exchange]: () => Response.json(token),
        },
      }, async (routes) => {
        const response = await routes.send(
          new Request(`${API_BASE}${item.path}`, {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
              client_id: OAUTH_CLIENT_ID,
              client_secret: OAUTH_CLIENT_SECRET,
              ...item.grant,
            }),
          }),
        );
        assert(response.status === 200, `${item.path}: ${response.status}`);
        assert((await response.json()).access_token === token.access_token);
        assertSameJson(routes.rpcCalls().map((call) => call.name), [
          "api_oauth_record_token_attempt",
          item.exchange,
        ]);
        assert(
          routes.databaseCalls().some((call) =>
            call.url.pathname === "/rest/v1/oauth_action_endpoint_clients"
          ),
          `${item.path}: no client check`,
        );
      });
    });
  }
});

// The routes keep the range they accepted before the web and the server
// shared one data contract. The numbers are written out on purpose: they are
// public (openapi.json, the SQL checks), so moving one must change these tests
// as well as _shared/data-contract.ts.

const CONTRACT_PROJECT_ID = "4d5e6f70-8192-4a3b-8c4d-5e6f708192a3";
const CONTRACT_TASK_ID = "5e6f7081-92a3-4b4c-9d5e-6f708192a3b4";

/** Answers the project and task writes with the stored values. */
const contractWrites: FakeServices = {
  rpc: {
    api_create_project: (args) =>
      Response.json({ id: CONTRACT_PROJECT_ID, name: args.name, color: null }),
    api_update_project: (args) =>
      Response.json({ id: CONTRACT_PROJECT_ID, ...(args.patch as JsonObject) }),
    api_create_task: (args) =>
      Response.json({ id: CONTRACT_TASK_ID, ...(args.payload as JsonObject) }),
    api_update_task: (args) =>
      Response.json({ id: CONTRACT_TASK_ID, ...(args.patch as JsonObject) }),
  },
};

function projectNameWrites(name: string): Request[] {
  return [
    apiRequest("POST", "/projects", {
      body: { name },
      headers: { "idempotency-key": "contract-project-create" },
    }),
    apiRequest("PATCH", `/projects/${CONTRACT_PROJECT_ID}`, {
      body: { name },
      headers: { "idempotency-key": "contract-project-update" },
    }),
  ];
}

Deno.test("project names hold 120 characters, counted in code points after trimming", async () => {
  const emoji = "\u{1F600}";
  await withRoutes({}, contractWrites, async (routes) => {
    // 120 emoji are 240 UTF-16 code units but 120 characters.
    for (const name of [emoji.repeat(120), ` ${"a".repeat(120)} `]) {
      for (const request of projectNameWrites(name)) {
        const response = await routes.send(request);
        assert(
          response.status === (request.method === "POST" ? 201 : 200),
          `${request.method} answered ${response.status}`,
        );
      }
    }
    for (const name of ["a".repeat(121), emoji.repeat(121)]) {
      for (const request of projectNameWrites(name)) {
        const response = await routes.send(request);
        assert(
          response.status === 422,
          `${request.method} answered ${response.status}`,
        );
        const { error } = await response.json();
        assert(error.code === "validation_error", error.code);
        assert(
          error.message === "name must be at most 120 characters",
          error.message,
        );
      }
    }
    // Only the accepted names reached the database, already trimmed.
    assertSameJson(
      routes.rpcCalls().map(({ name, args }) =>
        name === "api_create_project"
          ? args.name
          : (args.patch as JsonObject).name
      ),
      [
        emoji.repeat(120),
        emoji.repeat(120),
        "a".repeat(120),
        "a".repeat(120),
      ],
    );
  });
});

Deno.test("task duration_minutes accepts the stored range of 1 to 1439", async () => {
  const durationWrites = (minutes: number) => {
    const schedule = {
      scheduled_date: "2026-12-08",
      start_time: "09:00",
      schedule_input_mode: "duration",
      duration_minutes: minutes,
    };
    return [
      apiRequest("POST", "/tasks", {
        body: { title: "Short focus", ...schedule },
        headers: { "idempotency-key": "contract-duration-create" },
      }),
      apiRequest("PATCH", `/tasks/${CONTRACT_TASK_ID}`, {
        body: { ...schedule, base_version: 1 },
        headers: { "idempotency-key": "contract-duration-update" },
      }),
    ];
  };
  await withRoutes({}, contractWrites, async (routes) => {
    for (const minutes of [1, 1439]) {
      for (const request of durationWrites(minutes)) {
        const response = await routes.send(request);
        assert(
          response.status === (request.method === "POST" ? 201 : 200),
          `${request.method} ${minutes} answered ${response.status}`,
        );
      }
    }
    for (const minutes of [0, 1440]) {
      for (const request of durationWrites(minutes)) {
        const response = await routes.send(request);
        assert(
          response.status === 422,
          `${request.method} ${minutes} answered ${response.status}`,
        );
        const { error } = await response.json();
        assert(error.code === "validation_error", error.code);
        assert(
          error.message ===
            "duration_minutes must be an integer between 1 and 1439",
          error.message,
        );
      }
    }
    assertSameJson(
      routes.rpcCalls().map(({ name, args }) => [
        name,
        ((args.payload ?? args.patch) as JsonObject).duration_minutes,
      ]),
      [
        ["api_create_task", 1],
        ["api_update_task", 1],
        ["api_create_task", 1439],
        ["api_update_task", 1439],
      ],
    );
  });
});

Deno.test("task routes accept exactly the shared task write fields", async () => {
  // One valid value for every contract field. With `satisfies`, a field added
  // to or removed from the contract fails the type check until this matches.
  const everyField = {
    project_id: CONTRACT_PROJECT_ID,
    title: "Every field",
    notes: "Written by the contract test",
    estimate_minutes: 30,
    priority: 3,
    due_at: "2026-12-09T09:00:00Z",
    scheduled_date: "2026-12-08",
    start_time: "09:00",
    end_time: "09:30",
    end_day_offset: 0,
    schedule_input_mode: "end_time",
    duration_minutes: 30,
    reminder_enabled: true,
    reminder_offset_minutes: 10,
    repeat_frequency: "weekly",
    repeat_interval: 1,
    repeat_end_type: "count",
    repeat_end_date: null,
    repeat_end_count: 4,
  } satisfies Record<TaskWriteField, unknown>;
  // Task fields only the server writes; base_version is a PATCH condition.
  const serverOwned = {
    id: CONTRACT_TASK_ID,
    user_id: "6f708192-a3b4-4c5d-8e6f-708192a3b4c5",
    roadmap_stage_id: null,
    roadmap_position: null,
    recurrence_series_id: null,
    recurrence_sequence: 1,
    recurrence_anchor_date: null,
    next_occurrence_id: null,
    completed_at: null,
    deleted_at: null,
    tracked_seconds: 0,
    version: 1,
    created_at: "2026-12-08T00:00:00Z",
    updated_at: "2026-12-08T00:00:00Z",
  };
  const contractFields = [...TASK_WRITE_FIELDS].sort();
  await withRoutes({}, contractWrites, async (routes) => {
    const created = await routes.send(apiRequest("POST", "/tasks", {
      body: everyField,
      headers: { "idempotency-key": "contract-fields-create" },
    }));
    assert(created.status === 201, `POST answered ${created.status}`);
    const updated = await routes.send(
      apiRequest("PATCH", `/tasks/${CONTRACT_TASK_ID}`, {
        body: { ...everyField, base_version: 1 },
        headers: { "idempotency-key": "contract-fields-update" },
      }),
    );
    assert(updated.status === 200, `PATCH answered ${updated.status}`);
    // Every contract field reached the database, and nothing else.
    const [create, update] = routes.rpcCalls();
    assertSameJson(
      Object.keys(create.args.payload as JsonObject).sort(),
      contractFields,
    );
    assertSameJson(
      Object.keys(update.args.patch as JsonObject).sort(),
      contractFields,
    );

    const owned = { title: "Owned", ...serverOwned, base_version: 1 };
    for (
      const [request, rejected] of [
        [
          apiRequest("POST", "/tasks", {
            body: owned,
            headers: { "idempotency-key": "contract-owned-create" },
          }),
          [...Object.keys(serverOwned), "base_version"],
        ],
        [
          apiRequest("PATCH", `/tasks/${CONTRACT_TASK_ID}`, {
            body: owned,
            headers: { "idempotency-key": "contract-owned-update" },
          }),
          Object.keys(serverOwned),
        ],
      ] as const
    ) {
      const response = await routes.send(request);
      assert(
        response.status === 422,
        `${request.method} answered ${response.status}`,
      );
      const { error } = await response.json();
      assert(error.code === "validation_error", error.code);
      assertSameJson(error.details.fields, rejected);
    }
    assert(routes.rpcCalls().length === 2, "a rejected write was sent");
  });
});

// Several modules repeat the same UUID, base_version and internal_error
// checks. These tables hold their answers as they are, so that sharing the
// checks changes nothing a client, the logs or Sentry can see.

const SAMPLE_UUID = "2b1d3f6e-8f0a-4c4e-9a43-1c2d3e4f5a6b";

/** Accepted by every UUID check, whatever the case, version or variant. */
const ACCEPTED_UUIDS = [
  SAMPLE_UUID,
  SAMPLE_UUID.toUpperCase(),
  "2b1D3f6E-8F0a-4C4e-9A43-1c2D3e4F5a6B",
  "00000000-0000-0000-0000-000000000000",
  "ffffffff-ffff-ffff-ffff-ffffffffffff",
  // Unused version 0 and the NCS variant: neither digit is read.
  "2b1d3f6e-8f0a-0c4e-0a43-1c2d3e4f5a6b",
];

/** Refused by every UUID check: nothing around or instead of 8-4-4-4-12. */
const REJECTED_UUIDS: unknown[] = [
  SAMPLE_UUID.slice(0, 35),
  `${SAMPLE_UUID}0`,
  `${SAMPLE_UUID.slice(0, 35)}g`,
  SAMPLE_UUID.replaceAll("-", ""),
  "2b1d3f6e8-f0a-4c4e-9a43-1c2d3e4f5a6b",
  `{${SAMPLE_UUID}}`,
  ` ${SAMPLE_UUID}`,
  `${SAMPLE_UUID}\n`,
  `urn:uuid:${SAMPLE_UUID}`,
  "",
  1,
  null,
  undefined,
  { id: SAMPLE_UUID },
  [SAMPLE_UUID],
];

const INTERNAL_ERROR_BODY =
  '{"error":{"code":"internal_error","message":"The request could not be completed"}}';
const MASKED_REQUEST_ID = "<request id>";

/** Headers of a JSON answer to a request without an Origin. */
const JSON_HEADERS = [
  ["cache-control", "no-store"],
  ["content-type", "application/json; charset=utf-8"],
  ["vary", "Origin"],
  ["x-content-type-options", "nosniff"],
  ["x-request-id", MASKED_REQUEST_ID],
];

/** Headers of a JSON answer to the web app's origin. */
const CORS_JSON_HEADERS = [
  ["access-control-allow-credentials", "true"],
  ["access-control-allow-origin", "https://www.molip.app"],
  [
    "access-control-expose-headers",
    "x-request-id, retry-after, www-authenticate",
  ],
  ...JSON_HEADERS,
];

/** A response's headers in order, its per-request id masked. */
function headerEntries(response: Response): string[][] {
  return [...response.headers].map(([name, value]) => [
    name,
    name === "x-request-id" && value ? MASKED_REQUEST_ID : value,
  ]);
}

function caught(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error("expected a throw");
}

/**
 * Compares every field an ApiError is answered or logged with. `frame` is the
 * function the error was made in, the first frame the log and Sentry show.
 */
function assertApiErrorFields(
  error: unknown,
  expected: {
    status: number;
    code: string;
    message: string;
    details?: unknown;
    logCategory?: string;
    frame?: string;
  },
  label: string,
): void {
  assert(error instanceof ApiError, `${label}: threw ${String(error)}`);
  const seen = `${label}: ${
    JSON.stringify({
      status: error.status,
      code: error.code,
      message: error.message,
      details: error.details,
      logCategory: error.logCategory,
    })
  }`;
  assert(error.status === expected.status, seen);
  assert(error.code === expected.code, seen);
  assert(error.message === expected.message, seen);
  assert(error.logCategory === expected.logCategory, seen);
  if (expected.details === undefined) {
    assert(error.details === undefined, seen);
  } else {
    assertSameJson(error.details, expected.details, seen);
  }
  assert(error.headers === undefined, `${label}: has headers`);
  if (expected.frame !== undefined) {
    const top = redactedStackFrames(error.stack)[0] ?? "";
    assert(top.startsWith(`at ${expected.frame} (`), `${label}: made ${top}`);
  }
}

Deno.test("UUID checks accept any case, version and variant, and only the 8-4-4-4-12 form", () => {
  const snapshot = (id: unknown, taskId: unknown) => ({
    timer: {
      id,
      task_id: taskId,
      status: "running",
      started_at: "2026-07-28T00:00:00.000Z",
      segment_started_at: "2026-07-28T00:00:00.000Z",
      accumulated_seconds: 0,
    },
    server_now: "2026-07-28T00:01:00.000Z",
    elapsed_seconds: 60,
    revision: 1,
    updated_at: "2026-07-28T00:00:00.000Z",
  });
  const conflictDetails = (current: unknown) =>
    controlledDatabaseDetails(
      "MOLIP_CONFLICT: Focus state is stale",
      JSON.stringify({ current }),
    );
  const storedDevice = (id: unknown) => ({
    id,
    created_at: "2027-03-01T23:00:00+00:00",
    updated_at: "2027-03-01T23:00:00+00:00",
  });

  for (const value of ACCEPTED_UUIDS) {
    // Ids a client sends are used in lowercase.
    for (const nullable of [false, true]) {
      const parsed = uuidValue(value, "task id", nullable);
      assert(parsed === value.toLowerCase(), `${value}: ${parsed}`);
    }
    // Ids the database answers with are passed on as they came.
    for (
      const current of [
        snapshot(value, SAMPLE_UUID),
        snapshot(SAMPLE_UUID, value),
      ]
    ) {
      assertSameJson(conflictDetails(current), { current });
    }
    assertSameJson(pushSubscriptionResponse(storedDevice(value)), {
      subscription: storedDevice(value),
    });
  }

  for (const value of REJECTED_UUIDS) {
    const label = JSON.stringify(value) ?? "undefined";
    for (const nullable of [false, true]) {
      if (value === null && nullable) {
        assert(uuidValue(value, "task id", nullable) === null, label);
        continue;
      }
      assertApiErrorFields(
        caught(() => uuidValue(value, "task id", nullable)),
        {
          status: 422,
          code: "validation_error",
          message: "task id must be a valid UUID",
        },
        `${label}, nullable ${nullable}`,
      );
    }
    for (
      const current of [
        snapshot(value, SAMPLE_UUID),
        snapshot(SAMPLE_UUID, value),
      ]
    ) {
      assert(conflictDetails(current) === undefined, label);
    }
    assertApiErrorFields(
      caught(() => pushSubscriptionResponse(storedDevice(value))),
      {
        status: 500,
        code: "internal_error",
        message: "push subscription response is malformed",
        logCategory: "push_contract",
      },
      label,
    );
  }
});

Deno.test("a token subject is a UUID in any case and becomes the lowercase user id", async () => {
  const consent = {
    consent_required: false,
    consent_version: "2026-08-02",
    required_version: "2026-08-02",
    accepted_at: "2026-08-02T00:00:00+00:00",
  };
  const profile = {
    timezone: "Asia/Seoul",
    locale: "ko",
    preferences_initialized: true,
  };
  const me = (claims: Record<string, unknown>, provider?: string) =>
    apiRequest("GET", "/auth/me", {
      signedIn: false,
      headers: {
        authorization: `Bearer ${testAccessToken(provider, claims)}`,
      },
    });

  for (
    const subject of [
      PUSH_USER_ID.toUpperCase(),
      "8F0c2E1a-4B5d-4E6f-8A9b-0C1d2E3f4A5b",
    ]
  ) {
    await withRoutes({}, {
      rpc: { api_current_consent_status: () => Response.json(consent) },
      tables: { profiles: () => Response.json([profile]) },
    }, async (routes) => {
      const response = await routes.send(me({ sub: subject }));
      assert(response.status === 200, `${subject}: ${response.status}`);
      const { user } = await response.json();
      assert(user.id === PUSH_USER_ID, `${subject}: ${user.id}`);
      // The profile row is read by the same lowercase id.
      assertSameJson(
        routes.databaseCalls()
          .filter((call) => call.url.pathname === "/rest/v1/profiles")
          .map((call) => call.url.searchParams.get("id")),
        [`eq.${PUSH_USER_ID}`],
      );
    });
  }

  const refused: Array<[string, Record<string, unknown>, string?]> = [
    ["35 characters", { sub: PUSH_USER_ID.slice(0, 35) }],
    ["37 characters", { sub: `${PUSH_USER_ID}0` }],
    ["a letter past f", { sub: `${PUSH_USER_ID.slice(0, 35)}g` }],
    ["no hyphens", { sub: PUSH_USER_ID.replaceAll("-", "") }],
    ["a trailing newline", { sub: `${PUSH_USER_ID}\n` }],
    ["a URN", { sub: `urn:uuid:${PUSH_USER_ID}` }],
    ["an empty subject", { sub: "" }],
    ["a number", { sub: 12345 }],
    ["null", { sub: null }],
    ["an object", { sub: { id: PUSH_USER_ID } }],
    ["no subject", { sub: undefined }],
    // The subject is checked before the sign-in provider.
    ["a bad subject from another provider", { sub: "not-a-uuid" }, "email"],
  ];
  for (const [label, claims, provider] of refused) {
    await withRoutes({}, {}, async (routes) => {
      const response = await routes.send(me(claims, provider));
      assert(response.status === 401, `${label}: ${response.status}`);
      assertSameJson(await response.json(), {
        error: { code: "unauthorized", message: "Authentication required" },
      });
      assertSameJson(headerEntries(response), JSON_HEADERS);
      // Auth alone was asked: no database function, not even the consent gate.
      assertSameJson(
        routes.databaseCalls().map((call) => call.url.pathname),
        ["/auth/v1/user"],
      );
      assertSameJson(routes.rpcCalls(), []);
      assert(routes.consentChecks() === 0, `${label}: consent gate`);
      assertSameJson(routes.pushCalls(), []);
      assertSameJson(errorLogs(routes.logs), [], `${label} was logged`);
    });
  }
});

interface RouteAnswer {
  label: string;
  request: Request;
  status: number;
  /** The parsed body; null when it is empty. */
  body: unknown;
  /** Database functions called after the consent gate. */
  rpc?: Array<{ name: string; args: JsonObject }>;
  headers?: string[][];
}

/** Sends each request to a fresh fake backend and compares the whole answer. */
async function assertRouteAnswers(
  services: FakeServices,
  answers: RouteAnswer[],
): Promise<void> {
  for (const item of answers) {
    await withRoutes({}, services, async (routes) => {
      const response = await routes.send(item.request);
      const text = await response.text();
      const seen = `${item.label}: ${response.status} ${text}`;
      assert(response.status === item.status, seen);
      assertSameJson(text === "" ? null : JSON.parse(text), item.body, seen);
      assertSameJson(
        headerEntries(response),
        item.headers ?? JSON_HEADERS,
        `${item.label}: ${JSON.stringify(headerEntries(response))}`,
      );
      assertSameJson(
        routes.rpcCalls(),
        item.rpc ?? [],
        `${item.label}: ${JSON.stringify(routes.rpcCalls())}`,
      );
      // Each of these routes runs after the legal consent gate.
      assert(routes.consentChecks() === 1, `${item.label}: consent gate`);
      assertSameJson(errorLogs(routes.logs), [], `${item.label} was logged`);
    });
  }
}

function validationAnswer(message: string, details?: unknown): JsonObject {
  return {
    error: {
      code: "validation_error",
      message,
      ...(details === undefined ? {} : { details }),
    },
  };
}

function methodNotAllowedAnswer(
  allow: string,
): Pick<RouteAnswer, "status" | "body" | "headers"> {
  return {
    status: 405,
    body: {
      error: {
        code: "method_not_allowed",
        message: "Method is not allowed for this endpoint",
      },
    },
    headers: [["allow", allow], ...JSON_HEADERS],
  };
}

const KEY_REQUIRED_ANSWER = {
  error: {
    code: "idempotency_key_required",
    message: "Idempotency-Key header is required",
  },
};
const BASE_VERSION_RANGE =
  "base_version must be an integer between 1 and 9007199254740991";
const VERSIONED_ID = "6b7c8d9e-0f1a-4b2c-8d3e-4f5a6b7c8d9e";
const VERSIONED_KEY = "base-version-key";
const VERSIONED_ROW = { id: VERSIONED_ID, version: 2 };

/** Answers the four writes that carry a base_version. */
const versionedWrites: FakeServices = {
  rpc: {
    api_update_roadmap_stage: () => Response.json(VERSIONED_ROW),
    api_update_task: () => Response.json(VERSIONED_ROW),
    api_delete_task: () => new Response(null, { status: 204 }),
    api_set_task_completion: () => Response.json(VERSIONED_ROW),
  },
};

function versionedRequest(
  method: string,
  path: string,
  options: { body?: unknown; key?: boolean } = {},
): Request {
  return apiRequest(method, path, {
    body: options.body,
    headers: options.key === false ? {} : { "idempotency-key": VERSIONED_KEY },
  });
}

/** The answers both versioned PATCH routes give alike. */
function versionedPatchAnswers(route: {
  path: string;
  idName: string;
  idArgument: string;
  rpc: string;
  noFieldMessage: string;
}): RouteAnswer[] {
  const patch = (
    body: unknown,
    options: { id?: string; key?: boolean } = {},
  ) =>
    versionedRequest("PATCH", `${route.path}/${options.id ?? VERSIONED_ID}`, {
      body,
      key: options.key,
    });
  const saved = (baseVersion: number) => ({
    status: 200,
    body: VERSIONED_ROW,
    rpc: [{
      name: route.rpc,
      args: {
        [route.idArgument]: VERSIONED_ID,
        patch: { title: "A" },
        base_version: baseVersion,
        key: VERSIONED_KEY,
      },
    }],
  });
  const malformedId = validationAnswer(`${route.idName} must be a valid UUID`);
  return [
    {
      label: "no base_version",
      request: patch({ title: "A" }),
      status: 422,
      body: validationAnswer("base_version is required"),
    },
    ...[0, "1", 1.5, null, 9007199254740992].map((baseVersion) => ({
      label: `base_version ${JSON.stringify(baseVersion)}`,
      request: patch({ title: "A", base_version: baseVersion }),
      status: 422,
      body: validationAnswer(BASE_VERSION_RANGE),
    })),
    {
      label: "the largest base_version",
      request: patch({ title: "A", base_version: 9007199254740991 }),
      ...saved(9007199254740991),
    },
    {
      label: "an uppercase id",
      request: patch({ title: "A", base_version: 1 }, {
        id: VERSIONED_ID.toUpperCase(),
      }),
      ...saved(1),
    },
    {
      label: "no field to change",
      request: patch({ base_version: 1 }),
      status: 422,
      body: validationAnswer(route.noFieldMessage),
    },
    // base_version is read before the fields it guards.
    {
      label: "an empty title without base_version",
      request: patch({ title: "" }),
      status: 422,
      body: validationAnswer("base_version is required"),
    },
    {
      label: "an empty title with base_version 0",
      request: patch({ title: "", base_version: 0 }),
      status: 422,
      body: validationAnswer(BASE_VERSION_RANGE),
    },
    {
      label: "an empty title with base_version 1",
      request: patch({ title: "", base_version: 1 }),
      status: 422,
      body: validationAnswer("title must be at least 1 character"),
    },
    // Unknown fields come first.
    {
      label: "an unknown field",
      request: patch({ extra: 1 }),
      status: 422,
      body: validationAnswer("Request contains unsupported fields", {
        fields: ["extra"],
      }),
    },
    // The body is checked before the Idempotency-Key.
    {
      label: "no key and base_version 0",
      request: patch({ title: "A", base_version: 0 }, { key: false }),
      status: 422,
      body: validationAnswer(BASE_VERSION_RANGE),
    },
    {
      label: "no key",
      request: patch({ title: "A", base_version: 1 }, { key: false }),
      status: 400,
      body: KEY_REQUIRED_ANSWER,
    },
    // The id is checked before the body and the key.
    {
      label: "a malformed id",
      request: patch({ title: "A", base_version: 1 }, { id: "not-a-uuid" }),
      status: 422,
      body: malformedId,
    },
    {
      label: "a malformed id with an unknown field and no key",
      request: patch({ extra: 1 }, { id: "not-a-uuid", key: false }),
      status: 422,
      body: malformedId,
    },
  ];
}

Deno.test("PATCH /roadmap/stages/:id answers base_version errors in a fixed order", async () => {
  await assertRouteAnswers(versionedWrites, [
    ...versionedPatchAnswers({
      path: "/roadmap/stages",
      idName: "stage id",
      idArgument: "stage_id",
      rpc: "api_update_roadmap_stage",
      noFieldMessage: "At least one roadmap stage field is required",
    }),
    // The method is checked before the id.
    {
      label: "PUT with a malformed id",
      request: versionedRequest("PUT", "/roadmap/stages/not-a-uuid"),
      ...methodNotAllowedAnswer("PATCH"),
    },
  ]);
});

Deno.test("PATCH /tasks/:id answers base_version errors in a fixed order", async () => {
  await assertRouteAnswers(versionedWrites, [
    ...versionedPatchAnswers({
      path: "/tasks",
      idName: "task id",
      idArgument: "task_id",
      rpc: "api_update_task",
      noFieldMessage: "At least one task field is required",
    }),
    // Unlike the other versioned routes, the id is checked before the method.
    {
      label: "PUT with a malformed id",
      request: versionedRequest("PUT", "/tasks/not-a-uuid"),
      status: 422,
      body: validationAnswer("task id must be a valid UUID"),
    },
    {
      label: "PUT",
      request: versionedRequest("PUT", `/tasks/${VERSIONED_ID}`),
      ...methodNotAllowedAnswer("GET, PATCH, DELETE"),
    },
  ]);
});

Deno.test("DELETE /tasks/:id answers base_version query errors in a fixed order", async () => {
  const remove = (
    query: string,
    options: { id?: string; key?: boolean } = {},
  ) =>
    versionedRequest(
      "DELETE",
      `/tasks/${options.id ?? VERSIONED_ID}${query}`,
      { key: options.key },
    );
  const deleted = (baseVersion: number) => ({
    status: 204,
    body: null,
    headers: JSON_HEADERS.filter(([name]) => name !== "content-type"),
    rpc: [{
      name: "api_delete_task",
      args: {
        task_id: VERSIONED_ID,
        base_version: baseVersion,
        key: VERSIONED_KEY,
      },
    }],
  });
  const notAnInteger = validationAnswer("base_version must be an integer");
  await assertRouteAnswers(versionedWrites, [
    {
      label: "no query",
      request: remove(""),
      status: 422,
      body: validationAnswer("base_version is required"),
    },
    // Only an optional minus sign and digits are read as a number.
    ...["", "abc", "1.0", "1e0", "%2B1", "%201"].map((value) => ({
      label: `base_version=${value}`,
      request: remove(`?base_version=${value}`),
      status: 422,
      body: notAnInteger,
    })),
    ...["0", "-1", "9007199254740992"].map((value) => ({
      label: `base_version=${value}`,
      request: remove(`?base_version=${value}`),
      status: 422,
      body: validationAnswer(BASE_VERSION_RANGE),
    })),
    {
      label: "a repeated base_version",
      request: remove("?base_version=1&base_version=2"),
      status: 422,
      body: validationAnswer("base_version must not be repeated"),
    },
    // Unknown parameters come first.
    ...["?other=1", "?other=1&base_version=abc"].map((query) => ({
      label: query,
      request: remove(query),
      status: 422,
      body: validationAnswer("Query contains unsupported parameters", {
        parameters: ["other"],
      }),
    })),
    // The query is checked before the Idempotency-Key.
    {
      label: "no key and a malformed base_version",
      request: remove("?base_version=abc", { key: false }),
      status: 422,
      body: notAnInteger,
    },
    {
      label: "no key",
      request: remove("?base_version=1", { key: false }),
      status: 400,
      body: KEY_REQUIRED_ANSWER,
    },
    {
      label: "a leading zero",
      request: remove("?base_version=01"),
      ...deleted(1),
    },
    {
      label: "the largest base_version",
      request: remove("?base_version=9007199254740991"),
      ...deleted(9007199254740991),
    },
    // The id is checked before the query and the key.
    {
      label: "a malformed id",
      request: remove("?other=1", { id: "not-a-uuid", key: false }),
      status: 422,
      body: validationAnswer("task id must be a valid UUID"),
    },
  ]);
});

Deno.test("POST /tasks/:id/completion answers completed and base_version errors in a fixed order", async () => {
  const complete = (
    body: unknown,
    options: { id?: string; key?: boolean } = {},
  ) =>
    versionedRequest(
      "POST",
      `/tasks/${options.id ?? VERSIONED_ID}/completion`,
      { body, key: options.key },
    );
  await assertRouteAnswers(versionedWrites, [
    // completed is required before base_version, and checked after it.
    ...[{}, { base_version: 1 }].map((body) => ({
      label: JSON.stringify(body),
      request: complete(body),
      status: 422,
      body: validationAnswer("completed is required"),
    })),
    ...[{ completed: true }, { completed: "yes" }].map((body) => ({
      label: JSON.stringify(body),
      request: complete(body),
      status: 422,
      body: validationAnswer("base_version is required"),
    })),
    {
      label: "completed yes with base_version 0",
      request: complete({ completed: "yes", base_version: 0 }),
      status: 422,
      body: validationAnswer("completed must be a boolean"),
    },
    {
      label: "base_version 0",
      request: complete({ completed: true, base_version: 0 }),
      status: 422,
      body: validationAnswer(BASE_VERSION_RANGE),
    },
    // Unknown fields come first.
    {
      label: "an unknown field",
      request: complete({ extra: 1 }),
      status: 422,
      body: validationAnswer("Request contains unsupported fields", {
        fields: ["extra"],
      }),
    },
    // The body is checked before the Idempotency-Key.
    {
      label: "no key and base_version 0",
      request: complete({ completed: true, base_version: 0 }, { key: false }),
      status: 422,
      body: validationAnswer(BASE_VERSION_RANGE),
    },
    {
      label: "no key",
      request: complete({ completed: true, base_version: 1 }, { key: false }),
      status: 400,
      body: KEY_REQUIRED_ANSWER,
    },
    {
      label: "the largest base_version",
      request: complete({ completed: false, base_version: 9007199254740991 }),
      status: 200,
      body: VERSIONED_ROW,
      rpc: [{
        name: "api_set_task_completion",
        args: {
          task_id: VERSIONED_ID,
          completed: false,
          base_version: 9007199254740991,
          key: VERSIONED_KEY,
        },
      }],
    },
    // The id is checked before the body and the key.
    {
      label: "a malformed id",
      request: complete({ extra: 1 }, { id: "not-a-uuid", key: false }),
      status: 422,
      body: validationAnswer("task id must be a valid UUID"),
    },
    // And the method before the id.
    {
      label: "GET with a malformed id",
      request: versionedRequest("GET", "/tasks/not-a-uuid/completion"),
      ...methodNotAllowedAnswer("POST"),
    },
  ]);
});

Deno.test("malformed upstream answers are a 500 internal_error with their own log category and frame", async () => {
  const callback = "https://chat.openai.com/aip/callback";
  // The rate-limit attempt answers nothing; any answer stops the exchange.
  let rateLimitAnswered: unknown;
  try {
    await executeOAuthTokenGrant({
      grantType: "refresh_token",
      credentials: {
        clientId: "molip-gpt-client",
        clientSecret: "client-secret-value-123456",
      },
      refreshToken: "r".repeat(32),
      scope: null,
    }, () => Promise.resolve({ data: { unexpected: true }, error: null }));
  } catch (error) {
    rateLimitAnswered = error;
  }
  const disabledPush = pushConfig(() => undefined);
  const rows: Array<{
    label: string;
    error: unknown;
    logCategory: string;
    frame: string;
    message?: string;
  }> = [
    {
      label: "database text without a code",
      error: databaseError({ message: "<html>PRIVATE</html>" }),
      logCategory: "database:unknown",
      frame: "databaseError",
    },
    {
      label: "an unmapped database code",
      error: databaseError({ code: "XX000", message: "PRIVATE" }),
      logCategory: "database:XX000",
      frame: "databaseError",
    },
    {
      label: "a lowercase database code",
      error: databaseError({ code: "xx000" }),
      logCategory: "database:unknown",
      frame: "databaseError",
    },
    {
      label: "a GPT import receipt",
      error: caught(() => parseGptRoadmapImportResponse({})),
      logCategory: "gpt_import_response:invalid",
      frame: "parseGptRoadmapImportResponse",
    },
    {
      label: "a new authorization that is not an object",
      error: caught(() => authorizationIdResponse(null)),
      logCategory: "oauth_response:authorization_create",
      frame: "objectValue",
    },
    {
      label: "a new authorization without a UUID",
      error: caught(() => authorizationIdResponse({ authorization_id: "bad" })),
      logCategory: "oauth_response:authorization_create",
      frame: "internalValue",
    },
    {
      label: "authorization details that are not an object",
      error: caught(() => parseOAuthAuthorizationDetails(null)),
      logCategory: "oauth_response:authorization_details",
      frame: "objectValue",
    },
    {
      label: "authorization details without a client",
      error: caught(() => parseOAuthAuthorizationDetails({})),
      logCategory: "oauth_response:authorization_client",
      frame: "objectValue",
    },
    {
      label: "authorization details without a user",
      error: caught(() => parseOAuthAuthorizationDetails({ client: {} })),
      logCategory: "oauth_response:authorization_user",
      frame: "objectValue",
    },
    {
      label: "empty authorization details",
      error: caught(() =>
        parseOAuthAuthorizationDetails({ client: {}, user: {} })
      ),
      logCategory: "oauth_response:authorization_details",
      frame: "internalValue",
    },
    {
      label: "an approval that is not an object",
      error: caught(() => approvalRedirect(null, callback)),
      logCategory: "oauth_response:authorization_approve",
      frame: "objectValue",
    },
    {
      label: "an approval for another redirect",
      error: caught(() =>
        approvalRedirect({
          redirect_uri: "https://attacker.example/callback",
          code: "c".repeat(32),
          state: "opaque-state",
        }, callback)
      ),
      logCategory: "oauth_response:authorization_approve",
      frame: "internalValue",
    },
    {
      label: "a denial that is not an object",
      error: caught(() => denialRedirect(null, callback)),
      logCategory: "oauth_response:authorization_deny",
      frame: "objectValue",
    },
    {
      label: "a denial without its state",
      error: caught(() => denialRedirect({ redirect_uri: callback }, callback)),
      logCategory: "oauth_response:authorization_deny",
      frame: "internalValue",
    },
    {
      label: "a token answer that is not an object",
      error: caught(() => parseOAuthTokenResponse(null)),
      logCategory: "oauth_response:token",
      frame: "objectValue",
    },
    {
      label: "a token of another type",
      error: caught(() => parseOAuthTokenResponse({ token_type: "bearer" })),
      logCategory: "oauth_response:token",
      frame: "internalValue",
    },
    {
      label: "a rate-limit attempt that answered",
      error: rateLimitAnswered,
      logCategory: "oauth_rate_limit_response:invalid",
      frame: "executeOAuthTokenGrant",
    },
    {
      label: "a grant revocation that is not an object",
      error: caught(() => parseOAuthGrantRevocationResponse(null)),
      logCategory: "oauth_response:grant_revoke",
      frame: "parseOAuthGrantRevocationResponse",
    },
    {
      label: "push settings that are not an object",
      error: caught(() => pushSettingsResponse(null, disabledPush)),
      logCategory: "push_contract",
      frame: "contractError",
      message: "push settings response is malformed",
    },
    {
      label: "push settings without a title choice",
      error: caught(() =>
        pushSettingsResponse({ show_task_title: "yes" }, disabledPush)
      ),
      logCategory: "push_contract",
      frame: "contractError",
      message: "push settings response is malformed",
    },
    {
      label: "a device without a UUID",
      error: caught(() => pushSubscriptionResponse({ id: "bad" })),
      logCategory: "push_contract",
      frame: "contractError",
      message: "push subscription response is malformed",
    },
  ];
  for (const row of rows) {
    assertApiErrorFields(row.error, {
      status: 500,
      code: "internal_error",
      message: row.message ?? "The request could not be completed",
      logCategory: row.logCategory,
      frame: row.frame,
    }, row.label);
  }

  // Anything else that is thrown gets the same answer and is logged by name.
  const records: string[] = [];
  const original = console.error;
  console.error = (...values: unknown[]) => {
    records.push(values.map(String).join(" "));
  };
  try {
    const context = {
      requestId: "request-internal-error",
      origin: "https://www.molip.app",
      allowedOrigin: "https://www.molip.app",
      method: "GET",
      path: "/api/v1/tasks",
    };
    for (
      const [thrown, name] of [
        [new TypeError("PRIVATE"), "TypeError"],
        ["PRIVATE", "NonError"],
      ] as const
    ) {
      records.length = 0;
      const response = errorResponse(context, thrown);
      assert(response.status === 500, `${name}: ${response.status}`);
      const text = await response.text();
      assert(text === INTERNAL_ERROR_BODY, `${name}: ${text}`);
      assertSameJson(headerEntries(response), CORS_JSON_HEADERS);
      assert(records.length === 1, `${name}: ${JSON.stringify(records)}`);
      assert(!records[0].includes("PRIVATE"), records[0]);
      const record = JSON.parse(records[0]);
      assert(record.category === name, records[0]);
      assert(record.error_name === name, records[0]);
      assert(record.status === 500, records[0]);
      assert(record.code === "internal_error", records[0]);
    }
  } finally {
    console.error = original;
  }
});

Deno.test("a route answers a malformed database result with one reported internal_error", async () => {
  const authorizationId = "5d7e8f90-1a2b-4c3d-8e4f-5a6b7c8d9e0f";
  const rows: Array<{
    path: string;
    rpc: string;
    args: JsonObject;
    answer: unknown;
    frame: string;
    category?: string;
    consentChecks?: number;
  }> = [
    {
      path: `/tasks/${VERSIONED_ID}`,
      rpc: "api_get_task",
      args: { id: VERSIONED_ID },
      answer: [1],
      frame: "ensureObject",
    },
    {
      path: "/roadmap/today?date=2026-12-08",
      rpc: "api_today_roadmaps",
      args: { target_date: "2026-12-08" },
      answer: { roadmaps: {} },
      frame: "handleTodayRoadmaps",
    },
    {
      path: "/tasks",
      rpc: "api_list_tasks",
      args: { filters: {} },
      answer: { tasks: {} },
      frame: "handleTasks",
    },
    {
      path: "/tasks",
      rpc: "api_list_tasks",
      args: { filters: {} },
      answer: { tasks: [], has_more: "no", next_offset: null },
      frame: "handleTasks",
    },
    {
      path: "/bootstrap?date=2026-12-08",
      rpc: "api_bootstrap",
      args: { target_date: "2026-12-08", filters: {} },
      answer: { projects: [] },
      frame: "handleBootstrap",
    },
    {
      path: "/tasks/day?date=2026-12-08",
      rpc: "api_tasks_for_date",
      args: { target_date: "2026-12-08" },
      answer: { tasks: null },
      frame: "handleTasksForDate",
    },
    {
      path: "/reports/tasks?period=day",
      rpc: "api_task_activity_report",
      args: { report_period: "day", anchor_date: null },
      answer: { days: [], summary: [] },
      frame: "handleTaskActivityReport",
    },
    {
      path: `/oauth/authorization/${authorizationId}`,
      rpc: "api_oauth_authorization_details",
      args: { authorization_id: authorizationId },
      // Well formed, but the details of another authorization.
      answer: {
        authorization_id: VERSIONED_ID,
        client: {
          id: "molip-gpt-client",
          name: "Molip Roadmap",
          uri: "https://www.molip.app",
          logo_uri: null,
        },
        user: { id: PUSH_USER_ID, email: "owner@example.com" },
        scope: "roadmap.write",
        redirect_uri: "https://chat.openai.com/aip/callback",
      },
      frame: "oauthAuthorizationDetails",
      category: "oauth_response:authorization_id_mismatch",
      // Authorization decisions come before the legal consent gate.
      consentChecks: 0,
    },
  ];
  for (const row of rows) {
    const label = `${row.path} ${JSON.stringify(row.answer).slice(0, 60)}`;
    const category = row.category ?? "ApiError";
    const reported: ServerErrorDetails[] = [];
    useServerErrorReporter({
      enabled: true,
      report: (details) => {
        reported.push(details);
        return true;
      },
    });
    try {
      await withRoutes({}, {
        rpc: { [row.rpc]: () => Response.json(row.answer) },
      }, async (routes) => {
        const response = await routes.send(
          apiRequest("GET", row.path, {
            headers: { origin: "https://www.molip.app" },
          }),
        );
        assert(response.status === 500, `${label}: ${response.status}`);
        const text = await response.text();
        assert(text === INTERNAL_ERROR_BODY, `${label}: ${text}`);
        assertSameJson(
          headerEntries(response),
          CORS_JSON_HEADERS,
          `${label}: ${JSON.stringify(headerEntries(response))}`,
        );
        assertSameJson(routes.rpcCalls(), [{ name: row.rpc, args: row.args }]);
        assert(
          routes.consentChecks() === (row.consentChecks ?? 1),
          `${label}: consent gate`,
        );

        const logged = errorLogs(routes.logs);
        assert(logged.length === 1, `${label}: ${JSON.stringify(logged)}`);
        const [record] = logged;
        assertSameJson({
          request_id: record.request_id,
          method: record.method,
          path: record.path,
          status: record.status,
          code: record.code,
          category: record.category,
          error_name: record.error_name,
        }, {
          request_id: response.headers.get("x-request-id"),
          method: "GET",
          path: new URL(`${API_BASE}${row.path}`).pathname,
          status: 500,
          code: "internal_error",
          category,
          error_name: "ApiError",
        });
        const [first] = record.stack as string[];
        assert(first?.startsWith(`at ${row.frame} (`), `${label}: ${first}`);

        // Sentry gets the same category and the same first frame.
        assert(reported.length === 1, `${label}: ${reported.length} reports`);
        const [report] = reported;
        assertSameJson({
          status: report.status,
          code: report.code,
          category: report.category,
          errorName: report.errorName,
          message: report.message,
        }, {
          status: 500,
          code: "internal_error",
          category,
          errorName: "ApiError",
          message: "The request could not be completed",
        });
        const top = parseServerStack(report.stack).at(-1);
        assert(top?.function === row.frame, `${label}: ${JSON.stringify(top)}`);
      });
    } finally {
      useServerErrorReporter(null);
    }
  }
});

Deno.test("the shared UUID pattern is anchored, ignores case and keeps no state", () => {
  assert(
    UUID_PATTERN.source ===
      "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$",
    UUID_PATTERN.source,
  );
  // Five modules test with this one object: a g or y flag would make each
  // test() start where another caller's left off.
  assert(UUID_PATTERN.flags === "i", UUID_PATTERN.flags);
});

Deno.test("the base_version helpers give the versioned routes' answers", () => {
  const invalid = (message: string) => ({
    status: 422,
    code: "validation_error",
    message,
  });

  assertApiErrorFields(
    caught(() => requireBaseVersion({})),
    invalid("base_version is required"),
    "no base_version",
  );
  // An own key is enough, whatever its value; the value is checked next.
  requireBaseVersion({ base_version: undefined });
  assertApiErrorFields(
    caught(() => requireBaseVersion(Object.create({ base_version: 1 }))),
    invalid("base_version is required"),
    "an inherited base_version",
  );

  for (const value of [1, Number.MAX_SAFE_INTEGER]) {
    assert(baseVersionValue(value) === value, String(value));
  }
  for (
    const value of [0, Number.MAX_SAFE_INTEGER + 1, "1", 1.5, null, undefined]
  ) {
    assertApiErrorFields(
      caught(() => baseVersionValue(value)),
      invalid(BASE_VERSION_RANGE),
      `base_version ${JSON.stringify(value)}`,
    );
  }

  const fromQuery = (query: string) =>
    queryBaseVersion(new URLSearchParams(query));
  for (
    const [query, message] of [
      ["", "base_version is required"],
      ["base_version=", "base_version must be an integer"],
      ["base_version=1&base_version=2", "base_version must not be repeated"],
    ]
  ) {
    assertApiErrorFields(
      caught(() => fromQuery(query)),
      invalid(message),
      JSON.stringify(query),
    );
  }
  assert(fromQuery("base_version=7") === 7, "base_version=7");
  assert(fromQuery("base_version=01") === 1, "base_version=01");
});

Deno.test("internalError makes the 500 internal_error and its caller stays the first frame", () => {
  const rows: Array<[string, ApiError, string | undefined, string]> = [
    [
      "no arguments",
      internalError(),
      undefined,
      "The request could not be completed",
    ],
    [
      "a category",
      internalError("cat"),
      "cat",
      "The request could not be completed",
    ],
    ["a category and a message", internalError("cat", "msg"), "cat", "msg"],
  ];
  for (const [label, error, logCategory, message] of rows) {
    assert(error instanceof ApiError, `${label}: ${String(error)}`);
    assert(error.name === "ApiError", `${label}: ${error.name}`);
    assertApiErrorFields(error, {
      status: 500,
      code: "internal_error",
      message,
      logCategory,
    }, label);
  }

  // The log and Sentry lead with this frame, so it must not be the helper.
  function fromCaller() {
    return internalError();
  }
  const top = redactedStackFrames(fromCaller().stack)[0] ?? "";
  assert(top.startsWith("at fromCaller "), top);
});
