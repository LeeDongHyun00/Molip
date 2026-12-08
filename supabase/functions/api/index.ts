import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { databaseError } from "../_shared/database-error.ts";
import { requireGoogleOnlyAuthProvider } from "../_shared/auth-provider.ts";
import {
  ApiError,
  createRequestContext,
  emptyResponse,
  errorResponse,
  jsonResponse,
  logSlowRequest,
  optionsResponse,
  type RequestContext,
  requestLogPath,
  requireAllowedOrigin,
} from "../_shared/http.ts";
import {
  requestBudgetEnd,
  UPSTREAM_DEADLINE_MESSAGE,
  UPSTREAM_RETRY_AFTER,
  upstreamFetch,
} from "../_shared/upstream-deadline.ts";
import {
  assertAllowedKeys,
  assertAllowedQueryKeys,
  booleanValue,
  colorValue,
  dateOrTimestampValue,
  dateValue,
  drainRequestBody,
  hasOwn,
  idempotencyKey,
  integerValue,
  isJsonObject,
  type JsonObject,
  localeValue,
  localTimeValue,
  queryBoolean,
  queryInteger,
  readJsonObject,
  singleQueryValue,
  stringValue,
  timestampValue,
  timezoneValue,
  uuidValue,
  validationError,
} from "../_shared/validation.ts";
import {
  TASK_DURATION_MINUTES,
  TASK_ESTIMATE_MINUTES,
  TASK_PRIORITY,
  TASK_WRITE_FIELDS,
  TEXT_LIMITS,
} from "../_shared/data-contract.ts";
import {
  gptRoadmapImportKey,
  parseGptRoadmapImport,
  parseGptRoadmapImportResponse,
} from "./gpt-roadmap.ts";
import {
  parseConsentRequest,
  parsePlanGenerationRequest,
  planGenerationConfig,
  runPlanGeneration,
} from "./plan-generation.ts";
import { generatePlanDraft } from "../_shared/plan-draft/index.ts";
import {
  dispatchPushMessages,
  dispatchSecretMatches,
  outcomeCounts,
  parsePushDispatch,
  parsePushSettingsUpdate,
  parsePushSubscription,
  PUSH_DISPATCH_DEADLINE_MS,
  PUSH_DISPATCH_MAX_BODY_BYTES,
  type PushConfig,
  pushSettingsResponse,
  pushSubscriptionResponse,
  reportPushConfigProblems,
  resolvePushConfig,
} from "./push.ts";
import {
  approvalRedirect,
  authorizationIdResponse,
  denialRedirect,
  executeOAuthTokenGrant,
  mapOAuthAccessDatabaseError,
  normalizeOAuthTokenError,
  OAuthError,
  opaqueAccessToken,
  parseOAuthAuthorizationDetails,
  parseOAuthAuthorizationRequest,
  parseOAuthTokenRequest,
} from "./oauth-broker.ts";
import {
  parseOAuthGrantRevocationResponse,
  requireEmptyOAuthGrantRevokeBody,
} from "./oauth-grant-revoke.ts";
import { handleMcp, MCP_CHALLENGE, MCP_RESOURCE, mcpMetadata } from "./mcp.ts";

interface AuthContext {
  /** The caller's client, bounded by the request's upstream budget. */
  client: SupabaseClient;
  /**
   * The same caller with only the per-call limit, for writes that start after
   * the budget is spent: the plan generation receipt follows the model call.
   */
  unbudgetedClient(): SupabaseClient;
  user: {
    id: string;
    email: string;
  };
}

const PROJECT_FIELDS = "id,name,color";
const AUTH_USER_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TASK_CURSOR_PATTERN = /^[A-Za-z0-9_-]{1,512}$/;
// The web writes the same task fields; both read them from the shared
// contract, so a field cannot be added on one side only.
const TASK_MUTABLE_FIELDS = TASK_WRITE_FIELDS;
const TASK_FILTER_FIELDS = [
  "today",
  "q",
  "completed",
  "project_id",
  "priority",
  "due_after",
  "due_before",
  "limit",
  "cursor",
  "offset",
] as const;
const ROADMAP_STAGE_FIELDS = [
  "title",
  "description",
  "start_date",
  "target_date",
  "after_stage_id",
] as const;
const ROADMAP_STAGE_MUTABLE_FIELDS = [
  "title",
  "description",
  "start_date",
  "target_date",
] as const;

function fallbackContext(request: Request): RequestContext {
  return {
    requestId: crypto.randomUUID(),
    origin: request.headers.get("origin"),
    allowedOrigin: null,
    method: request.method,
    path: requestLogPath(request.url),
    startedAt: performance.now(),
  };
}

function apiPath(url: URL): string | null {
  const match = /(?:^|\/)api\/v1(?=\/|$)/.exec(url.pathname);
  if (!match) return null;
  const start = match.index + (match[0].startsWith("/") ? 7 : 6);
  const suffix = url.pathname.slice(start);
  if (!suffix || suffix === "/") return "/";
  return suffix.length > 1 && suffix.endsWith("/")
    ? suffix.slice(0, -1)
    : suffix;
}

function methodNotAllowed(methods: string[]): never {
  throw new ApiError(
    405,
    "method_not_allowed",
    "Method is not allowed for this endpoint",
    undefined,
    { allow: methods.join(", ") },
  );
}

function requireMethod(request: Request, methods: string[]): void {
  if (!methods.includes(request.method)) methodNotAllowed(methods);
}

function bearerToken(request: Request): string {
  const authorization = request.headers.get("authorization");
  const match = authorization?.match(/^Bearer ([^\s]+)$/i);
  if (!match || match[1].length > 8192) {
    throw new ApiError(
      401,
      "unauthorized",
      "A valid Authorization Bearer token is required",
    );
  }
  return match[1];
}

function requiredEnvironment(name: string): string {
  const value = Deno.env.get(name)?.trim();
  if (!value) {
    throw new ApiError(
      500,
      "configuration_error",
      `${name} is not configured`,
    );
  }
  return value;
}

function supabasePublicKey(): string {
  const hostedKeys = Deno.env.get("SUPABASE_PUBLISHABLE_KEYS")?.trim();
  if (hostedKeys) {
    try {
      const parsed: unknown = JSON.parse(hostedKeys);
      if (
        isJsonObject(parsed) &&
        typeof parsed.default === "string" &&
        parsed.default.length > 0
      ) {
        return parsed.default;
      }
      throw new Error("default publishable key is missing");
    } catch {
      throw new ApiError(
        500,
        "configuration_error",
        "SUPABASE_PUBLISHABLE_KEYS is invalid",
      );
    }
  }

  const localPublishableKey = Deno.env.get("SUPABASE_PUBLISHABLE_KEY")?.trim();
  if (localPublishableKey) return localPublishableKey;
  return requiredEnvironment("SUPABASE_ANON_KEY");
}

// Without a context the calls keep no deadline. Only the OAuth token exchange
// relies on that: cut off after the database committed, it would have used
// up a one-time code or revoked the whole grant.
function serviceClient(context?: RequestContext): SupabaseClient {
  return createClient(
    requiredEnvironment("SUPABASE_URL"),
    requiredEnvironment("SUPABASE_SERVICE_ROLE_KEY"),
    {
      ...(context
        ? { global: { fetch: upstreamFetch(requestBudgetEnd(context)) } }
        : {}),
      auth: {
        autoRefreshToken: false,
        detectSessionInUrl: false,
        persistSession: false,
      },
    },
  );
}

function userClient(token: string, upstream: typeof fetch): SupabaseClient {
  return createClient(
    requiredEnvironment("SUPABASE_URL"),
    supabasePublicKey(),
    {
      global: {
        headers: { Authorization: `Bearer ${token}` },
        fetch: upstream,
      },
      auth: {
        autoRefreshToken: false,
        detectSessionInUrl: false,
        persistSession: false,
      },
    },
  );
}

