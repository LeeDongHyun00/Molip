import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  ApiConnectionError,
  ApiError,
  api,
  newIdempotencyKey,
  type Project,
  type Report,
  type ReportPeriod,
  type Task,
  type TaskActivityReport,
  type TaskFilters,
  type TaskInput,
  type Timer,
  type TimerSnapshot,
  type User,
} from "./api";
import {
  addIsoDate,
  dayOffsetAfterDrag,
  elapsedFromServerObservation,
  formatDateTimeInTimeZone,
  formatDuration,
  importantTasksTop4,
  isValidTimeZone,
  snapshotElapsedSeconds,
  shiftReportAnchor,
  todayInTimeZone,
} from "./domain.js";
import {
  countdownProgress,
  countdownSeconds,
  timerDocumentTitle,
} from "./focus.js";
import {
  ScheduleDateControl,
  TimeRangeField,
} from "./ScheduleFields";
import {
  addMinutesToClock,
  parseIsoDate,
  plannedMinutesBetween,
  plannedTaskMinutes,
} from "./schedule.js";
import {
  canonicalReportAnchor,
  reportCacheKey,
  reportNavigationLabel,
  reportPrefetchPlan,
} from "./reportCache.js";
import {
  documentPipHelp,
  openPet,
  supportsDocumentPip,
  type PetWindowController,
} from "./pet";
import {
  hasGoogleIdentityClient,
  renderGoogleIdentityButton,
} from "./googleIdentity";
import {
  optimisticTimer,
  timerMutationApplied,
} from "./timerState";

type CompletionFilter = "all" | "open" | "done";
type AppView = "today" | "inbox" | "calendar" | "focus" | "settings";

interface Filters {
  today: boolean;
  q: string;
  completion: CompletionFilter;
  projectId: string;
  priority: string;
  dueFrom: string;
  dueTo: string;
}

const initialFilters: Filters = {
  today: false,
  q: "",
  completion: "all",
  projectId: "",
  priority: "",
  dueFrom: "",
  dueTo: "",
};

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return "알 수 없는 오류가 발생했습니다.";
}

function apiFilters(filters: Filters): TaskFilters {
  return {
    today: filters.today || undefined,
    q: filters.q || undefined,
    completed:
      filters.completion === "all" ? undefined : filters.completion === "done",
    project_id: filters.projectId || undefined,
    priority: filters.priority === "" ? undefined : Number(filters.priority),
    due_after: filters.dueFrom || undefined,
    due_before: filters.dueTo || undefined,
  };
}

function priorityName(priority: number): string {
  return ["없음", "낮음", "보통", "높음", "긴급"][priority] ?? String(priority);
}

function taskToInput(task: Task, timezone: string): TaskInput {
  const startTime = task.start_time ?? "09:00";
  const endTime = task.end_time
    ?? addMinutesToClock(startTime, Math.max(1, plannedTaskMinutes(task)))
    ?? "09:30";
  return {
    project_id: task.project_id,
    title: task.title,
    notes: task.notes,
    estimate_minutes: plannedTaskMinutes(task),
    priority: task.priority,
    due_at: task.due_at,
    scheduled_date: task.scheduled_date ?? todayInTimeZone(timezone),
    start_time: startTime,
    end_time: endTime,
  };
}

function isUnknownTimerMutationError(error: unknown): boolean {
  return error instanceof ApiConnectionError
    || (error instanceof ApiError && (error.status === 408 || error.status >= 500));
}

interface AuthScreenProps {
  initialError: string;
  onAuthenticate(
    mode: "login" | "register",
    email: string,
    password: string,
    timezone: string,
  ): Promise<void>;
  onGoogleCredential(token: string, nonce: string): Promise<void>;
  onGoogle(): Promise<void>;
}

function AuthScreen({
  initialError,
  onAuthenticate,
  onGoogleCredential,
  onGoogle,
}: AuthScreenProps) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [timezone, setTimezone] = useState(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Seoul",
  );
  const [error, setError] = useState(initialError);
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [googleIdentityUnavailable, setGoogleIdentityUnavailable] =
    useState(false);
  const googleButton = useRef<HTMLDivElement | null>(null);
  const useGoogleIdentity =
    hasGoogleIdentityClient() && !googleIdentityUnavailable;

  useEffect(() => setError(initialError), [initialError]);
  useEffect(() => {
    const parent = googleButton.current;
    if (!parent || !useGoogleIdentity) return;

    let disposed = false;
    let cleanup: () => void = () => undefined;
    void renderGoogleIdentityButton(parent, (credential, nonce) => {
      setGoogleBusy(true);
      setError("");
      void onGoogleCredential(credential, nonce)
        .catch((nextError) => setError(errorMessage(nextError)))
        .finally(() => setGoogleBusy(false));
    })
      .then((nextCleanup) => {
        if (disposed) nextCleanup();
        else cleanup = nextCleanup;
      })
      .catch((nextError) => {
        if (disposed) return;
        setError(errorMessage(nextError));
        setGoogleIdentityUnavailable(true);
      });

    return () => {
      disposed = true;
      cleanup();
    };
  }, [onGoogleCredential, useGoogleIdentity]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (mode === "register" && !isValidTimeZone(timezone.trim())) {
        throw new Error("올바른 IANA 시간대를 입력하세요. 예: Asia/Seoul");
      }
      await onAuthenticate(mode, email.trim(), password, timezone.trim());
    } catch (nextError) {
      setError(errorMessage(nextError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-shell">
      <section className="auth-story" aria-hidden="true">
        <div className="auth-brand">
          <span className="brand-mark">
            <img src="/assets/figma/brand-mark.svg" alt="" />
          </span>
          <span>몰입</span>
        </div>
        <div className="auth-story-copy">
          <h1>해야 할 일은 선명하게.<br />집중은 조용하게.</h1>
        </div>
        <div className="auth-focus-preview">
          <span>오늘의 집중</span>
          <strong>48:12</strong>
          <div><i /></div>
        </div>
      </section>
      <section className="auth-panel" aria-labelledby="auth-title">
        <div className="auth-mobile-brand">
          <span className="brand-mark">
            <img src="/assets/figma/brand-mark.svg" alt="" />
          </span>
          <span>몰입</span>
        </div>
        <h1 id="auth-title">{mode === "login" ? "로그인" : "계정 만들기"}</h1>
        {useGoogleIdentity ? (
          <div
            className="google-identity-button"
            ref={googleButton}
            aria-label="Google로 계속하기"
            aria-busy={googleBusy}
          >
            <span>Google 로그인 준비 중…</span>
          </div>
        ) : (
          <button
            className="google-button"
            type="button"
            disabled={busy || googleBusy}
            aria-busy={googleBusy}
            onClick={() => {
              setGoogleBusy(true);
              setError("");
              void onGoogle().catch((nextError) => {
                setError(errorMessage(nextError));
                setGoogleBusy(false);
              });
            }}
          >
            <span aria-hidden="true">G</span>
            {googleBusy ? "Google로 이동 중…" : "Google로 계속하기"}
          </button>
        )}
        <div className="auth-divider"><span>또는 이메일로</span></div>
        <div className="auth-tabs" role="group" aria-label="계정 동작 선택">
          <button
            type="button"
            aria-pressed={mode === "login"}
            onClick={() => setMode("login")}
          >
            로그인
          </button>
          <button
            type="button"
            aria-pressed={mode === "register"}
            onClick={() => setMode("register")}
          >
            계정 만들기
          </button>
        </div>
        {error ? <p role="alert" className="error">{error}</p> : null}
        <form onSubmit={submit} aria-busy={busy}>
          <label>
            이메일
            <input
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
          <label>
            비밀번호
            <input
              type="password"
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              minLength={12}
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>
          {mode === "register" ? (
            <label>
              시간대 (IANA 이름)
              <input
                required
                value={timezone}
                onChange={(event) => setTimezone(event.target.value)}
                aria-describedby="timezone-help"
              />
              <small id="timezone-help">예: Asia/Seoul. 오늘 및 주간 경계 계산에 사용됩니다.</small>
            </label>
          ) : null}
          <button className="primary-button auth-submit" type="submit" disabled={busy || googleBusy}>
            {busy ? "처리 중…" : mode === "login" ? "로그인" : "계정 만들기"}
          </button>
        </form>
        <p className="auth-footnote">
          계속하면 <a href="/terms">서비스 이용약관</a>과{" "}
          <a href="/privacy">개인정보 처리방침</a>을 확인하고 동의하는 것으로
          봅니다.
        </p>
      </section>
    </main>
  );
}

function AccountSettings({
  user,
  busy,
  onUpdate,
}: {
  user: User;
  busy: boolean;
  onUpdate(timezone: string): Promise<void>;
}) {
  const [timezone, setTimezone] = useState(user.timezone);
  const [error, setError] = useState("");
  useEffect(() => setTimezone(user.timezone), [user.timezone]);

  return (
    <div className="account-settings">
      <span>{user.email}</span>
      <form
        className="account-form"
        onSubmit={async (event) => {
          event.preventDefault();
          const nextTimezone = timezone.trim();
          if (!isValidTimeZone(nextTimezone)) {
            setError("올바른 IANA 시간대를 입력하세요.");
            return;
          }
          setError("");
          await onUpdate(nextTimezone);
        }}
      >
        <label>
          계정 시간대
          <input
            value={timezone}
            required
            aria-invalid={Boolean(error)}
            aria-describedby={error ? "account-timezone-error" : undefined}
            onChange={(event) => setTimezone(event.target.value)}
          />
        </label>
        <button disabled={busy || timezone.trim() === user.timezone}>시간대 저장</button>
      </form>
      {error ? <small id="account-timezone-error" className="error" role="alert">{error}</small> : null}
    </div>
  );
}

interface ProjectSectionProps {
  projects: Project[];
  busy: boolean;
  onCreate(name: string, idempotencyKey: string): Promise<boolean>;
  onUpdate(project: Project, name: string): Promise<void>;
  onDelete(project: Project): Promise<void>;
}

function ProjectSection({
  projects,
  busy,
  onCreate,
  onUpdate,
  onDelete,
}: ProjectSectionProps) {
  const [name, setName] = useState("");
  const [createKey, setCreateKey] = useState(newIdempotencyKey);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    if (await onCreate(trimmed, createKey)) {
      setName("");
      setCreateKey(newIdempotencyKey());
    }
  }

  return (
    <section className="panel" aria-labelledby="projects-title">
      <h2 id="projects-title">프로젝트</h2>
      <form className="inline-form" onSubmit={create}>
        <label>
          새 프로젝트 이름
          <input
            required
            maxLength={100}
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              setCreateKey(newIdempotencyKey());
            }}
          />
        </label>
        <button disabled={busy}>추가</button>
      </form>
      {projects.length === 0 ? <p>아직 프로젝트가 없습니다.</p> : null}
      <ul className="plain-list">
        {projects.map((project) => (
          <ProjectRow
            key={project.id}
            project={project}
            busy={busy}
            onUpdate={onUpdate}
            onDelete={onDelete}
          />
        ))}
      </ul>
    </section>
  );
}

function ProjectRow({
  project,
  busy,
  onUpdate,
  onDelete,
}: {
  project: Project;
  busy: boolean;
  onUpdate(project: Project, name: string): Promise<void>;
  onDelete(project: Project): Promise<void>;
}) {
  const [name, setName] = useState(project.name);
  useEffect(() => setName(project.name), [project.name]);

  return (
    <li>
      <form
        className="inline-form"
        onSubmit={async (event) => {
          event.preventDefault();
          if (name.trim() && name.trim() !== project.name) {
            await onUpdate(project, name.trim());
          }
        }}
      >
        <label className="visually-hidden" htmlFor={`project-${project.id}`}>
          {project.name} 이름
        </label>
        <input
          id={`project-${project.id}`}
          maxLength={100}
          required
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <button disabled={busy || !name.trim() || name.trim() === project.name}>저장</button>
        <button
          className="danger"
          type="button"
          disabled={busy}
          onClick={() => void onDelete(project)}
        >
          삭제
        </button>
      </form>
    </li>
  );
}

