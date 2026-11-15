// Model transports for the plan core. Every provider sends the same prompt and
// schema (core.buildPlanModelRequest) and validates with the same code
// (core.draftFromModelValue), so only the transport differs between local
// validation through the Antigravity CLI and the server's Claude API calls.

import { listAgyModels, pickValidationModel, requestAgy } from "./agy.mjs";

export const PROVIDERS = ["api", "agy"];

/** Claude API with a key, the same path the Edge Function uses. */
export function claudeApiProvider({ core, apiKey, model, effort, fetch }) {
  const resolved = model ?? core.DEFAULT_PLAN_MODEL;
  const resolvedEffort = effort ?? core.DEFAULT_PLAN_EFFORT;
  return {
    name: "claude-api",
    model: resolved,
    effort: resolvedEffort,
    generate: (goal, startDate) =>
      core.generatePlanDraft(goal, {
        apiKey,
        startDate,
        model: resolved,
        effort: resolvedEffort,
        ...(fetch ? { fetch } : {}),
      }),
  };
}

/**
 * Antigravity CLI with the signed-in Google account. Without --model it picks
 * Flash-Lite from `agy models`, or the lightest Gemini Flash when there is none.
 */
export async function agyProvider({ core, model, bin, binArgs, spawnImpl, notify = console.warn }) {
  let resolved = model ?? null;
  if (!resolved) {
    const models = await listAgyModels({ bin, binArgs, spawnImpl });
    const picked = pickValidationModel(models);
    if (!picked) {
      throw new core.PlanModelError(
        "configuration",
        `agy에서 Gemini Flash 모델을 찾지 못했습니다. --model로 지정하세요. 사용 가능: ${models.join(", ") || "없음"}`,
      );
    }
    resolved = picked.model;
    if (picked.substitute) {
      notify(`agy에 Flash-Lite가 없어 ${resolved}로 검증합니다. 서버 모델(Claude)의 품질은 eval:plan:api로 확인하세요.`);
    }
  }
  return {
    name: "antigravity-cli",
    model: resolved,
    generate: async (goal, startDate) => {
      const request = core.buildPlanModelRequest(goal, startDate);
      const result = await requestAgy({
        systemInstruction: request.systemInstruction,
        userMessage: request.userMessage,
        schema: request.schema,
        model: resolved,
        bin,
        binArgs,
        spawnImpl,
        makeError: (kind, message) => new core.PlanModelError(kind, message),
      });
      return core.draftFromModelValue(result.value, {
        goal,
        startDate,
        model: `agy:${resolved}`,
        usage: result.usage,
      });
    },
  };
}