async function authenticate(
  request: Request,
  context: RequestContext,
): Promise<AuthContext> {
  const token = bearerToken(request);
  const client = userClient(token, upstreamFetch(requestBudgetEnd(context)));
  const { data, error } = await client.auth.getClaims(token);
  if (error || !data?.claims) {
    const authError = error as {
      status?: number;
      name?: string;
      message?: string;
    } | null;
    const status = authError?.status;
    if (
      status === 0 ||
      (status !== undefined && status >= 500) ||
      authError?.name === "AuthRetryableFetchError"
    ) {
      throw new ApiError(
        503,
        "authentication_unavailable",
        "Authentication service is temporarily unavailable",
        undefined,
        { "retry-after": UPSTREAM_RETRY_AFTER },
        // auth-js keeps the rejected fetch's message, status 0.
        authError?.message === UPSTREAM_DEADLINE_MESSAGE
          ? "upstream_timeout"
          : undefined,
      );
    }
    throw new ApiError(401, "unauthorized", "Authentication required");
  }
  const subject = data.claims.sub;
  if (typeof subject !== "string" || !AUTH_USER_ID_PATTERN.test(subject)) {
    throw new ApiError(401, "unauthorized", "Authentication required");
  }
  // Only signed-in user access tokens may reach product routes. Supabase
  // issues them with role and audience "authenticated".
  const audience = data.claims.aud;
  if (
    data.claims.role !== "authenticated" ||
    (
      audience !== "authenticated" &&
      !(Array.isArray(audience) && audience.includes("authenticated"))
    )
  ) {
    throw new ApiError(401, "unauthorized", "Authentication required");
  }
  requireGoogleOnlyAuthProvider(data.claims);
  if (Object.prototype.hasOwnProperty.call(data.claims, "client_id")) {
    throw new ApiError(401, "unauthorized", "Authentication required");
  }
  return {
    client,
    unbudgetedClient: () => userClient(token, upstreamFetch(null)),
    user: {
      id: subject.toLowerCase(),
      email: typeof data.claims.email === "string" ? data.claims.email : "",
    },
  };
}

async function rpc<T>(
  client: SupabaseClient,
  name: string,
  args: Record<string, unknown> = {},
  resource?: string,
): Promise<T> {
  const { data, error } = await client.rpc(name, args);
  if (error) throw databaseError(error, resource);
  return data as T;
}

function ensureObject(value: unknown): JsonObject {
  if (!isJsonObject(value)) {
    throw new ApiError(
      500,
      "internal_error",
      "The request could not be completed",
    );
  }
  return value;
}

async function consentStatus(auth: AuthContext): Promise<JsonObject> {
  return ensureObject(
    await rpc(auth.client, "api_current_consent_status"),
  );
}

function withConsent(
  profile: JsonObject,
  status: JsonObject,
): JsonObject {
  return {
    ...profile,
    consent_required: status.consent_required,
    consent_version: status.consent_version,
    required_consent_version: status.required_version,
    consent_accepted_at: status.accepted_at,
  };
}

async function handleMe(
  request: Request,
  context: RequestContext,
  auth: AuthContext,
): Promise<Response> {
  requireMethod(request, ["GET", "PATCH", "DELETE"]);

  if (request.method === "PATCH") {
    const input = await readJsonObject(request);
    assertAllowedKeys(input, ["timezone", "locale"]);
    if (!hasOwn(input, "timezone") && !hasOwn(input, "locale")) {
      throw validationError("At least one profile field is required");
    }
    const patch: Record<string, unknown> = {};
    if (hasOwn(input, "timezone")) {
      patch.timezone = timezoneValue(input.timezone);
    }
    if (hasOwn(input, "locale")) {
      patch.locale = localeValue(input.locale);
    }
    const profile = ensureObject(
      await rpc(auth.client, "api_update_profile", { patch }, "User"),
    );
    return jsonResponse(context, {
      user: withConsent(profile, await consentStatus(auth)),
    });
  }

  if (request.method === "DELETE") {
    await drainRequestBody(request);
    await rpc(auth.client, "api_delete_account", {}, "User");
    return emptyResponse(context);
  }

  const [profileRead, status] = await Promise.allSettled([
    auth.client
      .from("profiles")
      .select("timezone,locale,preferences_initialized")
      .eq("id", auth.user.id)
      .maybeSingle(),
    consentStatus(auth),
  ]);
  // The consent RPC runs _molip_require_user(), the database's verdict on the
  // identity, so its error wins: deleted 401, profile-only 500, outage 503.
  if (status.status === "rejected") throw status.reason;
  if (profileRead.status === "rejected") throw profileRead.reason;
  const { data, error } = profileRead.value;
  if (error) throw databaseError(error, "User");
  if (!data) {
    throw new ApiError(
      500,
      "profile_missing",
      "User profile has not been initialized",
    );
  }
  const profile = {
    id: auth.user.id,
    email: auth.user.email ?? "",
    timezone: data.timezone,
    locale: data.locale,
    preferences_initialized: data.preferences_initialized,
  };
  return jsonResponse(context, {
    user: withConsent(profile, status.value),
  });
}

async function handlePreferenceClaim(
  request: Request,
  context: RequestContext,
  auth: AuthContext,
): Promise<Response> {
  requireMethod(request, ["POST"]);
  const input = await readJsonObject(request);
  assertAllowedKeys(input, ["timezone", "locale"]);
  if (!hasOwn(input, "timezone") || !hasOwn(input, "locale")) {
    throw validationError("timezone and locale are required");
  }
  const profile = ensureObject(
    await rpc(auth.client, "api_claim_profile_preferences", {
      timezone: timezoneValue(input.timezone),
      locale: localeValue(input.locale),
    }, "User"),
  );
  return jsonResponse(context, {
    user: withConsent(profile, await consentStatus(auth)),
  });
}

async function handleConsent(
  request: Request,
  context: RequestContext,
  auth: AuthContext,
): Promise<Response> {
  requireMethod(request, ["POST"]);
  const input = await readJsonObject(request);
  assertAllowedKeys(input, [
    "document_version",
    "locale",
    "age_confirmed_14_plus",
    "terms_accepted",
    "privacy_acknowledged",
  ]);
  for (
    const field of [
      "document_version",
      "locale",
      "age_confirmed_14_plus",
      "terms_accepted",
      "privacy_acknowledged",
    ]
  ) {
    if (!hasOwn(input, field)) {
      throw validationError(`${field} is required`);
    }
  }

  const status = ensureObject(
    await rpc(auth.client, "api_record_current_consent", {
      document_version: stringValue(
        input.document_version,
        "document_version",
        { min: 10, max: 32 },
      ),
      locale: localeValue(input.locale),
      age_confirmed_14_plus: booleanValue(
        input.age_confirmed_14_plus,
        "age_confirmed_14_plus",
      ),
      terms_accepted: booleanValue(
        input.terms_accepted,
        "terms_accepted",
      ),
      privacy_acknowledged: booleanValue(
        input.privacy_acknowledged,
        "privacy_acknowledged",
      ),
    }, "Consent"),
  );

  const { data, error } = await auth.client
    .from("profiles")
    .select("timezone,locale,preferences_initialized")
    .eq("id", auth.user.id)
    .maybeSingle();
  if (error) throw databaseError(error, "User");
  if (!data) {
    throw new ApiError(
      500,
      "profile_missing",
      "User profile has not been initialized",
    );
  }
  return jsonResponse(context, {
    user: withConsent({
      id: auth.user.id,
      email: auth.user.email ?? "",
      timezone: data.timezone,
      locale: data.locale,
      preferences_initialized: data.preferences_initialized,
    }, status),
  });
}

function parseProjectCreate(input: JsonObject): {
  name: string;
  color: string | null;
} {
  assertAllowedKeys(input, ["name", "color"]);
  if (!hasOwn(input, "name")) throw validationError("name is required");
  return {
    name: stringValue(input.name, "name", {
      trim: true,
      min: 1,
      max: TEXT_LIMITS.projectName,
    }) as string,
    color: hasOwn(input, "color") ? colorValue(input.color) : null,
  };
}

function parseProjectUpdate(input: JsonObject): Record<string, unknown> {
  assertAllowedKeys(input, ["name", "color"]);
  const patch: Record<string, unknown> = {};
  if (hasOwn(input, "name")) {
    patch.name = stringValue(input.name, "name", {
      trim: true,
      min: 1,
      max: TEXT_LIMITS.projectName,
    });
  }
  if (hasOwn(input, "color")) patch.color = colorValue(input.color);
  if (!Object.keys(patch).length) {
    throw validationError("At least one project field is required");
  }
  return patch;
}

