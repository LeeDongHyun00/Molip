// The task write fields and text and import limits that the web app and the
// Edge Function share. Deno, Vite and Node all load this file, so it has no
// imports, reads no environment and uses only erasable TypeScript syntax.
// Copies that cannot import it (openapi.json, the SQL migrations, the MCP tool
// description) are checked against these values by tests.

/** The task fields POST /tasks and PATCH /tasks/:id accept, in API order. */
export const TASK_WRITE_FIELDS = [
  "project_id",
  "title",
  "notes",
  "estimate_minutes",
  "priority",
  "due_at",
  "scheduled_date",
  "start_time",
  "end_time",
  "end_day_offset",
  "schedule_input_mode",
  "duration_minutes",
  "reminder_enabled",
  "reminder_offset_minutes",
  "repeat_frequency",
  "repeat_interval",
  "repeat_end_type",
  "repeat_end_date",
  "repeat_end_count",
] as const;

export type TaskWriteField = (typeof TASK_WRITE_FIELDS)[number];

/**
 * Maximum lengths in characters (Unicode code points, see characterCount).
 * The database checks the same values with char_length.
 */
export const TEXT_LIMITS = {
  projectName: 120,
  stageTitle: 120,
  stageDescription: 1000,
  taskTitle: 300,
  taskNotes: 5000,
} as const;

/** Limits of one roadmap import, shared by the GPT, MCP and browser imports. */
export const IMPORT_LIMITS = {
  stages: 12,
  tasksPerStage: 25,
  tasks: 100,
  ...TEXT_LIMITS,
} as const;

/** Inclusive range of a task's estimate_minutes. */
export const TASK_ESTIMATE_MINUTES = { min: 0, max: 10080 } as const;

/** Inclusive range of a task's priority, from none (0) to urgent (4). */
export const TASK_PRIORITY = { min: 0, max: 4 } as const;

/**
 * Inclusive range of a stored task's duration_minutes: the range the server
 * and the database accept. The web asks for a longer minimum when a person
 * enters a new time, but it must still save tasks stored with any duration in
 * this range.
 */
export const TASK_DURATION_MINUTES = { min: 1, max: 1439 } as const;

/**
 * Length of a text the way the server counts it: Unicode code points, as
 * stringValue in _shared/validation.ts and the database's char_length do, so
 * an emoji counts once. Callers trim first when the server trims the field.
 */
export function characterCount(value: string): number {
  return [...value].length;
}
