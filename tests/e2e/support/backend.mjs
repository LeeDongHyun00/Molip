// Synthetic backend for the browser tests. Every request the app makes is
// answered from this file, so a run never reaches a hosted service and never
// uses a real account. Response shapes follow the decoders in src/api.ts.

import { readFileSync } from "node:fs";

// A reserved TLD: even a request that slipped past the interception below
// could not resolve to a real host.
export const SUPABASE_URL = "https://molip-e2e.supabase.invalid";
export const PUBLISHABLE_KEY = "browser-test-publishable-key";
// src/supabase.ts derives this key from the first label of the Supabase host.
export const SESSION_STORAGE_KEY = "sb-molip-e2e-auth-token-molip-v2";

export const TIME_ZONE = "Asia/Seoul";
// A Monday morning in the account time zone. Tests pin the page clock here so
// dates, overdue states and the month calendar do not depend on when they run.
export const NOW = "2026-12-07T10:00:00+09:00";
export const TODAY = "2026-12-07";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const EMAIL = "tester@example.com";
const API_PREFIX = "/functions/v1/api/api/v1";
const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-expose-headers": "*",
};
// The keys PATCH and POST /tasks accept (TASK_MUTABLE_FIELDS on the server).
const TASK_FIELDS = [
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
];
const CLOCK_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const MINUTES_PER_DAY = 1_440;
// The code the server pairs with each status, so the app maps an injected
// failure to the same message a real one gets.
const ERROR_CODES = {
  400: "invalid_json",
  404: "not_found",
  409: "conflict",
  422: "validation_error",
  500: "internal_error",
};

export const PROJECT = {
  id: "33333333-3333-4333-8333-333333333333",
  name: "정보처리기사 실기",
  color: "#5b7cfa",
};

const STAGES = [
  { id: "44444444-4444-4444-8444-444444444401", title: "기출 유형 파악", start: -7, target: 3 },
  { id: "44444444-4444-4444-8444-444444444402", title: "단원별 집중 학습", start: 4, target: 21 },
  { id: "44444444-4444-4444-8444-444444444403", title: "모의고사와 오답 정리", start: 22, target: 35 },
];