async function handleProjects(
  request: Request,
  context: RequestContext,
  auth: AuthContext,
): Promise<Response> {
  requireMethod(request, ["GET", "POST"]);

  if (request.method === "POST") {
    const key = idempotencyKey(request);
    const input = parseProjectCreate(await readJsonObject(request));
    const project = ensureObject(
      await rpc(
        auth.client,
        "api_create_project",
        { name: input.name, color: input.color, key },
        "Project",
      ),
    );
    return jsonResponse(context, project, 201);
  }

  const { data, error } = await auth.client
    .from("projects")
    .select(PROJECT_FIELDS)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true });
  if (error) throw databaseError(error, "Project");
  return jsonResponse(context, { projects: data ?? [] });
}

async function handleProject(
  request: Request,
  context: RequestContext,
  auth: AuthContext,
  id: string,
): Promise<Response> {
  const projectId = uuidValue(id, "project id") as string;
  requireMethod(request, ["GET", "PATCH", "DELETE"]);

  if (request.method === "GET") {
    const { data, error } = await auth.client
      .from("projects")
      .select(PROJECT_FIELDS)
      .eq("id", projectId)
      .maybeSingle();
    if (error) throw databaseError(error, "Project");
    if (!data) throw new ApiError(404, "not_found", "Project not found");
    return jsonResponse(context, data);
  }

  if (request.method === "PATCH") {
    const key = idempotencyKey(request);
    const patch = parseProjectUpdate(await readJsonObject(request));
    return jsonResponse(
      context,
      ensureObject(
        await rpc(
          auth.client,
          "api_update_project",
          { project_id: projectId, patch, key },
          "Project",
        ),
      ),
    );
  }

  const key = idempotencyKey(request);
  await rpc(
    auth.client,
    "api_delete_project",
    { project_id: projectId, key },
    "Project",
  );
  return emptyResponse(context);
}

function parseRoadmapStageCreate(
  input: JsonObject,
): Record<string, unknown> {
  assertAllowedKeys(input, ROADMAP_STAGE_FIELDS);
  if (!hasOwn(input, "title")) {
    throw validationError("title is required");
  }
  const payload: Record<string, unknown> = {
    title: stringValue(input.title, "title", {
      trim: true,
      min: 1,
      max: TEXT_LIMITS.stageTitle,
    }),
  };
  if (hasOwn(input, "description")) {
    payload.description = stringValue(input.description, "description", {
      max: TEXT_LIMITS.stageDescription,
    });
  }
  for (const field of ["start_date", "target_date"] as const) {
    if (hasOwn(input, field)) {
      payload[field] = input[field] === null
        ? null
        : dateValue(input[field], field);
    }
  }
  if (hasOwn(input, "after_stage_id")) {
    payload.after_stage_id = uuidValue(
      input.after_stage_id,
      "after_stage_id",
      true,
    );
  }
  return payload;
}

function parseRoadmapStageUpdate(input: JsonObject): {
  patch: Record<string, unknown>;
  baseVersion: number;
} {
  assertAllowedKeys(input, [...ROADMAP_STAGE_MUTABLE_FIELDS, "base_version"]);
  if (!hasOwn(input, "base_version")) {
    throw validationError("base_version is required");
  }
  const baseVersion = integerValue(
    input.base_version,
    "base_version",
    1,
    Number.MAX_SAFE_INTEGER,
  );
  const patch: Record<string, unknown> = {};
  if (hasOwn(input, "title")) {
    patch.title = stringValue(input.title, "title", {
      trim: true,
      min: 1,
      max: TEXT_LIMITS.stageTitle,
    });
  }
  if (hasOwn(input, "description")) {
    patch.description = stringValue(input.description, "description", {
      max: TEXT_LIMITS.stageDescription,
    });
  }
  for (const field of ["start_date", "target_date"] as const) {
    if (hasOwn(input, field)) {
      patch[field] = input[field] === null
        ? null
        : dateValue(input[field], field);
    }
  }
  if (!Object.keys(patch).length) {
    throw validationError("At least one roadmap stage field is required");
  }
  return { patch, baseVersion };
}

async function handleProjectRoadmap(
  request: Request,
  context: RequestContext,
  auth: AuthContext,
  id: string,
): Promise<Response> {
  requireMethod(request, ["GET"]);
  const projectId = uuidValue(id, "project id") as string;
  return jsonResponse(
    context,
    ensureObject(
      await rpc(
        auth.client,
        "api_roadmap_snapshot",
        { project_id: projectId },
        "Roadmap",
      ),
    ),
  );
}

async function handleTodayRoadmaps(
  request: Request,
  context: RequestContext,
  auth: AuthContext,
  url: URL,
): Promise<Response> {
  requireMethod(request, ["GET"]);
  const date = reportDate(url, "date");
  if (date === null) throw validationError("date is required");
  const response = ensureObject(
    await rpc(
      auth.client,
      "api_today_roadmaps",
      { target_date: date },
      "Roadmap",
    ),
  );
  if (!Array.isArray(response.roadmaps)) {
    throw new ApiError(
      500,
      "internal_error",
      "The request could not be completed",
    );
  }
  return jsonResponse(context, response);
}

async function handleRoadmapStages(
  request: Request,
  context: RequestContext,
  auth: AuthContext,
  projectIdValue: string,
): Promise<Response> {
  requireMethod(request, ["POST"]);
  const projectId = uuidValue(projectIdValue, "project id") as string;
  const key = idempotencyKey(request);
  const payload = parseRoadmapStageCreate(await readJsonObject(request));
  return jsonResponse(
    context,
    ensureObject(
      await rpc(
        auth.client,
        "api_create_roadmap_stage",
        { project_id: projectId, payload, key },
        "Roadmap stage",
      ),
    ),
    201,
  );
}

async function handleRoadmapStage(
  request: Request,
  context: RequestContext,
  auth: AuthContext,
  stageIdValue: string,
): Promise<Response> {
  requireMethod(request, ["PATCH"]);
  const stageId = uuidValue(stageIdValue, "stage id") as string;
  const { patch, baseVersion } = parseRoadmapStageUpdate(
    await readJsonObject(request),
  );
  const key = idempotencyKey(request);
  return jsonResponse(
    context,
    ensureObject(
      await rpc(
        auth.client,
        "api_update_roadmap_stage",
        {
          stage_id: stageId,
          patch,
          base_version: baseVersion,
          key,
        },
        "Roadmap stage",
      ),
    ),
  );
}

async function handleRoadmapStageTasks(
  request: Request,
  context: RequestContext,
  auth: AuthContext,
  stageIdValue: string,
): Promise<Response> {
  requireMethod(request, ["POST"]);
  const stageId = uuidValue(stageIdValue, "stage id") as string;
  const key = idempotencyKey(request);
  const payload = parseTaskFields(await readJsonObject(request), true);
  return jsonResponse(
    context,
    ensureObject(
      await rpc(
        auth.client,
        "api_create_roadmap_task",
        { stage_id: stageId, payload, key },
        "Task",
      ),
    ),
    201,
  );
}

async function handleGptRoadmaps(
  request: Request,
  context: RequestContext,
): Promise<Response> {
  requireMethod(request, ["POST"]);
  const accessToken = opaqueAccessToken(request);
  const { requestId, payload } = parseGptRoadmapImport(
    await readJsonObject(request),
  );
  const key = gptRoadmapImportKey(request, requestId);
  const { data, error } = await serviceClient(context).rpc(
    "api_import_gpt_roadmap_oauth",
    { access_token: accessToken, payload, key },
  );
  if (error) throw mapOAuthAccessDatabaseError(error);
  return jsonResponse(
    context,
    parseGptRoadmapImportResponse(data),
    201,
  );
}

function oauthErrorResponse(
  context: RequestContext,
  error: OAuthError,
): Response {
  return jsonResponse(
    context,
    {
      error: error.errorCode,
      error_description: error.message,
    },
    error.status,
    {
      pragma: "no-cache",
      ...error.headers,
    },
  );
}

function redirectResponse(
  context: RequestContext,
  location: string,
): Response {
  return emptyResponse(context, 302, {
    location,
    "referrer-policy": "no-referrer",
  });
}