interface TaskFormFieldsProps {
  idPrefix: string;
  projects: Project[];
  values: TaskInput;
  showDateControl?: boolean;
  onChange(values: TaskInput): void;
}

function TaskFormFields({
  idPrefix,
  projects,
  values,
  showDateControl = true,
  onChange,
}: TaskFormFieldsProps) {
  const startTime = values.start_time ?? "09:00";
  const endTime = values.end_time ?? "09:30";

  function updateTimes(nextStartTime: string, nextEndTime: string) {
    const estimateMinutes = plannedMinutesBetween(nextStartTime, nextEndTime);
    onChange({
      ...values,
      start_time: nextStartTime,
      end_time: nextEndTime,
      due_at: null,
      estimate_minutes: estimateMinutes ?? values.estimate_minutes,
    });
  }

  return (
    <div className="form-grid">
      <label className="wide" htmlFor={`${idPrefix}-title`}>
        제목
        <input
          id={`${idPrefix}-title`}
          required
          maxLength={300}
          value={values.title}
          onChange={(event) => onChange({ ...values, title: event.target.value })}
        />
      </label>
      <label htmlFor={`${idPrefix}-project`}>
        프로젝트
        <select
          id={`${idPrefix}-project`}
          value={values.project_id ?? ""}
          onChange={(event) =>
            onChange({ ...values, project_id: event.target.value || null })
          }
        >
          <option value="">없음</option>
          {projects.map((project) => (
            <option key={project.id} value={project.id}>{project.name}</option>
          ))}
        </select>
      </label>
      <label htmlFor={`${idPrefix}-priority`}>
        우선순위
        <select
          id={`${idPrefix}-priority`}
          value={values.priority ?? 0}
          onChange={(event) => onChange({ ...values, priority: Number(event.target.value) })}
        >
          <option value="0">없음</option>
          <option value="1">낮음</option>
          <option value="2">보통</option>
          <option value="3">높음</option>
          <option value="4">긴급</option>
        </select>
      </label>
      {showDateControl && values.scheduled_date ? (
        <div className="form-schedule-date wide">
          <span>날짜</span>
          <ScheduleDateControl
            compact
            value={values.scheduled_date}
            onChange={(scheduledDate) =>
              onChange({ ...values, scheduled_date: scheduledDate, due_at: null })
            }
          />
        </div>
      ) : null}
      <div className="form-time-range wide">
        <TimeRangeField
          idPrefix={`${idPrefix}-time`}
          startTime={startTime}
          endTime={endTime}
          onChange={updateTimes}
        />
      </div>
      <label className="wide" htmlFor={`${idPrefix}-notes`}>
        메모
        <textarea
          id={`${idPrefix}-notes`}
          rows={2}
          maxLength={5000}
          value={values.notes ?? ""}
          onChange={(event) => onChange({ ...values, notes: event.target.value })}
        />
      </label>
    </div>
  );
}

function NewTaskForm({
  projects,
  today,
  busy,
  onCreate,
  onCreated,
}: {
  projects: Project[];
  today: string;
  busy: boolean;
  onCreate(task: TaskInput, idempotencyKey: string): Promise<boolean>;
  onCreated?(): void;
}) {
  const emptyTask = useCallback(
    (): TaskInput => ({
      title: "",
      project_id: null,
      notes: "",
      estimate_minutes: 30,
      priority: 2,
      due_at: null,
      scheduled_date: today,
      start_time: "09:00",
      end_time: "09:30",
    }),
    [today],
  );
  const [values, setValues] = useState<TaskInput>(emptyTask);
  const [createKey, setCreateKey] = useState(newIdempotencyKey);

  useEffect(() => {
    setValues((current) => {
      const pristine = !current.title && !current.notes;
      return pristine
        ? { ...current, scheduled_date: today }
        : current;
    });
    setCreateKey(newIdempotencyKey());
  }, [today]);

  const dateParts = parseIsoDate(values.scheduled_date);
  const plannedMinutes = plannedMinutesBetween(
    values.start_time,
    values.end_time,
  );

  return (
    <section className="task-composer" aria-labelledby="new-task-heading">
      <h2 id="new-task-heading">
        새 할 일을 {dateParts ? `${dateParts.month}월 ${dateParts.day}일에` : ""} 추가
      </h2>
      <ScheduleDateControl
        value={values.scheduled_date ?? today}
        onChange={(scheduledDate) => {
          setValues((current) => ({
            ...current,
            scheduled_date: scheduledDate,
            due_at: null,
          }));
          setCreateKey(newIdempotencyKey());
        }}
      />
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          if (
            plannedMinutes !== null
            && await onCreate({
              ...values,
              title: values.title.trim(),
              estimate_minutes: plannedMinutes,
            }, createKey)
          ) {
            setValues(emptyTask());
            setCreateKey(newIdempotencyKey());
            onCreated?.();
          }
        }}
      >
        <TaskFormFields
          idPrefix="new-task"
          projects={projects}
          values={values}
          showDateControl={false}
          onChange={(nextValues) => {
            setValues(nextValues);
            setCreateKey(newIdempotencyKey());
          }}
        />
        <button
          className="primary-button"
          disabled={busy || !values.title.trim() || plannedMinutes === null}
        >
          할 일 추가
        </button>
      </form>
    </section>
  );
}

function TaskFiltersForm({
  projects,
  filters,
  busy,
  onApply,
}: {
  projects: Project[];
  filters: Filters;
  busy: boolean;
  onApply(filters: Filters): Promise<void>;
}) {
  const [draft, setDraft] = useState(filters);

  useEffect(() => setDraft(filters), [filters]);

  return (
    <form
      className="filter-form"
      aria-label="할 일 검색 및 필터"
      onSubmit={(event) => {
        event.preventDefault();
        void onApply(draft);
      }}
    >
      <div className="find-search-control">
        <img src="/assets/figma/nav-search.svg" alt="" />
        <label className="visually-hidden" htmlFor="find-query">할 일 검색</label>
        <input
          id="find-query"
          type="search"
          placeholder="제목이나 메모로 찾기"
          autoComplete="off"
          value={draft.q}
          onChange={(event) => setDraft({ ...draft, q: event.target.value })}
        />
        {draft.q ? (
          <button
            type="button"
            className="find-search-clear"
            aria-label="검색어 지우기"
            onClick={() => setDraft({ ...draft, q: "" })}
          >
            ×
          </button>
        ) : null}
      </div>
      <div className="find-filter-row">
        <label>
          <span>프로젝트</span>
          <select
            value={draft.projectId}
            onChange={(event) => setDraft({ ...draft, projectId: event.target.value })}
          >
            <option value="">전체</option>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>{project.name}</option>
            ))}
          </select>
        </label>
        <label>
          <span>상태</span>
          <select
            value={draft.completion}
            onChange={(event) =>
              setDraft({ ...draft, completion: event.target.value as CompletionFilter })
            }
          >
            <option value="all">전체</option>
            <option value="open">미완료</option>
            <option value="done">완료</option>
          </select>
        </label>
        <label>
          <span>우선순위</span>
          <select
            value={draft.priority}
            onChange={(event) => setDraft({ ...draft, priority: event.target.value })}
          >
            <option value="">전체</option>
            <option value="0">없음</option>
            <option value="1">낮음</option>
            <option value="2">보통</option>
            <option value="3">높음</option>
            <option value="4">긴급</option>
          </select>
        </label>
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={draft.today}
            onChange={(event) => setDraft({ ...draft, today: event.target.checked })}
          />
          오늘
        </label>
        <div className="button-row">
          <button className="find-submit" disabled={busy}>
            {busy ? "찾는 중…" : "찾기"}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              const cleared = { ...initialFilters };
              setDraft(cleared);
              void onApply(cleared);
            }}
          >
            초기화
          </button>
        </div>
      </div>
    </form>
  );
}

interface TaskListProps {
  title?: string;
  tasks: Task[];
  projects: Project[];
  timezone: string;
  currentTimer: Timer | null;
  selectedTaskId: string | null;
  busy: boolean;
  onSelect(task: Task): void;
  onComplete(task: Task, completed: boolean): Promise<void>;
  onStart(task: Task): Promise<void>;
}

function TaskList(props: TaskListProps) {
  const openCount = props.tasks.filter((task) => !task.completed_at).length;
  const completedCount = props.tasks.length - openCount;
  const estimatedMinutes = props.tasks.reduce(
    (sum, task) => sum + (task.completed_at ? 0 : plannedTaskMinutes(task)),
    0,
  );
  const completionRatio = props.tasks.length
    ? Math.round((completedCount / props.tasks.length) * 100)
    : 0;

  return (
    <section className="today-list" aria-labelledby="tasks-title">
      <div className="list-heading">
        <div>
          <h2 id="tasks-title">{props.title ?? "할 일"}</h2>
          <p>{openCount}개 남음 · 예상 {estimatedMinutes}분</p>
        </div>
        <div
          className="list-progress"
          aria-label={`전체 ${props.tasks.length}개 중 ${completedCount}개 완료`}
        >
          <span>
            {props.tasks.length
              ? `${completedCount}/${props.tasks.length} 완료`
              : "계획 없음"}
          </span>
          <span className="list-progress-track" aria-hidden="true">
            <span style={{ width: `${completionRatio}%` }} />
          </span>
        </div>
      </div>
      {props.tasks.length === 0 ? (
        <div className="empty-state">
          <span aria-hidden="true">✓</span>
          <h3>할 일이 없습니다</h3>
        </div>
      ) : null}
      <ul className="quiet-task-list">
        {props.tasks.map((task) => <TaskRow key={task.id} task={task} {...props} />)}
      </ul>
    </section>
  );
}

type DayOffset = -1 | 0 | 1;

function relativeDayName(offset: DayOffset): "어제" | "오늘" | "내일" {
  if (offset < 0) return "어제";
  if (offset > 0) return "내일";
  return "오늘";
}

function DaySwitchButton({
  direction,
  offset,
  date,
  tasks,
  onSelect,
}: {
  direction: "previous" | "next";
  offset: DayOffset;
  date: string;
  tasks: Task[];
  onSelect(offset: DayOffset): void;
}) {
  const name = relativeDayName(offset);
  return (
    <button
      type="button"
      className={`day-switch-button day-switch-${direction}`}
      onClick={() => onSelect(offset)}
      aria-label={`${name} 계획 보기`}
    >
      <span className="day-switch-chevron" aria-hidden="true" />
      <span className="day-switch-copy">
        <small>{name}</small>
        <strong>
          {formatCivilDate(date, {
            month: "short",
            day: "numeric",
            weekday: "short",
          })}
        </strong>
      </span>
      <span className="day-switch-count">{tasks.length}</span>
    </button>
  );
}

