// Deterministic half of plan generation: capacity sums, estimates, dates and
// the feasibility verdict are computed here from the model's extraction, never
// by the model. Pure functions only, shared by Deno and Node.

import {
  type AvailabilityBlock,
  DAY_KEYS,
  type DayKey,
  type ModelAvailability,
  type ModelHorizon,
  type ModelPlan,
  type ModelTask,
  type ScopeLevel,
} from "./contract.ts";

import { assessGoal, type IntakeField, quoteStatesDuration } from "./intake.ts";
export { quoteStatesDuration } from "./intake.ts";

/** Share of capacity a plan may fill and still count as feasible. */
export const PLANNING_BUFFER = 0.85;
/** Import contract limits (see validatePlan and parseGptRoadmapImport). */
export const IMPORT_LIMITS = {
  stages: 12,
  tasksPerStage: 25,
  tasks: 100,
  projectName: 120,
  stageTitle: 120,
  stageDescription: 1000,
  taskTitle: 300,
  taskNotes: 5000,
} as const;
const MAX_SCHEDULE_DAYS = 3 * 366;

export type Feasibility = "feasible" | "tight" | "infeasible";
/** capacity: computed from minutes. scope: no usable time data, so the
 * model's scope judgment alone decided it. */
export type FeasibilityBasis = "capacity" | "scope";
export type DailyCapacity = Record<DayKey, number>;

export interface DraftTask {
  title: string;
  notes: string;
  estimate_minutes: number;
  priority: number;
  scheduled_date: string | null;
}

export interface DraftStage {
  title: string;
  description: string;
  start_date: string | null;
  target_date: string | null;
  tasks: DraftTask[];
}

/** Same shape the browser import and GPT import accept. */
export interface DraftPlan {
  project: { name: string; color: null };
  stages: DraftStage[];
}

export interface DraftAnalysis {
  missing_inputs: IntakeField[];
  goal_summary: string;
  weekly_capacity_minutes: number | null;
  daily_capacity: DailyCapacity | null;
  total_minutes: number;
  feasibility: Feasibility;
  feasibility_basis: FeasibilityBasis;
  scope: { level: ScopeLevel; reason: string };
  /** Readable availability the user can confirm, written by code. */
  availability_summary: string | null;
  window_end_date: string | null;
  window_capacity_minutes: number | null;
  projected_end_date: string | null;
  oversized_tasks: number;
  /** Repeated sessions removed so the plan fits the stated period; 0 when
   * none. Sessions removed for the import limits are not counted here. */
  trimmed_sessions: number;
  /** Sentences or clauses of the goal that addressed the AI and were not
   * sent to the model (guard.ts); 0 when none. */
  ignored_instructions: number;
  /** Draft fields that had phrases from those sentences removed. */
  scrubbed_fields: number;
  assumptions: string[];
  questions: string[];
  safety_notes: string[];
  /** Operating rules the user asked for, such as restart or stop criteria. */
  rules: string[];
  warnings: string[];
}

export interface PlanDraft {
  plan: DraftPlan;
  analysis: DraftAnalysis;
}

// ---------------------------------------------------------------------------
// Civil dates as YYYY-MM-DD strings, computed in UTC so no time zone leaks in.

export function isCivilDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 10) === value;
}

function toDate(value: string): Date {
  return new Date(`${value}T00:00:00Z`);
}

export function addDays(value: string, days: number): string {
  const date = toDate(value);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function addMonths(value: string, months: number): string {
  const date = toDate(value);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months);
  const lastDay = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0),
  )
    .getUTCDate();
  date.setUTCDate(Math.min(day, lastDay));
  return date.toISOString().slice(0, 10);
}

export function daysBetween(start: string, end: string): number {
  return Math.round(
    (toDate(end).getTime() - toDate(start).getTime()) / 86_400_000,
  );
}

export function dayKey(value: string): DayKey {
  return DAY_KEYS[toDate(value).getUTCDay()];
}

function monthEnd(year: number, month: number): string {
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}

