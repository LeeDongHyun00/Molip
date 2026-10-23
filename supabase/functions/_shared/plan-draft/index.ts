// Plan generation core: goal text in, validated and dated roadmap draft out.
// Used unchanged by the local runner (scripts/plan-draft.mjs) and, later, the
// Edge Function, so the logic evaluated locally is the logic that ships.

import {
  LIMITS,
  MODEL_PLAN_SCHEMA,
  ModelOutputError,
  parseModelPlan,
} from "./contract.ts";
import { type GeminiUsage, PlanModelError, requestGemini } from "./gemini.ts";
import {
  buildUserMessage,
  PROMPT_VERSION,
  SYSTEM_INSTRUCTION,
} from "./prompt.ts";
import { buildDraft, isCivilDate, type PlanDraft } from "./schedule.ts";

export { PlanModelError } from "./gemini.ts";
export type { PlanModelErrorKind } from "./gemini.ts";
export type {
  DraftAnalysis,
  DraftPlan,
  Feasibility,
  PlanDraft,
} from "./schedule.ts";
export { PROMPT_VERSION } from "./prompt.ts";

export const DEFAULT_PLAN_MODEL = "gemini-3.5-flash-lite";

export interface GeneratePlanDraftOptions {
  apiKey: string;
  /** The user's local date the plan starts from, YYYY-MM-DD. */
  startDate: string;
  model?: string;
  fetch?: typeof fetch;
  signal?: AbortSignal;
  timeoutMs?: number;
  baseUrl?: string;
}

export interface GeneratedPlanDraft extends PlanDraft {
  model: string;
  prompt_version: string;
  usage: GeminiUsage;
}

/** Rejects input before any model call. Mirrors the browser AI's limit. */
export function normalizeGoal(goal: unknown): string {
  if (typeof goal !== "string") throw new RangeError("goal must be a string");
  const trimmed = goal.trim();
  if (!trimmed) throw new RangeError("goal must not be empty");
  if (trimmed.length > LIMITS.goalChars) {
    throw new RangeError(`goal must be at most ${LIMITS.goalChars} characters`);
  }
  return trimmed;
}

export async function generatePlanDraft(
  rawGoal: string,
  options: GeneratePlanDraftOptions,
): Promise<GeneratedPlanDraft> {
  const goal = normalizeGoal(rawGoal);
  if (!isCivilDate(options.startDate)) {
    throw new RangeError("startDate must be YYYY-MM-DD");
  }
  const model = options.model ?? DEFAULT_PLAN_MODEL;

  const result = await requestGemini({
    apiKey: options.apiKey,
    model,
    systemInstruction: SYSTEM_INSTRUCTION,
    userMessage: buildUserMessage(goal, options.startDate),
    responseSchema: MODEL_PLAN_SCHEMA,
    fetch: options.fetch,
    signal: options.signal,
    timeoutMs: options.timeoutMs,
    baseUrl: options.baseUrl,
  });

  try {
    const extraction = parseModelPlan(result.value);
    const draft = buildDraft(extraction, {
      goal,
      startDate: options.startDate,
    });
    return {
      ...draft,
      model,
      prompt_version: PROMPT_VERSION,
      usage: result.usage,
    };
  } catch (error) {
    if (error instanceof ModelOutputError) {
      throw new PlanModelError(
        "invalid_output",
        `The model answer broke the plan contract at ${error.path}`,
      );
    }
    throw error;
  }
}
