import {
  IMPORT_LIMITS,
  TASK_ESTIMATE_MINUTES,
  TASK_PRIORITY,
} from "../_shared/data-contract.ts";
import { ApiError } from "../_shared/http.ts";
import {
  assertAllowedKeys,
  colorValue,
  dateValue,
  hasOwn,
  integerValue,
  isJsonObject,
  type JsonObject,
  stringValue,
  uuidValue,
  validationError,
} from "../_shared/validation.ts";

const IMPORT_FIELDS = ["request_id", "project", "stages"] as const;
const PROJECT_FIELDS = ["name", "color"] as const;
const STAGE_FIELDS = [
  "title",
  "description",
  "start_date",
  "target_date",
  "tasks",
] as const;
const TASK_FIELDS = [
  "title",
  "notes",
  "estimate_minutes",
  "priority",
  "scheduled_date",
] as const;
const VISIBLE_ASCII_PATTERN = /^[\x21-\x7e]+$/;

export interface GptRoadmapImport {
  requestId: string;
  payload: JsonObject;
}

export interface GptRoadmapImportResponse {
  project: {
    id: string;
    name: string;
    color: string | null;
  };
  created: {
    stages: number;
    tasks: number;
  };
}

function objectValue(value: unknown, field: string): JsonObject {
  if (!isJsonObject(value)) {
    throw validationError(`${field} must be a JSON object`);
  }
  return value;
}

function boundedArray(
  value: unknown,
  field: string,
  minimum: number,
  maximum: number,
): unknown[] {
  if (!Array.isArray(value)) {
    throw validationError(`${field} must be an array`);
  }
  if (value.length < minimum || value.length > maximum) {
    throw validationError(
      `${field} must contain between ${minimum} and ${maximum} items`,
    );
  }
  return value;
}

function requiredField(input: JsonObject, field: string): void {
  if (!hasOwn(input, field)) {
    throw validationError(`${field} is required`);
  }
}

function requestIdValue(value: unknown): string {
  const requestId = stringValue(value, "request_id", {
    min: 8,
    max: 200,
  }) as string;
  if (!VISIBLE_ASCII_PATTERN.test(requestId)) {
    throw validationError(
      "request_id must be 8 to 200 visible ASCII characters",
    );
  }
  return requestId;
}

function nullableDate(
  input: JsonObject,
  field: "start_date" | "target_date" | "scheduled_date",
): string | null {
  if (!hasOwn(input, field) || input[field] === null) return null;
  return dateValue(input[field], field);
}

function parseProject(value: unknown): JsonObject {
  const input = objectValue(value, "project");
  assertAllowedKeys(input, PROJECT_FIELDS);
  requiredField(input, "name");
  return {
    name: stringValue(input.name, "name", {
      trim: true,
      min: 1,
      max: IMPORT_LIMITS.projectName,
    }),
    color: hasOwn(input, "color") ? colorValue(input.color) : null,
  };
}

function parseTask(
  value: unknown,
  stageIndex: number,
  taskIndex: number,
  startDate: string | null,
  targetDate: string | null,
): JsonObject {
  const path = `stages[${stageIndex}].tasks[${taskIndex}]`;
  const input = objectValue(value, path);
  assertAllowedKeys(input, TASK_FIELDS);
  requiredField(input, "title");

  const scheduledDate = nullableDate(input, "scheduled_date");
  if (
    scheduledDate !== null && startDate !== null && scheduledDate < startDate
  ) {
    throw validationError(
      `${path}.scheduled_date must be on or after start_date`,
    );
  }
  if (
    scheduledDate !== null && targetDate !== null && scheduledDate > targetDate
  ) {
    throw validationError(
      `${path}.scheduled_date must be on or before target_date`,
    );
  }

  return {
    title: stringValue(input.title, "title", {
      trim: true,
      min: 1,
      max: IMPORT_LIMITS.taskTitle,
    }),
    notes: hasOwn(input, "notes")
      ? stringValue(input.notes, "notes", { max: IMPORT_LIMITS.taskNotes })
      : "",
    estimate_minutes: hasOwn(input, "estimate_minutes")
      ? integerValue(
        input.estimate_minutes,
        "estimate_minutes",
        TASK_ESTIMATE_MINUTES.min,
        TASK_ESTIMATE_MINUTES.max,
      )
      : 0,
    priority: hasOwn(input, "priority")
      ? integerValue(
        input.priority,
        "priority",
        TASK_PRIORITY.min,
        TASK_PRIORITY.max,
      )
      : 2,
    scheduled_date: scheduledDate,
  };
}

