import {
  Fragment,
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent,
} from "react";

import {
  ApiConnectionError,
  ApiTimeoutError,
  api,
  newIdempotencyKey,
  type Project,
  type RoadmapStage,
  type RoadmapSnapshot,
  type RoadmapViewMode,
  type Task,
} from "../api";
import { formatNumber, useI18n } from "../i18n";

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

type TaskDraft = {
  projectId: string;
  stageId: string;
  title: string;
  scheduledToday: boolean;
  estimateMinutes: number;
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

function viewStorageKey(userId: string, projectId: string) {
  return `molip:${userId}:roadmap:view:${projectId}`;
}

function stageDraftStorageKey(userId: string, projectId: string) {
  return `molip:${userId}:roadmap:draft:${projectId}:stage`;
}

function taskDraftStorageKey(userId: string, projectId: string) {
  return `molip:${userId}:roadmap:draft:${projectId}:task`;
}

export function roadmapProgress(tasks: readonly Pick<Task, "completed_at">[]) {
  const completed = tasks.filter((task) => task.completed_at).length;
  return {
    completed,
    total: tasks.length,
    percent: tasks.length ? Math.round(completed / tasks.length * 100) : 0,
  };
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

function stageTasks(snapshot: RoadmapSnapshot, stageId: string) {
  return snapshot.tasks
    .filter((task) => task.roadmap_stage_id === stageId)
    .sort((left, right) =>
      (left.roadmap_position ?? Number.MAX_SAFE_INTEGER)
      - (right.roadmap_position ?? Number.MAX_SAFE_INTEGER)
    );
}

function currentStageId(snapshot: RoadmapSnapshot): string | null {
  for (const stage of snapshot.stages) {
    const progress = roadmapProgress(stageTasks(snapshot, stage.id));
    if (!progress.total || progress.completed < progress.total) return stage.id;
  }
  return snapshot.stages.at(-1)?.id ?? null;
}

function optimisticTask(
  projectId: string,
  draft: TaskDraft,
  today: string,
): Task {
  return {
    id: `optimistic-${crypto.randomUUID()}`,
    project_id: projectId,
    roadmap_stage_id: draft.stageId,
    roadmap_position: Number.MAX_SAFE_INTEGER,
    title: draft.title.trim(),
    notes: "",
    estimate_minutes: draft.estimateMinutes,
    priority: 2,
    due_at: null,
    scheduled_date: draft.scheduledToday ? today : null,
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
    tracked_seconds: 0,
    version: 1,
    updated_at: new Date().toISOString(),
  };
}

function RoadmapTaskCard({
  task,
  today,
  fresh,
}: {
  task: Task;
  today: string;
  fresh: boolean;
}) {
  const { t } = useI18n();
  const pending = task.id.startsWith("optimistic-");
  const schedule = task.scheduled_date === today
    ? t("오늘")
    : task.scheduled_date ?? t("일정 없음");
  return (
    <article
      className={[
        "roadmap-task-card",
        task.completed_at ? "is-complete" : "",
        pending ? "is-pending" : "",
        fresh ? "is-fresh" : "",
      ].filter(Boolean).join(" ")}
      aria-busy={pending || undefined}
    >
      <span className="roadmap-task-check" aria-hidden="true">
        {task.completed_at ? "✓" : ""}
      </span>
      <div>
        <strong>{task.title}</strong>
        <small>
          {schedule}
          {task.estimate_minutes
            ? ` · ${formatNumber(task.estimate_minutes)}${t("분")}`
            : ""}
        </small>
      </div>
      {pending ? <span className="roadmap-saving-dot" aria-hidden="true" /> : null}
    </article>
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
        maxLength={120}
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

function TaskComposer({
  draft,
  stageTitle,
  onChange,
  onCancel,
  onSubmit,
}: {
  draft: TaskDraft;
  stageTitle: string;
  onChange(draft: TaskDraft): void;
  onCancel(): void;
  onSubmit(closeAfterCreate: boolean): void;
}) {
  const { t } = useI18n();
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    focusComposerInput(inputRef.current);
  }, []);

  return (
    <form
      className="roadmap-task-composer"
      aria-busy={draft.saving}
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        onSubmit(false);
      }}
    >
      <small>{t("현재 단계")} / {stageTitle}</small>
      <input
        ref={inputRef}
        aria-label={t("할 일 제목")}
        value={draft.title}
        maxLength={300}
        disabled={draft.saving}
        placeholder={t("할 일 이름")}
        onKeyDown={(event) => {
          if (event.key === "Escape" && !draft.saving) {
            event.preventDefault();
            onCancel();
          } else if (
            event.key === "Enter"
            && (event.metaKey || event.ctrlKey)
          ) {
            event.preventDefault();
            onSubmit(true);
          }
        }}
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
      <div className="roadmap-composer-chips">
        <button
          type="button"
          aria-pressed={draft.scheduledToday}
          onClick={() => onChange({
            ...draft,
            scheduledToday: !draft.scheduledToday,
            idempotencyKey: draft.error
              ? newIdempotencyKey()
              : draft.idempotencyKey,
            error: "",
          })}
        >
          {t("오늘")}
        </button>
        <button
          type="button"
          onClick={() => {
            const choices = [0, 25, 45, 60];
            const index = choices.indexOf(draft.estimateMinutes);
            onChange({
              ...draft,
              estimateMinutes: choices[(index + 1) % choices.length],
              idempotencyKey: draft.error
                ? newIdempotencyKey()
                : draft.idempotencyKey,
              error: "",
            });
          }}
        >
          {draft.estimateMinutes
            ? `${formatNumber(draft.estimateMinutes)}${t("분")}`
            : t("+ 예상 시간")}
        </button>
      </div>
      {draft.error ? (
        <p className="roadmap-inline-error" role="alert">
          <span>{draft.error}</span>
          <button type="submit">{t("다시 시도")}</button>
        </p>
      ) : (
        <p className="roadmap-composer-hint">
          {t("Enter로 계속 추가 · ⌘ Enter로 추가하고 닫기")}
        </p>
      )}
      {!draft.error ? (
        <div className="roadmap-composer-actions">
          <button type="button" disabled={draft.saving} onClick={onCancel}>
            {t("취소")}
          </button>
          <button type="submit" disabled={draft.saving || !draft.title.trim()}>
            {draft.saving ? t("추가하는 중…") : t("추가")}
          </button>
        </div>
      ) : null}
    </form>
  );
}

