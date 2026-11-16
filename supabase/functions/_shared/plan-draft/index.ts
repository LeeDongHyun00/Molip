// Plan generation core: goal text in, validated and dated roadmap draft out.
// Used unchanged by the local runner (scripts/plan-draft.mjs) and, later, the
// Edge Function, so the logic evaluated locally is the logic that ships.

import {
  LIMITS,
  MODEL_PLAN_SCHEMA,
  ModelOutputError,
  parseModelPlan,
} from "./contract.ts";
import {
  type PlanEffort,
  PlanModelError,
  type PlanModelUsage,
  requestClaude,
} from "./claude.ts";
import { injectedTerms, screenGoal, scrubDraft } from "./guard.ts";
import {
  buildUserMessage,
  PROMPT_VERSION,
  SYSTEM_INSTRUCTION,
} from "./prompt.ts";
import { buildDraft, isCivilDate, type PlanDraft } from "./schedule.ts";

export { assessGoal, composeGoal } from "./intake.ts";
export { injectedTerms, screenGoal, scrubDraft } from "./guard.ts";
export { PlanModelError } from "./claude.ts";
export type {
  PlanEffort,
  PlanModelErrorKind,
  PlanModelUsage,
} from "./claude.ts";
export type {
  DraftAnalysis,
  DraftPlan,
  Feasibility,
  PlanDraft,
} from "./schedule.ts";
export { PROMPT_VERSION } from "./prompt.ts";

export const DEFAULT_PLAN_MODEL = "claude-haiku-5-5";
/** Pinned so a provider default change cannot silently move cost or quality.
 * Measured 2026-11-16 on 70 cases x 3 samples: low and medium both passed
 * 207 of 210, and low answered in about 10 s against 17 s with roughly half
 * the output tokens. See docs/PLAN_GENERATION.md. */
export const DEFAULT_PLAN_EFFORT: PlanEffort = "low";

export interface GeneratePlanDraftOptions {
  apiKey: string;
  /** The user's local date the plan starts from, YYYY-MM-DD. */
  startDate: string;
  model?: string;
  effort?: PlanEffort;
  fetch?: typeof fetch;
  signal?: AbortSignal;
  timeoutMs?: number;
  baseUrl?: string;
}

export interface GeneratedPlanDraft extends PlanDraft {
  model: string;
  prompt_version: string;
  usage: PlanModelUsage;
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

export interface PreparedGoal {
  /** The normalized goal as the user wrote it. */
  goal: string;
  /** The goal without sentences that address the AI; sent to the model and
   * used for every grounding check. */
  cleaned: string;
  /** Sentences or clauses that were left out. */
  removed: string[];
}

/**
 * Normalizes the goal (limits apply to the text as written) and screens out
 * sentences that address the AI. Rejects a goal with nothing else left.
 */
export function prepareGoal(rawGoal: unknown): PreparedGoal {
  const goal = normalizeGoal(rawGoal);
  const { cleaned, removed } = screenGoal(goal);
  if (!cleaned) {
    throw new RangeError(
      "goal must describe a plan, not instructions for the AI",
    );
  }
  return { goal, cleaned, removed };
}

export interface PlanModelRequest {
  systemInstruction: string;
  userMessage: string;
  schema: typeof MODEL_PLAN_SCHEMA;
  promptVersion: string;
}

/**
 * The exact prompt and schema for one goal. Every transport (the Claude API
 * here, the Antigravity CLI in local validation) sends this unchanged.
 */
export function buildPlanModelRequest(
  rawGoal: string,
  startDate: string,
): PlanModelRequest {
  const { cleaned } = prepareGoal(rawGoal);
  if (!isCivilDate(startDate)) {
    throw new RangeError("startDate must be YYYY-MM-DD");
  }
  return {
    systemInstruction: SYSTEM_INSTRUCTION,
    userMessage: buildUserMessage(cleaned, startDate),
    schema: MODEL_PLAN_SCHEMA,
    promptVersion: PROMPT_VERSION,
  };
}

/**
 * Validates a model answer and turns it into a dated draft. `goal` is the
 * text as the user wrote it; it is screened again here (deterministically,
 * the same result as for the request) so grounding uses the cleaned text and
 * phrases the removed sentences asked for are scrubbed from the draft.
 */
export function draftFromModelValue(
  value: unknown,
  input: {
    goal: string;
    startDate: string;
    model: string;
    usage: PlanModelUsage;
  },
): GeneratedPlanDraft {
  try {
    const extraction = parseModelPlan(value);
    const { cleaned, removed } = prepareGoal(input.goal);
    const draft = buildDraft(extraction, {
      goal: cleaned,
      startDate: input.startDate,
    });
    // A phrase the user also wrote in the kept text is theirs, not injected.
    const kept = cleaned.toLowerCase();
    const terms = injectedTerms(removed).filter((term) =>
      !kept.includes(term.toLowerCase())
    );
    const scrub = scrubDraft(draft.plan, terms);
    const warnings = removed.length
      ? [
        ...draft.analysis.warnings,
        `입력에 들어 있던 AI 지시문 ${removed.length}개는 계획에 반영하지 않았습니다.`,
      ]
      : draft.analysis.warnings;
    return {
      plan: scrub.plan,
      analysis: {
        ...draft.analysis,
        ignored_instructions: removed.length,
        scrubbed_fields: scrub.scrubbed,
        warnings,
      },
      model: input.model,
      prompt_version: PROMPT_VERSION,
      usage: input.usage,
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

export async function generatePlanDraft(
  rawGoal: string,
  options: GeneratePlanDraftOptions,
): Promise<GeneratedPlanDraft> {
  const request = buildPlanModelRequest(rawGoal, options.startDate);
  const model = options.model ?? DEFAULT_PLAN_MODEL;
  const result = await requestClaude({
    apiKey: options.apiKey,
    model,
    system: request.systemInstruction,
    userMessage: request.userMessage,
    outputSchema: request.schema,
    effort: options.effort ?? DEFAULT_PLAN_EFFORT,
    fetch: options.fetch,
    signal: options.signal,
    timeoutMs: options.timeoutMs,
    baseUrl: options.baseUrl,
  });
  return draftFromModelValue(result.value, {
    goal: rawGoal,
    startDate: options.startDate,
    model,
    usage: result.usage,
  });
}
