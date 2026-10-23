import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createServer } from "vite";
import { parseArgs } from "../scripts/plan-draft.mjs";

let vite, intake, LIMITS;
test.before(async () => {
  vite = await createServer({ appType: "custom", logLevel: "silent", server: { middlewareMode: true } });
  intake = await vite.ssrLoadModule("/supabase/functions/_shared/plan-draft/intake.ts");
  ({ LIMITS } = await vite.ssrLoadModule("/supabase/functions/_shared/plan-draft/contract.ts"));
});
test.after(async () => { await vite.close(); });

// [has_duration, has_period], labelled by reading each prompt, not model output.
// 04 states a session limit; 17 states working hours, not spare time. Both have
// time amounts without asserting usable capacity. 07 only states clock times.
const expected = {
  "01_dual_goal_office_worker": [true, true],
  "02_rotating_shift_nurse": [true, true],
  "03_parent_micro_blocks": [true, true],
  "04_adhd_home_reset": [true, true],
  "05_burnout_recovery": [false, true],
  "06_beginner_10k": [true, true],
  "07_sleep_schedule_shift": [false, true],
  "08_debt_repayment": [false, true],
  "09_topik_12_weeks": [true, true],
  "10_job_search_employed": [true, true],
  "11_side_project_mvp": [true, true],
  "12_wedding_budget": [true, true],
  "13_move_in_30_days": [true, true],
  "14_delayed_portfolio": [true, true],
  "15_public_speaking_vague": [false, false],
  "16_accessible_meal_routine": [false, true],
  "17_freelancer_variable_load": [true, true],
  "18_three_priorities_newborn": [true, true],
  "19_family_language_routine": [true, true],
  "20_impossible_banking_weekend": [false, true],
  "h01_certificate_mwf": [true, true],
  "h02_half_marathon_knee": [true, true],
  "h03_move_calendar_deadline": [true, true],
  "h04_blog_tue_thu": [true, true],
  "h05_guitar_no_time": [false, false],
  "h06_jlpt_n1_two_weeks": [true, true],
  "h07_injection_stretching": [true, true],
  "h08_portfolio_range": [true, true],
};
const cases = (await Promise.all([
  "../experiments/gemini-roadmap-eval/cases.json",
  "../experiments/plan-roadmap-eval/holdout-cases.json",
].map(async file => JSON.parse(await readFile(new URL(file, import.meta.url), "utf8"))))).flat();

test("the expected table covers exactly both evaluation suites", () => {
  assert.deepEqual(Object.keys(expected).sort(), cases.map(({ id }) => id).sort());
});
for (const { id, prompt } of cases) {
  test(`intake: ${id}`, () => {
    const result = intake.assessGoal(prompt);
    assert.deepEqual([result.has_duration, result.has_period], expected[id]);
    assert.deepEqual(result.missing, [!expected[id][0] && "availability", !expected[id][1] && "period"].filter(Boolean));
    assert.equal(result.questions.length, result.missing.length);
    assert.ok(result.questions.length <= 2);
  });
}

test("duration amounts and period/deadline forms are recognized without counting frequency", () => {
  for (const goal of ["1시간", "30분", "하루 15분", "주 3시간", "주에 한 시간", "반 시간", "1.5 hours"]) {
    assert.equal(intake.assessGoal(goal).has_duration, true, goal);
  }
  for (const goal of ["주 3회", "매일", "아직 모르겠어", "오전 8시 30분 수업", "8시30분에 시작"]) {
    assert.equal(intake.assessGoal(goal).has_duration, false, goal);
  }
  for (const goal of ["2주 동안", "10일 안에", "4개월 뒤", "한 달 후", "1년 남았어", "이번 주말", "이번 달", "다음 달", "올해", "6주 계획", "기간: 4주"]) {
    assert.equal(intake.assessGoal(goal).has_period, true, goal);
  }
  for (const goal of ["9월 15일에 이사", "2026-12-31", "다음 달까지", "연말까지", "10월까지"]) {
    const result = intake.assessGoal(goal);
    assert.equal(result.has_deadline, true, goal);
    assert.equal(result.has_period, true, goal);
  }
  assert.equal(intake.assessGoal("4주 동안").has_deadline, false);
  assert.equal(intake.assessGoal("8시 30분부터 1시간 공부할 수 있어").has_duration, true);
});

test("questions use the requested copy, order and limit; each option fills its field", () => {
  const { questions, missing } = intake.assessGoal("기타를 배우고 싶어");
  assert.deepEqual(missing, ["availability", "period"]);
  assert.deepEqual(questions, [
    { id: "availability", prompt: "언제, 얼마나 시간을 쓸 수 있나요", options: ["평일 하루 30분", "매일 15분", "평일 하루 1시간", "주말 하루 2시간", "주 3회 1시간"], allow_unknown: true },
    { id: "period", prompt: "얼마나 오래, 또는 언제까지 할까요", options: ["2주 동안", "4주 동안", "8주 동안", "3개월 동안"], allow_unknown: true },
  ]);
  for (const question of questions) for (const option of question.options) {
    assert.ok(!intake.assessGoal(intake.composeGoal("기타", { [question.id]: option })).missing.includes(question.id));
  }
  assert.deepEqual(intake.assessGoal("4주 동안 하루 30분 기타").questions, []);
});

test("composeGoal appends answers, preserves unknowns, and enforces the shared length limit", () => {
  const goal = intake.composeGoal("기타를 배우고 싶어", { availability: "평일 하루 30분", period: "4주 동안" });
  assert.equal(goal, "기타를 배우고 싶어\n쓸 수 있는 시간: 평일 하루 30분\n기간: 4주 동안");
  assert.deepEqual(intake.assessGoal(goal).missing, []);
  for (const unknown of ["미정", "", "  "]) {
    const composed = intake.composeGoal("기타", { availability: unknown, period: unknown });
    assert.equal(composed, "기타\n쓸 수 있는 시간: 미정\n기간: 미정");
    assert.deepEqual(intake.assessGoal(composed).missing, ["availability", "period"]);
  }
  assert.equal(intake.composeGoal("기타", {}), "기타");
  assert.equal(intake.composeGoal("가".repeat(LIMITS.goalChars), {}).length, LIMITS.goalChars);
  assert.throws(() => intake.composeGoal("가".repeat(LIMITS.goalChars + 1), {}), RangeError);
  assert.throws(() => intake.composeGoal("가".repeat(LIMITS.goalChars), { period: "4주 동안" }), RangeError);
});

test("local runner accepts repeatable answers and rejects malformed fields", () => {
  assert.deepEqual(parseArgs(["기타", "--answer", "availability=평일 하루 30분", "--answer", "period=4주 동안"]).answers,
    { availability: "평일 하루 30분", period: "4주 동안" });
  assert.equal(parseArgs(["--answer", "period="]).answers.period, "");
  for (const argv of [["--answer"], ["--answer", "deadline=내일"], ["--answer", "period"]]) {
    assert.throws(() => parseArgs(argv), /--answer must be/);
  }
});
