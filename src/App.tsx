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

type CompletionFilter = "all" | "open" | "done";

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

interface AuthScreenProps {
  initialError: string;
  onAuthenticate(
    mode: "login" | "register",
    email: string,
    password: string,
    timezone: string,
  ): Promise<void>;
}

function AuthScreen({ initialError, onAuthenticate }: AuthScreenProps) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [timezone, setTimezone] = useState(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Seoul",
  );
  const [error, setError] = useState(initialError);
  const [busy, setBusy] = useState(false);

  useEffect(() => setError(initialError), [initialError]);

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
      <section className="panel auth-panel" aria-labelledby="auth-title">
        <h1 id="auth-title">Molip</h1>
        <p>오늘 할 일과 집중 시간을 한곳에서 기록합니다.</p>
        <div className="button-row" role="group" aria-label="계정 동작 선택">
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
          <button type="submit" disabled={busy}>
            {busy ? "처리 중…" : mode === "login" ? "로그인" : "계정 만들기"}
          </button>
        </form>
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
}: {
  projects: Project[];
  timezone: string;
  today: string;
  busy: boolean;
  onCreate(task: TaskInput, idempotencyKey: string): Promise<boolean>;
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
    <section className="panel" aria-labelledby="new-task-title">
      <h2 id="new-task-title">할 일 추가</h2>
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          if (await onCreate({ ...values, title: values.title.trim() }, createKey)) {
            setValues(emptyTask());
            setCreateKey(newIdempotencyKey());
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
        <button disabled={busy || !values.title.trim()}>할 일 추가</button>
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
  busy: boolean;
  onComplete(task: Task, completed: boolean): Promise<void>;
  onUpdate(id: string, task: TaskInput): Promise<void>;
  onDelete(task: Task): Promise<void>;
  onStart(task: Task): Promise<void>;
}

function TaskList(props: TaskListProps) {
  return (
    <section className="panel" aria-labelledby="tasks-title">
      <h2 id="tasks-title">할 일</h2>
      {props.tasks.length === 0 ? <p>조건에 맞는 할 일이 없습니다.</p> : null}
      <ul className="task-list">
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
  busy,
  onComplete,
  onUpdate,
  onDelete,
  onStart,
}: TaskListProps & { task: Task }) {
  const [editing, setEditing] = useState<TaskInput>(() => ({ ...task }));
  useEffect(() => setEditing({ ...task }), [task]);
  const project = projects.find((item) => item.id === task.project_id);
  const isTimed = currentTimer?.task_id === task.id;

  return (
    <li className={task.completed_at ? "completed" : ""}>
      <div className="task-heading">
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={Boolean(task.completed_at)}
            disabled={busy}
            onChange={(event) => void onComplete(task, event.target.checked)}
          />
          <strong>{task.title}</strong>
        </label>
        <button
          type="button"
          disabled={busy || Boolean(currentTimer) || Boolean(task.completed_at)}
          onClick={() => void onStart(task)}
        >
          {isTimed ? "타이머 사용 중" : "타이머 시작"}
        </button>
      </div>
      <dl className="task-meta">
        <div><dt>프로젝트</dt><dd>{project?.name ?? "없음"}</dd></div>
        <div><dt>예상</dt><dd>{task.estimate_minutes}분</dd></div>
        <div><dt>우선순위</dt><dd>{priorityName(task.priority)}</dd></div>
        <div><dt>기록</dt><dd>{formatDuration(task.tracked_seconds)}</dd></div>
        {task.scheduled_date ? <div><dt>예정</dt><dd>{task.scheduled_date}</dd></div> : null}
        {task.due_at ? (
          <div>
            <dt>마감</dt>
            <dd>
              <time dateTime={task.due_at}>
                {formatDateTimeInTimeZone(task.due_at, timezone)} ({timezone})
              </time>
            </dd>
          </div>
        ) : null}
      </dl>
      {task.notes ? <p className="notes">{task.notes}</p> : null}
      <details>
        <summary>편집</summary>
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            await onUpdate(task.id, { ...editing, title: editing.title.trim() });
          }}
        >
          <TaskFormFields
            idPrefix={`edit-${task.id}`}
            projects={projects}
            timezone={timezone}
            values={editing}
            onChange={setEditing}
          />
          <div className="button-row">
            <button disabled={busy || !editing.title.trim()}>변경 저장</button>
            <button
              className="danger"
              type="button"
              disabled={busy || isTimed}
              onClick={() => void onDelete(task)}
            >
              삭제
            </button>
          </div>
        </form>
      </details>
    </li>
  );
}

