import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import type {
  Project,
  Task,
  TaskInput,
  User,
} from "../api";
import { newIdempotencyKey } from "../api";
import { NewTaskForm } from "./TaskSurfaces";

export type AppView = "today" | "inbox" | "calendar" | "focus" | "settings";

export function GlobalErrorNotice({
  message,
  retryAvailable,
  retrying,
  onRetry,
}: {
  message: string;
  retryAvailable: boolean;
  retrying: boolean;
  onRetry(): void;
}) {
  if (!message) return null;
  return (
    <div className="error global-error" role="alert">
      <span>{message}</span>
      {retryAvailable ? (
        <button
          type="button"
          disabled={retrying}
          onClick={onRetry}
        >
          {retrying ? "다시 불러오는 중…" : "다시 시도"}
        </button>
      ) : null}
    </div>
  );
}

export function AppSidebar({
  activeView,
  dayName,
  tasks,
  projects,
  contextHidden = false,
  onNavigate,
  onProject,
}: {
  activeView: AppView;
  dayName: string;
  tasks: Task[];
  projects: Project[];
  contextHidden?: boolean;
  onNavigate(view: AppView): void;
  onProject(projectId: string): void;
}) {
  const openCount = tasks.filter((task) => !task.completed_at).length;
  const items: Array<{ id: AppView; label: string; icon: string; count?: number }> = [
    { id: "today", label: dayName, icon: "nav-today.svg", count: openCount },
    { id: "inbox", label: "검색", icon: "nav-search.svg" },
    { id: "calendar", label: "기록", icon: "nav-calendar.svg" },
    { id: "focus", label: "집중", icon: "nav-focus.svg" },
  ];

  return (
    <aside
      className={`app-sidebar${contextHidden ? " is-context-hidden" : ""}`}
      aria-hidden={contextHidden || undefined}
      inert={contextHidden || undefined}
    >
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

export function PageHeader({
  view,
  date,
  dayName,
  user,
  onAdd,
  onAddProject,
}: {
  view: AppView;
  date: string;
  dayName: string;
  user: User;
  onAdd(): void;
  onAddProject(): void;
}) {
  const titles: Record<Exclude<AppView, "focus">, { eyebrow?: string; title: string }> = {
    today: { eyebrow: date, title: dayName },
    inbox: { title: "검색" },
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
          <div className="header-create-actions">
            <button
              type="button"
              className="add-project-button"
              title="프로젝트 추가"
              onClick={onAddProject}
            >
              <svg
                className="create-action-icon project-create-icon"
                aria-hidden="true"
                viewBox="0 0 24 24"
              >
                <path d="M3.5 7.25h6l2 2h9v9.25h-17z" />
                <path d="M16.5 11.5v4.5M14.25 13.75h4.5" />
              </svg>
              <span>프로젝트 추가</span>
            </button>
            <button type="button" className="add-task-button" onClick={onAdd}>
              <svg
                className="create-action-icon task-create-icon"
                aria-hidden="true"
                viewBox="0 0 24 24"
              >
                <path d="M12 5v14M5 12h14" />
              </svg>
              <span>할 일 추가</span>
            </button>
          </div>
        ) : null}
        <span className="avatar" aria-label={`${user.email} 계정`}>
          {user.email.slice(0, 1).toUpperCase()}
        </span>
      </div>
    </header>
  );
}

export function TaskComposerDialog({
  open,
  openedAtMs,
  projects,
  today,
  timeZone,
  busy,
  onClose,
  onCreate,
}: {
  open: boolean;
  openedAtMs: number;
  projects: Project[];
  today: string;
  timeZone: string;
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
        key={openedAtMs}
        projects={projects}
        today={today}
        openedAtMs={openedAtMs}
        timeZone={timeZone}
        busy={busy}
        onCreate={onCreate}
        onCreated={onClose}
      />
    </dialog>
  );
}

export function ProjectComposerDialog({
  open,
  busy,
  onClose,
  onCreate,
}: {
  open: boolean;
  busy: boolean;
  onClose(): void;
  onCreate(name: string, idempotencyKey: string): Promise<boolean>;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState("");
  const [createKey, setCreateKey] = useState(newIdempotencyKey);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    if (await onCreate(trimmed, createKey)) {
      setName("");
      setCreateKey(newIdempotencyKey());
      onClose();
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="project-dialog"
      aria-labelledby="new-project-heading"
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <button
        type="button"
        className="dialog-close icon-button"
        onClick={onClose}
        aria-label="프로젝트 추가 창 닫기"
      >
        ×
      </button>
      <form className="project-composer" onSubmit={create}>
        <p className="eyebrow">새 분류</p>
        <h2 id="new-project-heading">프로젝트 추가</h2>
        <label htmlFor="new-project-name">
          프로젝트 이름
          <input
            id="new-project-name"
            autoFocus
            required
            maxLength={100}
            value={name}
            placeholder="예: 웹 출시"
            onChange={(event) => {
              setName(event.currentTarget.value);
              setCreateKey(newIdempotencyKey());
            }}
          />
        </label>
        <div className="project-composer-actions">
          <button type="button" className="text-button" onClick={onClose}>
            취소
          </button>
          <button
            type="submit"
            className="primary-button"
            disabled={busy || !name.trim()}
          >
            추가
          </button>
        </div>
      </form>
    </dialog>
  );
}
