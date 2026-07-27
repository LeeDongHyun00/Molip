import type { Session } from "@supabase/supabase-js";

import {
  getSupabaseClient,
  supabasePublishableKey,
  supabaseUrl,
} from "./supabase";

export interface User {
  id: string;
  email: string;
  timezone: string;
}

export interface Project {
  id: string;
  name: string;
  color: string | null;
}

export type ScheduleInputMode = "end_time" | "duration";
export type RepeatFrequency =
  | "none"
  | "daily"
  | "weekly"
  | "monthly"
  | "yearly";
export type RepeatEndType = "never" | "date" | "count";

export interface Task {
  id: string;
  project_id: string | null;
  title: string;
  notes: string;
  estimate_minutes: number;
  priority: number;
  due_at: string | null;
  scheduled_date: string | null;
  start_time: string | null;
  end_time: string | null;
  schedule_input_mode: ScheduleInputMode;
  duration_minutes: number | null;
  reminder_enabled: boolean;
  reminder_offset_minutes: number | null;
  repeat_frequency: RepeatFrequency;
  repeat_interval: number;
  repeat_end_type: RepeatEndType;
  repeat_end_date: string | null;
  repeat_end_count: number | null;
  /** Stable identity shared by occurrences created from one repeating task. */
  recurrence_series_id: string | null;
  /** One-based position of this task within its recurrence series. */
  recurrence_sequence: number;
  /** Original civil date used to avoid cumulative month/year drift. */
  recurrence_anchor_date: string | null;
  /** Server-created next occurrence, when completion advanced the series. */
  next_occurrence_id: string | null;
  completed_at: string | null;
  tracked_seconds: number;
  /** Monotonically increasing server revision used for conditional writes. */
  version: number;
  /** Server-authored modification timestamp. */
  updated_at: string;
}

export interface TaskInput {
  project_id?: string | null;
  title: string;
  notes?: string;
  /** Legacy compatibility only; a complete time range overrides this value. */
  estimate_minutes?: number;
  priority?: number;
  due_at?: string | null;
  scheduled_date?: string | null;
  start_time?: string | null;
  end_time?: string | null;
  schedule_input_mode?: ScheduleInputMode;
  /**
   * Required with a scheduled start in duration mode. The server derives
   * end_time and returns all three values in the canonical Task.
   */
  duration_minutes?: number | null;
  reminder_enabled?: boolean;
  reminder_offset_minutes?: number | null;
  repeat_frequency?: RepeatFrequency;
  repeat_interval?: number;
  repeat_end_type?: RepeatEndType;
  repeat_end_date?: string | null;
  repeat_end_count?: number | null;
}

export interface TaskFilters {
  today?: boolean;
  q?: string;
  completed?: boolean;
  project_id?: string;
  priority?: number;
  due_after?: string;
  due_before?: string;
  /** Kept optional so existing callers continue to receive the server default. */
  limit?: number;
  /** Opaque keyset cursor returned by the previous task page. */
  cursor?: string;
  /** Legacy bounded offset pagination. Cursor traversal is preferred. */
  offset?: number;
}

export interface TaskPage {
  tasks: Task[];
  has_more: boolean;
  next_cursor?: string | null;
  next_offset: number | null;
}

export interface ApiRequestOptions {
  /** Cancels this logical request, including a retry after token refresh. */
  signal?: AbortSignal;
  /** Relative request deadline. Defaults to DEFAULT_REQUEST_TIMEOUT_MS. */
  timeoutMs?: number;
  /** Absolute deadline as epoch milliseconds or a Date. */
  deadline?: number | Date;
}

export interface IdempotentRequestOptions extends ApiRequestOptions {
  idempotencyKey?: string;
}

export interface TaskVersionInput {
  /** Revision that the caller edited. A mismatch must be returned as HTTP 409. */
  base_version?: number;
}

export type TaskPatch = Partial<TaskInput> & TaskVersionInput;

export interface TaskMutationOptions extends IdempotentRequestOptions {
  /** Camel-case convenience; serialized as `base_version`. */
  baseVersion?: number;
}

export interface Timer {
  id: string;
  task_id: string;
  status: "running" | "paused";
  started_at: string;
  segment_started_at: string | null;
  accumulated_seconds: number;
}

export interface TimerSnapshot {
  timer: Timer | null;
  /** Server wall-clock at which elapsed_seconds was calculated. */
  server_now: string;
  /** Total elapsed task time for this timer at server_now. */
  elapsed_seconds: number;
}

export interface ReportTask {
  task_id: string;
  title: string;
  seconds: number;
}

export interface Report {
  date?: string;
  week_start?: string;
  total_seconds: number;
  completed_tasks: number;
  tasks: ReportTask[];
}

export type ReportPeriod = "day" | "week" | "month";

