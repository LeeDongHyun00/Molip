import type { IntakeField } from "../supabase/functions/_shared/plan-draft/intake";
import type { Session } from "@supabase/supabase-js";

import { addIsoDate } from "./domain.js";
import { translate as t } from "./i18n";
import { getI18nRuntimeLocale } from "./i18nRuntime.js";
import type { SupportedLocale } from "./locales/types";
import { canPostConsent } from "./consentVersion";
import { currentLegalVersion } from "./legal";
import {
  canonicalOAuthConsentReturnTarget,
  isSafeOAuthAuthorizationId,
  parseOAuthClientRedirect,
  rememberOAuthConsentAuthorization,
} from "./oauthConsent";
import {
  clearStoredSupabaseSessionIf,
  getSupabaseClient,
  readStoredSupabaseSession,
  supabasePublishableKey,
  supabaseUrl,
} from "./supabase";
import { dateTimeFormat } from "./intlCache.js";

const GOOGLE_OAUTH_CONSENT_INTENT_KEY = "molip.google-oauth-consent.v1";
const GOOGLE_OAUTH_CONSENT_INTENT_TTL_MS = 15 * 60 * 1_000;

interface GoogleOAuthConsentIntent {
  createdAt: number;
  locale: SupportedLocale;
  version: string;
}

function googleOAuthConsentStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage ?? null;
  } catch {
    return null;
  }
}

function isSupportedConsentLocale(value: unknown): value is SupportedLocale {
  return value === "ko" || value === "en" || value === "ja" || value === "zh-CN";
}

function rememberGoogleOAuthConsentIntent(locale: SupportedLocale): void {
  const storage = googleOAuthConsentStorage();
  if (!storage) return;
  const intent: GoogleOAuthConsentIntent = {
    createdAt: Date.now(),
    locale,
    version: currentLegalVersion,
  };
  try {
    storage.setItem(GOOGLE_OAUTH_CONSENT_INTENT_KEY, JSON.stringify(intent));
  } catch {
    // A blocked sessionStorage falls back to the post-login consent screen.
  }
}

function clearGoogleOAuthConsentIntent(): void {
  try {
    googleOAuthConsentStorage()?.removeItem(GOOGLE_OAUTH_CONSENT_INTENT_KEY);
  } catch {
    // The intent expires naturally when this tab closes.
  }
}

function pendingGoogleOAuthConsentLocale(): SupportedLocale | null {
  const storage = googleOAuthConsentStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(GOOGLE_OAUTH_CONSENT_INTENT_KEY);
    if (!raw) return null;
    const intent = JSON.parse(raw) as Partial<GoogleOAuthConsentIntent>;
    const locale = intent.locale;
    const createdAt = intent.createdAt;
    const now = Date.now();
    const isCurrent = intent.version === currentLegalVersion
      && isSupportedConsentLocale(locale)
      && typeof createdAt === "number"
      && Number.isFinite(createdAt)
      && createdAt <= now
      && now - createdAt <= GOOGLE_OAUTH_CONSENT_INTENT_TTL_MS;
    if (!isCurrent) {
      storage.removeItem(GOOGLE_OAUTH_CONSENT_INTENT_KEY);
      return null;
    }
    return isSupportedConsentLocale(locale) ? locale : null;
  } catch {
    clearGoogleOAuthConsentIntent();
    return null;
  }
}

export interface User {
  id: string;
  email: string;
  timezone: string;
  locale: SupportedLocale;
  preferences_initialized: boolean;
  consent_required: boolean;
  consent_version: string | null;
  required_consent_version: string;
  consent_accepted_at: string | null;
}

export interface ProfilePreferences {
  timezone: string;
  locale: SupportedLocale;
}

export interface OAuthAuthorizationDetails {
  authorization_id: string;
  client: {
    id: string;
    name: string;
    uri: string;
    logo_uri: string | null;
  };
  user: {
    id: string;
    email: string;
  };
  scope: "roadmap.write";
  redirect_uri: string;
}

export interface OAuthAuthorizationRedirect {
  redirect_url: string;
}

export interface OAuthActionGrantRevocation {
  disconnected: true;
}

export interface Project {
  id: string;
  name: string;
  color: string | null;
}

export type RoadmapViewMode = "board" | "path" | "table";

export interface RoadmapStage {
  id: string;
  project_id: string;
  title: string;
  description: string;
  start_date: string | null;
  target_date: string | null;
  position: number;
  version: number;
  created_at: string;
  updated_at: string;
}

/** Canonical chronological order for every roadmap projection. */
export function compareRoadmapStages(
  left: Pick<RoadmapStage, "start_date" | "target_date" | "position" | "created_at" | "id">,
  right: Pick<RoadmapStage, "start_date" | "target_date" | "position" | "created_at" | "id">,
) {
  const leftStart = left.start_date ?? "9999-12-31";
  const rightStart = right.start_date ?? "9999-12-31";
  return leftStart.localeCompare(rightStart)
    || (left.target_date ?? "9999-12-31").localeCompare(
      right.target_date ?? "9999-12-31",
    )
    || left.position - right.position
    || left.created_at.localeCompare(right.created_at)
    || left.id.localeCompare(right.id);
}

export interface RoadmapStageInput {
  title: string;
  description?: string;
  start_date?: string | null;
  target_date?: string | null;
  after_stage_id?: string | null;
}

export type RoadmapStagePatch = Partial<Pick<
  RoadmapStage,
  "title" | "description" | "start_date" | "target_date"
>>;

export interface RoadmapStageMutationOptions extends IdempotentRequestOptions {
  /** Revision that the caller edited. A mismatch is returned as HTTP 409. */
  baseVersion: number;
}

export interface RoadmapSnapshot {
  project: Project;
  stages: RoadmapStage[];
  tasks: Task[];
}

export interface TodayRoadmaps {
  roadmaps: RoadmapSnapshot[];
}

/**
 * Public feature contract advertised by the Edge API. New client features
 * must check this before they call a versioned backend capability.
 */
export interface ApiCapabilities {
  roadmap: boolean;
  /** One-shot, all-or-nothing Today roadmap aggregation. */
  roadmap_today: boolean;
  /** Versioned roadmap-stage PATCH contract. */
  roadmap_stage_update: boolean;
  /** Web Push task reminders: /push/settings and /push/subscriptions. */
  push_reminders: boolean;
  /** Server AI plan drafts on /import, including consent withdrawal. */
  plan_generation: boolean;
  /** Browser /import saves through POST /roadmap/import. */
  browser_roadmap_import: boolean;
}

/** GET and PATCH /push/settings. */
export interface PushSettings {
  /** VAPID public key: an uncompressed P-256 point in base64url. */
  vapid_public_key: string;
  /** Account-wide: whether a reminder may show the task title. */
  show_task_title: boolean;
}

/** PUT /push/subscriptions: a browser PushSubscription in API field names. */
export interface PushSubscriptionInput {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  /** Epoch milliseconds, or null when the push service sets no expiry. */
  expiration_time: number | null;
  /**
   * true from the start-up refresh: the server only renews a row this account
   * already holds and answers 404 not_found otherwise, so another account's
   * device never moves without a click. false from the "알림 켜기" click.
   */
  refresh_only: boolean;
}

/** The server's record of one device. Endpoint and keys never come back. */
export interface PushSubscriptionRecord {
  id: string;
  created_at: string;
  updated_at: string;
}

export interface PlanGenerationQuota {
  limit: number;
  used: number;
  remaining: number;
  /** The user's local date the quota counts against. */
  usage_date: string;
}

export interface PlanGenerationStatus {
  quota: PlanGenerationQuota;
  consent: { version: string; accepted: boolean };
}

export type PlanFeasibility = "feasible" | "tight" | "infeasible";

/** Code-computed facts about a generated draft, shown before saving. */
export interface PlanDraftAnalysis {
  missing_inputs: IntakeField[];
  goal_summary: string;
  weekly_capacity_minutes: number | null;
  availability_summary: string | null;
  total_minutes: number;
  feasibility: PlanFeasibility;
  /** capacity: computed from minutes. scope: no time data, scope judgment only. */
  feasibility_basis: "capacity" | "scope";
  scope: { level: "realistic" | "stretch" | "unrealistic"; reason: string };
  window_end_date: string | null;
  projected_end_date: string | null;
  /** Repeated sessions code removed so the plan fits the period; 0 when none. */
  trimmed_sessions: number;
  /** Goal sentences that addressed the AI and were not sent to the model. */
  ignored_instructions: number;
  /** Draft fields that had phrases from those sentences removed. */
  scrubbed_fields: number;
  assumptions: string[];
  questions: string[];
  safety_notes: string[];
  rules: string[];
  warnings: string[];
}

export interface GeneratedPlan {
  /** Untrusted until the importer validates it. */
  plan: unknown;
  analysis: PlanDraftAnalysis;
  model: string;
  prompt_version: string;
  quota: PlanGenerationQuota;
}

/** POST /roadmap/import: the project a saved plan became, and its size. */
export interface BrowserPlanImportReceipt {
  project: { id: string; name: string };
  created: { stages: number; tasks: number };
}

export type ScheduleInputMode = "end_time" | "duration";
export type EndDayOffset = 0 | 1;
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
  roadmap_stage_id: string | null;
  roadmap_position: number | null;
  title: string;
  notes: string;
  estimate_minutes: number;
  priority: number;
  due_at: string | null;
  scheduled_date: string | null;
  start_time: string | null;
  end_time: string | null;
  end_day_offset: EndDayOffset;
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
  /** Zero for a same-day end and one when the end clock is on the next day. */
  end_day_offset?: EndDayOffset;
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

export interface TaskDay {
  date: string;
  tasks: Task[];
}

/** One-shot first-screen read served by GET /bootstrap. */
export interface BootstrapResponse {
  date: string;
  timezone: string;
  projects: Project[];
  timer: TimerSnapshot;
  tasks: TaskPage;
  days: TaskDay[];
}

export interface ApiRequestOptions {
  /** Cancels this logical request, including a retry after token refresh. */
  signal?: AbortSignal;
  /** Relative request deadline. Defaults to DEFAULT_REQUEST_TIMEOUT_MS. */
  timeoutMs?: number;
  /** Absolute deadline as epoch milliseconds or a Date. */
  deadline?: number | Date;
  /** Account that must still own the auth session when this request is sent. */
  expectedOwnerId?: string;
  /**
   * Set to false for speculative reads issued before the profile is known, so
   * a 403 consent_required from them cannot open the consent gate on its own.
   */
  reportConsentRequired?: boolean;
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
  /**
   * Revision the caller edited, serialized as `base_version`. The API rejects
   * task mutations without it, so it is required rather than optional.
   */
  baseVersion: number;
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
  /** Monotonic per-user focus-state revision used for compare-and-set writes. */
  revision: number;
  /** Server-authored timestamp for the focus-state revision. */
  updated_at: string;
  /** Server wall-clock at which elapsed_seconds was calculated. */
  server_now: string;
  /** Total elapsed task time for this timer at server_now. */
  elapsed_seconds: number;
}