function parseStage(value: unknown, stageIndex: number): JsonObject {
  const path = `stages[${stageIndex}]`;
  const input = objectValue(value, path);
  assertAllowedKeys(input, STAGE_FIELDS);
  requiredField(input, "title");
  requiredField(input, "tasks");

  const startDate = nullableDate(input, "start_date");
  const targetDate = nullableDate(input, "target_date");
  if (startDate !== null && targetDate !== null && startDate > targetDate) {
    throw validationError(
      `${path}.start_date must be on or before target_date`,
    );
  }

  const tasks = boundedArray(
    input.tasks,
    `${path}.tasks`,
    1,
    IMPORT_LIMITS.tasksPerStage,
  ).map(
    (task, taskIndex) =>
      parseTask(task, stageIndex, taskIndex, startDate, targetDate),
  );

  return {
    title: stringValue(input.title, "title", {
      trim: true,
      min: 1,
      max: IMPORT_LIMITS.stageTitle,
    }),
    description: hasOwn(input, "description")
      ? stringValue(input.description, "description", {
        max: IMPORT_LIMITS.stageDescription,
      })
      : "",
    start_date: startDate,
    target_date: targetDate,
    tasks,
  };
}

export function parseGptRoadmapImport(input: JsonObject): GptRoadmapImport {
  assertAllowedKeys(input, IMPORT_FIELDS);
  for (const field of IMPORT_FIELDS) requiredField(input, field);

  const stages = boundedArray(input.stages, "stages", 1, IMPORT_LIMITS.stages)
    .map(parseStage);
  const taskCount = stages.reduce(
    (total, stage) => total + (stage.tasks as unknown[]).length,
    0,
  );
  if (taskCount > IMPORT_LIMITS.tasks) {
    throw validationError(
      `stages must contain at most ${IMPORT_LIMITS.tasks} tasks in total`,
    );
  }

  return {
    requestId: requestIdValue(input.request_id),
    payload: {
      project: parseProject(input.project),
      stages,
    },
  };
}

export function gptRoadmapImportKey(
  request: Request,
  requestId: string,
): string {
  const header = request.headers.get("idempotency-key");
  if (header !== null && header !== requestId) {
    throw validationError(
      "Idempotency-Key header must match request_id when provided",
    );
  }
  return requestId;
}

export function parseGptRoadmapImportResponse(
  value: unknown,
): GptRoadmapImportResponse {
  try {
    const response = objectValue(value, "response");
    const project = objectValue(response.project, "response.project");
    const created = objectValue(response.created, "response.created");
    assertAllowedKeys(response, ["project", "created"]);
    assertAllowedKeys(project, ["id", "name", "color"]);
    assertAllowedKeys(created, ["stages", "tasks"]);
    return {
      project: {
        id: uuidValue(project.id, "project.id") as string,
        name: stringValue(project.name, "project.name", {
          trim: true,
          min: 1,
          max: IMPORT_LIMITS.projectName,
        }) as string,
        color: colorValue(project.color),
      },
      created: {
        stages: integerValue(
          created.stages,
          "created.stages",
          1,
          IMPORT_LIMITS.stages,
        ),
        tasks: integerValue(
          created.tasks,
          "created.tasks",
          1,
          IMPORT_LIMITS.tasks,
        ),
      },
    };
  } catch {
    throw new ApiError(
      500,
      "internal_error",
      "The request could not be completed",
      undefined,
      undefined,
      "gpt_import_response:invalid",
    );
  }
}