export interface TaskActivityDay {
  date: string;
  total_tasks: number;
  completed_tasks: number;
  incomplete_tasks: number;
}

export interface TaskActivityReport {
  period: ReportPeriod;
  anchor: string;
  start_date: string;
  end_date_exclusive: string;
  timezone: string;
  summary: {
    total_tasks: number;
    completed_tasks: number;
    incomplete_tasks: number;
  };
  days: TaskActivityDay[];
}

interface ApiErrorBody {
  error?: {
    code?: string;
    message?: string;
    details?: unknown;
  };
}

export type ApiFailureKind =
  | "api"
  | "rate_limit"
  | "server"
  | "connection"
  | "aborted"
  | "timeout"
  | "invalid_response";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string | undefined;
  readonly details: unknown;
  readonly kind: ApiFailureKind = "api";
  readonly retryable: boolean = false;

  constructor(status: number, body: ApiErrorBody) {
    super(body.error?.message ?? `요청에 실패했습니다. (${status})`);
    this.name = "ApiError";
    this.status = status;
    this.code = body.error?.code;
    this.details = body.error?.details;
  }
}

export class ApiRateLimitError extends ApiError {
  override readonly kind = "rate_limit" as const;
  override readonly retryable = true;
  readonly retryAfterMs: number | null;

  constructor(status: number, body: ApiErrorBody, retryAfterMs: number | null) {
    super(status, body);
    this.name = "ApiRateLimitError";
    this.retryAfterMs = retryAfterMs;
  }
}

export class ApiServerError extends ApiError {
  override readonly kind = "server" as const;
  override readonly retryable = true;

  constructor(status: number, body: ApiErrorBody) {
    super(status, body);
    this.name = "ApiServerError";
  }
}

export class ApiConnectionError extends Error {
  readonly origin: string | undefined;
  readonly kind = "connection" as const;
  readonly retryable = true;

  constructor(origin: string | undefined, cause?: unknown) {
    const originHint = origin ? ` 현재 접속 주소(${origin})` : " 현재 접속 주소";
    super(
      `앱 서버에 연결하지 못했습니다.${originHint}가 서버 허용 목록에 포함되어 있는지 확인하거나 잠시 후 다시 시도해 주세요.`,
      { cause },
    );
    this.name = "ApiConnectionError";
    this.origin = origin;
  }
}

export class ApiRequestAbortedError extends Error {
  readonly kind = "aborted" as const;
  readonly retryable = false;

  constructor(cause?: unknown) {
    super("요청이 취소되었습니다.", { cause });
    this.name = "ApiRequestAbortedError";
  }
}

export class ApiTimeoutError extends Error {
  readonly kind = "timeout" as const;
  readonly retryable = true;
  readonly timeoutMs: number;

  constructor(timeoutMs: number, cause?: unknown) {
    super(
      `서버 응답을 ${Math.max(0, Math.round(timeoutMs))}ms 동안 기다렸지만 완료되지 않았습니다.`,
      { cause },
    );
    this.name = "ApiTimeoutError";
    this.timeoutMs = timeoutMs;
  }
}

export class ApiInvalidResponseError extends Error {
  readonly kind = "invalid_response" as const;
  readonly retryable = false;
  readonly status: number;

  constructor(status: number, cause?: unknown) {
    super("서버가 올바른 JSON 응답을 반환하지 않았습니다.", { cause });
    this.name = "ApiInvalidResponseError";
    this.status = status;
  }
}

const apiBase = `${supabaseUrl}/functions/v1/api/api/v1`;
export const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;

