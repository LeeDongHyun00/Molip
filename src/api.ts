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
  completed_at: string | null;
  tracked_seconds: number;
}

export interface TaskInput {
  project_id?: string | null;
  title: string;
  notes?: string;
  estimate_minutes?: number;
  priority?: number;
  due_at?: string | null;
  scheduled_date?: string | null;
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

interface ApiErrorBody {
  error?: {
    code?: string;
    message?: string;
    details?: unknown;
  };
  csrf_token?: string;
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

const base = (import.meta.env.VITE_API_URL ?? "").replace(/\/$/, "");
let csrfToken = "";

function isUnsafeMethod(method: string): boolean {
  return !["GET", "HEAD", "OPTIONS"].includes(method.toUpperCase());
}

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

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method ?? "GET").toUpperCase();
  const headers = new Headers(init.headers);
  headers.set("accept", "application/json");
  if (init.body !== undefined && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  if (csrfToken && isUnsafeMethod(method)) headers.set("x-csrf-token", csrfToken);

  const response = await fetch(`${base}/api/v1${path}`, {
    ...init,
    method,
    credentials: "include",
    headers,
  });

  const text = await response.text();
  let body: ApiErrorBody & T;
  try {
    body = (text ? JSON.parse(text) : undefined) as ApiErrorBody & T;
  } catch {
    body = { error: { message: "서버 응답을 읽을 수 없습니다." } } as ApiErrorBody & T;
  }

  const nextCsrf = response.headers.get("x-csrf-token") ?? body?.csrf_token;
  if (nextCsrf) csrfToken = nextCsrf;
  if (!response.ok) throw new ApiError(response.status, body ?? {});
  return body as T;
}

export const api = {
  me: () => request<{ user: User; csrf_token?: string }>("/auth/me"),
  login: (email: string, password: string) =>
    request<{ user: User; csrf_token?: string }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),
  register: (email: string, password: string, timezone: string) =>
    request<{ user: User; csrf_token?: string }>("/auth/register", {
      method: "POST",
      body: JSON.stringify({ email, password, timezone }),
    }),
  updateMe: (timezone: string) =>
    request<{ user: User; csrf_token?: string }>("/auth/me", {
      method: "PATCH",
      body: JSON.stringify({ timezone }),
    }),
  async logout() {
    await request<void>("/auth/logout", { method: "POST", body: JSON.stringify({}) });
    csrfToken = "";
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
  timerAction: (action: "start" | "pause" | "resume" | "stop", taskId?: string) =>
    request<TimerSnapshot>(`/timers/${action}`, {
      method: "POST",
      headers: { "idempotency-key": newIdempotencyKey() },
      body: JSON.stringify(taskId ? { task_id: taskId } : {}),
    }),

  daily: () => request<Report>("/reports/daily"),
  weekly: () => request<Report>("/reports/weekly"),
};
