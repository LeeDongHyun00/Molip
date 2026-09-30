import { assertInput, type Plan, validatePlan } from "./plan";

export interface GoalBrief { outcome: string; horizon: string; minutes: string }
export const EMPTY_BRIEF: GoalBrief = { outcome: "", horizon: "", minutes: "" };

// This only routes short, unstructured input to questions. It never guesses its meaning.
export function needsGoalDetails(source: string): boolean {
  const text = source.trim();
  return text.length > 0 && text.length <= 100 && !/[\n{}[\]]/.test(text)
    && !/^(?:#|[-*+]\s|\d+[.)]\s)/.test(text)
    && !/(?:[가-힣]+(?:고|아서|어서)\s|그리고\s|[.!?。]\s)/.test(text);
}
export function goalExamples(source: string): string[] {
  if (/갓생|잘\s*살|생활|습관/.test(source)) return ["평일에 일정한 시간에 일어나기", "매일 짧게 공부하는 습관 만들기", "가벼운 운동을 꾸준히 하기"];
  if (/이사/.test(source)) return ["이사 전 짐 정리와 포장 마치기", "이사 일정과 해야 할 일 정리하기"];
  return ["완료했는지 확인할 수 있는 결과를 적어 주세요."];
}
export function validateBrief(goal: string, brief: GoalBrief): GoalBrief {
  assertInput(goal);
  if (goal.trim().length > 120) throw Error("목표는 120자 이내로 적어 주세요. 긴 계획은 ‘계획 가져오기’를 이용해 주세요.");
  if (brief.outcome.trim().length < 8 || brief.outcome.length > 400) throw Error("원하는 결과를 8~400자로 구체적으로 적어 주세요.");
  if (!brief.horizon.trim() || brief.horizon.length > 80) throw Error("기간을 선택하거나 80자 이내로 적어 주세요. 아직 모르면 ‘미정’을 선택하세요.");
  if (!["10", "20", "30", "60", "미정"].includes(brief.minutes)) throw Error("한 번에 쓸 수 있는 시간을 선택해 주세요.");
  return { outcome: brief.outcome.trim(), horizon: brief.horizon.trim(), minutes: brief.minutes };
}
export function goalInput(goal: string, input: GoalBrief): string {
  const brief = validateBrief(goal, input);
  return JSON.stringify({ goal: goal.trim(), desired_result: brief.outcome, period: brief.horizon, minutes_per_session: brief.minutes });
}
export function goalWarnings(brief: GoalBrief): string[] {
  return [`직접 입력한 조건: ${brief.outcome} / 기간: ${brief.horizon} / 한 번에 쓸 시간: ${brief.minutes === "미정" ? "미정" : `${brief.minutes}분`}`,
    "시작용 초안입니다. 실제 일정·준비물·개인 사정에 맞게 수정해 주세요. 날짜와 소요 시간은 자동 확정하지 않았습니다."];
}

const ACTIONS = {
  waking: [
    ['최근 기상 시간 메모하기', '지킬 수 있는 기상 시간 정하기', '기상을 방해하는 요인 적기'],
    ['자기 전 알람 확인하기', '일어난 시간을 기록하기', '일어나서 할 작은 행동 정하기'],
    ['계획을 지킨 날 확인하기', '어려웠던 이유 하나 적기', '다음에 바꿀 점 하나 정하기'],
  ],
  moving: [
    ['짐을 남길 것과 정리할 것으로 나누기', '먼저 포장할 구역 정하기', '필요한 포장재 목록 적기'],
    ['한 상자 분량만 포장하기', '상자에 내용과 둘 장소 표시하기', '당일 쓸 필수품 따로 모으기'],
    ['빠뜨린 공간이 없는지 확인하기', '다음에 포장할 구역 정하기', '남은 준비 사항 목록 확인하기'],
  ],
  study: [
    ['오늘 공부할 작은 범위 고르기', '필요한 자료 한 곳에 모으기', '모르는 점 한 가지 적기'],
    ['정한 시간만큼 공부하기', '이해하지 못한 부분 메모하기', '배운 내용을 내 말로 적기'],
    ['배운 내용을 다시 확인하기', '다음에 공부할 범위 정하기', '집중을 방해한 요인 적기'],
  ],
  movement: [
    ['부담 없는 활동 하나 고르기', '활동할 장소 확인하기', '실천할 시간을 정하기'],
    ['정한 활동을 짧게 시작하기', '실천 여부 기록하기', '무리 없이 마칠 시점 정하기'],
    ['어느 정도 부담이었는지 돌아보기', '다음 실천 시간을 정하기', '계속할 수 있게 조건 조정하기'],
  ],
  general: [
    ['원하는 결과와 현재 상태 비교하기', '시작 전에 확인할 정보 적기', '가장 작은 첫 행동 하나 정하기'],
    ['정한 첫 행동을 짧게 해보기', '진행한 내용 한 줄로 기록하기', '막힌 점 하나 찾아 적기'],
    ['원하는 결과에 가까워졌는지 확인하기', '다음에 바꿀 점 하나 정하기', '다음으로 할 작은 행동 고르기'],
  ],
};
export function goalActions(goal: string, brief: GoalBrief): string[][] {
  if (/일어나|기상|수면/.test(brief.outcome)) return ACTIONS.waking;
  if (/공부|학습/.test(brief.outcome)) return ACTIONS.study;
  if (/운동|걷기/.test(brief.outcome)) return ACTIONS.movement;
  if (/이사|짐.*포장/.test(`${goal} ${brief.outcome}`)) return ACTIONS.moving;
  return ACTIONS.general;
}
export function parseActionChoice(text: string): number[] {
  const body = text.trim();
  if (!/^\d(?:\s*,\s*\d){5}$/.test(body)) throw Error("AI가 행동 선택을 완료하지 못했습니다. ‘기본 초안 만들기’로 바로 시작할 수 있습니다.");
  const ids = body.split(',').map(Number);
  if (new Set(ids).size !== 6 || ids.some(id => id < 1 || id > 9)
    || [0,1,2].some(group => ids.filter(id => Math.floor((id - 1) / 3) === group).length !== 2)) throw Error("AI의 행동 선택을 확인하지 못했습니다. ‘기본 초안 만들기’를 이용해 주세요.");
  return ids;
}
export function parseActionPair(text: string, group: number): number[] {
  const body = text.trim().replace(/^\[(.*)\]$/s, "$1");
  if (!/^\d\s*,\s*\d$/.test(body)) throw Error("AI의 행동 선택을 확인하지 못했습니다. 기본 초안으로 바로 시작할 수 있습니다.");
  const ids = body.split(',').map(Number);
  if (ids[0] === ids[1] || ids.some(id => Math.floor((id - 1) / 3) !== group)) throw Error("AI의 행동 선택을 확인하지 못했습니다. 기본 초안을 이용해 주세요.");
  return ids;
}
export function buildGoalDraft(goal: string, input: GoalBrief, ids = [1,2,4,5,7,8]): Plan {
  const brief = validateBrief(goal, input);
  parseActionChoice(ids.join(','));
  const groups = goalActions(goal, brief);
  const plan = validatePlan({ project: { name: goal.trim() }, stages: groups.map((actions, group) => ({
    title: ['준비','실행','점검'][group],
    tasks: ids.filter(id => Math.floor((id - 1) / 3) === group).map(id => ({ title: actions[(id - 1) % 3] })),
  })) });
  plan.stages[0].description = `원하는 결과: ${brief.outcome}\n기간: ${brief.horizon}\n한 번에 쓸 시간: ${brief.minutes === '미정' ? '미정' : `${brief.minutes}분`}`;
  return plan;
}
