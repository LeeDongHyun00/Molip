import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import {
  controlledDatabaseDetails,
  controlledDatabaseMessage,
} from "../_shared/database.ts";
import {
  ApiError,
  createRequestContext,
  emptyResponse,
  errorResponse,
  jsonResponse,
  optionsResponse,
  type RequestContext,
  requireAllowedOrigin,
} from "../_shared/http.ts";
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

interface AuthContext {
  client: SupabaseClient;
  user: {
    id: string;
    email: string;
  };
}

interface DatabaseError {
  code?: string;
  message?: string;
  details?: string;
  hint?: string;
}

const PROJECT_FIELDS = "id,name,color";
const AUTH_USER_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TASK_CURSOR_PATTERN = /^[A-Za-z0-9_-]{1,512}$/;
const TASK_MUTABLE_FIELDS = [
  "project_id",
  "title",
  "notes",
  "estimate_minutes",
  "priority",
  "due_at",
  "scheduled_date",
  "start_time",
  "end_time",
  "end_day_offset",
  "schedule_input_mode",
  "duration_minutes",
  "reminder_enabled",
  "reminder_offset_minutes",
  "repeat_frequency",
  "repeat_interval",
  "repeat_end_type",
  "repeat_end_date",
  "repeat_end_count",
] as const;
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

function fallbackContext(request: Request): RequestContext {
  return {
    requestId: crypto.randomUUID(),
    origin: request.headers.get("origin"),
    allowedOrigin: null,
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

async function authenticate(request: Request): Promise<AuthContext> {
  const token = bearerToken(request);
  const client = createClient(
    requiredEnvironment("SUPABASE_URL"),
    supabasePublicKey(),
    {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: {
        autoRefreshToken: false,
        detectSessionInUrl: false,
        persistSession: false,
      },
    },
  );
  const { data, error } = await client.auth.getClaims(token);
  if (error || !data?.claims) {
    const authError = error as {
      status?: number;
      name?: string;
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
        { "retry-after": "3" },
      );
    }
    throw new ApiError(401, "unauthorized", "Authentication required");
  }
  const subject = data.claims.sub;
  if (typeof subject !== "string" || !AUTH_USER_ID_PATTERN.test(subject)) {
    throw new ApiError(401, "unauthorized", "Authentication required");
  }
  return {
    client,
    user: {
      id: subject.toLowerCase(),
      email: typeof data.claims.email === "string" ? data.claims.email : "",
    },
  };
}

function databaseError(error: DatabaseError, resource?: string): ApiError {
  const message = error.message ?? "";
  const lowerMessage = message.toLowerCase();

  if (error.code === "PGRST116" || error.code === "P0002") {
    return new ApiError(
      404,
      "not_found",
      `${resource ?? "Resource"} not found`,
    );
  }
  if (
    error.code === "23505" ||
    error.code === "23503" ||
    error.code === "40001" ||
    lowerMessage.includes("molip_conflict:") ||
    lowerMessage.includes("already has an active timer") ||
    lowerMessage.includes("already paused") ||
    lowerMessage.includes("already running") ||
    lowerMessage.includes("no active timer") ||
    lowerMessage.includes("stop the active timer") ||
    lowerMessage.includes("different request")
  ) {
    return new ApiError(
      409,
      "conflict",
      controlledDatabaseMessage(
        message,
        "Request conflicts with current state",
      ),
      controlledDatabaseDetails(message, error.details),
    );
  }
  if (
    error.code === "23514" ||
    error.code === "22007" ||
    error.code === "22023" ||
    error.code === "22P02" ||
    error.code === "P0001"
  ) {
    if (lowerMessage.includes("not found")) {
      return new ApiError(
        404,
        "not_found",
        controlledDatabaseMessage(
          message,
          `${resource ?? "Resource"} not found`,
        ),
      );
    }
    return new ApiError(
      422,
      "validation_error",
      controlledDatabaseMessage(message, "Request data is invalid"),
    );
  }
  if (error.code === "42501") {
    return new ApiError(403, "forbidden", "Operation is not permitted");
  }

  console.error(JSON.stringify({
    database_error_code: error.code,
    database_error_message: error.message,
    database_error_details: error.details,
    database_error_hint: error.hint,
  }));
  return new ApiError(
    500,
    "internal_error",
    "The request could not be completed",
  );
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

async function handleMe(
  request: Request,
  context: RequestContext,
  auth: AuthContext,
): Promise<Response> {
  requireMethod(request, ["GET", "PATCH"]);

  if (request.method === "PATCH") {
    const input = await readJsonObject(request);
    assertAllowedKeys(input, ["timezone"]);
    if (!hasOwn(input, "timezone")) {
      throw validationError("timezone is required");
    }
    const timezone = timezoneValue(input.timezone);
    await rpc(auth.client, "api_update_timezone", { timezone }, "User");
    return jsonResponse(context, {
      user: {
        id: auth.user.id,
        email: auth.user.email ?? "",
        timezone,
      },
    });
  }

  const { data, error } = await auth.client
    .from("profiles")
    .select("timezone")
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
    user: {
      id: auth.user.id,
      email: auth.user.email ?? "",
      timezone: data.timezone,
    },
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
      max: 120,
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
      max: 120,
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
      max: 300,
    });
  }
  if (hasOwn(input, "notes")) {
    payload.notes = stringValue(input.notes, "notes", { max: 5000 });
  } else if (create) {
    payload.notes = "";
  }
  if (hasOwn(input, "estimate_minutes")) {
    payload.estimate_minutes = integerValue(
      input.estimate_minutes,
      "estimate_minutes",
      0,
      10080,
    );
  } else if (create) {
    payload.estimate_minutes = 0;
  }
  if (hasOwn(input, "priority")) {
    payload.priority = integerValue(input.priority, "priority", 0, 4);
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
        1,
        1439,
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

function parseTaskFilters(url: URL): Record<string, unknown> {
  assertAllowedQueryKeys(url.searchParams, TASK_FILTER_FIELDS);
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
    });
  }

  const auth = await authenticate(request);

  if (path === "/auth/me") {
    return handleMe(request, context, auth);
  }
  if (path === "/projects") {
    return handleProjects(request, context, auth);
  }
  const projectMatch = /^\/projects\/([^/]+)$/.exec(path);
  if (projectMatch) {
    return handleProject(request, context, auth, projectMatch[1]);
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
  try {
    context = createRequestContext(request);
    return await route(request, context);
  } catch (error) {
    return errorResponse(context, error);
  }
});
