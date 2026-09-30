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
    "AI가 제안한 시작용 초안입니다. 실제 일정·준비물·개인 사정에 맞게 수정해 주세요. 날짜와 소요 시간은 자동 확정하지 않았습니다."];
}
export function goalGuidance(goal: string, brief: GoalBrief): string {
  const context = `${goal} ${brief.outcome}`;
  if (/일어나|기상|수면/.test(brief.outcome)) return "기상 습관에 집중하세요. 최근 기상 시간 메모, 지킬 기상 시간 정하기, 자기 전 알람 확인, 일어난 시간 기록, 지킨 날 확인, 방해 요인 하나 조정하기처럼 구체적으로 제안하세요. 사용자가 정하지 않은 시각이나 수면 시간을 지어내지 마세요. 예시의 일반적인 행동을 그대로 복사하지 마세요.";
  if (/공부|학습/.test(brief.outcome)) return "공부 습관에 집중하세요. 오늘 배울 작은 범위 고르기, 자료 준비, 정한 시간 동안 학습, 모르는 부분 메모, 배운 내용 확인, 다음 범위 조정 같은 작은 행동을 제안하세요. 사용자가 정하지 않은 과목이나 시험을 지어내지 마세요.";
  if (/운동|걷기/.test(brief.outcome)) return "가벼운 운동 습관에 집중하세요. 부담 없는 활동 하나 선택, 가능한 장소 확인, 짧게 시작, 실행 여부 기록, 부담 정도 돌아보기, 다음 실천 시간 정하기 같은 행동을 제안하세요. 운동 강도나 감량 수치는 제안하지 마세요.";
  if (/이사|짐.*포장/.test(context)) return "짐 분류, 한 구역씩 포장, 상자에 내용 표시, 당일 필수품 분리, 누락 점검 같은 준비 행동을 제안하세요. 조건에 없는 가구 구매, 계약, 전시실, 이사 날짜를 추가하지 마세요.";
  if (/갓생|습관|생활|기상/.test(context)) return "사용자가 원하는 결과 한 가지에만 집중하세요. 현재 상태 기록, 작은 행동 정하기, 짧게 실천, 실행 기록, 회고 순서로 제안하세요. 사용자가 말하지 않은 새벽 기상, 운동, 공부를 임의로 추가하지 마세요.";
  return "모르는 정보는 첫 단계에서 확인할 일로 쓰고, 확인한 결과를 향한 작은 시작 행동과 점검을 제안하세요. 필요하지 않은 구매나 개인 사정은 추가하지 마세요.";
}
export function finishGoalPlan(value: unknown, goal: string, brief: GoalBrief): Plan {
  const plan = validatePlan(value);
  if (plan.stages.length > 3 || plan.stages.flatMap(s => s.tasks).length > 6) throw Error("초안이 너무 커졌습니다. 목표를 더 작게 나눠 다시 시도해 주세요.");
  if (plan.stages.some(s => s.start_date || s.target_date || s.tasks.some(t => t.scheduled_date || t.estimate_minutes !== 0))) throw Error("AI가 입력하지 않은 일정을 추가했습니다. 다시 시도해 주세요.");
  // A repeated goal is not an actionable step. This only applies to generated
  // suggestions, never to the user's imported plan.
  plan.stages = plan.stages.map(stage => ({ ...stage, tasks: stage.tasks.filter(task => task.title !== goal.trim() && task.title !== brief.outcome.trim()) })).filter(stage => stage.tasks.length);
  if (!plan.stages.length) throw Error("목표를 작은 행동으로 나누지 못했습니다. 원하는 결과를 더 구체적으로 적어 주세요.");
  // Keep the user's wording and constraints visible even if the small model omits them.
  plan.project.name = goal.trim();
  plan.stages[0].description = `원하는 결과: ${brief.outcome}\n기간: ${brief.horizon}\n한 번에 쓸 시간: ${brief.minutes === "미정" ? "미정" : `${brief.minutes}분`}`;
  return validatePlan(plan);
}