export function shiftDate(isoDate, days) {
  const date = new Date(`${isoDate}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function taskId(sequence) {
  return `00000000-0000-4000-8000-${String(sequence).padStart(12, "0")}`;
}

/** A task as the API returns it; a date-only plan unless overridden. */
export function task(overrides = {}) {
  return {
    id: taskId(1),
    project_id: null,
    roadmap_stage_id: null,
    roadmap_position: null,
    title: "보고서 초안 쓰기",
    notes: "",
    estimate_minutes: 30,
    priority: 0,
    due_at: null,
    scheduled_date: TODAY,
    start_time: null,
    end_time: null,
    end_day_offset: 0,
    schedule_input_mode: "end_time",
    duration_minutes: null,
    reminder_enabled: false,
    reminder_offset_minutes: null,
    repeat_frequency: "none",
    repeat_interval: 1,
    repeat_end_type: "never",
    repeat_end_date: null,
    repeat_end_count: null,
    recurrence_series_id: null,
    recurrence_sequence: 1,
    recurrence_anchor_date: null,
    next_occurrence_id: null,
    completed_at: null,
    version: 1,
    updated_at: new Date(NOW).toISOString(),
    tracked_seconds: 0,
    ...overrides,
  };
}

/** Named so specs can point at the plan shape each scenario needs. */
export const TASKS = {
  // A clock window that ended before NOW, so the row renders as overdue.
  pastWindow: task({
    id: taskId(1),
    title: "SQL 기출 20문제 풀기",
    priority: 3,
    start_time: "09:00",
    end_time: "09:50",
    estimate_minutes: 50,
    project_id: PROJECT.id,
    roadmap_stage_id: STAGES[0].id,
    roadmap_position: 1,
  }),
  // The shape a roadmap import produces: a date and an estimate, no clock.
  dateOnly: task({
    id: taskId(2),
    title: "오답 노트 정리",
    priority: 2,
    estimate_minutes: 30,
    project_id: PROJECT.id,
    roadmap_stage_id: STAGES[0].id,
    roadmap_position: 2,
  }),
  evening: task({
    id: taskId(3),
    title: "주간 회고 쓰기",
    priority: 1,
    start_time: "21:00",
    end_time: "21:20",
    estimate_minutes: 20,
  }),
  budgetUsed: task({
    id: taskId(4),
    title: "영어 단어 30개 암기",
    estimate_minutes: 30,
    tracked_seconds: 1_800,
  }),
  noBudget: task({
    id: taskId(5),
    title: "장보기 목록 만들기",
    estimate_minutes: 0,
  }),
  tomorrow: task({
    id: taskId(6),
    title: "네트워크 단원 요약 읽기",
    priority: 2,
    estimate_minutes: 40,
    scheduled_date: shiftDate(TODAY, 1),
    project_id: PROJECT.id,
    roadmap_stage_id: STAGES[1].id,
    roadmap_position: 1,
  }),
  doneYesterday: task({
    id: taskId(7),
    title: "원서 접수 확인",
    estimate_minutes: 5,
    scheduled_date: shiftDate(TODAY, -1),
    completed_at: new Date(NOW).toISOString(),
    tracked_seconds: 420,
  }),
  // Finished an hour ago, so today's list also shows a completed row.
  doneToday: task({
    id: taskId(9),
    title: "시험 일정 달력에 옮기기",
    estimate_minutes: 10,
    completed_at: new Date(Date.parse(NOW) - 3_600_000).toISOString(),
    tracked_seconds: 540,
  }),
  later: task({
    id: taskId(8),
    title: "모의고사 1회",
    priority: 3,
    estimate_minutes: 150,
    scheduled_date: shiftDate(TODAY, 23),
    project_id: PROJECT.id,
    roadmap_stage_id: STAGES[2].id,
    roadmap_position: 1,
  }),
};

function profile(overrides = {}) {
  return {
    id: USER_ID,
    email: EMAIL,
    timezone: TIME_ZONE,
    locale: "ko",
    preferences_initialized: true,
    consent_required: false,
    consent_version: "2026-08-02",
    required_consent_version: "2026-08-02",
    consent_accepted_at: "2026-12-01T00:00:00.000Z",
    ...overrides,
  };
}

/** The legal version the build under test shows (currentLegalVersion). */
export const BUILD_LEGAL_VERSION =
  /export const currentLegalVersion = "(\d{4}-\d{2}-\d{2})";/.exec(
    readFileSync(new URL("../../../src/legal.ts", import.meta.url), "utf8"),
  )[1];

/**
 * World options for an account that owes a consent to `version`, the legal
 * version the server requires: the consent gate opens on sign-in.
 */
export function owingConsentTo(version) {
  return {
    profile: {
      consent_required: true,
      consent_version: null,
      consent_accepted_at: null,
      required_consent_version: version,
    },
  };
}

/** World options for an account with no projects, tasks or timer. */
export const EMPTY_ACCOUNT = { projects: [], tasks: [] };

/** A `weeklyReport` override for a week without any focus or completion. */
export const ZERO_WEEK = { total_seconds: 0, completed_tasks: 0, tasks: [] };

/**
 * A `planGeneration` override: the server AI on /import is available, with
 * today's quota unused and its consent not yet given.
 */
export const PLAN_GENERATION = {
  quota: { limit: 5, used: 0, remaining: 5, usage_date: TODAY },
  consent: { version: "2026-11-01", accepted: false },
};

/**
 * The VAPID public key GET /push/settings hands out: a synthetic P-256 point
 * (0x04 and 64 counting bytes) built here, so no key-shaped literal exists.
 */
export const VAPID_PUBLIC_KEY = Buffer.from([
  4,
  ...Array.from({ length: 64 }, (_, index) => index + 1),
]).toString("base64url");

/**
 * A `push` override: the server advertises Web Push reminders, and the
 * account shows task titles in them. Every push route but DELETE
 * /push/subscriptions/:id is 404 otherwise, as on a server whose
 * PUSH_REMINDERS_ENABLED is not true.
 *
 * `subscriptions` seeds stored rows as {endpoint, user_id?}; a row belongs to
 * the signed-in account unless `user_id` names another (OTHER_USER_ID).
 * `enabled: false` keeps the rows while the server has the feature off.
 */
export const PUSH_REMINDERS = { showTaskTitle: true };

/** The endpoint support/push.mjs's fake browser subscribes with. */
export const BROWSER_PUSH_ENDPOINT =
  "https://fcm.googleapis.com/fcm/send/browser-test-device";

/** An account other than the signed-in one, for rows it holds. */
export const OTHER_USER_ID = "22222222-2222-4222-8222-222222222222";

/**
 * A device that turned reminders on in an earlier visit: the server already
 * holds its subscription for the signed-in account, so the start-up refresh
 * (refresh_only) renews it.
 */
export const PUSH_REMINDERS_WITH_DEVICE = {
  ...PUSH_REMINDERS,
  subscriptions: [{ endpoint: BROWSER_PUSH_ENDPOINT }],
};

// The hosts api_upsert_push_subscription accepts (contract D of #37 stage 3).
const PUSH_HOSTS = [
  "fcm.googleapis.com",
  "web.push.apple.com",
  "updates.push.services.mozilla.com",
];
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function hasOnlyKeys(value, required, optional = []) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const keys = Object.keys(value);
  return required.every((key) => keys.includes(key))
    && keys.every((key) => required.includes(key) || optional.includes(key));
}

/** The checks PUT /push/subscriptions makes before the row is written. */
function invalidPushSubscription(input) {
  if (
    !hasOnlyKeys(input, ["endpoint", "keys"], ["expiration_time", "refresh_only"])
  ) {
    return "Only endpoint, keys, expiration_time and refresh_only are allowed";
  }
  // Absent means false; null or any other type is refused.
  if ("refresh_only" in input && typeof input.refresh_only !== "boolean") {
    return "refresh_only must be a boolean";
  }
  let endpoint;
  try {
    endpoint = new URL(input.endpoint);
  } catch {
    return "endpoint must be a URL";
  }
  if (
    endpoint.protocol !== "https:"
    || input.endpoint.length > 1_024
    || !(
      PUSH_HOSTS.includes(endpoint.hostname)
      || endpoint.hostname.endsWith(".notify.windows.com")
    )
  ) {
    return "endpoint is not an allowed push service";
  }
  if (
    !hasOnlyKeys(input.keys, ["p256dh", "auth"])
    || !/^[A-Za-z0-9_-]{87}$/.test(input.keys.p256dh)
    || !/^[A-Za-z0-9_-]{22}$/.test(input.keys.auth)
  ) {
    return "keys must hold a P-256 point and a 16-byte secret";
  }
  const expiration = input.expiration_time ?? null;
  if (expiration !== null && !isInteger(expiration, 0, Number.MAX_SAFE_INTEGER)) {
    return "expiration_time must be epoch milliseconds or null";
  }
  return null;
}

/**
 * The mutable state behind one test's backend. `requests` and `writes` are
 * what specs assert on; `unhandled` lists requests no route answered.
 * `overrides.weeklyReport` replaces fields of the weekly report's body.
 * `overrides.planGeneration` turns the server AI of /import on with that
 * status; it is off otherwise. `overrides.push` turns Web Push reminders on
 * (see PUSH_REMINDERS); `world.push.subscriptions` then lists the stored rows
 * ({id, user_id, endpoint, created_at, updated_at}), and a DELETE removes one.
 */
export function createWorld(overrides = {}) {
  const createdAt = new Date(NOW).toISOString();
  return {
    profile: profile(overrides.profile),
    projects: (
      overrides.projects
      ?? [PROJECT, { id: "33333333-3333-4333-8333-333333333334", name: "집안일", color: null }]
    ).map((entry) => ({ ...entry })),
    tasks: (overrides.tasks ?? Object.values(TASKS)).map((entry) => ({ ...entry })),
    weeklyReport: { ...overrides.weeklyReport },
    planGeneration: overrides.planGeneration ?? null,
    push: overrides.push
      ? {
        enabled: overrides.push.enabled ?? true,
        showTaskTitle: overrides.push.showTaskTitle ?? true,
        subscriptions: (overrides.push.subscriptions ?? []).map((entry, index) => ({
          id: pushSubscriptionId(index + 1),
          user_id: USER_ID,
          created_at: createdAt,
          updated_at: createdAt,
          ...entry,
        })),
        nextSubscriptionSequence: (overrides.push.subscriptions?.length ?? 0) + 1,
      }
      : null,
    // POST /tasks numbers new tasks above the fixtures' ids.
    nextTaskSequence: 100,
    failures: [],
    stages: STAGES.map((stage, index) => ({
      id: stage.id,
      project_id: PROJECT.id,
      title: stage.title,
      description: "",
      start_date: shiftDate(TODAY, stage.start),
      target_date: shiftDate(TODAY, stage.target),
      position: index + 1,
      version: 1,
      created_at: createdAt,
      updated_at: createdAt,
    })),
    timer: null,
    revision: 1,
    // The page clock starts at NOW and then runs in real time; the backend
    // keeps the same offset so server timestamps agree with the page.
    startedAt: Date.now(),
    requests: [],
    writes: [],
    unhandled: [],
    blocked: [],
  };
}

function now(world) {
  return new Date(Date.parse(NOW) + (Date.now() - world.startedAt));
}

/**
 * Makes the fake answer `method path` with `status` instead of its usual
 * response, the next `times` times (every time by default). `path` is the API
 * path without its prefix, such as `/tasks/<id>` or `/reports/weekly`. A
 * failed request changes nothing, like a write the server refused.
 */
export function failRequests(world, method, path, status, { times = Infinity } = {}) {
  world.failures.push({ method, path, status, remaining: times });
}

function errorResponse(status, message) {
  return [status, {
    error: { code: ERROR_CODES[status] ?? "internal_error", message },
  }];
}

function injectedFailure(world, method, apiPath) {
  const failure = world.failures.find((entry) =>
    entry.method === method && entry.path === apiPath && entry.remaining > 0
  );
  if (!failure) return null;
  failure.remaining -= 1;
  return errorResponse(failure.status, "Injected failure");
}

function dateInTimeZone(instant, timeZone) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(instant));
}

/**
 * One day's list as api_tasks_for_date builds it: an unfinished overnight
 * plan from the day before comes first, then the tasks planned that day and
 * the tasks due that day without a plan date.
 */
function tasksOnDay(world, date) {
  const carriedOver = world.tasks.filter((entry) =>
    !entry.completed_at
    && entry.end_day_offset === 1
    && entry.scheduled_date === shiftDate(date, -1)
  );
  const own = world.tasks.filter((entry) =>
    entry.scheduled_date === date
    || (
      entry.scheduled_date === null
      && entry.due_at !== null
      && dateInTimeZone(entry.due_at, world.profile.timezone) === date
    )
  );
  return [...carriedOver, ...own];
}

function isInteger(value, min, max) {
  return Number.isInteger(value) && value >= min && value <= max;
}

/** The checks the Edge function makes before a task write reaches SQL. */
function invalidTaskFields(fields) {
  const unknown = Object.keys(fields).find((key) => !TASK_FIELDS.includes(key));
  if (unknown) return `${unknown} is not allowed`;
  if (
    "estimate_minutes" in fields
    && !isInteger(fields.estimate_minutes, 0, 10_080)
  ) {
    return "estimate_minutes must be between 0 and 10080";
  }
  if (
    "duration_minutes" in fields
    && fields.duration_minutes !== null
    && !isInteger(fields.duration_minutes, 1, 1_439)
  ) {
    return "duration_minutes must be between 1 and 1439";
  }
  for (const key of ["start_time", "end_time"]) {
    if (
      key in fields
      && fields[key] !== null
      && !CLOCK_PATTERN.test(fields[key])
    ) {
      return `${key} must use HH:MM`;
    }
  }
  if ("end_day_offset" in fields && ![0, 1].includes(fields.end_day_offset)) {
    return "end_day_offset must be 0 or 1";
  }
  return null;
}

function clockMinutes(value) {
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
}

function clockText(minutes) {
  const value = minutes % MINUTES_PER_DAY;
  return [Math.floor(value / 60), value % 60]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
}

/**
 * Applies task fields the way api_update_task and the tasks trigger do: the
 * input mode follows the edited field, a duration derives the end, a clock
 * range infers its next-day offset, and a timed plan's estimate becomes its
 * length. Returns `{ error }` where the database would refuse the result.
 */
function withTaskFields(current, fields) {
  const mode = fields.schedule_input_mode
    ?? ("duration_minutes" in fields
      ? "duration"
      : "end_time" in fields ? "end_time" : current.schedule_input_mode);
  if (!["end_time", "duration"].includes(mode)) {
    return { error: "schedule_input_mode must be end_time or duration" };
  }
  const start = "start_time" in fields ? fields.start_time : current.start_time;
  let end = "end_time" in fields ? fields.end_time : current.end_time;
  // Fixtures may leave the generated duration column empty; the database
  // always holds the length of a range there.
  let duration = "duration_minutes" in fields
    ? fields.duration_minutes
    : current.duration_minutes ?? (
      current.start_time && current.end_time
        ? (
          clockMinutes(current.end_time)
          - clockMinutes(current.start_time)
          + MINUTES_PER_DAY
        ) % MINUTES_PER_DAY
        : null
    );
  let offset = 0;
  if (start === null) {
    // Without a start the server drops the end and the duration.
    end = null;
    duration = null;
  } else if (mode === "duration") {
    if (duration === null) {
      return { error: "duration_minutes is required in duration mode" };
    }
    const endMinutes = clockMinutes(start) + duration;
    end = clockText(endMinutes);
    offset = endMinutes >= MINUTES_PER_DAY ? 1 : 0;
  } else if (end === null) {
    return { error: "end_time is required in end_time mode" };
  } else if (end === start) {
    return { error: "start_time and end_time cannot be equal" };
  } else {
    offset = end < start ? 1 : 0;
    duration = clockMinutes(end) + offset * MINUTES_PER_DAY - clockMinutes(start);
  }
  if ("end_day_offset" in fields && fields.end_day_offset !== offset) {
    return { error: "end_day_offset does not match the time range" };
  }
  return {
    task: {
      ...current,
      ...fields,
      schedule_input_mode: mode,
      start_time: start,
      end_time: end,
      end_day_offset: offset,
      duration_minutes: duration,
      estimate_minutes: start === null
        ? fields.estimate_minutes ?? current.estimate_minutes
        : duration,
    },
  };
}

function authUser(world) {
  const at = now(world).toISOString();
  return {
    id: USER_ID,
    aud: "authenticated",
    role: "authenticated",
    email: EMAIL,
    app_metadata: { provider: "google", providers: ["google"] },
    user_metadata: {},
    identities: [],
    created_at: at,
    updated_at: at,
    last_sign_in_at: at,
  };
}

/**
 * An unsigned token with the claims the client reads. It is assembled at run
 * time and only this file's fake backend ever receives it.
 */
export function fakeSession(world) {
  const issuedAt = Math.floor(now(world).getTime() / 1_000);
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return {
    access_token: [
      encode({ alg: "none", typ: "JWT" }),
      encode({
        sub: USER_ID,
        session_id: "22222222-2222-4222-8222-222222222222",
        role: "authenticated",
        aud: "authenticated",
        email: EMAIL,
        iat: issuedAt,
        exp: issuedAt + 3_600,
      }),
      "unsigned",
    ].join("."),
    refresh_token: "browser-test-refresh-token",
    token_type: "bearer",
    expires_in: 3_600,
    expires_at: issuedAt + 3_600,
    user: authUser(world),
  };
}

function timerSnapshot(world) {
  const at = now(world);
  const timer = world.timer;
  const running = timer?.status === "running"
    ? Math.max(0, Math.round((at.getTime() - Date.parse(timer.segment_started_at)) / 1_000))
    : 0;
  return {
    timer,
    revision: world.revision,
    updated_at: at.toISOString(),
    server_now: at.toISOString(),
    elapsed_seconds: timer ? timer.accumulated_seconds + running : 0,
  };
}

function taskPage(tasks) {
  return { tasks, has_more: false, next_cursor: null, next_offset: null };
}

function roadmapSnapshot(world) {
  return {
    project: PROJECT,
    stages: world.stages,
    tasks: world.tasks.filter((entry) => entry.project_id === PROJECT.id),
  };
}

function taskReport(world, url) {
  const period = url.searchParams.get("period") ?? "month";
  const anchor = url.searchParams.get("anchor") ?? TODAY;
  const start = period === "month" ? `${anchor.slice(0, 8)}01` : anchor;
  const length = period === "month" ? 31 : period === "week" ? 7 : 1;
  const days = Array.from({ length }, (_, index) => {
    const total = (index * 7) % 5;
    const completed = Math.min(total, (index * 3) % 4);
    return {
      date: shiftDate(start, index),
      total_tasks: total,
      completed_tasks: completed,
      incomplete_tasks: total - completed,
    };
  });
  const sum = (key) => days.reduce((count, day) => count + day[key], 0);
  return {
    period,
    anchor,
    start_date: start,
    end_date_exclusive: shiftDate(start, length),
    timezone: world.profile.timezone,
    summary: {
      total_tasks: sum("total_tasks"),
      completed_tasks: sum("completed_tasks"),
      incomplete_tasks: sum("incomplete_tasks"),
    },
    days,
  };
}

function applyTimerAction(world, action, input) {
  const at = now(world).toISOString();
  world.revision += 1;
  if (action === "start") {
    world.timer = {
      id: "55555555-5555-4555-8555-555555555555",
      task_id: input.task_id,
      status: "running",
      started_at: at,
      segment_started_at: at,
      accumulated_seconds: 0,
    };
  } else if (action === "pause" && world.timer) {
    world.timer = {
      ...world.timer,
      status: "paused",
      accumulated_seconds: timerSnapshot(world).elapsed_seconds,
      segment_started_at: null,
    };
  } else if (action === "resume" && world.timer) {
    world.timer = { ...world.timer, status: "running", segment_started_at: at };
  } else if (action === "stop" && world.timer) {
    const tracked = world.tasks.find((entry) => entry.id === world.timer.task_id);
    if (tracked) tracked.tracked_seconds += timerSnapshot(world).elapsed_seconds;
    world.timer = null;
  }
}

function pushSubscriptionId(sequence) {
  return `66666666-6666-4666-8666-${String(sequence).padStart(12, "0")}`;
}

function pushSettings(world) {
  return {
    vapid_public_key: VAPID_PUBLIC_KEY,
    show_task_title: world.push.showTaskTitle,
  };
}

/**
 * The /push routes. DELETE /push/subscriptions/:id answers whether or not the
 * feature is on, so a device can always be removed; the others answer 404
 * not_found while it is off.
 */
function pushResponse(world, method, apiPath, input) {
  const subscriptionMatch = /^\/push\/subscriptions\/([^/]+)$/.exec(apiPath);
  if (subscriptionMatch && method === "DELETE") {
    if (!UUID_PATTERN.test(subscriptionMatch[1])) {
      return errorResponse(422, "subscription id must be a UUID");
    }
    // api_delete_push_subscription removes only the caller's own row.
    const rows = world.push?.subscriptions ?? [];
    const index = rows.findIndex((item) =>
      item.id === subscriptionMatch[1] && item.user_id === USER_ID
    );
    if (index < 0) return errorResponse(404, "Push subscription not found");
    rows.splice(index, 1);
    return [204, null];
  }
  if (!world.push?.enabled) return errorResponse(404, "Route not found");
  if (apiPath === "/push/settings" && method === "GET") {
    return [200, pushSettings(world)];
  }
  if (apiPath === "/push/settings" && method === "PATCH") {
    if (
      !hasOnlyKeys(input, ["show_task_title"])
      || typeof input.show_task_title !== "boolean"
    ) {
      return errorResponse(422, "show_task_title must be a boolean");
    }
    world.push.showTaskTitle = input.show_task_title;
    return [200, pushSettings(world)];
  }
  if (apiPath === "/push/subscriptions" && method === "PUT") {
    const invalid = invalidPushSubscription(input);
    if (invalid) return errorResponse(422, invalid);
    const at = now(world).toISOString();
    // An upsert by endpoint, as api_upsert_push_subscription keys it.
    const rows = world.push.subscriptions;
    let entry = rows.find((item) => item.endpoint === input.endpoint);
    if (input.refresh_only === true && entry?.user_id !== USER_ID) {
      // The start-up refresh renews only a row this account holds; it never
      // creates one or takes another account's device.
      return errorResponse(404, "Push subscription not found");
    }
    if (entry && entry.user_id !== USER_ID) {
      // The "알림 켜기" click takes the browser over: that account's row goes.
      rows.splice(rows.indexOf(entry), 1);
      entry = undefined;
    }
    if (entry) {
      entry.updated_at = at;
    } else {
      entry = {
        id: pushSubscriptionId(world.push.nextSubscriptionSequence),
        user_id: USER_ID,
        endpoint: input.endpoint,
        created_at: at,
        updated_at: at,
      };
      world.push.nextSubscriptionSequence += 1;
      rows.push(entry);
    }
    return [200, {
      subscription: {
        id: entry.id,
        created_at: entry.created_at,
        updated_at: entry.updated_at,
      },
    }];
  }
  return null;
}

/** Answers one API request, or returns null when no route matches. */
function apiResponse(world, method, apiPath, url, input) {
  if (apiPath === "/health") {
    return [200, {
      status: "ok",
      server_now: now(world).toISOString(),
      capabilities: {
        roadmap: true,
        roadmap_today: true,
        roadmap_stage_update: true,
        gpt_roadmap_import: true,
        oauth_broker: true,
        mcp_roadmap_import: true,
        browser_roadmap_import: true,
        bootstrap: true,
        plan_generation: world.planGeneration !== null,
        push_reminders: world.push?.enabled === true,
      },
    }];
  }
  // The Edge serves the profile and consent routes before its consent check
  // and refuses every other route while the account owes a consent, as it
  // does from the moment a release requires a new legal version.
  if (
    world.profile.consent_required
    && !/^\/auth\/me(?:\/|$)/.test(apiPath)
  ) {
    return [403, {
      error: {
        code: "consent_required",
        message: "Current legal consent is required",
      },
    }];
  }
  if (apiPath === "/auth/me/consent" && method === "POST") {
    // api_record_current_consent records only the version the database
    // requires and refuses any other.
    if (input.document_version !== world.profile.required_consent_version) {
      return errorResponse(422, "document_version is not current");
    }
    world.profile = {
      ...world.profile,
      consent_required: false,
      consent_version: world.profile.required_consent_version,
      consent_accepted_at: now(world).toISOString(),
    };
    return [200, { user: world.profile }];
  }
  if (apiPath === "/plans/generation" && method === "GET" && world.planGeneration) {
    return [200, world.planGeneration];
  }
  if (
    apiPath === "/plans/generation/consent"
    && method === "POST"
    && world.planGeneration
  ) {
    if (input.version !== world.planGeneration.consent.version) {
      return errorResponse(422, "consent version is not current");
    }
    world.planGeneration = {
      ...world.planGeneration,
      consent: { ...world.planGeneration.consent, accepted: true },
    };
    return [200, world.planGeneration];
  }
  if (apiPath === "/plans/generation/consent" && method === "DELETE") {
    // Answers whether or not plan generation is on, like the Edge: withdrawing
    // succeeds with nothing to withdraw.
    if (!world.planGeneration) return [204, null];
    // Replaced, not changed in place: PLAN_GENERATION is shared by tests.
    world.planGeneration = {
      ...world.planGeneration,
      consent: { ...world.planGeneration.consent, accepted: false },
    };
    return [204, null];
  }
  if (apiPath.startsWith("/push/")) return pushResponse(world, method, apiPath, input);
  if (apiPath === "/auth/me" && method === "GET") {
    return [200, { user: world.profile }];
  }
  if (apiPath === "/auth/me" && method === "PATCH") {
    world.profile = { ...world.profile, ...input };
    return [200, { user: world.profile }];
  }
  if (apiPath === "/bootstrap") {
    const date = url.searchParams.get("date") ?? TODAY;
    const day = (target) => ({
      date: target,
      tasks: tasksOnDay(world, target),
    });
    return [200, {
      date,
      timezone: world.profile.timezone,
      projects: world.projects,
      timer: timerSnapshot(world),
      tasks: taskPage(day(date).tasks),
      days: [day(shiftDate(date, -1)), day(date), day(shiftDate(date, 1))],
    }];
  }
  if (apiPath === "/projects" && method === "GET") {
    return [200, { projects: world.projects }];
  }
  if (apiPath === "/tasks/day") {
    const date = url.searchParams.get("date");
    return [200, {
      date,
      tasks: tasksOnDay(world, date),
    }];
  }
  if (apiPath === "/tasks" && method === "POST") {
    const invalid = typeof input.title !== "string" || !input.title.trim()
      ? "title is required"
      : invalidTaskFields(input);
    if (invalid) return errorResponse(422, invalid);
    world.nextTaskSequence += 1;
    const created = withTaskFields(task({
      id: taskId(world.nextTaskSequence),
      // What the server stores for fields a create leaves out.
      estimate_minutes: 0,
      priority: 2,
      scheduled_date: null,
      updated_at: now(world).toISOString(),
    }), { ...input, title: input.title.trim() });
    if (created.error) return errorResponse(422, created.error);
    world.tasks.push(created.task);
    return [201, created.task];
  }
  if (apiPath === "/tasks" && method === "GET") {
    const text = url.searchParams.get("q");
    const completed = url.searchParams.get("completed");
    return [200, taskPage(world.tasks.filter((entry) =>
      (!text || entry.title.includes(text))
      && (url.searchParams.get("today") !== "true" || entry.scheduled_date === TODAY)
      && (completed === null || String(Boolean(entry.completed_at)) === completed)
    ))];
  }
  const taskMatch = /^\/tasks\/([0-9a-f-]{36})(\/completion)?$/.exec(apiPath);
  if (taskMatch) {
    const index = world.tasks.findIndex((entry) => entry.id === taskMatch[1]);
    if (index < 0) {
      return [404, { error: { code: "not_found", message: "Task not found" } }];
    }
    const current = world.tasks[index];
    if (taskMatch[2]) {
      if (method !== "POST") return null;
      world.tasks[index] = {
        ...current,
        completed_at: input.completed === false ? null : now(world).toISOString(),
        version: current.version + 1,
      };
      return [200, world.tasks[index]];
    }
    if (method === "GET") return [200, current];
    if (method === "DELETE") {
      if (Number(url.searchParams.get("base_version")) !== current.version) {
        return errorResponse(409, "Task version is stale");
      }
      world.tasks.splice(index, 1);
      return [204, null];
    }
    if (method !== "PATCH") return null;
    const { base_version: baseVersion, ...fields } = input;
    const invalid = baseVersion === undefined
      ? "base_version is required"
      : Object.keys(fields).length === 0
        ? "At least one task field is required"
        : invalidTaskFields(fields);
    if (invalid) return errorResponse(422, invalid);
    // Another device saved first: the write is refused, as api_update_task
    // refuses a stale base_version.
    if (baseVersion !== current.version) {
      return errorResponse(409, "Task version is stale");
    }
    const updated = withTaskFields(current, fields);
    if (updated.error) return errorResponse(422, updated.error);
    world.tasks[index] = {
      ...updated.task,
      version: current.version + 1,
      updated_at: now(world).toISOString(),
    };
    return [200, world.tasks[index]];
  }
  if (apiPath === "/timers/current") return [200, timerSnapshot(world)];
  const timerMatch = /^\/timers\/(start|pause|resume|stop)$/.exec(apiPath);
  if (timerMatch && method === "POST") {
    applyTimerAction(world, timerMatch[1], input);
    return [200, timerSnapshot(world)];
  }
  const hasRoadmap = world.projects.some((entry) => entry.id === PROJECT.id);
  if (apiPath === "/roadmap/today") {
    return [200, { roadmaps: hasRoadmap ? [roadmapSnapshot(world)] : [] }];
  }
  if (/^\/projects\/[0-9a-f-]{36}\/roadmap$/.test(apiPath)) {
    return hasRoadmap
      ? [200, roadmapSnapshot(world)]
      : errorResponse(404, "Project not found");
  }
  if (apiPath === "/reports/daily") {
    return [200, {
      date: url.searchParams.get("date") ?? TODAY,
      total_seconds: 4_200,
      completed_tasks: 1,
      tasks: world.tasks.slice(0, 2).map((entry, index) => ({
        task_id: entry.id,
        title: entry.title,
        seconds: index === 0 ? 3_000 : 1_200,
      })),
    }];
  }
  if (apiPath === "/reports/weekly") {
    return [200, {
      week_start: url.searchParams.get("week_start") ?? shiftDate(TODAY, -1),
      total_seconds: 15_300,
      completed_tasks: 6,
      tasks: world.tasks.slice(0, 2).map((entry, index) => ({
        task_id: entry.id,
        title: entry.title,
        seconds: index === 0 ? 9_000 : 6_300,
      })),
      ...world.weeklyReport,
    }];
  }
  if (apiPath === "/reports/tasks") return [200, taskReport(world, url)];
  return null;
}

/**
 * Routes every request of the page. The app's own origin passes through to
 * the preview server; the fake Supabase origin is answered here; anything
 * else is aborted and recorded, so a test cannot leave the machine.
 */
export async function installBackend(page, world, appOrigin) {
  const supabaseOrigin = new URL(SUPABASE_URL).origin;

  // Realtime is closed locally: the app then falls back to its own refresh
  // signals, which is also what a network without WebSockets gives it.
  await page.routeWebSocket(/.*/, (socket) => {
    void socket.close({ code: 1013, reason: "No realtime in browser tests" });
  });

  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === appOrigin) return route.continue();
    if (url.origin !== supabaseOrigin) {
      world.blocked.push(`${request.method()} ${url.origin}${url.pathname}`);
      return route.abort();
    }

    const method = request.method();
    const json = (status, body) =>
      route.fulfill({
        status,
        headers: { ...CORS_HEADERS, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    if (method === "OPTIONS") {
      return route.fulfill({
        status: 204,
        headers: {
          ...CORS_HEADERS,
          "access-control-allow-headers": "*",
          "access-control-allow-methods": "*",
        },
      });
    }
    if (url.pathname === "/auth/v1/user") return json(200, authUser(world));
    if (url.pathname === "/auth/v1/token") return json(200, fakeSession(world));
    if (url.pathname === "/auth/v1/logout") {
      return route.fulfill({ status: 204, headers: CORS_HEADERS });
    }

    const apiPath = url.pathname.startsWith(API_PREFIX)
      ? url.pathname.slice(API_PREFIX.length)
      : null;
    let input = {};
    try {
      input = JSON.parse(request.postData() ?? "{}");
    } catch {
      input = {};
    }
    const line = `${method} ${apiPath ?? url.pathname}${url.search}`;
    world.requests.push(line);
    if (method !== "GET") world.writes.push({ method, path: apiPath, body: input });

    const response = apiPath === null
      ? null
      : injectedFailure(world, method, apiPath)
        ?? apiResponse(world, method, apiPath, url, input);
    if (!response) {
      world.unhandled.push(line);
      return json(404, { error: { code: "not_found", message: "No fake route" } });
    }
    if (response[1] === null) {
      return route.fulfill({ status: response[0], headers: CORS_HEADERS });
    }
    return json(response[0], response[1]);
  });
}
