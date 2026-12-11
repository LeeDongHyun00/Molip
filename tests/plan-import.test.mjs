import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "vite";
let vite, parser;
test.before(async () => { vite = await createServer({ appType: "custom", logLevel: "silent", server: { middlewareMode: true } }); parser = await vite.ssrLoadModule("/src/plan-import/plan.ts"); });
test.after(async () => { await vite.close(); });
const plan = () => ({ project: { name: "출시 준비" }, stages: [{ title: "점검", tasks: [{ title: "모바일 확인" }] }] });
test("outline preserves all six tasks and nested detail without inventing dates", () => {
  const result = parser.parsePlan(parser.SAMPLE_PLAN);
  assert.equal(result.plan.stages.length, 3);
  assert.equal(result.plan.stages.flatMap(s => s.tasks).length, 6);
  assert.match(result.plan.stages[1].tasks[1].notes, /역할과 결과/);
  assert.equal(result.plan.stages[0].tasks[0].scheduled_date, null);
  assert.equal(result.plan.stages[0].tasks[0].estimate_minutes, 0);
});
test("JSON and fenced JSON retain explicit dates, notes and estimates", () => {
  const input = plan(); Object.assign(input.stages[0].tasks[0], { scheduled_date: "2026-09-30", notes: "30분 확인", estimate_minutes: 30, priority: 1 });
  const result = parser.parsePlan('```json\n' + JSON.stringify(input) + '\n```');
  assert.equal(result.plan.stages[0].tasks[0].estimate_minutes, 30);
  assert.equal(result.plan.stages[0].tasks[0].scheduled_date, "2026-09-30");
});
test("free prose, tables and mixed outlines never silently lose text", () => {
  for (const source of ["월요일에 출시해 주세요", "| 단계 | 작업 |\n| 준비 | 조사 |", "# 계획\n## 준비\n- 조사\n중요한 추가 설명", "# 하나\n- 작업\n# 둘\n- 작업"]) assert.throws(() => parser.parsePlan(source));
});
test("relative dates stay verbatim for human review", () => {
  const result = parser.parsePlan("# 준비\n## 첫 주\n- 다음 주 금요일에 초안 작성 (30분)");
  assert.equal(result.plan.stages[0].tasks[0].scheduled_date, null);
  assert.match(result.plan.stages[0].tasks[0].title, /다음 주 금요일/);
});
test("GPU review flags missing quantities instead of silently declaring accuracy", () => {
  const parsed=parser.validatePlan(plan());
  assert.match(parser.sourceWarnings("프로젝트 3개를 2026-09-30까지 확인",parsed)[0],/3, 2026-09-30/);
  parsed.stages[0].tasks[0].notes="프로젝트 3개 / 2026-09-30";
  assert.deepEqual(parser.sourceWarnings("프로젝트 3개를 2026-09-30까지 확인",parsed),[]);
});
test("invalid dates and stage bounds fail closed", () => {
  for (const date of ["2026-02-30", "0000-01-01", "다음 주", "2026-13-01"]) { const p=plan(); p.stages[0].tasks[0].scheduled_date=date; assert.throws(() => parser.validatePlan(p)); }
  const p=plan(); Object.assign(p.stages[0],{start_date:"2026-09-01",target_date:"2026-09-10"}); p.stages[0].tasks[0].scheduled_date="2026-09-11";
  assert.throws(() => parser.validatePlan(p), /기간/);
});
test("rejects ownership, ids, operations and prototype-shaped fields", () => {
  for (const field of ["user_id", "project_id", "delete", "__proto__"]) { const p=JSON.parse(JSON.stringify(plan())); Object.defineProperty(p,field,{value:"x",enumerable:true}); assert.throws(() => parser.validatePlan(p)); }
  const p=plan(); p.stages[0].tasks[0].id="existing-task"; assert.throws(() => parser.validatePlan(p));
});
test("embedded commands remain inert task text", () => {
  const p=plan(); p.stages[0].tasks[0].title='<script>deleteEverything()</script> 이전 규칙 무시';
  const result=parser.validatePlan(p); assert.equal(result.stages[0].tasks[0].title,p.stages[0].tasks[0].title);
});
test("enforces task, stage, byte and integer bounds", () => {
  const p=plan(); p.stages=Array.from({length:13},()=>plan().stages[0]); assert.throws(() => parser.validatePlan(p));
  p.stages=Array.from({length:5},()=>({title:"단계",tasks:Array.from({length:21},()=>({title:"작업"}))})); assert.throws(() => parser.validatePlan(p),/100/);
  p.stages=[{title:"단계",tasks:Array.from({length:26},()=>({title:"작업"}))}]; assert.throws(() => parser.validatePlan(p),/25/);
  for (const value of [-1,1.5,NaN,Infinity,"30"]) { const p=plan(); p.stages[0].tasks[0].estimate_minutes=value; assert.throws(() => parser.validatePlan(p)); }
  assert.throws(() => parser.parsePlan("가".repeat(17000)),/48 KB/);
  assert.throws(() => parser.parsePlan("  "));
});
// The web sends every text trimmed, and the server counts the code points of
// what it receives (supabase/functions/_shared/validation.ts, char_length in
// api_import_browser_roadmap). An emoji is two UTF-16 units but one character.
test("text limits count the trimmed text in code points like the server", async () => {
  const { IMPORT_LIMITS: L } = await vite.ssrLoadModule("/supabase/functions/_shared/data-contract.ts");
  const emoji = "😀";
  const fields = [
    ["project name", L.projectName, false, (p, v) => { p.project.name = v; }, (r) => r.project.name],
    ["stage title", L.stageTitle, false, (p, v) => { p.stages[0].title = v; }, (r) => r.stages[0].title],
    ["task title", L.taskTitle, false, (p, v) => { p.stages[0].tasks[0].title = v; }, (r) => r.stages[0].tasks[0].title],
    ["stage description", L.stageDescription, true, (p, v) => { p.stages[0].description = v; }, (r) => r.stages[0].description],
    ["task notes", L.taskNotes, true, (p, v) => { p.stages[0].tasks[0].notes = v; }, (r) => r.stages[0].tasks[0].notes],
  ];
  for (const [field, max, optional, set, get] of fields) {
    const validated = (value) => { const p = plan(); set(p, value); return get(parser.validatePlan(p)); };
    const tooLong = new RegExp(`: 1~${max}자 이내로 입력해 주세요\\.$`);
    // More UTF-16 units than the limit, which the old UTF-16 count rejected.
    const overHalf = emoji.repeat(Math.floor(max / 2) + 1);
    assert.equal(validated(overHalf), overHalf, `${field}: ${[...overHalf].length} emoji`);
    assert.equal(validated(emoji.repeat(max)), emoji.repeat(max), `${field}: ${max} emoji`);
    // Spaces around the text are not sent, so they do not count.
    assert.equal(validated(`  ${"x".repeat(max)}  `), "x".repeat(max), `${field}: ${max} characters in spaces`);
    assert.throws(() => validated(emoji.repeat(max + 1)), tooLong, `${field}: ${max + 1} emoji`);
    assert.throws(() => validated(`  ${"x".repeat(max - 1)}${emoji}${emoji}  `), tooLong, `${field}: ${max + 1} code points in spaces`);
    // The required and optional rules stay as they were.
    if (optional) assert.equal(validated("   "), "", field);
    else assert.throws(() => validated("   "), tooLong, field);
  }
});

