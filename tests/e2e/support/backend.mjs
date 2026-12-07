// Synthetic backend for the browser tests. Every request the app makes is
// answered from this file, so a run never reaches a hosted service and never
// uses a real account. Response shapes follow the decoders in src/api.ts.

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
    consent_version: "2026-12-14",
    required_consent_version: "2026-12-14",
    consent_accepted_at: "2026-12-01T00:00:00.000Z",
    ...overrides,
  };
}

/**
 * The mutable state behind one test's backend. `requests` and `writes` are
 * what specs assert on; `unhandled` lists requests no route answered.
 */
export function createWorld(overrides = {}) {
  const createdAt = new Date(NOW).toISOString();
  return {
    profile: profile(overrides.profile),
    projects: [PROJECT, { id: "33333333-3333-4333-8333-333333333334", name: "집안일", color: null }],
    tasks: (overrides.tasks ?? Object.values(TASKS)).map((entry) => ({ ...entry })),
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
        plan_generation: false,
      },
    }];
  }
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
      tasks: world.tasks.filter((entry) => entry.scheduled_date === target),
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
      tasks: world.tasks.filter((entry) => entry.scheduled_date === date),
    }];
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
    if (method === "GET") return [200, world.tasks[index]];
    const current = world.tasks[index];
    const { base_version: _baseVersion, completed, ...fields } = input;
    world.tasks[index] = taskMatch[2]
      ? {
          ...current,
          completed_at: completed === false ? null : now(world).toISOString(),
          version: current.version + 1,
        }
      : { ...current, ...fields, version: current.version + 1 };
    return [200, world.tasks[index]];
  }
  if (apiPath === "/timers/current") return [200, timerSnapshot(world)];
  const timerMatch = /^\/timers\/(start|pause|resume|stop)$/.exec(apiPath);
  if (timerMatch && method === "POST") {
    applyTimerAction(world, timerMatch[1], input);
    return [200, timerSnapshot(world)];
  }
  if (apiPath === "/roadmap/today") {
    return [200, { roadmaps: [roadmapSnapshot(world)] }];
  }
  if (/^\/projects\/[0-9a-f-]{36}\/roadmap$/.test(apiPath)) {
    return [200, roadmapSnapshot(world)];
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
      : apiResponse(world, method, apiPath, url, input);
    if (!response) {
      world.unhandled.push(line);
      return json(404, { error: { code: "not_found", message: "No fake route" } });
    }
    return json(response[0], response[1]);
  });
}
