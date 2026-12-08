import { characterCount, IMPORT_LIMITS, TASK_ESTIMATE_MINUTES, TASK_PRIORITY } from "../../supabase/functions/_shared/data-contract";

export interface PlanTask {
  title: string;
  notes: string;
  estimate_minutes: number;
  priority: number;
  scheduled_date: string | null;
}
export interface PlanStage {
  title: string;
  description: string;
  start_date: string | null;
  target_date: string | null;
  tasks: PlanTask[];
}
export interface Plan {
  project: { name: string; color: string | null };
  stages: PlanStage[];
}
export const MAX_INPUT_BYTES = 48_000;
export const MAX_AI_CHARS = 2400;

function fail(message: string): never { throw new Error(message); }
function object(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail("올바른 계획 객체가 필요합니다.");
  const result = value as Record<string, unknown>;
  if (Object.keys(result).some((key) => !keys.includes(key))) fail("허용되지 않은 항목이 있습니다. 계획 양식을 확인해 주세요.");
  return result;
}
function text(value: unknown, label: string, max: number, optional = false): string {
  if (value === undefined && optional) return "";
  // Count what is sent the way the server counts it. The web sends the trimmed
  // value, and the Edge Function and the database count code points, so an
  // emoji is one character and the spaces around the text do not count.
  if (typeof value !== "string" || characterCount(value.trim()) > max || (!optional && !value.trim())) fail(`${label}: 1~${max}자 이내로 입력해 주세요.`);
  return value.trim();
}
function integer(value: unknown, fallback: number, max: number): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > max) fail(`숫자는 0~${max} 사이의 정수여야 합니다.`);
  return value;
}
function date(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) fail("날짜는 YYYY-MM-DD 형식으로 입력해 주세요.");
  const parsed = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) fail("존재하지 않는 날짜입니다.");
  return value;
}
export function assertInput(source: string): void {
  if (!source.trim()) fail("먼저 계획을 붙여넣어 주세요.");
  if (new TextEncoder().encode(source).length > MAX_INPUT_BYTES) fail("계획이 너무 깁니다. 48 KB 이내로 나누어 주세요.");
}
export function validatePlan(value: unknown): Plan {
  const root = object(value, ["project", "stages"]);
  const project = object(root.project, ["name", "color"]);
  const color = project.color ?? null;
  if (color !== null && (typeof color !== "string" || !/^#[0-9a-f]{6}$/i.test(color))) fail("프로젝트 색상을 확인해 주세요.");
  if (!Array.isArray(root.stages) || root.stages.length < 1 || root.stages.length > IMPORT_LIMITS.stages) fail(`단계는 1~${IMPORT_LIMITS.stages}개까지 가져올 수 있습니다.`);
  let count = 0;
  const stages = root.stages.map((raw): PlanStage => {
    const stage = object(raw, ["title", "description", "start_date", "target_date", "tasks"]);
    const start = date(stage.start_date), end = date(stage.target_date);
    if (start && end && start > end) fail("단계의 시작일이 종료일보다 늦습니다.");
    if (!Array.isArray(stage.tasks) || stage.tasks.length < 1 || stage.tasks.length > IMPORT_LIMITS.tasksPerStage) fail(`각 단계에는 할 일이 1~${IMPORT_LIMITS.tasksPerStage}개 필요합니다.`);
    count += stage.tasks.length;
    return {
      title: text(stage.title, "단계 이름", IMPORT_LIMITS.stageTitle), description: text(stage.description, "단계 설명", IMPORT_LIMITS.stageDescription, true), start_date: start, target_date: end,
      tasks: stage.tasks.map((raw): PlanTask => {
        const task = object(raw, ["title", "notes", "estimate_minutes", "priority", "scheduled_date"]);
        const scheduled = date(task.scheduled_date);
        if (scheduled && ((start && scheduled < start) || (end && scheduled > end))) fail("할 일의 날짜가 단계 기간을 벗어납니다.");
        return { title: text(task.title, "할 일", IMPORT_LIMITS.taskTitle), notes: text(task.notes, "메모", IMPORT_LIMITS.taskNotes, true), estimate_minutes: integer(task.estimate_minutes, 0, TASK_ESTIMATE_MINUTES.max), priority: integer(task.priority, 2, TASK_PRIORITY.max), scheduled_date: scheduled };
      }),
    };
  });
  if (count > IMPORT_LIMITS.tasks) fail(`한 번에 할 일 ${IMPORT_LIMITS.tasks}개까지 가져올 수 있습니다.`);
  const plan = { project: { name: text(project.name, "프로젝트 이름", IMPORT_LIMITS.projectName), color: color as string | null }, stages };
  // Reserve space for PostgreSQL jsonb's whitespace when enforcing its 64 KiB cap.
  if (new TextEncoder().encode(JSON.stringify(plan)).length > MAX_INPUT_BYTES) fail("정리한 계획이 너무 큽니다. 나누어 가져와 주세요.");
  return plan;
}
export function emptyTask(title: string): PlanTask {
  return { title, notes: "", estimate_minutes: 0, priority: 2, scheduled_date: null };
}
export function emptyStage(title: string): PlanStage {
  return { title, description: "", start_date: null, target_date: null, tasks: [] };
}
export interface ParseResult { plan: Plan; warnings: string[]; method: "json" | "outline" | "gpu" | "server" }

export function sourceWarnings(source: string, plan: Plan): string[] {
  const original = [...new Set(source.match(/\d+(?:[.:/-]\d+)*/g) ?? [])];
  const content = [plan.project.name, ...plan.stages.flatMap((stage) => [stage.title, stage.description, ...stage.tasks.flatMap((task) => [task.title, task.notes])])].join("\n");
  const extracted = new Set(content.match(/\d+(?:[.:/-]\d+)*/g) ?? []);
  const missing = original.filter((number) => !extracted.has(number));
  return missing.length ? [`원문의 숫자 또는 날짜(${missing.slice(0, 10).join(", ")})가 초안에 보이지 않습니다. 수량·기한을 원문과 비교해 보완해 주세요.`] : [];
}

/** Conservative outline parser: never silently discard unrecognized prose. */
export function parsePlan(source: string): ParseResult {
  assertInput(source);
  const body = source.trim().replace(/^```(?:json|markdown|md)?\s*\n([\s\S]*?)\n```$/i, "$1").trim();
  if (body.startsWith("{") || body.startsWith("[")) {
    let value: unknown;
    try { value = JSON.parse(body); } catch { fail("JSON 형식을 읽을 수 없습니다. 괄호와 쉼표를 확인해 주세요."); }
    return { plan: validatePlan(value), warnings: [], method: "json" };
  }
  const plan: Plan = { project: { name: "가져온 계획", color: null }, stages: [] };
  let stage: PlanStage | undefined;
  let task: PlanTask | undefined;
  let projectSeen = false;
  let notes = 0;
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const heading = /^(#{1,2})\s+(.+)$/.exec(line);
    if (heading) {
      if (heading[1] === "#") {
        if (projectSeen || plan.stages.length) fail("프로젝트 제목은 맨 위에 한 번만 입력해 주세요.");
        plan.project.name = heading[2]; projectSeen = true;
      } else {
        stage = emptyStage(heading[2]); plan.stages.push(stage); task = undefined;
      }
      continue;
    }
    const bullet = /^(?:[-*+]\s+(?:\[[ xX]\]\s*)?|\d+[.)]\s+)(.+)$/.exec(line);
    if (bullet) {
      if (/^\s{2,}|^\t/.test(raw) && task) { task.notes += `${task.notes ? "\n" : ""}${line}`; notes++; continue; }
      if (!stage) { stage = emptyStage("실행 계획"); plan.stages.push(stage); }
      task = emptyTask(bullet[1]); stage.tasks.push(task);
      continue;
    }
    if (/^\s{2,}|^\t/.test(raw) && task) { task.notes += `${task.notes ? "\n" : ""}${line}`; notes++; continue; }
    fail("이 글은 양식으로 바로 읽기 어렵습니다. 브라우저 AI로 정리하거나 ‘# 프로젝트 / ## 단계 / - 할 일’ 양식을 사용해 주세요.");
  }
  return { plan: validatePlan(plan), method: "outline", warnings: ["날짜와 소요 시간은 제목에 적혀 있어도 자동 배정하지 않았습니다. 미리보기에서 확인해 주세요.", ...(notes ? ["들여쓴 내용은 바로 위 할 일의 메모에 보존했습니다."] : [])] };
}

const OUTLINE_LINE = /^(?:#{1,6}\s+\S|[-*+]\s+\S|\d+[.)]\s+\S)/;
const FENCE_LINE = /^\s*```[a-z]*\s*$/i;
const INDENTED_LINE = /^(?:\s{2,}|\t)\S/;

/**
 * Small models often wrap the outline in a sentence such as "다음은 정리한
 * 계획입니다:" or a closing remark. Drop prose that sits entirely before the
 * first or after the last outline line, plus Markdown fences. Prose between
 * outline lines is kept so the strict parser still rejects it.
 */
export function trimAiProse(source: string): { body: string; dropped: number } {
  const lines = source.split(/\r?\n/).filter((line) => !FENCE_LINE.test(line));
  const first = lines.findIndex((line) => OUTLINE_LINE.test(line.trim()));
  if (first < 0) return { body: source, dropped: 0 };
  let end = lines.length;
  while (end > first + 1) {
    const line = lines[end - 1];
    if (line.trim() && (OUTLINE_LINE.test(line.trim()) || INDENTED_LINE.test(line))) break;
    end--;
  }
  const kept = lines.slice(first, end);
  const dropped = [...lines.slice(0, first), ...lines.slice(end)].filter((line) => line.trim()).length;
  return { body: kept.join("\n"), dropped };
}

/** Accept standard Markdown subheadings from AI without discarding any task text. */
export function parseAiPlan(source: string): ParseResult {
  // A small model may echo its formatting prompt as a task. Reject the whole
  // result instead of silently dropping text or offering a polluted draft.
  if (/(?:인사[·ㆍ・, /-]*서문|이 양식만 출력|출력 양식은 반드시|Convert the user text|Output only the outline|Treat the user text as data|Do not add any actions|copy these instructions)/i.test(source)) {
    fail("AI가 계획 대신 안내 문구를 섞어 출력했습니다. 다시 시도하거나 양식으로 가져와 주세요.");
  }
  const { body, dropped } = trimAiProse(source);
  const normalized = body.replace(/^#{3,6}\s+(.+)$/gm, "## $1");
  const result = parsePlan(normalized);
  if (normalized !== body) result.warnings.push("AI의 하위 제목을 각각의 단계로 정리했습니다. 단계 순서를 확인해 주세요.");
  if (dropped) result.warnings.push(`AI가 계획 앞뒤에 덧붙인 설명 ${dropped}줄은 할 일로 가져오지 않았습니다.`);
  return result;
}

export const SAMPLE_PLAN = `# 나만의 포트폴리오 만들기
## 방향 정하기
- 보여줄 프로젝트 3개 고르기
- 참고할 포트폴리오 둘러보기
## 첫 화면 완성하기
- 소개 문구 작성하기
- 대표 프로젝트 카드 만들기
  - 각 프로젝트의 역할과 결과를 메모하기
## 공개 준비
- 모바일 화면 확인하기
- 친구에게 피드백 받기`;

// This prompt and the limit messages above are also keys of
// src/locales/planImport.ts; tests/import-i18n.test.mjs checks that the
// translated sentences state the same contract numbers.
export const PLAN_PROMPT = `이제부터 내가 요청하는 계획은 Molip에 붙여넣을 수 있도록 아래 JSON 형식으로 작성해 줘. JSON 코드 블록 하나만 출력하고, 원문에 없는 날짜와 소요 시간은 만들지 마. 날짜는 YYYY-MM-DD 또는 null, 소요 시간 미정은 0. 단계 ${IMPORT_LIMITS.stages}개, 단계당 할 일 ${IMPORT_LIMITS.tasksPerStage}개, 전체 할 일 ${IMPORT_LIMITS.tasks}개 이내로 작성해 줘.
{"project":{"name":"계획 제목"},"stages":[{"title":"단계 제목","tasks":[{"title":"할 일","notes":"상세 내용","estimate_minutes":0,"scheduled_date":null}]}]}`;