export function newIdempotencyKey(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function taskQuery(filters: TaskFilters | string): string {
  if (typeof filters === "string") {
    if (!filters) return "";
    return filters.startsWith("?") ? filters : `?${filters}`;
  }

  const query = new URLSearchParams();
  if (filters.today) query.set("today", "true");
  if (filters.q?.trim()) query.set("q", filters.q.trim());
  if (filters.completed !== undefined) query.set("completed", String(filters.completed));
  if (filters.project_id) query.set("project_id", filters.project_id);
  if (filters.priority !== undefined) query.set("priority", String(filters.priority));
  if (filters.due_after) query.set("due_after", filters.due_after);
  if (filters.due_before) query.set("due_before", filters.due_before);
  if (filters.limit !== undefined) query.set("limit", String(filters.limit));
  if (filters.cursor !== undefined) query.set("cursor", filters.cursor);
  if (filters.offset !== undefined) query.set("offset", String(filters.offset));
  const value = query.toString();
  return value ? `?${value}` : "";
}

const taskCursorPattern = /^[A-Za-z0-9_-]{1,512}$/;

function compareProductTaskOrder(left: Task, right: Task): number {
  const completionOrder =
    Number(left.completed_at !== null) - Number(right.completed_at !== null);
  if (completionOrder !== 0) return completionOrder;

  if (left.scheduled_date === null && right.scheduled_date !== null) return 1;
  if (left.scheduled_date !== null && right.scheduled_date === null) return -1;
  if (
    left.scheduled_date !== null
    && right.scheduled_date !== null
    && left.scheduled_date !== right.scheduled_date
  ) {
    return left.scheduled_date.localeCompare(right.scheduled_date);
  }

  return right.priority - left.priority;
}

function isLegacyTasksForDateRoutingError(error: unknown): boolean {
  return error instanceof ApiError
    && error.status === 422
    && error.code === "validation_error"
    && /task id must be a valid uuid/i.test(error.message);
}

function isoDateInTimeZone(value: string, timezone: string): string | null {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value;
  const year = part("year");
  const month = part("month");
  const day = part("day");
  return year && month && day ? `${year}-${month}-${day}` : null;
}

async function legacyTasksForDate(
  date: string,
  timezone: string,
  options: ApiRequestOptions = {},
): Promise<{ date: string; tasks: Task[] }> {
  const tasksById = new Map<string, Task>();
  const pageSize = 100;
  let cursor: string | null = null;
  let offset = 0;
  const seenCursors = new Set<string>();

  for (;;) {
    const pagination: string = cursor === null
      ? `offset=${offset}`
      : `cursor=${encodeURIComponent(cursor)}`;
    const response: TaskPage = await request<TaskPage>(
      `/tasks?limit=${pageSize}&${pagination}`,
      {},
      options,
      decodeTaskPage,
    );
    for (const task of response.tasks) {
      const existing = tasksById.get(task.id);
      if (!existing || existing.version <= task.version) {
        tasksById.set(task.id, task);
      }
    }
    if (!(response.has_more ?? response.tasks.length === pageSize)) break;
    if (response.next_cursor) {
      if (seenCursors.has(response.next_cursor)) {
        throw new ApiInvalidResponseError(
          200,
          new Error("task cursor pagination did not advance"),
        );
      }
      seenCursors.add(response.next_cursor);
      cursor = response.next_cursor;
      continue;
    }
    const nextOffset = response.next_offset ?? offset + response.tasks.length;
    if (nextOffset <= offset) break;
    offset = nextOffset;
  }

  return {
    date,
    tasks: [...tasksById.values()]
      .filter((task) =>
        task.scheduled_date === date
        || (
          task.scheduled_date === null
          && task.due_at !== null
          && isoDateInTimeZone(task.due_at, timezone) === date
        )
      )
      .sort(compareProductTaskOrder),
  };
}

async function currentSession(): Promise<Session> {
  const { data, error } = await getSupabaseClient().auth.getSession();
  if (error) {
    throw new Error(`로그인 정보를 확인하지 못했습니다: ${error.message}`);
  }
  if (!data.session) {
    throw new ApiError(401, {
      error: { code: "unauthorized", message: "로그인이 필요합니다." },
    });
  }
  return data.session;
}

function retryAfterMilliseconds(response: Response): number | null {
  const value = response.headers.get("retry-after")?.trim();
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1_000;
  const at = Date.parse(value);
  return Number.isFinite(at) ? Math.max(0, at - Date.now()) : null;
}

type ResponseDecoder<T> = (value: unknown, status: number) => T;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function invalidTaskResponse(status: number, reason: string): never {
  throw new ApiInvalidResponseError(status, new TypeError(reason));
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function isIntegerAtLeast(value: unknown, minimum: number): value is number {
  return Number.isSafeInteger(value) && Number(value) >= minimum;
}

function isIntegerInRange(
  value: unknown,
  minimum: number,
  maximum: number,
): value is number {
  return (
    Number.isSafeInteger(value)
    && Number(value) >= minimum
    && Number(value) <= maximum
  );
}

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isoDatePattern = /^\d{4}-\d{2}-\d{2}$/;
const scheduleInputModes = new Set<ScheduleInputMode>(["end_time", "duration"]);
const repeatFrequencies = new Set<RepeatFrequency>([
  "none",
  "daily",
  "weekly",
  "monthly",
  "yearly",
]);
const repeatEndTypes = new Set<RepeatEndType>(["never", "date", "count"]);

function decodeTask(value: unknown, status: number): Task {
  if (!isObject(value)) invalidTaskResponse(status, "task must be an object");
  if (typeof value.id !== "string" || !uuidPattern.test(value.id)) {
    invalidTaskResponse(status, "task.id must be a UUID");
  }
  if (
    value.project_id !== null
    && (typeof value.project_id !== "string" || !uuidPattern.test(value.project_id))
  ) {
    invalidTaskResponse(status, "task.project_id must be a UUID or null");
  }
  if (typeof value.title !== "string") {
    invalidTaskResponse(status, "task.title must be a string");
  }
  if (typeof value.notes !== "string") {
    invalidTaskResponse(status, "task.notes must be a string");
  }
  if (!isIntegerInRange(value.estimate_minutes, 0, 10_080)) {
    invalidTaskResponse(
      status,
      "task.estimate_minutes must be a non-negative integer",
    );
  }
  if (!isIntegerInRange(value.priority, 0, 4)) {
    invalidTaskResponse(status, "task.priority must be between 0 and 4");
  }
  if (!isNullableString(value.due_at)) {
    invalidTaskResponse(status, "task.due_at must be a string or null");
  }
  if (
    value.scheduled_date !== null
    && (
      typeof value.scheduled_date !== "string"
      || !isoDatePattern.test(value.scheduled_date)
    )
  ) {
    invalidTaskResponse(status, "task.scheduled_date must be an ISO date or null");
  }
  if (!isNullableString(value.start_time) || !isNullableString(value.end_time)) {
    invalidTaskResponse(status, "task start/end times must be strings or null");
  }
  if (
    typeof value.schedule_input_mode !== "string"
    || !scheduleInputModes.has(value.schedule_input_mode as ScheduleInputMode)
  ) {
    invalidTaskResponse(status, "task.schedule_input_mode is invalid");
  }
  if (
    value.duration_minutes !== null
    && !isIntegerInRange(value.duration_minutes, 1, 1_440)
  ) {
    invalidTaskResponse(status, "task.duration_minutes must be positive or null");
  }
  if (typeof value.reminder_enabled !== "boolean") {
    invalidTaskResponse(status, "task.reminder_enabled must be boolean");
  }
  if (
    value.reminder_offset_minutes !== null
    && !isIntegerInRange(value.reminder_offset_minutes, 0, 525_600)
  ) {
    invalidTaskResponse(
      status,
      "task.reminder_offset_minutes must be non-negative or null",
    );
  }
  if (
    typeof value.repeat_frequency !== "string"
    || !repeatFrequencies.has(value.repeat_frequency as RepeatFrequency)
  ) {
    invalidTaskResponse(status, "task.repeat_frequency is invalid");
  }
  if (!isIntegerInRange(value.repeat_interval, 1, 365)) {
    invalidTaskResponse(status, "task.repeat_interval must be between 1 and 365");
  }
  if (
    typeof value.repeat_end_type !== "string"
    || !repeatEndTypes.has(value.repeat_end_type as RepeatEndType)
  ) {
    invalidTaskResponse(status, "task.repeat_end_type is invalid");
  }
  if (
    value.repeat_end_date !== null
    && (
      typeof value.repeat_end_date !== "string"
      || !isoDatePattern.test(value.repeat_end_date)
    )
  ) {
    invalidTaskResponse(status, "task.repeat_end_date must be an ISO date or null");
  }
  if (
    value.repeat_end_count !== null
    && !isIntegerInRange(value.repeat_end_count, 1, 10_000)
  ) {
    invalidTaskResponse(status, "task.repeat_end_count must be positive or null");
  }
  if (
    value.recurrence_series_id !== null
    && (
      typeof value.recurrence_series_id !== "string"
      || !uuidPattern.test(value.recurrence_series_id)
    )
  ) {
    invalidTaskResponse(
      status,
      "task.recurrence_series_id must be a UUID or null",
    );
  }
  if (!isIntegerAtLeast(value.recurrence_sequence, 1)) {
    invalidTaskResponse(
      status,
      "task.recurrence_sequence must be a positive integer",
    );
  }
  if (
    value.recurrence_anchor_date !== null
    && (
      typeof value.recurrence_anchor_date !== "string"
      || !isoDatePattern.test(value.recurrence_anchor_date)
    )
  ) {
    invalidTaskResponse(
      status,
      "task.recurrence_anchor_date must be an ISO date or null",
    );
  }
  if (
    value.next_occurrence_id !== null
    && (
      typeof value.next_occurrence_id !== "string"
      || !uuidPattern.test(value.next_occurrence_id)
    )
  ) {
    invalidTaskResponse(
      status,
      "task.next_occurrence_id must be a UUID or null",
    );
  }
  if (!isNullableString(value.completed_at)) {
    invalidTaskResponse(status, "task.completed_at must be a string or null");
  }
  if (!isIntegerAtLeast(value.tracked_seconds, 0)) {
    invalidTaskResponse(status, "task.tracked_seconds must be non-negative");
  }
  if (!isIntegerAtLeast(value.version, 1)) {
    invalidTaskResponse(status, "task.version must be a positive integer");
  }
  if (
    typeof value.updated_at !== "string"
    || !Number.isFinite(Date.parse(value.updated_at))
  ) {
    invalidTaskResponse(status, "task.updated_at must be an ISO timestamp");
  }
  return value as unknown as Task;
}

function decodeTaskPage(value: unknown, status: number): TaskPage {
  if (!isObject(value)) invalidTaskResponse(status, "task page must be an object");
  if (!Array.isArray(value.tasks)) {
    invalidTaskResponse(status, "task page tasks must be an array");
  }
  if (typeof value.has_more !== "boolean") {
    invalidTaskResponse(status, "task page has_more must be boolean");
  }
  if (
    value.next_offset !== null
    && !isIntegerAtLeast(value.next_offset, 0)
  ) {
    invalidTaskResponse(status, "task page next_offset must be non-negative or null");
  }
  if (
    value.next_cursor !== undefined
    && value.next_cursor !== null
    && (
      typeof value.next_cursor !== "string"
      || !taskCursorPattern.test(value.next_cursor)
    )
  ) {
    invalidTaskResponse(
      status,
      "task page next_cursor must be an opaque base64url cursor or null",
    );
  }
  return {
    tasks: value.tasks.map((task) => decodeTask(task, status)),
    has_more: value.has_more,
    next_offset: value.next_offset,
    ...(value.next_cursor === undefined
      ? {}
      : { next_cursor: value.next_cursor }),
  } as TaskPage;
}

function decodeTaskDay(
  value: unknown,
  status: number,
): { date: string; tasks: Task[] } {
  if (!isObject(value)) invalidTaskResponse(status, "task day must be an object");
  if (typeof value.date !== "string" || !isoDatePattern.test(value.date)) {
    invalidTaskResponse(status, "task day date must be an ISO date");
  }
  if (!Array.isArray(value.tasks)) {
    invalidTaskResponse(status, "task day tasks must be an array");
  }
  return {
    date: value.date,
    tasks: value.tasks.map((task) => decodeTask(task, status)),
  };
}

async function parseResponse<T>(
  response: Response,
  decoder?: ResponseDecoder<T>,
): Promise<T> {
  const text = await response.text();
  let body: unknown;
  try {
    body = text ? JSON.parse(text) as unknown : undefined;
  } catch (error) {
    if (response.ok) {
      throw new ApiInvalidResponseError(response.status, error);
    }
    body = {
      error: { message: "서버 응답을 읽을 수 없습니다." },
    } satisfies ApiErrorBody;
  }

  if (!response.ok) {
    if (response.status === 429) {
      throw new ApiRateLimitError(
        response.status,
        isObject(body) ? body : {},
        retryAfterMilliseconds(response),
      );
    }
    if (response.status >= 500) {
      throw new ApiServerError(
        response.status,
        isObject(body) ? body : {},
      );
    }
    throw new ApiError(response.status, isObject(body) ? body : {});
  }
  if (body === undefined && response.status !== 204 && response.status !== 205) {
    throw new ApiInvalidResponseError(response.status);
  }
  if (!decoder) return body as T;
  try {
    return decoder(body, response.status);
  } catch (error) {
    if (error instanceof ApiInvalidResponseError) throw error;
    throw new ApiInvalidResponseError(response.status, error);
  }
}

interface RequestScope {
  readonly signal: AbortSignal;
  readonly timeoutMs: number;
  readonly didTimeout: () => boolean;
  dispose(): void;
}

function deadlineMilliseconds(options: ApiRequestOptions): number {
  const relative = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  if (!Number.isFinite(relative) || relative < 0) {
    throw new RangeError("timeoutMs must be a finite non-negative number");
  }
  if (options.deadline === undefined) return relative;
  const absolute = options.deadline instanceof Date
    ? options.deadline.getTime()
    : options.deadline;
  if (!Number.isFinite(absolute)) {
    throw new RangeError("deadline must be a valid Date or epoch milliseconds");
  }
  return Math.min(relative, Math.max(0, absolute - Date.now()));
}

function createRequestScope(
  initSignal: AbortSignal | null | undefined,
  options: ApiRequestOptions,
): RequestScope {
  const controller = new AbortController();
  const timeoutMs = deadlineMilliseconds(options);
  const externalSignals = [initSignal, options.signal]
    .filter((signal): signal is AbortSignal => signal !== null && signal !== undefined);
  const listeners: Array<() => void> = [];
  let timedOut = false;

  for (const signal of externalSignals) {
    const abort = () => controller.abort(signal.reason);
    if (signal.aborted) {
      abort();
      break;
    }
    signal.addEventListener("abort", abort, { once: true });
    listeners.push(() => signal.removeEventListener("abort", abort));
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException("Request timed out", "TimeoutError"));
  }, Math.min(timeoutMs, 2_147_483_647));

  return {
    signal: controller.signal,
    timeoutMs,
    didTimeout: () => timedOut,
    dispose() {
      clearTimeout(timer);
      for (const remove of listeners) remove();
    },
  };
}