async function handleOAuthAuthorize(
  request: Request,
  context: RequestContext,
  url: URL,
  mcp = false,
): Promise<Response> {
  requireMethod(request, ["GET"]);
  const input = parseOAuthAuthorizationRequest(
    url,
    mcp ? MCP_RESOURCE : undefined,
  );
  await requireOAuthClientBoundary(input.clientId, mcp, context);
  const authorization = ensureObject(
    await rpc(
      serviceClient(context),
      "api_oauth_create_authorization_request",
      {
        client_id: input.clientId,
        redirect_uri: input.redirectUri,
        response_type: input.responseType,
        state: input.state,
        scope: input.scope,
        code_challenge: input.codeChallenge,
        code_challenge_method: input.codeChallengeMethod,
      },
      "OAuth client",
    ),
  );
  const consent = new URL("https://www.molip.app/oauth/consent");
  consent.searchParams.set(
    "authorization_id",
    authorizationIdResponse(authorization),
  );
  return redirectResponse(context, consent.toString());
}

async function handleOAuthAuthorization(
  request: Request,
  context: RequestContext,
  auth: AuthContext,
  authorizationIdValue: string,
  decision?: "approve" | "deny",
): Promise<Response> {
  const authorizationId = uuidValue(
    authorizationIdValue,
    "authorization id",
  ) as string;

  if (decision === undefined) {
    requireMethod(request, ["GET"]);
    const details = await oauthAuthorizationDetails(auth, authorizationId);
    return jsonResponse(context, details);
  }

  requireMethod(request, ["POST"]);
  const input = await readJsonObject(request);
  assertAllowedKeys(input, []);
  const details = await oauthAuthorizationDetails(auth, authorizationId);
  const response = await rpc(
    auth.client,
    decision === "approve"
      ? "api_oauth_approve_authorization"
      : "api_oauth_deny_authorization",
    { authorization_id: authorizationId },
    "OAuth authorization",
  );
  return jsonResponse(
    context,
    {
      redirect_url: decision === "approve"
        ? approvalRedirect(response, details.redirect_uri)
        : denialRedirect(response, details.redirect_uri),
    },
    200,
    { pragma: "no-cache" },
  );
}

async function handleOAuthGrantRevoke(
  request: Request,
  context: RequestContext,
  auth: AuthContext,
): Promise<Response> {
  if (request.method !== "POST") await drainRequestBody(request);
  requireMethod(request, ["POST"]);
  await requireEmptyOAuthGrantRevokeBody(request);
  return jsonResponse(
    context,
    parseOAuthGrantRevocationResponse(
      await rpc(
        auth.client,
        "api_oauth_revoke_all_action_grants",
        {},
        "OAuth Action grant",
      ),
    ),
  );
}

async function oauthAuthorizationDetails(
  auth: AuthContext,
  authorizationId: string,
) {
  const details = parseOAuthAuthorizationDetails(
    await rpc(
      auth.client,
      "api_oauth_authorization_details",
      { authorization_id: authorizationId },
      "OAuth authorization",
    ),
  );
  if (details.authorization_id !== authorizationId) {
    throw new ApiError(
      500,
      "internal_error",
      "The request could not be completed",
      undefined,
      undefined,
      "oauth_response:authorization_id_mismatch",
    );
  }
  return details;
}

async function handleOAuthToken(
  request: Request,
  context: RequestContext,
  mcp = false,
): Promise<Response> {
  requireMethod(request, ["POST"]);
  try {
    const grant = await parseOAuthTokenRequest(
      request,
      mcp ? MCP_RESOURCE : undefined,
    );
    await requireOAuthClientBoundary(grant.credentials.clientId, mcp);
    const client = serviceClient();
    const token = await executeOAuthTokenGrant(
      grant,
      async (name, args) => {
        const { data, error } = await client.rpc(name, args);
        return { data, error };
      },
    );
    return jsonResponse(
      context,
      token,
      200,
      { pragma: "no-cache" },
    );
  } catch (error) {
    if (!(error instanceof OAuthError)) {
      console.error(JSON.stringify({
        request_id: context.requestId,
        code: "temporarily_unavailable",
        category: "oauth_token_internal",
      }));
    }
    return oauthErrorResponse(context, normalizeOAuthTokenError(error));
  }
}

async function handlePlanGeneration(
  request: Request,
  context: RequestContext,
  auth: AuthContext,
  path: string,
): Promise<Response> {
  const config = planGenerationConfig((name) => Deno.env.get(name));
  // Disabled deployments look exactly like ones without the feature.
  if (!config.enabled) throw new ApiError(404, "not_found", "Route not found");

  if (path === "/plans/generation") {
    requireMethod(request, ["GET"]);
    return jsonResponse(
      context,
      await rpc(auth.client, "api_plan_generation_status"),
    );
  }
  if (path === "/plans/generation/consent") {
    // DELETE never gets here: the router sends it to
    // handlePlanGenerationConsentWithdrawal.
    requireMethod(request, ["POST", "DELETE"]);
    const version = parseConsentRequest(await readJsonObject(request));
    return jsonResponse(
      context,
      await rpc(auth.client, "api_accept_plan_generation_consent", { version }),
    );
  }

  requireMethod(request, ["POST"]);
  const key = idempotencyKey(request);
  const input = parsePlanGenerationRequest(await readJsonObject(request));
  const result = await runPlanGeneration(input, key, {
    reserve: (payload, requestKey) =>
      rpc(auth.client, "api_reserve_plan_generation", {
        payload,
        key: requestKey,
      }),
    // Both start after the model call, which may outlast the request budget;
    // the web waits longer for this route.
    complete: (requestId, response, meta) =>
      rpc(auth.unbudgetedClient(), "api_complete_plan_generation", {
        request_id: requestId,
        response,
        meta,
      }),
    release: (requestId) =>
      rpc(auth.unbudgetedClient(), "api_release_plan_generation", {
        request_id: requestId,
      }),
    generate: (goal, startDate) =>
      generatePlanDraft(goal, {
        apiKey: config.apiKey,
        startDate,
        model: config.model,
        timeoutMs: 45_000,
      }),
    report: (category) =>
      console.error(JSON.stringify({
        request_id: context.requestId,
        category,
      })),
  });
  return jsonResponse(context, result.body);
}

// Withdrawal also deletes the caller's stored drafts. It works whether or not
// the feature is enabled, so consent and drafts given while it was on can
// always be taken back.
async function handlePlanGenerationConsentWithdrawal(
  request: Request,
  context: RequestContext,
  auth: AuthContext,
): Promise<Response> {
  // Succeeds when there is no consent, so a repeated tap is harmless.
  await drainRequestBody(request);
  await rpc(
    auth.client,
    "api_withdraw_plan_generation_consent",
    {},
    "Plan generation consent",
  );
  return emptyResponse(context);
}

async function currentPushConfig(): Promise<PushConfig> {
  const config = await resolvePushConfig((name) => Deno.env.get(name));
  reportPushConfigProblems(config.problems);
  return config;
}

async function enabledPushConfig(): Promise<PushConfig> {
  const config = await currentPushConfig();
  // Disabled deployments look exactly like ones without the feature.
  if (!config.enabled) throw new ApiError(404, "not_found", "Route not found");
  return config;
}

// Called by the database through pg_net, never by a browser. The shared
// secret is the only credential; no database client is created here.
async function handlePushDispatch(
  request: Request,
  context: RequestContext,
): Promise<Response> {
  const deadline = performance.now() + PUSH_DISPATCH_DEADLINE_MS;
  const config = await enabledPushConfig();
  requireMethod(request, ["POST"]);
  if (
    !await dispatchSecretMatches(
      request.headers.get("x-molip-dispatch-secret"),
      config.dispatchSecret,
    )
  ) {
    throw new ApiError(401, "unauthorized", "Authentication required");
  }
  // A malformed or stale batch (not_after) is refused before any push starts.
  const messages = parsePushDispatch(
    await readJsonObject(request, { maxBytes: PUSH_DISPATCH_MAX_BODY_BYTES }),
  );
  const results = await dispatchPushMessages(messages, {
    vapid: config.vapid,
    deadline,
  });
  // Counts only: endpoints, keys and titles never reach the logs.
  console.log(JSON.stringify({
    request_id: context.requestId,
    category: "push_dispatch",
    messages: results.length,
    ...outcomeCounts(results),
  }));
  return jsonResponse(context, { results });
}