/** First month end on or after the start date: rolls to next year if past. */
function nextMonthEnd(startDate: string, month: number): string {
  const year = Number(startDate.slice(0, 4));
  const end = monthEnd(year, month);
  return end < startDate ? monthEnd(year + 1, month) : end;
}

// Each phrase maps to an inclusive end date computed from the start date.
// "11월까지" (no 말) and holidays are ambiguous and stay with the model.
const RELATIVE_DEADLINES: {
  pattern: RegExp;
  resolve: (startDate: string, match: RegExpMatchArray) => string | null;
}[] = [
  {
    pattern: /(?:이번\s*달|이달)\s*말\s*까지/g,
    resolve: (start) =>
      monthEnd(Number(start.slice(0, 4)), Number(start.slice(5, 7))),
  },
  {
    pattern: /(?:다음\s*달|담\s*달)\s*말\s*까지/g,
    resolve: (start) => {
      const next = addMonths(`${start.slice(0, 7)}-01`, 1);
      return monthEnd(Number(next.slice(0, 4)), Number(next.slice(5, 7)));
    },
  },
  {
    // No lookbehind, matching intake.ts: "112월" must not read as 12월.
    pattern: /(^|[^\d])(\d{1,2})\s*월\s*말\s*까지/g,
    resolve: (start, match) => {
      const month = Number(match[2]);
      return month >= 1 && month <= 12 ? nextMonthEnd(start, month) : null;
    },
  },
  {
    pattern: /연말\s*까지|올해\s*(?:안에|말\s*까지)/g,
    resolve: (start) => `${start.slice(0, 4)}-12-31`,
  },
  { pattern: /상반기\s*까지/g, resolve: (start) => nextMonthEnd(start, 6) },
  { pattern: /하반기\s*까지/g, resolve: (start) => nextMonthEnd(start, 12) },
];

/** "내년 3월 말까지", "2027년 연말까지": another year, left to the model. */
const OTHER_YEAR = /(?:내년|내후년|\d+\s*년)\s*$/;

/**
 * Inclusive end date for unambiguous Korean relative deadlines such as
 * "다음 달 말까지" or "연말까지", computed from the start date. The model
 * often turns these into a rounded horizon ("1 month"), which ends on the
 * wrong day. With several phrases the latest date wins, so the window covers
 * the whole goal. Null when no phrase applies.
 */
export function resolveRelativeDeadline(
  goal: string,
  startDate: string,
): string | null {
  if (!isCivilDate(startDate)) return null;
  const text = goal.normalize("NFC");
  let latest: string | null = null;
  for (const { pattern, resolve } of RELATIVE_DEADLINES) {
    for (const match of text.matchAll(pattern)) {
      // The month pattern consumes one leading character; skip it.
      const offset = (match.index ?? 0) + (match[1]?.length ?? 0);
      if (OTHER_YEAR.test(text.slice(0, offset))) continue;
      const date = resolve(startDate, match);
      if (date && (!latest || date > latest)) latest = date;
    }
  }
  return latest;
}

// ---------------------------------------------------------------------------
// Grounding checks: facts that drive arithmetic must be quoted from the input.