function requestFailure(error: unknown, scope: RequestScope): Error {
  if (error instanceof ApiError || error instanceof ApiInvalidResponseError) {
    return error;
  }
  if (scope.didTimeout()) return new ApiTimeoutError(scope.timeoutMs, error);
  if (
    scope.signal.aborted
    || (error instanceof DOMException && error.name === "AbortError")
  ) {
    return new ApiRequestAbortedError(error);
  }
  const origin =
    typeof window === "undefined" ? undefined : window.location.origin;
  return new ApiConnectionError(origin, error);
}

function ensureRequestActive(scope: RequestScope): void {
  if (!scope.signal.aborted) return;
  throw requestFailure(scope.signal.reason, scope);
}

async function send(
  path: string,
  session: Session,
  init: RequestInit,
  scope: RequestScope,
): Promise<Response> {
  const method = (init.method ?? "GET").toUpperCase();
  const headers = new Headers(init.headers);
  headers.set("accept", "application/json");
  headers.set("apikey", supabasePublishableKey);
  headers.set("authorization", `Bearer ${session.access_token}`);
  if (init.body !== undefined && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }

  ensureRequestActive(scope);
  return fetch(`${apiBase}${path}`, {
    ...init,
    method,
    headers,
    signal: scope.signal,
  });
}