async function handlePushSettings(
  request: Request,
  context: RequestContext,
  auth: AuthContext,
): Promise<Response> {
  const config = await enabledPushConfig();
  requireMethod(request, ["GET", "PATCH"]);
  if (request.method === "PATCH") {
    const showTaskTitle = parsePushSettingsUpdate(
      await readJsonObject(request),
    );
    return jsonResponse(
      context,
      pushSettingsResponse(
        await rpc(auth.client, "api_update_push_settings", {
          show_task_title: showTaskTitle,
        }, "Push settings"),
        config,
      ),
    );
  }
  return jsonResponse(
    context,
    pushSettingsResponse(
      await rpc(auth.client, "api_push_settings", {}, "Push settings"),
      config,
    ),
  );
}

async function handlePushSubscriptions(
  request: Request,
  context: RequestContext,
  auth: AuthContext,
): Promise<Response> {
  await enabledPushConfig();
  requireMethod(request, ["PUT"]);
  const subscription = parsePushSubscription(await readJsonObject(request));
  return jsonResponse(
    context,
    pushSubscriptionResponse(
      await rpc(
        auth.client,
        "api_upsert_push_subscription",
        { ...subscription },
        "Push subscription",
      ),
    ),
  );
}

async function handlePushSubscription(
  request: Request,
  context: RequestContext,
  auth: AuthContext,
  subscriptionIdValue: string,
): Promise<Response> {
  // Turning a device off works whether or not the feature is enabled, so rows
  // stored while it was on can always be removed. Any other method looks like
  // a deployment without the feature while it is off.
  if (request.method !== "DELETE") await enabledPushConfig();
  requireMethod(request, ["DELETE"]);
  const subscriptionId = uuidValue(
    subscriptionIdValue,
    "subscription id",
  ) as string;
  await drainRequestBody(request);
  await rpc(
    auth.client,
    "api_delete_push_subscription",
    { subscription_id: subscriptionId },
    "Push subscription",
  );
  return emptyResponse(context);
}

async function requireOAuthClientBoundary(
  clientId: string,
  mcp: boolean,
  // Authorize passes its context for the deadline; the token exchange does
  // not (see serviceClient).
  context?: RequestContext,
): Promise<void> {
  const { data, error } = await serviceClient(context).from(
    "oauth_action_endpoint_clients",
  )
    .select("endpoint").eq("client_id", clientId).maybeSingle();
  if (error) {
    throw new OAuthError(
      503,
      "temporarily_unavailable",
      "OAuth service is temporarily unavailable",
    );
  }
  if ((data?.endpoint === "mcp.roadmaps.create") !== mcp) {
    throw new OAuthError(
      401,
      "invalid_client",
      "Client is not registered for this connection",
    );
  }
}

function parseTaskFields(
  input: JsonObject,
  create: boolean,
): Record<string, unknown> {
  assertAllowedKeys(input, TASK_MUTABLE_FIELDS);
  const payload: Record<string, unknown> = {};

  if (create && !hasOwn(input, "title")) {
    throw validationError("title is required");
  }
  if (hasOwn(input, "project_id")) {
    payload.project_id = uuidValue(input.project_id, "project_id", true);
  } else if (create) {
    payload.project_id = null;
  }
  if (hasOwn(input, "title")) {
    payload.title = stringValue(input.title, "title", {
      trim: true,
      min: 1,
      max: TEXT_LIMITS.taskTitle,
    });
  }
  if (hasOwn(input, "notes")) {
    payload.notes = stringValue(input.notes, "notes", {
      max: TEXT_LIMITS.taskNotes,
    });
  } else if (create) {
    payload.notes = "";
  }
  if (hasOwn(input, "estimate_minutes")) {
    payload.estimate_minutes = integerValue(
      input.estimate_minutes,
      "estimate_minutes",
      TASK_ESTIMATE_MINUTES.min,
      TASK_ESTIMATE_MINUTES.max,
    );
  } else if (create) {
    payload.estimate_minutes = 0;
  }
  if (hasOwn(input, "priority")) {
    payload.priority = integerValue(
      input.priority,
      "priority",
      TASK_PRIORITY.min,
      TASK_PRIORITY.max,
    );
  } else if (create) {
    payload.priority = 2;
  }
  if (hasOwn(input, "due_at")) {
    payload.due_at = timestampValue(input.due_at, "due_at");
  } else if (create) {
    payload.due_at = null;
  }
  if (hasOwn(input, "scheduled_date")) {
    payload.scheduled_date = input.scheduled_date === null
      ? null
      : dateValue(input.scheduled_date, "scheduled_date");
  } else if (create) {
    payload.scheduled_date = null;
  }
  const hasStartTime = hasOwn(input, "start_time");
  const hasEndTime = hasOwn(input, "end_time");
  if (hasStartTime) {
    payload.start_time = localTimeValue(input.start_time, "start_time");
  }
  if (hasEndTime) {
    payload.end_time = localTimeValue(input.end_time, "end_time");
  }
  if (hasOwn(input, "end_day_offset")) {
    payload.end_day_offset = integerValue(
      input.end_day_offset,
      "end_day_offset",
      0,
      1,
    );
  }
  if (
    hasStartTime &&
    hasEndTime &&
    payload.start_time !== null &&
    payload.end_time !== null
  ) {
    const startTime = payload.start_time as string;
    const endTime = payload.end_time as string;
    if (endTime === startTime) {
      throw validationError("start_time and end_time cannot be equal");
    }
    const inferredOffset = endTime < startTime ? 1 : 0;
    if (
      payload.end_day_offset !== undefined &&
      payload.end_day_offset !== inferredOffset
    ) {
      throw validationError(
        "end_day_offset does not match the time range",
      );
    }
  }

  if (hasOwn(input, "schedule_input_mode")) {
    const mode = stringValue(
      input.schedule_input_mode,
      "schedule_input_mode",
    );
    if (!["end_time", "duration"].includes(mode as string)) {
      throw validationError(
        "schedule_input_mode must be end_time or duration",
      );
    }
    payload.schedule_input_mode = mode;
  }
  if (hasOwn(input, "duration_minutes")) {
    payload.duration_minutes = input.duration_minutes === null
      ? null
      : integerValue(
        input.duration_minutes,
        "duration_minutes",
        TASK_DURATION_MINUTES.min,
        TASK_DURATION_MINUTES.max,
      );
  }
  if (hasOwn(input, "reminder_enabled")) {
    payload.reminder_enabled = booleanValue(
      input.reminder_enabled,
      "reminder_enabled",
    );
  }
  if (hasOwn(input, "reminder_offset_minutes")) {
    payload.reminder_offset_minutes = input.reminder_offset_minutes === null
      ? null
      : integerValue(
        input.reminder_offset_minutes,
        "reminder_offset_minutes",
        0,
        525_600,
      );
  }
  if (hasOwn(input, "repeat_frequency")) {
    const frequency = stringValue(
      input.repeat_frequency,
      "repeat_frequency",
    );
    if (
      !["none", "daily", "weekly", "monthly", "yearly"].includes(
        frequency as string,
      )
    ) {
      throw validationError("repeat_frequency is invalid");
    }
    payload.repeat_frequency = frequency;
  }
  if (hasOwn(input, "repeat_interval")) {
    payload.repeat_interval = integerValue(
      input.repeat_interval,
      "repeat_interval",
      1,
      365,
    );
  }
  if (hasOwn(input, "repeat_end_type")) {
    const endType = stringValue(input.repeat_end_type, "repeat_end_type");
    if (!["never", "date", "count"].includes(endType as string)) {
      throw validationError("repeat_end_type is invalid");
    }
    payload.repeat_end_type = endType;
  }
  if (hasOwn(input, "repeat_end_date")) {
    payload.repeat_end_date = input.repeat_end_date === null
      ? null
      : dateValue(input.repeat_end_date, "repeat_end_date");
  }
  if (hasOwn(input, "repeat_end_count")) {
    payload.repeat_end_count = input.repeat_end_count === null
      ? null
      : integerValue(
        input.repeat_end_count,
        "repeat_end_count",
        1,
        10_000,
      );
  }

  if (!create && !Object.keys(payload).length) {
    throw validationError("At least one task field is required");
  }
  return payload;
}

