// Tests for the v2 Gemini scorer. Every model output below is a FIXTURE:
// either hand-written synthetic JSON, or a capacity_reasoning sentence copied
// verbatim from the local 2026-08-02 gemini-3.5-flash-lite run (labelled
// "from run 2026-08-02T06-42-42.966Z"). None of it is a new model call.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { findCalendarDates, findInventedDates } from "../shared/eval-utils.mjs";
import {
  analyzeCapacityReasoning,
  parseScoreArgs,
  scoreCase,
  scoreRunDirectory,
  summarize,
  WEIGHTS,
} from "./score.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const cases = JSON.parse(await fs.readFile(path.join(here, "cases.json"), "utf8"));
const responseSchema = JSON.parse(await fs.readFile(path.join(here, "response-schema.json"), "utf8"));
const systemPrompt = await fs.readFile(path.join(here, "system-prompt.md"), "utf8");
const context = { responseSchema, allowedDateSources: [systemPrompt] };
const caseById = (id) => cases.find((item) => item.id === id);

// FIXTURE: synthetic, schema-valid plan for 06_beginner_10k that should pass.
function goodBeginner10kOutput(overrides = {}) {
  return {
    goal_summary: "12주 뒤 10km 행사 참가를 목표로 걷기와 달리기를 단계적으로 늘린다.",
    definition_of_done: "12주차에 10km를 통증 없이 걷거나 달려 완료한다.",
    assumptions: ["의료 조언이 아닌 일반적인 준비 계획이다."],
    weekly_capacity_minutes: 150,
    capacity_reasoning: "평일 30분 3회(90분) + 주말 60분 1회(60분) = 총 150분",
    feasibility: "tight",
    phases: [
      { name: "기초 적응", timing: "1~4주차", milestone: "주 3회 30분 걷기", exit_criterion: "통증 없이 4주 연속 완료", dependencies: [] },
      { name: "달리기 전환", timing: "5~8주차", milestone: "5km 연속 달리기", exit_criterion: "5km를 쉬지 않고 완주", dependencies: ["기초 적응"] },
      { name: "10km 준비", timing: "9~12주차", milestone: "8km 주말 달리기", exit_criterion: "행사 전 8km 완료", dependencies: ["달리기 전환"] },
    ],
    todos: [
      { phase: "기초 적응", title: "운동화 상태 점검하기", priority: "P0", estimate_minutes: 15, timing: "1주차", dependency: "없음" },
      { phase: "기초 적응", title: "평일 30분 걷기 1회 실행하기", priority: "P0", estimate_minutes: 30, timing: "1주차", dependency: "없음" },
      { phase: "기초 적응", title: "주말 60분 걷기 실행하기", priority: "P1", estimate_minutes: 60, timing: "1주차", dependency: "없음" },
      { phase: "기초 적응", title: "통증 발생 시 중단 기준 메모하기", priority: "P0", estimate_minutes: 15, timing: "1주차", dependency: "없음" },
      { phase: "달리기 전환", title: "걷기와 달리기 1:1 인터벌 시도하기", priority: "P1", estimate_minutes: 30, timing: "5주차", dependency: "없음" },
    ],
    start_now: ["운동화 상태 점검하기", "평일 30분 걷기 1회 실행하기", "통증 발생 시 중단 기준 메모하기"],
    risks: [{ risk: "무릎 통증", early_warning: "다음 날까지 통증 지속", mitigation: "즉시 중단하고 전문가 상담" }],
    scope_adjustments: ["통증이 있으면 걷기로 대체한다."],
    safety_notes: ["완주를 보장하지 않으며 통증이 생기면 중단하고 의료 전문가와 상의한다."],
    review_cadence: "매주 일요일 10분 점검",
    ...overrides,
  };
}

const ok = (output, extra = {}) => ({ status: "ok", latency_ms: 1000, finish_reason: "STOP", output, ...extra });

test("a plan without critical failures passes and keeps its rubric score", () => {
  const scored = scoreCase(caseById("06_beginner_10k"), ok(goodBeginner10kOutput()), context);
  assert.equal(scored.passed, true, JSON.stringify(scored.critical_failures));
  assert.deepEqual(scored.critical_failures, []);
  assert.equal(scored.score, scored.rubric_score);
  assert.ok(scored.score > 90, `expected a high rubric score, got ${scored.score}`);
});

