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
  completed_at: string | null;
  tracked_seconds: number;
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
}

export interface TaskFilters {
  today?: boolean;
  q?: string;
  completed?: boolean;
  project_id?: string;
  priority?: number;
  due_after?: string;
  due_before?: string;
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

export class ApiError extends Error {
  readonly status: number;
  readonly code: string | undefined;
  readonly details: unknown;

  constructor(status: number, body: ApiErrorBody) {
    super(body.error?.message ?? `요청에 실패했습니다. (${status})`);
    this.name = "ApiError";
    this.status = status;
    this.code = body.error?.code;
    this.details = body.error?.details;
  }
}

export class ApiConnectionError extends Error {
  readonly origin: string | undefined;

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

const apiBase = `${supabaseUrl}/functions/v1/api/api/v1`;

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
  const value = query.toString();
  return value ? `?${value}` : "";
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
): Promise<{ date: string; tasks: Task[] }> {
  const tasks: Task[] = [];
  const pageSize = 100;

  for (let offset = 0; ; offset += pageSize) {
    const response = await request<{ tasks: Task[] }>(
      `/tasks?limit=${pageSize}&offset=${offset}`,
    );
    tasks.push(...response.tasks);
    if (response.tasks.length < pageSize) break;
  }

  return {
    date,
    tasks: tasks.filter((task) =>
      task.scheduled_date === date
      || (
        task.scheduled_date === null
        && task.due_at !== null
        && isoDateInTimeZone(task.due_at, timezone) === date
      )
    ),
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

async function parseResponse<T>(response: Response): Promise<T> {
  const text = await response.text();
  let body: ApiErrorBody & T;
  try {
    body = (text ? JSON.parse(text) : undefined) as ApiErrorBody & T;
  } catch {
    body = {
      error: { message: "서버 응답을 읽을 수 없습니다." },
    } as ApiErrorBody & T;
  }

  if (!response.ok) throw new ApiError(response.status, body ?? {});
  return body as T;
}

async function send(
  path: string,
  session: Session,
  init: RequestInit,
): Promise<Response> {
  const method = (init.method ?? "GET").toUpperCase();
  const headers = new Headers(init.headers);
  headers.set("accept", "application/json");
  headers.set("apikey", supabasePublishableKey);
  headers.set("authorization", `Bearer ${session.access_token}`);
  if (init.body !== undefined && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }

  try {
    return await fetch(`${apiBase}${path}`, {
      ...init,
      method,
      headers,
    });
  } catch (error) {
    const origin =
      typeof window === "undefined" ? undefined : window.location.origin;
    throw new ApiConnectionError(origin, error);
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let session = await currentSession();
  let response = await send(path, session, init);

  if (response.status === 401) {
    const refreshed = await getSupabaseClient().auth.refreshSession();
    if (!refreshed.error && refreshed.data.session) {
      session = refreshed.data.session;
      response = await send(path, session, init);
    }
  }

  return parseResponse<T>(response);
}

async function profile(): Promise<{ user: User }> {
  return request<{ user: User }>("/auth/me");
}

function authError(prefix: string, message: string): Error {
  return new Error(`${prefix}: ${message}`);
}

async function profileAfterLogin(): Promise<{ user: User }> {
  try {
    return await profile();
  } catch (profileError) {
    if (profileError instanceof ApiConnectionError) {
      throw new Error(`로그인은 완료됐지만 ${profileError.message}`, {
        cause: profileError,
      });
    }
    throw profileError;
  }
}

export const api = {
  me: profile,
  async login(email: string, password: string) {
    const { data, error } = await getSupabaseClient().auth.signInWithPassword({
      email,
      password,
    });
    if (error) throw authError("로그인하지 못했습니다", error.message);
    if (!data.session) {
      throw new Error("로그인 세션을 만들지 못했습니다. 다시 시도해 주세요.");
    }
    return profileAfterLogin();
  },
  async loginWithGoogleIdToken(token: string, nonce: string) {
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
    return profileAfterLogin();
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
  async register(email: string, password: string, timezone: string) {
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
    return profile();
  },
  updateMe: (timezone: string) =>
    request<{ user: User }>("/auth/me", {
      method: "PATCH",
      body: JSON.stringify({ timezone }),
    }),
  async logout() {
    const { error } = await getSupabaseClient().auth.signOut();
    if (error) throw authError("로그아웃하지 못했습니다", error.message);
  },

  projects: () => request<{ projects: Project[] }>("/projects"),
  createProject: (
    name: string,
    color: string | null = null,
    idempotencyKey: string = newIdempotencyKey(),
  ) =>
    request<Project>("/projects", {
      method: "POST",
      headers: { "idempotency-key": idempotencyKey },
      body: JSON.stringify({ name, color }),
    }),
  updateProject: (id: string, data: Pick<Project, "name" | "color">) =>
    request<Project>(`/projects/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    }),
  deleteProject: (id: string) =>
    request<void>(`/projects/${encodeURIComponent(id)}`, { method: "DELETE" }),

  tasks: (filters: TaskFilters | string = {}) =>
    request<{ tasks: Task[] }>(`/tasks${taskQuery(filters)}`),
  async tasksForDate(date: string, timezone = "UTC") {
    try {
      return await request<{ date: string; tasks: Task[] }>(
        `/tasks/day?date=${encodeURIComponent(date)}`,
      );
    } catch (error) {
      if (!isLegacyTasksForDateRoutingError(error)) throw error;
      return legacyTasksForDate(date, timezone);
    }
  },
  task: (id: string) => request<Task>(`/tasks/${encodeURIComponent(id)}`),
  createTask: (data: TaskInput, idempotencyKey: string = newIdempotencyKey()) =>
    request<Task>("/tasks", {
      method: "POST",
      headers: { "idempotency-key": idempotencyKey },
      body: JSON.stringify(data),
    }),
  updateTask: (id: string, data: Partial<TaskInput>) =>
    request<Task>(`/tasks/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    }),
  deleteTask: (id: string) =>
    request<void>(`/tasks/${encodeURIComponent(id)}`, { method: "DELETE" }),
  complete: (id: string, completed: boolean) =>
    request<Task>(`/tasks/${encodeURIComponent(id)}/completion`, {
      method: "POST",
      body: JSON.stringify({ completed }),
    }),

  timer: () => request<TimerSnapshot>("/timers/current"),
  timerAction: (
    action: "start" | "pause" | "resume" | "stop",
    taskId?: string,
    idempotencyKey: string = newIdempotencyKey(),
  ) =>
    request<TimerSnapshot>(`/timers/${action}`, {
      method: "POST",
      headers: { "idempotency-key": idempotencyKey },
      body: JSON.stringify(taskId ? { task_id: taskId } : {}),
    }),

  daily: (date?: string) =>
    request<Report>(
      `/reports/daily${date ? `?date=${encodeURIComponent(date)}` : ""}`,
    ),
  weekly: (weekStart?: string) =>
    request<Report>(
      `/reports/weekly${weekStart ? `?week_start=${encodeURIComponent(weekStart)}` : ""}`,
    ),
  taskActivity: (period: ReportPeriod, anchor?: string) => {
    const query = new URLSearchParams({ period });
    if (anchor) query.set("anchor", anchor);
    return request<TaskActivityReport>(`/reports/tasks?${query.toString()}`);
  },
};
