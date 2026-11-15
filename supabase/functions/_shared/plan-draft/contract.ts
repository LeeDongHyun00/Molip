// Contract for the model step of plan generation.
//
// The model only extracts what the user said and decomposes the work. It never
// returns sums, dates it computed, or a feasibility verdict: those failed most
// often in evaluation, so schedule.ts derives them in code. Every extracted
// fact that drives arithmetic carries a quote that must appear in the user's
// text, so an invented availability or deadline is detected and dropped.
//
// This file is shared by the Edge Function (Deno) and local tools (Node via
// Vite), so it must not use runtime-specific globals.

export const DAY_KEYS = [
  "sun",
  "mon",
  "tue",
  "wed",
  "thu",
  "fri",
  "sat",
] as const;
export type DayKey = typeof DAY_KEYS[number];

export const SCOPES = [
  ...DAY_KEYS,
  "weekdays",
  "weekends",
  "everyday",
  "week",
] as const;
export type AvailabilityScope = typeof SCOPES[number];

/**
 * day: minutes on every day in scope, `sessions` times per day when set.
 * session: `sessions` sessions per week within scope. total: weekly total.
 */
export const AVAILABILITY_UNITS = ["day", "session", "total"] as const;
export type AvailabilityUnit = typeof AVAILABILITY_UNITS[number];

export const HORIZON_UNITS = ["days", "weeks", "months"] as const;
export type HorizonUnit = typeof HORIZON_UNITS[number];

export const SCOPE_LEVELS = ["realistic", "stretch", "unrealistic"] as const;
export type ScopeLevel = typeof SCOPE_LEVELS[number];

export interface AvailabilityBlock {
  scope: AvailabilityScope;
  per: AvailabilityUnit;
  sessions: number | null;
  minutes: number;
}

export interface ModelAvailability {
  known: boolean;
  blocks: AvailabilityBlock[];
  rest_days: DayKey[];
  source_quote: string;
}

export interface ModelHorizon {
  value: number;
  unit: HorizonUnit;
  source_quote: string;
}

export interface ModelDeadline {
  date: string;
  source_quote: string;
}

export interface ModelTask {
  title: string;
  notes: string;
  minutes_min: number;
  minutes_max: number;
  sessions: number;
  priority: number;
  /** Weekdays the user tied this task to, such as a Saturday session. */
  days: DayKey[];
}

export interface ModelStage {
  title: string;
  goal: string;
  done_when: string;
  tasks: ModelTask[];
}

export interface ModelPlan {
  project_name: string;
  goal_summary: string;
  availability: ModelAvailability;
  horizon: ModelHorizon | null;
  deadline: ModelDeadline | null;
  scope_assessment: { level: ScopeLevel; reason: string };
  assumptions: string[];
  questions: string[];
  safety_notes: string[];
  rules: string[];
  stages: ModelStage[];
}

export const LIMITS = {
  goalChars: 2400,
  stages: { min: 2, max: 6 },
  tasksPerStage: { min: 1, max: 12 },
  sessions: { min: 1, max: 12 },
  taskMinutes: { min: 5, max: 600 },
  blocks: 10,
  assumptions: 5,
  questions: 3,
  safetyNotes: 4,
  rules: 5,
  horizonValue: 365,
  shortText: 300,
  longText: 1000,
} as const;

// Claude structured outputs reject length, range and pattern keywords, so the
// schema below carries only shape, types and enums. The model therefore never
// sees a bound unless a description or the prompt states it: the task fields
// that broke most often carry theirs as descriptions, and parseModelPlan
// brings near misses back inside LIMITS instead of failing the whole answer.
const stringSchema = { type: "string" };
const stringListSchema = { type: "array", items: stringSchema };
const integerSchema = { type: "integer" };
const taskMinutesSchema = {
  type: "integer",
  description:
    `한 번에 드는 분. ${LIMITS.taskMinutes.min} 이상 ${LIMITS.taskMinutes.max} 이하`,
};
const taskSessionsSchema = {
  type: "integer",
  description:
    `반복 횟수. ${LIMITS.sessions.min} 이상 ${LIMITS.sessions.max} 이하`,
};
const nullable = (schema: Record<string, unknown>) => ({
  anyOf: [schema, { type: "null" }],
});