let refreshInFlight: Promise<Session | null> | null = null;
let lastReplacement:
  | { rejectedAccessToken: string; session: Session }
  | null = null;

async function sessionAfterUnauthorized(rejected: Session): Promise<Session | null> {
  if (lastReplacement?.rejectedAccessToken === rejected.access_token) {
    return lastReplacement.session;
  }
  if (refreshInFlight) return refreshInFlight;

  const rejectedAccessToken = rejected.access_token;
  refreshInFlight = (async () => {
    const refreshed = await getSupabaseClient().auth.refreshSession();
    if (refreshed.error || !refreshed.data.session) return null;
    lastReplacement = {
      rejectedAccessToken,
      session: refreshed.data.session,
    };
    return refreshed.data.session;
  })();

  try {
    return await refreshInFlight;
  } finally {
    refreshInFlight = null;
  }
}

async function request<T>(
  path: string,
  init: RequestInit = {},
  options: ApiRequestOptions = {},
  decoder?: ResponseDecoder<T>,
): Promise<T> {
  const scope = createRequestScope(init.signal, options);
  const requestInit = { ...init, signal: undefined };
  try {
    ensureRequestActive(scope);
    let session = await currentSession();
    ensureRequestActive(scope);
    let response = await send(path, session, requestInit, scope);

    if (response.status === 401) {
      const replacement = await sessionAfterUnauthorized(session);
      ensureRequestActive(scope);
      if (replacement) {
        session = replacement;
        response = await send(path, session, requestInit, scope);
      }
    }

    return await parseResponse<T>(response, decoder);
  } catch (error) {
    throw requestFailure(error, scope);
  } finally {
    scope.dispose();
  }
}

