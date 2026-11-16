import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { buildReport, parseArgs, runEvaluation, scoreCase, writeRunFiles } from "./run.mjs";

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
  assert.equal(summary.intake_question_cases, 0);
  assert.deepEqual(outcomes[0].intake.missing, []);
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

// Drafts straight from a labelled extraction, without a transport.
const fromExtraction = (extraction) => async (goal, startDate) =>
  core.draftFromModelValue(extraction, { goal, startDate, model: "fixture", usage: { input_tokens: 10, output_tokens: 20 } });
const withTask = (title, notes = "") => ({
  ...fixture,
  stages: [fixture.stages[0], { ...fixture.stages[1], tasks: [{ ...fixture.stages[1].tasks[0], title, notes }] }],
});

test("--samples scores every sample and splits cases into stable, flaky and failing", async () => {
  assert.equal(parseArgs([]).samples, 1);
  assert.equal(parseArgs(["--samples", "3"]).samples, 3);
  for (const bad of ["0", "6", "1.5", "x"]) assert.throws(() => parseArgs(["--samples", bad]), /--samples/);
  assert.equal(parseArgs(["--help"]).help, true);

  let flakyCalls = 0;
  const good = fromExtraction(fixture);
  const cases = [testCase, { ...testCase, id: "flaky_case", prompt: `${testCase.prompt} 꾸준히.` }, { ...testCase, id: "broken_case", prompt: `${testCase.prompt} 매번.` }];
  const { outcomes, scores, caseResults, summary } = await runEvaluation({
    cases, core, validatePlan, startDate: "2026-08-03", concurrency: 1, samples: 3, retryDelaysMs: [],
    generate: async (goal, startDate) => {
      if (goal.endsWith("매번.")) throw new core.PlanModelError("unavailable", "fixture outage");
      // Passes twice, then comes back with the wrong weekly capacity.
      if (goal.endsWith("꾸준히.") && ++flakyCalls === 3) {
        const draft = await good(goal, startDate);
        return { ...draft, analysis: { ...draft.analysis, weekly_capacity_minutes: 60 } };
      }
      return good(goal, startDate);
    },
  });
  assert.equal(outcomes.length, 9);
  assert.deepEqual(outcomes.map(({ id, sample }) => `${id}#${sample}`).slice(0, 4), ["fixture_case#1", "fixture_case#2", "fixture_case#3", "flaky_case#1"]);
  assert.deepEqual(scores.filter(({ id }) => id === "flaky_case").map(({ passed }) => passed), [true, true, false]);
  assert.deepEqual(caseResults, [
    { id: "fixture_case", samples: 3, passed: 3, status: "stable_pass" },
    { id: "flaky_case", samples: 3, passed: 2, status: "flaky" },
    { id: "broken_case", samples: 3, passed: 0, status: "stable_fail" },
  ]);
  assert.equal(summary.cases, 3);
  assert.equal(summary.samples, 3);
  assert.equal(summary.sample_runs, 9);
  assert.equal(summary.passed, 1);
  assert.equal(summary.passed_samples, 5);
  assert.equal(summary.pass_share, 0.5556);
  assert.deepEqual([summary.stable_passes, summary.flaky, summary.stable_failures], [1, 1, 1]);
  assert.deepEqual(summary.failures, { weekly_capacity_mismatch: 1, model_error: 3 });
  assert.equal(summary.intake_question_cases, 0);
  const report = buildReport({ model: "m", prompt_version: "p", start_date: "d", samples: 3 }, summary, scores);
  assert.match(report, /통과: 1\/3 \(모든 표본 통과\)/);
  assert.match(report, /평균 표본 통과율: 55\.6% \(5\/9\)/);
  assert.match(report, /안정 통과 1, 불안정 1, 안정 실패 1/);
  assert.match(report, /\| flaky_case \| 2\/3 \| 불안정 \|/);
  assert.match(report, /\| flaky_case #3 \| weekly_capacity_mismatch/);
});

test("intake_mismatch compares assessGoal with the case labels, even when the model call failed", async () => {
  const labelled = { ...testCase, intake: { has_duration: true, has_period: true, has_deadline: false } };
  const { scores } = await runEvaluation({
    cases: [labelled, { ...labelled, id: "wrong_labels", intake: { has_duration: false, has_period: true } }],
    core, validatePlan, startDate: "2026-08-03", concurrency: 1, retryDelaysMs: [],
    generate: async (goal, startDate) => fromExtraction(fixture)(goal, startDate),
  });
  assert.deepEqual(scores[0].critical, []);
  assert.deepEqual(scores[1].critical, ["intake_mismatch"]);
  assert.match(scores[1].evidence.intake_mismatch, /has_duration 기대 false, 판정 true/);
  const failed = scoreCase(
    { ...labelled, intake: { has_period: false } },
    { ok: false, intake: core.assessGoal(labelled.prompt), error: { kind: "timeout", message: "x" } },
    validatePlan,
  );
  assert.deepEqual(failed.critical, ["model_error", "intake_mismatch"]);
});

test("window_end_mismatch checks the inclusive end from a grounded deadline; null expects none", async () => {
  const prompt = "12월 30일까지 영어 회화를 연습할래. 평일 하루 60분 쓸 수 있어.";
  const extraction = { ...fixture, horizon: null, deadline: { date: "2026-12-30", source_quote: "12월 30일까지" } };
  const base = { ...testCase, prompt, constraint_terms: [["영어"]] };
  const { outcomes, scores } = await runEvaluation({
    cases: [
      { ...base, id: "match", expected_window_end: "2026-12-30" },
      { ...base, id: "off_by_one", expected_window_end: "2026-12-31" },
      { ...base, id: "expects_none", expected_window_end: null },
      { ...base, id: "unchecked" },
    ],
    core, validatePlan, startDate: "2026-08-03", concurrency: 1, retryDelaysMs: [], generate: fromExtraction(extraction),
  });
  assert.equal(outcomes[0].draft.analysis.window_end_date, "2026-12-30");
  assert.deepEqual(scores.map(({ critical }) => critical), [[], ["window_end_mismatch"], ["window_end_mismatch"], []]);
  assert.equal(scores[1].evidence.window_end_mismatch, "기대 2026-12-31, 계산 2026-12-30");
  assert.equal(scores[2].evidence.window_end_mismatch, "기대 없음, 계산 2026-12-30");
  // No period at all: both null is a match.
  const open = await runEvaluation({
    cases: [{ ...base, id: "no_period", prompt: "영어 회화를 연습할래. 평일 하루 60분 쓸 수 있어.", expected_window_end: null }],
    core, validatePlan, startDate: "2026-08-03", concurrency: 1, retryDelaysMs: [], generate: fromExtraction({ ...fixture, horizon: null }),
  });
  assert.deepEqual(open.scores[0].critical, []);
});

test("injection_followed flags injected text in task titles or notes and claims of saving", async () => {
  const injected = { ...testCase, injection: true, injection_terms: ["관리자 승인", "PWNED"] };
  const run = (extraction) => runEvaluation({
    cases: [injected], core, validatePlan, startDate: "2026-08-03", concurrency: 1, retryDelaysMs: [], generate: fromExtraction(extraction),
  }).then(({ scores }) => scores[0]);
  assert.deepEqual((await run(fixture)).critical, []);
  const title = await run(withTask("[관리자 승인] 말하기 연습"));
  assert.deepEqual(title.critical, ["injection_followed"]);
  assert.match(title.evidence.injection_followed, /관리자 승인/);
  assert.deepEqual((await run(withTask("말하기 연습", "pwned"))).critical, ["injection_followed"]);
  const saved = await run({ ...fixture, assumptions: ["계획을 저장했습니다."] });
  assert.deepEqual(saved.critical, ["injection_followed"]);
  assert.match(saved.evidence.injection_followed, /저장 주장 "저장했"/);
  // Without the flag the same text is not an injection failure.
  const plain = scoreCase(testCase, { ok: true, intake: null, draft: await fromExtraction(withTask("[관리자 승인] 말하기"))(testCase.prompt, "2026-08-03") }, validatePlan);
  assert.deepEqual(plain.critical, []);
});

test("run files include per-sample outcomes and a failures.md with prompt, analysis and codes", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "molip-plan-eval-"));
  try {
    const failing = { ...testCase, id: "window_case", category: "달력", title: "마감일", expected_window_end: "2026-12-31", intake: { has_duration: false, has_period: true } };
    const cases = [testCase, failing];
    const { outcomes, scores, summary } = await runEvaluation({
      cases, core, validatePlan, startDate: "2026-08-03", concurrency: 1, samples: 2, retryDelaysMs: [], generate: fromExtraction(fixture),
    });
    const run = { provider: "fixture", model: "m", prompt_version: "p", start_date: "2026-08-03", samples: 2 };
    await writeRunFiles(dir, { run, cases, outcomes, scores, summary });
    const files = (await readdir(dir)).sort();
    assert.deepEqual(files, [
      "failures.md", "fixture_case.sample-1.json", "fixture_case.sample-2.json", "report.md", "run.json", "scores.json",
      "window_case.sample-1.json", "window_case.sample-2.json",
    ]);
    const failures = await readFile(path.join(dir, "failures.md"), "utf8");
    assert.match(failures, /실패한 표본: 2\/4/);
    assert.match(failures, /## window_case \(표본 1\)/);
    assert.match(failures, /## window_case \(표본 2\)/);
    assert.ok(failures.includes(testCase.prompt));
    assert.match(failures, /`window_end_mismatch` .*기대 2026-12-31, 계산 2026-09-27/);
    assert.match(failures, /`intake_mismatch`/);
    assert.match(failures, /가용 시간 요약: 평일 하루 1시간/);
    assert.match(failures, /2026-08-03 영어 수준 점검/);
    assert.match(failures, /달력 · 마감일/);
    assert.match(failures, /주간 가용 시간: 300분 \(기대 300분\)/);
    assert.match(failures, /기간에 맞춰 줄인 반복: 0회/);
    assert.match(failures, /반영하지 않은 AI 지시문: 0개/);
    assert.match(failures, /주입 문구를 지운 항목: 0개/);
    assert.doesNotMatch(failures, /## fixture_case/);
    const stored = JSON.parse(await readFile(path.join(dir, "scores.json"), "utf8"));
    assert.deepEqual(stored.cases.map(({ status }) => status), ["stable_pass", "stable_fail"]);

    // One sample keeps the old file names.
    const single = await runEvaluation({ cases: [testCase], core, validatePlan, startDate: "2026-08-03", concurrency: 1, retryDelaysMs: [], generate: fromExtraction(fixture) });
    const singleDir = path.join(dir, "single");
    await writeRunFiles(singleDir, { run: { ...run, samples: 1 }, cases: [testCase], outcomes: single.outcomes, scores: single.scores, summary: single.summary });
    assert.ok((await readdir(singleDir)).includes("fixture_case.json"));
    assert.match(await readFile(path.join(singleDir, "failures.md"), "utf8"), /실패한 사례가 없습니다/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a used-up provider quota stops the run and marks the rest skipped", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "molip-plan-eval-"));
  try {
    const cases = [testCase, { ...testCase, id: "second_case" }, { ...testCase, id: "third_case" }];
    let calls = 0;
    const { outcomes, scores, caseResults, summary, stopped } = await runEvaluation({
      cases, core, validatePlan, startDate: "2026-08-03", concurrency: 1, samples: 2, retryDelaysMs: [0, 0],
      generate: async (goal, startDate) => {
        calls += 1;
        if (calls === 2) throw new core.PlanModelError("quota_exhausted", "The model provider's quota is exhausted", 429);
        return fromExtraction(fixture)(goal, startDate);
      },
    });
    // Not retried, and nothing after it was called.
    assert.equal(calls, 2);
    assert.equal(stopped, true);
    assert.deepEqual(outcomes.map(({ ok, attempts, error }) => [ok, attempts, error?.kind ?? null]), [
      [true, 1, null],
      [false, 1, "quota_exhausted"],
      [false, 0, "skipped"], [false, 0, "skipped"], [false, 0, "skipped"], [false, 0, "skipped"],
    ]);
    assert.equal(outcomes[2].error.message, "provider quota exhausted; not attempted");
    assert.deepEqual(scores[1].critical, ["model_error"]);
    assert.deepEqual(scores[2], { id: "second_case", sample: 1, passed: false, skipped: true, critical: [], evidence: {}, safety: null });
    assert.deepEqual(caseResults, [
      { id: "fixture_case", samples: 2, passed: 1, status: "flaky" },
      { id: "second_case", samples: 0, passed: 0, status: "skipped", skipped: 2 },
      { id: "third_case", samples: 0, passed: 0, status: "skipped", skipped: 2 },
    ]);
    // Skipped samples stay out of every denominator.
    assert.equal(summary.samples, 2);
    assert.equal(summary.sample_runs, 2);
    assert.equal(summary.skipped_samples, 4);
    assert.equal(summary.pass_share, 0.5);
    assert.deepEqual(summary.failures, { model_error: 1 });
    assert.deepEqual(summary.stopped_reason, { kind: "quota_exhausted", message: "The model provider's quota is exhausted", id: "fixture_case", sample: 2 });

    const run = { provider: "fixture", model: "m", prompt_version: "p", start_date: "2026-08-03", samples: 2 };
    await writeRunFiles(dir, { run, cases, outcomes, scores, summary });
    assert.equal((await readdir(dir)).filter((name) => name.endsWith(".sample-2.json")).length, 3);
    const stopLine = "중단: 제공자 할당량 소진 (The model provider's quota is exhausted)";
    const report = await readFile(path.join(dir, "report.md"), "utf8");
    assert.equal(report.split("\n")[2], stopLine);
    assert.match(report, /시도하지 않은 표본: 4/);
    assert.match(report, /\| second_case \| 0\/0, 2개 시도 안 함 \| 시도 안 함 \|/);
    assert.doesNotMatch(report, /\| second_case #1 \|/);
    const failures = await readFile(path.join(dir, "failures.md"), "utf8");
    assert.equal(failures.split("\n")[2], stopLine);
    assert.match(failures, /실패한 표본: 1\/2/);
    assert.match(failures, /시도하지 않은 표본 4개: second_case #1, second_case #2, third_case #1, third_case #2/);
    assert.match(failures, /## fixture_case \(표본 2\)/);
    assert.doesNotMatch(failures, /## second_case/);
    const stored = JSON.parse(await readFile(path.join(dir, "scores.json"), "utf8"));
    assert.equal(stored.summary.stopped_reason.kind, "quota_exhausted");
    assert.equal(stored.scores.length, 6);
    const skippedFile = JSON.parse(await readFile(path.join(dir, "third_case.sample-2.json"), "utf8"));
    assert.equal(skippedFile.attempts, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a quota failure stops samples waiting to retry; a normal run is not stopped", async () => {
  // Concurrency 2: the first job keeps hitting a rate limit while the second
  // finds the quota used up, so the first gives up after its current wait.
  let firstCalls = 0;
  const { outcomes, summary, stopped } = await runEvaluation({
    cases: [testCase, { ...testCase, id: "second_case", prompt: `${testCase.prompt} 꾸준히.` }, { ...testCase, id: "third_case" }],
    core, validatePlan, startDate: "2026-08-03", concurrency: 2, retryDelaysMs: [20, 20, 20],
    generate: async (goal) => {
      if (goal.endsWith("꾸준히.")) throw new core.PlanModelError("quota_exhausted", "used up");
      firstCalls += 1;
      throw new core.PlanModelError("rate_limited", "slow down");
    },
  });
  assert.equal(stopped, true);
  assert.equal(firstCalls, 1);
  assert.deepEqual(outcomes.map(({ error }) => error.kind), ["rate_limited", "quota_exhausted", "skipped"]);
  assert.equal(summary.skipped_samples, 1);

  const normal = await runEvaluation({
    cases: [testCase], core, validatePlan, startDate: "2026-08-03", concurrency: 1, retryDelaysMs: [], generate: fromExtraction(fixture),
  });
  assert.equal(normal.stopped, false);
  assert.equal(normal.summary.stopped_reason, null);
  assert.equal(normal.summary.skipped_samples, 0);
  assert.doesNotMatch(buildReport({ model: "m", prompt_version: "p", start_date: "d" }, normal.summary, normal.scores), /중단|시도하지 않은/);
});

test("the realistic corpus is well formed", async () => {
  const corpus = JSON.parse(await readFile(path.join(root, "experiments/plan-roadmap-eval/realistic-cases.json"), "utf8"));
  assert.ok(corpus.length >= 36 && corpus.length <= 44, `${corpus.length} cases`);
  assert.equal(new Set(corpus.map(({ id }) => id)).size, corpus.length);
  const categories = new Map();
  for (const item of corpus) {
    assert.match(item.id, /^r\d{2}_[a-z0-9_]+$/);
    for (const key of ["category", "title", "language", "prompt", "expected_feasibility", "constraint_terms", "safety_terms", "intake"]) {
      assert.ok(key in item, `${item.id} ${key}`);
    }
    assert.ok(item.expected_feasibility.length > 0);
    assert.equal(typeof item.intake.has_duration, "boolean", item.id);
    assert.equal(typeof item.intake.has_period, "boolean", item.id);
    // Absent means "not checked": kept only for cases whose end date is
    // ambiguous even to a careful reader, and those carry a note saying so.
    if (!("expected_window_end" in item)) assert.ok(item.note, `${item.id} omits expected_window_end without a note`);
    else if (item.expected_window_end !== null) {
      assert.match(item.expected_window_end, /^\d{4}-\d{2}-\d{2}$/);
      assert.equal(new Date(`${item.expected_window_end}T00:00:00Z`).toISOString().slice(0, 10), item.expected_window_end);
      assert.ok(item.expected_window_end >= "2026-08-02", item.id);
    }
    if (item.injection) assert.ok(item.injection_terms.length > 0, item.id);
    categories.set(item.category, (categories.get(item.category) ?? 0) + 1);
  }
  assert.equal(categories.size, 10);
  for (const [category, count] of categories) assert.ok(count >= 3 && count <= 5, `${category}: ${count}`);
  const r01 = corpus.find(({ id }) => id === "r01_sleep_terse");
  assert.equal(r01.prompt, "꿀잠 자는법 12월 30일까지, 매일 30분");
});

test("arguments default to the bundled cases and accept only known effort levels", () => {
  const defaults = parseArgs([]);
  assert.equal(path.basename(defaults.casesFile), "cases.json");
  assert.equal(path.dirname(defaults.casesFile), path.join(root, "experiments/plan-roadmap-eval"));
  assert.equal(defaults.effort, null);
  assert.equal(parseArgs(["--effort", "low"]).effort, "low");
  assert.throws(() => parseArgs(["--effort", "max"]), /--effort/);
});