function parseTaskFilters(
  url: URL,
  extraAllowedKeys: readonly string[] = [],
): Record<string, unknown> {
  assertAllowedQueryKeys(url.searchParams, [
    ...TASK_FILTER_FIELDS,
    ...extraAllowedKeys,
  ]);
  const filters: Record<string, unknown> = {};

  const today = queryBoolean(
    singleQueryValue(url.searchParams, "today"),
    "today",
  );
  if (today !== undefined) filters.today = today;

  const query = singleQueryValue(url.searchParams, "q");
  if (query !== undefined) {
    filters.q = stringValue(query, "q", { trim: true, max: 200 });
  }

  const completed = queryBoolean(
    singleQueryValue(url.searchParams, "completed"),
    "completed",
  );
  if (completed !== undefined) filters.completed = completed;

  const projectId = singleQueryValue(url.searchParams, "project_id");
  if (projectId !== undefined) {
    filters.project_id = uuidValue(projectId, "project_id");
  }

  const priority = queryInteger(
    singleQueryValue(url.searchParams, "priority"),
    "priority",
    0,
    4,
  );
  if (priority !== undefined) filters.priority = priority;

  for (const field of ["due_after", "due_before"] as const) {
    const value = singleQueryValue(url.searchParams, field);
    if (value !== undefined) {
      filters[field] = dateOrTimestampValue(value, field);
    }
  }

  const limit = queryInteger(
    singleQueryValue(url.searchParams, "limit"),
    "limit",
    1,
    100,
  );
  if (limit !== undefined) filters.limit = limit;
  const cursor = singleQueryValue(url.searchParams, "cursor");
  if (cursor !== undefined) {
    const parsed = stringValue(cursor, "cursor", { min: 1, max: 512 });
    if (parsed === null || !TASK_CURSOR_PATTERN.test(parsed)) {
      throw validationError("cursor must be an opaque base64url cursor");
    }
    filters.cursor = parsed;
  }
  const offset = queryInteger(
    singleQueryValue(url.searchParams, "offset"),
    "offset",
    0,
    1_000_000,
  );
  if (offset !== undefined) filters.offset = offset;
  if (cursor !== undefined && offset !== undefined) {
    throw validationError("cursor and offset cannot be combined");
  }

  return filters;
}

async function fetchTask(
  client: SupabaseClient,
  id: string,
): Promise<JsonObject> {
  return ensureObject(
    await rpc(client, "api_get_task", { id }, "Task"),
  );
}

async function handleTasks(
  request: Request,
  context: RequestContext,
  auth: AuthContext,
  url: URL,
): Promise<Response> {
  requireMethod(request, ["GET", "POST"]);

  if (request.method === "POST") {
    const key = idempotencyKey(request);
    const payload = parseTaskFields(await readJsonObject(request), true);
    const task = ensureObject(
      await rpc(
        auth.client,
        "api_create_task",
        { payload, key },
        "Task",
      ),
    );
    return jsonResponse(context, task, 201);
  }

  const taskList = ensureObject(
    await rpc(
      auth.client,
      "api_list_tasks",
      { filters: parseTaskFilters(url) },
      "Task",
    ),
  );
  if (!Array.isArray(taskList.tasks)) {
    throw new ApiError(
      500,
      "internal_error",
      "The request could not be completed",
    );
  }
  if (
    typeof taskList.has_more !== "boolean" ||
    (
      taskList.next_offset !== null &&
      (
        !Number.isSafeInteger(taskList.next_offset) ||
        Number(taskList.next_offset) < 0
      )
    ) ||
    (
      taskList.next_cursor !== undefined &&
      taskList.next_cursor !== null &&
      (
        typeof taskList.next_cursor !== "string" ||
        !TASK_CURSOR_PATTERN.test(taskList.next_cursor)
      )
    )
  ) {
    throw new ApiError(
      500,
      "internal_error",
      "The request could not be completed",
    );
  }
  return jsonResponse(context, taskList);
}

async function handleBootstrap(
  request: Request,
  context: RequestContext,
  auth: AuthContext,
  url: URL,
): Promise<Response> {
  requireMethod(request, ["GET"]);
  const filters = parseTaskFilters(url, ["date"]);
  const date = singleQueryValue(url.searchParams, "date");
  if (date === undefined) throw validationError("date is required");
  const response = ensureObject(
    await rpc(
      auth.client,
      "api_bootstrap",
      { target_date: dateValue(date, "date"), filters },
      "Task",
    ),
  );
  if (
    !Array.isArray(response.projects) ||
    !Array.isArray(response.days) ||
    !isJsonObject(response.timer) ||
    !isJsonObject(response.tasks) ||
    !Array.isArray(response.tasks.tasks)
  ) {
    throw new ApiError(
      500,
      "internal_error",
      "The request could not be completed",
    );
  }
  return jsonResponse(context, response);
}

async function handleTasksForDate(
  request: Request,
  context: RequestContext,
  auth: AuthContext,
  url: URL,
): Promise<Response> {
  requireMethod(request, ["GET"]);
  const taskList = ensureObject(
    await rpc(
      auth.client,
      "api_tasks_for_date",
      { target_date: reportDate(url, "date") },
      "Task",
    ),
  );
  if (!Array.isArray(taskList.tasks)) {
    throw new ApiError(
      500,
      "internal_error",
      "The request could not be completed",
    );
  }
  return jsonResponse(context, taskList);
}

async function handleTask(
  request: Request,
  context: RequestContext,
  auth: AuthContext,
  id: string,
): Promise<Response> {
  const taskId = uuidValue(id, "task id") as string;
  requireMethod(request, ["GET", "PATCH", "DELETE"]);

  if (request.method === "GET") {
    return jsonResponse(context, await fetchTask(auth.client, taskId));
  }

  if (request.method === "PATCH") {
    const input = await readJsonObject(request);
    assertAllowedKeys(input, [...TASK_MUTABLE_FIELDS, "base_version"]);
    if (!hasOwn(input, "base_version")) {
      throw validationError("base_version is required");
    }
    const baseVersion = integerValue(
      input.base_version,
      "base_version",
      1,
      Number.MAX_SAFE_INTEGER,
    );
    const patch = { ...input };
    delete patch.base_version;
    const parsedPatch = parseTaskFields(patch, false);
    const key = idempotencyKey(request);
    return jsonResponse(
      context,
      ensureObject(
        await rpc(
          auth.client,
          "api_update_task",
          {
            task_id: taskId,
            patch: parsedPatch,
            base_version: baseVersion,
            key,
          },
          "Task",
        ),
      ),
    );
  }

  const url = new URL(request.url);
  assertAllowedQueryKeys(url.searchParams, ["base_version"]);
  const baseVersion = queryInteger(
    singleQueryValue(url.searchParams, "base_version"),
    "base_version",
    1,
    Number.MAX_SAFE_INTEGER,
  );
  if (baseVersion === undefined) {
    throw validationError("base_version is required");
  }
  const key = idempotencyKey(request);
  await rpc(
    auth.client,
    "api_delete_task",
    { task_id: taskId, base_version: baseVersion, key },
    "Task",
  );
  return emptyResponse(context);
}

async function handleCompletion(
  request: Request,
  context: RequestContext,
  auth: AuthContext,
  id: string,
): Promise<Response> {
  requireMethod(request, ["POST"]);
  const taskId = uuidValue(id, "task id") as string;
  const input = await readJsonObject(request);
  assertAllowedKeys(input, ["completed", "base_version"]);
  if (!hasOwn(input, "completed")) {
    throw validationError("completed is required");
  }
  if (!hasOwn(input, "base_version")) {
    throw validationError("base_version is required");
  }
  const completed = booleanValue(input.completed, "completed");
  const baseVersion = integerValue(
    input.base_version,
    "base_version",
    1,
    Number.MAX_SAFE_INTEGER,
  );
  const key = idempotencyKey(request);
  return jsonResponse(
    context,
    ensureObject(
      await rpc(
        auth.client,
        "api_set_task_completion",
        {
          task_id: taskId,
          completed,
          base_version: baseVersion,
          key,
        },
        "Task",
      ),
    ),
  );
}