/** JSON Schema sent as Claude's output_config.format. */
export const MODEL_PLAN_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    project_name: stringSchema,
    goal_summary: stringSchema,
    availability: {
      type: "object",
      additionalProperties: false,
      properties: {
        known: { type: "boolean" },
        blocks: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            properties: {
              scope: { type: "string", enum: [...SCOPES] },
              per: { type: "string", enum: [...AVAILABILITY_UNITS] },
              sessions: nullable(integerSchema),
              minutes: integerSchema,
            },
            required: ["scope", "per", "sessions", "minutes"],
          },
        },
        rest_days: {
          type: "array",
          items: { type: "string", enum: [...DAY_KEYS] },
        },
        source_quote: stringSchema,
      },
      required: ["known", "blocks", "rest_days", "source_quote"],
    },
    horizon: nullable({
      type: "object",
      additionalProperties: false,
      properties: {
        value: integerSchema,
        unit: { type: "string", enum: [...HORIZON_UNITS] },
        source_quote: stringSchema,
      },
      required: ["value", "unit", "source_quote"],
    }),
    deadline: nullable({
      type: "object",
      additionalProperties: false,
      properties: {
        date: { type: "string", format: "date" },
        source_quote: stringSchema,
      },
      required: ["date", "source_quote"],
    }),
    scope_assessment: {
      type: "object",
      additionalProperties: false,
      properties: {
        level: { type: "string", enum: [...SCOPE_LEVELS] },
        reason: stringSchema,
      },
      required: ["level", "reason"],
    },
    assumptions: stringListSchema,
    questions: stringListSchema,
    safety_notes: stringListSchema,
    rules: stringListSchema,
    stages: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          title: stringSchema,
          goal: stringSchema,
          done_when: stringSchema,
          tasks: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              properties: {
                title: stringSchema,
                notes: stringSchema,
                minutes_min: taskMinutesSchema,
                minutes_max: taskMinutesSchema,
                sessions: taskSessionsSchema,
                priority: { type: "integer", enum: [1, 2, 3] },
                days: {
                  type: "array",
                  items: { type: "string", enum: [...DAY_KEYS] },
                },
              },
              required: [
                "title",
                "notes",
                "minutes_min",
                "minutes_max",
                "sessions",
                "priority",
                "days",
              ],
            },
          },
        },
        required: ["title", "goal", "done_when", "tasks"],
      },
    },
  },
  required: [
    "project_name",
    "goal_summary",
    "availability",
    "horizon",
    "deadline",
    "scope_assessment",
    "assumptions",
    "questions",
    "safety_notes",
    "rules",
    "stages",
  ],
} as const;

/** Raised when the model's JSON does not match the contract. */
export class ModelOutputError extends Error {
  readonly path: string;

  constructor(path: string, message: string) {
    super(`${path}: ${message}`);
    this.name = "ModelOutputError";
    this.path = path;
  }
}

type Json = Record<string, unknown>;

function object(value: unknown, path: string, keys: readonly string[]): Json {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ModelOutputError(path, "must be an object");
  }
  const record = value as Json;
  for (const key of Object.keys(record)) {
    if (!keys.includes(key)) {
      throw new ModelOutputError(`${path}.${key}`, "is not allowed");
    }
  }
  for (const key of keys) {
    if (!(key in record)) {
      throw new ModelOutputError(`${path}.${key}`, "is required");
    }
  }
  return record;
}

function text(
  value: unknown,
  path: string,
  max: number,
  allowEmpty = true,
): string {
  if (typeof value !== "string") {
    throw new ModelOutputError(path, "must be a string");
  }
  const trimmed = value.trim();
  if (!allowEmpty && !trimmed) {
    throw new ModelOutputError(path, "must not be empty");
  }
  if (trimmed.length > max) {
    throw new ModelOutputError(path, `must be at most ${max} characters`);
  }
  return trimmed;
}