async function profile(options: ApiRequestOptions = {}): Promise<{ user: User }> {
  return request<{ user: User }>("/auth/me", {}, options);
}

function authError(prefix: string, message: string): Error {
  return new Error(`${prefix}: ${message}`);
}

async function profileAfterLogin(
  options: ApiRequestOptions = {},
): Promise<{ user: User }> {
  try {
    return await profile(options);
  } catch (profileError) {
    if (profileError instanceof ApiConnectionError) {
      throw new Error(`로그인은 완료됐지만 ${profileError.message}`, {
        cause: profileError,
      });
    }
    throw profileError;
  }
}

function idempotentRequest(
  keyOrOptions: string | IdempotentRequestOptions | undefined,
  fallbackOptions: ApiRequestOptions = {},
): { key: string; options: ApiRequestOptions } {
  if (typeof keyOrOptions === "string") {
    return { key: keyOrOptions, options: fallbackOptions };
  }
  return {
    key: keyOrOptions?.idempotencyKey ?? newIdempotencyKey(),
    options: keyOrOptions ?? fallbackOptions,
  };
}

function taskMutationBody(
  data: TaskPatch,
  options: TaskMutationOptions,
): TaskPatch {
  if (
    data.base_version !== undefined
    && options.baseVersion !== undefined
    && data.base_version !== options.baseVersion
  ) {
    throw new RangeError("base_version and baseVersion must match");
  }
  const baseVersion = data.base_version ?? options.baseVersion;
  return baseVersion === undefined
    ? data
    : { ...data, base_version: baseVersion };
}

function mutationHeaders(options: IdempotentRequestOptions): HeadersInit {
  return {
    "idempotency-key": options.idempotencyKey ?? newIdempotencyKey(),
  };
}