async function handleTimerCurrent(
  request: Request,
  context: RequestContext,
  auth: AuthContext,
): Promise<Response> {
  if (request.method !== "GET") await drainRequestBody(request);
  requireMethod(request, ["GET"]);
  const snapshot = ensureObject(
    await rpc(auth.client, "api_timer_current", {}, "Timer"),
  );
  return jsonResponse(context, snapshot);
}

async function handleTimerAction(
  request: Request,
  context: RequestContext,
  auth: AuthContext,
  action: string,
): Promise<Response> {
  if (request.method !== "POST") await drainRequestBody(request);
  requireMethod(request, ["POST"]);
  if (!["start", "pause", "resume", "stop"].includes(action)) {
    await drainRequestBody(request);
    throw new ApiError(404, "not_found", "Endpoint not found");
  }
  const input = await readJsonObject(request);
  const key = idempotencyKey(request);
  const hasExpectedTimer = hasOwn(input, "expected_timer_id");
  const hasBaseRevision = hasOwn(input, "base_revision");
  const hasEffectiveAt = hasOwn(input, "effective_at");
  const hasEffectiveElapsed = hasOwn(
    input,
    "effective_elapsed_seconds",
  );
  if (hasEffectiveAt !== hasEffectiveElapsed) {
    throw validationError(
      "effective_at and effective_elapsed_seconds must be provided together",
    );
  }
  const hasEffectiveIntent = hasEffectiveAt && hasEffectiveElapsed;
  const isLegacyRequest = !hasExpectedTimer && !hasBaseRevision &&
    !hasEffectiveIntent;

  if (isLegacyRequest) {
    // The dedicated compatibility RPC is replay-only: a response-lost request
    // with a retained idempotency key receives its original response, while
    // every fresh revision-less command fails closed instead of mutating a
    // newer timer selected by another device.
    assertAllowedKeys(input, ["task_id"]);
    const legacyTaskId = hasOwn(input, "task_id")
      ? uuidValue(input.task_id, "task_id", action !== "start")
      : null;
    if (action === "start" && !legacyTaskId) {
      throw validationError("task_id is required to start a timer");
    }
    const legacySnapshot = ensureObject(
      await rpc(
        auth.client,
        "api_timer_action_legacy_replay",
        {
          action,
          task_id: legacyTaskId,
          key,
        },
        "Timer",
      ),
    );
    return jsonResponse(context, legacySnapshot);
  }

  assertAllowedKeys(
    input,
    action === "start"
      ? [
        "task_id",
        "expected_timer_id",
        "base_revision",
        ...(hasEffectiveIntent
          ? ["effective_at", "effective_elapsed_seconds"]
          : []),
      ]
      : [
        "expected_timer_id",
        "base_revision",
        ...(hasEffectiveIntent
          ? ["effective_at", "effective_elapsed_seconds"]
          : []),
      ],
  );
  if (!hasExpectedTimer || !hasBaseRevision) {
    throw validationError(
      "expected_timer_id and base_revision must be provided together",
    );
  }

  const taskId = hasOwn(input, "task_id")
    ? uuidValue(input.task_id, "task_id")
    : null;
  if (action === "start" && !taskId) {
    throw validationError("task_id is required to start a timer");
  }
  const expectedTimerId = uuidValue(
    input.expected_timer_id,
    "expected_timer_id",
    true,
  );
  const baseRevision = integerValue(
    input.base_revision,
    "base_revision",
    0,
    Number.MAX_SAFE_INTEGER,
  );
  const effectiveAt = hasEffectiveIntent
    ? timestampValue(input.effective_at, "effective_at", false) as string
    : null;
  const effectiveElapsedSeconds = hasEffectiveIntent
    ? integerValue(
      input.effective_elapsed_seconds,
      "effective_elapsed_seconds",
      0,
      Number.MAX_SAFE_INTEGER,
    )
    : null;

  if (action === "start" && expectedTimerId !== null) {
    throw validationError("expected_timer_id must be null to start a timer");
  }
  if (action !== "start" && expectedTimerId === null) {
    throw validationError(
      "expected_timer_id is required for this timer action",
    );
  }

  const snapshot = ensureObject(
    hasEffectiveIntent
      ? await rpc(
        auth.client,
        "api_timer_action_v3",
        {
          action,
          task_id: taskId,
          expected_timer_id: expectedTimerId,
          base_revision: baseRevision,
          effective_at: effectiveAt,
          effective_elapsed_seconds: effectiveElapsedSeconds,
          key,
        },
        "Timer",
      )
      : await rpc(
        auth.client,
        "api_timer_action",
        {
          action,
          task_id: taskId,
          expected_timer_id: expectedTimerId,
          base_revision: baseRevision,
          key,
        },
        "Timer",
      ),
  );
  return jsonResponse(context, snapshot);
}

function reportDate(url: URL, field: "date" | "week_start"): string | null {
  assertAllowedQueryKeys(url.searchParams, [field]);
  const value = singleQueryValue(url.searchParams, field);
  if (value === undefined) return null;
  const parsed = dateValue(value, field);
  if (
    field === "week_start" &&
    new Date(`${parsed}T00:00:00.000Z`).getUTCDay() !== 1
  ) {
    throw validationError("week_start must be a Monday");
  }
  return parsed;
}

function taskActivityReportQuery(url: URL): {
  period: "day" | "week" | "month";
  anchor: string | null;
} {
  assertAllowedQueryKeys(url.searchParams, ["period", "anchor"]);
  const period = singleQueryValue(url.searchParams, "period");
  if (
    period === undefined ||
    !["day", "week", "month"].includes(period)
  ) {
    throw validationError("period must be day, week, or month");
  }
  const anchorValue = singleQueryValue(url.searchParams, "anchor");
  return {
    period: period as "day" | "week" | "month",
    anchor: anchorValue === undefined ? null : dateValue(anchorValue, "anchor"),
  };
}

async function handleTaskActivityReport(
  request: Request,
  context: RequestContext,
  auth: AuthContext,
  url: URL,
): Promise<Response> {
  requireMethod(request, ["GET"]);
  const query = taskActivityReportQuery(url);
  const report = ensureObject(
    await rpc(
      auth.client,
      "api_task_activity_report",
      {
        report_period: query.period,
        anchor_date: query.anchor,
      },
      "Report",
    ),
  );
  if (!Array.isArray(report.days) || !isJsonObject(report.summary)) {
    throw new ApiError(
      500,
      "internal_error",
      "The request could not be completed",
    );
  }
  return jsonResponse(context, report);
}

async function handleReport(
  request: Request,
  context: RequestContext,
  auth: AuthContext,
  url: URL,
  period: "daily" | "weekly",
): Promise<Response> {
  requireMethod(request, ["GET"]);
  const argument = period === "daily" ? "date" : "week_start";
  const report = ensureObject(
    await rpc(
      auth.client,
      period === "daily" ? "api_daily_report" : "api_weekly_report",
      { [argument]: reportDate(url, argument) },
      "Report",
    ),
  );
  return jsonResponse(context, report);
}