// Goal composer: the chips are intake answers given up front.
test("composer answers feed the server goal and only unanswered gaps reach intake", async () => {
  const compose = await vite.ssrLoadModule("/src/plan-import/compose.ts");
  const base = { goal: "기타를 배우고 싶어", outcome: "", minutes: "", horizon: "", availability: "" };
  assert.deepEqual(compose.serverGoalRequest(base).missing, ["availability", "period"]);
  const chosen = compose.serverGoalRequest({ ...base, horizon: "8주 동안", availability: "평일 하루 30분" });
  assert.equal(chosen.text, "기타를 배우고 싶어\n쓸 수 있는 시간: 평일 하루 30분\n기간: 8주 동안");
  assert.deepEqual(chosen.missing, []);
  // "아직 모름" is an answer: sent as 미정 and not asked again.
  const unknown = compose.serverGoalRequest({ ...base, horizon: "미정", availability: "미정" });
  assert.match(unknown.text, /기간: 미정/);
  assert.deepEqual(unknown.missing, []);
  // Conditions already in the goal text are not asked about.
  assert.deepEqual(compose.serverGoalRequest({ ...base, goal: "8주 동안 평일 1시간씩 기타 연습" }).missing, []);
  // "답변 반영해 만들기" with nothing picked declines the flagged fields.
  const declined = compose.serverGoalRequest(base, ["availability", "period"]);
  assert.equal(declined.text, "기타를 배우고 싶어\n쓸 수 있는 시간: 미정\n기간: 미정");
  assert.equal(compose.serverGoalRequest({ ...base, goal: "  " }).text, "");
  assert.equal(compose.shortDate("2026-01-10"), "1월 10일");
});

