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