async function route(
  request: Request,
  context: RequestContext,
): Promise<Response> {
  requireAllowedOrigin(context);
  if (request.method === "OPTIONS") return optionsResponse(context);

  const url = new URL(request.url);
  const path = apiPath(url);
  if (!path) {
    throw new ApiError(404, "not_found", "Endpoint not found");
  }

  if (path === "/health") {
    requireMethod(request, ["GET"]);
    return jsonResponse(context, {
      status: "ok",
      server_now: new Date().toISOString(),
      capabilities: {
        // This flag is a deployment contract: the matching database migration
        // and this Edge version must be released before web clients enable the
        // roadmap surface.
        roadmap: true,
        // This narrower flag distinguishes the one-shot Today RPC from older
        // deployments that already supported per-project roadmap snapshots.
        roadmap_today: true,
        // Stage dates and titles use versioned, idempotent PATCH semantics.
        // Older Roadmap deployments must not be probed for this route.
        roadmap_stage_update: true,
        // GPT Actions can atomically import an approved roadmap and its tasks.
        gpt_roadmap_import: true,
        // OAuth credentials are brokered as opaque, revocable tokens.
        oauth_broker: true,
        // Private ChatGPT MCP connection with a separate OAuth audience.
        mcp_roadmap_import: true,
        // Release only after 20260930010000_browser_roadmap_import.sql.
        browser_roadmap_import: true,
        // Server-side plan drafts. Off unless PLAN_GENERATION_ENABLED=true
        // and ANTHROPIC_API_KEY are set; needs 20261023010000_plan_generation.sql
        // and 20261031010000_plan_generation_claude_consent.sql.
        plan_generation: planGenerationConfig((name) =>
          Deno.env.get(name)
        ).enabled,
        // Web Push task reminders. Off unless PUSH_REMINDERS_ENABLED=true
        // and valid VAPID keys and dispatch secret are set; needs
        // 20261207100000_push_reminders.sql and
        // 20261207100100_push_dispatch_schedule.sql.
        push_reminders: (await currentPushConfig()).enabled,
        // GET /bootstrap composes projects, timer, tasks, and the three-day
        // plan window in one RPC. Web clients fall back to the individual
        // routes when this flag or the route is missing.
        bootstrap: true,
      },
    });
  }

  if (path === "/oauth/authorize") {
    try {
      return await handleOAuthAuthorize(request, context, url);
    } catch (error) {
      if (error instanceof OAuthError) {
        return oauthErrorResponse(context, error);
      }
      throw error;
    }
  }
  if (path === "/oauth/token") {
    return handleOAuthToken(request, context);
  }
  if (path === "/gpt/roadmaps") {
    return handleGptRoadmaps(request, context);
  }
  if (
    path === "/mcp/resource-metadata" || path === "/mcp/authorization-metadata"
  ) {
    requireMethod(request, ["GET"]);
    return jsonResponse(
      context,
      mcpMetadata(
        path === "/mcp/resource-metadata" ? "resource" : "authorization",
      ),
    );
  }
  if (path === "/mcp/oauth/authorize") {
    try {
      return await handleOAuthAuthorize(request, context, url, true);
    } catch (error) {
      if (error instanceof OAuthError) {
        return oauthErrorResponse(context, error);
      }
      throw error;
    }
  }
  if (path === "/mcp/oauth/token") {
    return handleOAuthToken(request, context, true);
  }
  if (path === "/internal/push/dispatch") {
    return handlePushDispatch(request, context);
  }
  if (path === "/mcp") {
    const client = serviceClient(context);
    let token: string;
    try {
      token = opaqueAccessToken(request);
      const { error } = await client.rpc("_molip_mcp_user", {
        access_token: token,
      });
      if (error) throw mapOAuthAccessDatabaseError(error);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        return jsonResponse(context, { error: "invalid_token" }, 401, {
          "www-authenticate": MCP_CHALLENGE,
        });
      }
      throw error;
    }
    return handleMcp(request, context, async (payload, key) => {
      const { data, error } = await client.rpc("api_import_mcp_roadmap_oauth", {
        access_token: token,
        payload,
        key,
      });
      if (error) throw mapOAuthAccessDatabaseError(error);
      return data;
    });
  }

  const auth = await authenticate(request, context);

  const oauthAuthorizationMatch =
    /^\/oauth\/authorization\/([^/]+)(?:\/(approve|deny))?$/.exec(path);
  if (oauthAuthorizationMatch) {
    return handleOAuthAuthorization(
      request,
      context,
      auth,
      oauthAuthorizationMatch[1],
      oauthAuthorizationMatch[2] as "approve" | "deny" | undefined,
    );
  }

  // A user must be able to withdraw previously granted GPT access even when
  // a newer legal-document version is still awaiting acceptance.
  if (path === "/oauth/grants/revoke") {
    return handleOAuthGrantRevoke(request, context, auth);
  }
  // For the same reason, turning reminders off on a device (also part of
  // signing out) and withdrawing the server AI consent stay available, and
  // both also work while their feature is disabled.
  const pushSubscriptionMatch = /^\/push\/subscriptions\/([^/]+)$/.exec(path);
  if (pushSubscriptionMatch) {
    return handlePushSubscription(
      request,
      context,
      auth,
      pushSubscriptionMatch[1],
    );
  }
  if (path === "/plans/generation/consent" && request.method === "DELETE") {
    return handlePlanGenerationConsentWithdrawal(request, context, auth);
  }

  if (path === "/auth/me") {
    return handleMe(request, context, auth);
  }
  if (path === "/auth/me/preferences/claim") {
    return handlePreferenceClaim(request, context, auth);
  }
  if (path === "/auth/me/consent") {
    return handleConsent(request, context, auth);
  }

  await rpc(auth.client, "api_require_current_consent");

  if (
    path === "/plans/generation" || path === "/plans/generation/consent" ||
    path === "/plans/generate"
  ) {
    return handlePlanGeneration(request, context, auth, path);
  }
  if (path === "/push/settings") {
    return handlePushSettings(request, context, auth);
  }
  if (path === "/push/subscriptions") {
    return handlePushSubscriptions(request, context, auth);
  }

  if (path === "/roadmap/import") {
    requireMethod(request, ["POST"]);
    const { requestId, payload } = parseGptRoadmapImport(
      await readJsonObject(request),
    );
    const key = gptRoadmapImportKey(request, requestId);
    return jsonResponse(
      context,
      parseGptRoadmapImportResponse(
        await rpc(auth.client, "api_import_browser_roadmap", { payload, key }),
      ),
      201,
    );
  }

  if (path === "/projects") {
    return handleProjects(request, context, auth);
  }
  if (path === "/roadmap/today") {
    return handleTodayRoadmaps(request, context, auth, url);
  }
  const projectRoadmapStagesMatch = /^\/projects\/([^/]+)\/roadmap\/stages$/
    .exec(path);
  if (projectRoadmapStagesMatch) {
    return handleRoadmapStages(
      request,
      context,
      auth,
      projectRoadmapStagesMatch[1],
    );
  }
  const projectRoadmapMatch = /^\/projects\/([^/]+)\/roadmap$/.exec(path);
  if (projectRoadmapMatch) {
    return handleProjectRoadmap(
      request,
      context,
      auth,
      projectRoadmapMatch[1],
    );
  }
  const roadmapStageMatch = /^\/roadmap\/stages\/([^/]+)$/.exec(path);
  if (roadmapStageMatch) {
    return handleRoadmapStage(
      request,
      context,
      auth,
      roadmapStageMatch[1],
    );
  }
  const roadmapStageTasksMatch = /^\/roadmap\/stages\/([^/]+)\/tasks$/.exec(
    path,
  );
  if (roadmapStageTasksMatch) {
    return handleRoadmapStageTasks(
      request,
      context,
      auth,
      roadmapStageTasksMatch[1],
    );
  }
  const projectMatch = /^\/projects\/([^/]+)$/.exec(path);
  if (projectMatch) {
    return handleProject(request, context, auth, projectMatch[1]);
  }
  if (path === "/bootstrap") {
    return handleBootstrap(request, context, auth, url);
  }
  if (path === "/tasks") {
    return handleTasks(request, context, auth, url);
  }
  if (path === "/tasks/day") {
    return handleTasksForDate(request, context, auth, url);
  }
  const completionMatch = /^\/tasks\/([^/]+)\/completion$/.exec(path);
  if (completionMatch) {
    return handleCompletion(request, context, auth, completionMatch[1]);
  }
  const taskMatch = /^\/tasks\/([^/]+)$/.exec(path);
  if (taskMatch) {
    return handleTask(request, context, auth, taskMatch[1]);
  }
  if (path === "/timers/current") {
    return handleTimerCurrent(request, context, auth);
  }
  const timerMatch = /^\/timers\/([^/]+)$/.exec(path);
  if (timerMatch) {
    return handleTimerAction(
      request,
      context,
      auth,
      timerMatch[1],
    );
  }
  if (path === "/reports/daily") {
    return handleReport(request, context, auth, url, "daily");
  }
  if (path === "/reports/weekly") {
    return handleReport(request, context, auth, url, "weekly");
  }
  if (path === "/reports/tasks") {
    return handleTaskActivityReport(request, context, auth, url);
  }

  throw new ApiError(404, "not_found", "Endpoint not found");
}

Deno.serve(async (request) => {
  let context = fallbackContext(request);
  let response: Response;
  try {
    context = createRequestContext(request);
    response = await route(request, context);
  } catch (error) {
    response = errorResponse(context, error);
  }
  logSlowRequest(context, response.status);
  return response;
});
