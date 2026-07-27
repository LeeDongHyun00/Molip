import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  ApiError,
  api,
  newIdempotencyKey,
  type Project,
  type Report,
  type Task,
  type TaskFilters,
  type TaskInput,
  type Timer,
  type TimerSnapshot,
  type User,
} from "./api";
import {
  dateTimeLocalValue,
  elapsedFromServerObservation,
  formatDateTimeInTimeZone,
  formatDuration,
  isValidTimeZone,
  localDateTimeToIso,
  snapshotElapsedSeconds,
  todayInTimeZone,
} from "./domain.js";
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
  today: true,
  q: "",
  completion: "open",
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

function taskToInput(task: Task): TaskInput {
  return {
    project_id: task.project_id,
    title: task.title,
    notes: task.notes,
    estimate_minutes: task.estimate_minutes,
    priority: task.priority,
    due_at: task.due_at,
    scheduled_date: task.scheduled_date,
  };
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
          <p className="eyebrow">Quiet focus, every day</p>
          <h1>해야 할 일은 선명하게.<br />집중은 조용하게.</h1>
          <p>오늘 할 일과 집중 시간을 한곳에서 기록합니다.</p>
        </div>
        <div className="auth-focus-preview">
          <span>오늘의 집중</span>
          <strong>48:12</strong>
          <div><i /></div>
          <small>흐름을 잃지 않고, 서버 시간으로 정확하게</small>
        </div>
      </section>
      <section className="auth-panel" aria-labelledby="auth-title">
        <div className="auth-mobile-brand">
          <span className="brand-mark">
            <img src="/assets/figma/brand-mark.svg" alt="" />
          </span>
          <span>몰입</span>
        </div>
        <p className="eyebrow">Welcome to Molip</p>
        <h1 id="auth-title">{mode === "login" ? "다시 몰입해 볼까요?" : "집중 공간을 만드세요"}</h1>
        <p className="auth-description">
          {mode === "login"
            ? "오늘의 흐름이 기다리고 있어요."
            : "일정과 집중 기록을 안전하게 동기화합니다."}
        </p>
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
          계속하면 서비스 운영에 필요한 계정 정보 처리에 동의하게 됩니다.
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
  timezone: string;
  values: TaskInput;
  onChange(values: TaskInput): void;
}

