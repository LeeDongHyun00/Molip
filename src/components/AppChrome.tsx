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
              aria-label="프로젝트 추가"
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
            <button
              type="button"
              className="add-task-button"
              aria-label="할 일 추가"
              title="할 일 추가"
              onClick={onAdd}
            >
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
  const nameInputRef = useRef<HTMLInputElement>(null);
  const wasOpenRef = useRef(false);
  const [name, setName] = useState("");
  const [createKey, setCreateKey] = useState(newIdempotencyKey);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    let focusFrame: number | null = null;
    if (open && !wasOpenRef.current) {
      setName("");
      setCreateKey(newIdempotencyKey());
    }
    if (open) {
      if (!dialog.open) dialog.showModal();
      focusFrame = window.requestAnimationFrame(() => {
        nameInputRef.current?.focus({ preventScroll: true });
      });
    }
    if (!open && dialog.open) dialog.close();
    wasOpenRef.current = open;
    return () => {
      if (focusFrame !== null) window.cancelAnimationFrame(focusFrame);
    };
  }, [open]);

  function resetDraft() {
    setName("");
    setCreateKey(newIdempotencyKey());
  }

  function closeDialog() {
    if (busy) return;
    resetDraft();
    onClose();
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    if (await onCreate(trimmed, createKey)) {
      resetDraft();
      onClose();
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="project-dialog"
      aria-labelledby="new-project-heading"
      aria-describedby="new-project-description"
      aria-busy={busy}
      onCancel={(event) => {
        event.preventDefault();
        closeDialog();
      }}
      onClose={() => {
        if (open && !busy) closeDialog();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) closeDialog();
      }}
    >
      <button
        type="button"
        className="project-dialog-close"
        onClick={closeDialog}
        disabled={busy}
        aria-label="프로젝트 추가 창 닫기"
      >
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path d="m5.5 5.5 9 9m0-9-9 9" />
        </svg>
      </button>
      <form className="project-composer" onSubmit={create} aria-busy={busy}>
        <div className="project-composer-header">
          <span className="project-composer-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24">
              <path d="M3.75 7.25h6.1l2.05 2.15h8.35v9.1H3.75z" />
              <path d="M16.25 11.8v4.25M14.12 13.93h4.26" />
            </svg>
          </span>
          <div>
            <p className="eyebrow">PROJECT</p>
            <h2 id="new-project-heading">새 프로젝트</h2>
            <p id="new-project-description">
              관련된 할 일을 한곳에 모아보세요.
            </p>
          </div>
        </div>

        <div className="project-composer-body">
          <label className="project-name-label" htmlFor="new-project-name">
            <span>
              프로젝트 이름
              <small>필수</small>
            </span>
          </label>
          <div className="project-name-field">
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="M2.75 6.2h5.1L9.55 8h7.7v7.45H2.75z" />
            </svg>
            <input
              ref={nameInputRef}
              id="new-project-name"
              required
              maxLength={100}
              autoComplete="off"
              enterKeyHint="done"
              aria-describedby="new-project-name-help"
              value={name}
              placeholder="예: 웹 출시"
              onChange={(event) => {
                setName(event.currentTarget.value);
                setCreateKey(newIdempotencyKey());
              }}
            />
          </div>
          <div className="project-name-help" id="new-project-name-help">
            <span>목적이 바로 보이는 짧은 이름이 좋아요.</span>
            <span aria-label={`${name.length}자, 최대 100자`}>
              {name.length}/100
            </span>
          </div>

          <div className="project-composer-preview" aria-label="프로젝트 목록 미리보기">
            <span className="project-preview-dot" aria-hidden="true" />
            <span>
              <small>프로젝트 목록</small>
              <strong>{name.trim() || "프로젝트 이름"}</strong>
            </span>
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="m7.5 4.75 5.25 5.25-5.25 5.25" />
            </svg>
          </div>
        </div>

        <div className="project-composer-actions">
          <button
            type="button"
            className="project-cancel-button"
            onClick={closeDialog}
            disabled={busy}
          >
            취소
          </button>
          <button
            type="submit"
            className="primary-button project-create-button"
            disabled={busy || !name.trim()}
          >
            <span aria-live="polite" aria-atomic="true">
              {busy ? "만드는 중…" : "프로젝트 만들기"}
            </span>
          </button>
        </div>
      </form>
    </dialog>
  );
}