type TodayRoadmapStage = {
  project: Project;
  stage: RoadmapStage;
  tasks: Task[];
  openTasks: Task[];
};

function roadmapStagePeriod(stage: RoadmapStage) {
  return `${stage.start_date?.replaceAll("-", ".")}–${stage.target_date?.replaceAll("-", ".")}`;
}

export function TodayRoadmapFocus({
  userId,
  projects,
  today,
  onOpenRoadmap,
}: {
  userId: string;
  projects: Project[];
  today: string;
  onOpenRoadmap(projectId: string): void;
}) {
  const { t } = useI18n();
  const [activeStages, setActiveStages] = useState<TodayRoadmapStage[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    if (!projects.length) {
      setActiveStages([]);
      return () => controller.abort();
    }

    void (async () => {
      const capabilities = await api.capabilities({ signal: controller.signal });
      if (!capabilities.roadmap) {
        if (!controller.signal.aborted) setActiveStages([]);
        return;
      }
      const results = await Promise.allSettled(
        projects.map((project) =>
          api.roadmap(project.id, {
            signal: controller.signal,
            expectedOwnerId: userId,
          }),
        ),
      );
      if (controller.signal.aborted) return;
      const snapshots = results.flatMap((result) =>
        result.status === "fulfilled" ? [result.value] : [],
      );
      setActiveStages(snapshots.flatMap((snapshot) =>
        snapshot.stages
          .filter((stage) => roadmapStageIsActiveOnDate(stage, today))
          .map((stage) => ({
            project: snapshot.project,
            stage,
            tasks: stageTasks(snapshot, stage.id),
            openTasks: stageTasks(snapshot, stage.id).filter((task) => !task.completed_at),
          })),
      ).sort((left, right) =>
        (left.stage.target_date ?? "").localeCompare(right.stage.target_date ?? "")
      ));
    })().catch(() => {
      if (!controller.signal.aborted) setActiveStages([]);
    });

    return () => controller.abort();
  }, [projects, today, userId]);

  if (!activeStages.length) return null;

  return (
    <section className="today-roadmap-focus" aria-labelledby="today-roadmap-title">
      <header>
        <div>
          <p>{t("기간 중인 로드맵 단계")}</p>
          <h2 id="today-roadmap-title">{t("오늘의 로드맵")}</h2>
          <small>{t("기간 중인 단계의 미완료 할 일을 함께 봅니다.")}</small>
        </div>
        <span>{formatNumber(activeStages.length)}</span>
      </header>
      <div className="today-roadmap-grid">
        {activeStages.map((item) => {
          const progress = roadmapProgress(item.tasks);
          const visibleTasks = item.openTasks.slice(0, 3);
          return (
            <article key={item.stage.id}>
              <div className="today-roadmap-card-head">
                <div>
                  <small>{item.project.name} · {roadmapStagePeriod(item.stage)}</small>
                  <h3>{item.stage.title}</h3>
                </div>
                <strong>{formatNumber(progress.percent)}%</strong>
              </div>
              <div
                className="today-roadmap-progress"
                aria-label={t("완료 {completed}/{total}", {
                  completed: formatNumber(progress.completed),
                  total: formatNumber(progress.total),
                })}
              >
                <span style={{ width: `${progress.percent}%` }} />
              </div>
              {visibleTasks.length ? (
                <ul>
                  {visibleTasks.map((task) => <li key={task.id}>{task.title}</li>)}
                </ul>
              ) : <p>{item.tasks.length
                ? t("이 단계의 할 일을 모두 완료했어요.")
                : t("이 단계에는 아직 할 일이 없습니다.")}</p>}
              {item.openTasks.length > visibleTasks.length ? (
                <small>{t("할 일 {count}개 더 보기", {
                  count: formatNumber(item.openTasks.length - visibleTasks.length),
                })}</small>
              ) : null}
              <button
                type="button"
                onClick={() => onOpenRoadmap(item.project.id)}
                aria-label={t("{project} 로드맵 열기", { project: item.project.name })}
              >
                {t("로드맵 열기")}
              </button>
            </article>
          );
        })}
      </div>
    </section>
  );
}

