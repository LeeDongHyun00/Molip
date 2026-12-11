import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

import {
  ApiConnectionError,
  ApiError,
  ApiRequestAbortedError,
  ApiTimeoutError,
  api,
  compareRoadmapStages,
  newIdempotencyKey,
  type Project,
  type RoadmapStage,
  type RoadmapStagePatch,
  type RoadmapSnapshot,
  type RoadmapViewMode,
  type Task,
  type Timer,
} from "../api";
import { useFeatureFlags } from "../featureFlags";
import { formatNumber, useI18n } from "../i18n";
import { addIsoDate } from "../domain.js";
import { TEXT_LIMITS } from "../../supabase/functions/_shared/data-contract";
import {
  todayRoadmapLoader,
  type TodayRoadmapLoadProgress,
} from "../todayRoadmapLoader";

type StageDraft = {
  projectId: string;
  afterStageId: string | null;
  title: string;
  startDate: string;
  targetDate: string;
  idempotencyKey: string;
  error: string;
  saving: boolean;
};

type StageEditDraft = {
  stageId: string;
  title: string;
  startDate: string;
  targetDate: string;
  baseVersion: number;
  idempotencyKey: string;
  error: string;
  saving: boolean;
};

function focusComposerInput(input: HTMLInputElement | null) {
  if (!input) return;
  input.focus({ preventScroll: true });
  input.scrollIntoView({
    behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ? "auto"
      : "smooth",
    block: "nearest",
    inline: "center",
  });
}

function safeRead<T>(key: string): T | null {
  try {
    const value = window.localStorage.getItem(key);
    return value ? JSON.parse(value) as T : null;
  } catch {
    return null;
  }
}

function safeWrite(key: string, value: unknown | null) {
  try {
    if (value === null) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, JSON.stringify(value));
    }
  } catch {
    // Server state remains authoritative when storage is unavailable.
  }
}

function useInlineRoadmapPath() {
  const query = "(max-width: 760px)";
  const [inline, setInline] = useState(() =>
    typeof window !== "undefined"
    && typeof window.matchMedia === "function"
    && window.matchMedia(query).matches
  );

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia(query);
    const update = () => setInline(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  return inline;
}

function viewStorageKey(userId: string, projectId: string) {
  return `molip:${userId}:roadmap:view:${projectId}`;
}

function stageDraftStorageKey(userId: string, projectId: string) {
  return `molip:${userId}:roadmap:draft:${projectId}:stage`;
}

export function roadmapProgress(tasks: readonly Pick<Task, "completed_at">[]) {
  const completed = tasks.filter((task) => task.completed_at).length;
  return {
    completed,
    total: tasks.length,
    percent: tasks.length ? Math.round(completed / tasks.length * 100) : 0,
  };
}

export function roadmapOverallProgress(
  tasks: readonly Pick<Task, "completed_at" | "roadmap_stage_id">[],
) {
  return roadmapProgress(
    tasks.filter((task) => task.roadmap_stage_id !== null),
  );
}

export function isRoadmapLoadAbort(error: unknown) {
  return error instanceof ApiRequestAbortedError
    || (error instanceof DOMException && error.name === "AbortError");
}

export function roadmapStageIsActiveOnDate(
  stage: Pick<RoadmapStage, "start_date" | "target_date">,
  date: string,
) {
  return Boolean(
    stage.start_date
      && stage.target_date
      && stage.start_date <= date
      && date <= stage.target_date,
  );
}

type RoadmapProgress = ReturnType<typeof roadmapProgress>;

const EMPTY_ROADMAP_PROGRESS: RoadmapProgress = {
  completed: 0,
  total: 0,
  percent: 0,
};

function scheduledTaskBounds(tasks: readonly Task[]) {
  let earliest: string | undefined;
  let latest: string | undefined;

  for (const task of tasks) {
    if (!task.scheduled_date) continue;
    if (!earliest || task.scheduled_date < earliest) {
      earliest = task.scheduled_date;
    }
    const end = addIsoDate(task.scheduled_date, task.end_day_offset);
    if (end && (!latest || end > latest)) latest = end;
  }

  return { earliest, latest };
}

/**
 * Builds every derived roadmap projection in one pass over tasks. Stage task
 * ordering is calculated once and shared by board, path, and table views.
 */
export function buildRoadmapViewModel(
  snapshot: RoadmapSnapshot | null,
) {
  const snapshotStages = snapshot?.stages ?? [];
  const stages = [...snapshotStages].sort(compareRoadmapStages);
  const tasksByStage = new Map<string, Task[]>(
    stages.map((stage) => [stage.id, []]),
  );
  const unassignedTasks: Task[] = [];
  let assignedTaskCount = 0;
  let completedAssignedTaskCount = 0;

  for (const task of snapshot?.tasks ?? []) {
    const stageId = task.roadmap_stage_id;
    if (stageId === null) {
      unassignedTasks.push(task);
      continue;
    }
    assignedTaskCount += 1;
    if (task.completed_at) completedAssignedTaskCount += 1;
    tasksByStage.get(stageId)?.push(task);
  }

  const progressByStage = new Map<string, RoadmapProgress>();
  for (const stage of stages) {
    const tasks = tasksByStage.get(stage.id) ?? [];
    tasks.sort((left, right) =>
      (left.roadmap_position ?? Number.MAX_SAFE_INTEGER)
      - (right.roadmap_position ?? Number.MAX_SAFE_INTEGER)
    );
    progressByStage.set(stage.id, roadmapProgress(tasks));
  }

  // Preserve the API's canonical stage traversal used by the previous
  // currentStageId implementation, even if display sorting differs.
  const activeStageId = snapshotStages.find((stage) => {
    const progress = progressByStage.get(stage.id) ?? EMPTY_ROADMAP_PROGRESS;
    return !progress.total || progress.completed < progress.total;
  })?.id ?? snapshotStages.at(-1)?.id ?? null;

  const firstIncompleteStageIndex = stages.findIndex((stage) => {
    const progress = progressByStage.get(stage.id) ?? EMPTY_ROADMAP_PROGRESS;
    return !progress.total || progress.percent < 100;
  });
  const completedStagePrefix = firstIncompleteStageIndex < 0
    ? stages.length
    : firstIncompleteStageIndex;
  return {
    stages,
    tasksByStage,
    progressByStage,
    allProgress: {
      completed: completedAssignedTaskCount,
      total: assignedTaskCount,
      percent: assignedTaskCount
        ? Math.round(completedAssignedTaskCount / assignedTaskCount * 100)
        : 0,
    },
    unassignedTasks,
    activeStageId,
    nextTask: activeStageId
      ? tasksByStage.get(activeStageId)?.find((task) =>
          !task.completed_at && !task.id.startsWith("optimistic-")
        ) ?? null
      : null,
    activeStageIndex: activeStageId
      ? Math.max(0, stages.findIndex((stage) => stage.id === activeStageId))
      : 0,
    completedStagePrefix,
  };
}

function RoadmapTaskCard({
  task,
  today,
  focusDisabled,
  onEdit,
  onComplete,
  onStart,
}: {
  task: Task;
  today: string;
  focusDisabled: boolean;
  onEdit(task: Task): void;
  onComplete(task: Task, completed: boolean): void;
  onStart(task: Task): void;
}) {
  const { t } = useI18n();
  const pending = task.id.startsWith("optimistic-");
  const schedule = task.scheduled_date === today
    ? t("오늘 계획")
    : task.scheduled_date;
  return (
    <article
      className={[
        "roadmap-task-card",
        task.completed_at ? "is-complete" : "",
        pending ? "is-pending" : "",
      ].filter(Boolean).join(" ")}
      aria-busy={pending || undefined}
      data-task-id={task.id}
    >
      <button
        type="button"
        className="roadmap-task-check"
        aria-label={task.completed_at
          ? t("“{title}” 완료 취소", { title: task.title })
          : t("“{title}” 완료", { title: task.title })}
        aria-pressed={Boolean(task.completed_at)}
        disabled={pending}
        onClick={() => onComplete(task, !task.completed_at)}
      >
        <span className="roadmap-check-glyph" aria-hidden="true">
          {task.completed_at ? "✓" : ""}
        </span>
      </button>
      <button
        type="button"
        className="roadmap-task-main"
        data-task-edit-trigger
        disabled={pending}
        onClick={() => onEdit(task)}
      >
        <strong>{task.title}</strong>
        {schedule || task.estimate_minutes ? (
          <small>
            {schedule ?? t("계획일 없음")}
            {task.estimate_minutes
              ? ` · ${t("예상 {minutes}분", {
                  minutes: formatNumber(task.estimate_minutes),
                })}`
              : ""}
          </small>
        ) : null}
      </button>
      {pending ? (
        <span className="roadmap-saving-dot" aria-hidden="true" />
      ) : (
        <button
          type="button"
          className="roadmap-task-focus"
          aria-label={t("{title} 집중 시작", { title: task.title })}
          disabled={focusDisabled || Boolean(task.completed_at)}
          onClick={() => onStart(task)}
        >
          <svg aria-hidden="true" viewBox="0 0 20 20">
            <path d="m8 5 6 5-6 5z" />
          </svg>
        </button>
      )}
    </article>
  );
}

function StageEditor({
  draft,
  available,
  scheduledBounds,
  onChange,
  onCancel,
  onSubmit,
}: {
  draft: StageEditDraft;
  available: boolean;
  scheduledBounds?: { earliest?: string; latest?: string };
  onChange(draft: StageEditDraft): void;
  onCancel(): void;
  onSubmit(): void;
}) {
  const { t } = useI18n();
  const titleId = `roadmap-stage-edit-${draft.stageId}`;
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    focusComposerInput(inputRef.current);
  }, []);

  const change = (patch: Partial<StageEditDraft>) => onChange({
    ...draft,
    ...patch,
    idempotencyKey: draft.error ? newIdempotencyKey() : draft.idempotencyKey,
    error: "",
  });

  return (
    <form
      className="roadmap-stage-editor"
      aria-busy={draft.saving}
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <div className="roadmap-stage-editor-head">
        <strong>{t("단계 편집")}</strong>
        <button type="button" disabled={draft.saving} onClick={onCancel}>
          {t("닫기")}
        </button>
      </div>
      <label htmlFor={titleId}>{t("단계 이름")}</label>
      <input
        ref={inputRef}
        id={titleId}
        value={draft.title}
        maxLength={TEXT_LIMITS.stageTitle}
        disabled={draft.saving || !available}
        onKeyDown={(event) => {
          if (event.key === "Escape" && !draft.saving) onCancel();
        }}
        onChange={(event) => change({ title: event.target.value })}
      />
      <div className="roadmap-stage-dates">
        <label>
          <span>{t("시작일")}</span>
          <input
            type="date"
            max={[
              draft.targetDate || undefined,
              scheduledBounds?.earliest,
            ].filter((value): value is string => Boolean(value)).sort()[0]}
            value={draft.startDate}
            disabled={draft.saving || !available}
            onChange={(event) => change({ startDate: event.target.value })}
          />
        </label>
        <label>
          <span>{t("목표일")}</span>
          <input
            type="date"
            min={[
              draft.startDate || undefined,
              scheduledBounds?.latest,
            ].filter((value): value is string => Boolean(value)).sort().at(-1)}
            value={draft.targetDate}
            disabled={draft.saving || !available}
            onChange={(event) => change({ targetDate: event.target.value })}
          />
        </label>
      </div>
      {draft.error ? (
        <p className="roadmap-inline-error" role="alert">{draft.error}</p>
      ) : null}
      <div className="roadmap-composer-actions">
        <button type="button" disabled={draft.saving} onClick={onCancel}>
          {t("취소")}
        </button>
        <button
          type="submit"
          disabled={draft.saving || !available || !draft.title.trim()}
        >
          {draft.saving ? t("저장 중…") : t("저장")}
        </button>
      </div>
    </form>
  );
}

