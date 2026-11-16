// POST /plans/generate: reserve a daily quota unit, call the model through the
// shared plan-draft core, record the result for idempotent replay, and give
// the unit back when the model step fails. Dependencies are injected so the
// whole flow is testable without a database or a model provider.

import { ApiError } from "../_shared/http.ts";
import {
  assertAllowedKeys,
  dateValue,
  isJsonObject,
  type JsonObject,
  stringValue,
  validationError,
} from "../_shared/validation.ts";
import {
  type GeneratedPlanDraft,
  PlanModelError,
  prepareGoal,
} from "../_shared/plan-draft/index.ts";

export interface PlanGenerationRequest {
  goal: string;
  start_date: string;
}

export interface PlanGenerationQuota {
  limit: number;
  used: number;
  remaining: number;
  usage_date: string;
}

export interface PlanGenerationReservation {
  request_id: string;
  replay: JsonObject | null;
  quota: PlanGenerationQuota;
}

export interface PlanGenerationDeps {
  reserve(request: PlanGenerationRequest, key: string): Promise<unknown>;
  complete(
    requestId: string,
    response: JsonObject,
    meta: JsonObject,
  ): Promise<unknown>;
  release(requestId: string): Promise<unknown>;
  generate(goal: string, startDate: string): Promise<GeneratedPlanDraft>;
  /** Reports failures that must not reach the client, such as a lost write. */
  report?(category: string): void;
}

export interface PlanGenerationResult {
  replayed: boolean;
  body: JsonObject;
}

const START_DATE_WINDOW_DAYS = 2;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function addUtcDays(date: Date, days: number): string {
  const copy = new Date(date.getTime());
  copy.setUTCDate(copy.getUTCDate() + days);
  return copy.toISOString().slice(0, 10);
}

/**
 * The start date is the user's local today. Any time zone is at most a day
 * from UTC, so a date outside two days of the server's UTC date is rejected.
 */
export function parsePlanGenerationRequest(
  input: JsonObject,
  now = new Date(),
): PlanGenerationRequest {
  assertAllowedKeys(input, ["goal", "start_date"]);
  const raw = stringValue(input.goal, "goal", { trim: true, min: 1 }) ?? "";
  let goal: string;
  try {
    // Rejects a goal that is only instructions for the AI before a quota
    // unit is reserved; the text kept is still the text as written.
    goal = prepareGoal(raw).goal;
  } catch (error) {
    throw validationError(
      error instanceof Error ? error.message : "goal is invalid",
    );
  }
  const startDate = dateValue(input.start_date, "start_date");
  if (
    startDate < addUtcDays(now, -START_DATE_WINDOW_DAYS) ||
    startDate > addUtcDays(now, START_DATE_WINDOW_DAYS)
  ) {
    throw validationError("start_date must be the user's current date");
  }
  return { goal, start_date: startDate };
}

function invalidResult(message: string): ApiError {
  return new ApiError(
    500,
    "internal_error",
    message,
    undefined,
    undefined,
    "plan_generation_contract",
  );
}

function count(value: unknown, field: string): number {
  if (
    typeof value !== "number" || !Number.isInteger(value) || value < 0
  ) {
    throw invalidResult(`plan generation ${field} must be a count`);
  }
  return value;
}

export function parseQuota(value: unknown): PlanGenerationQuota {
  if (!isJsonObject(value)) {
    throw invalidResult("plan generation quota must be an object");
  }
  const usageDate = value.usage_date;
  if (typeof usageDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(usageDate)) {
    throw invalidResult("plan generation quota usage_date is invalid");
  }
  return {
    limit: count(value.limit, "limit"),
    used: count(value.used, "used"),
    remaining: count(value.remaining, "remaining"),
    usage_date: usageDate,
  };
}

