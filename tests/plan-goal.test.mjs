import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
let vite, goal, stream;
test.before(async () => {
  vite = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } });
  goal = await vite.ssrLoadModule('/src/plan-import/goal.ts');
  stream = await vite.ssrLoadModule('/src/plan-import/gpu-stream.ts');
});
test.after(async () => { await vite.close(); });
const brief = { outcome: '평일에 일정한 시간에 일어나기', horizon: '2주 동안', minutes: '10' };
test('vague goals and unknown wording require questions without silently correcting them', () => {
  for (const text of ['갓생살기', '이사가기\n', '아시준비하기']) assert.equal(goal.needsGoalDetails(text), true);
  assert.equal(goal.goalExamples('아시준비하기').length, 1);
  assert.ok(!goal.goalExamples('아시준비하기')[0].includes('이사'));
  assert.equal(JSON.parse(goal.goalInput('아시준비하기', brief)).goal, '아시준비하기');
});
test('structured outlines and JSON keep the import flow', () => {
  for (const text of ['# 계획\n## 준비\n- 조사', '- 조사', '1. 조사', '{"project":{}}', '자료를 찾는다.\n목차를 만든다.', '자료를 찾고 목차를 만든다.']) assert.equal(goal.needsGoalDetails(text), false);
});
test('goal generation requires explicit outcome, period and time, and supports unknowns', () => {
  for (const input of [{...brief,outcome:''},{...brief,horizon:''},{...brief,minutes:''},{...brief,minutes:'9999'}]) assert.throws(() => goal.validateBrief('갓생살기', input));
  assert.equal(goal.validateBrief('갓생살기', {...brief,horizon:'미정',minutes:'미정'}).minutes, '미정');
});
test('a proposed plan keeps confirmed constraints and never automatically schedules dates', () => {
  const result = goal.finishGoalPlan({project:{name:'임시'},stages:[{title:'시작하기',tasks:[{title:'현재 기상 시간 기록하기'}]}]}, '갓생살기', brief);
  assert.equal(result.project.name,'갓생살기');
  assert.match(result.stages[0].description,/2주 동안/);
  assert.match(result.stages[0].description,/10분/);
  assert.equal(result.stages[0].tasks[0].scheduled_date,null);
  assert.equal(result.stages[0].tasks[0].estimate_minutes,0);
});
test('AI goal output still rejects foreign IDs and unbounded plans', () => {
  assert.throws(() => goal.finishGoalPlan({project:{name:'x',id:'foreign'},stages:[]},'목표',brief));
  const stages=Array.from({length:4},()=>({title:'단계',tasks:[{title:'행동'}]}));
  assert.throws(() => goal.finishGoalPlan({project:{name:'x'},stages},'목표',brief),/너무 커/);
  assert.throws(() => goal.finishGoalPlan({project:{name:'x'},stages:[{title:'단계',tasks:[{title:'행동',id:'foreign'}]}]},'목표',brief));
  assert.throws(() => goal.finishGoalPlan({project:{name:'x'},stages:[{title:'단계',tasks:[{title:'행동',scheduled_date:'2026-10-01'}]}]},'목표',brief),/일정/);
});
function chunk(content, finish_reason=null) { return {choices:[{delta:{content},finish_reason}]}; }
test('GPU streaming reports received text and only accepts a complete result', async () => {
  const updates=[];
  async function* complete() { yield chunk('{'); yield chunk('}', 'stop'); }
  assert.equal(await stream.collectText(complete(),n=>updates.push(n),new AbortController().signal), '{}');
  assert.deepEqual(updates,[1,2]);
  async function* truncated() { yield chunk('{','length'); }
  await assert.rejects(stream.collectText(truncated(),()=>{},new AbortController().signal),/끝까지/);
});
test('a silent GPU stream exits on its idle deadline instead of spinning indefinitely', async () => {
  const stuck={ [Symbol.asyncIterator]() { return { next:()=>new Promise(()=>{}) }; } };
  await assert.rejects(stream.collectText(stuck,()=>{},new AbortController().signal,15),/응답이 멈췄습니다/);
});
test('cancel immediately releases a hung GPU request and cannot cancel a subsequent run', async () => {
  const old=new AbortController();
  const waiting=stream.deadline(new Promise(()=>{}),10000,'deadline',old.signal);
  old.abort(new Error('cancelled'));
  await assert.rejects(waiting,/cancelled/);
  assert.equal(await stream.deadline(Promise.resolve('next'),100,'timeout',new AbortController().signal),'next');
});
test('actual moving-goal Markdown preserves subheadings and removes only the repeated outcome', async () => {
  const parser = await vite.ssrLoadModule('/src/plan-import/plan.ts');
  const source = '# 작은 습관 만들기\n## 준비\n- 이사 전 짐 정리와 포장 마치기\n### 단계 1\n- 현재 짐 분류하기\n- 한 구역씩 포장하기\n### 단계 2\n- 상자에 내용 표시하기\n- 당일 필수품 분리하기\n- 누락 점검하기';
  const parsed = parser.parseAiPlan(source);
  assert.equal(parsed.plan.stages.flatMap(s => s.tasks).length, 6);
  const result = goal.finishGoalPlan(parsed.plan, '이사가기', {...brief,outcome:'이사 전 짐 정리와 포장 마치기'});
  assert.equal(result.project.name,'이사가기');
  assert.equal(result.stages.length,2);
  assert.equal(result.stages.flatMap(s => s.tasks).length,5);
  assert.equal(result.stages[1].tasks[1].title,'당일 필수품 분리하기');
});
