import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { buildReport, parseArgs, runEvaluation, scoreCase } from "./run.mjs";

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
  id: "msg_fixture",
  type: "message",
  role: "assistant",
  model: "claude-haiku-5-5",
  content: [{ type: "text", text: JSON.stringify(fixture) }],
  stop_reason: "end_turn",
  stop_sequence: null,
  usage: { input_tokens: 100, output_tokens: 200 },
}), { status: 200, headers: { "content-type": "application/json" } });

test("a correct draft passes and retryable failures are retried, not scored as quality", async () => {
  let calls = 0;
  const fetch = async () => (++calls === 1 ? new Response(JSON.stringify({ type: "error", error: { type: "rate_limit_error", message: "busy" } }), { status: 429 }) : answer());
  const { scores, summary, outcomes } = await runEvaluation({
    cases: [testCase], core, validatePlan, apiKey: "k", startDate: "2026-08-03", concurrency: 1, fetch, retryDelaysMs: [0],
  });
  assert.equal(calls, 2);
  assert.equal(outcomes[0].attempts, 2);
  assert.deepEqual(scores[0].critical, []);
  assert.equal(summary.passed, 1);
  assert.equal(summary.retried_cases, 1);
  assert.match(buildReport({ model: "m", effort: "medium", prompt_version: "p", start_date: "d" }, summary, scores), /통과: 1\/1/);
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

test("arguments default to the bundled cases and accept only known effort levels", () => {
  const defaults = parseArgs([]);
  assert.equal(path.basename(defaults.casesFile), "cases.json");
  assert.equal(path.dirname(defaults.casesFile), path.join(root, "experiments/plan-roadmap-eval"));
  assert.equal(defaults.effort, null);
  assert.equal(parseArgs(["--effort", "low"]).effort, "low");
  assert.throws(() => parseArgs(["--effort", "max"]), /--effort/);
});
