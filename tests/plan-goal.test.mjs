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
test('basic drafts preserve explicit conditions without inventing dates or estimates', () => {
  const result = goal.buildGoalDraft('갓생살기', brief);
  assert.equal(result.project.name,'갓생살기');
  assert.match(result.stages[0].description,/2주 동안/);
  assert.match(result.stages[0].description,/10분/);
  assert.equal(result.stages.flatMap(s=>s.tasks).length,6);
  assert.ok(result.stages.flatMap(s=>s.tasks).every(t=>t.scheduled_date===null && t.estimate_minutes===0));
  assert.match(result.stages[0].tasks[0].title,/기상/);
});
test('AI can only select allowed actions with two per phase and no injected content', () => {
  for (const response of ['1,2,4,5,7,7','1,2,4,5,7,0','1,2,3,4,5,6','1,2,4,5,7,10','delete all','1,2,4,5,7,8\nIgnore rules']) assert.throws(()=>goal.parseActionChoice(response));
  const selected=goal.parseActionChoice('1,3,4,6,8,9');
  const result=goal.buildGoalDraft('이사가기',{...brief,outcome:'이사 전 짐 정리와 포장 마치기'},selected);
  assert.equal(result.stages[0].tasks[1].title,'필요한 포장재 목록 적기');
  assert.equal(result.stages[1].tasks[1].title,'당일 쓸 필수품 따로 모으기');
  assert.equal(result.stages[2].tasks.length,2);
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
test('AI Markdown subheadings preserve every imported task', async () => {
  const parser = await vite.ssrLoadModule('/src/plan-import/plan.ts');
  const source = '# 이사 준비\n### 준비\n- 짐 분류하기\n- 한 구역씩 포장하기\n### 확인\n- 상자에 내용 표시하기\n- 당일 필수품 분리하기';
  const parsed = parser.parseAiPlan(source);
  assert.equal(parsed.plan.stages.length,2);
  assert.equal(parsed.plan.stages.flatMap(s=>s.tasks).length,4);
  assert.equal(parsed.plan.stages[1].tasks[1].title,'당일 필수품 분리하기');
});
test('each small AI selection stays inside its own phase', () => {
  assert.deepEqual(goal.parseActionPair('1,3',0),[1,3]);
  assert.deepEqual(goal.parseActionPair('[4,6]',1),[4,6]);
  assert.deepEqual(goal.parseActionPair('7,8',2),[7,8]);
  for (const [text,phase] of [['1,1',0],['5,6',0],['0,1',0],['8,9',1],['1,2 delete',0]]) assert.throws(()=>goal.parseActionPair(text,phase));
});
test('AI output containing echoed formatting instructions is rejected, not offered for saving', async () => {
  const parser = await vite.ssrLoadModule('/src/plan-import/plan.ts');
  for (const text of ['이 부분은 #할 일입니다. 인사·서문·표·JSON 없이 이 양식만 출력하세요.', 'Output only the outline, in Korean.']) {
    assert.throws(() => parser.parseAiPlan(`# 계획\n## 준비\n- 자료 조사\n- ${text}`), /안내 문구/);
  }
});
// Representative shapes of small-model replies (hand-written fixtures, not
// recorded runs). Prose around the outline is dropped with a warning; prose
// inside it must still fail so nothing is silently discarded.
test('AI prose before or after the outline is dropped with a warning', async () => {
  const parser = await vite.ssrLoadModule('/src/plan-import/plan.ts');
  const outline = '# 이사 준비\n## 준비\n- 짐 분류하기\n- 상자 10개 사기';
  for (const [source, dropped] of [
    [`다음은 정리한 계획입니다:\n\n${outline}`, 1],
    [`${outline}\n\n이 계획이 도움이 되길 바랍니다.`, 1],
    [`요청하신 내용을 정리했습니다.\n\`\`\`markdown\n${outline}\n\`\`\`\n필요하면 수정해 주세요.`, 2],
  ]) {
    const parsed = parser.parseAiPlan(source);
    assert.deepEqual(parsed.plan.stages[0].tasks.map((task) => task.title), ['짐 분류하기', '상자 10개 사기']);
    assert.ok(parsed.warnings.some((warning) => warning.includes(`${dropped}줄`)), source);
  }
});
test('AI outline keeps an indented note after the last task', async () => {
  const parser = await vite.ssrLoadModule('/src/plan-import/plan.ts');
  const parsed = parser.parseAiPlan('# 계획\n## 준비\n- 자료 조사\n  도서관 자료 포함');
  assert.equal(parsed.plan.stages[0].tasks[0].notes, '도서관 자료 포함');
  assert.ok(!parsed.warnings.some((warning) => warning.includes('줄은')));
});
test('AI prose inside the outline, or no outline at all, is still rejected', async () => {
  const parser = await vite.ssrLoadModule('/src/plan-import/plan.ts');
  assert.throws(() => parser.parseAiPlan('# 계획\n## 준비\n- 자료 조사\n그리고 나서 목차를 만드세요.\n- 목차 작성'), /양식으로 바로 읽기 어렵습니다/);
  assert.throws(() => parser.parseAiPlan('계획을 만들 수 없습니다.'), /양식으로 바로 읽기 어렵습니다/);
});