export function RoadmapView({
  userId,
  projects,
  selectedProjectId,
  today,
  onProjectChange,
  onTaskCreated,
}: {
  userId: string;
  projects: Project[];
  selectedProjectId: string | null;
  today: string;
  onProjectChange(projectId: string): void;
  onTaskCreated(task: Task): void;
}) {
  const { t } = useI18n();
  const [snapshot, setSnapshot] = useState<RoadmapSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [roadmapAvailable, setRoadmapAvailable] = useState<boolean | null>(
    null,
  );
  const [mode, setMode] = useState<RoadmapViewMode>("path");
  const [selectedStageId, setSelectedStageId] = useState<string | null>(null);
  const [stageDraft, setStageDraft] = useState<StageDraft | null>(null);
  const [taskDraft, setTaskDraft] = useState<TaskDraft | null>(null);
  const [freshStageId, setFreshStageId] = useState<string | null>(null);
  const [freshTaskId, setFreshTaskId] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");

  const load = useCallback(async (projectId: string, signal?: AbortSignal) => {
    setLoading(true);
    setLoadError("");
    try {
      const capabilities = await api.capabilities({ signal });
      if (!capabilities.roadmap) {
        setSnapshot(null);
        setRoadmapAvailable(false);
        setLoadError(
          t("로드맵 기능을 사용하려면 서버 업데이트가 필요합니다. 잠시 후 다시 시도해 주세요."),
        );
        return;
      }
      setRoadmapAvailable(true);
      const next = await api.roadmap(projectId, {
        signal,
        expectedOwnerId: userId,
      });
      setSnapshot(next);
      setSelectedStageId((current) =>
        current && next.stages.some((stage) => stage.id === current)
          ? current
          : currentStageId(next)
      );
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setLoadError(error instanceof Error ? error.message : t("로드맵을 불러오지 못했습니다."));
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [t, userId]);

  useEffect(() => {
    if (!selectedProjectId) {
      setSnapshot(null);
      setRoadmapAvailable(null);
      return;
    }
    setSnapshot(null);
    setRoadmapAvailable(null);
    setSelectedStageId(null);
    setFreshStageId(null);
    setFreshTaskId(null);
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
    const storedTaskDraft = safeRead<
      Omit<TaskDraft, "projectId" | "saving" | "error">
    >(
      taskDraftStorageKey(userId, selectedProjectId),
    );
    setTaskDraft(storedTaskDraft
      ? {
          ...storedTaskDraft,
          projectId: selectedProjectId,
          idempotencyKey: storedTaskDraft.idempotencyKey
            || newIdempotencyKey(),
          error: "",
          saving: false,
        }
      : null);
    void load(selectedProjectId, controller.signal);
    return () => controller.abort();
  }, [load, selectedProjectId, userId]);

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

  useEffect(() => {
    if (!selectedProjectId) return;
    safeWrite(
      taskDraftStorageKey(userId, selectedProjectId),
      taskDraft
        && taskDraft.projectId === selectedProjectId
        && !taskDraft.saving
        ? {
            stageId: taskDraft.stageId,
            title: taskDraft.title,
            scheduledToday: taskDraft.scheduledToday,
            estimateMinutes: taskDraft.estimateMinutes,
            idempotencyKey: taskDraft.idempotencyKey,
          }
        : null,
    );
  }, [selectedProjectId, taskDraft, userId]);

  function changeMode(nextMode: RoadmapViewMode) {
    setMode(nextMode);
    if (selectedProjectId) {
      safeWrite(viewStorageKey(userId, selectedProjectId), nextMode);
    }
  }

  function openStageComposer(afterStageId: string | null) {
    if (!selectedProjectId) return;
    setTaskDraft(null);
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
      setSnapshot((current) => current ? {
        ...current,
        stages: [...current.stages, created].sort(
          (left, right) => left.position - right.position,
        ),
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
    if (!selectedProjectId) return;
    setStageDraft(null);
    setSelectedStageId(stageId);
    setTaskDraft({
      projectId: selectedProjectId,
      stageId,
      title: "",
      scheduledToday: false,
      estimateMinutes: 0,
      idempotencyKey: newIdempotencyKey(),
      error: "",
      saving: false,
    });
  }

  async function createTask(closeAfterCreate: boolean) {
    if (
      !snapshot
      || !selectedProjectId
      || taskDraft?.projectId !== selectedProjectId
      || !taskDraft.title.trim()
    ) return;
    const submitted = { ...taskDraft, saving: true, error: "" };
    const optimistic = optimisticTask(selectedProjectId, submitted, today);
    setTaskDraft(null);
    setSnapshot((current) => current ? {
      ...current,
      tasks: [...current.tasks, optimistic],
    } : current);
    try {
      const created = await api.createRoadmapTask(
        submitted.stageId,
        {
          title: submitted.title.trim(),
          estimate_minutes: submitted.estimateMinutes,
          scheduled_date: submitted.scheduledToday ? today : null,
        },
        submitted.idempotencyKey,
        { expectedOwnerId: userId },
      );
      setSnapshot((current) => current ? {
        ...current,
        tasks: current.tasks.map((task) =>
          task.id === optimistic.id ? created : task
        ),
      } : current);
      onTaskCreated(created);
      setFreshTaskId(created.id);
      window.setTimeout(() => {
        setFreshTaskId((current) => current === created.id ? null : current);
      }, 950);
      setAnnouncement(t("“{title}” 할 일을 추가했습니다.", {
        title: created.title,
      }));
      if (!closeAfterCreate) {
        setTaskDraft({
          projectId: selectedProjectId,
          stageId: submitted.stageId,
          title: "",
          scheduledToday: submitted.scheduledToday,
          estimateMinutes: submitted.estimateMinutes,
          idempotencyKey: newIdempotencyKey(),
          error: "",
          saving: false,
        });
      }
    } catch (error) {
      setSnapshot((current) => current ? {
        ...current,
        tasks: current.tasks.filter((task) => task.id !== optimistic.id),
      } : current);
      setTaskDraft({
        ...submitted,
        saving: false,
        error: error instanceof ApiTimeoutError
            || error instanceof ApiConnectionError
          ? t("저장 결과를 확인하지 못했어요. 같은 내용으로 다시 시도해 주세요.")
          : error instanceof Error
            ? error.message
            : t("저장하지 못했어요. 입력 내용은 그대로 두었어요."),
      });
    }
  }

  if (!projects.length) {
    return (
      <section className="roadmap-empty panel">
        <span aria-hidden="true">⌁</span>
        <h2>{t("첫 로드맵을 시작해 보세요.")}</h2>
        <p>{t("프로젝트를 만든 뒤 단계를 작은 구간으로 나눌 수 있어요.")}</p>
      </section>
    );
  }

  const projectId = selectedProjectId ?? projects[0].id;
  const stages = snapshot?.stages ?? [];
  const selectedStage = stages.find((stage) => stage.id === selectedStageId)
    ?? stages[0]
    ?? null;
  const allProgress = snapshot ? roadmapProgress(snapshot.tasks) : {
    completed: 0,
    total: 0,
    percent: 0,
  };
  const unassigned = snapshot?.tasks.filter((task) => !task.roadmap_stage_id) ?? [];

  return (
    <section className={`roadmap-workspace roadmap-mode-${mode}`}>
      <p className="visually-hidden" aria-live="polite">{announcement}</p>
      <header className="roadmap-local-header">
        <div>
          <label htmlFor="roadmap-project">{t("프로젝트 로드맵")}</label>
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
          <div className="roadmap-view-switcher" aria-label={t("로드맵 보기")}>
            {(["board", "path", "table"] as const).map((item) => (
              <button
                key={item}
                type="button"
                aria-pressed={mode === item}
                onClick={() => changeMode(item)}
              >
                <span aria-hidden="true">
                  {item === "board" ? "▥" : item === "path" ? "⌁" : "▦"}
                </span>
                {item === "board"
                  ? t("보드")
                  : item === "path" ? t("길") : t("테이블")}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="roadmap-add-stage-button"
            onClick={() => openStageComposer(stages.at(-1)?.id ?? null)}
            disabled={roadmapAvailable !== true}
          >
            <span aria-hidden="true">+</span>
            {t("단계 추가")}
          </button>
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
        <div className="roadmap-progress-ring" style={{
          "--roadmap-progress": `${allProgress.percent * 3.6}deg`,
        } as CSSProperties}>
          <strong>{formatNumber(allProgress.percent)}%</strong>
        </div>
        <div>
          <small>{t("전체 진행률")}</small>
          <strong>{formatNumber(allProgress.completed)} / {formatNumber(allProgress.total)}</strong>
        </div>
        <div>
          <small>{t("현재 단계")}</small>
          <strong>{selectedStage?.title ?? t("단계를 추가해 주세요")}</strong>
        </div>
        <div>
          <small>{t("미분류")}</small>
          <strong>{formatNumber(unassigned.length)}</strong>
        </div>
      </div>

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
              <small>{t("이름 하나로 시작하고 기간은 나중에 정해도 괜찮아요.")}</small>
            </button>
          )}
        </div>
      ) : null}

      {snapshot && stages.length && mode === "board" ? (
        <div className="roadmap-board" aria-label={t("로드맵 보드")}>
          {stages.map((stage) => {
            const tasks = stageTasks(snapshot, stage.id);
            const progress = roadmapProgress(tasks);
            const current = currentStageId(snapshot) === stage.id;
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
                        <span>{String(stages.indexOf(stage) + 1).padStart(2, "0")}</span>
                        <strong>{stage.title}</strong>
                        <small>
                          {stage.start_date && stage.target_date
                            ? `${roadmapStagePeriod(stage)} · `
                            : ""}
                          {formatNumber(progress.percent)}%
                        </small>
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
                    <div className="roadmap-stage-progress" aria-hidden="true">
                      <span style={{ width: `${progress.percent}%` }} />
                    </div>
                    <div className="roadmap-board-tasks">
                      {tasks.map((task) => (
                        <RoadmapTaskCard
                          key={task.id}
                          task={task}
                          today={today}
                          fresh={freshTaskId === task.id}
                        />
                      ))}
                      {taskDraft?.stageId === stage.id ? (
                        <TaskComposer
                          draft={taskDraft}
                          stageTitle={stage.title}
                          onChange={setTaskDraft}
                          onCancel={() => setTaskDraft(null)}
                          onSubmit={(close) => void createTask(close)}
                        />
                      ) : (
                        <button
                          type="button"
                          className="roadmap-add-task-button"
                          onClick={() => openTaskComposer(stage.id)}
                        >
                          + {t("할 일 추가")}
                        </button>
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
              onClick={() => openStageComposer(stages.at(-1)?.id ?? null)}
            >
              <span aria-hidden="true">+</span>
              <strong>{t("다음 단계 추가")}</strong>
              <small>{t("계획의 다음 구간을 이 자리에서 만들어요.")}</small>
            </button>
          ) : null}
        </div>
      ) : null}

      {snapshot && stages.length && mode === "path" ? (
        <div className="roadmap-path">
          <ol className="roadmap-path-rail">
            {stages.map((stage, index) => {
              const progress = roadmapProgress(stageTasks(snapshot, stage.id));
              const active = stage.id === selectedStage?.id;
              return (
                <li
                  key={stage.id}
                  className={[
                    active ? "is-active" : "",
                    progress.total && progress.percent === 100 ? "is-done" : "",
                    freshStageId === stage.id ? "is-fresh" : "",
                  ].filter(Boolean).join(" ")}
                >
                  <button type="button" onClick={() => setSelectedStageId(stage.id)}>
                    <span>{progress.percent === 100 ? "✓" : index + 1}</span>
                    <strong>{stage.title}</strong>
                    <small>
                      {stage.start_date && stage.target_date
                        ? `${roadmapStagePeriod(stage)} · `
                        : ""}
                      {formatNumber(progress.completed)} / {formatNumber(progress.total)}
                    </small>
                  </button>
                </li>
              );
            })}
            <li className="roadmap-path-add">
              <button
                type="button"
                onClick={() => openStageComposer(stages.at(-1)?.id ?? null)}
              >
                <span>+</span>
                <strong>{t("다음 단계")}</strong>
              </button>
            </li>
          </ol>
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
          {selectedStage ? (
            <section className="roadmap-path-detail">
              <header>
                <div>
                  <small>{t("현재 선택한 단계")}</small>
                  <h2>{selectedStage.title}</h2>
                </div>
                <span>
                  {formatNumber(
                    roadmapProgress(stageTasks(snapshot, selectedStage.id)).percent,
                  )}%
                </span>
              </header>
              <div className="roadmap-path-tasks">
                {stageTasks(snapshot, selectedStage.id).map((task) => (
                  <RoadmapTaskCard
                    key={task.id}
                    task={task}
                    today={today}
                    fresh={freshTaskId === task.id}
                  />
                ))}
                {taskDraft?.stageId === selectedStage.id ? (
                  <TaskComposer
                    draft={taskDraft}
                    stageTitle={selectedStage.title}
                    onChange={setTaskDraft}
                    onCancel={() => setTaskDraft(null)}
                    onSubmit={(close) => void createTask(close)}
                  />
                ) : (
                  <button
                    type="button"
                    className="roadmap-add-task-button"
                    onClick={() => openTaskComposer(selectedStage.id)}
                  >
                    + {t("이 단계에 할 일 추가")}
                  </button>
                )}
              </div>
            </section>
          ) : null}
        </div>
      ) : null}

      {snapshot && stages.length && mode === "table" ? (
        <div className="roadmap-table-wrap">
          <table className="roadmap-table">
            <thead>
              <tr>
                <th>{t("단계")}</th>
                <th>{t("할 일")}</th>
                <th>{t("일정")}</th>
                <th>{t("예상 시간")}</th>
                <th>{t("상태")}</th>
              </tr>
            </thead>
            <tbody>
              {stages.flatMap((stage) => {
                const tasks = stageTasks(snapshot, stage.id);
                const rows = tasks.map((task, index) => (
                  <tr
                    key={task.id}
                    className={[
                      freshTaskId === task.id ? "is-fresh" : "",
                      freshStageId === stage.id ? "is-fresh-stage" : "",
                    ].filter(Boolean).join(" ")}
                  >
                    <td>{index === 0 ? <>
                      <strong>{stage.title}</strong>
                      {stage.start_date && stage.target_date ? (
                        <small>{roadmapStagePeriod(stage)}</small>
                      ) : null}
                    </> : ""}</td>
                    <td><strong>{task.title}</strong></td>
                    <td>{task.scheduled_date === today
                      ? t("오늘")
                      : task.scheduled_date ?? "—"}</td>
                    <td>{task.estimate_minutes
                      ? `${formatNumber(task.estimate_minutes)}${t("분")}`
                      : "—"}</td>
                    <td>{task.completed_at ? t("완료") : t("예정")}</td>
                  </tr>
                ));
                rows.push(
                  <tr
                    className={[
                      "roadmap-table-add-row",
                      freshStageId === stage.id ? "is-fresh-stage" : "",
                    ].filter(Boolean).join(" ")}
                    key={`${stage.id}-add`}
                  >
                    <td>{tasks.length ? "" : stage.title}</td>
                    <td colSpan={4}>
                      {taskDraft?.stageId === stage.id ? (
                        <TaskComposer
                          draft={taskDraft}
                          stageTitle={stage.title}
                          onChange={setTaskDraft}
                          onCancel={() => setTaskDraft(null)}
                          onSubmit={(close) => void createTask(close)}
                        />
                      ) : (
                        <button
                          type="button"
                          onClick={() => openTaskComposer(stage.id)}
                        >
                          + {t("할 일 추가")}
                        </button>
                      )}
                    </td>
                  </tr>,
                );
                return rows;
              })}
            </tbody>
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