export interface TimerActionOptions extends IdempotentRequestOptions {
  /**
   * Timer identity observed with `baseRevision`. Starting explicitly expects no
   * timer, while every other action must name the timer it intends to mutate.
   */
  expectedTimerId: string | null;
  /** Revision observed with `expectedTimerId`. */
  baseRevision: number;
  /** Click instant projected onto the latest server clock observation. */
  effectiveAt: string;
  /** Total active seconds visible when the user issued the command. */
  effectiveElapsedSeconds: number;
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
  | "account_changed"
  | "aborted"
  | "timeout"
  | "invalid_response";

const apiErrorMessages: Readonly<Record<string, string>> = {
  unauthorized: "로그인이 필요합니다.",
  reauth_required:
    "보안을 위해 로그아웃한 뒤 다시 로그인하고 계정 삭제를 다시 시도해 주세요.",
  forbidden: "이 작업을 수행할 권한이 없습니다.",
  consent_required:
    "최신 이용약관과 개인정보 처리방침에 동의한 뒤 계속 이용할 수 있습니다.",
  ai_consent_required:
    "서버 AI로 계획을 만들려면 목표 전송에 먼저 동의해 주세요.",
  plan_quota_exceeded:
    "오늘 쓸 수 있는 서버 AI 계획 생성을 모두 사용했습니다. 내일 다시 시도해 주세요.",
  plan_generation_busy:
    "오늘은 서버 AI 사용량이 많아 잠시 쉬고 있습니다. 나중에 다시 시도해 주세요.",
  plan_generation_unavailable:
    "AI가 지금 계획을 만들지 못했습니다. 잠시 후 다시 시도해 주세요.",
  plan_generation_blocked:
    "이 목표로는 AI가 계획을 만들 수 없습니다. 내용을 바꿔 다시 시도해 주세요.",
  origin_not_allowed: "현재 접속 주소에서는 요청할 수 없습니다.",
  not_found: "요청한 정보를 찾을 수 없습니다.",
  conflict:
    "다른 변경과 충돌했습니다. 최신 상태를 확인한 뒤 다시 시도해 주세요.",
  validation_error: "입력한 내용을 확인해 주세요.",
  invalid_json: "요청 형식이 올바르지 않습니다.",
  unsupported_media_type: "지원하지 않는 요청 형식입니다.",
  payload_too_large: "요청 내용이 너무 큽니다.",
  idempotency_key_required:
    "요청을 안전하게 처리하는 데 필요한 정보가 없습니다. 새로고침 후 다시 시도해 주세요.",
  rate_limited: "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.",
  authentication_unavailable:
    "로그인 서비스를 사용할 수 없습니다. 잠시 후 다시 시도해 주세요.",
  profile_missing: "사용자 정보를 준비하지 못했습니다. 다시 로그인해 주세요.",
  configuration_error:
    "서버에서 요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.",
  internal_error:
    "서버에서 요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.",
  unavailable:
    "서버에서 요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.",
};

/**
 * The Edge's answer to a consent that names another legal version than the
 * one the database requires (api_record_current_consent). Its server text is
 * English and the generic 422 text would blame the person's input, so it gets
 * its own message.
 */
function isConsentVersionRejection(
  status: number,
  code: string | undefined,
  serverMessage: string | undefined,
): boolean {
  return status === 422
    && code === "validation_error"
    && /document_version is not current/i.test(serverMessage ?? "");
}

function apiErrorMessage(
  status: number,
  code: string | undefined,
  serverMessage?: string,
): string {
  if (isConsentVersionRejection(status, code, serverMessage)) {
    return t("새 버전의 화면을 불러와야 합니다. 새로고침한 뒤 다시 시도해 주세요.");
  }
  const source = code ? apiErrorMessages[code] : undefined;
  if (source) return t(source);
  if (status === 401) return t("로그인이 필요합니다.");
  if (status === 403) return t("이 작업을 수행할 권한이 없습니다.");
  if (status === 404) return t("요청한 정보를 찾을 수 없습니다.");
  if (status === 409) {
    return t(
      "다른 변경과 충돌했습니다. 최신 상태를 확인한 뒤 다시 시도해 주세요.",
    );
  }
  if (status === 413) return t("요청 내용이 너무 큽니다.");
  if (status === 415) return t("지원하지 않는 요청 형식입니다.");
  if (status === 422) return t("입력한 내용을 확인해 주세요.");
  if (status === 429) {
    return t("요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.");
  }
  if (status >= 500) {
    return t("서버에서 요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.");
  }
  return t("요청에 실패했습니다. ({status})", { status });
}

const apiErrorServerMessages = new WeakMap<object, string>();

const CAPABILITY_CACHE_MS = 60_000;
let capabilityCache: { value: ApiCapabilities; loadedAt: number } | null = null;
let capabilityFlight: Promise<ApiCapabilities> | null = null;

/** Lets one caller stop waiting without cancelling a shared request. */
function abandonOnAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(new ApiRequestAbortedError(signal.reason));
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(new ApiRequestAbortedError(signal.reason));
    signal.addEventListener("abort", abort, { once: true });
    promise.then(resolve, reject).finally(() => {
      signal.removeEventListener("abort", abort);
    });
  });
}

type ConsentRequiredListener = (ownerId: string) => void;
const consentRequiredListeners = new Set<ConsentRequiredListener>();

/**
 * Subscribes to signed-in requests that the API refused with
 * `403 consent_required`. The server gates every data route on the current
 * legal version, so a version published while the app is open surfaces here
 * instead of as a generic "no permission" error. Returns an unsubscribe.
 */
export function onConsentRequired(
  listener: ConsentRequiredListener,
): () => void {
  consentRequiredListeners.add(listener);
  return () => {
    consentRequiredListeners.delete(listener);
  };
}

function notifyConsentRequired(ownerId: string): void {
  for (const listener of [...consentRequiredListeners]) {
    try {
      listener(ownerId);
    } catch (error) {
      console.error(error);
    }
  }
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string | undefined;
  readonly details: unknown;
  readonly kind: ApiFailureKind = "api";
  readonly retryable: boolean = false;

  constructor(status: number, body: ApiErrorBody) {
    const error = isObject(body.error) ? body.error : undefined;
    const code = typeof error?.code === "string" ? error.code : undefined;
    const serverMessage = typeof error?.message === "string"
      ? error.message
      : undefined;
    super(apiErrorMessage(status, code, serverMessage));
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = error?.details;
    if (serverMessage !== undefined) {
      apiErrorServerMessages.set(this, serverMessage);
    }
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
    const originHint = origin
      ? t(" 현재 접속 주소({origin})", { origin })
      : t(" 현재 접속 주소");
    super(
      t(
        "앱 서버에 연결하지 못했습니다.{originHint}가 서버 허용 목록에 포함되어 있는지 확인하거나 잠시 후 다시 시도해 주세요.",
        { originHint },
      ),
      { cause },
    );
    this.name = "ApiConnectionError";
    this.origin = origin;
  }
}

export class ApiAccountChangedError extends Error {
  readonly kind = "account_changed" as const;
  readonly retryable = false;
  readonly expectedOwnerId: string;
  readonly actualOwnerId: string | null;

  constructor(expectedOwnerId: string, actualOwnerId: string | null) {
    super(t("로그인 계정이 변경되어 이전 계정의 요청을 중단했습니다."));
    this.name = "ApiAccountChangedError";
    this.expectedOwnerId = expectedOwnerId;
    this.actualOwnerId = actualOwnerId;
  }
}

export class ApiRequestAbortedError extends Error {
  readonly kind = "aborted" as const;
  readonly retryable = false;

  constructor(cause?: unknown) {
    super(t("요청이 취소되었습니다."), { cause });
    this.name = "ApiRequestAbortedError";
  }
}

export class ApiTimeoutError extends Error {
  readonly kind = "timeout" as const;
  readonly retryable = true;
  readonly timeoutMs: number;