export function parseReservation(value: unknown): PlanGenerationReservation {
  if (!isJsonObject(value)) {
    throw invalidResult("plan generation reservation must be an object");
  }
  if (
    typeof value.request_id !== "string" || !UUID_PATTERN.test(value.request_id)
  ) {
    throw invalidResult("plan generation reservation id is invalid");
  }
  if (value.replay !== null && !isJsonObject(value.replay)) {
    throw invalidResult("plan generation replay must be an object or null");
  }
  return {
    request_id: value.request_id,
    replay: value.replay,
    quota: parseQuota(value.quota),
  };
}

/** Maps a model failure to a client error that never carries provider text. */
export function planModelApiError(error: PlanModelError): ApiError {
  if (error.kind === "blocked") {
    return new ApiError(
      422,
      "plan_generation_blocked",
      "The model declined to plan this goal",
    );
  }
  if (error.kind === "configuration") {
    return new ApiError(
      503,
      "configuration_error",
      "Plan generation is not configured",
      undefined,
      undefined,
      "plan_generation_configuration",
    );
  }
  // A used-up provider quota is ours, not the user's: the same 503 as an
  // outage, but with a long wait, since it lasts until the provider resets it.
  const retryAfter = error.kind === "quota_exhausted"
    ? "3600"
    : error.kind === "rate_limited"
    ? "60"
    : "15";
  return new ApiError(
    503,
    "plan_generation_unavailable",
    "The model could not make a plan right now",
    undefined,
    { "retry-after": retryAfter },
  );
}

/** Malformed or cut-off answers are retried once; outages are not. */
async function generateOnceMore(
  request: PlanGenerationRequest,
  deps: PlanGenerationDeps,
): Promise<GeneratedPlanDraft> {
  try {
    return await deps.generate(request.goal, request.start_date);
  } catch (error) {
    if (
      error instanceof PlanModelError &&
      (error.kind === "invalid_output" || error.kind === "invalid_json" ||
        error.kind === "truncated")
    ) {
      return await deps.generate(request.goal, request.start_date);
    }
    throw error;
  }
}

export async function runPlanGeneration(
  request: PlanGenerationRequest,
  key: string,
  deps: PlanGenerationDeps,
): Promise<PlanGenerationResult> {
  const reservation = parseReservation(await deps.reserve(request, key));
  if (reservation.replay) {
    return {
      replayed: true,
      body: { ...reservation.replay, quota: reservation.quota },
    };
  }

  let draft: GeneratedPlanDraft;
  try {
    draft = await generateOnceMore(request, deps);
  } catch (error) {
    // Best effort: an unreleased reservation stops counting after its hold.
    try {
      await deps.release(reservation.request_id);
    } catch {
      deps.report?.("plan_generation_release_failed");
    }
    if (error instanceof PlanModelError) throw planModelApiError(error);
    throw error;
  }

  const response: JsonObject = {
    plan: draft.plan,
    analysis: draft.analysis,
    model: draft.model,
    prompt_version: draft.prompt_version,
  };
  let quota = reservation.quota;
  try {
    quota = parseQuota(
      await deps.complete(reservation.request_id, response, {
        model: draft.model,
        prompt_version: draft.prompt_version,
        input_tokens: draft.usage.input_tokens,
        output_tokens: draft.usage.output_tokens,
      }),
    );
  } catch {
    // The user already paid for this draft with a quota unit; losing the
    // replay record must not throw the draft away.
    deps.report?.("plan_generation_complete_failed");
  }
  return { replayed: false, body: { ...response, quota } };
}

export interface PlanGenerationConfig {
  enabled: boolean;
  apiKey: string;
  model: string | undefined;
}

/** Off unless explicitly enabled and a key is configured. */
export function planGenerationConfig(
  read: (name: string) => string | undefined,
): PlanGenerationConfig {
  const apiKey = read("ANTHROPIC_API_KEY")?.trim() ?? "";
  const model = read("PLAN_GENERATION_MODEL")?.trim() || undefined;
  return {
    enabled: read("PLAN_GENERATION_ENABLED") === "true" && apiKey !== "",
    apiKey,
    model,
  };
}

export function parseConsentRequest(input: JsonObject): string {
  assertAllowedKeys(input, ["version"]);
  return stringValue(input.version, "version", { min: 1, max: 32 }) ?? "";
}
