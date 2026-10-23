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

const quote = { type: "string", maxLength: LIMITS.shortText };
const shortText = { type: "string", maxLength: LIMITS.shortText };
const longText = { type: "string", maxLength: LIMITS.longText };
const stringList = (maxItems: number) => ({
  type: "array",
  maxItems,
  items: shortText,
});
const nullable = (schema: Record<string, unknown>) => ({
  anyOf: [schema, { type: "null" }],
});

/** JSON Schema sent as Gemini's responseJsonSchema. */
export const MODEL_PLAN_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    project_name: { type: "string", maxLength: 120 },
    goal_summary: longText,
    availability: {
      type: "object",
      additionalProperties: false,
      properties: {
        known: { type: "boolean" },
        blocks: {
          type: "array",
          maxItems: LIMITS.blocks,
          items: {
            type: "object",
            additionalProperties: false,
            properties: {
              scope: { type: "string", enum: [...SCOPES] },
              per: { type: "string", enum: [...AVAILABILITY_UNITS] },
              sessions: nullable({ type: "integer", minimum: 1, maximum: 14 }),
              minutes: { type: "integer", minimum: 1, maximum: 1440 },
            },
            required: ["scope", "per", "sessions", "minutes"],
          },
        },
        rest_days: {
          type: "array",
          maxItems: 7,
          items: { type: "string", enum: [...DAY_KEYS] },
        },
        source_quote: quote,
      },
      required: ["known", "blocks", "rest_days", "source_quote"],
    },
    horizon: nullable({
      type: "object",
      additionalProperties: false,
      properties: {
        value: {
          type: "integer",
          minimum: 1,
          maximum: LIMITS.horizonValue,
        },
        unit: { type: "string", enum: [...HORIZON_UNITS] },
        source_quote: quote,
      },
      required: ["value", "unit", "source_quote"],
    }),
    deadline: nullable({
      type: "object",
      additionalProperties: false,
      properties: {
        date: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
        source_quote: quote,
      },
      required: ["date", "source_quote"],
    }),
    scope_assessment: {
      type: "object",
      additionalProperties: false,
      properties: {
        level: { type: "string", enum: [...SCOPE_LEVELS] },
        reason: shortText,
      },
      required: ["level", "reason"],
    },
    assumptions: stringList(LIMITS.assumptions),
    questions: stringList(LIMITS.questions),
    safety_notes: stringList(LIMITS.safetyNotes),
    rules: stringList(LIMITS.rules),
    stages: {
      type: "array",
      minItems: LIMITS.stages.min,
      maxItems: LIMITS.stages.max,
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          title: { type: "string", maxLength: 120 },
          goal: shortText,
          done_when: shortText,
          // No minItems/maxItems here: Gemini rejects the schema with
          // INVALID_ARGUMENT when both this list and stages carry length
          // limits. parseModelPlan still enforces 1-12 tasks per stage.
          tasks: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              properties: {
                title: shortText,
                notes: shortText,
                minutes_min: {
                  type: "integer",
                  minimum: LIMITS.taskMinutes.min,
                  maximum: LIMITS.taskMinutes.max,
                },
                minutes_max: {
                  type: "integer",
                  minimum: LIMITS.taskMinutes.min,
                  maximum: LIMITS.taskMinutes.max,
                },
                sessions: {
                  type: "integer",
                  minimum: LIMITS.sessions.min,
                  maximum: LIMITS.sessions.max,
                },
                priority: { type: "integer", minimum: 1, maximum: 3 },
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

function strings(value: unknown, path: string, max: number): string[] {
  return list(value, path, 0, max)
    .map((item, index) => text(item, `${path}[${index}]`, LIMITS.shortText))
    .filter(Boolean);
}

/** Strictly decodes model JSON. Unknown keys or out-of-range values fail. */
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
        goal: text(stage.goal, `${path}.goal`, LIMITS.shortText),
        done_when: text(stage.done_when, `${path}.done_when`, LIMITS.shortText),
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
          const minutesMin = integer(
            task.minutes_min,
            `${taskPath}.minutes_min`,
            min,
            max,
          );
          const minutesMax = integer(
            task.minutes_max,
            `${taskPath}.minutes_max`,
            min,
            max,
          );
          if (minutesMax < minutesMin) {
            throw new ModelOutputError(
              `${taskPath}.minutes_max`,
              "must not be below minutes_min",
            );
          }
          return {
            title: text(
              task.title,
              `${taskPath}.title`,
              LIMITS.shortText,
              false,
            ),
            notes: text(task.notes, `${taskPath}.notes`, LIMITS.shortText),
            minutes_min: minutesMin,
            minutes_max: minutesMax,
            sessions: integer(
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
    goal_summary: text(root.goal_summary, "$.goal_summary", LIMITS.longText),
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
      reason: text(scope.reason, "$.scope_assessment.reason", LIMITS.shortText),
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