function compact(value: string): string {
  return value.normalize("NFC").replace(/[\s"'“”‘’`.,·:;()\-–—]/g, "")
    .toLowerCase();
}

/**
 * True when the quote is in the source, ignoring spacing and light
 * punctuation. A quote that joins separate places ("월 수 금 - 수영 1시간 /
 * 화 목 - 필라테스 50분", or one with an ellipsis) counts when every piece is
 * in the source, so facts spread over several lines can still be quoted.
 */
export function quoteAppears(source: string, quote: string): boolean {
  const haystack = compact(source);
  const whole = compact(quote);
  if (whole.length < 2) return false;
  if (haystack.includes(whole)) return true;
  const pieces = quote.split(/[\n/|…]+|\.{3,}/).map(compact).filter(Boolean);
  return pieces.length > 1 &&
    pieces.every((piece) => piece.length >= 2 && haystack.includes(piece));
}

/** A deadline is kept only if its month and day are written in the quote. */
export function deadlineIsGrounded(
  source: string,
  date: string,
  quote: string,
): boolean {
  if (!isCivilDate(date) || !quoteAppears(source, quote)) return false;
  const numbers = new Set((quote.match(/\d+/g) ?? []).map(Number));
  const [, month, day] = date.split("-").map(Number);
  return numbers.has(month) && numbers.has(day);
}

// ---------------------------------------------------------------------------
// Capacity.

const WEEKDAYS: DayKey[] = ["mon", "tue", "wed", "thu", "fri"];
const WEEKENDS: DayKey[] = ["sat", "sun"];
const EVERYDAY: DayKey[] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

function scopeDays(
  block: AvailabilityBlock,
  restDays: ReadonlySet<DayKey>,
): DayKey[] {
  const days = block.scope === "weekdays"
    ? WEEKDAYS
    : block.scope === "weekends"
    ? WEEKENDS
    : block.scope === "everyday" || block.scope === "week"
    ? EVERYDAY
    : [block.scope];
  return days.filter((day) => !restDays.has(day));
}

/** Minutes available on each weekday, from the extracted blocks. */
export function dailyCapacity(availability: ModelAvailability): DailyCapacity {
  const capacity = Object.fromEntries(
    DAY_KEYS.map((day) => [day, 0]),
  ) as DailyCapacity;
  const restDays = new Set(availability.rest_days);
  for (const block of availability.blocks) {
    const days = scopeDays(block, restDays);
    if (days.length === 0) continue;
    if (block.per === "day" && block.scope !== "week") {
      // `sessions` on a per-day block means times per day ("2 breaks a day").
      for (const day of days) {
        capacity[day] += block.minutes * (block.sessions ?? 1);
      }
    } else if (block.per === "session") {
      // Spread N sessions evenly over the allowed days: 3 on weekdays lands on
      // Mon, Wed and Fri rather than three days in a row.
      const sessions = block.sessions ?? 1;
      for (let index = 0; index < sessions; index += 1) {
        // Evenly spaced from the first to the last allowed day; more sessions
        // than days wrap around and stack.
        const position = sessions === 1
          ? 0
          : sessions <= days.length
          ? Math.round((index * (days.length - 1)) / (sessions - 1))
          : index % days.length;
        capacity[days[position]] += block.minutes;
      }
    } else {
      // A weekly or weekend total is shared evenly across its days.
      const share = Math.floor(block.minutes / days.length);
      let remainder = block.minutes - share * days.length;
      for (const day of days) {
        capacity[day] += share + (remainder > 0 ? 1 : 0);
        remainder -= 1;
      }
    }
  }
  for (const day of DAY_KEYS) capacity[day] = Math.min(capacity[day], 1440);
  return capacity;
}

export function weeklyMinutes(capacity: DailyCapacity): number {
  return DAY_KEYS.reduce((sum, day) => sum + capacity[day], 0);
}

/** Exclusive end of the user's stated period. */
export function horizonEnd(startDate: string, horizon: ModelHorizon): string {
  if (horizon.unit === "days") return addDays(startDate, horizon.value);
  if (horizon.unit === "weeks") return addDays(startDate, horizon.value * 7);
  return addMonths(startDate, horizon.value);
}

export function capacityBetween(
  capacity: DailyCapacity,
  startDate: string,
  endExclusive: string,
): number {
  let total = 0;
  for (let day = startDate; day < endExclusive; day = addDays(day, 1)) {
    total += capacity[dayKey(day)];
  }
  return total;
}

/** Midpoint of the model's range, rounded to 5 minutes. */
export function estimateMinutes(min: number, max: number): number {
  return Math.max(5, Math.round((min + max) / 2 / 5) * 5);
}

/**
 * Minutes decide when both capacity and a period are known. Otherwise no
 * time comparison exists, so the scope judgment decides, and the basis says
 * so. Scope can only make a capacity verdict stricter.
 */
export function judgeFeasibility(
  totalMinutes: number,
  windowCapacity: number | null,
  scope: ScopeLevel,
): { feasibility: Feasibility; basis: FeasibilityBasis } {
  const fromScope: Feasibility = scope === "unrealistic"
    ? "infeasible"
    : scope === "stretch"
    ? "tight"
    : "feasible";
  if (windowCapacity === null) {
    return { feasibility: fromScope, basis: "scope" };
  }
  const fromMinutes: Feasibility = totalMinutes > windowCapacity
    ? "infeasible"
    : totalMinutes > windowCapacity * PLANNING_BUFFER
    ? "tight"
    : "feasible";
  const order: Feasibility[] = ["feasible", "tight", "infeasible"];
  const stricter =
    order[Math.max(order.indexOf(fromMinutes), order.indexOf(fromScope))];
  return { feasibility: stricter, basis: "capacity" };
}

const DAY_LABELS: Record<string, string> = {
  sun: "일요일",
  mon: "월요일",
  tue: "화요일",
  wed: "수요일",
  thu: "목요일",
  fri: "금요일",
  sat: "토요일",
  weekdays: "평일",
  weekends: "주말",
  everyday: "매일",
  week: "한 주",
};

function duration(minutes: number): string {
  if (minutes % 60 === 0) return `${minutes / 60}시간`;
  if (minutes > 60) return `${Math.floor(minutes / 60)}시간 ${minutes % 60}분`;
  return `${minutes}분`;
}

/** "평일 하루 1시간, 토요일 하루 3시간, 쉬는 날 일요일" for user confirmation. */
export function describeAvailability(availability: ModelAvailability): string {
  const parts = availability.blocks.map((block) => {
    const label = DAY_LABELS[block.scope];
    if (block.per === "total") {
      return `${label} 합계 ${duration(block.minutes)}`;
    }
    if (block.per === "session") {
      return `${label} ${duration(block.minutes)}씩 ${block.sessions ?? 1}회`;
    }
    return (block.sessions ?? 1) > 1
      ? `${label} 하루 ${duration(block.minutes)}씩 ${block.sessions}번`
      : `${label} 하루 ${duration(block.minutes)}`;
  });
  if (availability.rest_days.length) {
    parts.push(
      `쉬는 날 ${
        availability.rest_days.map((day) => DAY_LABELS[day]).join(", ")
      }`,
    );
  }
  return parts.join(", ");
}

function clamp(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max - 1).trimEnd()}…`;
}

// ---------------------------------------------------------------------------
// Draft assembly.

interface ExpandedTask {
  stageIndex: number;
  task: DraftTask;
  /** Sessions of one task go on different days. */
  seriesId: number;
  /** One-off tasks keep their order; repeated sessions fill spare time. */
  repeated: boolean;
  /** Weekdays the user tied this task to; empty means any day. */
  days: DayKey[];
}

function sessionItems(
  task: ModelTask,
  stageIndex: number,
  seriesId: number,
): ExpandedTask[] {
  const estimate = estimateMinutes(task.minutes_min, task.minutes_max);
  const range = task.minutes_min === task.minutes_max
    ? `예상 ${task.minutes_min}분`
    : `예상 ${task.minutes_min}~${task.minutes_max}분`;
  return Array.from({ length: task.sessions }, (_, index) => ({
    stageIndex,
    seriesId,
    repeated: task.sessions > 1,
    days: task.days,
    task: {
      title: clamp(
        task.sessions > 1
          ? `${task.title} (${index + 1}/${task.sessions})`
          : task.title,
        IMPORT_LIMITS.taskTitle,
      ),
      notes: clamp(
        [task.notes, range].filter(Boolean).join("\n"),
        IMPORT_LIMITS.taskNotes,
      ),
      estimate_minutes: estimate,
      priority: task.priority,
      scheduled_date: null,
    },
  }));
}

/** Round-robin: session 1 of each task, then session 2 of each, and so on. */
function interleave(groups: ExpandedTask[][]): ExpandedTask[] {
  const out: ExpandedTask[] = [];
  const longest = Math.max(...groups.map((group) => group.length));
  for (let round = 0; round < longest; round += 1) {
    for (const group of groups) if (group[round]) out.push(group[round]);
  }
  return out;
}

/**
 * The task with the most sessions among the given stages, first one on a
 * tie, or null when every task is a one-off. Trimming always takes from here,
 * so one-off tasks are never dropped and no task falls below one session.
 */
function mostRepeated(
  sessions: number[][],
  stageIndexes: number[],
): [number, number] | null {
  let best: [number, number] | null = null;
  for (const stageIndex of stageIndexes) {
    const counts = sessions[stageIndex];
    for (let taskIndex = 0; taskIndex < counts.length; taskIndex += 1) {
      const count = counts[taskIndex];
      if (count > 1 && (!best || count > sessions[best[0]][best[1]])) {
        best = [stageIndex, taskIndex];
      }
    }
  }
  return best;
}

/** Total estimated minutes of the plan with its current repeat counts. */
function planMinutes(model: ModelPlan): number {
  return model.stages.reduce(
    (sum, stage) =>
      sum + stage.tasks.reduce(
        (stageSum, task) =>
          stageSum +
          task.sessions * estimateMinutes(task.minutes_min, task.minutes_max),
        0,
      ),
    0,
  );
}

function applySessions(model: ModelPlan, sessions: number[][]): void {
  model.stages.forEach((stage, stageIndex) => {
    stage.tasks.forEach((task, taskIndex) => {
      task.sessions = sessions[stageIndex][taskIndex];
    });
  });
}

/**
 * Lowers repeat counts until the plan fits the import limits: per stage
 * first, then for the whole plan, always taking one session from the task
 * with the most. One-off tasks are never dropped, and the limits on stages
 * and tasks per stage guarantee this always fits. Returns sessions removed.
 */
function fitSessions(model: ModelPlan): number[] {
  const sessions = model.stages.map((stage) =>
    stage.tasks.map((task) => task.sessions)
  );
  const trimmed = model.stages.map(() => 0);
  const takeOne = (stageIndexes: number[]): void => {
    const best = mostRepeated(sessions, stageIndexes);
    if (!best) throw new Error("plan cannot fit the import limits");
    sessions[best[0]][best[1]] -= 1;
    trimmed[best[0]] += 1;
  };
  const sum = (values: number[]) =>
    values.reduce((total, value) => total + value, 0);
  sessions.forEach((stage, stageIndex) => {
    while (sum(stage) > IMPORT_LIMITS.tasksPerStage) takeOne([stageIndex]);
  });
  const all = sessions.map((_, index) => index);
  while (sum(sessions.map(sum)) > IMPORT_LIMITS.tasks) takeOne(all);
  applySessions(model, sessions);
  return trimmed;
}

/**
 * Lowers repeat counts until the plan's minutes fit `budget`, choosing
 * sessions the same way as fitSessions. The model sometimes plans more
 * repetitions than the stated period holds, which would judge a doable goal
 * infeasible. Applied only when trimming brings the plan within `limit` (the
 * whole window); if one-off work alone overflows it, removing repeats cannot
 * help, so the plan stays as written and is judged infeasible. Returns the
 * number of sessions removed.
 */
function fitCapacity(model: ModelPlan, budget: number, limit: number): number {
  const sessions = model.stages.map((stage) =>
    stage.tasks.map((task) => task.sessions)
  );
  const minutes = model.stages.map((stage) =>
    stage.tasks.map((task) =>
      estimateMinutes(task.minutes_min, task.minutes_max)
    )
  );
  let total = 0;
  sessions.forEach((stage, stageIndex) =>
    stage.forEach((count, taskIndex) => {
      total += count * minutes[stageIndex][taskIndex];
    })
  );
  const all = sessions.map((_, index) => index);
  let removed = 0;
  while (total > budget) {
    const best = mostRepeated(sessions, all);
    if (!best) break;
    sessions[best[0]][best[1]] -= 1;
    total -= minutes[best[0]][best[1]];
    removed += 1;
  }
  if (removed === 0 || total > limit) return 0;
  applySessions(model, sessions);
  return removed;
}

function lastScheduledDate(tasks: ExpandedTask[]): string | null {
  return tasks.reduce<string | null>(
    (latest, item) =>
      item.task.scheduled_date && (!latest || item.task.scheduled_date > latest)
        ? item.task.scheduled_date
        : latest,
    null,
  );
}

/**
 * Lowers repeat counts until the placed dates end inside the period. Minutes
 * can fit while dates do not: stages run one after another, a repeated task
 * takes one day per session, and some tasks are tied to weekdays. Sessions
 * are chosen the same way as fitSessions. If the dates still overrun with
 * every repeat down to one, nothing is changed and the caller reports the
 * overrun. `windowEnd` is exclusive. Returns the number of sessions removed.
 */
function fitDates(
  model: ModelPlan,
  capacity: DailyCapacity,
  startDate: string,
  windowEnd: string,
): number {
  const sessions = model.stages.map((stage) =>
    stage.tasks.map((task) => task.sessions)
  );
  const all = sessions.map((_, index) => index);
  const candidate = structuredClone(model);
  for (let removed = 0;; removed += 1) {
    applySessions(candidate, sessions);
    const tasks = expandTasks(candidate);
    assignDates(tasks, capacity, startDate);
    const end = lastScheduledDate(tasks);
    if (!end || end < windowEnd) {
      if (removed > 0) applySessions(model, sessions);
      return removed;
    }
    const best = mostRepeated(sessions, all);
    if (!best) return 0;
    sessions[best[0]][best[1]] -= 1;
  }
}

/**
 * Expands sessions into separate tasks. Adjacent repeated tasks run in
 * parallel, so practicing two skills alternates instead of finishing one
 * first. A one-off task stays a boundary: it follows every repeated task
 * before it, keeping orders such as "practice five times, then take a test".
 */
function expandTasks(model: ModelPlan): ExpandedTask[] {
  const expanded: ExpandedTask[] = [];
  let seriesId = 0;
  model.stages.forEach((stage, stageIndex) => {
    const stageItems: ExpandedTask[] = [];
    let parallel: ExpandedTask[][] = [];
    const flush = () => {
      if (parallel.length) stageItems.push(...interleave(parallel));
      parallel = [];
    };
    for (const task of stage.tasks) {
      seriesId += 1;
      const items = sessionItems(task, stageIndex, seriesId);
      if (task.sessions > 1) {
        parallel.push(items);
      } else {
        flush();
        stageItems.push(...items);
      }
    }
    flush();
    expanded.push(...stageItems);
  });
  return expanded;
}

/**
 * Places tasks on days with spare capacity, tracking minutes used per day.
 *
 * - A one-off task never lands before anything placed earlier, so the
 *   model's order, and each stage after the previous one, is kept.
 * - Sessions of a repeated task go on different days, after the last one-off
 *   task before them, and may fill spare time on earlier free days.
 * - A task tied to weekdays only lands on those weekdays.
 * - A task longer than a whole day gets a day to itself and is counted, so
 *   the user can be told to split it.
 */
function assignDates(
  tasks: ExpandedTask[],
  capacity: DailyCapacity,
  startDate: string,
): { oversized: number; ignoredDays: number } {
  const used = new Map<string, number>();
  const lastSeriesDay = new Map<number, string>();
  let frontier = startDate;
  let latest = startDate;
  let oversized = 0;
  let ignoredDays = 0;
  let stageIndex = -1;
  for (const item of tasks) {
    if (item.stageIndex !== stageIndex) {
      stageIndex = item.stageIndex;
      frontier = latest;
    }
    let allowed = item.days.length ? new Set(item.days) : null;
    if (allowed && ![...allowed].some((day) => capacity[day] > 0)) {
      // Tied only to days with no time: schedule on any day instead.
      allowed = null;
      ignoredDays += 1;
    }
    const seriesDay = lastSeriesDay.get(item.seriesId);
    let day = item.repeated ? frontier : latest;
    if (seriesDay && seriesDay >= day) day = addDays(seriesDay, 1);
    const estimate = item.task.estimate_minutes;
    for (let guard = 0;; guard += 1) {
      if (guard > MAX_SCHEDULE_DAYS) {
        throw new Error("schedule did not converge");
      }
      const key = dayKey(day);
      const dayCapacity = capacity[key];
      const dayUsed = used.get(day) ?? 0;
      if (
        dayCapacity > 0 && (!allowed || allowed.has(key)) &&
        (dayUsed + estimate <= dayCapacity || dayUsed === 0)
      ) {
        if (estimate > dayCapacity) oversized += 1;
        item.task.scheduled_date = day;
        used.set(day, dayUsed + estimate);
        lastSeriesDay.set(item.seriesId, day);
        if (day > latest) latest = day;
        if (!item.repeated) frontier = day;
        break;
      }
      day = addDays(day, 1);
    }
  }
  return { oversized, ignoredDays };
}

export interface BuildDraftInput {
  goal: string;
  startDate: string;
}

/** Turns a validated model extraction into an importable, dated draft. */
export function buildDraft(
  model: ModelPlan,
  input: BuildDraftInput,
): PlanDraft {
  if (!isCivilDate(input.startDate)) {
    throw new RangeError("startDate must be YYYY-MM-DD");
  }
  const warnings: string[] = [];
  const questions = [...model.questions];

  let capacity: DailyCapacity | null = null;
  if (model.availability.known) {
    if (!quoteAppears(input.goal, model.availability.source_quote)) {
      warnings.push(
        "가용 시간의 근거를 원문에서 찾지 못해 일정을 계산하지 않았습니다.",
      );
    } else if (!quoteStatesDuration(model.availability.source_quote)) {
      warnings.push(
        "원문에 쓸 수 있는 시간의 길이가 없어 일정을 계산하지 않았습니다.",
      );
    } else {
      const computed = dailyCapacity(model.availability);
      if (weeklyMinutes(computed) > 0) capacity = computed;
      else {warnings.push(
          "쓸 수 있는 시간이 0분으로 읽혀 일정을 계산하지 않았습니다.",
        );}
    }
  }
  if (!capacity && questions.length < 3) {
    questions.push("일주일에 언제, 몇 분 정도 쓸 수 있는지 알려 주세요.");
  }

  let windowEnd: string | null = null;
  // Code computes dates: "다음 달 말까지" or "연말까지" resolves to an exact
  // day here, and replaces whatever horizon or deadline the model made of it,
  // because the model rounds these to "1 month" and ends on the wrong day.
  const relativeEnd = resolveRelativeDeadline(input.goal, input.startDate);
  const codeWindow = relativeEnd !== null && relativeEnd > input.startDate;
  if (codeWindow) {
    windowEnd = addDays(relativeEnd, 1);
  } else if (model.horizon) {
    if (quoteAppears(input.goal, model.horizon.source_quote)) {
      windowEnd = horizonEnd(input.startDate, model.horizon);
    } else {
      warnings.push("기간의 근거를 원문에서 찾지 못해 기간 없이 계산했습니다.");
    }
  }
  if (model.deadline && !codeWindow) {
    if (
      deadlineIsGrounded(
        input.goal,
        model.deadline.date,
        model.deadline.source_quote,
      ) &&
      model.deadline.date > input.startDate
    ) {
      // Inclusive deadline: work may happen on that day.
      const deadlineEnd = addDays(model.deadline.date, 1);
      windowEnd = windowEnd && windowEnd < deadlineEnd
        ? windowEnd
        : deadlineEnd;
    } else {
      warnings.push("원문에 없는 마감일은 사용하지 않았습니다.");
    }
  }

  const fitted = structuredClone(model);
  const trimmed = fitSessions(fitted);
  trimmed.forEach((count, stageIndex) => {
    if (count > 0) {
      warnings.push(
        `${
          stageIndex + 1
        }단계의 반복 할 일이 가져올 수 있는 개수를 넘어 반복 횟수를 ${count}회 줄였습니다.`,
      );
    }
  });
  const windowCapacity = capacity && windowEnd
    ? capacityBetween(capacity, input.startDate, windowEnd)
    : null;
  // An unrealistic scope stays infeasible with the plan as written.
  let trimmedSessions =
    windowCapacity !== null && model.scope_assessment.level !== "unrealistic"
      ? fitCapacity(fitted, windowCapacity * PLANNING_BUFFER, windowCapacity)
      : 0;
  // Minutes that fit can still be placed past the period; trim for dates too.
  if (
    capacity && windowEnd && windowCapacity !== null &&
    model.scope_assessment.level !== "unrealistic" &&
    planMinutes(fitted) <= windowCapacity
  ) {
    trimmedSessions += fitDates(fitted, capacity, input.startDate, windowEnd);
  }
  if (trimmedSessions > 0) {
    warnings.push(
      `기간 안에 맞추기 위해 반복 횟수를 ${trimmedSessions}회 줄였습니다. 더 하고 싶으면 기간이나 시간을 늘려 주세요.`,
    );
  }
  const tasks = expandTasks(fitted);
  const totalMinutes = tasks.reduce(
    (sum, item) => sum + item.task.estimate_minutes,
    0,
  );
  const placement = capacity
    ? assignDates(tasks, capacity, input.startDate)
    : { oversized: 0, ignoredDays: 0 };
  const oversized = placement.oversized;
  if (placement.ignoredDays > 0) {
    warnings.push(
      `쓸 수 있는 시간이 없는 요일로 정해진 할 일 ${placement.ignoredDays}개는 다른 날에 배치했습니다.`,
    );
  }
  if (oversized > 0) {
    warnings.push(
      `하루 가용 시간보다 긴 할 일이 ${oversized}개 있습니다. 나누어 진행하는 것을 권합니다.`,
    );
  }

  const projectedEnd = lastScheduledDate(tasks);
  let verdict = judgeFeasibility(
    totalMinutes,
    windowCapacity,
    model.scope_assessment.level,
  );
  if (windowEnd && projectedEnd && projectedEnd >= windowEnd) {
    warnings.push(
      `정한 기간 안에 끝나지 않습니다. 이 속도라면 ${projectedEnd}에 끝납니다.`,
    );
    // The minutes can fit while the dates do not: stages run one after
    // another and some tasks are tied to weekdays. The preview must not say
    // "feasible" next to an end date past the period.
    if (verdict.feasibility === "feasible") {
      verdict = { ...verdict, feasibility: "tight" };
    }
  }

  const stages: DraftStage[] = model.stages.map((stage, stageIndex) => {
    const stageTasks = tasks.filter((item) => item.stageIndex === stageIndex)
      .map((item) => item.task);
    const dates = stageTasks.map((task) => task.scheduled_date).filter((
      date,
    ): date is string => date !== null)
      .sort();
    const description = [
      stage.goal,
      stage.done_when ? `완료 기준: ${stage.done_when}` : "",
      // Rules apply to the whole plan; the first stage carries them so they
      // are saved with the roadmap, not only shown in the preview.
      stageIndex === 0 && model.rules.length
        ? `운영 규칙:\n${model.rules.map((rule) => `- ${rule}`).join("\n")}`
        : "",
    ]
      .filter(Boolean)
      .join("\n");
    return {
      title: clamp(stage.title, IMPORT_LIMITS.stageTitle),
      description: clamp(description, IMPORT_LIMITS.stageDescription),
      start_date: dates[0] ?? null,
      target_date: dates.at(-1) ?? null,
      tasks: stageTasks,
    };
  });

  return {
    plan: {
      project: {
        name: clamp(model.project_name, IMPORT_LIMITS.projectName),
        color: null,
      },
      stages,
    },
    analysis: {
      missing_inputs: assessGoal(input.goal).missing,
      goal_summary: model.goal_summary,
      weekly_capacity_minutes: capacity ? weeklyMinutes(capacity) : null,
      daily_capacity: capacity,
      total_minutes: totalMinutes,
      feasibility: verdict.feasibility,
      feasibility_basis: verdict.basis,
      scope: model.scope_assessment,
      availability_summary: capacity
        ? describeAvailability(model.availability)
        : null,
      window_end_date: windowEnd ? addDays(windowEnd, -1) : null,
      window_capacity_minutes: windowCapacity,
      projected_end_date: projectedEnd,
      oversized_tasks: oversized,
      trimmed_sessions: trimmedSessions,
      // Filled in by index.ts, which screens the goal before the model call.
      ignored_instructions: 0,
      scrubbed_fields: 0,
      assumptions: model.assumptions,
      questions,
      safety_notes: model.safety_notes,
      rules: model.rules,
      warnings,
    },
  };
}