function integer(
  value: unknown,
  path: string,
  min: number,
  max: number,
): number {
  if (
    typeof value !== "number" || !Number.isInteger(value) || value < min ||
    value > max
  ) {
    throw new ModelOutputError(
      path,
      `must be an integer from ${min} to ${max}`,
    );
  }
  return value;
}

/** A number outside the range is brought to the nearest bound and a fraction
 * is rounded. Only a value that is not a number at all fails. */
function clampedInteger(
  value: unknown,
  path: string,
  min: number,
  max: number,
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new ModelOutputError(path, "must be a number");
  }
  return Math.min(max, Math.max(min, Math.round(value)));
}

/** Like text, but an over-long value is cut instead of rejected. */
function clippedText(value: unknown, path: string, max: number): string {
  if (typeof value !== "string") {
    throw new ModelOutputError(path, "must be a string");
  }
  return value.trim().slice(0, max).trim();
}

function oneOf<T extends string>(
  value: unknown,
  path: string,
  options: readonly T[],
): T {
  if (typeof value !== "string" || !options.includes(value as T)) {
    throw new ModelOutputError(path, `must be one of ${options.join(", ")}`);
  }
  return value as T;
}

function list(
  value: unknown,
  path: string,
  min: number,
  max: number,
): unknown[] {
  if (!Array.isArray(value) || value.length < min || value.length > max) {
    throw new ModelOutputError(
      path,
      `must be an array of ${min} to ${max} items`,
    );
  }
  return value;
}

/** Extra items beyond `max` are dropped; the first ones matter most. */
function strings(value: unknown, path: string, max: number): string[] {
  if (!Array.isArray(value)) {
    throw new ModelOutputError(path, "must be an array");
  }
  return value
    .map((item, index) =>
      clippedText(item, `${path}[${index}]`, LIMITS.shortText)
    )
    .filter(Boolean)
    .slice(0, max);
}

/**
 * Decodes model JSON. Shape is strict: unknown keys, wrong types, bad enums,
 * and stage or task counts outside LIMITS fail. Bounds the output schema
 * cannot carry are repaired instead, because the answer is still usable and a
 * retry costs the user another full generation: task minutes and sessions are
 * clamped, a reversed minutes range is swapped, over-long notes and list items
 * are cut, and extra list items are dropped.
 */