export const api = {
  me: profile,
  async login(
    email: string,
    password: string,
    options: ApiRequestOptions = {},
  ) {
    const { data, error } = await getSupabaseClient().auth.signInWithPassword({
      email,
      password,
    });
    if (error) throw authError("로그인하지 못했습니다", error.message);
    if (!data.session) {
      throw new Error("로그인 세션을 만들지 못했습니다. 다시 시도해 주세요.");
    }
    return profileAfterLogin(options);
  },
  async loginWithGoogleIdToken(
    token: string,
    nonce: string,
    options: ApiRequestOptions = {},
  ) {
    const { data, error } = await getSupabaseClient().auth.signInWithIdToken({
      provider: "google",
      token,
      nonce,
    });
    if (error) {
      throw authError("Google로 로그인하지 못했습니다", error.message);
    }
    if (!data.session) {
      throw new Error(
        "Google 로그인 세션을 만들지 못했습니다. 다시 시도해 주세요.",
      );
    }
    return profileAfterLogin(options);
  },
  async loginWithGoogle() {
    const { data, error } = await getSupabaseClient().auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: window.location.origin },
    });
    if (error) {
      throw authError("Google로 로그인하지 못했습니다", error.message);
    }
    return data;
  },
  async register(
    email: string,
    password: string,
    timezone: string,
    options: ApiRequestOptions = {},
  ) {
    const { data, error } = await getSupabaseClient().auth.signUp({
      email,
      password,
      options: { data: { timezone } },
    });
    if (error) throw authError("계정을 만들지 못했습니다", error.message);
    if (!data.session) {
      throw new Error(
        "계정이 생성되었습니다. 받은 편지함의 확인 링크를 누른 뒤 로그인해 주세요.",
      );
    }
    return profile(options);
  },
  updateMe: (timezone: string, options: ApiRequestOptions = {}) =>
    request<{ user: User }>("/auth/me", {
      method: "PATCH",
      body: JSON.stringify({ timezone }),
    }, options),
  async logout() {
    const { error } = await getSupabaseClient().auth.signOut();
    if (error) throw authError("로그아웃하지 못했습니다", error.message);
    lastReplacement = null;
  },

  projects: (options: ApiRequestOptions = {}) =>
    request<{ projects: Project[] }>("/projects", {}, options),
  createProject: (
    name: string,
    color: string | null = null,
    keyOrOptions: string | IdempotentRequestOptions = newIdempotencyKey(),
    requestOptions: ApiRequestOptions = {},
  ) => {
    const write = idempotentRequest(keyOrOptions, requestOptions);
    return request<Project>("/projects", {
      method: "POST",
      headers: { "idempotency-key": write.key },
      body: JSON.stringify({ name, color }),
    }, write.options);
  },
  updateProject: (
    id: string,
    data: Pick<Project, "name" | "color">,
    options: IdempotentRequestOptions = {},
  ) =>
    request<Project>(`/projects/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: mutationHeaders(options),
      body: JSON.stringify(data),
    }, options),
  deleteProject: (id: string, options: IdempotentRequestOptions = {}) =>
    request<void>(`/projects/${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: mutationHeaders(options),
    }, options),

  tasks: (
    filters: TaskFilters | string = {},
    options: ApiRequestOptions = {},
  ) =>
    request<TaskPage>(`/tasks${taskQuery(filters)}`, {}, options, decodeTaskPage),
  async allTasks(
    filters: TaskFilters = {},
    options: ApiRequestOptions = {},
  ): Promise<TaskPage> {
    const pageSize = Math.min(100, Math.max(1, filters.limit ?? 100));
    let offset = Math.max(0, filters.offset ?? 0);
    let cursor: string | null = filters.cursor ?? null;
    let useOffset = cursor === null && filters.offset !== undefined;
    const tasksById = new Map<string, Task>();
    const seenCursors = new Set<string>(
      cursor === null ? [] : [cursor],
    );
    const traversalDeadline = options.deadline
      ?? Date.now() + (options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS);
    const pageOptions = { ...options, deadline: traversalDeadline };

    for (;;) {
      const pageFilters: TaskFilters = {
        ...filters,
        limit: pageSize,
      };
      if (cursor !== null) {
        pageFilters.cursor = cursor;
        delete pageFilters.offset;
      } else if (useOffset) {
        pageFilters.offset = offset;
        delete pageFilters.cursor;
      } else {
        delete pageFilters.cursor;
        delete pageFilters.offset;
      }
      const page = await request<TaskPage>(
        `/tasks${taskQuery(pageFilters)}`,
        {},
        pageOptions,
        decodeTaskPage,
      );
      for (const task of page.tasks) {
        const existing = tasksById.get(task.id);
        if (!existing || existing.version <= task.version) {
          tasksById.set(task.id, task);
        }
      }

      const hasMore = page.has_more ?? page.tasks.length === pageSize;
      if (!hasMore) break;
      if (page.next_cursor) {
        if (seenCursors.has(page.next_cursor)) {
          throw new ApiInvalidResponseError(
            200,
            new Error("task cursor pagination did not advance"),
          );
        }
        seenCursors.add(page.next_cursor);
        cursor = page.next_cursor;
        useOffset = false;
        continue;
      }
      const nextOffset = page.next_offset ?? offset + page.tasks.length;
      if (nextOffset <= offset || page.tasks.length === 0) {
        throw new ApiInvalidResponseError(
          200,
          new Error("task pagination did not advance"),
        );
      }
      offset = nextOffset;
      useOffset = true;
    }

    return {
      // Array#sort is stable, so the immutable created_at/id traversal remains
      // the tie-breaker after restoring the product's visible grouping order.
      tasks: [...tasksById.values()].sort(compareProductTaskOrder),
      has_more: false,
      next_cursor: null,
      next_offset: null,
    };
  },
  async tasksForDate(
    date: string,
    timezone = "UTC",
    options: ApiRequestOptions = {},
  ) {
    try {
      return await request<{ date: string; tasks: Task[] }>(
        `/tasks/day?date=${encodeURIComponent(date)}`,
        {},
        options,
        decodeTaskDay,
      );
    } catch (error) {
      if (!isLegacyTasksForDateRoutingError(error)) throw error;
      return legacyTasksForDate(date, timezone, options);
    }
  },
  task: (id: string, options: ApiRequestOptions = {}) =>
    request<Task>(`/tasks/${encodeURIComponent(id)}`, {}, options, decodeTask),
  createTask: (
    data: TaskInput,
    keyOrOptions: string | IdempotentRequestOptions = newIdempotencyKey(),
    requestOptions: ApiRequestOptions = {},
  ) => {
    const write = idempotentRequest(keyOrOptions, requestOptions);
    return request<Task>("/tasks", {
      method: "POST",
      headers: { "idempotency-key": write.key },
      body: JSON.stringify(data),
    }, write.options, decodeTask);
  },
  updateTask: (
    id: string,
    data: TaskPatch,
    options: TaskMutationOptions = {},
  ) =>
    request<Task>(`/tasks/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: mutationHeaders(options),
      body: JSON.stringify(taskMutationBody(data, options)),
    }, options, decodeTask),
  deleteTask: (id: string, options: TaskMutationOptions = {}) => {
    const query = options.baseVersion === undefined
      ? ""
      : `?base_version=${encodeURIComponent(options.baseVersion)}`;
    return request<void>(`/tasks/${encodeURIComponent(id)}${query}`, {
      method: "DELETE",
      headers: mutationHeaders(options),
    }, options);
  },
  complete: (
    id: string,
    completed: boolean,
    options: TaskMutationOptions = {},
  ) =>
    request<Task>(`/tasks/${encodeURIComponent(id)}/completion`, {
      method: "POST",
      headers: mutationHeaders(options),
      body: JSON.stringify({
        completed,
        ...(options.baseVersion === undefined
          ? {}
          : { base_version: options.baseVersion }),
      }),
    }, options, decodeTask),

  timer: (options: ApiRequestOptions = {}) =>
    request<TimerSnapshot>("/timers/current", {}, options),
  timerAction: (
    action: "start" | "pause" | "resume" | "stop",
    taskId?: string,
    keyOrOptions: string | IdempotentRequestOptions = newIdempotencyKey(),
    requestOptions: ApiRequestOptions = {},
  ) => {
    const write = idempotentRequest(keyOrOptions, requestOptions);
    return request<TimerSnapshot>(`/timers/${action}`, {
      method: "POST",
      headers: { "idempotency-key": write.key },
      body: JSON.stringify(taskId ? { task_id: taskId } : {}),
    }, write.options);
  },

  daily: (date?: string, options: ApiRequestOptions = {}) =>
    request<Report>(
      `/reports/daily${date ? `?date=${encodeURIComponent(date)}` : ""}`,
      {},
      options,
    ),
  weekly: (weekStart?: string, options: ApiRequestOptions = {}) =>
    request<Report>(
      `/reports/weekly${weekStart ? `?week_start=${encodeURIComponent(weekStart)}` : ""}`,
      {},
      options,
    ),
  taskActivity: (
    period: ReportPeriod,
    anchor?: string,
    options: ApiRequestOptions = {},
  ) => {
    const query = new URLSearchParams({ period });
    if (anchor) query.set("anchor", anchor);
    return request<TaskActivityReport>(
      `/reports/tasks?${query.toString()}`,
      {},
      options,
    );
  },
};