function TimerPanel({
  timer,
  task,
  elapsedSeconds,
  busy,
  onAction,
}: {
  timer: Timer | null;
  task: Task | undefined;
  elapsedSeconds: number;
  busy: boolean;
  onAction(action: "pause" | "resume" | "stop"): Promise<void>;
}) {
  return (
    <section className="panel" aria-labelledby="timer-title">
      <h2 id="timer-title">타이머</h2>
      {timer ? (
        <>
          <p><strong>{task?.title ?? "현재 할 일"}</strong></p>
          <p className="timer-display" role="timer" aria-live="off">
            {formatDuration(elapsedSeconds)}
          </p>
          <p>상태: {timer.status === "running" ? "진행 중" : "일시정지"}</p>
          <div className="button-row">
            {timer.status === "running" ? (
              <button disabled={busy} onClick={() => void onAction("pause")}>일시정지</button>
            ) : (
              <button disabled={busy} onClick={() => void onAction("resume")}>재개</button>
            )}
            <button disabled={busy} onClick={() => void onAction("stop")}>종료</button>
          </div>
          <small>표시 시간은 서버가 기록한 구간 시작 시각으로 매번 다시 계산됩니다.</small>
        </>
      ) : (
        <p>활성 타이머가 없습니다. 할 일 목록에서 타이머를 시작하세요.</p>
      )}
    </section>
  );
}