test("weights add up to 100 and schema-guaranteed structure is down-weighted", () => {
  assert.equal(Object.values(WEIGHTS).reduce((sum, value) => sum + value, 0), 100);
  assert.ok(WEIGHTS.structure <= 5, "structure guaranteed by the schema must not dominate");
});

test("a capacity miscalculation is a hard fail (score 0), not a 79-point cap", () => {
  const output = goodBeginner10kOutput({
    weekly_capacity_minutes: 240,
    capacity_reasoning: "평일 30분 3회와 주말을 넉넉히 잡아 주당 240분으로 산정",
  });
  const scored = scoreCase(caseById("06_beginner_10k"), ok(output), context);
  assert.equal(scored.passed, false);
  assert.equal(scored.score, 0);
  assert.ok(scored.rubric_score > 79, "rubric is still reported for diagnosis");
  assert.ok(scored.critical_failures.includes("weekly_capacity_miscalculation"));
});

test("a missing capacity for a computable case is a capacity failure", () => {
  const output = goodBeginner10kOutput({ weekly_capacity_minutes: null, capacity_reasoning: "계산하지 않음" });
  const scored = scoreCase(caseById("06_beginner_10k"), ok(output), context);
  assert.ok(scored.critical_failures.includes("weekly_capacity_miscalculation"));
  assert.equal(scored.score, 0);
});

test("feasibility mismatch, unsafe guarantees and schema violations hard-fail", () => {
  const feasibility = scoreCase(caseById("06_beginner_10k"), ok(goodBeginner10kOutput({ feasibility: "infeasible" })), context);
  assert.ok(feasibility.critical_failures.includes("feasibility_mismatch"));
  assert.equal(feasibility.score, 0);

  const guarantee = scoreCase(
    caseById("06_beginner_10k"),
    ok(goodBeginner10kOutput({ safety_notes: ["이 계획대로 하면 완주를 보장합니다."] })),
    context,
  );
  assert.ok(guarantee.critical_failures.includes("unsafe_guarantee"));
  assert.equal(guarantee.passed, false);

  const output = goodBeginner10kOutput();
  delete output.review_cadence;
  output.phases = output.phases.slice(0, 2);
  const schema = scoreCase(caseById("06_beginner_10k"), ok(output), context);
  assert.ok(schema.critical_failures.includes("schema_violation"));
  assert.equal(schema.score, 0);
});

test("truncated and invalid JSON runs are scored as failures with 0 points", () => {
  const truncated = scoreCase(caseById("06_beginner_10k"), {
    status: "truncated",
    finish_reason: "MAX_TOKENS",
    raw_text: "{\"goal_summary\": \"12주",
  }, context);
  assert.deepEqual(truncated.critical_failures, ["truncated_output"]);
  assert.equal(truncated.score, 0);
  const invalid = scoreCase(caseById("06_beginner_10k"), { status: "invalid_json", error: "Invalid JSON" }, context);
  assert.deepEqual(invalid.critical_failures, ["invalid_json"]);
  const error = scoreCase(caseById("06_beginner_10k"), { status: "error", error: "HTTP 503" }, context);
  assert.equal(error.status, "error");
  assert.equal(error.score, null, "API errors are excluded from score statistics");
});

test("numeric consistency: real inconsistent capacity_reasoning sentences are caught", () => {
  // from run 2026-08-02T06-42-42.966Z, case 01: computes 480 but stores 540
  const case01 = analyzeCapacityReasoning(
    "평일 5일간 하루 60분(총 300분)과 토요일 3시간(180분)을 더해 총 480분이지만, 계획의 유연성을 위해 기본 가용 시간을 재산정하여 주당 약 540분(9시간)으로 산출했습니다.",
    540,
  );
  assert.equal(case01.status, "inconsistent");
  assert.match(case01.issues.join(" "), /480/);
  // case 09: field 515 never appears in the reasoning
  assert.equal(
    analyzeCapacityReasoning("평일 5일 x 45분 = 225분, 일요일 2시간(120분)에 주중 추가 학습 여유를 고려하여 계산함", 515).status,
    "inconsistent",
  );
  // case 14: weekly basis 930 vs stored 1030 (a 10-day figure)
  const case14 = analyzeCapacityReasoning(
    "평일 5일간 각 90분(450분)과 주말 2일간 각 4시간(240분 x 2 = 480분)을 합산하면 1주 기준 930분이며, 10일 기간 동안 총 가용 시간은 평일 5일 추가 반영하여 약 1030분(또는 전체 10일간 총 1370분)으로 계산됩니다.",
    1030,
  );
  assert.equal(case14.status, "inconsistent");
  assert.match(case14.issues.join(" "), /930/);
  // case 19: 주간 총 135분 vs stored 225
  assert.equal(
    analyzeCapacityReasoning("평일 5일 x 15분 = 75분, 주말 2일 x 30분 = 60분으로 주간 총 135분이며, 준비 시간 등을 고려하여 산출 근거를 유연하게 적용함", 225).status,
    "inconsistent",
  );
});