  constructor(timeoutMs: number, cause?: unknown) {
    super(
      t("서버 응답을 {milliseconds}ms 동안 기다렸지만 완료되지 않았습니다.", {
        milliseconds: Math.max(0, Math.round(timeoutMs)),
      }),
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
    super(t("서버가 올바른 JSON 응답을 반환하지 않았습니다."), { cause });
    this.name = "ApiInvalidResponseError";
    this.status = status;
  }
}

const apiBase =
  import.meta.env.DEV && typeof window !== "undefined"
    ? "/__molip_api"
    : `${supabaseUrl}/functions/v1/api/api/v1`;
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

/**
 * True when the deployed API predates a route. Callers use it to fall back to
 * the individual endpoints during a DB -> Edge -> web release window.
 */
export function isMissingEndpointError(error: unknown): boolean {
  return error instanceof ApiError
    && error.status === 404
    && error.code === "not_found";
}

/**
 * True when the server refused a consent because it requires another legal
 * version than the one this page posted, for example when a deploy changed
 * it between reading the profile and the post.
 */
export function isConsentVersionError(error: unknown): boolean {
  return error instanceof ApiError
    && isConsentVersionRejection(
      error.status,
      error.code,
      apiErrorServerMessages.get(error),
    );
}

function isLegacyTasksForDateRoutingError(error: unknown): boolean {
  return error instanceof ApiError
    && error.status === 422
    && error.code === "validation_error"
    && /task id must be a valid uuid/i.test(
      apiErrorServerMessages.get(error) ?? "",
    );
}

interface TaskPaginationTraversal {
  cursor: string | null;
  offset: number;
  useOffset: boolean;
  seenCursors: Set<string>;
}

/**
 * Advances one complete Task traversal across rolling server deployments that
 * can switch from keyset cursors back to the legacy offset contract. Mutating
 * one small state object keeps the all-Task and legacy day fallback paths from
 * drifting apart.
 */
function advanceTaskPagination(
  traversal: TaskPaginationTraversal,
  page: TaskPage,
  pageSize: number,
): boolean {
  const hasMore = page.has_more ?? page.tasks.length === pageSize;
  if (!hasMore) return false;
  if (page.tasks.length === 0) {
    throw new ApiInvalidResponseError(
      200,
      new Error("task pagination did not advance"),
    );
  }

  if (page.next_cursor) {
    if (traversal.seenCursors.has(page.next_cursor)) {
      throw new ApiInvalidResponseError(
        200,
        new Error("task cursor pagination did not advance"),
      );
    }
    traversal.seenCursors.add(page.next_cursor);
    traversal.cursor = page.next_cursor;
    traversal.useOffset = false;
    return true;
  }

  // An offset response can safely infer its next position from the number of
  // returned rows. A cursor response cannot: its absolute position is opaque,
  // so switching contracts requires the server to advertise next_offset.
  const nextOffset = page.next_offset
    ?? (traversal.cursor === null
      ? traversal.offset + page.tasks.length
      : null);
  if (nextOffset === null) {
    throw new ApiInvalidResponseError(
      200,
      new Error("task pagination transition did not provide an offset"),
    );
  }
  if (nextOffset <= traversal.offset) {
    throw new ApiInvalidResponseError(
      200,
      new Error("task pagination did not advance"),
    );
  }
  traversal.cursor = null;
  traversal.offset = nextOffset;
  traversal.useOffset = true;
  return true;
}

function isoDateInTimeZone(value: string, timezone: string): string | null {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  const parts = dateTimeFormat("en-US", {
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
  const traversal: TaskPaginationTraversal = {
    cursor: null,
    offset: 0,
    useOffset: true,
    seenCursors: new Set(),
  };
  // One budget for the whole scan, like allTasks: a fresh timeout per page
  // would let a large account keep this fallback running for minutes.
  const pageOptions = {
    ...options,
    deadline: options.deadline
      ?? Date.now() + (options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS),
  };

  for (;;) {
    const pagination: string = traversal.cursor === null
      ? `offset=${traversal.offset}`
      : `cursor=${encodeURIComponent(traversal.cursor)}`;
    const response: TaskPage = await request<TaskPage>(
      `/tasks?limit=${pageSize}&${pagination}`,
      {},
      pageOptions,
      decodeTaskPage,
    );
    for (const task of response.tasks) {
      const existing = tasksById.get(task.id);
      if (!existing || existing.version <= task.version) {
        tasksById.set(task.id, task);
      }
    }
    if (!advanceTaskPagination(traversal, response, pageSize)) break;
  }

  return {
    date,
    tasks: [...tasksById.values()]
      .filter((task) =>
        task.scheduled_date === date
        || (
          task.end_day_offset === 1
          && task.scheduled_date !== null
          && addIsoDate(task.scheduled_date, 1) === date
        )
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
    throw new Error(t("로그인 정보를 확인하지 못했습니다: {message}", {
      message: error.message,
    }));
  }
  if (!data.session) {
    throw new ApiError(401, {
      error: { code: "unauthorized", message: t("로그인이 필요합니다.") },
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

function invalidResponse(status: number, reason: string): never {
  throw new ApiInvalidResponseError(status, new TypeError(reason));
}

function invalidTaskResponse(status: number, reason: string): never {
  return invalidResponse(status, reason);
}

const CIVIL_DATE = /^\d{4}-\d{2}-\d{2}$/;

function decodePlanGenerationQuota(
  value: unknown,
  status: number,
): PlanGenerationQuota {
  if (!isObject(value)) invalidResponse(status, "plan generation quota must be an object");
  for (const field of ["limit", "used", "remaining"] as const) {
    const count = value[field];
    if (typeof count !== "number" || !Number.isInteger(count) || count < 0) {
      invalidResponse(status, `plan generation quota ${field} must be a count`);
    }
  }
  if (typeof value.usage_date !== "string" || !CIVIL_DATE.test(value.usage_date)) {
    invalidResponse(status, "plan generation quota usage_date must be a date");
  }
  return {
    limit: value.limit as number,
    used: value.used as number,
    remaining: value.remaining as number,
    usage_date: value.usage_date,
  };
}

function decodePlanGenerationStatus(
  value: unknown,
  status: number,
): PlanGenerationStatus {
  if (!isObject(value) || !isObject(value.consent)) {
    invalidResponse(status, "plan generation status must include consent");
  }
  const { version, accepted } = value.consent;
  if (typeof version !== "string" || typeof accepted !== "boolean") {
    invalidResponse(status, "plan generation consent is invalid");
  }
  return {
    quota: decodePlanGenerationQuota(value.quota, status),
    consent: { version, accepted },
  };
}

function decodeStringList(value: unknown, status: number, field: string): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    invalidResponse(status, `plan analysis ${field} must be a string list`);
  }
  return value as string[];
}

function nullableDecoded<T>(
  value: unknown,
  check: (item: unknown) => item is T,
  status: number,
  field: string,
): T | null {
  if (value === null) return null;
  if (!check(value)) invalidResponse(status, `plan analysis ${field} is invalid`);
  return value;
}

const isString = (value: unknown): value is string => typeof value === "string";
const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0;
const isDate = (value: unknown): value is string =>
  typeof value === "string" && CIVIL_DATE.test(value);

function decodeGeneratedPlan(value: unknown, status: number): GeneratedPlan {
  if (!isObject(value) || !isObject(value.plan) || !isObject(value.analysis)) {
    invalidResponse(status, "generated plan must include plan and analysis");
  }
  const analysis = value.analysis;
  const scope = analysis.scope;
  if (
    !Array.isArray(analysis.missing_inputs)
    || !analysis.missing_inputs.every((field) => field === "availability" || field === "period")
    || !["feasible", "tight", "infeasible"].includes(analysis.feasibility as string)
    || !["capacity", "scope"].includes(analysis.feasibility_basis as string)
    || !isCount(analysis.total_minutes)
    || !isCount(analysis.trimmed_sessions)
    || !isCount(analysis.ignored_instructions)
    || !isCount(analysis.scrubbed_fields)
    || !isString(analysis.goal_summary)
    || !isObject(scope)
    || !["realistic", "stretch", "unrealistic"].includes(scope.level as string)
    || !isString(scope.reason)
  ) {
    invalidResponse(status, "plan analysis is invalid");
  }
  if (!isString(value.model) || !isString(value.prompt_version)) {
    invalidResponse(status, "generated plan must name its model and prompt");
  }
  return {
    plan: value.plan,
    analysis: {
      missing_inputs: analysis.missing_inputs as IntakeField[],
      goal_summary: analysis.goal_summary as string,
      weekly_capacity_minutes: nullableDecoded(
        analysis.weekly_capacity_minutes,
        isCount,
        status,
        "weekly_capacity_minutes",
      ),
      availability_summary: nullableDecoded(
        analysis.availability_summary,
        isString,
        status,
        "availability_summary",
      ),
      total_minutes: analysis.total_minutes as number,
      feasibility: analysis.feasibility as PlanFeasibility,
      feasibility_basis: analysis.feasibility_basis as "capacity" | "scope",
      scope: {
        level: scope.level as PlanDraftAnalysis["scope"]["level"],
        reason: scope.reason as string,
      },
      window_end_date: nullableDecoded(analysis.window_end_date, isDate, status, "window_end_date"),
      projected_end_date: nullableDecoded(
        analysis.projected_end_date,
        isDate,
        status,
        "projected_end_date",
      ),
      trimmed_sessions: analysis.trimmed_sessions as number,
      ignored_instructions: analysis.ignored_instructions as number,
      scrubbed_fields: analysis.scrubbed_fields as number,
      assumptions: decodeStringList(analysis.assumptions, status, "assumptions"),
      questions: decodeStringList(analysis.questions, status, "questions"),
      safety_notes: decodeStringList(analysis.safety_notes, status, "safety_notes"),
      rules: decodeStringList(analysis.rules, status, "rules"),
      warnings: decodeStringList(analysis.warnings, status, "warnings"),
    },
    model: value.model,
    prompt_version: value.prompt_version,
    quota: decodePlanGenerationQuota(value.quota, status),
  };
}

const supportedProfileLocales = new Set<SupportedLocale>([
  "ko",
  "en",
  "ja",
  "zh-CN",
]);

function isValidTimeZone(timezone: string): boolean {
  try {
    dateTimeFormat("en-US", { timeZone: timezone }).format();
    return true;
  } catch {
    return false;
  }
}

function decodeProfileResponse(
  value: unknown,
  status: number,
): { user: User } {
  if (!isObject(value) || !isObject(value.user)) {
    invalidResponse(status, "profile response must contain a user object");
  }
  const user = value.user;
  if (typeof user.id !== "string" || user.id.trim() === "") {
    invalidResponse(status, "profile user.id must be a non-empty string");
  }
  if (typeof user.email !== "string" || user.email.trim() === "") {
    invalidResponse(status, "profile user.email must be a non-empty string");
  }
  if (
    typeof user.timezone !== "string"
    || user.timezone.trim() === ""
    || !isValidTimeZone(user.timezone)
  ) {
    invalidResponse(
      status,
      "profile user.timezone must be a valid IANA time zone",
    );
  }
  const locale = user.locale === undefined
    ? getI18nRuntimeLocale()
    : user.locale;
  if (
    typeof locale !== "string"
    || !supportedProfileLocales.has(locale as SupportedLocale)
  ) {
    invalidResponse(status, "profile user.locale is not supported");
  }
  if (
    user.preferences_initialized !== undefined
    && typeof user.preferences_initialized !== "boolean"
  ) {
    invalidResponse(
      status,
      "profile user.preferences_initialized must be boolean",
    );
  }
  if (
    user.consent_required !== undefined
    && typeof user.consent_required !== "boolean"
  ) {
    invalidResponse(status, "profile user.consent_required must be boolean");
  }
  if (
    user.consent_version !== undefined
    && user.consent_version !== null
    && typeof user.consent_version !== "string"
  ) {
    invalidResponse(status, "profile user.consent_version must be a string or null");
  }
  if (
    user.required_consent_version !== undefined
    && typeof user.required_consent_version !== "string"
  ) {
    invalidResponse(
      status,
      "profile user.required_consent_version must be a string",
    );
  }
  if (
    user.consent_accepted_at !== undefined
    && user.consent_accepted_at !== null
    && !isTimestamp(user.consent_accepted_at)
  ) {
    invalidResponse(
      status,
      "profile user.consent_accepted_at must be a timestamp or null",
    );
  }
  return {
    user: {
      id: user.id,
      email: user.email,
      timezone: user.timezone,
      locale: locale as SupportedLocale,
      // An older Edge deployment predates the one-time preference claim.
      // Treat those established accounts as initialized so a rolling frontend
      // release can never overwrite their saved timezone.
      preferences_initialized: user.preferences_initialized ?? true,
      // During DB -> Edge -> frontend rollouts, an older Edge response has no
      // consent fields. It must remain usable until the gating backend is live.
      consent_required: user.consent_required ?? false,
      consent_version: user.consent_version ?? null,
      required_consent_version:
        user.required_consent_version ?? currentLegalVersion,
      consent_accepted_at: user.consent_accepted_at ?? null,
    },
  };
}

function hasExactKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
): boolean {
  const keys = Object.keys(value);
  return keys.length === expected.length
    && expected.every((key) => Object.prototype.hasOwnProperty.call(value, key));
}

function isSafeBrokerUrl(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > 2_048) {
    return false;
  }
  try {
    const url = new URL(value);
    return url.protocol === "https:"
      && url.username === ""
      && url.password === ""
      && url.hash === "";
  } catch {
    return false;
  }
}

function decodeOAuthAuthorizationDetails(
  value: unknown,
  status: number,
  expectedAuthorizationId: string,
  expectedOwnerId?: string,
): OAuthAuthorizationDetails {
  if (
    !isObject(value)
    || !hasExactKeys(value, [
      "authorization_id",
      "client",
      "user",
      "scope",
      "redirect_uri",
    ])
    || value.authorization_id !== expectedAuthorizationId
    || !isObject(value.client)
    || !hasExactKeys(value.client, ["id", "name", "uri", "logo_uri"])
    || typeof value.client.id !== "string"
    || value.client.id.trim() === ""
    || value.client.id.length > 200
    || !/^[\x21-\x7e]+$/.test(value.client.id)
    || typeof value.client.name !== "string"
    || value.client.name.trim() === ""
    || value.client.name !== value.client.name.trim()
    || value.client.name.length > 120
    || !isSafeBrokerUrl(value.client.uri)
    || (
      value.client.logo_uri !== null
      && !isSafeBrokerUrl(value.client.logo_uri)
    )
    || !isObject(value.user)
    || !hasExactKeys(value.user, ["id", "email"])
    || !isUuid(value.user.id)
    || (
      expectedOwnerId !== undefined
      && value.user.id !== expectedOwnerId
    )
    || typeof value.user.email !== "string"
    || value.user.email.trim() === ""
    || value.user.email !== value.user.email.trim()
    || value.user.email.length > 320
    || value.scope !== "roadmap.write"
    // Redirects follow the consent screen's rule, which admits loopback
    // clients; the client's own pages above stay HTTPS only.
    || typeof value.redirect_uri !== "string"
    || parseOAuthClientRedirect(value.redirect_uri) === null
  ) {
    invalidResponse(status, "OAuth authorization response is malformed");
  }
  return {
    authorization_id: value.authorization_id,
    client: {
      id: value.client.id,
      name: value.client.name,
      uri: value.client.uri,
      logo_uri: value.client.logo_uri,
    },
    user: { id: value.user.id, email: value.user.email },
    scope: value.scope,
    redirect_uri: value.redirect_uri,
  };
}

function decodeOAuthAuthorizationRedirect(
  value: unknown,
  status: number,
): OAuthAuthorizationRedirect {
  if (
    !isObject(value)
    || !hasExactKeys(value, ["redirect_url"])
    || typeof value.redirect_url !== "string"
    || parseOAuthClientRedirect(value.redirect_url) === null
  ) {
    invalidResponse(status, "OAuth authorization redirect is malformed");
  }
  return { redirect_url: value.redirect_url };
}

function decodeOAuthActionGrantRevocation(
  value: unknown,
  status: number,
): OAuthActionGrantRevocation {
  if (
    !isObject(value)
    || !hasExactKeys(value, ["disconnected"])
    || value.disconnected !== true
  ) {
    invalidResponse(status, "OAuth Action grant revocation response is malformed");
  }
  return { disconnected: true };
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

function isUuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}

function isTimestamp(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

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
  if (!isUuid(value.id)) {
    invalidTaskResponse(status, "task.id must be a UUID");
  }
  if (
    value.project_id !== null
    && !isUuid(value.project_id)
  ) {
    invalidTaskResponse(status, "task.project_id must be a UUID or null");
  }
  const roadmapStageId = value.roadmap_stage_id === undefined
    ? null
    : value.roadmap_stage_id;
  if (
    roadmapStageId !== null
    && !isUuid(roadmapStageId)
  ) {
    invalidTaskResponse(
      status,
      "task.roadmap_stage_id must be a UUID or null",
    );
  }
  const roadmapPosition = value.roadmap_position === undefined
    ? null
    : value.roadmap_position;
  if (
    roadmapPosition !== null
    && (
      typeof roadmapPosition !== "number"
      || !Number.isFinite(roadmapPosition)
    )
  ) {
    invalidTaskResponse(
      status,
      "task.roadmap_position must be a finite number or null",
    );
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
  const endDayOffset = value.end_day_offset === undefined
    ? 0
    : value.end_day_offset;
  if (endDayOffset !== 0 && endDayOffset !== 1) {
    invalidTaskResponse(status, "task.end_day_offset must be 0 or 1");
  }
  if (
    typeof value.schedule_input_mode !== "string"
    || !scheduleInputModes.has(value.schedule_input_mode as ScheduleInputMode)
  ) {
    invalidTaskResponse(status, "task.schedule_input_mode is invalid");
  }
  if (
    value.duration_minutes !== null
    && !isIntegerInRange(value.duration_minutes, 1, 1_439)
  ) {
    invalidTaskResponse(
      status,
      "task.duration_minutes must be between 1 and 1439 or null",
    );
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
    && !isUuid(value.recurrence_series_id)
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
    && !isUuid(value.next_occurrence_id)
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
  if (!isTimestamp(value.updated_at)) {
    invalidTaskResponse(status, "task.updated_at must be an ISO timestamp");
  }
  return {
    ...value,
    roadmap_stage_id: roadmapStageId,
    roadmap_position: roadmapPosition,
    end_day_offset: endDayOffset,
  } as unknown as Task;
}

function decodeRoadmapStage(value: unknown, status: number): RoadmapStage {
  if (!isObject(value)) {
    invalidTaskResponse(status, "roadmap stage must be an object");
  }
  for (const field of ["id", "project_id"] as const) {
    if (!isUuid(value[field])) {
      invalidTaskResponse(status, `roadmap stage ${field} must be a UUID`);
    }
  }
  if (typeof value.title !== "string" || typeof value.description !== "string") {
    invalidTaskResponse(status, "roadmap stage copy must be strings");
  }
  for (const field of ["start_date", "target_date"] as const) {
    if (
      value[field] !== null
      && (
        typeof value[field] !== "string"
        || !isoDatePattern.test(value[field])
      )
    ) {
      invalidTaskResponse(status, `roadmap stage ${field} must be an ISO date`);
    }
  }
  if (typeof value.position !== "number" || !Number.isFinite(value.position)) {
    invalidTaskResponse(status, "roadmap stage position must be finite");
  }
  if (!isIntegerAtLeast(value.version, 1)) {
    invalidTaskResponse(status, "roadmap stage version must be positive");
  }
  for (const field of ["created_at", "updated_at"] as const) {
    if (!isTimestamp(value[field])) {
      invalidTaskResponse(status, `roadmap stage ${field} must be a timestamp`);
    }
  }
  return value as unknown as RoadmapStage;
}

function decodeRoadmapSnapshot(
  value: unknown,
  status: number,
): RoadmapSnapshot {
  if (!isObject(value) || !isObject(value.project)) {
    invalidTaskResponse(status, "roadmap snapshot must contain a project");
  }
  const project = value.project;
  if (
    !isUuid(project.id)
    || typeof project.name !== "string"
    || (
      project.color !== null
      && typeof project.color !== "string"
    )
  ) {
    invalidTaskResponse(status, "roadmap project is invalid");
  }
  if (!Array.isArray(value.stages) || !Array.isArray(value.tasks)) {
    invalidTaskResponse(status, "roadmap snapshot arrays are invalid");
  }
  return {
    project: project as unknown as Project,
    stages: value.stages
      .map((stage) => decodeRoadmapStage(stage, status))
      .sort(compareRoadmapStages),
    tasks: value.tasks.map((task) => decodeTask(task, status)),
  };
}

function decodeTodayRoadmaps(value: unknown, status: number): TodayRoadmaps {
  if (!isObject(value) || !Array.isArray(value.roadmaps)) {
    invalidTaskResponse(status, "today roadmaps must contain a roadmaps array");
  }
  return {
    roadmaps: value.roadmaps.map((roadmap) =>
      decodeRoadmapSnapshot(roadmap, status)
    ),
  };
}

function decodeApiCapabilities(
  value: unknown,
  status: number,
): ApiCapabilities {
  if (!isObject(value) || value.status !== "ok") {
    invalidTaskResponse(status, "health response must have status ok");
  }
  // Older deployments returned only { status, server_now }. An absent
  // capability is deliberately unsupported: do not probe a new route and
  // turn a rollout mismatch into a misleading missing-resource error.
  if (value.capabilities === undefined) {
    return {
      roadmap: false,
      roadmap_today: false,
      roadmap_stage_update: false,
      push_reminders: false,
      plan_generation: false,
      browser_roadmap_import: false,
    };
  }
  if (!isObject(value.capabilities)) {
    invalidTaskResponse(status, "health capabilities must be an object");
  }
  if (typeof value.capabilities.roadmap !== "boolean") {
    invalidTaskResponse(status, "health roadmap capability must be boolean");
  }
  if (
    value.capabilities.roadmap_today !== undefined
    && typeof value.capabilities.roadmap_today !== "boolean"
  ) {
    invalidTaskResponse(
      status,
      "health roadmap_today capability must be boolean",
    );
  }
  if (
    value.capabilities.roadmap_stage_update !== undefined
    && typeof value.capabilities.roadmap_stage_update !== "boolean"
  ) {
    invalidTaskResponse(
      status,
      "health roadmap_stage_update capability must be boolean",
    );
  }
  // Both features ship dark: a deployment that does not name them has them
  // off, so the web shows no reminder controls and no AI entry point.
  if (
    value.capabilities.push_reminders !== undefined
    && typeof value.capabilities.push_reminders !== "boolean"
  ) {
    invalidTaskResponse(
      status,
      "health push_reminders capability must be boolean",
    );
  }
  if (
    value.capabilities.plan_generation !== undefined
    && typeof value.capabilities.plan_generation !== "boolean"
  ) {
    invalidTaskResponse(
      status,
      "health plan_generation capability must be boolean",
    );
  }
  // A deployment from before the browser import migration does not name it,
  // and /import must not offer a save that route cannot take.
  if (
    value.capabilities.browser_roadmap_import !== undefined
    && typeof value.capabilities.browser_roadmap_import !== "boolean"
  ) {
    invalidTaskResponse(
      status,
      "health browser_roadmap_import capability must be boolean",
    );
  }
  return {
    roadmap: value.capabilities.roadmap,
    roadmap_today: value.capabilities.roadmap_today ?? false,
    roadmap_stage_update:
      value.capabilities.roadmap_stage_update ?? false,
    push_reminders: value.capabilities.push_reminders ?? false,
    plan_generation: value.capabilities.plan_generation ?? false,
    browser_roadmap_import:
      value.capabilities.browser_roadmap_import ?? false,
  };
}

const vapidPublicKeyPattern = /^[A-Za-z0-9_-]{87}$/;

function decodePushSettings(value: unknown, status: number): PushSettings {
  if (
    !isObject(value)
    || !hasExactKeys(value, ["vapid_public_key", "show_task_title"])
    || typeof value.vapid_public_key !== "string"
    || !vapidPublicKeyPattern.test(value.vapid_public_key)
    || typeof value.show_task_title !== "boolean"
  ) {
    invalidResponse(status, "push settings response is malformed");
  }
  return {
    vapid_public_key: value.vapid_public_key,
    show_task_title: value.show_task_title,
  };
}

function decodePushSubscriptionRecord(
  value: unknown,
  status: number,
): PushSubscriptionRecord {
  if (
    !isObject(value)
    || !hasExactKeys(value, ["subscription"])
    || !isObject(value.subscription)
    || !hasExactKeys(value.subscription, ["id", "created_at", "updated_at"])
    || !isUuid(value.subscription.id)
    || !isTimestamp(value.subscription.created_at)
    || !isTimestamp(value.subscription.updated_at)
  ) {
    invalidResponse(status, "push subscription response is malformed");
  }
  return {
    id: value.subscription.id,
    created_at: value.subscription.created_at,
    updated_at: value.subscription.updated_at,
  };
}

/**
 * The DELETE routes answer 204. Any other success means a server with a
 * different contract handled the call, so it is not reported as done.
 */
function decodeNoContent(value: unknown, status: number): void {
  if (status !== 204 || value !== undefined) {
    invalidResponse(status, "expected an empty 204 response");
  }
}

function decodeTimer(value: unknown, status: number): Timer {
  if (!isObject(value)) invalidTaskResponse(status, "timer must be an object");
  if (!isUuid(value.id)) {
    invalidTaskResponse(status, "timer.id must be a UUID");
  }
  if (!isUuid(value.task_id)) {
    invalidTaskResponse(status, "timer.task_id must be a UUID");
  }
  if (value.status !== "running" && value.status !== "paused") {
    invalidTaskResponse(status, "timer.status must be running or paused");
  }
  if (!isTimestamp(value.started_at)) {
    invalidTaskResponse(status, "timer.started_at must be an ISO timestamp");
  }
  if (
    value.segment_started_at !== null
    && !isTimestamp(value.segment_started_at)
  ) {
    invalidTaskResponse(
      status,
      "timer.segment_started_at must be an ISO timestamp or null",
    );
  }
  if (
    value.status === "running" && value.segment_started_at === null
    || value.status === "paused" && value.segment_started_at !== null
  ) {
    invalidTaskResponse(status, "timer segment state does not match its status");
  }
  if (!isIntegerAtLeast(value.accumulated_seconds, 0)) {
    invalidTaskResponse(
      status,
      "timer.accumulated_seconds must be a non-negative integer",
    );
  }
  return value as unknown as Timer;
}

function decodeTimerSnapshot(value: unknown, status: number): TimerSnapshot {
  if (!isObject(value)) {
    invalidTaskResponse(status, "timer snapshot must be an object");
  }
  if (!isIntegerAtLeast(value.revision, 0)) {
    invalidTaskResponse(
      status,
      "timer snapshot revision must be a non-negative safe integer",
    );
  }
  if (!isTimestamp(value.updated_at)) {
    invalidTaskResponse(
      status,
      "timer snapshot updated_at must be an ISO timestamp",
    );
  }
  if (!isTimestamp(value.server_now)) {
    invalidTaskResponse(
      status,
      "timer snapshot server_now must be an ISO timestamp",
    );
  }
  if (!isIntegerAtLeast(value.elapsed_seconds, 0)) {
    invalidTaskResponse(
      status,
      "timer snapshot elapsed_seconds must be non-negative",
    );
  }
  if (value.timer !== null) decodeTimer(value.timer, status);
  return value as unknown as TimerSnapshot;
}

export function timerSnapshotFromConflict(
  error: unknown,
): TimerSnapshot | null {
  if (
    !(error instanceof ApiError)
    || error.status !== 409
    || !isObject(error.details)
    || !("current" in error.details)
  ) {
    return null;
  }
  try {
    return decodeTimerSnapshot(error.details.current, error.status);
  } catch {
    return null;
  }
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

function decodeProject(value: unknown, status: number): Project {
  if (!isObject(value)) invalidResponse(status, "project must be an object");
  if (!isUuid(value.id)) {
    invalidResponse(status, "project.id must be a UUID");
  }
  if (typeof value.name !== "string") {
    invalidResponse(status, "project.name must be a string");
  }
  if (value.color !== null && typeof value.color !== "string") {
    invalidResponse(status, "project.color must be a string or null");
  }
  return { id: value.id, name: value.name, color: value.color };
}

/** GET /projects selects id, name and color into { projects }, maybe empty. */
function decodeProjectList(
  value: unknown,
  status: number,
): { projects: Project[] } {
  if (!isObject(value)) {
    invalidResponse(status, "project list must be an object");
  }
  if (!Array.isArray(value.projects)) {
    invalidResponse(status, "project list projects must be an array");
  }
  return {
    projects: value.projects.map((project) => decodeProject(project, status)),
  };
}

/**
 * POST /roadmap/import answers in parseGptRoadmapImportResponse's shape: the
 * new project's UUID, name and color, and the stages and tasks it created.
 * /import only links to the project, so the color is neither checked nor
 * kept, and the counts need only be whole: a server that raises its import
 * limits must not make a finished save look failed.
 */
function decodeBrowserPlanImport(
  value: unknown,
  status: number,
): BrowserPlanImportReceipt {
  if (!isObject(value)) {
    invalidResponse(status, "browser plan import must be an object");
  }
  if (!isObject(value.project)) {
    invalidResponse(status, "browser plan import project must be an object");
  }
  if (!isUuid(value.project.id)) {
    invalidResponse(status, "browser plan import project.id must be a UUID");
  }
  if (typeof value.project.name !== "string") {
    invalidResponse(
      status,
      "browser plan import project.name must be a string",
    );
  }
  if (!isObject(value.created)) {
    invalidResponse(status, "browser plan import created must be an object");
  }
  if (!isIntegerAtLeast(value.created.stages, 0)) {
    invalidResponse(
      status,
      "browser plan import created.stages must be a non-negative integer",
    );
  }
  if (!isIntegerAtLeast(value.created.tasks, 0)) {
    invalidResponse(
      status,
      "browser plan import created.tasks must be a non-negative integer",
    );
  }
  return {
    project: { id: value.project.id, name: value.project.name },
    created: { stages: value.created.stages, tasks: value.created.tasks },
  };
}

/**
 * A daily or weekly report as _molip_report_json builds it: the day as `date`
 * or the week's Monday as `week_start`, whole non-negative counts (bigint on
 * the server) and the tracked tasks. Today's summary and the reports view show
 * these numbers as they come, so a body of any other shape is refused here
 * rather than rendered.
 */
function decodeFocusReport(
  value: unknown,
  status: number,
  kind: "daily" | "weekly",
): Report {
  const dateField = kind === "daily" ? "date" : "week_start";
  if (!isObject(value)) {
    invalidResponse(status, `${kind} report must be an object`);
  }
  const date = value[dateField];
  if (typeof date !== "string" || !isoDatePattern.test(date)) {
    invalidResponse(status, `${kind} report ${dateField} must be an ISO date`);
  }
  if (!isIntegerAtLeast(value.total_seconds, 0)) {
    invalidResponse(
      status,
      `${kind} report total_seconds must be a non-negative integer`,
    );
  }
  if (!isIntegerAtLeast(value.completed_tasks, 0)) {
    invalidResponse(
      status,
      `${kind} report completed_tasks must be a non-negative integer`,
    );
  }
  if (!Array.isArray(value.tasks)) {
    invalidResponse(status, `${kind} report tasks must be an array`);
  }
  for (const task of value.tasks) {
    if (
      !isObject(task)
      || !isUuid(task.task_id)
      || typeof task.title !== "string"
      || !isIntegerAtLeast(task.seconds, 0)
    ) {
      invalidResponse(
        status,
        `${kind} report tasks must have a UUID, a title and whole seconds`,
      );
    }
  }
  return value as unknown as Report;
}

function decodeDailyReport(value: unknown, status: number): Report {
  return decodeFocusReport(value, status, "daily");
}

function decodeWeeklyReport(value: unknown, status: number): Report {
  return decodeFocusReport(value, status, "weekly");
}

const reportPeriods = new Set<ReportPeriod>(["day", "week", "month"]);
// The server takes anchors up to 9999-12-31, so the period after the last one
// ends in year 10000: end_date_exclusive, and the days of a week that crosses
// into it, can carry a five-digit year.
const activityDatePattern = /^\d{4,}-\d{2}-\d{2}$/;

function isActivityDate(value: unknown): value is string {
  return typeof value === "string" && activityDatePattern.test(value);
}

/** The three bigint counts the report gives the period and each day. */
function hasTaskCounts(value: Record<string, unknown>): boolean {
  return isIntegerAtLeast(value.total_tasks, 0)
    && isIntegerAtLeast(value.completed_tasks, 0)
    && isIntegerAtLeast(value.incomplete_tasks, 0);
}

/**
 * GET /reports/tasks as api_task_activity_report builds it: the period, its
 * anchor and bounds, the profile's time zone, and task counts for the period
 * and for each day. The calendar draws these as they come, so the shape is
 * checked. The sums, the number of days and the day a week starts on are the
 * server's to decide; checking them here as well would turn a change in its
 * calendar rules into a report the web refuses.
 */
function decodeTaskActivityReport(
  value: unknown,
  status: number,
): TaskActivityReport {
  if (!isObject(value)) {
    invalidResponse(status, "task activity report must be an object");
  }
  if (
    typeof value.period !== "string"
    || !reportPeriods.has(value.period as ReportPeriod)
  ) {
    invalidResponse(
      status,
      "task activity report period must be day, week or month",
    );
  }
  for (const field of ["anchor", "start_date", "end_date_exclusive"] as const) {
    if (!isActivityDate(value[field])) {
      invalidResponse(status, `task activity report ${field} must be a date`);
    }
  }
  if (typeof value.timezone !== "string") {
    invalidResponse(status, "task activity report timezone must be a string");
  }
  if (!isObject(value.summary) || !hasTaskCounts(value.summary)) {
    invalidResponse(
      status,
      "task activity report summary counts must be non-negative integers",
    );
  }
  if (!Array.isArray(value.days)) {
    invalidResponse(status, "task activity report days must be an array");
  }
  for (const day of value.days) {
    if (!isObject(day) || !isActivityDate(day.date) || !hasTaskCounts(day)) {
      invalidResponse(
        status,
        "task activity report days must have a date and non-negative counts",
      );
    }
  }
  return value as unknown as TaskActivityReport;
}

function decodeBootstrap(value: unknown, status: number): BootstrapResponse {
  if (!isObject(value)) invalidResponse(status, "bootstrap must be an object");
  if (typeof value.date !== "string" || !isoDatePattern.test(value.date)) {
    invalidResponse(status, "bootstrap.date must be an ISO date");
  }
  if (typeof value.timezone !== "string" || !value.timezone) {
    invalidResponse(status, "bootstrap.timezone must be a string");
  }
  if (!Array.isArray(value.projects)) {
    invalidResponse(status, "bootstrap.projects must be an array");
  }
  if (!Array.isArray(value.days) || value.days.length !== 3) {
    invalidResponse(status, "bootstrap.days must list three days");
  }
  return {
    date: value.date,
    timezone: value.timezone,
    projects: value.projects.map((project) => decodeProject(project, status)),
    timer: decodeTimerSnapshot(value.timer, status),
    tasks: decodeTaskPage(value.tasks, status),
    days: value.days.map((day) => decodeTaskDay(day, status)),
  };
}

function decodeTaskDay(
  value: unknown,
  status: number,
): TaskDay {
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
      error: { message: t("서버 응답을 읽을 수 없습니다.") },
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
  if (
    error instanceof ApiError
    || error instanceof ApiInvalidResponseError
    || error instanceof ApiAccountChangedError
  ) {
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

function awaitWithinRequestScope<T>(
  operation: Promise<T>,
  scope: RequestScope,
): Promise<T> {
  ensureRequestActive(scope);
  return new Promise<T>((resolve, reject) => {
    const stopWaiting = () => {
      scope.signal.removeEventListener("abort", stopWaiting);
      reject(scope.signal.reason);
    };
    scope.signal.addEventListener("abort", stopWaiting, { once: true });

    operation.then(
      (value) => {
        scope.signal.removeEventListener("abort", stopWaiting);
        resolve(value);
      },
      (error: unknown) => {
        scope.signal.removeEventListener("abort", stopWaiting);
        reject(error);
      },
    );

    if (scope.signal.aborted) stopWaiting();
  });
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

async function sendPublic(
  path: string,
  init: RequestInit,
  scope: RequestScope,
): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("accept", "application/json");
  if (supabasePublishableKey) headers.set("apikey", supabasePublishableKey);

  ensureRequestActive(scope);
  return fetch(`${apiBase}${path}`, {
    ...init,
    headers,
    signal: scope.signal,
  });
}

interface SessionBoundary {
  ownerId: string;
  sessionId: string | null;
  accessToken: string;
}

interface SessionBoundRequestOptions extends ApiRequestOptions {
  expectedSessionBoundary?: SessionBoundary;
}

function accessTokenClaims(
  accessToken: string,
): Record<string, unknown> | null {
  const payload = accessToken.split(".")[1];
  if (!payload) return null;
  try {
    const normalized = payload.replaceAll("-", "+").replaceAll("_", "/");
    const padded = normalized.padEnd(
      normalized.length + ((4 - normalized.length % 4) % 4),
      "=",
    );
    const value: unknown = JSON.parse(atob(padded));
    return isObject(value) ? value : null;
  } catch {
    return null;
  }
}

function sessionBoundary(session: Session): SessionBoundary | null {
  const ownerId = session.user?.id;
  if (!ownerId) return null;

  const claims = accessTokenClaims(session.access_token);
  const subject = typeof claims?.sub === "string" ? claims.sub : null;
  if (subject && subject !== ownerId) return null;

  return {
    ownerId,
    sessionId:
      typeof claims?.session_id === "string" ? claims.session_id : null,
    accessToken: session.access_token,
  };
}

function sameSessionLineage(
  left: SessionBoundary,
  right: SessionBoundary,
): boolean {
  if (left.ownerId !== right.ownerId) return false;
  if (left.accessToken === right.accessToken) return true;
  return (
    left.sessionId !== null
    && right.sessionId !== null
    && left.sessionId === right.sessionId
  );
}

async function storedSession(): Promise<Session | null> {
  const { data, error } = await getSupabaseClient().auth.getSession();
  return error ? null : data.session;
}

function ensureExpectedOwner(
  session: Session | null,
  expectedOwnerId: string | undefined,
): void {
  if (expectedOwnerId === undefined) return;
  const actualOwnerId = session?.user?.id ?? null;
  if (actualOwnerId !== expectedOwnerId) {
    throw new ApiAccountChangedError(expectedOwnerId, actualOwnerId);
  }
}

function ensureExpectedSession(
  session: Session | null,
  options: SessionBoundRequestOptions,
): void {
  ensureExpectedOwner(session, options.expectedOwnerId);
  const expected = options.expectedSessionBoundary;
  if (!expected) return;
  const actual = session ? sessionBoundary(session) : null;
  if (!actual || !sameSessionLineage(expected, actual)) {
    throw new ApiAccountChangedError(
      expected.ownerId,
      actual?.ownerId ?? session?.user?.id ?? null,
    );
  }
}

const refreshFlights = new Map<string, Promise<Session | null>>();

function refreshFlightKey(boundary: SessionBoundary): string {
  return JSON.stringify([
    boundary.ownerId,
    boundary.sessionId,
    boundary.accessToken,
  ]);
}

async function sessionAfterUnauthorized(
  rejected: Session,
  scope: RequestScope,
): Promise<Session | null> {
  const rejectedBoundary = sessionBoundary(rejected);
  if (!rejectedBoundary) return null;

  const current = await awaitWithinRequestScope(storedSession(), scope);
  ensureRequestActive(scope);
  if (!current) return null;
  const currentBoundary = sessionBoundary(current);
  if (
    !currentBoundary
    || !sameSessionLineage(rejectedBoundary, currentBoundary)
  ) {
    return null;
  }

  // Another tab may already have refreshed this exact login session.
  if (currentBoundary.accessToken !== rejectedBoundary.accessToken) {
    return current;
  }

  const key = refreshFlightKey(rejectedBoundary);
  const existingFlight = refreshFlights.get(key);
  if (existingFlight) {
    return await awaitWithinRequestScope(existingFlight, scope);
  }

  const flight = (async () => {
    const refreshed = await getSupabaseClient().auth.refreshSession();
    const replacement = refreshed.error ? null : refreshed.data.session;
    if (!replacement) return null;

    const replacementBoundary = sessionBoundary(replacement);
    if (
      !replacementBoundary
      || replacementBoundary.ownerId !== rejectedBoundary.ownerId
      || (
        rejectedBoundary.sessionId !== null
        && replacementBoundary.sessionId !== rejectedBoundary.sessionId
      )
    ) {
      return null;
    }

    // refreshSession updates auth storage. Re-read it because a cross-tab
    // account switch may have won while the refresh request was in flight.
    const latest = await storedSession();
    if (!latest) return null;
    const latestBoundary = sessionBoundary(latest);
    if (!latestBoundary || latestBoundary.ownerId !== rejectedBoundary.ownerId) {
      return null;
    }
    if (latestBoundary.accessToken === replacementBoundary.accessToken) {
      return latest;
    }
    return sameSessionLineage(rejectedBoundary, latestBoundary) ? latest : null;
  })();
  refreshFlights.set(key, flight);

  const clearFlight = () => {
    if (refreshFlights.get(key) === flight) refreshFlights.delete(key);
  };
  void flight.then(clearFlight, clearFlight);

  return await awaitWithinRequestScope(flight, scope);
}

async function isCurrentReplacement(
  rejected: Session,
  replacement: Session,
  expectedOwnerId: string | undefined,
  scope: RequestScope,
): Promise<boolean> {
  const rejectedBoundary = sessionBoundary(rejected);
  const replacementBoundary = sessionBoundary(replacement);
  if (
    !rejectedBoundary
    || !replacementBoundary
    || replacementBoundary.ownerId !== rejectedBoundary.ownerId
  ) {
    return false;
  }
  if (
    rejectedBoundary.sessionId !== null
    && replacementBoundary.sessionId !== rejectedBoundary.sessionId
  ) {
    return false;
  }

  const current = await awaitWithinRequestScope(storedSession(), scope);
  ensureExpectedOwner(current, expectedOwnerId);
  const currentBoundary = current ? sessionBoundary(current) : null;
  return (
    currentBoundary !== null
    && currentBoundary.ownerId === rejectedBoundary.ownerId
    && currentBoundary.accessToken === replacementBoundary.accessToken
  );
}

async function clearTerminalProfileSession(
  rejected: Session,
  scope: RequestScope,
): Promise<void> {
  const rejectedBoundary = sessionBoundary(rejected);
  if (!rejectedBoundary) return;

  const clearResult = await awaitWithinRequestScope(
    clearStoredSupabaseSessionIf((stored) => {
      const storedBoundary = sessionBoundary(stored);
      return Boolean(
        storedBoundary
        && sameSessionLineage(rejectedBoundary, storedBoundary),
      );
    }, rejected),
    scope,
  );
  refreshFlights.delete(refreshFlightKey(rejectedBoundary));

  if (clearResult === "mismatch") {
    const current = await awaitWithinRequestScope(
      readStoredSupabaseSession(),
      scope,
    );
    throw new ApiAccountChangedError(
      rejectedBoundary.ownerId,
      current?.user.id ?? null,
    );
  }
}

/**
 * `401 reauth_required` means "sign in again recently", not "token expired".
 * Refreshing cannot satisfy it, so the caller should see it unchanged.
 */
async function isReauthRequired(
  response: Response,
  scope: RequestScope,
): Promise<boolean> {
  const text = await awaitWithinRequestScope(response.clone().text(), scope);
  try {
    const body = JSON.parse(text) as unknown;
    return isObject(body)
      && isObject(body.error)
      && body.error.code === "reauth_required";
  } catch {
    return false;
  }
}

async function request<T>(
  path: string,
  init: RequestInit = {},
  options: SessionBoundRequestOptions = {},
  decoder?: ResponseDecoder<T>,
): Promise<T> {
  const scope = createRequestScope(init.signal, options);
  const requestInit = { ...init, signal: undefined };
  try {
    ensureRequestActive(scope);
    let session = await awaitWithinRequestScope(currentSession(), scope);
    ensureRequestActive(scope);
    ensureExpectedSession(session, options);
    let response = await send(path, session, requestInit, scope);

    if (response.status === 401 && !await isReauthRequired(response, scope)) {
      const replacement = await sessionAfterUnauthorized(session, scope);
      ensureRequestActive(scope);
      const current =
        options.expectedOwnerId === undefined
          && options.expectedSessionBoundary === undefined
        ? null
        : await awaitWithinRequestScope(storedSession(), scope);
      ensureRequestActive(scope);
      if (
        options.expectedOwnerId !== undefined
        || options.expectedSessionBoundary !== undefined
      ) {
        ensureExpectedSession(current, options);
      }
      if (replacement) {
        ensureExpectedSession(replacement, options);
      }
      if (
        replacement
        && await isCurrentReplacement(
          session,
          replacement,
          options.expectedOwnerId,
          scope,
        )
      ) {
        ensureRequestActive(scope);
        ensureExpectedSession(replacement, options);
        session = replacement;
        response = await send(path, session, requestInit, scope);
      }
    }

    if (
      path === "/auth/me"
      && (requestInit.method ?? "GET").toUpperCase() === "GET"
      && response.status === 401
    ) {
      // /auth/me is the bootstrap authority. Once both the original request
      // and its single refresh/retry are rejected, retire only the exact
      // owner + stable session_id lineage that produced the response. A newer
      // login (including a same-owner login) wins the storage CAS.
      await clearTerminalProfileSession(session, scope);
    }

    try {
      return await parseResponse<T>(response, decoder);
    } catch (error) {
      const ownerId = session.user?.id;
      if (
        error instanceof ApiError
        && error.code === "consent_required"
        && ownerId
        && options.reportConsentRequired !== false
      ) {
        notifyConsentRequired(ownerId);
      }
      throw error;
    }
  } catch (error) {
    throw requestFailure(error, scope);
  } finally {
    scope.dispose();
  }
}

async function publicRequest<T>(
  path: string,
  init: RequestInit = {},
  options: ApiRequestOptions = {},
  decoder?: ResponseDecoder<T>,
): Promise<T> {
  const scope = createRequestScope(init.signal, options);
  const requestInit = { ...init, signal: undefined };
  try {
    const response = await sendPublic(path, requestInit, scope);
    return await parseResponse<T>(response, decoder);
  } catch (error) {
    throw requestFailure(error, scope);
  } finally {
    scope.dispose();
  }
}

async function profile(options: ApiRequestOptions = {}): Promise<{ user: User }> {
  return request<{ user: User }>(
    "/auth/me",
    {},
    options,
    decodeProfileResponse,
  );
}

function claimInitialPreferences(
  preferences: ProfilePreferences,
  options: ApiRequestOptions = {},
): Promise<{ user: User }> {
  return request<{ user: User }>("/auth/me/preferences/claim", {
    method: "POST",
    body: JSON.stringify(preferences),
  }, options, decodeProfileResponse);
}

interface AuthProviderFailure {
  code?: string;
  name?: string;
  status?: number;
}

const authRateLimitCodes = new Set([
  "over_request_rate_limit",
  "over_email_send_rate_limit",
  "over_sms_send_rate_limit",
]);

const authUnavailableCodes = new Set([
  "anonymous_provider_disabled",
  "email_provider_disabled",
  "hook_timeout",
  "hook_timeout_after_retry",
  "oauth_provider_not_supported",
  "otp_disabled",
  "phone_provider_disabled",
  "provider_disabled",
  "request_timeout",
  "saml_provider_disabled",
  "signup_disabled",
  "sms_send_failed",
  "unexpected_failure",
]);

const authUnavailableErrorNames = new Set([
  "AuthRetryableFetchError",
  "AuthUnknownError",
]);

function authPublicErrorDetail(error: AuthProviderFailure): string {
  const code = typeof error.code === "string" ? error.code : "";
  const status = typeof error.status === "number" ? error.status : undefined;

  if (status === 429 || authRateLimitCodes.has(code)) {
    return t("요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.");
  }
  if (
    status === undefined
    || status === 0
    || status >= 500
    || authUnavailableCodes.has(code)
    || authUnavailableErrorNames.has(error.name ?? "")
  ) {
    return t("로그인 서비스를 사용할 수 없습니다. 잠시 후 다시 시도해 주세요.");
  }
  return t("입력한 내용을 확인해 주세요.");
}

function authError(prefix: string, error: AuthProviderFailure): Error {
  return new Error(`${prefix}: ${authPublicErrorDetail(error)}`);
}

async function profileAfterLogin(
  options: ApiRequestOptions = {},
): Promise<{ user: User }> {
  try {
    return await profile(options);
  } catch (profileError) {
    if (profileError instanceof ApiConnectionError) {
      throw new Error(t("로그인은 완료됐지만 {message}", {
        message: profileError.message,
      }), {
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

/** Fails before sending when a task mutation has no usable base version. */
function requiredBaseVersion(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new RangeError("baseVersion must be a non-negative integer");
  }
  return value;
}

function taskMutationBody(
  data: TaskPatch,
  options: TaskMutationOptions,
): TaskPatch {
  const baseVersion = requiredBaseVersion(options.baseVersion);
  if (data.base_version !== undefined && data.base_version !== baseVersion) {
    throw new RangeError("base_version and baseVersion must match");
  }
  return { ...data, base_version: baseVersion };
}

function mutationHeaders(options: IdempotentRequestOptions): HeadersInit {
  return {
    "idempotency-key": options.idempotencyKey ?? newIdempotencyKey(),
  };
}

function oauthAuthorizationPath(authorizationId: string): string {
  if (!isSafeOAuthAuthorizationId(authorizationId)) {
    throw new RangeError("authorizationId is invalid");
  }
  return `/oauth/authorization/${encodeURIComponent(authorizationId)}`;
}

export const api = {
  // /import asks for both flags at once; the cached reader serves them from
  // one decoded /health read instead of two undecoded ones.
  browserImportAvailable: async (): Promise<boolean> =>
    (await api.cachedCapabilities()).browser_roadmap_import,
  planGenerationAvailable: async (): Promise<boolean> =>
    (await api.cachedCapabilities()).plan_generation,
  planGenerationStatus: (options: ApiRequestOptions = {}) =>
    request<PlanGenerationStatus>(
      "/plans/generation",
      {},
      options,
      decodePlanGenerationStatus,
    ),
  acceptPlanGenerationConsent: (
    version: string,
    options: ApiRequestOptions = {},
  ) =>
    request<PlanGenerationStatus>(
      "/plans/generation/consent",
      { method: "POST", body: JSON.stringify({ version }) },
      options,
      decodePlanGenerationStatus,
    ),
  /** Deletes the caller's server AI consent; succeeds when there is none. */
  withdrawPlanGenerationConsent: (options: ApiRequestOptions = {}) =>
    request<void>(
      "/plans/generation/consent",
      { method: "DELETE" },
      options,
      decodeNoContent,
    ),
  /**
   * Generates a dated draft on the server. Reusing `idempotencyKey` replays
   * the same draft without using another daily unit. The model step can take
   * tens of seconds, so the default timeout is longer than other requests.
   */
  generatePlan: (
    goal: string,
    startDate: string,
    idempotencyKey: string,
    options: ApiRequestOptions = {},
  ) =>
    request<GeneratedPlan>(
      "/plans/generate",
      {
        method: "POST",
        headers: { "idempotency-key": idempotencyKey },
        body: JSON.stringify({ goal, start_date: startDate }),
      },
      { timeoutMs: 100_000, ...options },
      decodeGeneratedPlan,
    ),
  importBrowserPlan: (
    plan: import("./plan-import/plan").Plan,
    requestId: string,
    options: ApiRequestOptions = {},
  ) => request<BrowserPlanImportReceipt>("/roadmap/import", {
    method: "POST",
    headers: { "idempotency-key": requestId },
    body: JSON.stringify({ ...plan, request_id: requestId }),
  }, options, decodeBrowserPlanImport),
  me: profile,
  async loginWithGoogleIdToken(
    token: string,
    nonce: string,
    preferences: ProfilePreferences,
    options: ApiRequestOptions = {},
  ) {
    const client = getSupabaseClient();
    const { data, error } = await client.auth.signInWithIdToken({
      provider: "google",
      token,
      nonce,
    });
    if (error) {
      throw authError(t("Google로 로그인하지 못했습니다"), error);
    }
    if (!data.session) {
      throw new Error(
        t("Google 로그인 세션을 만들지 못했습니다. 다시 시도해 주세요."),
      );
    }
    const response = await profileAfterLogin(options);
    if (response.user.preferences_initialized) return response;
    return claimInitialPreferences(preferences, options);
  },
  async loginWithGoogle(
    locale: SupportedLocale,
    optionalReturnTarget?: string,
  ) {
    const client = getSupabaseClient();
    const origin = window.location.origin;
    let redirectTo = origin;
    if (optionalReturnTarget !== undefined) {
      const canonical = canonicalOAuthConsentReturnTarget(
        optionalReturnTarget,
        origin,
      );
      if (!canonical) {
        throw new Error(t("안전한 OAuth 동의 화면으로 돌아갈 수 없습니다."));
      }
      const authorizationId = new URL(canonical).searchParams.get(
        "authorization_id",
      );
      if (!authorizationId) {
        throw new Error(t("OAuth 승인 요청을 확인할 수 없습니다."));
      }
      rememberOAuthConsentAuthorization(authorizationId);
      redirectTo = canonical;
    }
    rememberGoogleOAuthConsentIntent(locale);
    try {
      const { data, error } = await client.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo },
      });
      if (error) {
        clearGoogleOAuthConsentIntent();
        throw authError(t("Google로 로그인하지 못했습니다"), error);
      }
      return data;
    } catch (error) {
      clearGoogleOAuthConsentIntent();
      throw error;
    }
  },
  pendingGoogleOAuthConsentLocale,
  clearGoogleOAuthConsentIntent,
  oauthAuthorization: (
    authorizationId: string,
    options: ApiRequestOptions = {},
  ) => {
    const path = oauthAuthorizationPath(authorizationId);
    return request<OAuthAuthorizationDetails>(
      path,
      {},
      options,
      (value, status) =>
        decodeOAuthAuthorizationDetails(
          value,
          status,
          authorizationId,
          options.expectedOwnerId,
        ),
    );
  },
  approveOAuthAuthorization: (
    authorizationId: string,
    options: ApiRequestOptions = {},
  ) =>
    request<OAuthAuthorizationRedirect>(
      `${oauthAuthorizationPath(authorizationId)}/approve`,
      { method: "POST", body: JSON.stringify({}) },
      options,
      decodeOAuthAuthorizationRedirect,
    ),
  denyOAuthAuthorization: (
    authorizationId: string,
    options: ApiRequestOptions = {},
  ) =>
    request<OAuthAuthorizationRedirect>(
      `${oauthAuthorizationPath(authorizationId)}/deny`,
      { method: "POST", body: JSON.stringify({}) },
      options,
      decodeOAuthAuthorizationRedirect,
    ),
  revokeAllOAuthActionGrants: (options: ApiRequestOptions = {}) =>
    request<OAuthActionGrantRevocation>(
      "/oauth/grants/revoke",
      { method: "POST" },
      options,
      decodeOAuthActionGrantRevocation,
    ),

  // Web Push reminders. Every call is idempotent on the server (PUT is an
  // upsert by endpoint), so none of them sends an idempotency key.
  pushSettings: (options: ApiRequestOptions = {}) =>
    request<PushSettings>(
      "/push/settings",
      {},
      options,
      decodePushSettings,
    ),
  updatePushSettings: (
    settings: Pick<PushSettings, "show_task_title">,
    options: ApiRequestOptions = {},
  ) =>
    request<PushSettings>(
      "/push/settings",
      {
        method: "PATCH",
        body: JSON.stringify({ show_task_title: settings.show_task_title }),
      },
      options,
      decodePushSettings,
    ),
  putPushSubscription: (
    subscription: PushSubscriptionInput,
    options: ApiRequestOptions = {},
  ) =>
    request<PushSubscriptionRecord>(
      "/push/subscriptions",
      {
        method: "PUT",
        body: JSON.stringify({
          endpoint: subscription.endpoint,
          keys: {
            p256dh: subscription.keys.p256dh,
            auth: subscription.keys.auth,
          },
          expiration_time: subscription.expiration_time,
          refresh_only: subscription.refresh_only,
        }),
      },
      options,
      decodePushSubscriptionRecord,
    ),
  deletePushSubscription: async (
    id: string,
    options: ApiRequestOptions = {},
  ) => {
    if (!isUuid(id)) {
      throw new RangeError("Push subscription id must be a UUID");
    }
    return request<void>(
      `/push/subscriptions/${encodeURIComponent(id)}`,
      { method: "DELETE" },
      options,
      decodeNoContent,
    );
  },
  updateMe: (timezone: string, options: ApiRequestOptions = {}) =>
    request<{ user: User }>("/auth/me", {
      method: "PATCH",
      body: JSON.stringify({ timezone }),
    }, options, decodeProfileResponse),
  updateLocale: (locale: SupportedLocale, options: ApiRequestOptions = {}) =>
    request<{ user: User }>("/auth/me", {
      method: "PATCH",
      body: JSON.stringify({ locale }),
    }, options, decodeProfileResponse),
  acceptCurrentConsent: (
    locale: SupportedLocale,
    options: ApiRequestOptions = {},
  ) =>
    request<{ user: User }>("/auth/me/consent", {
      method: "POST",
      body: JSON.stringify({
        document_version: currentLegalVersion,
        locale,
        age_confirmed_14_plus: true,
        terms_accepted: true,
        privacy_acknowledged: true,
      }),
    }, options, decodeProfileResponse),
  /**
   * Posts the consent the sign-in screen collected, for a profile that still
   * needs one. The post can only name this page's legal version, so it is
   * sent only when the server requires that version or names none this page
   * can read (as before the check). Otherwise nothing is recorded and the
   * profile comes back unchanged; when the server changes its version before
   * the post lands, the profile is read again. Either way it still needs
   * consent, and the consent gate explains and reloads when that helps.
   */
  acceptConsentFromSignIn: async (
    current: { user: User },
    locale: SupportedLocale,
    options: ApiRequestOptions = {},
  ): Promise<{ user: User }> => {
    if (
      !current.user.consent_required
      || !canPostConsent(current.user.required_consent_version)
    ) {
      return current;
    }
    try {
      return await api.acceptCurrentConsent(locale, options);
    } catch (error) {
      if (!isConsentVersionError(error)) throw error;
      return profile(options);
    }
  },
  claimInitialPreferences,
  async deleteMe(options: ApiRequestOptions = {}) {
    const initialSession = await currentSession();
    ensureExpectedOwner(initialSession, options.expectedOwnerId);
    const initialBoundary = sessionBoundary(initialSession);
    if (!initialBoundary) {
      throw new ApiAccountChangedError(
        options.expectedOwnerId ?? initialSession.user.id,
        initialSession.user.id,
      );
    }
    const expectedOwnerId = options.expectedOwnerId ?? initialBoundary.ownerId;
    const deletionOptions: SessionBoundRequestOptions = {
      ...options,
      expectedOwnerId,
      expectedSessionBoundary: initialBoundary,
    };
    const clearExpectedSession = async () => {
      const clearResult = await clearStoredSupabaseSessionIf((current) => {
        const currentBoundary = sessionBoundary(current);
        return Boolean(
          currentBoundary
          && sameSessionLineage(initialBoundary, currentBoundary),
        );
      }, initialSession);
      refreshFlights.delete(refreshFlightKey(initialBoundary));
      if (clearResult === "mismatch") {
        const current = await readStoredSupabaseSession();
        throw new ApiAccountChangedError(
          initialBoundary.ownerId,
          current?.user.id ?? null,
        );
      }
    };

    try {
      await request<void>(
        "/auth/me",
        { method: "DELETE" },
        deletionOptions,
      );
    } catch (firstError) {
      if (
        typeof firstError !== "object"
        || firstError === null
        || !("retryable" in firstError)
        || firstError.retryable !== true
        // An immediate replay ignores Retry-After and is rate-limited again.
        || firstError instanceof ApiRateLimitError
      ) {
        throw firstError;
      }

      // The deletion RPC treats an already-deleted account as success, so a
      // replay after a lost response is safe.
      await request<void>(
        "/auth/me",
        { method: "DELETE" },
        deletionOptions,
      );
    }

    await clearExpectedSession();
  },
  async logout(options: ApiRequestOptions = {}) {
    const client = getSupabaseClient();
    const scope = createRequestScope(options.signal, options);
    let capturedSession = await readStoredSupabaseSession();
    if (!capturedSession) {
      try {
        capturedSession = await awaitWithinRequestScope(storedSession(), scope);
      } catch {
        // Browser storage is already empty, so logout has succeeded locally
        // even if the auth client is stuck initializing or refreshing.
        refreshFlights.clear();
        scope.dispose();
        return { remoteRevocationFailed: true };
      }
    }
    try {
      ensureExpectedOwner(capturedSession, options.expectedOwnerId);
    } catch (error) {
      scope.dispose();
      throw error;
    }
    if (!capturedSession) {
      refreshFlights.clear();
      scope.dispose();
      return { remoteRevocationFailed: false };
    }

    const capturedBoundary = sessionBoundary(capturedSession);
    let clearResult;
    try {
      clearResult = await clearStoredSupabaseSessionIf((current) => {
        const currentBoundary = sessionBoundary(current);
        return Boolean(
          capturedBoundary
          && currentBoundary
          && sameSessionLineage(capturedBoundary, currentBoundary),
        );
      }, capturedSession);
    } catch (error) {
      scope.dispose();
      throw error;
    }

    let revokeFailure: unknown = null;

    try {
      const { error } = await awaitWithinRequestScope(
        client.auth.admin.signOut(
          capturedSession.access_token,
          "local",
        ),
        scope,
      );
      if (
        error
        && error.status !== 401
        && error.status !== 403
        && error.status !== 404
      ) {
        revokeFailure ??= error;
      }
    } catch (nextError) {
      revokeFailure ??= nextError;
    } finally {
      scope.dispose();
    }

    if (clearResult === "mismatch") {
      const currentSession = await readStoredSupabaseSession();
      throw new ApiAccountChangedError(
        options.expectedOwnerId ?? capturedSession.user.id,
        currentSession?.user.id ?? null,
      );
    }

    refreshFlights.clear();
    return { remoteRevocationFailed: revokeFailure !== null };
  },

  projects: (options: ApiRequestOptions = {}) =>
    request<{ projects: Project[] }>(
      "/projects",
      {},
      options,
      decodeProjectList,
    ),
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
    }, write.options, decodeProject);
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
    }, options, decodeProject),
  deleteProject: (id: string, options: IdempotentRequestOptions = {}) =>
    request<void>(`/projects/${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: mutationHeaders(options),
    }, options),

  capabilities: (options: ApiRequestOptions = {}) =>
    publicRequest<ApiCapabilities>(
      "/health",
      {},
      options,
      decodeApiCapabilities,
    ),
  /**
   * Capabilities change only on deploy. Views that ask on every navigation
   * reuse a reading for a minute instead of calling /health each time.
   */
  async cachedCapabilities(options: ApiRequestOptions = {}) {
    if (
      capabilityCache
      && Date.now() - capabilityCache.loadedAt <= CAPABILITY_CACHE_MS
    ) {
      return capabilityCache.value;
    }
    // Concurrent callers share one request; an aborting caller only stops
    // waiting for it.
    capabilityFlight ??= api.capabilities({
      ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
    })
      .then((value) => {
        capabilityCache = { value, loadedAt: Date.now() };
        return value;
      })
      .finally(() => {
        capabilityFlight = null;
      });
    return abandonOnAbort(capabilityFlight, options.signal ?? undefined);
  },

  roadmap: (projectId: string, options: ApiRequestOptions = {}) =>
    request<RoadmapSnapshot>(
      `/projects/${encodeURIComponent(projectId)}/roadmap`,
      {},
      options,
      decodeRoadmapSnapshot,
    ),
  todayRoadmaps: (date: string, options: ApiRequestOptions = {}) =>
    request<TodayRoadmaps>(
      `/roadmap/today?date=${encodeURIComponent(date)}`,
      {},
      options,
      decodeTodayRoadmaps,
    ),
  createRoadmapStage: (
    projectId: string,
    data: RoadmapStageInput,
    keyOrOptions: string | IdempotentRequestOptions = newIdempotencyKey(),
    requestOptions: ApiRequestOptions = {},
  ) => {
    const write = idempotentRequest(keyOrOptions, requestOptions);
    return request<RoadmapStage>(
      `/projects/${encodeURIComponent(projectId)}/roadmap/stages`,
      {
        method: "POST",
        headers: { "idempotency-key": write.key },
        body: JSON.stringify(data),
      },
      write.options,
      decodeRoadmapStage,
    );
  },
  updateRoadmapStage: (
    stageId: string,
    patch: RoadmapStagePatch,
    options: RoadmapStageMutationOptions,
  ) =>
    request<RoadmapStage>(
      `/roadmap/stages/${encodeURIComponent(stageId)}`,
      {
        method: "PATCH",
        headers: mutationHeaders(options),
        body: JSON.stringify({
          ...patch,
          base_version: options.baseVersion,
        }),
      },
      options,
      decodeRoadmapStage,
    ),
  createRoadmapTask: (
    stageId: string,
    data: TaskInput,
    keyOrOptions: string | IdempotentRequestOptions = newIdempotencyKey(),
    requestOptions: ApiRequestOptions = {},
  ) => {
    const write = idempotentRequest(keyOrOptions, requestOptions);
    return request<Task>(
      `/roadmap/stages/${encodeURIComponent(stageId)}/tasks`,
      {
        method: "POST",
        headers: { "idempotency-key": write.key },
        body: JSON.stringify(data),
      },
      write.options,
      decodeTask,
    );
  },

  /**
   * Projects, timer, the filtered task page, and the yesterday/today/tomorrow
   * plans in one round trip. Callers fall back to the individual reads when
   * `isMissingEndpointError` reports an older deployment.
   */
  bootstrap: (
    date: string,
    filters: TaskFilters = {},
    options: ApiRequestOptions = {},
  ) => {
    const query = new URLSearchParams(taskQuery(filters).replace(/^\?/, ""));
    query.set("date", date);
    return request<BootstrapResponse>(
      `/bootstrap?${query.toString()}`,
      {},
      options,
      decodeBootstrap,
    );
  },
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
    const initialCursor = filters.cursor ?? null;
    const traversal: TaskPaginationTraversal = {
      offset: Math.max(0, filters.offset ?? 0),
      cursor: initialCursor,
      useOffset: initialCursor === null && filters.offset !== undefined,
      seenCursors: new Set(initialCursor === null ? [] : [initialCursor]),
    };
    const tasksById = new Map<string, Task>();
    const traversalDeadline = options.deadline
      ?? Date.now() + (options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS);
    const pageOptions = { ...options, deadline: traversalDeadline };

    for (;;) {
      const pageFilters: TaskFilters = {
        ...filters,
        limit: pageSize,
      };
      if (traversal.cursor !== null) {
        pageFilters.cursor = traversal.cursor;
        delete pageFilters.offset;
      } else if (traversal.useOffset) {
        pageFilters.offset = traversal.offset;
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
      if (!advanceTaskPagination(traversal, page, pageSize)) break;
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
  updateTask: async (
    id: string,
    data: TaskPatch,
    options: TaskMutationOptions,
  ) =>
    request<Task>(`/tasks/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: mutationHeaders(options),
      body: JSON.stringify(taskMutationBody(data, options)),
    }, options, decodeTask),
  deleteTask: async (id: string, options: TaskMutationOptions) => {
    const query = `?base_version=${
      encodeURIComponent(requiredBaseVersion(options.baseVersion))
    }`;
    return request<void>(`/tasks/${encodeURIComponent(id)}${query}`, {
      method: "DELETE",
      headers: mutationHeaders(options),
    }, options);
  },
  complete: async (
    id: string,
    completed: boolean,
    options: TaskMutationOptions,
  ) =>
    request<Task>(`/tasks/${encodeURIComponent(id)}/completion`, {
      method: "POST",
      headers: mutationHeaders(options),
      body: JSON.stringify({
        completed,
        base_version: requiredBaseVersion(options.baseVersion),
      }),
    }, options, decodeTask),

  timer: (options: ApiRequestOptions = {}) =>
    request<TimerSnapshot>(
      "/timers/current",
      {},
      options,
      decodeTimerSnapshot,
    ),
  timerAction: (
    action: "start" | "pause" | "resume" | "stop",
    taskId?: string,
    options?: TimerActionOptions,
  ) => {
    if (!options || !isIntegerAtLeast(options.baseRevision, 0)) {
      throw new RangeError(
        "A non-negative baseRevision is required for timer actions",
      );
    }
    if (!isTimestamp(options.effectiveAt)) {
      throw new RangeError(
        "A valid effectiveAt timestamp is required for timer actions",
      );
    }
    if (!isIntegerAtLeast(options.effectiveElapsedSeconds, 0)) {
      throw new RangeError(
        "A non-negative effectiveElapsedSeconds is required for timer actions",
      );
    }
    if (action === "start" && options.expectedTimerId !== null) {
      throw new RangeError("Starting a timer must explicitly expect no timer");
    }
    if (
      action !== "start"
      && !isUuid(options.expectedTimerId)
    ) {
      throw new RangeError(
        "Pause, resume, and stop must name the expected timer",
      );
    }
    const write = idempotentRequest(options);
    return request<TimerSnapshot>(`/timers/${action}`, {
      method: "POST",
      headers: { "idempotency-key": write.key },
      body: JSON.stringify({
        ...(action === "start" && taskId ? { task_id: taskId } : {}),
        expected_timer_id: options.expectedTimerId,
        base_revision: options.baseRevision,
        effective_at: options.effectiveAt,
        effective_elapsed_seconds: options.effectiveElapsedSeconds,
      }),
    }, write.options, decodeTimerSnapshot);
  },

  daily: (date?: string, options: ApiRequestOptions = {}) =>
    request<Report>(
      `/reports/daily${date ? `?date=${encodeURIComponent(date)}` : ""}`,
      {},
      options,
      decodeDailyReport,
    ),
  weekly: (weekStart?: string, options: ApiRequestOptions = {}) =>
    request<Report>(
      `/reports/weekly${weekStart ? `?week_start=${encodeURIComponent(weekStart)}` : ""}`,
      {},
      options,
      decodeWeeklyReport,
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
      decodeTaskActivityReport,
    );
  },
};