function DayPlanner({
  dayOffset,
  dates,
  plans,
  taskListProps,
  onDayChange,
}: {
  dayOffset: DayOffset;
  dates: Record<DayOffset, string>;
  plans: Record<string, Task[]>;
  taskListProps: Omit<TaskListProps, "title" | "tasks">;
  onDayChange(offset: DayOffset): void;
}) {
  const dragStart = useRef<{ x: number; y: number } | null>(null);
  const suppressClick = useRef(false);
  const [dragX, setDragX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const currentTasks = plans[dates[dayOffset]] ?? [];
  const previousOffset = dayOffset > -1
    ? (dayOffset - 1) as DayOffset
    : null;
  const nextOffset = dayOffset < 1
    ? (dayOffset + 1) as DayOffset
    : null;

  function finishDrag(event: ReactPointerEvent<HTMLElement>) {
    const start = dragStart.current;
    if (!start) return;
    const distance = event.clientX - start.x;
    suppressClick.current = Math.abs(distance) > 8;
    dragStart.current = null;
    setDragging(false);
    setDragX(0);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    const targetOffset = dayOffsetAfterDrag(
      dayOffset,
      distance,
      event.currentTarget.clientWidth,
    );
    if (targetOffset !== dayOffset) onDayChange(targetOffset);
  }

  return (
    <section
      className={`day-planner ${dragging ? "is-dragging" : ""}`}
      aria-label={`${relativeDayName(dayOffset)} 계획`}
      aria-roledescription="날짜 계획 캐러셀"
      aria-describedby="day-planner-help"
      tabIndex={0}
      style={{ "--day-drag-x": `${dragX}px` } as CSSProperties}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "ArrowLeft" && previousOffset !== null) {
          event.preventDefault();
          onDayChange(previousOffset);
        }
        if (event.key === "ArrowRight" && nextOffset !== null) {
          event.preventDefault();
          onDayChange(nextOffset);
        }
        if (event.key === "Home" && dayOffset !== 0) {
          event.preventDefault();
          onDayChange(0);
        }
      }}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        const target = event.target as HTMLElement;
        if (target.closest("button, a, input, select, textarea, label")) return;
        dragStart.current = { x: event.clientX, y: event.clientY };
        suppressClick.current = false;
      }}
      onPointerMove={(event) => {
        const start = dragStart.current;
        if (!start) return;
        const x = event.clientX - start.x;
        const y = event.clientY - start.y;
        if (Math.abs(y) > Math.abs(x) && Math.abs(y) > 10) {
          dragStart.current = null;
          setDragging(false);
          setDragX(0);
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
          }
          return;
        }
        if (Math.abs(x) <= 6) return;
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.setPointerCapture(event.pointerId);
        }
        setDragging(true);
        setDragX(Math.max(-140, Math.min(140, x)));
      }}
      onPointerUp={finishDrag}
      onPointerCancel={(event) => {
        dragStart.current = null;
        setDragging(false);
        setDragX(0);
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
      }}
      onClickCapture={(event) => {
        if (!suppressClick.current) return;
        event.preventDefault();
        event.stopPropagation();
        suppressClick.current = false;
      }}
    >
      <span className="visually-hidden" id="day-planner-help">
        좌우로 드래그하거나, 캐러셀 자체에 초점을 맞춘 뒤 왼쪽·오른쪽
        방향키로 어제와 내일 계획을 볼 수 있습니다. Home 키는 오늘로
        돌아옵니다.
      </span>
      <span className="visually-hidden" aria-live="polite">
        {relativeDayName(dayOffset)} 계획, 업무 {currentTasks.length}개
      </span>
      <nav className="day-switcher" aria-label="날짜 계획 이동">
        {previousOffset !== null ? (
          <DaySwitchButton
            direction="previous"
            offset={previousOffset}
            date={dates[previousOffset]}
            tasks={plans[dates[previousOffset]] ?? []}
            onSelect={onDayChange}
          />
        ) : <span className="day-switch-spacer" aria-hidden="true" />}
        <div className="day-switch-current">
          <span>{relativeDayName(dayOffset)}</span>
          <strong>
            {formatCivilDate(dates[dayOffset], {
              year: "numeric",
              month: "long",
              day: "numeric",
              weekday: "short",
            })}
          </strong>
        </div>
        {nextOffset !== null ? (
          <DaySwitchButton
            direction="next"
            offset={nextOffset}
            date={dates[nextOffset]}
            tasks={plans[dates[nextOffset]] ?? []}
            onSelect={onDayChange}
          />
        ) : <span className="day-switch-spacer" aria-hidden="true" />}
      </nav>
      <div className="day-current-panel">
        <TaskList
          {...taskListProps}
          title={`${relativeDayName(dayOffset)}의 할 일`}
          tasks={currentTasks}
        />
      </div>
    </section>
  );
}

function TaskRow({
  task,
  projects,
  timezone,
  currentTimer,
  selectedTaskId,
  busy,
  onSelect,
  onComplete,
  onStart,
}: TaskListProps & { task: Task }) {
  const project = projects.find((item) => item.id === task.project_id);
  const isTimed = currentTimer?.task_id === task.id;
  const isSelected = selectedTaskId === task.id;
  const timeRange = task.start_time && task.end_time
    ? `${task.start_time.slice(0, 5)}–${task.end_time.slice(0, 5)}`
    : "";
  const schedule = task.scheduled_date
    ? [
        formatCivilDate(task.scheduled_date, { month: "short", day: "numeric" }),
        timeRange,
      ].filter(Boolean).join(" · ")
    : task.due_at
      ? formatDateTimeInTimeZone(task.due_at, timezone)
      : "";

  return (
    <li
      className={[
        "quiet-task-row",
        task.completed_at ? "is-completed" : "",
        isSelected ? "is-selected" : "",
        isTimed ? "is-timed" : "",
        `priority-${task.priority}`,
      ].filter(Boolean).join(" ")}
      data-task-id={task.id}
    >
      <label className="task-check">
        <span className="visually-hidden">
          {task.title} {task.completed_at ? "완료 취소" : "완료"}
        </span>
        <input
          type="checkbox"
          checked={Boolean(task.completed_at)}
          disabled={busy}
          onChange={(event) => void onComplete(task, event.target.checked)}
        />
        <span aria-hidden="true" />
      </label>
      <button
        type="button"
        className="task-row-main"
        aria-pressed={isSelected}
        onClick={() => onSelect(task)}
      >
        <span className="task-copy">
          <span className="task-title-line">
            <strong>{task.title}</strong>
            {isTimed ? (
              <span className="active-task-indicator">
                <i aria-hidden="true" />
                집중 중
              </span>
            ) : null}
          </span>
          <span className="task-subline">
            <span>{project?.name ?? "개인"}</span>
            {task.priority > 0 ? (
              <span className={`task-priority priority-${task.priority}`}>
                <i aria-hidden="true" />
                {priorityName(task.priority)}
              </span>
            ) : null}
            {schedule ? <span>{schedule}</span> : null}
          </span>
        </span>
        <span className="task-duration">
          <span>{plannedTaskMinutes(task)}분</span>
          {task.tracked_seconds > 0 ? <small>{formatDuration(task.tracked_seconds)} 기록</small> : null}
        </span>
      </button>
      <button
        type="button"
        className="task-focus-action"
        aria-label={`${task.title} 집중 시작`}
        disabled={busy || Boolean(currentTimer) || Boolean(task.completed_at)}
        onClick={() => void onStart(task)}
      >
        <span className="task-focus-icon" aria-hidden="true" />
        <span>{isTimed ? "진행 중" : "집중"}</span>
      </button>
    </li>
  );
}

function QuickEditPanel({
  task,
  projects,
  timezone,
  currentTimer,
  busy,
  onClose,
  onUpdate,
  onDelete,
  onStart,
}: {
  task: Task | null;
  projects: Project[];
  timezone: string;
  currentTimer: Timer | null;
  busy: boolean;
  onClose(): void;
  onUpdate(id: string, task: TaskInput): Promise<Task | null>;
  onDelete(task: Task): Promise<void>;
  onStart(task: Task): Promise<void>;
}) {
  const [editing, setEditing] = useState<TaskInput | null>(
    task ? taskToInput(task, timezone) : null,
  );

  useEffect(
    () => setEditing(task ? taskToInput(task, timezone) : null),
    [task, timezone],
  );
  useEffect(() => {
    const closeWithEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && task) onClose();
    };
    window.addEventListener("keydown", closeWithEscape);
    return () => window.removeEventListener("keydown", closeWithEscape);
  }, [onClose, task]);

  if (!task || !editing) {
    return (
      <aside className="quick-panel quick-panel-empty" aria-label="선택한 할 일 상세">
        <div className="panel-empty-orbit" aria-hidden="true"><span>●</span></div>
        <h2>할 일을 선택하세요</h2>
      </aside>
    );
  }

  const isTimed = currentTimer?.task_id === task.id;
  const editingPlannedMinutes = plannedMinutesBetween(
    editing.start_time,
    editing.end_time,
  );
  const editedTaskInput = editingPlannedMinutes === null
    ? null
    : {
        ...editing,
        title: editing.title.trim(),
        estimate_minutes: editingPlannedMinutes,
      };

  return (
    <aside className="quick-panel" aria-labelledby="quick-panel-title">
      <div className="quick-panel-heading">
        <h2 id="quick-panel-title">빠른 편집</h2>
        <button type="button" className="icon-button" onClick={onClose} aria-label="빠른 편집 닫기">
          ×
        </button>
      </div>
      <form
        className="quick-edit-form"
        onSubmit={async (event) => {
          event.preventDefault();
          if (!editedTaskInput) return;
          await onUpdate(task.id, editedTaskInput);
        }}
      >
        <div className="quick-edit-scroll">
          <TaskFormFields
            idPrefix={`quick-${task.id}`}
            projects={projects}
            values={editing}
            onChange={setEditing}
          />
          <div className="quick-summary">
            <span>예상 집중</span>
            <strong>
              {editingPlannedMinutes === null ? "확인 필요" : `${editingPlannedMinutes}분`}
            </strong>
            <small>저장된 집중 시간 {formatDuration(task.tracked_seconds)}</small>
          </div>
        </div>
        <div className="quick-edit-actions">
          <button
            type="submit"
            className="save-button"
            disabled={busy || !editing.title.trim() || editingPlannedMinutes === null}
          >
            변경 저장
          </button>
          <button
            type="button"
            className="focus-start-button"
            disabled={
              busy
              || Boolean(currentTimer)
              || Boolean(task.completed_at)
              || !editedTaskInput
            }
            onClick={() => {
              if (!editedTaskInput) return;
              void (async () => {
                const updated = await onUpdate(task.id, editedTaskInput);
                if (updated) await onStart(updated);
              })();
            }}
          >
            <img src="/assets/figma/icon-focus-blue.svg" alt="" />
            {isTimed
              ? "이 할 일에 집중 중"
              : currentTimer
                ? "다른 집중이 진행 중"
                : "저장 후 집중 시작"}
          </button>
          <button
            className="danger text-button"
            type="button"
            disabled={busy || isTimed}
            onClick={() => void onDelete(task)}
          >
            할 일 삭제
          </button>
        </div>
      </form>
    </aside>
  );
}