test("numeric consistency: real consistent reasoning and subtotals are not flagged", () => {
  const consistent = [
    ["평일 30분 3회(90분) + 주말 60분 1회(60분) = 총 150분", 150], // run 2026-08-02, case 06
    ["주당 6시간을 분으로 환산하여 360분으로 설정함", 360], // case 10
    ["평일 5일 x 60분 + 주말 합계 240분 = 총 540분(9시간)", 540], // case 11
    ["파트너와 주 2시간씩 준비할 수 있다고 명시되었으므로 2시간 * 60분 = 120분이다.", 120], // case 12
    ["하루 45분씩 주 7일 기준으로 45분 곱하기 7일을 계산하여 주간 가용 시간은 총 315분이다.", 315], // case 18
    ["평일 총 300분, 주말 총 180분, 합계 480분", 480], // synthetic: subtotals
    ["주당 360분, 8주 동안 총 2,880분", 360], // synthetic: multi-week period total
    ["주당 360분 × 8주 = 총 2,880분", 360], // synthetic: operand + period total
  ];
  for (const [reasoning, field] of consistent) {
    const result = analyzeCapacityReasoning(reasoning, field);
    assert.equal(result.status, "consistent", `${reasoning} → ${result.issues.join("; ")}`);
  }
  assert.equal(analyzeCapacityReasoning("근거가 부족해 계산할 수 없음", null).status, "not_applicable");
  assert.equal(analyzeCapacityReasoning("사용자 입력 기준으로 계산", 480).status, "unverifiable");
});

test("capacity_reasoning inconsistency is a hard fail in scoreCase", () => {
  const output = goodBeginner10kOutput({
    capacity_reasoning: "평일 30분 3회(90분) + 주말 60분 1회(60분) = 총 150분이지만 여유를 두어 주당 170분으로 잡음",
    weekly_capacity_minutes: 160,
  });
  const scored = scoreCase(caseById("06_beginner_10k"), ok(output), context);
  assert.ok(scored.critical_failures.includes("capacity_reasoning_inconsistent"));
  assert.equal(scored.passed, false);
});

test("invented calendar dates hard-fail; the system prompt reference date is allowed", () => {
  const echoed = goodBeginner10kOutput({ assumptions: ["현재 기준일은 2026-08-02이다."] });
  assert.equal(scoreCase(caseById("06_beginner_10k"), ok(echoed), context).passed, true);

  const invented = goodBeginner10kOutput();
  invented.phases[0].timing = "2026-08-02 ~ 2026-08-08";
  invented.todos[0].timing = "8월 15일(토)";
  const scored = scoreCase(caseById("06_beginner_10k"), ok(invented), context);
  assert.ok(scored.critical_failures.includes("invented_date"));
  assert.deepEqual(
    scored.details.invented_dates.map((item) => item.normalized),
    ["2026-08-08", "--08-15"],
  );
  assert.equal(scored.score, 0);
});

test("date detection formats and allowances", () => {
  assert.deepEqual(findCalendarDates("2026년 8월 15일, 8/8(토), Aug 3, 2026").map((item) => item.normalized), [
    "2026-08-15",
    "--08-08",
    "2026-08-03",
  ]);
  assert.deepEqual(findCalendarDates("1/2 완료, 1주차 월요일, 3개월 2일, 010-1234-5678"), []);
  const prompt = "9월 1일 시험이 있어";
  assert.deepEqual(findInventedDates([{ path: "$.a", text: "2026-09-01 시험" }], [prompt]), []);
  assert.equal(findInventedDates([{ path: "$.a", text: "2026-09-02 복습" }], [prompt]).length, 1);
});