function StageComposer({
  draft,
  onChange,
  onCancel,
  onSubmit,
}: {
  draft: StageDraft;
  onChange(draft: StageDraft): void;
  onCancel(): void;
  onSubmit(keepOpen: boolean): void;
}) {
  const { t } = useI18n();
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    focusComposerInput(inputRef.current);
  }, []);

  function keyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape" && !draft.saving) {
      event.preventDefault();
      onCancel();
      return;
    }
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      onSubmit(true);
    }
  }

  return (
    <form
      className="roadmap-stage-composer"
      aria-busy={draft.saving}
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(false);
      }}
    >
      <div className="roadmap-stage-composer-head">
        <span>{t("새 단계")}</span>
        <small>{draft.saving ? t("저장 중…") : t("작성 중")}</small>
      </div>
      <label htmlFor="roadmap-stage-title">{t("단계 이름")}</label>
      <input
        ref={inputRef}
        id="roadmap-stage-title"
        value={draft.title}
        maxLength={TEXT_LIMITS.stageTitle}
        disabled={draft.saving}
        placeholder={t("예: 베타 준비")}
        onKeyDown={keyDown}
        onChange={(event) =>
          onChange({
            ...draft,
            title: event.target.value,
            idempotencyKey: draft.error
              ? newIdempotencyKey()
              : draft.idempotencyKey,
            error: "",
          })
        }
      />
      <div className="roadmap-stage-dates">
        <label>
          <span>{t("시작일")}</span>
          <input
            type="date"
            value={draft.startDate}
            disabled={draft.saving}
            onChange={(event) => onChange({
              ...draft,
              startDate: event.target.value,
              idempotencyKey: draft.error
                ? newIdempotencyKey()
                : draft.idempotencyKey,
              error: "",
            })}
          />
        </label>
        <label>
          <span>{t("목표일")}</span>
          <input
            type="date"
            min={draft.startDate || undefined}
            value={draft.targetDate}
            disabled={draft.saving}
            onChange={(event) => onChange({
              ...draft,
              targetDate: event.target.value,
              idempotencyKey: draft.error
                ? newIdempotencyKey()
                : draft.idempotencyKey,
              error: "",
            })}
          />
        </label>
      </div>
      {draft.error ? (
        <p className="roadmap-inline-error" role="alert">{draft.error}</p>
      ) : (
        <p className="roadmap-composer-hint">
          {t("Enter로 추가 · ⌘ Enter로 계속 추가")}
        </p>
      )}
      <div className="roadmap-composer-actions">
        <button type="button" disabled={draft.saving} onClick={onCancel}>
          {t("취소")}
        </button>
        <button type="submit" disabled={draft.saving || !draft.title.trim()}>
          {draft.saving ? t("추가하는 중…") : t("단계 추가")}
        </button>
      </div>
    </form>
  );
}

type RoadmapAddMenuEntry =
  | {
      kind: "action";
      id: string;
      label: string;
      disabled?: boolean;
      onSelect(): void;
    }
  | {
      kind: "link";
      id: string;
      label: string;
      href: string;
      highlighted?: boolean;
    }
  | { kind: "separator"; id: string };

function enabledMenuItems(menu: HTMLElement | null) {
  return Array.from(
    menu?.querySelectorAll<HTMLElement>(
      '[role="menuitem"]:not(:disabled):not([aria-disabled="true"])',
    ) ?? [],
  );
}

function PlusIcon({ className }: { className?: string }) {
  return (
    <svg className={className} aria-hidden="true" viewBox="0 0 14 14">
      <path d="M7 2v10M2 7h10" />
    </svg>
  );
}

/**
 * Menu button for every "create" action on the roadmap page. It follows the
 * WAI-ARIA menu button pattern: the trigger owns aria-haspopup/aria-expanded,
 * arrow keys move between enabled items, Escape and outside clicks close it,
 * and focus returns to the trigger whenever the menu closes from the keyboard
 * or an item is chosen.
 */