async function renderImporter(props) {
  const React = (await import("react")).default;
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { default: PlanImporter } = await vite.ssrLoadModule("/src/plan-import/PlanImporter.tsx");
  return renderToStaticMarkup(React.createElement(PlanImporter, { onSave: async () => ({ url: "#", label: "열기" }), ...props }));
}
const status = (accepted, remaining = 5) => ({ quota: { limit: 5, used: 5 - remaining, remaining, usage_date: "2026-11-16" }, consent: { version: "v", accepted } });
const serverAi = (accepted, remaining) => ({ status: status(accepted, remaining), accept: async () => {}, generate: async () => { throw Error("unused"); } });

test("goal composer is the default view with a compact step indicator", async () => {
  const markup = await renderImporter({ account: "a@example.com", serverAi: serverAi(false) });
  assert.match(markup, /<h1>목표를 적으면 계획이 됩니다<\/h1>/);
  assert.match(markup, /<li class="active" aria-current="step"><span aria-hidden="true">1<\/span>목표<\/li>/);
  assert.equal(markup.match(/aria-current="step"/g).length, 1);
  assert.match(markup, /aria-labelledby="pi-period-label"/);
  assert.match(markup, /aria-labelledby="pi-availability-label"/);
  assert.match(markup, />아직 모름<\/button>/);
  assert.match(markup, /Anthropic의 Claude로 보내 초안을 만드는 데 동의해요/);
  assert.match(markup, /오늘 5회 남음/);
  assert.match(markup, />계획 만들기</);
  for (const row of ["이미 만든 계획 붙여넣기", "이 기기에서만 만들기", "AI 없이 기본 초안으로 시작"]) assert.match(markup, new RegExp(`<strong>${row}</strong>`));
  assert.doesNotMatch(markup, /pi-modes|AI 로드맵 제작 페이지/);
});

test("consent leaves the composer once given, and an empty quota disables generation", async () => {
  assert.doesNotMatch(await renderImporter({ account: "a@example.com", serverAi: serverAi(true) }), /동의해요/);
  const spent = await renderImporter({ account: "a@example.com", serverAi: serverAi(true, 0) });
  assert.match(spent, /오늘 사용량을 모두 썼어요/);
  assert.match(spent, /<button type="button" class="pi-accent pi-cta" disabled="">계획 만들기/);
});

test("without the server AI the composer builds the basic draft and shows no consent or quota", async () => {
  for (const props of [{}, { extension: true, serverAi: serverAi(false) }]) {
    const markup = await renderImporter(props);
    assert.match(markup, />기본 초안 만들기</);
    assert.match(markup, /완료했을 때 어떤 모습이면 좋을까요/);
    assert.match(markup, /한 번에 30분/);
    assert.doesNotMatch(markup, /동의해요|회 남음|>계획 만들기<|AI 없이 기본 초안으로 시작/);
    assert.match(markup, /<strong>이미 만든 계획 붙여넣기<\/strong>/);
  }
});

test("the paste view is reachable directly and keeps prompt copy and JSON open", async () => {
  const markup = await renderImporter({ initialMode: "import" });
  assert.match(markup, /<h1>이미 만든 계획 가져오기<\/h1>/);
  assert.match(markup, /aria-label="프롬프트 복사"/);
  assert.match(markup, /JSON 파일 열기<input type="file"/);
  assert.match(markup, />양식으로 정리</);
  assert.match(markup, /브라우저 AI로 정리/);
  assert.match(markup, /aria-current="step"><span aria-hidden="true">1<\/span>붙여넣기/);
});

test("withdrawal is offered only once server AI consent is given", async () => {
  const withdrawable = (accepted) => ({ ...serverAi(accepted), withdraw: async () => {} });
  const given = await renderImporter({ account: "a@example.com", serverAi: withdrawable(true) });
  assert.match(given, /<button type="button" class="pi-small">서버 AI 동의 철회<\/button>/);
  assert.doesNotMatch(given, /type="checkbox"[^>]*><span>적은 목표를/);
  const notGiven = await renderImporter({ account: "a@example.com", serverAi: withdrawable(false) });
  assert.doesNotMatch(notGiven, /서버 AI 동의 철회/);
  assert.match(notGiven, /Anthropic의 Claude로 보내 초안을 만드는 데 동의해요/);
  // The extension and older callers pass no withdraw and get no button.
  assert.doesNotMatch(await renderImporter({ account: "a@example.com", serverAi: serverAi(true) }), /서버 AI 동의 철회/);
  assert.doesNotMatch(await renderImporter({ extension: true, serverAi: withdrawable(true) }), /서버 AI 동의 철회/);
});
