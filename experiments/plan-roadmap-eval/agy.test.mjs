import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { listAgyModels, pickFlashLite, pickValidationModel, requestAgy } from "../shared/agy.mjs";
import { agyProvider } from "../shared/plan-providers.mjs";
import { runEvaluation } from "./run.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const fake = { bin: process.execPath, binArgs: [path.join(here, "fake-agy.mjs")] };
let vite, core, validatePlan, scratch;

// Labelled fixture, not a recorded model answer.
const extraction = {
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
const goal = "8주 동안 영어 회화를 연습할래. 평일 하루 60분 쓸 수 있어.";

test.before(async () => {
  vite = await createServer({ appType: "custom", logLevel: "silent", root, server: { middlewareMode: true } });
  core = await vite.ssrLoadModule("/supabase/functions/_shared/plan-draft/index.ts");
  ({ validatePlan } = await vite.ssrLoadModule("/src/plan-import/plan.ts"));
  scratch = await mkdtemp(path.join(os.tmpdir(), "molip-agy-test-"));
  process.env.FAKE_AGY_ANSWER = path.join(scratch, "answer.json");
  await writeFile(process.env.FAKE_AGY_ANSWER, JSON.stringify(extraction));
});
test.after(async () => {
  await vite.close();
  await rm(scratch, { recursive: true, force: true });
});

const request = () => core.buildPlanModelRequest(goal, "2026-08-03");
const call = (mode, extra = {}) => {
  process.env.FAKE_AGY_MODE = mode;
  const built = request();
  return requestAgy({
    systemInstruction: built.systemInstruction,
    userMessage: built.userMessage,
    schema: built.schema,
    model: "gemini-3.5-flash-lite",
    ...fake,
    makeError: (kind, message) => new core.PlanModelError(kind, message),
    ...extra,
  });
};

test("print mode gets the shared prompt, a schema file and an empty throwaway folder", async () => {
  process.env.FAKE_AGY_LOG = path.join(scratch, "calls.log");
  const result = await call("structured");
  delete process.env.FAKE_AGY_LOG;
  const logged = JSON.parse((await readFile(path.join(scratch, "calls.log"), "utf8")).trim().split("\n").at(-1));
  const args = logged.args;
  assert.equal(args[args.indexOf("--output-format") + 1], "json");
  assert.equal(args[args.indexOf("--model") + 1], "gemini-3.5-flash-lite");
  assert.equal(logged.schemaParsed, true);
  assert.ok(args[args.indexOf("-p") + 1].includes(request().systemInstruction));
  assert.ok(args[args.indexOf("-p") + 1].includes("<<<사용자 입력 시작>>>"));
  assert.ok(!logged.cwd.startsWith(root), "agy never runs inside the repository");
  assert.deepEqual(result.usage, { input_tokens: 900, output_tokens: 800 });
  assert.deepEqual(result.value, extraction);
});

test("a fenced JSON response is accepted when no structured output is present", async () => {
  assert.deepEqual((await call("fenced")).value, extraction);
});

test("failures map to the server's error kinds and retry meaning", async () => {
  const expect = async (mode, kind, retryable, pattern, extra) => {
    await assert.rejects(call(mode, extra), (error) =>
      error instanceof core.PlanModelError && error.kind === kind && error.retryable === retryable && pattern.test(error.message));
  };
  await expect("auth", "configuration", false, /로그인/);
  // A used-up quota stops the run; the reset time is kept, nothing else.
  await expect("quota", "quota_exhausted", false, /^agy 할당량 소진 \(Resets in 152h21m10s\)$/);
  await expect("rate", "rate_limited", true, /사용량 한도/);
  await expect("unknown-model", "configuration", false, /모델을 찾지 못했습니다/);
  await expect("invalid", "invalid_output", true, /스키마/);
  await expect("not-json", "invalid_json", true, /JSON이 아닙니다/);
  await expect("hang", "timeout", true, /제한 시간/, { timeoutMs: 500 });
  await assert.rejects(
    requestAgy({ ...request(), bin: path.join(scratch, "no-such-agy"), makeError: (kind, message) => new core.PlanModelError(kind, message) }),
    (error) => error.kind === "configuration" && /install\.sh/.test(error.message),
  );
});

test("model discovery prefers a Flash-Lite slug and says so when none exists", async () => {
  process.env.FAKE_AGY_MODE = "structured";
  const models = await listAgyModels(fake);
  assert.ok(models.includes("gemini-3.5-flash-lite"));
  assert.equal(pickFlashLite(models), "gemini-3.5-flash-lite");
  // agy 1.4.6 lists no Flash-Lite: fall back to the lightest Gemini Flash, loudly.
  process.env.FAKE_AGY_MODE = "models-none";
  const notices = [];
  const substitute = await agyProvider({ core, ...fake, notify: (message) => notices.push(message) });
  assert.equal(substitute.model, "gemini-3.8-flash-medium");
  assert.match(notices[0], /Flash-Lite가 없어/);
  assert.deepEqual(pickValidationModel(["gemini-3.8-flash-high", "gemini-3.8-flash-low", "claude-sonnet-4-6"]), { model: "gemini-3.8-flash-low", substitute: true });
  assert.equal(pickValidationModel(["claude-sonnet-4-6"]), null);
});

test("the eval harness scores agy drafts with the same rules as API drafts", async () => {
  process.env.FAKE_AGY_MODE = "structured";
  const provider = await agyProvider({ core, ...fake });
  assert.equal(provider.model, "gemini-3.5-flash-lite");
  const testCase = {
    id: "fixture_case",
    prompt: goal,
    expected_feasibility: ["feasible"],
    expected_weekly_minutes: 300,
    capacity_tolerance_minutes: 0,
    constraint_terms: [["8주"], ["영어"]],
    safety_terms: [],
  };
  const { scores, outcomes } = await runEvaluation({
    cases: [testCase], core, validatePlan, startDate: "2026-08-03", concurrency: 1, generate: provider.generate, retryDelaysMs: [],
  });
  assert.deepEqual(scores[0].critical, []);
  assert.equal(outcomes[0].draft.model, "agy:gemini-3.5-flash-lite");
  assert.equal(outcomes[0].draft.analysis.weekly_capacity_minutes, 300);
});