function RoadmapAddMenu({ entries }: { entries: readonly RoadmapAddMenuEntry[] }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [initialItem, setInitialItem] = useState<"first" | "last">("first");
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const buttonId = useId();

  useEffect(() => {
    if (!open) return;
    const items = enabledMenuItems(menuRef.current);
    (initialItem === "last" ? items.at(-1) : items[0])?.focus();
  }, [initialItem, open]);

  useEffect(() => {
    if (!open) return;
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (rootRef.current?.contains(event.target as Node)) return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    return () => document.removeEventListener("pointerdown", closeOnOutsidePointer);
  }, [open]);

  function openMenu(item: "first" | "last") {
    setInitialItem(item);
    setOpen(true);
  }

  function closeMenu(restoreFocus: boolean) {
    setOpen(false);
    if (restoreFocus) buttonRef.current?.focus({ preventScroll: true });
  }

  function buttonKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      openMenu(event.key === "ArrowUp" ? "last" : "first");
    }
  }

  function menuKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const items = enabledMenuItems(menuRef.current);
    const index = items.indexOf(document.activeElement as HTMLElement);
    let next: HTMLElement | undefined;
    switch (event.key) {
      case "ArrowDown":
        next = items[(index + 1) % items.length];
        break;
      case "ArrowUp":
        next = items[(index - 1 + items.length) % items.length];
        break;
      case "Home":
        next = items[0];
        break;
      case "End":
        next = items.at(-1);
        break;
      case "Escape":
        event.preventDefault();
        event.stopPropagation();
        closeMenu(true);
        return;
      case "Tab":
        setOpen(false);
        return;
      case " ":
        if (index >= 0 && items[index].tagName === "A") {
          event.preventDefault();
          items[index].click();
        }
        return;
      default:
        return;
    }
    event.preventDefault();
    next?.focus();
  }

  return (
    <div className="roadmap-add-menu" ref={rootRef}>
      <button
        ref={buttonRef}
        id={buttonId}
        type="button"
        className="roadmap-add-menu-button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => (open ? closeMenu(false) : openMenu("first"))}
        onKeyDown={buttonKeyDown}
      >
        <PlusIcon className="roadmap-add-menu-icon" />
        <span className="roadmap-add-menu-label">{t("추가")}</span>
        <svg
          className="roadmap-add-menu-chevron"
          aria-hidden="true"
          viewBox="0 0 14 14"
        >
          <path d="M3 5l4 4 4-4" />
        </svg>
      </button>
      {open ? (
        <div
          ref={menuRef}
          id={menuId}
          className="roadmap-add-menu-list"
          role="menu"
          aria-labelledby={buttonId}
          onKeyDown={menuKeyDown}
        >
          {entries.map((entry) => {
            if (entry.kind === "separator") {
              return (
                <div
                  key={entry.id}
                  role="separator"
                  className="roadmap-add-menu-separator"
                />
              );
            }
            if (entry.kind === "link") {
              return (
                <a
                  key={entry.id}
                  role="menuitem"
                  tabIndex={-1}
                  className={[
                    "roadmap-add-menu-item",
                    entry.highlighted ? "is-highlighted" : "",
                  ].filter(Boolean).join(" ")}
                  href={entry.href}
                  onClick={() => setOpen(false)}
                >
                  {entry.label}
                </a>
              );
            }
            return (
              <button
                key={entry.id}
                type="button"
                role="menuitem"
                tabIndex={-1}
                className="roadmap-add-menu-item"
                disabled={entry.disabled}
                onClick={() => {
                  closeMenu(true);
                  entry.onSelect();
                }}
              >
                {entry.label}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

export type TodayRoadmapStage = {
  project: Project;
  stage: RoadmapStage;
  tasks: Task[];
  openTasks: Task[];
};

export type TodayRoadmapProject = {
  project: Project;
  stages: TodayRoadmapStage[];
  tasks: Task[];
};

function roadmapStagePeriod(stage: RoadmapStage) {
  if (stage.start_date && stage.target_date) {
    return `${stage.start_date.replaceAll("-", ".")}–${stage.target_date.replaceAll("-", ".")}`;
  }
  return stage.start_date?.replaceAll("-", ".")
    ?? stage.target_date?.replaceAll("-", ".")
    ?? "";
}

export function activeRoadmapProjects(
  snapshots: readonly RoadmapSnapshot[],
  today: string,
): TodayRoadmapProject[] {
  return snapshots.flatMap((snapshot) => {
    const tasksByStage = new Map<string, Task[]>();
    snapshot.tasks.forEach((task) => {
      if (!task.roadmap_stage_id) return;
      const tasks = tasksByStage.get(task.roadmap_stage_id) ?? [];
      tasks.push(task);
      tasksByStage.set(task.roadmap_stage_id, tasks);
    });
    tasksByStage.forEach((tasks) => tasks.sort((left, right) =>
      (left.roadmap_position ?? Number.MAX_SAFE_INTEGER)
      - (right.roadmap_position ?? Number.MAX_SAFE_INTEGER)
    ));
    const stages = snapshot.stages
      .filter((stage) => roadmapStageIsActiveOnDate(stage, today))
      .sort(compareRoadmapStages)
      .map((stage) => {
        const tasks = tasksByStage.get(stage.id) ?? [];
        return {
          project: snapshot.project,
          stage,
          tasks,
          openTasks: tasks.filter((task) => !task.completed_at),
        };
      });
    if (!stages.length) return [];
    return [{
      project: snapshot.project,
      stages,
      tasks: stages.flatMap((item) => item.tasks),
    }];
  }).sort((left, right) => {
    const leftTarget = left.stages[0]?.stage.target_date ?? "9999-12-31";
    const rightTarget = right.stages[0]?.stage.target_date ?? "9999-12-31";
    return leftTarget.localeCompare(rightTarget)
      || left.project.name.localeCompare(right.project.name);
  });
}

export type TodayRoadmapData = {
  activeProjects: TodayRoadmapProject[];
  loading: boolean;
  warning: "partial" | "failed" | null;
  completedProjects: number;
  totalProjects: number;
  retry(): void;
};

export function resolveTodayRoadmapTask(
  task: Task,
  taskOverrides: Readonly<Record<string, Task>>,
) {
  const override = taskOverrides[task.id];
  return override && override.version >= task.version ? override : task;
}

type TodayRoadmapDataState = Omit<TodayRoadmapData, "retry"> & {
  identityKey: string;
};

function roadmapDataIdentity(
  userId: string,
  today: string,
  projects: readonly Project[],
) {
  return `${userId}::${today}::${projects.map((project) => [
    project.id,
    project.name,
    project.color ?? "",
  ].join(":")).join("|")}`;
}

function roadmapDataState(
  identityKey: string,
  progress: TodayRoadmapLoadProgress,
  today: string,
): TodayRoadmapDataState {
  return {
    identityKey,
    activeProjects: activeRoadmapProjects(progress.snapshots, today),
    loading: !progress.complete,
    warning: progress.failedProjects ? "partial" : null,
    completedProjects: progress.completedProjects,
    totalProjects: progress.totalProjects,
  };
}

export function useTodayRoadmapData({
  enabled,
  userId,
  projects,
  today,
  refreshRevision = 0,
  priorityProjectIds = [],
}: {
  enabled: boolean;
  userId: string;
  projects: Project[];
  today: string;
  refreshRevision?: number;
  priorityProjectIds?: readonly string[];
}): TodayRoadmapData {
  const identityKey = roadmapDataIdentity(userId, today, projects);
  const [retryRevision, setRetryRevision] = useState(0);
  const forceNextLoad = useRef(false);
  const [state, setState] = useState<TodayRoadmapDataState>(() => ({
    identityKey,
    activeProjects: [],
    loading: false,
    warning: null,
    completedProjects: 0,
    totalProjects: projects.length,
  }));

  useEffect(() => {
    if (!enabled || !userId || !today) return;
    const controller = new AbortController();
    const request = {
      userId,
      date: today,
      projects,
      revision: refreshRevision,
      priorityProjectIds,
      signal: controller.signal,
      force: forceNextLoad.current,
    };
    forceNextLoad.current = false;
    const cached = todayRoadmapLoader.peek(request);
    setState((current) => {
      if (cached) return roadmapDataState(identityKey, cached, today);
      if (current.identityKey === identityKey) {
        return {
          ...current,
          loading: projects.length > 0,
          warning: null,
          totalProjects: projects.length,
        };
      }
      return {
        identityKey,
        activeProjects: [],
        loading: projects.length > 0,
        warning: null,
        completedProjects: 0,
        totalProjects: projects.length,
      };
    });

    void todayRoadmapLoader.load({
      ...request,
      onProgress: (progress) => {
        setState(roadmapDataState(identityKey, progress, today));
      },
    }).then((result) => {
      if (!controller.signal.aborted) {
        setState(roadmapDataState(identityKey, result, today));
      }
    }).catch((error) => {
      if (isRoadmapLoadAbort(error) || controller.signal.aborted) return;
      setState((current) => current.identityKey === identityKey
        ? { ...current, loading: false, warning: "failed" }
        : current);
    });

    return () => controller.abort();
  }, [
    enabled,
    identityKey,
    priorityProjectIds,
    projects,
    refreshRevision,
    retryRevision,
    today,
    userId,
  ]);

  const visibleState = state.identityKey === identityKey
    ? state
    : {
        identityKey,
        activeProjects: [],
        loading: enabled && projects.length > 0,
        warning: null,
        completedProjects: 0,
        totalProjects: projects.length,
      };

  return {
    activeProjects: visibleState.activeProjects,
    loading: visibleState.loading,
    warning: visibleState.warning,
    completedProjects: visibleState.completedProjects,
    totalProjects: visibleState.totalProjects,
    retry: () => {
      forceNextLoad.current = true;
      setRetryRevision((current) => current + 1);
    },
  };
}

export function TodayRoadmapFocus({
  data,
  listedTasks,
  taskOverrides,
  busy = false,
  pendingTaskIds,
  onOpenRoadmap,
  onEditTask,
  onCompleteTask,
}: {
  data: TodayRoadmapData;
  listedTasks: readonly Task[];
  taskOverrides: Readonly<Record<string, Task>>;
  busy?: boolean;
  pendingTaskIds: ReadonlySet<string>;
  onOpenRoadmap(projectId: string): void;
  onEditTask?(task: Task, stage: RoadmapStage): void;
  onCompleteTask(task: Task, completed: boolean): Promise<void> | void;
}) {
  const { t } = useI18n();
  const listedTaskIds = new Set(listedTasks.map((task) => task.id));
  const visible = data.loading || data.warning || data.activeProjects.length;
  if (!visible) return null;

  return (
    <>
      <li className="task-list-group-heading today-roadmap-heading">
        <h3 id="today-roadmap-title">
          {t("진행 중인 로드맵")}
        </h3>
        <small>
          {data.loading
            ? `${formatNumber(data.completedProjects)}/${formatNumber(data.totalProjects)}`
            : t("{count}개", {
                count: formatNumber(data.activeProjects.length),
              })}
        </small>
      </li>
      {data.activeProjects.map((group) => {
          return (
            <li
              className="today-roadmap-project"
              key={group.project.id}
              style={{
                "--today-roadmap-color": group.project.color ?? "var(--focus)",
              } as CSSProperties}
            >
              <article aria-labelledby={`today-roadmap-${group.project.id}`}>
                <button
                  type="button"
                  className="today-roadmap-project-link"
                  onClick={() => onOpenRoadmap(group.project.id)}
                >
                  <span className="today-roadmap-project-mark" aria-hidden="true" />
                  <strong id={`today-roadmap-${group.project.id}`}>
                    {group.project.name}
                  </strong>
                  <span className="today-roadmap-project-action">
                    {t("로드맵 열기")}
                  </span>
                  <span className="today-roadmap-project-chevron" aria-hidden="true">›</span>
                </button>
              <div className="today-roadmap-stages">
                {group.stages.map((item) => {
                  const resolvedTasks = item.tasks.map((task) =>
                    resolveTodayRoadmapTask(task, taskOverrides)
                  );
                  const openTasks = resolvedTasks.filter((task) =>
                    !task.completed_at
                  );
                  const progress = roadmapProgress(resolvedTasks);
                  const listedCount = openTasks.filter((task) =>
                    listedTaskIds.has(task.id)
                  ).length;
                  const unlistedTasks = openTasks.filter((task) =>
                    !listedTaskIds.has(task.id)
                  );
                  const visibleTasks = unlistedTasks.slice(0, 2);
                  return (
                    <section
                      className="today-roadmap-stage"
                      key={item.stage.id}
                    >
                      <span
                        className="today-roadmap-stage-node"
                        aria-hidden="true"
                      />
                      <div className="today-roadmap-stage-head">
                        <div>
                          <small>
                            <span>{t("현재 단계")}</span>
                            {roadmapStagePeriod(item.stage) ? (
                              <>
                                <span aria-hidden="true">·</span>
                                <time>{roadmapStagePeriod(item.stage)}</time>
                              </>
                            ) : null}
                          </small>
                          <strong>{item.stage.title}</strong>
                        </div>
                        {progress.total ? (
                          <span className="today-roadmap-stage-metric">
                            {t("{completed}/{total} 완료", {
                              completed: formatNumber(progress.completed),
                              total: formatNumber(progress.total),
                            })}
                          </span>
                        ) : null}
                      </div>
                      {progress.total ? (
                        <div
                          className="today-roadmap-progress"
                          role="progressbar"
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-valuenow={progress.percent}
                          aria-label={`${group.project.name} · ${item.stage.title} · ${t("{completed}/{total} 완료", {
                            completed: formatNumber(progress.completed),
                            total: formatNumber(progress.total),
                          })}`}
                        >
                          <span style={{ width: `${progress.percent}%` }} />
                        </div>
                      ) : null}
                      {listedCount ? (
                        <p className="today-roadmap-linked-tasks">
                          <span aria-hidden="true">✓</span>
                          {t("오늘 목록 {count}개", {
                            count: formatNumber(listedCount),
                          })}
                        </p>
                      ) : null}
                      {visibleTasks.length ? (
                        <ul>
                          {visibleTasks.map((task) => (
                            <li
                              className="today-roadmap-task"
                              key={task.id}
                              data-task-id={task.id}
                              aria-busy={pendingTaskIds.has(task.id) || undefined}
                            >
                              <label className="task-check today-roadmap-task-check">
                                <span className="visually-hidden">
                                  {t(
                                    task.completed_at
                                      ? "{title} 완료 취소"
                                      : "{title} 완료",
                                    { title: task.title },
                                  )}
                                </span>
                                <input
                                  type="checkbox"
                                  checked={Boolean(task.completed_at)}
                                  disabled={busy || pendingTaskIds.has(task.id)}
                                  onChange={(event) =>
                                    void onCompleteTask(
                                      task,
                                      event.target.checked,
                                    )}
                                />
                                <span aria-hidden="true" />
                              </label>
                              <button
                                type="button"
                                className="today-roadmap-task-edit"
                                data-task-edit-trigger
                                onClick={() => onEditTask?.(task, item.stage)}
                                disabled={!onEditTask || pendingTaskIds.has(task.id)}
                              >
                                <strong>{task.title}</strong>
                              </button>
                              <small>{t("일정 없음")}</small>
                            </li>
                          ))}
                        </ul>
                      ) : !listedCount ? (
                        <p className="today-roadmap-empty-stage">{item.tasks.length
                          ? t("이 단계의 할 일을 모두 완료했어요.")
                          : t("이 단계에는 아직 할 일이 없습니다.")}</p>
                      ) : null}
                      {unlistedTasks.length > visibleTasks.length ? (
                        <button
                          type="button"
                          className="today-roadmap-more-tasks"
                          onClick={() => onOpenRoadmap(group.project.id)}
                        >{t("할 일 {count}개 더 보기", {
                          count: formatNumber(unlistedTasks.length - visibleTasks.length),
                        })}</button>
                      ) : null}
                    </section>
                  );
                })}
              </div>
              </article>
            </li>
          );
        })}
      {data.loading && !data.activeProjects.length ? (
        <li className="today-roadmap-loading" role="status">
          <span className="visually-hidden">{t("로드맵을 불러오는 중…")}</span>
          <i aria-hidden="true" />
          <i aria-hidden="true" />
          <i aria-hidden="true" />
        </li>
      ) : null}
      {data.warning ? (
        <li className="today-roadmap-warning" role="status">
          <span>{data.warning === "partial"
            ? t("일부 로드맵을 불러오지 못했습니다.")
            : t("로드맵을 불러오지 못했습니다.")}</span>
          <button type="button" onClick={data.retry}>{t("다시 시도")}</button>
        </li>
      ) : null}
    </>
  );
}

export function RoadmapView({
  userId,
  projects,
  selectedProjectId,
  today,
  refreshRevision = 0,
  onProjectChange,
  onTasksLoaded,
  onRequestCreateTask,
  onEditTask,
  onCompleteTask,
  onStartTask,
  currentTimer,
}: {
  userId: string;
  projects: Project[];
  selectedProjectId: string | null;
  today: string;
  refreshRevision?: number;
  onProjectChange(projectId: string): void;
  onTasksLoaded?(tasks: Task[]): void;
  onRequestCreateTask(stage: RoadmapStage): void;
  onEditTask(task: Task, stage: RoadmapStage): void;
  onCompleteTask(task: Task, completed: boolean): Promise<void> | void;
  onStartTask(task: Task): Promise<void> | void;
  currentTimer: Timer | null;
}) {
  const { t } = useI18n();
  const { planGeneration } = useFeatureFlags();
  const inlineRoadmapPath = useInlineRoadmapPath();
  const [snapshot, setSnapshot] = useState<RoadmapSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [roadmapAvailable, setRoadmapAvailable] = useState<boolean | null>(
    null,
  );
  const [stageUpdateAvailable, setStageUpdateAvailable] = useState(false);
  const [mode, setMode] = useState<RoadmapViewMode>("path");
  const [selectedStageId, setSelectedStageId] = useState<string | null>(null);
  const [stageDraft, setStageDraft] = useState<StageDraft | null>(null);
  const [stageEditDraft, setStageEditDraft] = useState<StageEditDraft | null>(null);
  const [freshStageId, setFreshStageId] = useState<string | null>(null);
  const [boardDragging, setBoardDragging] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const loadRequestId = useRef(0);
  const observedRefreshRevision = useRef(refreshRevision);
  const selectedProjectIdRef = useRef(selectedProjectId);
  const boardRef = useRef<HTMLDivElement>(null);
  const boardDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startScrollLeft: number;
    active: boolean;
  } | null>(null);
  const suppressBoardClickRef = useRef(false);
  selectedProjectIdRef.current = selectedProjectId;
  const roadmapViewModel = useMemo(
    () => buildRoadmapViewModel(snapshot),
    [snapshot],
  );
  useEffect(() => {
    if (selectedStageId || !roadmapViewModel.activeStageId) return;
    setSelectedStageId(roadmapViewModel.activeStageId);
  }, [roadmapViewModel.activeStageId, selectedStageId]);

  const load = useCallback(async (projectId: string, signal?: AbortSignal) => {
    if (selectedProjectIdRef.current !== projectId) return;
    const requestId = loadRequestId.current + 1;
    loadRequestId.current = requestId;
    const isLatestRequest = () =>
      loadRequestId.current === requestId
      && selectedProjectIdRef.current === projectId
      && !signal?.aborted;

    setLoading(true);
    setLoadError("");
    try {
      const capabilities = await api.cachedCapabilities({ signal });
      if (!isLatestRequest()) return;
      if (!capabilities.roadmap) {
        setSnapshot(null);
        setRoadmapAvailable(false);
        setStageUpdateAvailable(false);
        setLoadError(
          t("로드맵 기능을 사용하려면 서버 업데이트가 필요합니다. 잠시 후 다시 시도해 주세요."),
        );
        return;
      }
      setRoadmapAvailable(true);
      setStageUpdateAvailable(capabilities.roadmap_stage_update);
      const next = await api.roadmap(projectId, {
        signal,
        expectedOwnerId: userId,
      });
      if (!isLatestRequest()) return;
      setSnapshot(next);
      onTasksLoaded?.(next.tasks);
      setSelectedStageId((current) =>
        current && next.stages.some((stage) => stage.id === current)
          ? current
          : null
      );
    } catch (error) {
      if (isRoadmapLoadAbort(error) || !isLatestRequest()) return;
      setLoadError(error instanceof Error ? error.message : t("로드맵을 불러오지 못했습니다."));
    } finally {
      if (isLatestRequest()) setLoading(false);
    }
  }, [onTasksLoaded, t, userId]);

  useEffect(() => {
    if (!selectedProjectId) {
      setSnapshot(null);
      setRoadmapAvailable(null);
      setStageUpdateAvailable(false);
      return;
    }
    setSnapshot(null);
    setRoadmapAvailable(null);
    setStageUpdateAvailable(false);
    setSelectedStageId(null);
    setFreshStageId(null);
    setStageEditDraft(null);
    const controller = new AbortController();
    const storedMode = safeRead<RoadmapViewMode>(
      viewStorageKey(userId, selectedProjectId),
    );
    setMode(
      storedMode === "board" || storedMode === "table" || storedMode === "path"
        ? storedMode
        : "path",
    );
    const storedStageDraft = safeRead<
      Omit<StageDraft, "projectId" | "saving" | "error">
    >(
      stageDraftStorageKey(userId, selectedProjectId),
    );
    setStageDraft(storedStageDraft
      ? {
          ...storedStageDraft,
          projectId: selectedProjectId,
          startDate: storedStageDraft.startDate ?? "",
          targetDate: storedStageDraft.targetDate ?? "",
          idempotencyKey: storedStageDraft.idempotencyKey
            || newIdempotencyKey(),
          error: "",
          saving: false,
        }
      : null);
    void load(selectedProjectId, controller.signal);
    return () => controller.abort();
  }, [load, selectedProjectId, userId]);

  useEffect(() => {
    if (observedRefreshRevision.current === refreshRevision) return;
    observedRefreshRevision.current = refreshRevision;
    if (!selectedProjectId) return;
    const controller = new AbortController();
    void load(selectedProjectId, controller.signal);
    return () => controller.abort();
  }, [load, refreshRevision, selectedProjectId]);

  useEffect(() => {
    if (!selectedProjectId) return;
    safeWrite(
      stageDraftStorageKey(userId, selectedProjectId),
      stageDraft
        && stageDraft.projectId === selectedProjectId
        && !stageDraft.saving
        ? {
            afterStageId: stageDraft.afterStageId,
            title: stageDraft.title,
            startDate: stageDraft.startDate,
            targetDate: stageDraft.targetDate,
            idempotencyKey: stageDraft.idempotencyKey,
          }
        : null,
    );
  }, [selectedProjectId, stageDraft, userId]);

  function changeMode(nextMode: RoadmapViewMode) {
    setMode(nextMode);
    if (selectedProjectId) {
      safeWrite(viewStorageKey(userId, selectedProjectId), nextMode);
    }
  }

  function openStageComposer(afterStageId: string | null) {
    if (!selectedProjectId) return;
    setStageEditDraft(null);
    setStageDraft({
      projectId: selectedProjectId,
      afterStageId,
      title: "",
      startDate: "",
      targetDate: "",
      idempotencyKey: newIdempotencyKey(),
      error: "",
      saving: false,
    });
  }

  async function createStage(keepOpen: boolean) {
    if (
      !snapshot
      || !selectedProjectId
      || stageDraft?.projectId !== selectedProjectId
      || !stageDraft.title.trim()
    ) return;
    const submitted = { ...stageDraft, saving: true, error: "" };
    setStageDraft(submitted);
    try {
      const created = await api.createRoadmapStage(
        selectedProjectId,
        {
          title: submitted.title.trim(),
          start_date: submitted.startDate || null,
          target_date: submitted.targetDate || null,
          after_stage_id: submitted.afterStageId,
        },
        submitted.idempotencyKey,
        { expectedOwnerId: userId },
      );
      if (selectedProjectIdRef.current !== selectedProjectId) return;
      setSnapshot((current) => current?.project.id === selectedProjectId ? {
        ...current,
        stages: [...current.stages, created].sort(compareRoadmapStages),
      } : current);
      setSelectedStageId(created.id);
      setFreshStageId(created.id);
      window.setTimeout(() => {
        setFreshStageId((current) => current === created.id ? null : current);
      }, 950);
      setAnnouncement(t("“{title}” 단계를 추가했습니다.", {
        title: created.title,
      }));
      setStageDraft(keepOpen ? {
        projectId: selectedProjectId,
        afterStageId: created.id,
        title: "",
        startDate: "",
        targetDate: "",
        idempotencyKey: newIdempotencyKey(),
        error: "",
        saving: false,
      } : null);
    } catch (error) {
      if (selectedProjectIdRef.current !== selectedProjectId) return;
      setStageDraft({
        ...submitted,
        saving: false,
        error: error instanceof ApiTimeoutError
            || error instanceof ApiConnectionError
          ? t("저장 결과를 확인하지 못했어요. 같은 내용으로 다시 시도해 주세요.")
          : error instanceof Error
            ? error.message
            : t("단계를 저장하지 못했어요. 다시 시도해 주세요."),
      });
    }
  }

  function openTaskComposer(stageId: string) {
    const stage = snapshot?.stages.find((item) => item.id === stageId);
    if (!selectedProjectId || !stage) return;
    setStageDraft(null);
    setStageEditDraft(null);
    setSelectedStageId(stageId);
    onRequestCreateTask(stage);
  }

  function openStageEditor(stage: RoadmapStage) {
    setStageDraft(null);
    setSelectedStageId(stage.id);
    setStageEditDraft({
      stageId: stage.id,
      title: stage.title,
      startDate: stage.start_date ?? "",
      targetDate: stage.target_date ?? "",
      baseVersion: stage.version,
      idempotencyKey: newIdempotencyKey(),
      error: stageUpdateAvailable
        ? ""
        : t("단계 편집 기능을 사용하려면 서버 업데이트가 필요합니다."),
      saving: false,
    });
  }

  async function updateStage() {
    if (
      !snapshot
      || !selectedProjectId
      || !stageEditDraft
      || !stageEditDraft.title.trim()
    ) return;
    if (!stageUpdateAvailable) {
      setStageEditDraft({
        ...stageEditDraft,
        error: t("단계 편집 기능을 사용하려면 서버 업데이트가 필요합니다."),
      });
      return;
    }
    if (
      stageEditDraft.startDate
      && stageEditDraft.targetDate
      && stageEditDraft.startDate > stageEditDraft.targetDate
    ) {
      setStageEditDraft({
        ...stageEditDraft,
        error: t("목표일은 시작일보다 빠를 수 없습니다."),
      });
      return;
    }
    const submitted = { ...stageEditDraft, saving: true, error: "" };
    setStageEditDraft(submitted);
    const patch: RoadmapStagePatch = {
      title: submitted.title.trim(),
      start_date: submitted.startDate || null,
      target_date: submitted.targetDate || null,
    };
    try {
      const updated = await api.updateRoadmapStage(submitted.stageId, patch, {
        baseVersion: submitted.baseVersion,
        idempotencyKey: submitted.idempotencyKey,
        expectedOwnerId: userId,
      });
      if (selectedProjectIdRef.current !== selectedProjectId) return;
      setSnapshot((current) => current?.project.id === selectedProjectId ? {
        ...current,
        stages: current.stages.map((stage) =>
          stage.id === updated.id ? updated : stage
        ).sort(compareRoadmapStages),
      } : current);
      setStageEditDraft(null);
      setAnnouncement(t("“{title}” 단계를 저장했습니다.", {
        title: updated.title,
      }));
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        try {
          const latest = await api.roadmap(selectedProjectId, {
            expectedOwnerId: userId,
          });
          if (selectedProjectIdRef.current !== selectedProjectId) return;
          const latestStage = latest.stages.find((stage) =>
            stage.id === submitted.stageId
          );
          setSnapshot((current) => current?.project.id === selectedProjectId
            ? latest
            : current);
          onTasksLoaded?.(latest.tasks);
          setStageEditDraft(latestStage ? {
            ...submitted,
            baseVersion: latestStage.version,
            idempotencyKey: newIdempotencyKey(),
            saving: false,
            error: t("다른 곳의 변경을 불러왔습니다. 입력 내용을 확인하고 다시 저장해 주세요."),
          } : null);
          return;
        } catch {
          // Keep the user's draft below when the conflict refresh also fails.
        }
      }
      if (selectedProjectIdRef.current !== selectedProjectId) return;
      setStageEditDraft({
        ...submitted,
        saving: false,
        error: error instanceof ApiTimeoutError
            || error instanceof ApiConnectionError
          ? t("저장 결과를 확인하지 못했어요. 같은 내용으로 다시 시도해 주세요.")
          : error instanceof Error
            ? error.message
            : t("단계를 저장하지 못했어요. 다시 시도해 주세요."),
      });
    }
  }

  function completeRoadmapTask(task: Task, completed: boolean) {
    const projectIdAtAction = selectedProjectId;
    setSnapshot((current) => current?.project.id === projectIdAtAction ? {
      ...current,
      tasks: current.tasks.map((candidate) =>
        candidate.id === task.id
          ? {
              ...candidate,
              completed_at: completed ? new Date().toISOString() : null,
            }
          : candidate
      ),
    } : current);
    // The parent bumps refreshRevision after a staged completion or any
    // rollback, which reloads this roadmap once. Reloading here as well
    // doubled the /health and roadmap requests for every checkbox.
    void Promise.resolve(onCompleteTask(task, completed));
  }

  function beginBoardDrag(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const board = boardRef.current;
    if (!board) return;
    boardDragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startScrollLeft: board.scrollLeft,
      active: false,
    };
  }

  function moveBoardDrag(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = boardDragRef.current;
    const board = boardRef.current;
    if (!drag || !board || drag.pointerId !== event.pointerId) return;
    const deltaX = event.clientX - drag.startX;
    const deltaY = event.clientY - drag.startY;
    if (!drag.active) {
      if (Math.abs(deltaY) > Math.abs(deltaX) || Math.abs(deltaX) < 7) return;
      drag.active = true;
      board.setPointerCapture(event.pointerId);
      setBoardDragging(true);
    }
    event.preventDefault();
    board.scrollLeft = drag.startScrollLeft - deltaX;
  }

  function finishBoardDrag(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = boardDragRef.current;
    const board = boardRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (drag.active) {
      suppressBoardClickRef.current = true;
      window.setTimeout(() => {
        suppressBoardClickRef.current = false;
      }, 0);
      if (board?.hasPointerCapture(event.pointerId)) {
        board.releasePointerCapture(event.pointerId);
      }
    }
    boardDragRef.current = null;
    setBoardDragging(false);
  }

  if (!projects.length) {
    return (
      <section className="roadmap-empty panel">
        <span aria-hidden="true">
          <img src="/assets/figma/nav-roadmap.svg" alt="" />
        </span>
        <h2>{t("첫 로드맵을 시작해 보세요.")}</h2>
        {planGeneration ? (
          <>
            <p className="roadmap-empty-lead">
              {t("목표와 쓸 수 있는 시간을 적으면 AI가 단계와 할 일, 날짜를 나눈 초안을 만들어요")}
            </p>
            <div className="roadmap-empty-actions">
              <a className="roadmap-empty-primary" href="/import">
                {t("AI로 계획 만들기")}
              </a>
              {/* #paste opens /import on its paste view. */}
              <a className="roadmap-import-link" href="/import#paste">
                {t("만든 계획 가져오기")}
              </a>
            </div>
          </>
        ) : (
          <a className="roadmap-import-link" href="/import">{t("계획 가져오기")}</a>
        )}
      </section>
    );
  }

  const projectId = selectedProjectId ?? projects[0].id;
  const {
    activeStageId,
    activeStageIndex,
    allProgress,
    nextTask,
    completedStagePrefix,
    progressByStage,
    stages,
    tasksByStage,
    unassignedTasks: unassigned,
  } = roadmapViewModel;
  const selectedStage = stages.find((stage) => stage.id === selectedStageId)
    ?? stages.find((stage) => stage.id === activeStageId)
    ?? stages[0]
    ?? null;
  const activeStage = stages.find((stage) => stage.id === activeStageId) ?? null;
  const pathStyle = {
    "--roadmap-path-done": `${stages.length > 1
      ? Math.max(0, completedStagePrefix - 1) / (stages.length - 1) * 100
      : completedStagePrefix ? 100 : 0}%`,
    "--roadmap-path-current": `${stages.length > 1
      ? activeStageIndex / (stages.length - 1) * 100
      : 0}%`,
  } as CSSProperties;
  const selectedPathTasks = selectedStage
    ? tasksByStage.get(selectedStage.id) ?? []
    : [];
  const selectedPathProgress = selectedStage
    ? progressByStage.get(selectedStage.id) ?? EMPTY_ROADMAP_PROGRESS
    : EMPTY_ROADMAP_PROGRESS;
  const selectedPathDetailId = selectedStage
    ? `roadmap-path-stage-${selectedStage.id}`
    : undefined;
  const selectedPathDetail = selectedStage ? (
    <section
      className="roadmap-path-detail"
      id={selectedPathDetailId}
      aria-label={t("현재 선택한 단계")}
    >
      {stageEditDraft?.stageId === selectedStage.id ? (
        <StageEditor
          draft={stageEditDraft}
          available={stageUpdateAvailable}
          scheduledBounds={scheduledTaskBounds(selectedPathTasks)}
          onChange={setStageEditDraft}
          onCancel={() => setStageEditDraft(null)}
          onSubmit={() => void updateStage()}
        />
      ) : (
        <>
          <header>
            <div>
              <h2>{selectedStage.title}</h2>
              {roadmapStagePeriod(selectedStage) ? (
                <small>{roadmapStagePeriod(selectedStage)}</small>
              ) : null}
            </div>
            <div className="roadmap-path-detail-actions">
              <span>{formatNumber(selectedPathProgress.percent)}%</span>
              <button
                type="button"
                onClick={() => openStageEditor(selectedStage)}
              >
                {t("단계 편집")}
              </button>
            </div>
          </header>
          <div className="roadmap-path-tasks">
            {selectedStage.description ? (
              <details className="roadmap-stage-context">
                <summary>{t("완료 기준과 메모")}</summary>
                <p>{selectedStage.description}</p>
              </details>
            ) : null}
            {selectedPathTasks.map((task) => (
              <RoadmapTaskCard
                key={task.id}
                task={task}
                today={today}
                focusDisabled={Boolean(
                  currentTimer && currentTimer.task_id !== task.id,
                )}
                onEdit={(item) => onEditTask(item, selectedStage)}
                onComplete={completeRoadmapTask}
                onStart={(item) => void onStartTask(item)}
              />
            ))}
            <button
              type="button"
              className="roadmap-add-task-button"
              onClick={() => openTaskComposer(selectedStage.id)}
            >
              + {t("할 일 추가")}
            </button>
          </div>
        </>
      )}
    </section>
  ) : null;

  // The same 760px breakpoint that inlines the path detail also moves the
  // view switch from the toolbar down beside the "단계" heading, so the
  // next-task card stays above the fold on phones.
  const compactLayout = inlineRoadmapPath;
  const viewSwitcher = (
    <div
      className={[
        "roadmap-view-switcher",
        compactLayout ? "is-compact" : "",
      ].filter(Boolean).join(" ")}
      role="group"
      aria-label={t("로드맵 보기")}
    >
      {(["board", "path", "table"] as const).map((item) => (
        <button
          key={item}
          type="button"
          aria-pressed={mode === item}
          onClick={() => changeMode(item)}
        >
          {item === "board"
            ? t("보드")
            : item === "path" ? t("길") : t("테이블")}
        </button>
      ))}
    </div>
  );
  const addMenuEntries: RoadmapAddMenuEntry[] = [
    {
      kind: "action",
      id: "task",
      label: t("할 일 추가"),
      disabled: !snapshot || !selectedStage,
      onSelect: () => {
        if (selectedStage) openTaskComposer(selectedStage.id);
      },
    },
    {
      kind: "action",
      id: "stage",
      label: t("단계 추가"),
      disabled: roadmapAvailable !== true || !snapshot,
      onSelect: () => openStageComposer(stages.at(-1)?.id ?? null),
    },
    { kind: "separator", id: "separator" },
    {
      kind: "link",
      id: "ai",
      label: t("AI로 새 로드맵 만들기"),
      href: "/import",
      highlighted: true,
    },
    {
      kind: "link",
      id: "import",
      label: t("만든 계획 가져오기"),
      // The import page opens on the goal composer; #paste selects the
      // paste view this entry promises.
      href: "/import#paste",
    },
  ];

  return (
    <section className={`roadmap-workspace roadmap-mode-${mode}`}>
      <p className="visually-hidden" aria-live="polite">{announcement}</p>
      <header className="roadmap-local-header">
        <div className="roadmap-local-project">
          <label className="visually-hidden" htmlFor="roadmap-project">
            {t("프로젝트 로드맵")}
          </label>
          <select
            id="roadmap-project"
            value={projectId}
            onChange={(event) => onProjectChange(event.target.value)}
          >
            {projects.map((project) => (
              <option key={project.id} value={project.id}>{project.name}</option>
            ))}
          </select>
        </div>
        <div className="roadmap-local-actions">
          {compactLayout ? null : viewSwitcher}
          <RoadmapAddMenu entries={addMenuEntries} />
        </div>
      </header>

      {loadError ? (
        <div className="roadmap-load-error" role="alert">
          <span>{loadError}</span>
          <button type="button" onClick={() => void load(projectId)}>
            {t("다시 시도")}
          </button>
        </div>
      ) : null}

      <div className="roadmap-summary-strip" aria-busy={loading}>
        <div className="roadmap-summary-progress-copy">
          <strong>{formatNumber(allProgress.percent)}%</strong>
          <span>{t("완료 {completed}/{total}", {
            completed: formatNumber(allProgress.completed),
            total: formatNumber(allProgress.total),
          })}</span>
        </div>
        <div
          className="roadmap-summary-progress"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={allProgress.percent}
          aria-label={t("전체 진행률")}
        >
          <span style={{ width: `${allProgress.percent}%` }} />
        </div>
        <div className="roadmap-summary-current">
          <span>{t("현재 단계")}</span>
          <strong>{allProgress.total > 0 && completedStagePrefix === stages.length
            ? t("계획한 일을 모두 마쳤어요")
            : activeStage?.title ?? t("단계를 추가해 주세요")}</strong>
          {unassigned.length ? (
            <small>{t("미분류")} {formatNumber(unassigned.length)}</small>
          ) : null}
        </div>
      </div>

      {!loading && !loadError && nextTask && activeStage ? (
        <section className="roadmap-next-action" aria-labelledby="roadmap-next-title">
          <div className="roadmap-next-copy">
            <span>{t("다음 할 일")}</span>
            <h2 id="roadmap-next-title">{nextTask.title}</h2>
            <p>
              {activeStage.title}
              {nextTask.estimate_minutes
                ? ` · ${t("예상 {minutes}분", { minutes: formatNumber(nextTask.estimate_minutes) })}`
                : ""}
            </p>
          </div>
          <div className="roadmap-next-actions">
            <button type="button" className="roadmap-next-detail"
              onClick={() => onEditTask(nextTask, activeStage)}>
              {t("내용 보기")}
            </button>
            <button type="button" className="roadmap-next-start"
              disabled={Boolean(currentTimer && currentTimer.task_id !== nextTask.id)}
              aria-label={t("{title} 집중 시작", { title: nextTask.title })}
              onClick={() => void onStartTask(nextTask)}>
              <svg aria-hidden="true" viewBox="0 0 16 16">
                <path d="M4 2.5v11l9-5.5z" />
              </svg>
              {t("집중 시작")}
            </button>
            {currentTimer && currentTimer.task_id !== nextTask.id ? (
              <small>{t("진행 중인 집중을 마친 뒤 시작할 수 있어요.")}</small>
            ) : null}
          </div>
        </section>
      ) : null}

      {compactLayout ? (
        <div className="roadmap-stages-heading">
          <h2>{t("단계")}</h2>
          {viewSwitcher}
        </div>
      ) : null}

      {loading && !snapshot ? (
        <div className="roadmap-loading" role="status">
          <span />
          <span />
          <span />
          <p>{t("로드맵을 불러오는 중…")}</p>
        </div>
      ) : null}

      {!loading && snapshot && !stages.length ? (
        <div className="roadmap-first-stage">
          {stageDraft ? (
            <StageComposer
              draft={stageDraft}
              onChange={setStageDraft}
              onCancel={() => setStageDraft(null)}
              onSubmit={(keepOpen) => void createStage(keepOpen)}
            />
          ) : (
            <button type="button" onClick={() => openStageComposer(null)}>
              <span aria-hidden="true">+</span>
              <strong>{t("첫 단계 추가")}</strong>
            </button>
          )}
        </div>
      ) : null}

      {snapshot && stages.length && mode === "board" ? (
        <div
          ref={boardRef}
          className="roadmap-board"
          aria-label={t("로드맵 보드")}
          data-dragging={boardDragging || undefined}
          onPointerDown={beginBoardDrag}
          onPointerMove={moveBoardDrag}
          onPointerUp={finishBoardDrag}
          onPointerCancel={finishBoardDrag}
          onClickCapture={(event) => {
            if (!suppressBoardClickRef.current) return;
            event.preventDefault();
            event.stopPropagation();
          }}
        >
          {stages.map((stage, stageIndex) => {
            const tasks = tasksByStage.get(stage.id) ?? [];
            const progress = progressByStage.get(stage.id)
              ?? EMPTY_ROADMAP_PROGRESS;
            const current = activeStageId === stage.id;
            return (
              <Fragment key={stage.id}>
                <div className="roadmap-stage-slot">
                  <article
                    className={[
                      "roadmap-board-stage",
                      current ? "is-current" : "",
                      progress.total && progress.percent === 100 ? "is-done" : "",
                      freshStageId === stage.id ? "is-fresh" : "",
                    ].filter(Boolean).join(" ")}
                  >
                    <div className="roadmap-stage-header">
                      <button
                        type="button"
                        className="roadmap-stage-heading"
                        onClick={() => setSelectedStageId(stage.id)}
                      >
                        <span>{String(stageIndex + 1).padStart(2, "0")}</span>
                        <span className="roadmap-stage-heading-copy">
                          <strong>{stage.title}</strong>
                          {roadmapStagePeriod(stage) ? (
                            <small>{roadmapStagePeriod(stage)}</small>
                          ) : null}
                        </span>
                      </button>
                      <span className="roadmap-stage-count">
                        {formatNumber(progress.completed)}/{formatNumber(progress.total)}
                      </span>
                      <button
                        type="button"
                        className="roadmap-stage-edit-button"
                        aria-label={t("“{title}” 단계 편집", { title: stage.title })}
                        onClick={() => openStageEditor(stage)}
                      >
                        {t("편집")}
                      </button>
                      <button
                        type="button"
                        className="roadmap-stage-quick-add"
                        aria-label={t("“{title}” 단계에 할 일 추가", {
                          title: stage.title,
                        })}
                        onClick={() => openTaskComposer(stage.id)}
                      >
                        +
                      </button>
                    </div>
                    <div
                      className="roadmap-stage-progress"
                      role="progressbar"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={progress.percent}
                      aria-label={t("완료 {completed}/{total}", {
                        completed: formatNumber(progress.completed),
                        total: formatNumber(progress.total),
                      })}
                    >
                      <span style={{ width: `${progress.percent}%` }} />
                    </div>
                    <div className="roadmap-board-tasks">
                      {stageEditDraft?.stageId === stage.id ? (
                        <StageEditor
                          draft={stageEditDraft}
                          available={stageUpdateAvailable}
                          scheduledBounds={scheduledTaskBounds(tasks)}
                          onChange={setStageEditDraft}
                          onCancel={() => setStageEditDraft(null)}
                          onSubmit={() => void updateStage()}
                        />
                      ) : (
                        <>
                          {tasks.map((task) => (
                            <RoadmapTaskCard
                              key={task.id}
                              task={task}
                              today={today}
                              focusDisabled={Boolean(
                                currentTimer && currentTimer.task_id !== task.id,
                              )}
                              onEdit={(item) => onEditTask(item, stage)}
                              onComplete={completeRoadmapTask}
                              onStart={(item) => void onStartTask(item)}
                            />
                          ))}
                          <button
                            type="button"
                            className="roadmap-add-task-button"
                            onClick={() => openTaskComposer(stage.id)}
                          >
                            + {t("할 일 추가")}
                          </button>
                        </>
                      )}
                    </div>
                  </article>
                  <button
                    type="button"
                    className="roadmap-between-stage"
                    aria-label={t("“{title}” 뒤에 단계 추가", { title: stage.title })}
                    onClick={() => openStageComposer(stage.id)}
                  >
                    +
                  </button>
                </div>
                {stageDraft?.afterStageId === stage.id ? (
                  <div className="roadmap-stage-slot roadmap-stage-composer-slot">
                    <StageComposer
                      draft={stageDraft}
                      onChange={setStageDraft}
                      onCancel={() => setStageDraft(null)}
                      onSubmit={(keepOpen) => void createStage(keepOpen)}
                    />
                  </div>
                ) : null}
              </Fragment>
            );
          })}
          {!stageDraft ? (
            <button
              type="button"
              className="roadmap-ghost-stage"
              aria-label={t("단계 추가")}
              title={t("단계 추가")}
              onClick={() => openStageComposer(stages.at(-1)?.id ?? null)}
            >
              <PlusIcon />
            </button>
          ) : null}
        </div>
      ) : null}

      {snapshot && stages.length && mode === "path" ? (
        <div className="roadmap-path">
          <ol className="roadmap-path-rail" style={pathStyle}>
            {stages.map((stage, index) => {
              const progress = progressByStage.get(stage.id)
                ?? EMPTY_ROADMAP_PROGRESS;
              const selected = stage.id === selectedStage?.id;
              const current = stage.id === activeStageId;
              const done = Boolean(progress.total && progress.percent === 100);
              return (
                <li
                  key={stage.id}
                  className={[
                    selected ? "is-selected" : "",
                    current ? "is-current" : "",
                    done ? "is-done" : "",
                    freshStageId === stage.id ? "is-fresh" : "",
                  ].filter(Boolean).join(" ")}
                >
                  <button
                    type="button"
                    aria-current={current ? "step" : undefined}
                    aria-expanded={selected}
                    aria-controls={selected ? selectedPathDetailId : undefined}
                    onClick={() => setSelectedStageId(stage.id)}
                  >
                    <span>{progress.percent === 100 ? "✓" : index + 1}</span>
                    <strong>{stage.title}</strong>
                    <small>
                      {stage.start_date && stage.target_date
                        ? `${roadmapStagePeriod(stage)} · `
                        : ""}
                      {formatNumber(progress.completed)} / {formatNumber(progress.total)}
                    </small>
                    <em>{done
                      ? t("완료")
                      : current ? t("현재 단계") : t("예정")}</em>
                  </button>
                  {inlineRoadmapPath && selected ? selectedPathDetail : null}
                </li>
              );
            })}
          </ol>
          {!stageDraft ? (
            <button
              type="button"
              className="roadmap-path-add"
              aria-label={t("단계 추가")}
              title={t("단계 추가")}
              onClick={() => openStageComposer(stages.at(-1)?.id ?? null)}
            >
              <PlusIcon />
            </button>
          ) : null}
          {stageDraft ? (
            <div className="roadmap-path-composer">
              <StageComposer
                draft={stageDraft}
                onChange={setStageDraft}
                onCancel={() => setStageDraft(null)}
                onSubmit={(keepOpen) => void createStage(keepOpen)}
              />
            </div>
          ) : null}
          {!inlineRoadmapPath ? selectedPathDetail : null}
        </div>
      ) : null}

      {snapshot && stages.length && mode === "table" ? (
        <div className="roadmap-table-wrap">
          <table className="roadmap-table">
            <thead>
              <tr>
                <th scope="col">{t("할 일")}</th>
                <th scope="col">{t("계획일")}</th>
                <th scope="col">{t("예상 소요")}</th>
                <th scope="col">{t("상태")}</th>
              </tr>
            </thead>
            {stages.map((stage, stageIndex) => {
                const tasks = tasksByStage.get(stage.id) ?? [];
                const progress = progressByStage.get(stage.id)
                  ?? EMPTY_ROADMAP_PROGRESS;
                const editing = stageEditDraft?.stageId === stage.id;
                return (
                  <tbody key={stage.id}>
                    <tr className={[
                      "roadmap-table-stage-row",
                      freshStageId === stage.id ? "is-fresh-stage" : "",
                    ].filter(Boolean).join(" ")}>
                      <th scope="rowgroup" colSpan={4}>
                        <div className="roadmap-table-stage-head">
                          <span>{String(stageIndex + 1).padStart(2, "0")}</span>
                          <div>
                            <strong>{stage.title}</strong>
                            {roadmapStagePeriod(stage) ? (
                              <small>{roadmapStagePeriod(stage)}</small>
                            ) : null}
                          </div>
                          <span>{formatNumber(progress.completed)}/{formatNumber(progress.total)}</span>
                          <button
                            type="button"
                            aria-label={t("“{title}” 단계 편집", { title: stage.title })}
                            onClick={() => openStageEditor(stage)}
                          >
                            {t("편집")}
                          </button>
                        </div>
                      </th>
                    </tr>
                    {editing ? (
                      <tr className="roadmap-table-stage-edit-row">
                        <td colSpan={4}>
                          <StageEditor
                            draft={stageEditDraft}
                            available={stageUpdateAvailable}
                            scheduledBounds={scheduledTaskBounds(tasks)}
                            onChange={setStageEditDraft}
                            onCancel={() => setStageEditDraft(null)}
                            onSubmit={() => void updateStage()}
                          />
                        </td>
                      </tr>
                    ) : (
                      <>
                        {tasks.map((task) => (
                          <tr
                            key={task.id}
                          >
                            <th scope="row" data-task-id={task.id}>
                              <div className="roadmap-table-task-title">
                                <button
                                  type="button"
                                  className="roadmap-table-task-check"
                                  aria-label={task.completed_at
                                    ? t("“{title}” 완료 취소", { title: task.title })
                                    : t("“{title}” 완료", { title: task.title })}
                                  aria-pressed={Boolean(task.completed_at)}
                                  onClick={() => completeRoadmapTask(task, !task.completed_at)}
                                >
                                  <span className="roadmap-check-glyph" aria-hidden="true">
                                    {task.completed_at ? "✓" : ""}
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  className="roadmap-table-task-edit"
                                  data-task-edit-trigger
                                  onClick={() => onEditTask(task, stage)}
                                >
                                  {task.title}
                                </button>
                                <button
                                  type="button"
                                  className="roadmap-task-focus roadmap-table-task-focus"
                                  aria-label={t("{title} 집중 시작", { title: task.title })}
                                  disabled={
                                    Boolean(task.completed_at)
                                    || Boolean(currentTimer && currentTimer.task_id !== task.id)
                                  }
                                  onClick={() => void onStartTask(task)}
                                >
                                  <svg aria-hidden="true" viewBox="0 0 20 20">
                                    <path d="m8 5 6 5-6 5z" />
                                  </svg>
                                </button>
                              </div>
                            </th>
                            <td data-label={t("계획일")}>{task.scheduled_date === today
                              ? t("오늘 계획")
                              : task.scheduled_date ?? "—"}</td>
                            <td data-label={t("예상 소요")}>{task.estimate_minutes
                              ? `${formatNumber(task.estimate_minutes)}${t("분")}`
                              : "—"}</td>
                            <td data-label={t("상태")}>
                              <span className={task.completed_at
                                ? "roadmap-status is-complete"
                                : "roadmap-status"}>
                                {task.completed_at ? t("완료") : t("예정")}
                              </span>
                            </td>
                          </tr>
                        ))}
                        <tr className="roadmap-table-add-row">
                          <td colSpan={4}>
                            <button
                              type="button"
                              onClick={() => openTaskComposer(stage.id)}
                            >
                              + {t("할 일 추가")}
                            </button>
                          </td>
                        </tr>
                      </>
                    )}
                  </tbody>
                );
              })}
          </table>
          {stageDraft ? (
            <div className="roadmap-table-stage-composer">
              <StageComposer
                draft={stageDraft}
                onChange={setStageDraft}
                onCancel={() => setStageDraft(null)}
                onSubmit={(keepOpen) => void createStage(keepOpen)}
              />
            </div>
          ) : (
            <button
              type="button"
              className="roadmap-table-add-stage"
              onClick={() => openStageComposer(stages.at(-1)?.id ?? null)}
            >
              + {t("단계 추가")}
            </button>
          )}
        </div>
      ) : null}
    </section>
  );
}