function TaskFormFields({
  idPrefix,
  projects,
  timezone,
  values,
  onChange,
}: TaskFormFieldsProps) {
  return (
    <div className="form-grid">
      <label htmlFor={`${idPrefix}-title`}>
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
      <label htmlFor={`${idPrefix}-estimate`}>
        예상 시간 (분)
        <input
          id={`${idPrefix}-estimate`}
          type="number"
          min="0"
          max="10080"
          value={values.estimate_minutes ?? 0}
          onChange={(event) =>
            onChange({ ...values, estimate_minutes: Number(event.target.value) })
          }
        />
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
      <label htmlFor={`${idPrefix}-scheduled`}>
        오늘/예정 날짜
        <input
          id={`${idPrefix}-scheduled`}
          type="date"
          value={values.scheduled_date ?? ""}
          onChange={(event) =>
            onChange({ ...values, scheduled_date: event.target.value || null })
          }
        />
      </label>
      <label htmlFor={`${idPrefix}-due`}>
        마감 시각
        <input
          id={`${idPrefix}-due`}
          type="datetime-local"
          value={dateTimeLocalValue(values.due_at, timezone)}
          onChange={(event) => {
            const localValue = event.currentTarget.value;
            if (!localValue) {
              event.currentTarget.setCustomValidity("");
              onChange({ ...values, due_at: null });
              return;
            }
            const dueAt = localDateTimeToIso(localValue, timezone);
            if (!dueAt) {
              event.currentTarget.setCustomValidity(
                "이 시간대에 존재하지 않는 시각입니다. 다른 마감 시각을 선택하세요.",
              );
              event.currentTarget.reportValidity();
              return;
            }
            event.currentTarget.setCustomValidity("");
            onChange({ ...values, due_at: dueAt });
          }}
        />
      </label>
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
  timezone,
  today,
  busy,
  onCreate,
  onCreated,
}: {
  projects: Project[];
  timezone: string;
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
      estimate_minutes: 25,
      priority: 2,
      due_at: null,
      scheduled_date: today,
    }),
    [today],
  );
  const [values, setValues] = useState<TaskInput>(emptyTask);
  const [createKey, setCreateKey] = useState(newIdempotencyKey);

  useEffect(() => {
    setValues((current) => {
      const pristine = !current.title && !current.notes && !current.due_at;
      return pristine
        ? { ...current, scheduled_date: today }
        : current;
    });
    setCreateKey(newIdempotencyKey());
  }, [today]);

  return (
    <section className="task-composer" aria-labelledby="new-task-heading">
      <h2 id="new-task-heading">새 할 일</h2>
      <p>해야 할 일을 적고, 예상 시간을 정해 오늘의 범위를 선명하게 만드세요.</p>
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          if (await onCreate({ ...values, title: values.title.trim() }, createKey)) {
            setValues(emptyTask());
            setCreateKey(newIdempotencyKey());
            onCreated?.();
          }
        }}
      >
        <TaskFormFields
          idPrefix="new-task"
          projects={projects}
          timezone={timezone}
          values={values}
          onChange={(nextValues) => {
            setValues(nextValues);
            setCreateKey(newIdempotencyKey());
          }}
        />
        <button className="primary-button" disabled={busy || !values.title.trim()}>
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
  onChange,
  onApply,
}: {
  projects: Project[];
  filters: Filters;
  busy: boolean;
  onChange(filters: Filters): void;
  onApply(filters: Filters): Promise<void>;
}) {
  return (
    <form
      className="filter-form"
      aria-label="할 일 검색 및 필터"
      onSubmit={(event) => {
        event.preventDefault();
        void onApply(filters);
      }}
    >
      <label>
        검색
        <input
          type="search"
          value={filters.q}
          onChange={(event) => onChange({ ...filters, q: event.target.value })}
        />
      </label>
      <label>
        프로젝트
        <select
          value={filters.projectId}
          onChange={(event) => onChange({ ...filters, projectId: event.target.value })}
        >
          <option value="">전체</option>
          {projects.map((project) => (
            <option key={project.id} value={project.id}>{project.name}</option>
          ))}
        </select>
      </label>
      <label>
        완료 상태
        <select
          value={filters.completion}
          onChange={(event) =>
            onChange({ ...filters, completion: event.target.value as CompletionFilter })
          }
        >
          <option value="all">전체</option>
          <option value="open">미완료</option>
          <option value="done">완료</option>
        </select>
      </label>
      <label>
        우선순위
        <select
          value={filters.priority}
          onChange={(event) => onChange({ ...filters, priority: event.target.value })}
        >
          <option value="">전체</option>
          <option value="0">없음</option>
          <option value="1">낮음</option>
          <option value="2">보통</option>
          <option value="3">높음</option>
          <option value="4">긴급</option>
        </select>
      </label>
      <label>
        마감 시작
        <input
          type="date"
          value={filters.dueFrom}
          onChange={(event) => onChange({ ...filters, dueFrom: event.target.value })}
        />
      </label>
      <label>
        마감 끝
        <input
          type="date"
          value={filters.dueTo}
          onChange={(event) => onChange({ ...filters, dueTo: event.target.value })}
        />
      </label>
      <label className="checkbox-label">
        <input
          type="checkbox"
          checked={filters.today}
          onChange={(event) => onChange({ ...filters, today: event.target.checked })}
        />
        오늘 보기
      </label>
      <div className="button-row">
        <button disabled={busy}>조회</button>
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            onChange(initialFilters);
            void onApply(initialFilters);
          }}
        >
          초기화
        </button>
      </div>
    </form>
  );
}

interface TaskListProps {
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