function TimerDock({
  view,
  timer,
  task,
  fallbackTask,
  elapsedSeconds,
  timerPending,
  startBlocked,
  onStart,
  onAction,
  onOpenFocus,
}: {
  view: AppView;
  timer: Timer | null;
  task: Task | undefined;
  fallbackTask: Task | null;
  elapsedSeconds: number;
  timerPending: boolean;
  startBlocked: boolean;
  onStart(task: Task): Promise<void>;
  onAction(action: "pause" | "resume" | "stop"): Promise<void>;
  onOpenFocus(): void;
}) {
  const dockTask = task ?? fallbackTask;
  const dockRemainingSeconds = countdownSeconds(
    plannedTaskMinutes(dockTask),
    timer ? elapsedSeconds : 0,
  );

  return (
    <section
      className={`timer-dock view-${view} ${timer ? "has-timer" : ""}`}
      aria-label="집중 타이머"
    >
      <button
        type="button"
        className="timer-task-copy"
        disabled={!timer}
        onClick={onOpenFocus}
      >
        <span>
          {timerPending
            ? "상태 동기화 중"
            : timer
              ? (timer.status === "running" ? "집중 중" : "일시정지")
              : "집중 준비"}
        </span>
        <strong>{dockTask?.title ?? "할 일을 선택하세요"}</strong>
      </button>
      <p className="timer-display" role="timer" aria-live="off">
        {dockTask ? formatDuration(dockRemainingSeconds) : "00:00:00"}
      </p>
      <div className="timer-actions">
        {timer ? (
          <>
            <button
              type="button"
              className="timer-primary"
              disabled={timerPending}
              onClick={() => void onAction(timer.status === "running" ? "pause" : "resume")}
              aria-label={timer.status === "running" ? "타이머 일시정지" : "타이머 재개"}
            >
              {timer.status === "running" ? "Ⅱ" : <img src="/assets/figma/icon-play-white.svg" alt="" />}
            </button>
            <button
              type="button"
              className="timer-stop"
              disabled={timerPending}
              onClick={() => void onAction("stop")}
            >
              종료
            </button>
          </>
        ) : (
          <button
            type="button"
            className="timer-primary"
            disabled={timerPending || startBlocked || !fallbackTask || Boolean(fallbackTask.completed_at)}
            onClick={() => fallbackTask && void onStart(fallbackTask)}
            aria-label={fallbackTask ? `${fallbackTask.title} 집중 시작` : "집중할 할 일을 선택하세요"}
          >
            <img src="/assets/figma/icon-play-white.svg" alt="" />
          </button>
        )}
      </div>
      <span className="visually-hidden" aria-live="polite">
        {timerPending
          ? "타이머 상태를 서버와 동기화하는 중"
          : timer
            ? `타이머 ${timer.status === "running" ? "진행 중" : "일시정지"}`
            : "활성 타이머 없음"}
      </span>
    </section>
  );
}

function PetPanel({
  task,
  timer,
  elapsedSeconds,
  controllerRef,
  open,
  onOpenChange,
}: {
  task: Task | undefined;
  timer: Timer | null;
  elapsedSeconds: number;
  controllerRef: React.MutableRefObject<PetWindowController | null>;
  open: boolean;
  onOpenChange(open: boolean): void;
}) {
  const [opening, setOpening] = useState(false);
  const [message, setMessage] = useState("");
  const mounted = useRef(true);
  const supported = supportsDocumentPip();
  const capabilityHelp = documentPipHelp();

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function launchPet() {
    if (opening) return;
    setOpening(true);
    setMessage("");
    try {
      controllerRef.current?.close();
      onOpenChange(false);
      const controller = await openPet(task, timer, elapsedSeconds, () => {
        controllerRef.current = null;
        onOpenChange(false);
      });
      controllerRef.current = controller;
      onOpenChange(true);
    } catch (error) {
      onOpenChange(false);
      if (mounted.current) {
        setMessage(`${errorMessage(error)} 페이지 안 펫은 계속 사용할 수 있습니다.`);
      }
    } finally {
      if (mounted.current) setOpening(false);
    }
  }

  return (
    <section className="panel" aria-labelledby="pet-title">
      <h2 id="pet-title">웹 펫 (실험)</h2>
      <div className="inline-pet" aria-label="페이지 안 웹 펫">
        <span aria-hidden="true">◖•ᴥ•◗</span>
        <p>
          {timer?.status === "running"
            ? "집중 중"
            : timer?.status === "paused"
              ? "일시정지"
              : "대기 중"}
        </p>
        <p>{task?.title ?? "할 일을 선택하세요"}</p>
        <p>{timer ? formatDuration(elapsedSeconds) : "00:00:00"}</p>
      </div>
      <button
        type="button"
        disabled={!supported || open || opening}
        onClick={() => void launchPet()}
      >
        {opening ? "창 여는 중…" : open ? "데스크톱에 표시 중" : "데스크톱에 띄우기"}
      </button>
      {!supported ? <p className="notice" role="status">{capabilityHelp}</p> : null}
      {message ? <p className="notice" role="status">{message}</p> : null}
      <details>
        <summary>브라우저 제약 보기</summary>
        <p>
          데스크톱 Chrome 또는 Edge의 Document Picture-in-Picture 지원 버전에서만 사용할 수
          있습니다. 버튼을 직접 눌러야 하며 HTTPS(로컬은 localhost), 열린 원본 브라우저가
          필요합니다. Safari와 Firefox 등 미지원 환경에서는 오류 대신 페이지 안 펫이 유지됩니다.
          원본 페이지나 작은 창을 닫으면 연결된 상태와 갱신 작업도 안전하게 정리됩니다.
        </p>
      </details>
    </section>
  );
}

const reportPeriodNames: Record<ReportPeriod, string> = {
  day: "일",
  week: "주",
  month: "월",
};

interface CachedActivityBundle {
  activity: TaskActivityReport;
  focus: Report | null;
  fetchedAt: number;
}

const REPORT_CACHE_TTL_MS = 60_000;

function formatCivilDate(
  value: string,
  options: Intl.DateTimeFormatOptions,
): string {
  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day) return value;
  return new Intl.DateTimeFormat("ko-KR", {
    timeZone: "UTC",
    ...options,
  }).format(new Date(Date.UTC(year, month - 1, day)));
}

function reportRangeTitle(
  report: TaskActivityReport | null,
  period: ReportPeriod,
  anchor: string,
): string {
  const startDate = report?.start_date ?? canonicalReportAnchor(period, anchor);
  if (period === "month") {
    return formatCivilDate(startDate, { year: "numeric", month: "long" });
  }
  if (period === "week") {
    const lastDate = report
      ? addIsoDate(report.end_date_exclusive, -1)
      : addIsoDate(startDate, 6);
    return `${formatCivilDate(startDate, { month: "short", day: "numeric" })} – ${formatCivilDate(lastDate, { month: "short", day: "numeric" })}`;
  }
  return formatCivilDate(startDate, {
    year: "numeric",
    month: "long",
    day: "numeric",
    weekday: "long",
  });
}

function ActivitySkeleton({ period }: { period: ReportPeriod }) {
  const cells = period === "month" ? 35 : period === "week" ? 7 : 1;
  return (
    <div className={`activity-skeleton is-${period}`} aria-hidden="true">
      <div className="activity-skeleton-summary">
        <span /><span /><span />
      </div>
      <div className="activity-skeleton-grid">
        {Array.from({ length: cells }, (_, index) => <i key={index} />)}
      </div>
    </div>
  );
}