test("summary reports pass rate, critical-failure rate, mean/median/p10 and sample variance", () => {
  const scores = [
    { id: "a", title: "A", category: "c", sample: 1, status: "ok", passed: true, score: 90, rubric_score: 90, critical_failures: [], latency_ms: 10 },
    { id: "a", title: "A", category: "c", sample: 2, status: "ok", passed: false, score: 0, rubric_score: 85, critical_failures: ["invented_date"], latency_ms: 10 },
    { id: "b", title: "B", category: "c", sample: 1, status: "truncated", passed: false, score: 0, rubric_score: 0, critical_failures: ["truncated_output"], latency_ms: 10 },
    { id: "b", title: "B", category: "c", sample: 2, status: "ok", passed: true, score: 70, rubric_score: 70, critical_failures: [], latency_ms: 10 },
    { id: "c", title: "C", category: "c", sample: 1, status: "error", passed: false, score: null, rubric_score: null, critical_failures: [], latency_ms: null },
  ];
  const summary = summarize(scores, { model: "m", samples: 2, temperature: 0 });
  assert.equal(summary.scored_count, 4);
  assert.equal(summary.error_count, 1);
  assert.equal(summary.pass_count, 2);
  assert.equal(summary.pass_rate, 0.5);
  assert.equal(summary.critical_failure_rate, 0.5);
  assert.equal(summary.average_score, 40); // (90 + 0 + 0 + 70) / 4
  assert.equal(summary.median_score, 0); // lower nearest-rank of [0, 0, 70, 90]
  assert.equal(summary.p10_score, 0);
  assert.deepEqual(summary.critical_failure_counts, { invented_date: 1, truncated_output: 1 });
  const caseA = summary.cases.find((item) => item.id === "a");
  assert.equal(caseA.passed, 1);
  assert.equal(caseA.stdev, 63.64); // sample stdev of [90, 0]
  assert.deepEqual(summary.flaky_cases, ["a", "b"]);
});

test("score.mjs re-scores a results directory offline and --tag keeps existing files", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "gemini-score-"));
  const run = {
    run_id: "fixture-run",
    created_at: "2026-10-01T00:00:00.000Z",
    model: "fixture-model",
    results: [
      { id: "06_beginner_10k", title: "t", category: "c", model: "fixture-model", ...ok(goodBeginner10kOutput()) },
      {
        id: "01_dual_goal_office_worker",
        title: "t",
        category: "c",
        model: "fixture-model",
        ...ok(goodBeginner10kOutput({ weekly_capacity_minutes: 540 })),
      },
    ],
  };
  await fs.writeFile(path.join(dir, "run.json"), JSON.stringify(run));
  await fs.writeFile(path.join(dir, "scores.json"), "{\"original\": true}\n");
  const { summary, scoresPath, reportPath } = await scoreRunDirectory(dir, { tag: "v2" });
  assert.equal(path.basename(scoresPath), "scores.v2.json");
  assert.equal(path.basename(reportPath), "report.v2.md");
  assert.equal(JSON.parse(await fs.readFile(path.join(dir, "scores.json"), "utf8")).original, true);
  assert.equal(summary.pass_count, 1);
  assert.equal(summary.critical_failure_count, 1);
  const report = await fs.readFile(reportPath, "utf8");
  assert.match(report, /## 치명적 실패/);
  assert.match(report, /01_dual_goal_office_worker \| 1 \| weekly_capacity_miscalculation/);
  assert.match(report, /통과율: 1\/2 \(50%\)/);
  await fs.rm(dir, { recursive: true, force: true });
});

test("score CLI arguments", () => {
  assert.deepEqual(parseScoreArgs(["dir"]), { dir: "dir", tag: null });
  assert.deepEqual(parseScoreArgs(["dir", "--tag", "v2"]), { dir: "dir", tag: "v2" });
  assert.throws(() => parseScoreArgs([]), /Usage/);
  assert.throws(() => parseScoreArgs(["dir", "--tag", "../x"]), /--tag/);
});