  return (
    <section className="today-list" aria-labelledby="tasks-title">
      <div className="list-heading">
        <div>
          <h2 id="tasks-title">오늘의 할 일</h2>
          <p>{openCount}개 남음 · 예상 {props.tasks.reduce((sum, task) => sum + (task.completed_at ? 0 : task.estimate_minutes), 0)}분</p>
        </div>
        <span>{props.tasks.length} tasks</span>
      </div>
      {props.tasks.length === 0 ? (
        <div className="empty-state">
          <span aria-hidden="true">✓</span>
          <h3>지금은 조용하네요</h3>
          <p>조건에 맞는 할 일이 없습니다. 새 할 일을 추가해 오늘의 범위를 정해 보세요.</p>
        </div>
      ) : null}
      <ul className="quiet-task-list">
        {props.tasks.map((task) => <TaskRow key={task.id} task={task} {...props} />)}
      </ul>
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
  const due = task.due_at
    ? formatDateTimeInTimeZone(task.due_at, timezone)
    : task.scheduled_date;

  return (
    <li
      className={[
        "quiet-task-row",
        task.completed_at ? "is-completed" : "",
        isSelected ? "is-selected" : "",
        isTimed ? "is-timed" : "",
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
          <strong>{task.title}</strong>
          <span className="task-subline">
            <span>{project?.name ?? "개인"}</span>
            {due ? <span>{due}</span> : null}
            {task.priority > 0 ? <span>{priorityName(task.priority)}</span> : null}
          </span>
        </span>
        <span className="task-duration">
          <span>{task.estimate_minutes}분</span>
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
        <img src="/assets/figma/icon-focus-blue.svg" alt="" />
      </button>
      {isTimed ? <span className="active-task-indicator">집중 중</span> : null}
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
  onUpdate(id: string, task: TaskInput): Promise<void>;
  onDelete(task: Task): Promise<void>;
  onStart(task: Task): Promise<void>;
}) {
  const [editing, setEditing] = useState<TaskInput | null>(
    task ? taskToInput(task) : null,
  );

  useEffect(() => setEditing(task ? taskToInput(task) : null), [task]);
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
        <p className="eyebrow">Quick edit</p>
        <h2>할 일을 선택하세요</h2>
        <p>목록에서 한 항목을 고르면 일정, 예상 시간, 우선순위를 이 자리에서 바로 다듬을 수 있어요.</p>
      </aside>
    );
  }

  const isTimed = currentTimer?.task_id === task.id;

  return (
    <aside className="quick-panel" aria-labelledby="quick-panel-title">
      <div className="quick-panel-heading">
        <div>
          <p className="eyebrow">선택한 할 일</p>
          <h2 id="quick-panel-title">빠른 편집</h2>
        </div>
        <button type="button" className="icon-button" onClick={onClose} aria-label="빠른 편집 닫기">
          ×
        </button>
      </div>
      <form
        className="quick-edit-form"
        onSubmit={async (event) => {
          event.preventDefault();
          await onUpdate(task.id, { ...editing, title: editing.title.trim() });
        }}
      >
        <TaskFormFields
          idPrefix={`quick-${task.id}`}
          projects={projects}
          timezone={timezone}
          values={editing}
          onChange={setEditing}
        />
        <div className="quick-summary">
          <span>예상 집중</span>
          <strong>{editing.estimate_minutes ?? 0}분</strong>
          <small>저장된 집중 시간 {formatDuration(task.tracked_seconds)}</small>
        </div>
        <button
          type="button"
          className="focus-start-button"
          disabled={busy || Boolean(currentTimer) || Boolean(task.completed_at)}
          onClick={() => void onStart(task)}
        >
          <img src="/assets/figma/icon-focus-blue.svg" alt="" />
          {isTimed ? "이 할 일에 집중 중" : currentTimer ? "다른 집중이 진행 중" : "집중 시작"}
        </button>
        <button
          className="save-button"
          disabled={busy || !editing.title.trim()}
        >
          변경 저장
        </button>
        <button
          className="danger text-button"
          type="button"
          disabled={busy || isTimed}
          onClick={() => void onDelete(task)}
        >
          할 일 삭제
        </button>
      </form>
    </aside>
  );
}

function TimerDock({
  timer,
  task,
  fallbackTask,
  elapsedSeconds,
  busy,
  onStart,
  onAction,
  onOpenFocus,
}: {
  timer: Timer | null;
  task: Task | undefined;
  fallbackTask: Task | null;
  elapsedSeconds: number;
  busy: boolean;
  onStart(task: Task): Promise<void>;
  onAction(action: "pause" | "resume" | "stop"): Promise<void>;
  onOpenFocus(): void;
}) {
  const dockTask = task ?? fallbackTask;

  return (
    <section className={`timer-dock ${timer ? "has-timer" : ""}`} aria-label="집중 타이머">
      <button
        type="button"
        className="timer-task-copy"
        disabled={!timer}
        onClick={onOpenFocus}
      >
        <span>{timer ? (timer.status === "running" ? "집중 중" : "일시정지") : "집중 준비"}</span>
        <strong>{dockTask?.title ?? "할 일을 선택하세요"}</strong>
      </button>
      <p className="timer-display" role="timer" aria-live="off">
        {timer ? formatDuration(elapsedSeconds) : "00:00"}
      </p>
      <div className="timer-actions">
        {timer ? (
          <>
            <button
              type="button"
              className="timer-primary"
              disabled={busy}
              onClick={() => void onAction(timer.status === "running" ? "pause" : "resume")}
              aria-label={timer.status === "running" ? "타이머 일시정지" : "타이머 재개"}
            >
              {timer.status === "running" ? "Ⅱ" : <img src="/assets/figma/icon-play-white.svg" alt="" />}
            </button>
            <button
              type="button"
              className="timer-stop"
              disabled={busy}
              onClick={() => void onAction("stop")}
            >
              종료
            </button>
          </>
        ) : (
          <button
            type="button"
            className="timer-primary"
            disabled={busy || !fallbackTask || Boolean(fallbackTask.completed_at)}
            onClick={() => fallbackTask && void onStart(fallbackTask)}
            aria-label={fallbackTask ? `${fallbackTask.title} 집중 시작` : "집중할 할 일을 선택하세요"}
          >
            <img src="/assets/figma/icon-play-white.svg" alt="" />
          </button>
        )}
      </div>
      <span className="visually-hidden" aria-live="polite">
        {timer ? `타이머 ${timer.status === "running" ? "진행 중" : "일시정지"}` : "활성 타이머 없음"}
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

function ReportPanel({ title, report }: { title: string; report: Report | null }) {
  return (
    <section className="panel report" aria-label={title}>
      <h2>{title}</h2>
      {report ? (
        <>
          <dl>
            <div><dt>집중 시간</dt><dd>{formatDuration(report.total_seconds)}</dd></div>
            <div><dt>완료한 할 일</dt><dd>{report.completed_tasks}개</dd></div>
          </dl>
          {report.tasks.length ? (
            <table>
              <caption>{title} 할 일별 집중 기록</caption>
              <thead><tr><th scope="col">할 일</th><th scope="col">시간</th></tr></thead>
              <tbody>
                {report.tasks.map((item) => (
                  <tr key={item.task_id}><td>{item.title}</td><td>{formatDuration(item.seconds)}</td></tr>
                ))}
              </tbody>
            </table>
          ) : <p>집중 기록이 없습니다.</p>}
        </>
      ) : <p>보고서를 불러오는 중입니다.</p>}
    </section>
  );
}

function AppSidebar({
  activeView,
  tasks,
  projects,
  onNavigate,
  onProject,
}: {
  activeView: AppView;
  tasks: Task[];
  projects: Project[];
  onNavigate(view: AppView): void;
  onProject(projectId: string): void;
}) {
  const openCount = tasks.filter((task) => !task.completed_at).length;
  const items: Array<{ id: AppView; label: string; icon: string; count?: number }> = [
    { id: "today", label: "오늘", icon: "nav-today.svg", count: openCount },
    { id: "inbox", label: "수신함", icon: "nav-inbox.svg" },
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
        ) : <p>프로젝트를 만들어 보세요.</p>}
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
  user,
  onAdd,
}: {
  view: AppView;
  date: string;
  user: User;
  onAdd(): void;
}) {
  const titles: Record<Exclude<AppView, "focus">, { eyebrow: string; title: string }> = {
    today: { eyebrow: date, title: "오늘" },
    inbox: { eyebrow: "모든 할 일", title: "수신함" },
    calendar: { eyebrow: "일간 · 주간", title: "집중 기록" },
    settings: { eyebrow: "계정 · 프로젝트", title: "설정" },
  };
  const copy = titles[view === "focus" ? "today" : view];

  return (
    <header className="page-header">
      <div>
        <p>{copy.eyebrow}</p>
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
  timezone,
  today,
  busy,
  onClose,
  onCreate,
}: {
  open: boolean;
  projects: Project[];
  timezone: string;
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
        timezone={timezone}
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
  busy,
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
  busy: boolean;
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
  const targetSeconds = Math.max(0, (displayTask?.estimate_minutes ?? 0) * 60);
  const remainingSeconds = Math.max(0, targetSeconds - elapsedSeconds);
  const progress = targetSeconds > 0
    ? Math.min(100, (elapsedSeconds / targetSeconds) * 100)
    : 0;

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.matches("input, textarea, select, button")) return;
      if (event.key === "Escape") onExit();
      if (event.code === "Space" && timer) {
        event.preventDefault();
        void onAction(timer.status === "running" ? "pause" : "resume");
      }
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, [onAction, onExit, timer]);