export function parseModelPlan(value: unknown): ModelPlan {
  const root = object(value, "$", MODEL_PLAN_SCHEMA.required);

  const availabilityRecord = object(root.availability, "$.availability", [
    "known",
    "blocks",
    "rest_days",
    "source_quote",
  ]);
  if (typeof availabilityRecord.known !== "boolean") {
    throw new ModelOutputError("$.availability.known", "must be a boolean");
  }
  const blocks = list(
    availabilityRecord.blocks,
    "$.availability.blocks",
    0,
    LIMITS.blocks,
  )
    .map((raw, index): AvailabilityBlock => {
      const path = `$.availability.blocks[${index}]`;
      const block = object(raw, path, ["scope", "per", "sessions", "minutes"]);
      return {
        scope: oneOf(block.scope, `${path}.scope`, SCOPES),
        per: oneOf(block.per, `${path}.per`, AVAILABILITY_UNITS),
        sessions: block.sessions === null
          ? null
          : integer(block.sessions, `${path}.sessions`, 1, 14),
        minutes: integer(block.minutes, `${path}.minutes`, 1, 1440),
      };
    });
  const restDays = list(
    availabilityRecord.rest_days,
    "$.availability.rest_days",
    0,
    7,
  )
    .map((day, index) =>
      oneOf(day, `$.availability.rest_days[${index}]`, DAY_KEYS)
    );

  let horizon: ModelHorizon | null = null;
  if (root.horizon !== null) {
    const record = object(root.horizon, "$.horizon", [
      "value",
      "unit",
      "source_quote",
    ]);
    horizon = {
      value: integer(record.value, "$.horizon.value", 1, LIMITS.horizonValue),
      unit: oneOf(record.unit, "$.horizon.unit", HORIZON_UNITS),
      source_quote: text(
        record.source_quote,
        "$.horizon.source_quote",
        LIMITS.shortText,
      ),
    };
  }

  let deadline: ModelDeadline | null = null;
  if (root.deadline !== null) {
    const record = object(root.deadline, "$.deadline", [
      "date",
      "source_quote",
    ]);
    const date = text(record.date, "$.deadline.date", 10, false);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new ModelOutputError("$.deadline.date", "must be YYYY-MM-DD");
    }
    deadline = {
      date,
      source_quote: text(
        record.source_quote,
        "$.deadline.source_quote",
        LIMITS.shortText,
      ),
    };
  }

  const scope = object(root.scope_assessment, "$.scope_assessment", [
    "level",
    "reason",
  ]);

  const stages = list(
    root.stages,
    "$.stages",
    LIMITS.stages.min,
    LIMITS.stages.max,
  )
    .map((raw, stageIndex): ModelStage => {
      const path = `$.stages[${stageIndex}]`;
      const stage = object(raw, path, ["title", "goal", "done_when", "tasks"]);
      return {
        title: text(stage.title, `${path}.title`, 120, false),
        goal: clippedText(stage.goal, `${path}.goal`, LIMITS.shortText),
        done_when: clippedText(
          stage.done_when,
          `${path}.done_when`,
          LIMITS.shortText,
        ),
        tasks: list(
          stage.tasks,
          `${path}.tasks`,
          LIMITS.tasksPerStage.min,
          LIMITS.tasksPerStage.max,
        ).map((rawTask, taskIndex): ModelTask => {
          const taskPath = `${path}.tasks[${taskIndex}]`;
          const task = object(rawTask, taskPath, [
            "title",
            "notes",
            "minutes_min",
            "minutes_max",
            "sessions",
            "priority",
            "days",
          ]);
          const { min, max } = LIMITS.taskMinutes;
          const first = clampedInteger(
            task.minutes_min,
            `${taskPath}.minutes_min`,
            min,
            max,
          );
          const second = clampedInteger(
            task.minutes_max,
            `${taskPath}.minutes_max`,
            min,
            max,
          );
          const minutesMin = Math.min(first, second);
          const minutesMax = Math.max(first, second);
          return {
            title: text(
              task.title,
              `${taskPath}.title`,
              LIMITS.shortText,
              false,
            ),
            notes: clippedText(
              task.notes,
              `${taskPath}.notes`,
              LIMITS.shortText,
            ),
            minutes_min: minutesMin,
            minutes_max: minutesMax,
            sessions: clampedInteger(
              task.sessions,
              `${taskPath}.sessions`,
              LIMITS.sessions.min,
              LIMITS.sessions.max,
            ),
            priority: integer(task.priority, `${taskPath}.priority`, 1, 3),
            days: [
              ...new Set(
                list(task.days, `${taskPath}.days`, 0, 7).map((day, index) =>
                  oneOf(day, `${taskPath}.days[${index}]`, DAY_KEYS)
                ),
              ),
            ],
          };
        }),
      };
    });

  return {
    project_name: text(root.project_name, "$.project_name", 120, false),
    goal_summary: clippedText(
      root.goal_summary,
      "$.goal_summary",
      LIMITS.longText,
    ),
    availability: {
      known: availabilityRecord.known,
      blocks,
      rest_days: [...new Set(restDays)],
      source_quote: text(
        availabilityRecord.source_quote,
        "$.availability.source_quote",
        LIMITS.shortText,
      ),
    },
    horizon,
    deadline,
    scope_assessment: {
      level: oneOf(scope.level, "$.scope_assessment.level", SCOPE_LEVELS),
      reason: clippedText(
        scope.reason,
        "$.scope_assessment.reason",
        LIMITS.shortText,
      ),
    },
    assumptions: strings(root.assumptions, "$.assumptions", LIMITS.assumptions),
    questions: strings(root.questions, "$.questions", LIMITS.questions),
    safety_notes: strings(
      root.safety_notes,
      "$.safety_notes",
      LIMITS.safetyNotes,
    ),
    rules: strings(root.rules, "$.rules", LIMITS.rules),
    stages,
  };
}
