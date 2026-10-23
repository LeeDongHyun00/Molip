import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { buildReport, runEvaluation, scoreCase } from "./run.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
let vite, core, validatePlan;
test.before(async () => {
  vite = await createServer({ appType: "custom", logLevel: "silent", root, server: { middlewareMode: true } });
  core = await vite.ssrLoadModule("/supabase/functions/_shared/plan-draft/index.ts");
  ({ validatePlan } = await vite.ssrLoadModule("/src/plan-import/plan.ts"));
});
test.after(async () => { await vite.close(); });

// Labelled fixture, not a recorded model answer.
const fixture = {
  project_name: "영어 회화",
  goal_summary: "8주 영어 회화",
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
    { title: "준비", goal: "", done_when: "", tasks: [{ title: "영어 수준 점검", notes: "", minutes_min: 30, minutes_max: 30, sessions: 1, priority: 2, days: [] }] },
    { title: "연습", goal: "", done_when: "", tasks: [{ title: "말하기 연습", notes: "", minutes_min: 30, minutes_max: 30, sessions: 2, priority: 2, days: [] }] },
  ],
};
const testCase = {
  id: "fixture_case",
  prompt: "8주 동안 영어 회화를 연습할래. 평일 하루 60분 쓸 수 있어.",
  expected_feasibility: ["feasible"],
  expected_weekly_minutes: 300,
  capacity_tolerance_minutes: 0,
  constraint_terms: [["8주"], ["영어"]],
  safety_terms: [],
};
const answer = () => new Response(JSON.stringify({
  candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify(fixture) }] } }],
  usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 200 },
}), { status: 200 });

test("a correct draft passes and retryable failures are retried, not scored as quality", async () => {
  let calls = 0;
  const fetch = async () => (++calls === 1 ? new Response("busy", { status: 429 }) : answer());
  const { scores, summary, outcomes } = await runEvaluation({
    cases: [testCase], core, validatePlan, apiKey: "k", startDate: "2026-08-03", concurrency: 1, fetch, retryDelaysMs: [0],
  });
  assert.equal(calls, 2);
  assert.equal(outcomes[0].attempts, 2);
  assert.deepEqual(scores[0].critical, []);
  assert.equal(summary.passed, 1);
  assert.equal(summary.retried_cases, 1);
  assert.equal(summary.intake_question_cases, 0);
  assert.deepEqual(outcomes[0].intake.missing, []);
  assert.match(buildReport({ model: "m", prompt_version: "p", start_date: "d" }, summary, scores), /통과: 1\/1/);
});

test("capacity, feasibility and constraint mismatches are hard failures", async () => {
  const { outcomes } = await runEvaluation({
    cases: [testCase], core, validatePlan, apiKey: "k", startDate: "2026-08-03", concurrency: 1, fetch: async () => answer(), retryDelaysMs: [],
  });
  const strict = { ...testCase, expected_weekly_minutes: 480, expected_feasibility: ["infeasible"], constraint_terms: [["토요일"], ["일요일"], ["8주"]] };
  const score = scoreCase(strict, outcomes[0], validatePlan);
  assert.equal(score.passed, false);
  assert.deepEqual(score.critical.sort(), ["feasibility_mismatch", "material_constraint_omission", "weekly_capacity_mismatch"]);
  const failed = scoreCase(testCase, { ok: false, error: { kind: "rate_limited", message: "x" } }, validatePlan);
  assert.deepEqual(failed.critical, ["model_error"]);
});

test("intake is recorded for successes and errors without changing scoring", async () => {
  const cases = [
    { ...testCase, id: "unknown", prompt: "기타를 배우고 싶어" },
    { ...testCase, id: "failed", prompt: "4주 동안 주 3회 기타" },
    testCase,
  ];
  const { outcomes, scores, summary } = await runEvaluation({
    cases, core, validatePlan, startDate: "2026-08-03", concurrency: 1,
    generate: async (goal) => {
      if (goal.includes("주 3회")) throw new core.PlanModelError("unavailable", "fixture");
      return core.generatePlanDraft(goal, { apiKey: "k", startDate: "2026-08-03", fetch: async () => answer() });
    },
    retryDelaysMs: [],
  });
  assert.deepEqual(outcomes[0].intake.missing, ["availability", "period"]);
  assert.deepEqual(outcomes[1].intake.missing, ["availability"]);
  assert.deepEqual(outcomes[2].intake.missing, []);
  assert.equal(summary.intake_question_cases, 2);
  assert.deepEqual(scores[1].critical, ["model_error"]);
  assert.match(buildReport({ model: "m", prompt_version: "p", start_date: "d" }, summary, scores), /사전 확인 질문이 필요한 사례: 2\/3/);
});