  return (
    <main className="focus-screen" id="main-content" tabIndex={-1}>
      <img className="focus-halo" src="/assets/figma/focus-halo.svg" alt="" />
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
          {timer ? (timer.status === "running" ? "집중 중 · 서버 동기화" : "잠시 멈춤") : "집중 준비"}
        </p>
        <h1 id="focus-task-title">{displayTask?.title ?? "집중할 일을 선택하세요"}</h1>
        <p>{project?.name ?? "개인"} · 목표 {displayTask?.estimate_minutes ?? 0}분</p>
        <span>집중한 시간</span>
        <strong className="focus-time" role="timer" aria-live="off">
          {timer ? formatDuration(elapsedSeconds) : "00:00"}
        </strong>
        <div className="focus-progress" aria-label={`집중 목표 ${Math.round(progress)}% 완료`}>
          <div><span style={{ width: `${progress}%` }} /></div>
          <small>
            {targetSeconds
              ? `${formatDuration(remainingSeconds)} 남음 · ${displayTask?.estimate_minutes}분 세션`
              : "예상 시간을 설정하면 진행률을 볼 수 있어요."}
          </small>
        </div>
      </section>
      <aside className="focus-controls" aria-labelledby="focus-controls-title">
        <div className="focus-controls-heading">
          <div>
            <p>현재 집중</p>
            <h2 id="focus-controls-title">집중 컨트롤</h2>
          </div>
          <button type="button" onClick={onExit}>접기</button>
        </div>
        <div className="focus-status-card">
          <span>{timer?.status === "running" ? "● 진행 중" : timer ? "Ⅱ 일시정지" : "○ 준비됨"}</span>
          <strong>{displayTask?.title ?? "할 일을 선택하세요"}</strong>
          <div>
            <b>{timer ? formatDuration(elapsedSeconds) : "00:00"}</b>
            <small>{timer ? "서버와 동기화됨" : "아직 시작 전"}</small>
          </div>
        </div>
        {timer ? (
          <>
            <button
              className="focus-pause"
              type="button"
              disabled={busy}
              onClick={() => void onAction(timer.status === "running" ? "pause" : "resume")}
            >
              {timer.status === "running" ? "일시정지" : "집중 재개"}
            </button>
            <button
              className="focus-end"
              type="button"
              disabled={busy}
              onClick={() => void onAction("stop")}
            >
              집중 종료
            </button>
          </>
        ) : (
          <button
            className="focus-pause"
            type="button"
            disabled={busy || !displayTask || Boolean(displayTask.completed_at)}
            onClick={() => displayTask && void onStart(displayTask)}
          >
            집중 시작
          </button>
        )}
        <div className="focus-task-picker">
          <label htmlFor="focus-task-select">집중할 할 일</label>
          <select
            id="focus-task-select"
            value={displayTask?.id ?? ""}
            disabled={Boolean(timer)}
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
        <p className="focus-shortcuts">Space 일시정지 · Esc 화면 닫기</p>
        <small>연결이 끊겨도 마지막 서버 시각을 기준으로 다시 맞춥니다.</small>
      </aside>
      {nextTask ? (
        <button type="button" className="next-task-card" onClick={() => onSelect(nextTask)}>
          <span><small>다음 작업</small><strong>{nextTask.title}</strong></span>
          <span>{nextTask.estimate_minutes}분</span>
        </button>
      ) : null}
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
  const [daily, setDaily] = useState<Report | null>(null);
  const [weekly, setWeekly] = useState<Report | null>(null);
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
  const didAutoSelectTask = useRef(false);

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

  const loadTasks = useCallback(async (nextFilters: Filters) => {
    const requestNumber = ++taskRequest.current;
    const response = await api.tasks(apiFilters(nextFilters));
    if (requestNumber === taskRequest.current) setTasks(response.tasks);
    rememberTasks(response.tasks);
  }, [rememberTasks]);

  const loadReports = useCallback(async () => {
    const [nextDaily, nextWeekly] = await Promise.all([api.daily(), api.weekly()]);
    setDaily(nextDaily);
    setWeekly(nextWeekly);
  }, []);

  const loadDashboard = useCallback(async (nextFilters: Filters) => {
    const [projectResponse, taskResponse, timerResponse, nextDaily, nextWeekly] =
      await Promise.all([
        api.projects(),
        api.tasks(apiFilters(nextFilters)),
        api.timer(),
        api.daily(),
        api.weekly(),
      ]);
    setProjects(projectResponse.projects);
    setTasks(taskResponse.tasks);
    rememberTasks(taskResponse.tasks);
    applyTimerSnapshot(timerResponse);
    setDaily(nextDaily);
    setWeekly(nextWeekly);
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
    if (session !== "authenticated") return;
    const restoreTimer = () => {
      if (document.visibilityState === "hidden") return;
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
      void Promise.all([loadTasks(filters), loadReports()]).catch((nextError) => {
        setError(errorMessage(nextError));
      });
    };
    window.addEventListener("focus", refreshDateBoundary);
    document.addEventListener("visibilitychange", refreshDateBoundary);
    const interval = window.setInterval(refreshDateBoundary, 30_000);
    return () => {
      window.removeEventListener("focus", refreshDateBoundary);
      document.removeEventListener("visibilitychange", refreshDateBoundary);
      window.clearInterval(interval);
    };
  }, [filters, loadReports, loadTasks, session, user]);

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
  const todayLabel = useMemo(() => {
    const value = localToday || todayInTimeZone(user?.timezone ?? "UTC");
    const [year, month, day] = value.split("-").map(Number);
    if (!year || !month || !day) return value;
    return new Intl.DateTimeFormat("ko-KR", {
      month: "long",
      day: "numeric",
      weekday: "long",
      timeZone: "UTC",
    }).format(new Date(Date.UTC(year, month - 1, day)));
  }, [localToday, user?.timezone]);

  useEffect(() => {
    petController.current?.update(activeTask, timer, displayedTimerSeconds);
  }, [activeTask, displayedTimerSeconds, timer]);

  useEffect(() => () => petController.current?.close(), []);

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
      setUser(null);
      setProjects([]);
      setTasks([]);
      setKnownTasks({});
      setTimer(null);
      setTimerObservation({ seconds: 0, at: performance.now() });
      setDaily(null);
      setWeekly(null);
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
      await loadTasks(filters);
    });

  const completeTask = (task: Task, completed: boolean) =>
    perform(async () => {
      const updated = await api.complete(task.id, completed);
      rememberTasks([updated]);
      if (completed && selectedTaskId === task.id) setSelectedTaskId(null);
      await Promise.all([loadTasks(filters), loadReports()]);
    });

  const updateTask = (id: string, input: TaskInput) =>
    perform(async () => {
      const updated = await api.updateTask(id, input);
      rememberTasks([updated]);
      await loadTasks(filters);
    });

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
      await Promise.all([loadTasks(filters), loadReports()]);
    });

  const startTimer = (task: Task) =>
    perform(async () => {
      const response = await api.timerAction("start", task.id);
      rememberTasks([task]);
      timerRequest.current += 1;
      applyTimerSnapshot(response);
      setActiveView("focus");
    });

  const timerAction = (action: "pause" | "resume" | "stop") =>
    perform(async () => {
      const response = await api.timerAction(action);
      timerRequest.current += 1;
      applyTimerSnapshot(response);
      if (action === "stop") {
        await Promise.all([loadTasks(filters), loadReports()]);
      }
    });

  function navigateTo(nextView: AppView) {
    setComposerOpen(false);
    setActiveView(nextView);
    if (nextView === "today") {
      setFilters(initialFilters);
      void perform(() => loadTasks(initialFilters));
    } else if (nextView === "inbox") {
      const nextFilters = { ...initialFilters, today: false, completion: "all" as const };
      setFilters(nextFilters);
      void perform(() => loadTasks(nextFilters));
    } else if (nextView === "calendar") {
      void perform(loadReports);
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
    return <main className="loading" aria-busy="true"><p>계정을 확인하는 중입니다…</p></main>;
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
    return <main className="loading" aria-busy="true"><p>계정을 불러오는 중입니다…</p></main>;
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
          busy={busy}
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
        tasks={tasks}
        projects={projects}
        onNavigate={navigateTo}
        onProject={openProject}
      />
      <div className="workspace">
        <PageHeader
          view={activeView}
          date={todayLabel}
          user={user}
          onAdd={() => setComposerOpen(true)}
        />
        <main
          className={`workspace-main view-${activeView}`}
          id="main-content"
          tabIndex={-1}
          aria-busy={busy}
        >
          {error ? <p className="error global-error" role="alert">{error}</p> : null}
          {activeView === "today" ? (
            <div className="task-workspace">
              <TaskList
                tasks={tasks}
                projects={projects}
                timezone={user.timezone}
                currentTimer={timer}
                selectedTaskId={selectedTaskId}
                busy={busy}
                onSelect={(task) => setSelectedTaskId(task.id)}
                onComplete={completeTask}
                onStart={startTimer}
              />
              <QuickEditPanel
                task={selectedTask}
                projects={projects}
                timezone={user.timezone}
                currentTimer={timer}
                busy={busy}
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
                <div className="section-heading">
                  <div>
                    <p className="eyebrow">Search & filter</p>
                    <h2 id="task-view-title">할 일 찾기</h2>
                  </div>
                  <span>{tasks.length}개 결과</span>
                </div>
                <TaskFiltersForm
                  projects={projects}
                  filters={filters}
                  busy={busy}
                  onChange={setFilters}
                  onApply={(nextFilters) => perform(async () => {
                    setFilters(nextFilters);
                    await loadTasks(nextFilters);
                  })}
                />
              </section>
              <div className="task-workspace">
                <TaskList
                  tasks={tasks}
                  projects={projects}
                  timezone={user.timezone}
                  currentTimer={timer}
                  selectedTaskId={selectedTaskId}
                  busy={busy}
                  onSelect={(task) => setSelectedTaskId(task.id)}
                  onComplete={completeTask}
                  onStart={startTimer}
                />
                <QuickEditPanel
                  task={selectedTask}
                  projects={projects}
                  timezone={user.timezone}
                  currentTimer={timer}
                  busy={busy}
                  onClose={() => setSelectedTaskId(null)}
                  onUpdate={updateTask}
                  onDelete={deleteTask}
                  onStart={startTimer}
                />
              </div>
            </div>
          ) : null}

          {activeView === "calendar" ? (
            <div className="records-view">
              <section className="records-intro">
                <p className="eyebrow">Your quiet momentum</p>
                <h2>집중의 양보다 흐름을 봅니다.</h2>
                <p>서버에 기록된 실제 집중 구간을 기준으로 하루와 일주일의 리듬을 정리했어요.</p>
              </section>
              <div className="reports">
                <ReportPanel title="일간 기록" report={daily} />
                <ReportPanel title="주간 기록" report={weekly} />
              </div>
            </div>
          ) : null}

          {activeView === "settings" ? (
            <div className="settings-view">
              <section className="panel settings-card" aria-labelledby="account-title">
                <div className="section-heading">
                  <div>
                    <p className="eyebrow">Account</p>
                    <h2 id="account-title">내 계정</h2>
                  </div>
                </div>
                <AccountSettings
                  user={user}
                  busy={busy}
                  onUpdate={(timezone) => perform(async () => {
                    const response = await api.updateMe(timezone);
                    setUser(response.user);
                    await Promise.all([loadTasks(filters), loadReports()]);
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
          timer={timer}
          task={activeTask}
          fallbackTask={selectedTask}
          elapsedSeconds={displayedTimerSeconds}
          busy={busy}
          onStart={startTimer}
          onAction={timerAction}
          onOpenFocus={() => setActiveView("focus")}
        />
        <TaskComposerDialog
          open={composerOpen}
          projects={projects}
          timezone={user.timezone}
          today={localToday || todayInTimeZone(user.timezone)}
          busy={busy}
          onClose={() => setComposerOpen(false)}
          onCreate={createTask}
        />
      </div>
    </div>
  );
}