function TaskActivityCalendar({
  report,
  focusReport,
  period,
  anchor,
  today,
  loading,
  onPeriodChange,
  onMove,
  onToday,
  onSelectDay,
}: {
  report: TaskActivityReport | null;
  focusReport: Report | null;
  period: ReportPeriod;
  anchor: string;
  today: string;
  loading: boolean;
  onPeriodChange(period: ReportPeriod): void;
  onMove(direction: -1 | 1): void;
  onToday(): void;
  onSelectDay(date: string): void;
}) {
  const summary = report?.summary ?? {
    total_tasks: 0,
    completed_tasks: 0,
    incomplete_tasks: 0,
  };
  const firstWeekday = report?.period === "month"
    ? (new Date(`${report.start_date}T00:00:00.000Z`).getUTCDay() + 6) % 7
    : 0;
  const initialLoading = loading && !report;
  const navigationLabel = reportNavigationLabel(period, anchor, today);

  return (
    <section
      className={`activity-board ${initialLoading ? "is-initial-loading" : ""}`}
      aria-labelledby="activity-title"
      aria-busy={loading}
    >
      <header className="activity-toolbar">
        <div>
          <h2 id="activity-title">{reportRangeTitle(report, period, anchor)}</h2>
        </div>
        <div className="activity-toolbar-actions">
          <div className="period-switch" role="group" aria-label="기록 기간 선택">
            {(["day", "week", "month"] as ReportPeriod[]).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={period === value}
                onClick={() => onPeriodChange(value)}
              >
                {reportPeriodNames[value]}
              </button>
            ))}
          </div>
          <div className="calendar-navigation">
            <button type="button" onClick={() => onMove(-1)} aria-label={`이전 ${reportPeriodNames[period]}`}>←</button>
            <button
              type="button"
              className="calendar-navigation-current"
              onClick={onToday}
              title="현재 기간으로 이동"
            >
              {navigationLabel}
            </button>
            <button type="button" onClick={() => onMove(1)} aria-label={`다음 ${reportPeriodNames[period]}`}>→</button>
          </div>
        </div>
      </header>

      {initialLoading ? (
        <ActivitySkeleton period={period} />
      ) : (
        <>
      <dl className="activity-summary">
        <div className="is-total">
          <span className="activity-summary-icon" aria-hidden="true">◇</span>
          <dt>전체 업무</dt>
          <dd>{summary.total_tasks}</dd>
        </div>
        <div className="is-completed">
          <span className="activity-summary-icon" aria-hidden="true">✓</span>
          <dt>완료</dt>
          <dd>{summary.completed_tasks}</dd>
        </div>
        <div className="is-incomplete">
          <span className="activity-summary-icon" aria-hidden="true">○</span>
          <dt>미완료</dt>
          <dd>{summary.incomplete_tasks}</dd>
        </div>
      </dl>

      {focusReport ? (
        <section className="focus-report-summary" aria-labelledby="focus-report-title">
          <div className="focus-report-total">
            <small id="focus-report-title">
              {period === "day" ? "일간 집중 시간" : "주간 집중 시간"}
            </small>
            <strong>{formatDuration(focusReport.total_seconds)}</strong>
            <span>완료한 업무 {focusReport.completed_tasks}개</span>
          </div>
          <div className="focus-report-tasks">
            <span>할 일별 누적</span>
            {focusReport.tasks.length ? (
              <ul>
                {focusReport.tasks.map((task) => (
                  <li key={task.task_id}>
                    <span>{task.title}</span>
                    <strong>{formatDuration(task.seconds)}</strong>
                  </li>
                ))}
              </ul>
            ) : (
              <p>이 기간의 집중 기록이 없습니다.</p>
            )}
          </div>
        </section>
      ) : null}

      {period === "month" ? (
        <div className="month-calendar" role="group" aria-label="월간 업무 달력">
          <div className="calendar-weekdays" aria-hidden="true">
            {["월", "화", "수", "목", "금", "토", "일"].map((day) => <span key={day}>{day}</span>)}
          </div>
          <div className="calendar-days">
            {Array.from({ length: firstWeekday }, (_, index) => (
              <span className="calendar-blank" key={`blank-${index}`} />
            ))}
            {(report?.days ?? []).map((day) => {
              const ratio = day.total_tasks > 0
                ? Math.round((day.completed_tasks / day.total_tasks) * 100)
                : 0;
              return (
                <button
                  type="button"
                  key={day.date}
                  className={[
                    "calendar-day",
                    day.total_tasks ? "has-work" : "",
                    day.total_tasks > 0 && day.incomplete_tasks === 0 ? "is-complete" : "",
                  ].filter(Boolean).join(" ")}
                  onClick={() => onSelectDay(day.date)}
                  aria-label={`${formatCivilDate(day.date, { month: "long", day: "numeric", weekday: "long" })}: 전체 ${day.total_tasks}개, 완료 ${day.completed_tasks}개, 미완료 ${day.incomplete_tasks}개`}
                >
                  <time dateTime={day.date}>{Number(day.date.slice(-2))}</time>
                  <strong>{day.total_tasks ? `${day.total_tasks}개` : "–"}</strong>
                  <span><i style={{ width: `${ratio}%` }} /></span>
                  <small>{day.total_tasks ? `${day.completed_tasks}/${day.total_tasks} 완료` : "계획 없음"}</small>
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <div className={`activity-day-list is-${period}`}>
          {(report?.days ?? []).map((day) => {
            const ratio = day.total_tasks > 0
              ? Math.round((day.completed_tasks / day.total_tasks) * 100)
              : 0;
            return (
              <button
                type="button"
                className="activity-day-card"
                key={day.date}
                onClick={() => onSelectDay(day.date)}
              >
                <span>
                  <small>{formatCivilDate(day.date, { weekday: "short" })}</small>
                  <strong>{formatCivilDate(day.date, { month: "short", day: "numeric" })}</strong>
                </span>
                <span className="day-count"><b>{day.total_tasks}</b> 전체</span>
                <span className="day-count is-completed"><b>{day.completed_tasks}</b> 완료</span>
                <span className="day-count is-incomplete"><b>{day.incomplete_tasks}</b> 미완료</span>
                <span className="day-progress"><i style={{ width: `${ratio}%` }} /></span>
              </button>
            );
          })}
        </div>
      )}
        </>
      )}
      {loading && !initialLoading ? (
        <span className="activity-loading" role="status">
          <i aria-hidden="true" />
          <span className="visually-hidden">기록 갱신 중</span>
        </span>
      ) : null}
    </section>
  );
}

function AppSidebar({
  activeView,
  dayName,
  tasks,
  projects,
  onNavigate,
  onProject,
}: {
  activeView: AppView;
  dayName: string;
  tasks: Task[];
  projects: Project[];
  onNavigate(view: AppView): void;
  onProject(projectId: string): void;
}) {
  const openCount = tasks.filter((task) => !task.completed_at).length;
  const items: Array<{ id: AppView; label: string; icon: string; count?: number }> = [
    { id: "today", label: dayName, icon: "nav-today.svg", count: openCount },
    { id: "inbox", label: "찾기", icon: "nav-search.svg" },
    { id: "calendar", label: "기록", icon: "nav-calendar.svg" },
    { id: "focus", label: "집중", icon: "nav-focus.svg" },
  ];

  return (
    <aside className="app-sidebar">
      <div className="sidebar-brand">
        <span className="brand-mark">
          <img src="/assets/figma/brand-mark.svg" alt="" />
        </span>
        <strong>몰입</strong>
      </div>
      <nav aria-label="주요 메뉴">
        <ul className="sidebar-nav">
          {items.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                aria-current={activeView === item.id ? "page" : undefined}
                onClick={() => onNavigate(item.id)}
              >
                <img src={`/assets/figma/${item.icon}`} alt="" />
                <span>{item.label}</span>
                {item.count !== undefined ? <small>{item.count}</small> : null}
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <div className="sidebar-projects">
        <div className="sidebar-section-title">
          <span>프로젝트</span>
          <small>{projects.length}</small>
        </div>
        {projects.length ? (
          <ul>
            {projects.slice(0, 5).map((project, index) => (
              <li key={project.id}>
                <button type="button" onClick={() => onProject(project.id)}>
                  <span className={`project-dot project-dot-${index % 4}`} aria-hidden="true" />
                  <span>{project.name}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : <p>프로젝트 없음</p>}
      </div>
      <nav className="sidebar-footer" aria-label="설정 메뉴">
        <button
          type="button"
          aria-current={activeView === "settings" ? "page" : undefined}
          onClick={() => onNavigate("settings")}
        >
          <img src="/assets/figma/nav-settings.svg" alt="" />
          <span>설정</span>
        </button>
      </nav>
    </aside>
  );
}

function PageHeader({
  view,
  date,
  dayName,
  user,
  onAdd,
}: {
  view: AppView;
  date: string;
  dayName: string;
  user: User;
  onAdd(): void;
}) {
  const titles: Record<Exclude<AppView, "focus">, { eyebrow?: string; title: string }> = {
    today: { eyebrow: date, title: dayName },
    inbox: { title: "찾기" },
    calendar: { title: "기록" },
    settings: { title: "설정" },
  };
  const copy = titles[view === "focus" ? "today" : view];

  return (
    <header className={`page-header ${copy.eyebrow ? "has-eyebrow" : ""}`}>
      <div>
        {copy.eyebrow ? <p>{copy.eyebrow}</p> : null}
        <h1>{copy.title}</h1>
      </div>
      <div className="header-actions">
        {view !== "settings" ? (
          <button type="button" className="add-task-button" onClick={onAdd}>
            <img src="/assets/figma/icon-add-white.svg" alt="" />
            할 일 추가
          </button>
        ) : null}
        <span className="avatar" aria-label={`${user.email} 계정`}>
          {user.email.slice(0, 1).toUpperCase()}
        </span>
      </div>
    </header>
  );
}

function TaskComposerDialog({
  open,
  projects,
  today,
  busy,
  onClose,
  onCreate,
}: {
  open: boolean;
  projects: Project[];
  today: string;
  busy: boolean;
  onClose(): void;
  onCreate(task: TaskInput, idempotencyKey: string): Promise<boolean>;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      className="task-dialog"
      aria-labelledby="new-task-heading"
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <button type="button" className="dialog-close icon-button" onClick={onClose} aria-label="할 일 추가 창 닫기">
        ×
      </button>
      <NewTaskForm
        projects={projects}
        today={today}
        busy={busy}
        onCreate={onCreate}
        onCreated={onClose}
      />
    </dialog>
  );
}

function FocusView({
  tasks,
  projects,
  timer,
  activeTask,
  selectedTask,
  elapsedSeconds,
  timerPending,
  startBlocked,
  petController,
  petOpen,
  onPetOpenChange,
  onSelect,
  onStart,
  onAction,
  onExit,
}: {
  tasks: Task[];
  projects: Project[];
  timer: Timer | null;
  activeTask: Task | undefined;
  selectedTask: Task | null;
  elapsedSeconds: number;
  timerPending: boolean;
  startBlocked: boolean;
  petController: React.MutableRefObject<PetWindowController | null>;
  petOpen: boolean;
  onPetOpenChange(open: boolean): void;
  onSelect(task: Task): void;
  onStart(task: Task): Promise<void>;
  onAction(action: "pause" | "resume" | "stop"): Promise<void>;
  onExit(): void;
}) {
  const displayTask = activeTask ?? selectedTask ?? tasks.find((task) => !task.completed_at);
  const project = projects.find((item) => item.id === displayTask?.project_id);
  const nextTask = tasks.find(
    (task) => !task.completed_at && task.id !== displayTask?.id,
  );
  const plannedMinutes = plannedTaskMinutes(displayTask);
  const remainingSeconds = countdownSeconds(
    plannedMinutes,
    timer ? elapsedSeconds : 0,
  );
  const progress = countdownProgress(
    plannedMinutes,
    timer ? elapsedSeconds : 0,
  );

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.matches("input, textarea, select, button")) return;
      if (event.key === "Escape") onExit();
      if (event.code === "Space" && timer && !timerPending) {
        event.preventDefault();
        void onAction(timer.status === "running" ? "pause" : "resume");
      }
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, [onAction, onExit, timer, timerPending]);

  return (
    <main className="focus-screen" id="main-content" tabIndex={-1}>
      <header className="focus-topbar">
        <div className="focus-brand">
          <span className="brand-mark">
            <img src="/assets/figma/focus-brand-mark.svg" alt="" />
          </span>
          <strong>몰입</strong>
        </div>
        <button type="button" onClick={onExit}>
          집중 화면 닫기 <kbd>Esc</kbd>
        </button>
      </header>
      <section className="focus-content" aria-labelledby="focus-task-title">
        <p className={`session-pill ${timer?.status === "paused" ? "is-paused" : ""}`}>
          <span aria-hidden="true" />
          {timerPending
            ? "동기화 중"
            : timer
              ? (timer.status === "running" ? "집중 중" : "일시정지")
              : "준비"}
        </p>
        <p className="visually-hidden" aria-live="polite">
          {timerPending
            ? "타이머 상태 동기화 중"
            : timer?.status === "running"
              ? "집중 타이머 실행 중"
              : timer?.status === "paused"
                ? "집중 타이머 일시정지"
                : "집중 타이머 준비"}
        </p>
        <h1 id="focus-task-title">{displayTask?.title ?? "집중할 일을 선택하세요"}</h1>
        <p className="focus-task-meta">{project?.name ?? "개인"} · {plannedMinutes}분</p>
        <div
          className="focus-countdown"
          role="progressbar"
          aria-label="남은 집중 시간"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress.percent)}
          aria-valuetext={`${formatDuration(remainingSeconds)} 남음`}
        >
          <svg viewBox="0 0 280 280" aria-hidden="true">
            <circle className="focus-countdown-track" cx="140" cy="140" r="118" pathLength="100" />
            <circle
              className="focus-countdown-value"
              cx="140"
              cy="140"
              r="118"
              pathLength="100"
              strokeDasharray="100"
              strokeDashoffset={100 - progress.percent}
            />
          </svg>
          <div>
            <span>남은 시간</span>
            <strong className="focus-time" role="timer" aria-live="off">
              {formatDuration(remainingSeconds)}
            </strong>
          </div>
        </div>
        <div className="focus-primary-actions">
          {timer ? (
            <>
              <button
                className="focus-action-primary"
                type="button"
                disabled={timerPending}
                onClick={() => void onAction(timer.status === "running" ? "pause" : "resume")}
              >
                {timer.status === "running" ? "일시정지" : "집중 재개"}
              </button>
              <button
                className="focus-action-secondary"
                type="button"
                disabled={timerPending}
                onClick={() => void onAction("stop")}
              >
                종료
              </button>
            </>
          ) : (
            <button
              className="focus-action-primary"
              type="button"
              disabled={
                timerPending
                || startBlocked
                || !displayTask
                || Boolean(displayTask.completed_at)
              }
              onClick={() => displayTask && void onStart(displayTask)}
            >
              집중 시작
            </button>
          )}
        </div>
        {nextTask ? (
          <button
            type="button"
            className="next-task-card"
            disabled={Boolean(timer)}
            onClick={() => onSelect(nextTask)}
          >
            <span><small>다음 작업</small><strong>{nextTask.title}</strong></span>
            <span>
              {timer ? "종료 후 선택" : `${plannedTaskMinutes(nextTask)}분`}
            </span>
          </button>
        ) : null}
      </section>
      <aside className="focus-controls" aria-labelledby="focus-controls-title">
        <div className="focus-controls-heading">
          <h2 id="focus-controls-title">집중 도구</h2>
        </div>
        {!timer ? (
          <div className="focus-task-picker">
            <label htmlFor="focus-task-select">집중할 할 일</label>
            <select
              id="focus-task-select"
              value={displayTask?.id ?? ""}
              onChange={(event) => {
                const task = tasks.find((item) => item.id === event.target.value);
                if (task) onSelect(task);
              }}
            >
              <option value="">할 일을 선택하세요</option>
              {tasks.filter((task) => !task.completed_at).map((task) => (
                <option key={task.id} value={task.id}>{task.title}</option>
              ))}
            </select>
          </div>
        ) : null}
        <div className="focus-pet-wrap">
          <PetPanel
            task={activeTask ?? displayTask}
            timer={timer}
            elapsedSeconds={elapsedSeconds}
            controllerRef={petController}
            open={petOpen}
            onOpenChange={onPetOpenChange}
          />
        </div>
        <p className="focus-shortcuts">
          <kbd>Space</kbd> 일시정지 <span aria-hidden="true">·</span>{" "}
          <kbd>Esc</kbd> 화면 닫기
        </p>
      </aside>
    </main>
  );
}

function AppLoading() {
  return (
    <main className="app-loading" aria-busy="true">
      <div className="loading-brand" aria-hidden="true">
        <span className="brand-mark">
          <img src="/assets/figma/brand-mark.svg" alt="" />
        </span>
        <strong>몰입</strong>
      </div>
      <div className="loading-shell" aria-hidden="true">
        <aside>
          <span />
          <span />
          <span />
          <span />
        </aside>
        <section>
          <header><span /><i /></header>
          <div className="loading-rows">
            <span />
            <span />
            <span />
            <span />
          </div>
        </section>
      </div>
      <span className="visually-hidden" role="status">앱 불러오는 중</span>
    </main>
  );
}

export default function App() {
  const [session, setSession] = useState<"checking" | "anonymous" | "authenticated">(
    "checking",
  );
  const [user, setUser] = useState<User | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [knownTasks, setKnownTasks] = useState<Record<string, Task>>({});
  const [timer, setTimer] = useState<Timer | null>(null);
  const [timerObservation, setTimerObservation] = useState({ seconds: 0, at: 0 });
  const [timerPending, setTimerPending] = useState(false);
  const [timerEnded, setTimerEnded] = useState(false);
  const [dayOffset, setDayOffset] = useState<DayOffset>(0);
  const [dayPlans, setDayPlans] = useState<Record<string, Task[]>>({});
  const [reportPeriod, setReportPeriod] = useState<ReportPeriod>("month");
  const [reportAnchor, setReportAnchor] = useState("");
  const [reportRevision, setReportRevision] = useState(0);
  const [reportLoadingKey, setReportLoadingKey] = useState<string | null>(null);
  const [filters, setFilters] = useState<Filters>(initialFilters);
  const [activeView, setActiveView] = useState<AppView>("today");
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [composerOpen, setComposerOpen] = useState(false);
  const [petOpen, setPetOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sessionError, setSessionError] = useState("");
  const [nowMonotonicMs, setNowMonotonicMs] = useState(() => performance.now());
  const [localToday, setLocalToday] = useState("");
  const petController = useRef<PetWindowController | null>(null);
  const taskRequest = useRef(0);
  const timerRequest = useRef(0);
  const timerMutation = useRef(0);
  const timerActionPending = useRef(false);
  const dayPlanRequest = useRef(0);
  const activityRequest = useRef(0);
  const activityCache = useRef(new Map<string, CachedActivityBundle>());
  const activityInFlight = useRef(new Map<string, Promise<CachedActivityBundle>>());
  const activeViewRef = useRef<AppView>("today");
  const loadReportsRef = useRef<((force?: boolean) => Promise<void>) | null>(null);
  const didAutoSelectTask = useRef(false);
  const hadActiveTimer = useRef(false);

  const applyTimerSnapshot = useCallback((snapshot: TimerSnapshot) => {
    const observedAt = performance.now();
    setTimer(snapshot.timer);
    setTimerObservation({
      seconds: snapshotElapsedSeconds(snapshot),
      at: observedAt,
    });
    setNowMonotonicMs(observedAt);
  }, []);

  const rememberTasks = useCallback((items: Task[]) => {
    setKnownTasks((current) => {
      const next = { ...current };
      for (const task of items) next[task.id] = task;
      return next;
    });
  }, []);

  const replaceTaskEverywhere = useCallback((updated: Task) => {
    rememberTasks([updated]);
    setTasks((current) =>
      current.map((task) => task.id === updated.id ? updated : task)
    );
    setDayPlans((current) => {
      let changed = false;
      const next: Record<string, Task[]> = {};
      for (const [date, items] of Object.entries(current)) {
        next[date] = items.map((task) => {
          if (task.id !== updated.id) return task;
          changed = true;
          return updated;
        });
      }
      return changed ? next : current;
    });
  }, [rememberTasks]);

  const loadTasks = useCallback(async (nextFilters: Filters) => {
    const requestNumber = ++taskRequest.current;
    dayPlanRequest.current += 1;
    const response = await api.tasks(apiFilters(nextFilters));
    if (requestNumber !== taskRequest.current) return;
    setTasks(response.tasks);
    rememberTasks(response.tasks);
  }, [rememberTasks]);

  const loadDayPlans = useCallback(async (
    baseDate: string,
    activeOffset: DayOffset,
  ) => {
    const requestNumber = ++dayPlanRequest.current;
    taskRequest.current += 1;
    const dates = {
      [-1]: addIsoDate(baseDate, -1),
      0: baseDate,
      1: addIsoDate(baseDate, 1),
    } as Record<DayOffset, string>;
    const responses = await Promise.all(
      ([-1, 0, 1] as DayOffset[]).map((offset) =>
        api.tasksForDate(dates[offset], user?.timezone ?? "UTC")
      ),
    );
    if (requestNumber !== dayPlanRequest.current) return;
    const nextPlans: Record<string, Task[]> = {};
    responses.forEach((response) => {
      nextPlans[response.date] = response.tasks;
      rememberTasks(response.tasks);
    });
    setDayPlans((current) => ({ ...current, ...nextPlans }));
    const activeTasks = nextPlans[dates[activeOffset]] ?? [];
    setTasks(activeTasks);
    setSelectedTaskId((current) => {
      if (current && activeTasks.some((task) => task.id === current)) return current;
      return activeTasks.find((task) => !task.completed_at)?.id
        ?? activeTasks[0]?.id
        ?? null;
    });
  }, [rememberTasks, user?.timezone]);

  const scopedReportKey = useCallback((
    period: ReportPeriod,
    anchor: string,
  ) => [
    user?.id ?? "anonymous",
    user?.timezone ?? "UTC",
    reportCacheKey(period, anchor),
  ].join(":"), [user?.id, user?.timezone]);

  const fetchReportBundle = useCallback((
    period: ReportPeriod,
    anchor: string,
    force = false,
  ): Promise<CachedActivityBundle> => {
    const canonicalAnchor = canonicalReportAnchor(period, anchor);
    const key = scopedReportKey(period, canonicalAnchor);
    const cached = activityCache.current.get(key);
    if (cached && !force) return Promise.resolve(cached);

    const existing = activityInFlight.current.get(key);
    if (existing) return existing;

    const generation = activityRequest.current;
    const request: Promise<CachedActivityBundle> = Promise.all([
      api.taskActivity(period, canonicalAnchor),
      period === "day"
        ? api.daily(canonicalAnchor)
        : period === "week"
          ? api.weekly(canonicalAnchor)
          : Promise.resolve(null),
    ]).then(([activity, focus]) => {
      const bundle = { activity, focus, fetchedAt: Date.now() };
      if (generation === activityRequest.current) {
        activityCache.current.set(key, bundle);
        if (activityCache.current.size > 48) {
          const oldest = [...activityCache.current.entries()]
            .sort((left, right) => left[1].fetchedAt - right[1].fetchedAt)
            .slice(0, activityCache.current.size - 48);
          oldest.forEach(([oldestKey]) => activityCache.current.delete(oldestKey));
        }
        setReportRevision((current) => current + 1);
      }
      return bundle;
    }).finally(() => {
      if (activityInFlight.current.get(key) === request) {
        activityInFlight.current.delete(key);
      }
    });
    activityInFlight.current.set(key, request);
    return request;
  }, [scopedReportKey]);

  const prefetchReports = useCallback((
    period: ReportPeriod,
    anchor: string,
  ) => {
    const generation = activityRequest.current;
    const queue = reportPrefetchPlan(period, anchor, 5).slice(1);
    const runWorker = async () => {
      while (queue.length && generation === activityRequest.current) {
        const item = queue.shift();
        if (!item) return;
        await fetchReportBundle(period, item.anchor).catch(() => undefined);
      }
    };
    window.setTimeout(() => {
      if (generation !== activityRequest.current) return;
      void Promise.all([runWorker(), runWorker()]);
    }, 0);
  }, [fetchReportBundle]);

  const invalidateReports = useCallback(() => {
    activityRequest.current += 1;
    activityCache.current.clear();
    activityInFlight.current.clear();
    setReportLoadingKey(null);
    setReportRevision((current) => current + 1);
  }, []);

  const loadReports = useCallback(async (force = false) => {
    const generation = activityRequest.current;
    const anchor = canonicalReportAnchor(
      reportPeriod,
      reportAnchor
        || localToday
        || todayInTimeZone(user?.timezone ?? "UTC"),
    );
    const key = scopedReportKey(reportPeriod, anchor);
    const cached = activityCache.current.get(key);
    const stale = cached
      ? Date.now() - cached.fetchedAt >= REPORT_CACHE_TTL_MS
      : true;

    if (!cached || force || stale) setReportLoadingKey(key);
    try {
      if (!cached || force || stale) {
        await fetchReportBundle(reportPeriod, anchor, Boolean(cached));
      }
      if (generation === activityRequest.current) {
        prefetchReports(reportPeriod, anchor);
      }
    } finally {
      setReportLoadingKey((current) => current === key ? null : current);
    }
  }, [
    fetchReportBundle,
    localToday,
    prefetchReports,
    reportAnchor,
    reportPeriod,
    scopedReportKey,
    user?.timezone,
  ]);

  useEffect(() => {
    activeViewRef.current = activeView;
    loadReportsRef.current = loadReports;
  }, [activeView, loadReports]);

  const loadDashboard = useCallback(async (nextFilters: Filters) => {
    const [projectResponse, taskResponse, timerResponse] =
      await Promise.all([
        api.projects(),
        api.tasks(apiFilters(nextFilters)),
        api.timer(),
      ]);
    setProjects(projectResponse.projects);
    setTasks(taskResponse.tasks);
    rememberTasks(taskResponse.tasks);
    applyTimerSnapshot(timerResponse);
  }, [applyTimerSnapshot, rememberTasks]);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const response = await api.me();
        if (!active) return;
        setUser(response.user);
        await loadDashboard(initialFilters);
        if (active) setSession("authenticated");
      } catch (nextError) {
        if (!active) return;
        if (!(nextError instanceof ApiError && nextError.status === 401)) {
          setSessionError(errorMessage(nextError));
        }
        setSession("anonymous");
      }
    })();
    return () => { active = false; };
  }, [loadDashboard]);

  useEffect(() => {
    if (timer?.status !== "running") {
      setNowMonotonicMs(performance.now());
      return;
    }
    const interval = window.setInterval(() => setNowMonotonicMs(performance.now()), 1000);
    return () => window.clearInterval(interval);
  }, [timer?.status]);

  useEffect(() => {
    if (timer) {
      hadActiveTimer.current = true;
      setTimerEnded(false);
      return;
    }
    if (hadActiveTimer.current) {
      hadActiveTimer.current = false;
      setTimerEnded(true);
    }
  }, [timer]);

  useEffect(() => {
    if (session !== "authenticated") return;
    const restoreTimer = () => {
      if (document.visibilityState === "hidden" || timerActionPending.current) return;
      const requestNumber = ++timerRequest.current;
      void api.timer().then((response) => {
        if (requestNumber === timerRequest.current) applyTimerSnapshot(response);
      }).catch(() => undefined);
    };
    window.addEventListener("focus", restoreTimer);
    document.addEventListener("visibilitychange", restoreTimer);
    const poll = window.setInterval(restoreTimer, 30_000);
    return () => {
      window.removeEventListener("focus", restoreTimer);
      document.removeEventListener("visibilitychange", restoreTimer);
      window.clearInterval(poll);
    };
  }, [applyTimerSnapshot, session]);

  useEffect(() => {
    if (session !== "authenticated" || !user) {
      setLocalToday("");
      return;
    }
    let observedDate = todayInTimeZone(user.timezone);
    setLocalToday(observedDate);
    const refreshDateBoundary = () => {
      if (document.visibilityState === "hidden") return;
      const nextDate = todayInTimeZone(user.timezone);
      if (nextDate === observedDate) return;
      observedDate = nextDate;
      setLocalToday(nextDate);
    };
    window.addEventListener("focus", refreshDateBoundary);
    document.addEventListener("visibilitychange", refreshDateBoundary);
    const interval = window.setInterval(refreshDateBoundary, 30_000);
    return () => {
      window.removeEventListener("focus", refreshDateBoundary);
      document.removeEventListener("visibilitychange", refreshDateBoundary);
      window.clearInterval(interval);
    };
  }, [session, user]);

  useEffect(() => {
    if (
      session !== "authenticated"
      || activeView !== "today"
      || !localToday
    ) return;
    void loadDayPlans(localToday, dayOffset).catch((nextError) => {
      setError(errorMessage(nextError));
    });
  }, [activeView, dayOffset, loadDayPlans, localToday, session]);

  useEffect(() => {
    if (localToday && !reportAnchor) setReportAnchor(localToday);
  }, [localToday, reportAnchor]);

  useEffect(() => {
    if (session !== "authenticated" || activeView !== "calendar") return;
    void loadReports().catch((nextError) => {
      setError(errorMessage(nextError));
    });
  }, [activeView, loadReports, session]);

  useEffect(() => {
    if (!timer || knownTasks[timer.task_id]) return;
    let active = true;
    void api.task(timer.task_id).then((task) => {
      if (active) rememberTasks([task]);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [knownTasks, rememberTasks, timer]);

  useEffect(() => {
    if (didAutoSelectTask.current || selectedTaskId || tasks.length === 0) return;
    const firstOpenTask = tasks.find((task) => !task.completed_at) ?? tasks[0];
    didAutoSelectTask.current = true;
    setSelectedTaskId(firstOpenTask.id);
  }, [selectedTaskId, tasks]);

  const activeTask = timer ? knownTasks[timer.task_id] : undefined;
  const selectedTask = useMemo(
    () => selectedTaskId
      ? knownTasks[selectedTaskId] ?? tasks.find((task) => task.id === selectedTaskId) ?? null
      : null,
    [knownTasks, selectedTaskId, tasks],
  );
  const displayedTimerSeconds = elapsedFromServerObservation(
    timer,
    timerObservation.seconds,
    timerObservation.at,
    nowMonotonicMs,
  );
  const titleRemainingSeconds = countdownSeconds(
    plannedTaskMinutes(activeTask),
    displayedTimerSeconds,
  );
  const hasActiveInboxSearch = Boolean(
    filters.q.trim()
    || filters.projectId
    || filters.priority
    || filters.dueFrom
    || filters.dueTo
    || filters.today
    || filters.completion !== "all",
  );
  const importantInboxTasks = useMemo(
    () => importantTasksTop4(tasks, user?.timezone ?? "UTC"),
    [tasks, user?.timezone],
  );
  const inboxTasks = hasActiveInboxSearch ? tasks : importantInboxTasks;

  useEffect(() => {
    document.title = timerDocumentTitle(
      timer?.status ?? (timerEnded ? "stopped" : "idle"),
      titleRemainingSeconds,
      "몰입",
    );
  }, [timer?.status, timerEnded, titleRemainingSeconds]);
  const dayDates = useMemo(() => {
    const baseDate = localToday || todayInTimeZone(user?.timezone ?? "UTC");
    return {
      [-1]: addIsoDate(baseDate, -1),
      0: baseDate,
      1: addIsoDate(baseDate, 1),
    } as Record<DayOffset, string>;
  }, [localToday, user?.timezone]);
  const selectedDayDate = dayDates[dayOffset];
  const selectedDayName = relativeDayName(dayOffset);
  const selectedDayLabel = useMemo(() => {
    const value = selectedDayDate;
    const [year, month, day] = value.split("-").map(Number);
    if (!year || !month || !day) return value;
    return new Intl.DateTimeFormat("ko-KR", {
      month: "long",
      day: "numeric",
      weekday: "long",
      timeZone: "UTC",
    }).format(new Date(Date.UTC(year, month - 1, day)));
  }, [selectedDayDate]);
  const plannerPlans = useMemo(() => {
    if (dayOffset !== 0 || dayPlans[selectedDayDate]) return dayPlans;
    return { ...dayPlans, [selectedDayDate]: tasks };
  }, [dayOffset, dayPlans, selectedDayDate, tasks]);
  const expectedReportAnchor = canonicalReportAnchor(
    reportPeriod,
    reportAnchor || localToday || selectedDayDate,
  );
  const visibleReportKey = scopedReportKey(reportPeriod, expectedReportAnchor);
  const visibleReportBundle = useMemo(
    () => activityCache.current.get(visibleReportKey) ?? null,
    [reportRevision, visibleReportKey],
  );
  const visibleActivityReport = visibleReportBundle?.activity ?? null;
  const visibleFocusReport = visibleReportBundle?.focus ?? null;
  const reportLoading = reportLoadingKey === visibleReportKey;

  useEffect(() => {
    petController.current?.update(activeTask, timer, displayedTimerSeconds);
  }, [activeTask, displayedTimerSeconds, timer]);

  useEffect(() => () => petController.current?.close(), []);

  const refreshVisibleTasks = useCallback(async () => {
    if (activeView === "today" && localToday) {
      await loadDayPlans(localToday, dayOffset);
      return;
    }
    if (activeView === "calendar") {
      await Promise.all([loadTasks(filters), loadReports()]);
      return;
    }
    await loadTasks(filters);
  }, [
    activeView,
    dayOffset,
    filters,
    loadDayPlans,
    loadReports,
    loadTasks,
    localToday,
  ]);

  const refreshTrackedTask = useCallback(async (taskId: string) => {
    const updated = await api.task(taskId);
    rememberTasks([updated]);
    setTasks((current) =>
      current.map((item) => item.id === updated.id ? updated : item)
    );
    setDayPlans((current) => {
      let changed = false;
      const next: Record<string, Task[]> = {};
      for (const [date, items] of Object.entries(current)) {
        next[date] = items.map((item) => {
          if (item.id !== updated.id) return item;
          changed = true;
          return updated;
        });
      }
      return changed ? next : current;
    });
  }, [rememberTasks]);

  function refreshFocusReportAfterTimer(
    action: "start" | "pause" | "resume" | "stop",
  ) {
    if (action !== "pause" && action !== "stop") return;
    invalidateReports();
    if (activeViewRef.current !== "calendar") return;
    const loader = loadReportsRef.current;
    if (!loader) return;
    void loader(true).catch((nextError) => {
      setError(`타이머 상태는 변경됐지만 기록을 새로 불러오지 못했습니다. ${errorMessage(nextError)}`);
    });
  }

  const perform = useCallback(async (action: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (nextError) {
      setError(errorMessage(nextError));
    } finally {
      setBusy(false);
    }
  }, []);

  const performCreate = useCallback(async (action: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await action();
      return true;
    } catch (nextError) {
      setError(errorMessage(nextError));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  async function authenticate(
    mode: "login" | "register",
    email: string,
    password: string,
    timezone: string,
  ) {
    const response = mode === "login"
      ? await api.login(email, password)
      : await api.register(email, password, timezone);
    await finishAuthentication(response.user);
  }

  async function finishAuthentication(nextUser: User) {
    setUser(nextUser);
    await loadDashboard(initialFilters);
    setFilters(initialFilters);
    setSessionError("");
    setSession("authenticated");
  }

  async function authenticateGoogle(token: string, nonce: string) {
    const response = await api.loginWithGoogleIdToken(token, nonce);
    await finishAuthentication(response.user);
  }

  async function logout() {
    await perform(async () => {
      petController.current?.close();
      await api.logout();
      taskRequest.current += 1;
      timerRequest.current += 1;
      timerMutation.current += 1;
      dayPlanRequest.current += 1;
      invalidateReports();
      setUser(null);
      setProjects([]);
      setTasks([]);
      setKnownTasks({});
      hadActiveTimer.current = false;
      setTimer(null);
      setTimerEnded(false);
      setTimerObservation({ seconds: 0, at: performance.now() });
      setTimerPending(false);
      timerActionPending.current = false;
      setDayOffset(0);
      setDayPlans({});
      setReportPeriod("month");
      setReportAnchor("");
      setPetOpen(false);
      didAutoSelectTask.current = false;
      setSelectedTaskId(null);
      setSession("anonymous");
    });
  }

  const createTask = (input: TaskInput, idempotencyKey: string) =>
    performCreate(async () => {
      const created = await api.createTask(input, idempotencyKey);
      rememberTasks([created]);
      setSelectedTaskId(created.id);
      invalidateReports();
      await refreshVisibleTasks();
    });

  const completeTask = (task: Task, completed: boolean) =>
    perform(async () => {
      const updated = await api.complete(task.id, completed);
      replaceTaskEverywhere(updated);
      if (completed && selectedTaskId === task.id) setSelectedTaskId(null);
      invalidateReports();
      await refreshVisibleTasks();
    });

  const updateTask = async (id: string, input: TaskInput): Promise<Task | null> => {
    setBusy(true);
    setError("");
    try {
      const updated = await api.updateTask(id, input);
      replaceTaskEverywhere(updated);
      invalidateReports();
      void refreshVisibleTasks().catch((nextError) => {
        setError(`변경은 저장됐지만 목록을 새로 불러오지 못했습니다. ${errorMessage(nextError)}`);
      });
      return updated;
    } catch (nextError) {
      setError(errorMessage(nextError));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const deleteTask = (task: Task) =>
    perform(async () => {
      if (!window.confirm(`“${task.title}” 할 일을 삭제할까요?`)) return;
      await api.deleteTask(task.id);
      setSelectedTaskId((current) => current === task.id ? null : current);
      setKnownTasks((current) => {
        const next = { ...current };
        delete next[task.id];
        return next;
      });
      invalidateReports();
      await refreshVisibleTasks();
    });

  async function runTimerMutation(
    action: "start" | "pause" | "resume" | "stop",
    task?: Task,
  ) {
    if (timerActionPending.current) return;

    const mutationNumber = ++timerMutation.current;
    const previousTimer = timer;
    const previousObservation = timerObservation;
    const previousView = activeView;
    const previousSelectedTaskId = selectedTaskId;
    const observedAt = performance.now();
    const elapsedAtIntent = elapsedFromServerObservation(
      timer,
      timerObservation.seconds,
      timerObservation.at,
      observedAt,
    );
    const idempotencyKey = newIdempotencyKey();
    let mutationApplied = false;
    let serverStateConfirmed = false;
    let unknownOutcome = false;
    let deferredReconciliation = false;

    timerActionPending.current = true;
    timerRequest.current += 1;
    setTimerPending(true);
    setError("");

    const optimisticSnapshot = optimisticTimer(
      timer,
      action,
      elapsedAtIntent,
      task?.id,
    );
    setTimer(optimisticSnapshot);
    setTimerObservation({
      seconds: action === "start" ? 0 : elapsedAtIntent,
      at: observedAt,
    });
    setNowMonotonicMs(observedAt);

    if (action === "start" && task) {
      rememberTasks([task]);
      setSelectedTaskId(task.id);
      setActiveView("focus");
    }

    try {
      let response: TimerSnapshot;
      try {
        response = await api.timerAction(action, task?.id, idempotencyKey);
      } catch (initialError) {
        if (!isUnknownTimerMutationError(initialError)) throw initialError;
        unknownOutcome = true;
        response = await api.timerAction(action, task?.id, idempotencyKey);
      }
      if (mutationNumber !== timerMutation.current) return;
      applyTimerSnapshot(response);
      serverStateConfirmed = true;
      mutationApplied = timerMutationApplied(
        response,
        action,
        task?.id ?? previousTimer?.task_id,
      );
      if (!mutationApplied) {
        throw new Error("서버가 요청한 타이머 상태를 확인하지 못했습니다.");
      }
    } catch (nextError) {
      if (mutationNumber !== timerMutation.current) return;
      if (unknownOutcome || isUnknownTimerMutationError(nextError)) {
        try {
          const response = await api.timer();
          if (mutationNumber !== timerMutation.current) return;
          applyTimerSnapshot(response);
          serverStateConfirmed = true;
          mutationApplied = timerMutationApplied(
            response,
            action,
            task?.id ?? previousTimer?.task_id,
          );
        } catch {
          deferredReconciliation = true;
          window.setTimeout(() => {
            if (mutationNumber !== timerMutation.current) return;
            const requestNumber = ++timerRequest.current;
            void api.timer().then((response) => {
              if (
                mutationNumber === timerMutation.current
                && requestNumber === timerRequest.current
              ) {
                applyTimerSnapshot(response);
                if (
                  (action === "pause" || action === "stop")
                  && previousTimer
                  && timerMutationApplied(
                    response,
                    action,
                    previousTimer.task_id,
                  )
                ) {
                  void refreshTrackedTask(previousTimer.task_id)
                    .catch(() => undefined);
                }
                if (timerMutationApplied(
                  response,
                  action,
                  task?.id ?? previousTimer?.task_id,
                )) {
                  refreshFocusReportAfterTimer(action);
                }
              }
            }).catch(() => undefined).finally(() => {
              if (mutationNumber === timerMutation.current) {
                timerActionPending.current = false;
                setTimerPending(false);
              }
            });
          }, 1_500);
        }
      }

      if (!serverStateConfirmed) {
        setTimer(previousTimer);
        setTimerObservation(previousObservation);
        setNowMonotonicMs(performance.now());
      }
      if (action === "start" && !mutationApplied) {
        setActiveView((current) =>
          current === "focus" ? previousView : current
        );
        setSelectedTaskId((current) =>
          current === task?.id ? previousSelectedTaskId : current
        );
      }
      if (!mutationApplied) setError(errorMessage(nextError));
    } finally {
      if (
        mutationNumber === timerMutation.current
        && !deferredReconciliation
      ) {
        timerActionPending.current = false;
        setTimerPending(false);
      }
    }

    if (
      mutationApplied
      && (action === "pause" || action === "stop")
      && previousTimer
    ) {
      void refreshTrackedTask(previousTimer.task_id).catch((nextError) => {
        setError(`타이머 상태는 변경됐지만 누적 시간을 새로 불러오지 못했습니다. ${errorMessage(nextError)}`);
      });
    }
    if (mutationApplied) refreshFocusReportAfterTimer(action);
  }

  const startTimer = (task: Task) => runTimerMutation("start", task);

  const timerAction = (action: "pause" | "resume" | "stop") =>
    runTimerMutation(action);

  function navigateTo(nextView: AppView) {
    setComposerOpen(false);
    setActiveView(nextView);
    if (nextView === "today") {
      setFilters(initialFilters);
    } else if (nextView === "inbox") {
      const nextFilters = { ...initialFilters, today: false, completion: "all" as const };
      setFilters(nextFilters);
      void perform(() => loadTasks(nextFilters));
    }
  }

  function openProject(projectId: string) {
    const nextFilters = {
      ...initialFilters,
      today: false,
      completion: "all" as const,
      projectId,
    };
    setActiveView("inbox");
    setFilters(nextFilters);
    void perform(() => loadTasks(nextFilters));
  }

  if (session === "checking") {
    return <AppLoading />;
  }

  if (session === "anonymous") {
    return (
      <AuthScreen
        initialError={sessionError}
        onAuthenticate={authenticate}
        onGoogleCredential={authenticateGoogle}
        onGoogle={async () => {
          await api.loginWithGoogle();
        }}
      />
    );
  }

  if (!user) {
    return <AppLoading />;
  }

  if (activeView === "focus") {
    return (
      <>
        <a className="skip-link" href="#main-content">본문으로 건너뛰기</a>
        <FocusView
          tasks={tasks}
          projects={projects}
          timer={timer}
          activeTask={activeTask}
          selectedTask={selectedTask}
          elapsedSeconds={displayedTimerSeconds}
          timerPending={timerPending}
          startBlocked={busy}
          petController={petController}
          petOpen={petOpen}
          onPetOpenChange={setPetOpen}
          onSelect={(task) => setSelectedTaskId(task.id)}
          onStart={startTimer}
          onAction={timerAction}
          onExit={() => setActiveView("today")}
        />
        {error ? <p className="error global-error" role="alert">{error}</p> : null}
      </>
    );
  }

  return (
    <div className="molip-app">
      <a className="skip-link" href="#main-content">본문으로 건너뛰기</a>
      <AppSidebar
        activeView={activeView}
        dayName={selectedDayName}
        tasks={tasks}
        projects={projects}
        onNavigate={navigateTo}
        onProject={openProject}
      />
      <div className="workspace">
        <PageHeader
          view={activeView}
          date={selectedDayLabel}
          dayName={selectedDayName}
          user={user}
          onAdd={() => setComposerOpen(true)}
        />
        {busy || timerPending ? (
          <div className="workspace-progress" role="status">
            <span aria-hidden="true" />
            <span className="visually-hidden">처리 중</span>
          </div>
        ) : null}
        <main
          className={`workspace-main view-${activeView}`}
          id="main-content"
          tabIndex={-1}
          aria-busy={busy || timerPending}
        >
          {error ? <p className="error global-error" role="alert">{error}</p> : null}
          {activeView === "today" ? (
            <div className="task-workspace">
              <DayPlanner
                dayOffset={dayOffset}
                dates={dayDates}
                plans={plannerPlans}
                taskListProps={{
                  projects,
                  timezone: user.timezone,
                  currentTimer: timer,
                  selectedTaskId,
                  busy: busy || timerPending,
                  onSelect: (task) => setSelectedTaskId(task.id),
                  onComplete: completeTask,
                  onStart: startTimer,
                }}
                onDayChange={(offset) => {
                  setDayOffset(offset);
                  setTasks(plannerPlans[dayDates[offset]] ?? []);
                  setSelectedTaskId(null);
                }}
              />
              <QuickEditPanel
                task={selectedTask}
                projects={projects}
                timezone={user.timezone}
                currentTimer={timer}
                busy={busy || timerPending}
                onClose={() => setSelectedTaskId(null)}
                onUpdate={updateTask}
                onDelete={deleteTask}
                onStart={startTimer}
              />
            </div>
          ) : null}

          {activeView === "inbox" ? (
            <div className="inbox-view">
              <section className="panel filter-card" aria-labelledby="task-view-title">
                <h2 className="visually-hidden" id="task-view-title">할 일 찾기</h2>
                <TaskFiltersForm
                  projects={projects}
                  filters={filters}
                  busy={busy}
                  onApply={(nextFilters) => perform(async () => {
                    setFilters(nextFilters);
                    await loadTasks(nextFilters);
                  })}
                />
              </section>
              <div className="find-results">
                <TaskList
                  title={hasActiveInboxSearch ? "검색 결과" : "중요 업무 Top 4"}
                  tasks={inboxTasks}
                  projects={projects}
                  timezone={user.timezone}
                  currentTimer={timer}
                  selectedTaskId={selectedTaskId}
                  busy={busy || timerPending}
                  onSelect={(task) => setSelectedTaskId(task.id)}
                  onComplete={completeTask}
                  onStart={startTimer}
                />
              </div>
            </div>
          ) : null}

          {activeView === "calendar" ? (
            <div className="records-view">
              <TaskActivityCalendar
                report={visibleActivityReport}
                focusReport={visibleFocusReport}
                period={reportPeriod}
                anchor={expectedReportAnchor}
                today={localToday || todayInTimeZone(user.timezone)}
                loading={reportLoading}
                onPeriodChange={(period) => {
                  setReportAnchor((current) => canonicalReportAnchor(
                    period,
                    current || localToday || selectedDayDate,
                  ));
                  setReportPeriod(period);
                }}
                onMove={(direction) => {
                  setReportAnchor((current) => canonicalReportAnchor(
                    reportPeriod,
                    shiftReportAnchor(
                      canonicalReportAnchor(
                        reportPeriod,
                        current || localToday || selectedDayDate,
                      ),
                      reportPeriod,
                      direction,
                    ),
                  ));
                }}
                onToday={() => setReportAnchor(canonicalReportAnchor(
                  reportPeriod,
                  localToday || todayInTimeZone(user.timezone),
                ))}
                onSelectDay={(date) => {
                  setReportAnchor(date);
                  setReportPeriod("day");
                }}
              />
            </div>
          ) : null}

          {activeView === "settings" ? (
            <div className="settings-view">
              <section className="panel settings-card" aria-labelledby="account-title">
                <div className="section-heading">
                  <h2 id="account-title">내 계정</h2>
                </div>
                <AccountSettings
                  user={user}
                  busy={busy}
                  onUpdate={(timezone) => perform(async () => {
                    const response = await api.updateMe(timezone);
                    invalidateReports();
                    setUser(response.user);
                    setReportAnchor(todayInTimeZone(response.user.timezone));
                    await loadTasks(filters);
                  })}
                />
                <button className="text-button danger" disabled={busy} onClick={() => void logout()}>
                  로그아웃
                </button>
              </section>
              <ProjectSection
                projects={projects}
                busy={busy}
                onCreate={(name, idempotencyKey) => performCreate(async () => {
                  const project = await api.createProject(name, null, idempotencyKey);
                  setProjects((current) => [...current, project]);
                })}
                onUpdate={(project, name) => perform(async () => {
                  const updated = await api.updateProject(project.id, {
                    name,
                    color: project.color,
                  });
                  setProjects((current) =>
                    current.map((item) => item.id === updated.id ? updated : item),
                  );
                })}
                onDelete={(project) => perform(async () => {
                  if (!window.confirm(`“${project.name}” 프로젝트를 삭제할까요?`)) return;
                  await api.deleteProject(project.id);
                  if (filters.projectId === project.id) {
                    const nextFilters = { ...filters, projectId: "" };
                    setFilters(nextFilters);
                    await loadTasks(nextFilters);
                  } else {
                    await loadTasks(filters);
                  }
                  setProjects((current) => current.filter((item) => item.id !== project.id));
                })}
              />
              <PetPanel
                task={activeTask ?? selectedTask ?? undefined}
                timer={timer}
                elapsedSeconds={displayedTimerSeconds}
                controllerRef={petController}
                open={petOpen}
                onOpenChange={setPetOpen}
              />
            </div>
          ) : null}
        </main>
        <TimerDock
          view={activeView}
          timer={timer}
          task={activeTask}
          fallbackTask={selectedTask}
          elapsedSeconds={displayedTimerSeconds}
          timerPending={timerPending}
          startBlocked={busy}
          onStart={startTimer}
          onAction={timerAction}
          onOpenFocus={() => setActiveView("focus")}
        />
        <TaskComposerDialog
          open={composerOpen}
          projects={projects}
          today={activeView === "today"
            ? selectedDayDate
            : activeView === "calendar" && reportAnchor
              ? reportAnchor
              : localToday || todayInTimeZone(user.timezone)}
          busy={busy}
          onClose={() => setComposerOpen(false)}
          onCreate={createTask}
        />
      </div>
    </div>
  );
}