function PetPanel({
  task,
  timer,
  elapsedSeconds,
  controllerRef,
}: {
  task: Task | undefined;
  timer: Timer | null;
  elapsedSeconds: number;
  controllerRef: React.MutableRefObject<PetWindowController | null>;
}) {
  const [open, setOpen] = useState(false);
  const [opening, setOpening] = useState(false);
  const [message, setMessage] = useState("");
  const mounted = useRef(true);
  const supported = supportsDocumentPip();
  const capabilityHelp = documentPipHelp();

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      controllerRef.current?.close();
      controllerRef.current = null;
    };
  }, [controllerRef]);

  async function launchPet() {
    if (opening) return;
    setOpening(true);
    setMessage("");
    try {
      controllerRef.current?.close();
      const controller = await openPet(task, timer, elapsedSeconds, () => {
        controllerRef.current = null;
        if (mounted.current) setOpen(false);
      });
      if (!mounted.current) {
        controller.close();
        return;
      }
      controllerRef.current = controller;
      setOpen(true);
    } catch (error) {
      setOpen(false);
      setMessage(`${errorMessage(error)} 페이지 안 펫은 계속 사용할 수 있습니다.`);
    } finally {
      setOpening(false);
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sessionError, setSessionError] = useState("");
  const [nowMonotonicMs, setNowMonotonicMs] = useState(() => performance.now());
  const [localToday, setLocalToday] = useState("");
  const petController = useRef<PetWindowController | null>(null);
  const taskRequest = useRef(0);
  const timerRequest = useRef(0);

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

  const activeTask = timer ? knownTasks[timer.task_id] : undefined;
  const displayedTimerSeconds = elapsedFromServerObservation(
    timer,
    timerObservation.seconds,
    timerObservation.at,
    nowMonotonicMs,
  );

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
    setUser(response.user);
    await loadDashboard(initialFilters);
    setFilters(initialFilters);
    setSessionError("");
    setSession("authenticated");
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
      setSession("anonymous");
    });
  }

  const projectById = useMemo(
    () => new Map(projects.map((project) => [project.id, project])),
    [projects],
  );

  if (session === "checking") {
    return <main className="loading" aria-busy="true"><p>계정을 확인하는 중입니다…</p></main>;
  }

  if (session === "anonymous") {
    return <AuthScreen initialError={sessionError} onAuthenticate={authenticate} />;
  }

  return (
    <>
      <header className="site-header">
        <div>
          <h1>Molip</h1>
          <p>오늘 할 일과 집중 기록</p>
        </div>
        <div className="account">
          {user ? (
            <AccountSettings
              user={user}
              busy={busy}
              onUpdate={(timezone) => perform(async () => {
                const response = await api.updateMe(timezone);
                setUser(response.user);
                await Promise.all([loadTasks(filters), loadReports()]);
              })}
            />
          ) : null}
          <button disabled={busy} onClick={() => void logout()}>로그아웃</button>
        </div>
      </header>
      <main className="app-shell" aria-busy={busy}>
        {error ? <p className="error full-width" role="alert">{error}</p> : null}
        <div className="primary-column">
          <NewTaskForm
            projects={projects}
            timezone={user?.timezone ?? "UTC"}
            today={localToday || todayInTimeZone(user?.timezone ?? "UTC")}
            busy={busy}
            onCreate={(input, idempotencyKey) => performCreate(async () => {
              const created = await api.createTask(input, idempotencyKey);
              rememberTasks([created]);
              await loadTasks(filters);
            })}
          />
          <section className="panel" aria-labelledby="task-view-title">
            <h2 id="task-view-title">오늘 보기 · 검색 · 필터</h2>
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
          <TaskList
            tasks={tasks}
            projects={projects}
            timezone={user?.timezone ?? "UTC"}
            currentTimer={timer}
            busy={busy}
            onComplete={(task, completed) => perform(async () => {
              const updated = await api.complete(task.id, completed);
              rememberTasks([updated]);
              await Promise.all([loadTasks(filters), loadReports()]);
            })}
            onUpdate={(id, input) => perform(async () => {
              const updated = await api.updateTask(id, input);
              rememberTasks([updated]);
              await loadTasks(filters);
            })}
            onDelete={(task) => perform(async () => {
              if (!window.confirm(`“${task.title}” 할 일을 삭제할까요?`)) return;
              await api.deleteTask(task.id);
              setKnownTasks((current) => {
                const next = { ...current };
                delete next[task.id];
                return next;
              });
              await Promise.all([loadTasks(filters), loadReports()]);
            })}
            onStart={(task) => perform(async () => {
              const response = await api.timerAction("start", task.id);
              rememberTasks([task]);
              timerRequest.current += 1;
              applyTimerSnapshot(response);
            })}
          />
        </div>
        <aside className="side-column" aria-label="프로젝트, 타이머와 실험 기능">
          <TimerPanel
            timer={timer}
            task={activeTask}
            elapsedSeconds={displayedTimerSeconds}
            busy={busy}
            onAction={(action) => perform(async () => {
              const response = await api.timerAction(action);
              timerRequest.current += 1;
              applyTimerSnapshot(response);
              if (action === "stop") {
                await Promise.all([loadTasks(filters), loadReports()]);
              }
            })}
          />
          <PetPanel
            task={activeTask}
            timer={timer}
            elapsedSeconds={displayedTimerSeconds}
            controllerRef={petController}
          />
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
          <p className="visually-hidden">
            현재 프로젝트 수 {projectById.size}개
          </p>
        </aside>
        <div className="reports full-width">
          <ReportPanel title="일간 기록" report={daily} />
          <ReportPanel title="주간 기록" report={weekly} />
        </div>
      </main>
    </>
  );
}
