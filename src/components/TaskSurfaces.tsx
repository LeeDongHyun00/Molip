import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  newIdempotencyKey,
  type Project,
  type Task,
  type TaskInput,
  type Timer,
} from "../api";
import {
  addIsoDate,
  dateTimeLocalValue,
  dayOffsetAfterDrag,
  formatDateTimeInTimeZone,
  formatDuration,
} from "../domain.js";
import {
  isTaskScheduleOverdue,
  taskCountdownState,
  taskScheduleEndMs,
} from "../focus.js";
import {
  formatNumber,
  intlLocale,
  translate as t,
} from "../i18n";
import {
  ScheduleDateControl,
  ScheduleOptionsFields,
  type ScheduleOptionsFieldErrors,
  type ScheduleOptionsValue,
} from "../ScheduleFields";
import {
  plannedMinutesBetween,
  plannedTaskMinutes,
  resolveScheduleTiming,
  scheduleEndDayOffset,
  shiftScheduleStartPreservingDuration,
} from "../schedule.js";
import {
  minimumDurationMinutesFor,
  validateTaskScheduleInput,
} from "../taskScheduleValidation";
import { taskWriteValues } from "../taskState";
import { TEXT_LIMITS } from "../../supabase/functions/_shared/data-contract";
import {
  useTaskDraft,
  type UseTaskDraftSyncResult,
} from "../useTaskDraftSync";
import { dateTimeFormat } from "../intlCache.js";

export type CompletionFilter = "all" | "open" | "done";

export interface Filters {
  today: boolean;
  q: string;
  completion: CompletionFilter;
  projectId: string;
  priority: string;
  dueFrom: string;
  dueTo: string;
}

export const initialFilters: Filters = {
  today: true,
  q: "",
  completion: "all",
  projectId: "",
  priority: "",
  dueFrom: "",
  dueTo: "",
};

function scheduleOptionsPatchForModeTransition(
  currentMode: TaskInput["schedule_input_mode"],
  nextOptions: ScheduleOptionsValue,
  startTime: string,
  fallbackEstimateMinutes: number | undefined,
): ScheduleOptionsValue & Partial<TaskInput> {
  if (
    currentMode !== "duration"
    || nextOptions.schedule_input_mode !== "end_time"
  ) {
    return nextOptions;
  }
  const timing = resolveScheduleTiming({
    mode: "duration",
    startTime,
    durationMinutes: nextOptions.duration_minutes ?? 30,
  });
  if (!timing.valid) return nextOptions;
  return {
    ...nextOptions,
    end_time: timing.value.endTime,
    end_day_offset: timing.value.endDayOffset,
    duration_minutes: timing.value.durationMinutes,
    estimate_minutes:
      timing.value.durationMinutes ?? fallbackEstimateMinutes,
  };
}

function priorityName(priority: number): string {
  return [
    t("없음"),
    t("낮음"),
    t("보통"),
    t("높음"),
    t("긴급"),
  ][priority] ?? formatNumber(priority);
}

function taskToInput(task: Task): TaskInput {
  return taskWriteValues(task);
}

export function taskScheduleFitsDateBounds(
  task: Pick<TaskInput, "scheduled_date" | "end_day_offset">,
  min?: string,
  max?: string,
) {
  if (!task.scheduled_date) return true;
  if (min && task.scheduled_date < min) return false;
  const endDate = addIsoDate(task.scheduled_date, task.end_day_offset ?? 0);
  return Boolean(endDate && (!max || endDate <= max));
}

function formatCivilDate(
  value: string,
  options: Intl.DateTimeFormatOptions,
): string {
  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day) return value;
  return dateTimeFormat(intlLocale(), {
    timeZone: "UTC",
    ...options,
  }).format(new Date(Date.UTC(year, month - 1, day)));
}

interface TaskFormFieldsProps {
  idPrefix: string;
  projects: Project[];
  values: TaskInput;
  showDateControl?: boolean;
  defaultScheduleDate?: string;
  projectLocked?: boolean;
  scheduleDateMin?: string;
  scheduleDateMax?: string;
  scheduleErrors?: ScheduleOptionsFieldErrors;
  onChange(values: TaskInput): void;
}

function TaskFormFields({
  idPrefix,
  projects,
  values,
  showDateControl = true,
  defaultScheduleDate,
  projectLocked = false,
  scheduleDateMin,
  scheduleDateMax,
  scheduleErrors,
  onChange,
}: TaskFormFieldsProps) {
  const startTime = values.start_time ?? "09:00";
  const endTime = values.end_time ?? "09:30";
  const scheduleOptions: ScheduleOptionsValue = {
    schedule_input_mode: values.schedule_input_mode ?? "end_time",
    duration_minutes:
      values.duration_minutes
      ?? plannedMinutesBetween(
        startTime,
        endTime,
        values.end_day_offset,
      )
      ?? 30,
    end_day_offset:
      values.end_day_offset
      ?? scheduleEndDayOffset(startTime, endTime)
      ?? 0,
    reminder_enabled: values.reminder_enabled ?? false,
    reminder_offset_minutes: values.reminder_offset_minutes ?? 10,
    repeat_frequency: values.repeat_frequency ?? "none",
    repeat_interval: values.repeat_interval ?? 1,
    repeat_end_type: values.repeat_end_type ?? "never",
    repeat_end_date: values.repeat_end_date ?? null,
    repeat_end_count: values.repeat_end_count ?? null,
  };

  function updateTimes(nextStartTime: string, nextEndTime: string) {
    const timing = resolveScheduleTiming({
      mode: "end-time",
      startTime: nextStartTime,
      endTime: nextEndTime,
    });
    if (!timing.valid) {
      onChange({
        ...values,
        start_time: nextStartTime,
        end_time: nextEndTime,
        end_day_offset:
          scheduleEndDayOffset(nextStartTime, nextEndTime)
          ?? values.end_day_offset
          ?? 0,
        schedule_input_mode: "end_time",
      });
      return;
    }
    onChange({
      ...values,
      start_time: timing.value.startTime,
      end_time: timing.value.endTime,
      end_day_offset: timing.value.endDayOffset,
      estimate_minutes: timing.value.durationMinutes,
      schedule_input_mode: "end_time",
      duration_minutes: timing.value.durationMinutes,
    });
  }

  function updateStartTime(nextStartTime: string) {
    const timing = scheduleOptions.schedule_input_mode === "duration"
      ? resolveScheduleTiming({
          mode: "duration",
          startTime: nextStartTime,
          durationMinutes: scheduleOptions.duration_minutes,
        })
      : shiftScheduleStartPreservingDuration({
          startTime,
          endTime,
          endDayOffset: scheduleOptions.end_day_offset,
          nextStartTime,
        });
    if (!timing.valid) {
      onChange({ ...values, start_time: nextStartTime });
      return;
    }
    onChange({
      ...values,
      start_time: timing.value.startTime,
      end_time: timing.value.endTime,
      end_day_offset: timing.value.endDayOffset,
      duration_minutes: timing.value.durationMinutes,
      estimate_minutes: timing.value.durationMinutes,
    });
  }

  return (
    <div className="form-grid">
      <label className="wide" htmlFor={`${idPrefix}-title`}>
        {t("제목")}
        <input
          id={`${idPrefix}-title`}
          required
          maxLength={TEXT_LIMITS.taskTitle}
          value={values.title}
          onChange={(event) => onChange({ ...values, title: event.target.value })}
        />
      </label>
      <label htmlFor={`${idPrefix}-project`}>
        {t("프로젝트")}
        <select
          id={`${idPrefix}-project`}
          value={values.project_id ?? ""}
          disabled={projectLocked}
          onChange={(event) =>
            onChange({ ...values, project_id: event.target.value || null })
          }
        >
          <option value="">{t("없음")}</option>
          {projects.map((project) => (
            <option key={project.id} value={project.id}>{project.name}</option>
          ))}
        </select>
      </label>
      <label htmlFor={`${idPrefix}-priority`}>
        {t("우선순위")}
        <select
          id={`${idPrefix}-priority`}
          value={values.priority ?? 0}
          onChange={(event) => onChange({ ...values, priority: Number(event.target.value) })}
        >
          <option value="0">{t("없음")}</option>
          <option value="1">{t("낮음")}</option>
          <option value="2">{t("보통")}</option>
          <option value="3">{t("높음")}</option>
          <option value="4">{t("긴급")}</option>
        </select>
      </label>
      {showDateControl && !values.scheduled_date ? (
        <div className="form-schedule-date wide">
          <span>{t("일정")}</span>
          <button
            type="button"
            className="text-button"
            onClick={() => onChange({
              ...values,
              scheduled_date: defaultScheduleDate ?? "",
              start_time: values.start_time ?? "09:00",
              end_time: values.end_time ?? "09:30",
              end_day_offset: values.end_day_offset ?? 0,
              schedule_input_mode: values.schedule_input_mode ?? "end_time",
              duration_minutes: values.duration_minutes ?? 30,
            })}
          >
            {t("일정 추가")}
          </button>
        </div>
      ) : null}
      {values.scheduled_date ? (
        <>
          {showDateControl ? (
            <div className="form-schedule-date wide">
              <span>{t("날짜")}</span>
              <ScheduleDateControl
                compact
                value={values.scheduled_date}
                min={scheduleDateMin}
                max={scheduleDateMax}
                onChange={(scheduledDate) =>
                  onChange({ ...values, scheduled_date: scheduledDate })
                }
              />
              <button
                type="button"
                className="text-button"
                onClick={() => onChange({
                  ...values,
                  scheduled_date: null,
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
                })}
              >
                {t("일정 없음")}
              </button>
            </div>
          ) : null}
          <div className="form-time-range wide">
            <ScheduleOptionsFields
              idPrefix={`${idPrefix}-schedule-options`}
              value={scheduleOptions}
              scheduledDate={values.scheduled_date}
              startTime={startTime}
              endTime={endTime}
              errors={scheduleErrors}
              startTimeControl={(
                <label
                  className="schedule-options-field"
                  htmlFor={`${idPrefix}-schedule-start`}
                >
                  <span>{t("시작 시각")}</span>
                  <input
                    id={`${idPrefix}-schedule-start`}
                    className="schedule-options-input"
                    type="time"
                    value={startTime}
                    onChange={(event) =>
                      updateStartTime(event.currentTarget.value)
                    }
                  />
                </label>
              )}
              endTimeControl={(
                <label
                  className="schedule-options-field"
                  htmlFor={`${idPrefix}-schedule-end`}
                >
                  <span>
                    {t("종료 시각")}
                    {scheduleOptions.end_day_offset === 1 ? (
                      <small className="schedule-next-day-hint">
                        {t("다음 날")}
                      </small>
                    ) : null}
                  </span>
                  <input
                    id={`${idPrefix}-schedule-end`}
                    className="schedule-options-input"
                    type="time"
                    value={endTime}
                    onChange={(event) =>
                      updateTimes(startTime, event.currentTarget.value)
                    }
                  />
                </label>
              )}
              onChange={(nextOptions) => onChange({
                ...values,
                ...scheduleOptionsPatchForModeTransition(
                  scheduleOptions.schedule_input_mode,
                  nextOptions,
                  startTime,
                  values.estimate_minutes,
                ),
              })}
            />
          </div>
        </>
      ) : null}
      <label className="wide" htmlFor={`${idPrefix}-notes`}>
        {t("메모")}
        <textarea
          id={`${idPrefix}-notes`}
          rows={2}
          maxLength={TEXT_LIMITS.taskNotes}
          value={values.notes ?? ""}
          onChange={(event) => onChange({ ...values, notes: event.target.value })}
        />
      </label>
    </div>
  );
}

export function NewTaskForm({
  projects,
  today,
  openedAtMs,
  timeZone,
  busy,
  onCreate,
  onCreated,
  initialProjectId = null,
  projectLocked = false,
  scheduleDateMin,
  scheduleDateMax,
}: {
  projects: Project[];
  today: string;
  openedAtMs: number;
  timeZone: string;
  busy: boolean;
  onCreate(task: TaskInput, idempotencyKey: string): Promise<boolean>;
  onCreated?(): void;
  initialProjectId?: string | null;
  projectLocked?: boolean;
  scheduleDateMin?: string;
  scheduleDateMax?: string;
}) {
  const emptyTask = useCallback(
    (): TaskInput => {
      const openedLocal = dateTimeLocalValue(
        new Date(openedAtMs).toISOString(),
        timeZone,
      );
      const suggestedLocal = dateTimeLocalValue(
        new Date(openedAtMs + 60_000).toISOString(),
        timeZone,
      );
      const suggestedStartTime = suggestedLocal.slice(11, 16);
      const defaultDuration = 30;
      const timing = resolveScheduleTiming({
        mode: "duration",
        startTime: suggestedStartTime,
        durationMinutes: defaultDuration,
      });
      const startTime = timing.valid
        ? timing.value.startTime
        : suggestedStartTime;
      const endTime = timing.valid ? timing.value.endTime : "00:30";
      const endDayOffset = timing.valid ? timing.value.endDayOffset : 0;
      const clickedDate = openedLocal.slice(0, 10);
      const suggestedDate = suggestedLocal.slice(0, 10);
      let scheduledDate =
        today === clickedDate && suggestedDate ? suggestedDate : today;
      if (scheduleDateMin && scheduledDate < scheduleDateMin) {
        scheduledDate = scheduleDateMin;
      }
      if (scheduleDateMax && scheduledDate > scheduleDateMax) {
        scheduledDate = scheduleDateMax;
      }

      return {
        title: "",
        project_id: initialProjectId,
        notes: "",
        estimate_minutes: defaultDuration,
        priority: 2,
        due_at: null,
        scheduled_date: scheduledDate,
        start_time: startTime,
        end_time: endTime,
        end_day_offset: endDayOffset,
        schedule_input_mode: "end_time",
        duration_minutes: defaultDuration,
        reminder_enabled: false,
        reminder_offset_minutes: 10,
        repeat_frequency: "none",
        repeat_interval: 1,
        repeat_end_type: "never",
        repeat_end_date: null,
        repeat_end_count: null,
      };
    },
    [initialProjectId, openedAtMs, scheduleDateMax, scheduleDateMin, timeZone, today],
  );
  const [values, setValues] = useState<TaskInput>(emptyTask);
  const [createKey, setCreateKey] = useState(newIdempotencyKey);

  useEffect(() => {
    setValues((current) => {
      const pristine = !current.title && !current.notes;
      return pristine
        ? { ...current, scheduled_date: emptyTask().scheduled_date }
        : current;
    });
    setCreateKey(newIdempotencyKey());
  }, [emptyTask]);

  const headingDate = values.scheduled_date
    ? formatCivilDate(values.scheduled_date, {
        month: "long",
        day: "numeric",
      })
    : null;
  const plannedMinutes = values.schedule_input_mode === "duration"
    ? values.duration_minutes ?? null
    : plannedMinutesBetween(
        values.start_time,
        values.end_time,
        values.end_day_offset,
      );
  // A task not created yet: every time in it is newly entered.
  const scheduleValidation = validateTaskScheduleInput(values, {
    persisted: null,
  });
  const scheduleFitsBounds = taskScheduleFitsDateBounds(
    values,
    scheduleDateMin,
    scheduleDateMax,
  );

  return (
    <section className="task-composer" aria-labelledby="new-task-heading">
      <h2 id="new-task-heading">
        {headingDate
          ? t("새 할 일을 {date}에 추가", { date: headingDate })
          : t("새 할 일 추가")}
      </h2>
      <ScheduleDateControl
        value={values.scheduled_date ?? today}
        min={scheduleDateMin}
        max={scheduleDateMax}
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
            scheduleValidation.valid
            && scheduleFitsBounds
            && plannedMinutes !== null
            && await onCreate({
              ...scheduleValidation.value,
              title: values.title.trim(),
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
          projectLocked={projectLocked}
          scheduleDateMin={scheduleDateMin}
          scheduleDateMax={scheduleDateMax}
          scheduleErrors={
            scheduleValidation.valid ? undefined : scheduleValidation.errors
          }
          onChange={(nextValues) => {
            setValues(nextValues);
            setCreateKey(newIdempotencyKey());
          }}
        />
        {!scheduleValidation.valid || !scheduleFitsBounds ? (
          <p className="error" role="alert">
            {scheduleValidation.valid
              ? t("할 일 일정은 로드맵 단계 기간 안에 있어야 합니다.")
              : t(Object.values(scheduleValidation.errors)[0] ?? "")}
          </p>
        ) : null}
        <button
          className="primary-button"
          disabled={
            busy
            || !values.title.trim()
            || plannedMinutes === null
            || !scheduleValidation.valid
            || !scheduleFitsBounds
          }
        >
          {t("할 일 추가")}
        </button>
      </form>
    </section>
  );
}

export function TaskFiltersForm({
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
      aria-label={t("할 일 검색 및 필터")}
      onSubmit={(event) => {
        event.preventDefault();
        void onApply(draft);
      }}
    >
      <div className="find-search-control">
        <img src="/assets/figma/nav-search.svg" alt="" />
        <label className="visually-hidden" htmlFor="find-query">
          {t("할 일 검색")}
        </label>
        <input
          id="find-query"
          type="search"
          placeholder={t("제목이나 메모로 검색")}
          autoComplete="off"
          value={draft.q}
          onChange={(event) => setDraft({ ...draft, q: event.target.value })}
        />
        {draft.q ? (
          <button
            type="button"
            className="find-search-clear"
            aria-label={t("검색어 지우기")}
            onClick={() => setDraft({ ...draft, q: "" })}
          >
            ×
          </button>
        ) : null}
      </div>
      <div className="find-filter-row">
        <label>
          <span>{t("프로젝트")}</span>
          <select
            value={draft.projectId}
            onChange={(event) => setDraft({ ...draft, projectId: event.target.value })}
          >
            <option value="">{t("전체")}</option>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>{project.name}</option>
            ))}
          </select>
        </label>
        <label>
          <span>{t("상태")}</span>
          <select
            value={draft.completion}
            onChange={(event) =>
              setDraft({ ...draft, completion: event.target.value as CompletionFilter })
            }
          >
            <option value="all">{t("전체")}</option>
            <option value="open">{t("미완료")}</option>
            <option value="done">{t("완료")}</option>
          </select>
        </label>
        <label>
          <span>{t("우선순위")}</span>
          <select
            value={draft.priority}
            onChange={(event) => setDraft({ ...draft, priority: event.target.value })}
          >
            <option value="">{t("전체")}</option>
            <option value="0">{t("없음")}</option>
            <option value="1">{t("낮음")}</option>
            <option value="2">{t("보통")}</option>
            <option value="3">{t("높음")}</option>
            <option value="4">{t("긴급")}</option>
          </select>
        </label>
        <div className="find-today-field">
          <span>{t("날짜")}</span>
          <button
            type="button"
            className="find-today-toggle"
            aria-label={t("오늘 일정만")}
            aria-pressed={draft.today}
            onClick={() => setDraft({ ...draft, today: !draft.today })}
          >
            <span className="find-today-calendar" aria-hidden="true" />
            <strong>{t("오늘")}</strong>
            <span className="find-today-switch" aria-hidden="true">
              <i />
            </span>
          </button>
        </div>
        <div className="button-row">
          <button className="find-submit" disabled={busy}>
            {busy ? t("검색 중…") : t("검색")}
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
            {t("초기화")}
          </button>
        </div>
      </div>
    </form>
  );
}

interface TaskListProps {
  title?: string;
  tasks: Task[];
  roadmapContent?: ReactNode;
  hasRoadmapContent?: boolean;
  /** Replaces the "no tasks" message when the list is empty. */
  emptyContent?: ReactNode;
  projects: Project[];
  timezone: string;
  compact: boolean;
  currentTimer: Timer | null;
  selectedTaskIds: ReadonlySet<string>;
  busy: boolean;
  /**
   * Keeps the header's selection actions off beyond `busy`, while a
   * move-to-today batch reads refused tasks again. Rows stay usable.
   */
  selectionBusy?: boolean;
  pendingTaskIds: ReadonlySet<string>;
  onSelect(task: Task): void;
  onEdit(task: Task): void;
  onDelete(task: Task): Promise<void>;
  onDeleteSelected(): Promise<void>;
  /** Selected tasks a move to today would send; no button when 0. */
  selectedMoveCount?: number;
  onMoveSelectedToToday?(): Promise<void>;
  onComplete(task: Task, completed: boolean): Promise<void>;
  onStart(task: Task): Promise<void>;
}

export function TaskList(props: TaskListProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [swipeOpenTaskId, setSwipeOpenTaskId] = useState<string | null>(null);
  // Rows are memoized, so they receive stable callbacks that read the latest
  // props instead of closures recreated on every App render.
  const latestProps = useRef(props);
  latestProps.current = props;
  const selectRow = useCallback((task: Task) => {
    setSwipeOpenTaskId(null);
    latestProps.current.onSelect(task);
  }, []);
  const editRow = useCallback(
    (task: Task) => latestProps.current.onEdit(task),
    [],
  );
  const deleteRow = useCallback(
    (task: Task) => latestProps.current.onDelete(task),
    [],
  );
  const completeRow = useCallback(
    (task: Task, completed: boolean) =>
      latestProps.current.onComplete(task, completed),
    [],
  );
  const startRow = useCallback(
    (task: Task) => latestProps.current.onStart(task),
    [],
  );
  const openSwipe = useCallback((taskId: string) => {
    setSwipeOpenTaskId(taskId);
  }, []);
  const closeSwipe = useCallback((taskId: string) => {
    setSwipeOpenTaskId((current) => current === taskId ? null : current);
  }, []);
  const projectById = useMemo(
    () => new Map(props.projects.map((project) => [project.id, project])),
    [props.projects],
  );
  const renderRow = (task: Task, overdue: boolean) => (
    <TaskRow
      key={task.id}
      task={task}
      overdue={overdue}
      project={task.project_id ? projectById.get(task.project_id) : undefined}
      timezone={props.timezone}
      compact={props.compact}
      isTimed={props.currentTimer?.task_id === task.id}
      timerActive={Boolean(props.currentTimer)}
      isSelected={props.selectedTaskIds.has(task.id)}
      taskBusy={props.busy || props.pendingTaskIds.has(task.id)}
      swipeOpen={swipeOpenTaskId === task.id}
      onSelect={selectRow}
      onEdit={editRow}
      onDelete={deleteRow}
      onComplete={completeRow}
      onStart={startRow}
      onSwipeOpen={openSwipe}
      onSwipeClose={closeSwipe}
    />
  );
  const openCount = props.tasks.filter((task) => !task.completed_at).length;
  const completedCount = props.tasks.length - openCount;
  const estimatedMinutes = props.tasks.reduce(
    (sum, task) => sum + (task.completed_at ? 0 : plannedTaskMinutes(task)),
    0,
  );
  const completionRatio = props.tasks.length
    ? Math.round((completedCount / props.tasks.length) * 100)
    : 0;
  const overdueTasks = props.tasks.filter((task) =>
    isTaskScheduleOverdue(task, props.timezone, nowMs)
  );
  const overdueTaskIds = new Set(overdueTasks.map((task) => task.id));
  const otherTasks = props.tasks.filter((task) => !overdueTaskIds.has(task.id));
  const deadlineScheduleKey = props.tasks.map((task) => [
    task.id,
    task.completed_at ?? "",
    task.schedule_input_mode ?? "",
    task.scheduled_date ?? "",
    task.end_time ?? "",
    task.end_day_offset,
  ].join(":")).join("|");

  useEffect(() => {
    let timeoutId: number | undefined;

    const refreshDeadlineState = () => {
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
      const snapshot = Date.now();
      setNowMs(snapshot);
      const nextDeadline = props.tasks.reduce((soonest, task) => {
        if (task.completed_at) return soonest;
        const deadline = taskScheduleEndMs(task, props.timezone);
        if (deadline === null || deadline <= snapshot) return soonest;
        return Math.min(soonest, deadline);
      }, Number.POSITIVE_INFINITY);

      if (Number.isFinite(nextDeadline)) {
        timeoutId = window.setTimeout(
          refreshDeadlineState,
          Math.min(nextDeadline - snapshot + 50, 2_147_483_647),
        );
      }
    };

    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") refreshDeadlineState();
    };

    refreshDeadlineState();
    window.addEventListener("focus", refreshDeadlineState);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
      window.removeEventListener("focus", refreshDeadlineState);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [deadlineScheduleKey, props.timezone]);
  useEffect(() => {
    if (swipeOpenTaskId === null) return;
    if (
      !props.compact
      || !props.tasks.some((task) => task.id === swipeOpenTaskId)
    ) {
      setSwipeOpenTaskId(null);
    }
  }, [props.compact, props.tasks, swipeOpenTaskId]);

  return (
    <section className="today-list" aria-labelledby="tasks-title">
      <div className="list-heading">
        <div>
          <h2 id="tasks-title">{props.title ?? t("할 일")}</h2>
          <p>
            {t("{count}개 남음 · 예상 {minutes}분", {
              count: formatNumber(openCount),
              minutes: formatNumber(estimatedMinutes),
            })}
          </p>
        </div>
        <div
          className={[
            "list-heading-action",
            props.compact && props.selectedTaskIds.size > 0
              ? "has-selection"
              : "",
          ].filter(Boolean).join(" ")}
        >
          <div
            className="list-progress"
            aria-hidden={
              props.compact && props.selectedTaskIds.size > 0
                ? true
                : undefined
            }
            aria-label={
              props.compact && props.selectedTaskIds.size > 0
                ? undefined
                : t("전체 {total}개 중 {completed}개 완료", {
                    total: formatNumber(props.tasks.length),
                    completed: formatNumber(completedCount),
                  })
            }
          >
            <span>
              {props.tasks.length
                ? t("{completed}/{total} 완료", {
                    completed: formatNumber(completedCount),
                    total: formatNumber(props.tasks.length),
                  })
                : t("계획 없음")}
            </span>
            <span className="list-progress-track" aria-hidden="true">
              <span style={{ width: `${completionRatio}%` }} />
            </span>
          </div>
          {/* The count badges come from data-count rather than text. As
              text the count would become part of the visible label
              ("Delete 2"), which the accessible name does not contain, and
              speech input matches what is shown against that name. */}
          {props.compact
          && props.selectedTaskIds.size > 0
          && props.selectedMoveCount
          && props.onMoveSelectedToToday ? (
            <button
              type="button"
              className="list-selection-move"
              aria-label={t("선택한 할 일 {count}개를 오늘로 옮기기", {
                count: formatNumber(props.selectedMoveCount),
              })}
              data-count={formatNumber(props.selectedMoveCount)}
              disabled={props.busy || props.selectionBusy}
              onClick={() => void props.onMoveSelectedToToday?.()}
            >
              <span>{t("오늘로")}</span>
            </button>
          ) : null}
          {props.compact && props.selectedTaskIds.size > 0 ? (
            <button
              type="button"
              className="list-selection-delete"
              aria-label={t("선택한 할 일 {count}개 삭제", {
                count: formatNumber(props.selectedTaskIds.size),
              })}
              data-count={formatNumber(props.selectedTaskIds.size)}
              disabled={props.busy || props.selectionBusy}
              onClick={() => void props.onDeleteSelected()}
            >
              <TrashIcon />
              <span>{t("삭제")}</span>
            </button>
          ) : null}
        </div>
      </div>
      {props.tasks.length === 0 && !props.hasRoadmapContent ? (
        props.emptyContent ?? (
          <div className="empty-state">
            <span aria-hidden="true">✓</span>
            <h3>{t("할 일이 없습니다")}</h3>
          </div>
        )
      ) : null}
      {props.tasks.length || props.hasRoadmapContent ? (
        <ul
          className={[
            "quiet-task-list",
            overdueTasks.length ? "has-overdue-tasks" : "",
            props.hasRoadmapContent ? "has-roadmap-content" : "",
          ].filter(Boolean).join(" ")}
        >
          {otherTasks.map((task) => renderRow(task, false))}
          {props.roadmapContent}
          {overdueTasks.length ? (
            <li key="overdue-heading" className="task-list-group-heading">
              <span>{t("지난 할 일")}</span>
              <small>
                {t("{count}개", {
                  count: formatNumber(overdueTasks.length),
                })}
              </small>
            </li>
          ) : null}
          {overdueTasks.map((task) => renderRow(task, true))}
        </ul>
      ) : null}
    </section>
  );
}

export type DayOffset = -1 | 0 | 1;

export function relativeDayName(
  offset: DayOffset,
): string {
  if (offset < 0) return t("어제");
  if (offset > 0) return t("내일");
  return t("오늘");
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
  const dateLabel = formatCivilDate(date, {
    month: "short",
    day: "numeric",
    weekday: "short",
  });
  const count = formatNumber(tasks.length);
  return (
    <button
      type="button"
      className={`day-switch-button day-switch-${direction}`}
      onClick={() => onSelect(offset)}
    >
      <span className="day-switch-chevron" aria-hidden="true" />
      {/* Narrow screens hide the copy and the count, so the name cannot be
          read from them. It repeats what they show instead of replacing it,
          which keeps the visible words inside the accessible name. */}
      <span className="visually-hidden">
        {[
          t("{day} 계획 보기", { day: name }),
          dateLabel,
          t("할 일 {count}개", { count }),
        ].join(", ")}
      </span>
      <span className="day-switch-copy" aria-hidden="true">
        <small>{name}</small>
        <strong>{dateLabel}</strong>
      </span>
      <span className="day-switch-count" aria-hidden="true">{count}</span>
    </button>
  );
}

export function DayPlanner({
  dayOffset,
  dates,
  plans,
  taskListProps,
  roadmapContent,
  hasRoadmapContent = false,
  notice,
  onDayChange,
}: {
  dayOffset: DayOffset;
  dates: Record<DayOffset, string>;
  plans: Record<string, Task[]>;
  taskListProps: Omit<TaskListProps, "title" | "tasks">;
  roadmapContent?: ReactNode;
  hasRoadmapContent?: boolean;
  /** Shown between the day switcher and the list, such as yesterday's notice. */
  notice?: ReactNode;
  onDayChange(offset: DayOffset): void;
}) {
  const dragStart = useRef<{ x: number; y: number } | null>(null);
  const suppressClick = useRef(false);
  const sectionRef = useRef<HTMLElement>(null);
  const currentTasks = plans[dates[dayOffset]] ?? [];
  const previousOffset = dayOffset > -1
    ? (dayOffset - 1) as DayOffset
    : null;
  const nextOffset = dayOffset < 1
    ? (dayOffset + 1) as DayOffset
    : null;

  // Pointer moves fire many times per frame on touch screens. Write the offset
  // straight to the element so a swipe does not re-render the task list.
  function showDrag(offset: number | null) {
    const section = sectionRef.current;
    if (!section) return;
    section.classList.toggle("is-dragging", offset !== null);
    section.style.setProperty("--day-drag-x", `${offset ?? 0}px`);
  }

  function finishDrag(event: ReactPointerEvent<HTMLElement>) {
    const start = dragStart.current;
    if (!start) return;
    const distance = event.clientX - start.x;
    suppressClick.current = Math.abs(distance) > 8;
    dragStart.current = null;
    showDrag(null);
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
      ref={sectionRef}
      className="day-planner"
      aria-label={t("{day} 계획", { day: relativeDayName(dayOffset) })}
      aria-roledescription={t("날짜 계획 캐러셀")}
      aria-describedby="day-planner-help"
      tabIndex={0}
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
          showDrag(null);
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
          }
          return;
        }
        if (Math.abs(x) <= 6) return;
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.setPointerCapture(event.pointerId);
        }
        showDrag(Math.max(-140, Math.min(140, x)));
      }}
      onPointerUp={finishDrag}
      onPointerCancel={(event) => {
        dragStart.current = null;
        showDrag(null);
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
        {t(
          "좌우로 드래그하거나, 캐러셀 자체에 초점을 맞춘 뒤 왼쪽·오른쪽 방향키로 어제와 내일 계획을 볼 수 있습니다. Home 키는 오늘로 돌아옵니다.",
        )}
      </span>
      <span className="visually-hidden" aria-live="polite">
        {t("{day} 계획, 업무 {count}개", {
          day: relativeDayName(dayOffset),
          count: formatNumber(currentTasks.length),
        })}
      </span>
      <nav className="day-switcher" aria-label={t("날짜 계획 이동")}>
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
      {notice}
      <div className="day-current-panel">
        <TaskList
          {...taskListProps}
          title={t("{day}의 할 일", { day: relativeDayName(dayOffset) })}
          tasks={currentTasks}
          roadmapContent={roadmapContent}
          hasRoadmapContent={hasRoadmapContent}
        />
      </div>
    </section>
  );
}

/**
 * Today's empty list in an account that holds nothing yet: the three steps in
 * the order the app is used. The words describe the steps rather than assume
 * the reader is new, and there is no close button because the guide leaves by
 * itself once the account has a task, a project or a timer.
 */
export function FirstRunGuide({
  onAddTask,
  onOpenActivity,
}: {
  onAddTask(): void;
  onOpenActivity(): void;
}) {
  return (
    <section className="first-run-guide" aria-labelledby="first-run-guide-title">
      <h3 id="first-run-guide-title">{t("이렇게 시작해 보세요")}</h3>
      <ol>
        <li>
          <strong>{t("할 일 적기")}</strong>
          <p>{t("오늘 할 일을 하나 적어 보세요.")}</p>
          <button
            type="button"
            className="first-run-guide-add"
            onClick={onAddTask}
          >
            {t("할 일 추가")}
          </button>
        </li>
        <li>
          <strong>{t("집중 시작")}</strong>
          <p>
            {t("할 일 옆의 집중을 누르면 계획한 시간만큼 타이머가 돌아갑니다.")}
          </p>
        </li>
        <li>
          {/* The step's name is its action, so the words are not repeated in
              a separate button. */}
          <button
            type="button"
            className="first-run-guide-link"
            onClick={onOpenActivity}
          >
            {t("기록 보기")}
          </button>
          <p>{t("기록에서 하루와 한 주의 집중 시간을 확인합니다.")}</p>
        </li>
      </ol>
    </section>
  );
}

/**
 * Offers to move yesterday's unfinished tasks to today in one press. There is
 * no confirmation because the move only changes plan dates and a failed task
 * stays where it was.
 */
export function YesterdayMoveNotice({
  count,
  busy,
  onMove,
  onDismiss,
}: {
  count: number;
  busy: boolean;
  onMove(): Promise<void>;
  onDismiss(): void;
}) {
  return (
    <section
      className="yesterday-notice"
      aria-labelledby="yesterday-notice-title"
    >
      <p id="yesterday-notice-title">
        {t("어제 끝내지 못한 할 일 {count}개", {
          count: formatNumber(count),
        })}
      </p>
      <div className="yesterday-notice-actions">
        <button
          type="button"
          className="yesterday-notice-move"
          disabled={busy}
          onClick={() => void onMove()}
        >
          {t("오늘로 옮기기")}
        </button>
        <button
          type="button"
          className="text-button"
          disabled={busy}
          aria-label={t("어제 할 일 안내 닫기")}
          onClick={onDismiss}
        >
          {t("닫기")}
        </button>
      </div>
    </section>
  );
}

const TASK_SWIPE_REVEAL_PX = 112;
const TASK_SWIPE_OPEN_THRESHOLD_PX = 44;

interface TaskRowProps {
  task: Task;
  overdue: boolean;
  project: Project | undefined;
  timezone: string;
  compact: boolean;
  isTimed: boolean;
  timerActive: boolean;
  isSelected: boolean;
  taskBusy: boolean;
  swipeOpen: boolean;
  onSelect(task: Task): void;
  onEdit(task: Task): void;
  onDelete(task: Task): Promise<void>;
  onComplete(task: Task, completed: boolean): Promise<void>;
  onStart(task: Task): Promise<void>;
  onSwipeOpen(taskId: string): void;
  onSwipeClose(taskId: string): void;
}

// Memoized: only rows whose task or row state changed re-render when the App
// updates busy flags, timer snapshots, or selection elsewhere.
const TaskRow = memo(function TaskRow({
  task,
  overdue,
  project,
  timezone,
  compact,
  isTimed,
  timerActive,
  isSelected,
  taskBusy,
  onSelect,
  onEdit,
  onDelete,
  onComplete,
  onStart,
  swipeOpen,
  onSwipeOpen,
  onSwipeClose,
}: TaskRowProps) {
  const swipeStart = useRef<{
    x: number;
    y: number;
    origin: number;
  } | null>(null);
  const suppressClick = useRef(false);
  const [swipeDragX, setSwipeDragX] = useState<number | null>(null);
  const swipeOffset = swipeDragX
    ?? (compact && swipeOpen ? -TASK_SWIPE_REVEAL_PX : 0);
  const swipeActionsVisible = compact
    && (swipeOpen || (swipeDragX !== null && swipeDragX < 0));
  const swipeActionsId = `task-${task.id}-swipe-actions`;
  const timeRange = task.start_time && task.end_time
    ? `${task.start_time.slice(0, 5)}–${
        task.end_day_offset === 1 ? `${t("다음 날")} ` : ""
      }${task.end_time.slice(0, 5)}`
    : "";
  // The date and the time range are separate elements so a narrow day list
  // can drop the date its own heading already shows and keep the time.
  const scheduleDate = task.scheduled_date
    ? formatCivilDate(task.scheduled_date, { month: "short", day: "numeric" })
    : "";
  const scheduleTime = task.scheduled_date ? timeRange : "";
  const dueLabel = !task.scheduled_date && task.due_at
    ? formatDateTimeInTimeZone(task.due_at, timezone, intlLocale())
    : "";
  const stoppedCountdown = taskCountdownState(task, {
    elapsedSeconds: task.tracked_seconds,
    timeZone: timezone,
  });
  const remainingDuration = formatDuration(stoppedCountdown.remainingSeconds);
  const remainingLabel = t("{duration} 남음", {
    duration: remainingDuration.startsWith("00:")
      ? remainingDuration.slice(3)
      : remainingDuration,
  });
  const durationLabel =
    !isTimed && task.tracked_seconds > 0 && stoppedCountdown.available
      ? remainingLabel
      : t("{minutes}분", {
          minutes: formatNumber(plannedTaskMinutes(task)),
        });

  function clampSwipeOffset(value: number) {
    return Math.max(-TASK_SWIPE_REVEAL_PX, Math.min(8, value));
  }

  function cancelSwipe(event: ReactPointerEvent<HTMLButtonElement>) {
    swipeStart.current = null;
    setSwipeDragX(null);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }

  function finishSwipe(event: ReactPointerEvent<HTMLButtonElement>) {
    const start = swipeStart.current;
    if (!start) return;
    const distanceX = event.clientX - start.x;
    const finalOffset = clampSwipeOffset(start.origin + distanceX);
    suppressClick.current = Math.abs(distanceX) > 8;
    swipeStart.current = null;
    setSwipeDragX(null);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (finalOffset <= -TASK_SWIPE_OPEN_THRESHOLD_PX) {
      onSwipeOpen(task.id);
    } else {
      onSwipeClose(task.id);
    }
  }

  return (
    <li
      className={[
        "quiet-task-row",
        task.completed_at ? "is-completed" : "",
        isSelected ? "is-selected" : "",
        isTimed ? "is-timed" : "",
        overdue ? "is-overdue" : "",
        `priority-${task.priority}`,
      ].filter(Boolean).join(" ")}
      data-task-id={task.id}
      data-swipe-state={
        swipeDragX !== null ? "dragging" : swipeOpen ? "open" : "closed"
      }
      style={{ "--task-swipe-x": `${swipeOffset}px` } as CSSProperties}
    >
      {swipeActionsVisible ? (
        <div
          id={swipeActionsId}
          className="task-swipe-actions"
          aria-hidden={swipeOpen ? undefined : true}
        >
          <button
            type="button"
            className="task-swipe-action task-swipe-edit"
            tabIndex={swipeOpen ? 0 : -1}
            disabled={taskBusy}
            aria-label={t("{title} 편집", { title: task.title })}
            onClick={() => {
              onSwipeClose(task.id);
              onEdit(task);
            }}
          >
            <PencilIcon />
            <span>{t("편집")}</span>
          </button>
          <button
            type="button"
            className="task-swipe-action task-swipe-delete"
            tabIndex={swipeOpen ? 0 : -1}
            disabled={taskBusy || isTimed}
            aria-label={t("{title} 삭제", { title: task.title })}
            onClick={() => {
              onSwipeClose(task.id);
              void onDelete(task);
            }}
          >
            <TrashIcon />
            <span>{t("삭제")}</span>
          </button>
        </div>
      ) : null}
      <div className="task-swipe-surface">
        <label className="task-check">
          <span className="visually-hidden">
            {t(
              task.completed_at ? "{title} 완료 취소" : "{title} 완료",
              { title: task.title },
            )}
          </span>
          <input
            type="checkbox"
            checked={Boolean(task.completed_at)}
            disabled={taskBusy}
            onChange={(event) => void onComplete(task, event.target.checked)}
          />
          <span aria-hidden="true" />
        </label>
        <button
          type="button"
          className="task-row-main"
          aria-pressed={isSelected}
          aria-expanded={compact ? swipeOpen : undefined}
          aria-controls={swipeActionsVisible ? swipeActionsId : undefined}
          onPointerDown={(event) => {
            if (!compact || event.button !== 0 || taskBusy) return;
            swipeStart.current = {
              x: event.clientX,
              y: event.clientY,
              origin: swipeOpen ? -TASK_SWIPE_REVEAL_PX : 0,
            };
            suppressClick.current = false;
          }}
          onPointerMove={(event) => {
            const start = swipeStart.current;
            if (!start) return;
            const distanceX = event.clientX - start.x;
            const distanceY = event.clientY - start.y;
            if (
              Math.abs(distanceY) > Math.abs(distanceX)
              && Math.abs(distanceY) > 9
            ) {
              cancelSwipe(event);
              return;
            }
            if (Math.abs(distanceX) <= 5) return;
            event.preventDefault();
            if (!event.currentTarget.hasPointerCapture(event.pointerId)) {
              event.currentTarget.setPointerCapture(event.pointerId);
            }
            setSwipeDragX(clampSwipeOffset(start.origin + distanceX));
          }}
          onPointerUp={finishSwipe}
          onPointerCancel={cancelSwipe}
          onKeyDown={(event) => {
            if (!compact) return;
            if (event.key === "ArrowLeft") {
              event.preventDefault();
              onSwipeOpen(task.id);
            }
            if (event.key === "ArrowRight" || event.key === "Escape") {
              event.preventDefault();
              onSwipeClose(task.id);
            }
          }}
          onClick={() => {
            if (suppressClick.current) {
              suppressClick.current = false;
              return;
            }
            if (swipeOpen) {
              onSwipeClose(task.id);
              return;
            }
            onSelect(task);
          }}
        >
          <span className="task-copy">
            <span className="task-title-line">
              <strong>{task.title}</strong>
              {isTimed ? (
                <span className="active-task-indicator">
                  <i aria-hidden="true" />
                  {t("집중 중")}
                </span>
              ) : null}
            </span>
            <span className="task-subline">
              <span>{project?.name ?? t("개인")}</span>
              {task.priority > 0 ? (
                <span
                  className={`task-priority priority-${task.priority}`}
                  aria-label={t("중요도 {priority}", {
                    priority: priorityName(task.priority),
                  })}
                  title={t("중요도 {priority}", {
                    priority: priorityName(task.priority),
                  })}
                >
                  <span className="task-priority-meter" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                    <i />
                  </span>
                  <span className="task-priority-label">
                    {priorityName(task.priority)}
                  </span>
                </span>
              ) : null}
              {scheduleDate ? (
                <span
                  className={[
                    "task-schedule",
                    overdue ? "is-overdue" : "",
                    scheduleTime ? "" : "is-date-only",
                  ].filter(Boolean).join(" ")}
                >
                  <span className="task-schedule-date">{scheduleDate}</span>
                  {scheduleTime ? (
                    <span className="task-schedule-time">{scheduleTime}</span>
                  ) : null}
                </span>
              ) : dueLabel ? (
                <span className={overdue ? "task-schedule is-overdue" : "task-schedule"}>
                  {dueLabel}
                </span>
              ) : null}
            </span>
          </span>
          <span className="task-duration">
            <span>{durationLabel}</span>
            {task.tracked_seconds > 0 ? (
              <small>
                {t("{duration} 기록", {
                  duration: formatDuration(task.tracked_seconds),
                })}
              </small>
            ) : null}
          </span>
          {/* The row is named by what it shows (title, project, priority,
              time, length), so a label can never drift from the visible
              text. Only what is not on screen is added here. */}
          <span className="visually-hidden">
            {[
              overdue ? t("종료 시간 지남") : "",
              isSelected ? t("선택 해제") : t("선택"),
              compact ? t("왼쪽으로 밀면 편집과 삭제 작업 표시") : "",
            ].filter(Boolean).map((hint) => `, ${hint}`).join("")}
          </span>
        </button>
        <button
          type="button"
          className="task-focus-action"
          aria-label={t("{title} 집중 시작", { title: task.title })}
          disabled={taskBusy || timerActive || Boolean(task.completed_at)}
          onClick={() => void onStart(task)}
        >
          <span className="task-focus-icon" aria-hidden="true" />
          <span>{isTimed ? t("진행 중") : t("집중")}</span>
        </button>
      </div>
    </li>
  );
});

export function TrashIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24">
      <path d="M4 7h16M9 7V4h6v3m-8 0 1 13h8l1-13M10 11v5m4-5v5" />
    </svg>
  );
}

function PencilIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24">
      <path d="m4.75 15.75-.75 4.25 4.25-.75L18.5 9 15 5.5zM13.75 6.75l3.5 3.5" />
    </svg>
  );
}

function QuickPropertyIcon({
  kind,
}: {
  kind: "schedule" | "classification" | "reminder" | "repeat";
}) {
  if (kind === "schedule") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <path d="M7 3v3m10-3v3M4 9h16M5 5h14v15H5zM8 13h3m2 0h3" />
      </svg>
    );
  }
  if (kind === "classification") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <path d="M4 6h6l2 2h8v11H4z" />
      </svg>
    );
  }
  if (kind === "reminder") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <path d="M6 17h12l-2-3V9a4 4 0 0 0-8 0v5zm4 3h4" />
      </svg>
    );
  }
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24">
      <path d="M17 7h3V4m0 3-3-3a7 7 0 0 0-11 2M7 17H4v3m0-3 3 3a7 7 0 0 0 11-2" />
    </svg>
  );
}

export function TaskSelectionBar({
  count,
  busy,
  movingToToday = false,
  onClear,
  moveCount = 0,
  onMoveToToday,
  onDelete,
}: {
  count: number;
  busy: boolean;
  /**
   * A move-to-today batch is running. It outlives the writes it sends,
   * because a refused move reads the task again afterwards.
   */
  movingToToday?: boolean;
  onClear(): void;
  /** Selected tasks a move to today would send; no button when 0. */
  moveCount?: number;
  onMoveToToday?(): Promise<void>;
  onDelete(): Promise<void>;
}) {
  if (count === 0) return null;
  return (
    <div
      className="task-selection-bar"
      role="region"
      aria-label={t("선택한 할 일 {count}개 작업", {
        count: formatNumber(count),
      })}
    >
      <span className="task-selection-summary">
        <span aria-hidden="true">{formatNumber(count)}</span>
        <strong>{t("할 일")}</strong>
      </span>
      <div>
        <button type="button" className="text-button" onClick={onClear}>
          {t("닫기")}
        </button>
        {moveCount > 0 && onMoveToToday ? (
          <button
            type="button"
            className="selection-move-button"
            disabled={busy || movingToToday}
            aria-label={t("선택한 할 일 {count}개를 오늘로 옮기기", {
              count: formatNumber(moveCount),
            })}
            onClick={() => void onMoveToToday()}
          >
            {t("오늘로 옮기기")}
          </button>
        ) : null}
        <button
          type="button"
          className="selection-delete-button"
          disabled={busy || movingToToday}
          aria-label={t("선택한 할 일 {count}개 삭제", {
            count: formatNumber(count),
          })}
          onClick={() => void onDelete()}
        >
          <TrashIcon />
          {t("삭제")}
        </button>
      </div>
    </div>
  );
}

type QuickEditSection =
  | "schedule"
  | "classification"
  | "reminder"
  | "repeat";

type MobileQuickEditState =
  | "collapsed"
  | "opening"
  | "open"
  | "closing";

const MOBILE_QUICK_EDIT_CLOSE_FALLBACK_MS = 280;

export function QuickEditPanel({
  task,
  selectedCount,
  projects,
  currentTimer,
  busy,
  movingToToday = false,
  onClose,
  onDeleteSelected,
  moveToTodayCount = 0,
  onMoveSelectedToToday,
  draftSync,
  defaultScheduleDate,
  scheduleDateMin,
  scheduleDateMax,
  timeZone,
  compact,
  compactOpen,
}: {
  task: Task | null;
  selectedCount: number;
  projects: Project[];
  currentTimer: Timer | null;
  busy: boolean;
  /**
   * A move-to-today batch is running. It outlives the writes it sends,
   * because a refused move reads the task again afterwards.
   */
  movingToToday?: boolean;
  onClose(): void;
  onDeleteSelected(): Promise<void>;
  /**
   * Selected tasks a move to today would send. The button lives only in the
   * multi-selection view: a single task is edited in the form instead, where
   * a move could overwrite an unsaved draft.
   */
  moveToTodayCount?: number;
  onMoveSelectedToToday?(): Promise<void>;
  draftSync: UseTaskDraftSyncResult;
  defaultScheduleDate: string;
  scheduleDateMin?: string;
  scheduleDateMax?: string;
  timeZone: string;
  compact: boolean;
  compactOpen: boolean;
}) {
  const onCloseRef = useRef(onClose);
  const panelRef = useRef<HTMLElement>(null);
  const panelHeadingRef = useRef<HTMLHeadingElement>(null);
  const mobileLayerRef = useRef<HTMLDivElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const mobileCloseTimerRef = useRef<number | null>(null);
  const [activeSection, setActiveSection] =
    useState<QuickEditSection>("schedule");
  const [mobileSheetState, setMobileSheetState] =
    useState<MobileQuickEditState>(() =>
      compact && compactOpen && task ? "opening" : "collapsed"
    );
  const mobileExpanded = mobileSheetState !== "collapsed";

  function cancelMobileCloseTimer() {
    if (mobileCloseTimerRef.current === null) return;
    window.clearTimeout(mobileCloseTimerRef.current);
    mobileCloseTimerRef.current = null;
  }

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  useEffect(() => {
    setActiveSection("schedule");
    cancelMobileCloseTimer();
    setMobileSheetState(
      compact && compactOpen && task ? "opening" : "collapsed",
    );
  }, [compact, compactOpen, task?.id]);
  useEffect(() => {
    if (selectedCount === 1 && compact && compactOpen) return;
    cancelMobileCloseTimer();
    setMobileSheetState("collapsed");
  }, [compact, compactOpen, selectedCount]);
  useEffect(() => () => {
    cancelMobileCloseTimer();
  }, []);
  useEffect(() => {
    if (!compact || !mobileExpanded) return;
    const scrollX = window.scrollX;
    const scrollY = window.scrollY;
    const body = document.body;
    const root = document.documentElement;
    const previousBodyStyles = {
      left: body.style.left,
      overflow: body.style.overflow,
      position: body.style.position,
      right: body.style.right,
      top: body.style.top,
      width: body.style.width,
    };
    const previousRootOverflow = root.style.overflow;

    root.style.overflow = "hidden";
    body.style.position = "fixed";
    body.style.top = `-${scrollY}px`;
    body.style.right = "0";
    body.style.left = `-${scrollX}px`;
    body.style.width = "100%";
    body.style.overflow = "hidden";

    return () => {
      root.style.overflow = previousRootOverflow;
      body.style.position = previousBodyStyles.position;
      body.style.top = previousBodyStyles.top;
      body.style.right = previousBodyStyles.right;
      body.style.left = previousBodyStyles.left;
      body.style.width = previousBodyStyles.width;
      body.style.overflow = previousBodyStyles.overflow;
      const previousScrollBehavior = root.style.scrollBehavior;
      root.style.scrollBehavior = "auto";
      window.scrollTo(scrollX, scrollY);
      root.style.scrollBehavior = previousScrollBehavior;
    };
  }, [compact, mobileExpanded]);
  useEffect(() => {
    if (!compact || !mobileExpanded) return;
    const layer = mobileLayerRef.current;
    if (!layer) return;
    const backgroundElements = Array.from(document.body.children)
      .filter((element): element is HTMLElement => (
        element instanceof HTMLElement && element !== layer
      ))
      .map((element) => ({
        element,
        ariaHidden: element.getAttribute("aria-hidden"),
        inert: element.hasAttribute("inert"),
      }));

    backgroundElements.forEach(({ element }) => {
      element.setAttribute("aria-hidden", "true");
      element.setAttribute("inert", "");
    });

    return () => {
      backgroundElements.forEach(({ element, ariaHidden, inert }) => {
        if (ariaHidden === null) {
          element.removeAttribute("aria-hidden");
        } else {
          element.setAttribute("aria-hidden", ariaHidden);
        }
        if (!inert) element.removeAttribute("inert");
      });
    };
  }, [compact, mobileExpanded]);
  useEffect(() => {
    if (!compact || !mobileExpanded) return;
    const layer = mobileLayerRef.current;
    if (!layer) return;
    const viewport = window.visualViewport;

    const syncViewport = () => {
      layer.style.setProperty(
        "--quick-edit-viewport-top",
        `${viewport?.offsetTop ?? 0}px`,
      );
      layer.style.setProperty(
        "--quick-edit-viewport-height",
        `${viewport?.height ?? window.innerHeight}px`,
      );
    };

    syncViewport();
    viewport?.addEventListener("resize", syncViewport);
    viewport?.addEventListener("scroll", syncViewport);
    window.addEventListener("resize", syncViewport);
    return () => {
      viewport?.removeEventListener("resize", syncViewport);
      viewport?.removeEventListener("scroll", syncViewport);
      window.removeEventListener("resize", syncViewport);
    };
  }, [compact, mobileExpanded]);
  useEffect(() => {
    if (!compact || mobileSheetState !== "opening" || !task) return;
    const frame = window.requestAnimationFrame(() => {
      panelHeadingRef.current?.focus({ preventScroll: true });
      setMobileSheetState((current) =>
        current === "opening" ? "open" : current
      );
    });
    return () => window.cancelAnimationFrame(frame);
  }, [compact, mobileSheetState, task?.id]);
  useEffect(() => {
    if (task) draftSync.registerTask(task);
  }, [draftSync.registerTask, task]);
  useEffect(() => {
    if (!compact || selectedCount === 0) return;
    restoreFocusRef.current = task
      ? document.querySelector<HTMLElement>(
          [
            `.quiet-task-row[data-task-id="${task.id}"] .task-row-main`,
            `[data-task-id="${task.id}"] [data-task-edit-trigger]`,
          ].join(", "),
        )
      : document.querySelector<HTMLElement>(
          ".quiet-task-row.is-selected .task-row-main",
        );
  }, [compact, selectedCount, task?.id]);
  const draft = useTaskDraft(draftSync, task?.id);
  const editing: TaskInput | null = draft?.values
    ?? (task ? taskToInput(task) : null);
  const dirty = Boolean(draft?.dirtyFields.size);
  const saving = draft?.status === "saving";
  const conflict = draft?.status === "conflict";

  function restoreTaskFocus() {
    const restoreFocus = restoreFocusRef.current;
    if (compact && restoreFocus?.isConnected) {
      window.requestAnimationFrame(() =>
        restoreFocus.focus({ preventScroll: true })
      );
    }
  }

  function completeMobileClose() {
    cancelMobileCloseTimer();
    setMobileSheetState("collapsed");
    if (compact && compactOpen) onCloseRef.current();
    restoreTaskFocus();
  }

  function requestMobileClose() {
    if (
      !compact
      || mobileSheetState === "collapsed"
      || mobileSheetState === "closing"
    ) {
      return;
    }
    cancelMobileCloseTimer();
    if (
      typeof window.matchMedia === "function"
      && window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      completeMobileClose();
      return;
    }
    setMobileSheetState("closing");
    mobileCloseTimerRef.current = window.setTimeout(
      completeMobileClose,
      MOBILE_QUICK_EDIT_CLOSE_FALLBACK_MS,
    );
  }

  function keepMobileFocusWithinLayer(
    event: ReactKeyboardEvent<HTMLDivElement>,
  ) {
    if (event.key !== "Tab") return;
    const layer = event.currentTarget;
    const focusable = Array.from(
      layer.querySelectorAll<HTMLElement>(
        [
          "button:not([disabled]):not([tabindex='-1'])",
          "input:not([disabled]):not([tabindex='-1'])",
          "select:not([disabled]):not([tabindex='-1'])",
          "textarea:not([disabled]):not([tabindex='-1'])",
          "[href]:not([tabindex='-1'])",
          "[tabindex]:not([tabindex='-1'])",
        ].join(","),
      ),
    ).filter((element) => (
      element.getAttribute("aria-hidden") !== "true"
      && element.getClientRects().length > 0
    ));
    const first = focusable[0];
    const last = focusable.at(-1);
    if (!first || !last) {
      event.preventDefault();
      panelHeadingRef.current?.focus({ preventScroll: true });
      return;
    }
    const activeElement = document.activeElement;
    const headingFocused = activeElement === panelHeadingRef.current;
    if (event.shiftKey && (activeElement === first || headingFocused)) {
      event.preventDefault();
      last.focus({ preventScroll: true });
    } else if (!event.shiftKey && (activeElement === last || headingFocused)) {
      event.preventDefault();
      first.focus({ preventScroll: true });
    }
  }

  function clearSelectionAndRestore() {
    onCloseRef.current();
    restoreTaskFocus();
  }

  function finishClose() {
    if (compact && mobileExpanded) {
      requestMobileClose();
      return;
    }
    clearSelectionAndRestore();
  }

  if (compact && !compactOpen && !mobileExpanded) return null;

  if (!task || !editing) {
    return (
      <aside
        className={[
          "quick-panel",
          selectedCount > 1 ? "quick-panel-multi" : "quick-panel-empty",
          compact ? "is-mobile-sheet" : "",
        ].filter(Boolean).join(" ")}
        aria-labelledby="quick-panel-title"
      >
        <div className="quick-panel-heading">
          <div>
            <h2 id="quick-panel-title">{t("빠른 편집")}</h2>
            {selectedCount > 0 ? (
              <p>
                {t("할 일 {count}개", {
                  count: formatNumber(selectedCount),
                })}
              </p>
            ) : null}
          </div>
          <div className="quick-panel-heading-actions">
            <button
              type="button"
              className="icon-button quick-delete-button"
              disabled={busy || movingToToday || selectedCount === 0}
              aria-label={t("선택한 할 일 {count}개 삭제", {
                count: formatNumber(selectedCount),
              })}
              title={t("선택한 할 일 삭제")}
              onClick={() => void onDeleteSelected()}
            >
              <TrashIcon />
            </button>
            {selectedCount > 0 ? (
              <button
                type="button"
                className="icon-button"
                onClick={finishClose}
                aria-label={t("빠른 편집 닫기")}
              >
                ×
              </button>
            ) : null}
          </div>
        </div>
        <div className="quick-panel-placeholder">
          {selectedCount > 1 ? (
            <>
              <strong>
                {t("할 일 {count}개", {
                  count: formatNumber(selectedCount),
                })}
              </strong>
              <p>{t("편집하려면 할 일을 하나만 남겨 주세요.")}</p>
              {moveToTodayCount > 0 && onMoveSelectedToToday ? (
                <button
                  type="button"
                  className="quick-panel-move-button"
                  disabled={busy || movingToToday}
                  aria-label={t("선택한 할 일 {count}개를 오늘로 옮기기", {
                    count: formatNumber(moveToTodayCount),
                  })}
                  onClick={() => void onMoveSelectedToToday()}
                >
                  {t("오늘로 옮기기")}
                </button>
              ) : null}
            </>
          ) : (
            <>
              <div className="panel-empty-orbit" aria-hidden="true"><span>●</span></div>
              <strong>{t("할 일을 선택하세요")}</strong>
            </>
          )}
        </div>
      </aside>
    );
  }

  const currentTask = task;
  const currentEditing = editing;
  const isTimed = currentTimer?.task_id === currentTask.id;
  const roadmapProjectLocked = Boolean(currentTask.roadmap_stage_id);
  const roadmapProjectHelpId = `quick-${currentTask.id}-project-lock`;
  // Compared with the server's copy, so a stored range shorter than the
  // input minimum still saves while the person edits another field.
  const persistedSchedule = draft?.persisted ?? currentTask;
  const scheduleValidation = validateTaskScheduleInput(currentEditing, {
    persisted: persistedSchedule,
  });
  const scheduleFitsBounds = taskScheduleFitsDateBounds(
    currentEditing,
    scheduleDateMin,
    scheduleDateMax,
  );
  const scheduleIsValid = scheduleValidation.valid && scheduleFitsBounds;
  const scheduleOptions: ScheduleOptionsValue = {
    schedule_input_mode: currentEditing.schedule_input_mode ?? "end_time",
    duration_minutes:
      currentEditing.duration_minutes
      ?? plannedMinutesBetween(
        currentEditing.start_time,
        currentEditing.end_time,
        currentEditing.end_day_offset,
      )
      ?? 30,
    end_day_offset:
      currentEditing.end_day_offset
      ?? scheduleEndDayOffset(
        currentEditing.start_time,
        currentEditing.end_time,
      )
      ?? 0,
    reminder_enabled: currentEditing.reminder_enabled ?? false,
    reminder_offset_minutes: currentEditing.reminder_offset_minutes ?? 10,
    repeat_frequency: currentEditing.repeat_frequency ?? "none",
    repeat_interval: currentEditing.repeat_interval ?? 1,
    repeat_end_type: currentEditing.repeat_end_type ?? "never",
    repeat_end_date: currentEditing.repeat_end_date ?? null,
    repeat_end_count: currentEditing.repeat_end_count ?? null,
  };
  const project = projects.find(
    (item) => item.id === currentEditing.project_id,
  );
  const scheduleSummary = currentEditing.scheduled_date
    ? currentEditing.schedule_input_mode === "duration"
      ? t("{start} · {minutes}분", {
          start: currentEditing.start_time?.slice(0, 5) ?? t("시작"),
          minutes: formatNumber(currentEditing.duration_minutes ?? 0),
        })
      : t("{start}–{nextDay}{end}", {
          start: currentEditing.start_time?.slice(0, 5) ?? t("시작"),
          nextDay:
            currentEditing.end_day_offset === 1 ? `${t("다음 날")} ` : "",
          end: currentEditing.end_time?.slice(0, 5)
            ?? t("종료{context}", { context: "" }),
        })
    : t("일정 없음");
  const reminderSummary = currentEditing.reminder_enabled
    ? t("{minutes}분 전", {
        minutes: formatNumber(currentEditing.reminder_offset_minutes ?? 0),
      })
    : t("알림 없음");
  const repeatSummary = {
    none: t("반복 안 함"),
    daily: t("매일"),
    weekly: t("매주"),
    monthly: t("매월"),
    yearly: t("매년"),
  }[currentEditing.repeat_frequency ?? "none"];

  function updateEditing(changes: Partial<TaskInput>) {
    draftSync.updateDraft(currentTask.id, changes);
  }

  function updateQuickStartTime(nextStartTime: string) {
    const timing = scheduleOptions.schedule_input_mode === "duration"
      ? resolveScheduleTiming({
          mode: "duration",
          startTime: nextStartTime,
          durationMinutes: scheduleOptions.duration_minutes,
        })
      : shiftScheduleStartPreservingDuration({
          startTime: currentEditing.start_time,
          endTime: currentEditing.end_time,
          endDayOffset: scheduleOptions.end_day_offset,
          nextStartTime,
        });
    if (!timing.valid) {
      updateEditing({ start_time: nextStartTime });
      return;
    }
    updateEditing({
      start_time: timing.value.startTime,
      end_time: timing.value.endTime,
      end_day_offset: timing.value.endDayOffset,
      duration_minutes: timing.value.durationMinutes,
      estimate_minutes: timing.value.durationMinutes,
    });
  }

  function updateQuickEndTime(nextEndTime: string) {
    const startTime = currentEditing.start_time ?? "09:00";
    const timing = resolveScheduleTiming({
      mode: "end-time",
      startTime,
      endTime: nextEndTime,
    });
    if (!timing.valid) {
      updateEditing({
        end_time: nextEndTime,
        end_day_offset:
          scheduleEndDayOffset(startTime, nextEndTime)
          ?? currentEditing.end_day_offset
          ?? 0,
      });
      return;
    }
    updateEditing({
      end_time: timing.value.endTime,
      end_day_offset: timing.value.endDayOffset,
      duration_minutes: timing.value.durationMinutes,
      estimate_minutes: timing.value.durationMinutes,
    });
  }

  function nextMinuteSchedule() {
    const suggested = dateTimeLocalValue(
      new Date(Date.now() + 60_000).toISOString(),
      timeZone,
    );
    let scheduledDate = suggested.slice(0, 10) || defaultScheduleDate;
    if (scheduleDateMin && scheduledDate < scheduleDateMin) {
      scheduledDate = scheduleDateMin;
    }
    if (scheduleDateMax && scheduledDate > scheduleDateMax) {
      scheduledDate = scheduleDateMax;
    }
    const startTime = suggested.slice(11, 16) || "09:00";
    const timing = resolveScheduleTiming({
      mode: "duration",
      startTime,
      durationMinutes: 30,
    });
    return {
      scheduledDate,
      startTime: timing.valid ? timing.value.startTime : startTime,
      endTime: timing.valid ? timing.value.endTime : "09:30",
      endDayOffset: timing.valid ? timing.value.endDayOffset : 0,
      durationMinutes: timing.valid ? timing.value.durationMinutes : 30,
    };
  }

  async function saveEditing(): Promise<Task | null> {
    if (!currentEditing.title.trim() || !scheduleIsValid) return null;
    if (currentEditing.title !== currentEditing.title.trim()) {
      draftSync.updateDraft(currentTask.id, {
        title: currentEditing.title.trim(),
      });
    }
    return draftSync.flushTaskFully(currentTask.id).catch(() => null);
  }

  const quickEditPanel = (
    <aside
      ref={panelRef}
      className={`quick-panel${compact ? " is-mobile-sheet" : ""}`}
      data-state={compact ? mobileSheetState : undefined}
      role={compact ? "dialog" : undefined}
      aria-modal={compact ? true : undefined}
      aria-labelledby="quick-panel-title"
      tabIndex={compact ? -1 : undefined}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        if (!panelRef.current?.contains(event.target as Node)) return;
        event.preventDefault();
        event.stopPropagation();
        finishClose();
      }}
      onAnimationEnd={(event) => {
        if (
          event.target === event.currentTarget
          && mobileSheetState === "closing"
        ) {
          completeMobileClose();
        }
      }}
      onTransitionEnd={(event) => {
        if (
          event.target === event.currentTarget
          && mobileSheetState === "closing"
        ) {
          completeMobileClose();
        }
      }}
    >
      <div className="quick-panel-heading">
        <div>
          <h2
            ref={panelHeadingRef}
            id="quick-panel-title"
            tabIndex={compact ? -1 : undefined}
          >
            {t("빠른 편집")}
          </h2>
          <p>{t("저장 버튼을 눌러야 서버에 반영됩니다.")}</p>
        </div>
        <div className="quick-panel-heading-actions">
          <button
            type="button"
            className="icon-button quick-delete-button"
            disabled={
              busy || movingToToday || saving || isTimed || selectedCount === 0
            }
            aria-label={t("선택한 할 일 {count}개 삭제", {
              count: formatNumber(selectedCount),
            })}
            title={t("선택한 할 일 삭제")}
            onClick={() => void onDeleteSelected()}
          >
            <TrashIcon />
          </button>
          <button
            type="button"
            className="icon-button"
            onClick={finishClose}
            aria-label={t("빠른 편집 닫기")}
          >
            ×
          </button>
        </div>
      </div>
      <form
        className="quick-edit-form"
        onSubmit={async (event) => {
          event.preventDefault();
          await saveEditing();
        }}
      >
        <span className="visually-hidden" role="status">
          {conflict
            ? t("다른 곳의 변경과 충돌했습니다.")
            : saving
              ? t("변경 사항을 저장하는 중입니다.")
              : dirty
                ? t("저장 버튼을 눌러야 반영되는 변경이 있습니다.")
                : t("저장된 내용과 같습니다.")}
        </span>
        {conflict ? (
          <div className="notice" role="alert">
            <p>{t("다른 기기나 탭에서 같은 할 일이 변경되었습니다.")}</p>
            <div className="button-row">
              <button
                type="button"
                onClick={() =>
                  draftSync.resolveConflict(task.id, "keep-local")
                }
              >
                {t("내 변경 유지")}
              </button>
              <button
                type="button"
                onClick={() =>
                  draftSync.resolveConflict(task.id, "accept-server")
                }
              >
                {t("서버 변경 사용")}
              </button>
            </div>
          </div>
        ) : null}
        {draft?.recoveredFromSafetyStore && !conflict ? (
          <div className="notice recovery-notice" role="status">
            <p>
              {t("이 브라우저에 남아 있던 저장 전 변경을 복구했습니다.")}
            </p>
            <button
              type="button"
              className="text-button"
              onClick={() => draftSync.discardDraft(task.id)}
            >
              {t("복구본 버리기")}
            </button>
          </div>
        ) : null}
        <fieldset
          className="quick-edit-fieldset"
          disabled={saving}
          aria-busy={saving}
          aria-label={t("빠른 편집 입력")}
        >
          <legend className="visually-hidden">{t("빠른 편집 입력")}</legend>
          <div className="quick-edit-fieldset-body">
          <div className="quick-edit-content">
          <label className="quick-title-field" htmlFor={`quick-${task.id}-title`}>
            <span className="visually-hidden">{t("제목")}</span>
            <input
              id={`quick-${task.id}-title`}
              required
              maxLength={TEXT_LIMITS.taskTitle}
              value={editing.title}
              placeholder={t("할 일 제목")}
              onChange={(event) => updateEditing({ title: event.currentTarget.value })}
            />
          </label>
          <div
            className="quick-property-tabs"
            role="group"
            aria-label={t("편집할 속성")}
          >
            <button
              type="button"
              aria-pressed={activeSection === "schedule"}
              title={t("시간 · {summary}", { summary: scheduleSummary })}
              onClick={() => setActiveSection("schedule")}
            >
              <QuickPropertyIcon kind="schedule" />
              <span>
                <strong>{t("시간")}</strong>
                <small>{scheduleSummary}</small>
              </span>
            </button>
            <button
              type="button"
              aria-pressed={activeSection === "classification"}
              title={t("분류 · {summary}", {
                summary: project?.name ?? t("개인"),
              })}
              onClick={() => setActiveSection("classification")}
            >
              <QuickPropertyIcon kind="classification" />
              <span>
                <strong>{t("분류")}</strong>
                <small>{project?.name ?? t("개인")}</small>
              </span>
            </button>
            <button
              type="button"
              aria-pressed={activeSection === "reminder"}
              disabled={!editing.scheduled_date}
              title={
                !editing.scheduled_date
                  ? t("일정을 먼저 추가하세요")
                  : t("알림 · {summary}", { summary: reminderSummary })
              }
              onClick={() => setActiveSection("reminder")}
            >
              <QuickPropertyIcon kind="reminder" />
              <span>
                <strong>{t("알림")}</strong>
                <small>{reminderSummary}</small>
              </span>
            </button>
            <button
              type="button"
              aria-pressed={activeSection === "repeat"}
              disabled={!editing.scheduled_date}
              title={
                !editing.scheduled_date
                  ? t("일정을 먼저 추가하세요")
                  : t("반복 · {summary}", { summary: repeatSummary })
              }
              onClick={() => setActiveSection("repeat")}
            >
              <QuickPropertyIcon kind="repeat" />
              <span>
                <strong>{t("반복")}</strong>
                <small>{repeatSummary}</small>
              </span>
            </button>
          </div>
          <div
            className={`quick-property-panel quick-property-${activeSection}`}
            key={activeSection}
          >
            {activeSection === "schedule" ? (
              editing.scheduled_date ? (
                <>
                  <div className="quick-schedule-date-row">
                    <label htmlFor={`quick-${task.id}-date`}>
                      {t("날짜")}
                      <input
                        id={`quick-${task.id}-date`}
                        type="date"
                        value={editing.scheduled_date}
                        min={scheduleDateMin}
                        max={scheduleDateMax}
                        onChange={(event) =>
                          updateEditing({ scheduled_date: event.currentTarget.value })
                        }
                      />
                    </label>
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => updateEditing({
                        scheduled_date: null,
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
                      })}
                    >
                      {t("일정 없음")}
                    </button>
                  </div>
                  <ScheduleOptionsFields
                    idPrefix={`quick-${task.id}-schedule`}
                    className="schedule-options-compact"
                    compactControls
                    sections={["timing"]}
                    minimumDurationMinutes={minimumDurationMinutesFor(
                      currentEditing,
                      persistedSchedule,
                    )}
                    value={scheduleOptions}
                    scheduledDate={editing.scheduled_date}
                    startTime={editing.start_time ?? "09:00"}
                    endTime={editing.end_time ?? "09:30"}
                    errors={
                      scheduleValidation.valid
                        ? undefined
                        : scheduleValidation.errors
                    }
                    startTimeControl={(
                      <label
                        className="schedule-options-field"
                        htmlFor={`quick-${task.id}-start-time`}
                      >
                        <span>{t("시작 시각")}</span>
                        <input
                          id={`quick-${task.id}-start-time`}
                          className="schedule-options-input"
                          type="time"
                          value={editing.start_time ?? "09:00"}
                          onChange={(event) =>
                            updateQuickStartTime(event.currentTarget.value)
                          }
                        />
                      </label>
                    )}
                    endTimeControl={(
                      <label
                        className="schedule-options-field"
                        htmlFor={`quick-${task.id}-end-time`}
                      >
                        <span>
                          {t("종료 시각")}
                          {scheduleOptions.end_day_offset === 1 ? (
                            <small className="schedule-next-day-hint">
                              {t("다음 날")}
                            </small>
                          ) : null}
                        </span>
                        <input
                          id={`quick-${task.id}-end-time`}
                          className="schedule-options-input"
                          type="time"
                          value={editing.end_time ?? "09:30"}
                          onChange={(event) =>
                            updateQuickEndTime(event.currentTarget.value)
                          }
                        />
                      </label>
                    )}
                    onChange={(nextOptions) => updateEditing(
                      scheduleOptionsPatchForModeTransition(
                        scheduleOptions.schedule_input_mode,
                        nextOptions,
                        editing.start_time ?? "09:00",
                        editing.estimate_minutes,
                      ),
                    )}
                  />
                  {!scheduleFitsBounds ? (
                    <p className="error" role="alert">
                      {t("할 일 일정은 로드맵 단계 기간 안에 있어야 합니다.")}
                    </p>
                  ) : null}
                </>
              ) : (
                <button
                  type="button"
                  className="quick-add-schedule"
                  onClick={() => {
                    const suggested = nextMinuteSchedule();
                    updateEditing({
                      scheduled_date: suggested.scheduledDate,
                      start_time: suggested.startTime,
                      end_time: suggested.endTime,
                      end_day_offset: suggested.endDayOffset,
                      schedule_input_mode: "end_time",
                      duration_minutes: suggested.durationMinutes,
                      estimate_minutes: suggested.durationMinutes,
                    });
                  }}
                >
                  <QuickPropertyIcon kind="schedule" />
                  {t("날짜와 시간을 추가")}
                </button>
              )
            ) : null}
            {activeSection === "classification" ? (
              <div className="quick-classification-fields">
                <label
                  className="quick-classification-notes"
                  htmlFor={`quick-${task.id}-notes`}
                >
                  {t("메모")}
                  <textarea
                    id={`quick-${task.id}-notes`}
                    rows={1}
                    maxLength={TEXT_LIMITS.taskNotes}
                    value={editing.notes ?? ""}
                    placeholder={t("메모 추가")}
                    onChange={(event) =>
                      updateEditing({ notes: event.currentTarget.value })
                    }
                  />
                </label>
                <label htmlFor={`quick-${task.id}-project`}>
                  <span className="quick-field-label">
                    {t("프로젝트")}
                    {roadmapProjectLocked ? (
                      <small>{t("로드맵에서 관리")}</small>
                    ) : null}
                  </span>
                  <select
                    id={`quick-${task.id}-project`}
                    value={editing.project_id ?? ""}
                    disabled={roadmapProjectLocked}
                    aria-describedby={
                      roadmapProjectLocked ? roadmapProjectHelpId : undefined
                    }
                    title={
                      roadmapProjectLocked
                        ? t("로드맵 단계에 연결되어 있어 여기서는 프로젝트를 변경할 수 없습니다.")
                        : undefined
                    }
                    onChange={(event) =>
                      updateEditing({ project_id: event.currentTarget.value || null })
                    }
                  >
                    <option value="">{t("개인")}</option>
                    {projects.map((item) => (
                      <option key={item.id} value={item.id}>{item.name}</option>
                    ))}
                  </select>
                  {roadmapProjectLocked ? (
                    <small id={roadmapProjectHelpId} className="quick-field-note">
                      {t("로드맵 단계에 연결되어 있어 여기서는 프로젝트를 변경할 수 없습니다.")}
                    </small>
                  ) : null}
                </label>
                <label htmlFor={`quick-${task.id}-priority`}>
                  {t("우선순위")}
                  <select
                    id={`quick-${task.id}-priority`}
                    value={editing.priority ?? 0}
                    onChange={(event) =>
                      updateEditing({ priority: Number(event.currentTarget.value) })
                    }
                  >
                    <option value="0">{t("없음")}</option>
                    <option value="1">{t("낮음")}</option>
                    <option value="2">{t("보통")}</option>
                    <option value="3">{t("높음")}</option>
                    <option value="4">{t("긴급")}</option>
                  </select>
                </label>
              </div>
            ) : null}
            {activeSection === "reminder" ? (
              <ScheduleOptionsFields
                idPrefix={`quick-${task.id}-reminder`}
                className="schedule-options-compact"
                compactControls
                sections={["reminder"]}
                value={scheduleOptions}
                scheduledDate={editing.scheduled_date}
                startTime={editing.start_time}
                endTime={editing.end_time}
                defaultReminderExpanded
                errors={
                  scheduleValidation.valid
                    ? undefined
                    : scheduleValidation.errors
                }
                onChange={(nextOptions) => updateEditing(nextOptions)}
              />
            ) : null}
            {activeSection === "repeat" ? (
              <ScheduleOptionsFields
                idPrefix={`quick-${task.id}-repeat`}
                className="schedule-options-compact"
                compactControls
                sections={["recurrence"]}
                value={scheduleOptions}
                scheduledDate={editing.scheduled_date}
                startTime={editing.start_time}
                endTime={editing.end_time}
                defaultRecurrenceExpanded
                errors={
                  scheduleValidation.valid
                    ? undefined
                    : scheduleValidation.errors
                }
                onChange={(nextOptions) => updateEditing(nextOptions)}
              />
            ) : null}
          </div>
          {!scheduleValidation.valid ? (
            <p className="error" role="alert">
              {t(Object.values(scheduleValidation.errors)[0] ?? "")}
            </p>
          ) : null}
          </div>
          <div className="quick-edit-actions">
            <button
              type="submit"
              className="save-button"
              disabled={
                busy
                || conflict
                || !dirty
                || !editing.title.trim()
                || !scheduleIsValid
              }
            >
              {saving ? t("저장 중…") : dirty ? t("변경 저장") : t("저장됨")}
            </button>
          </div>
          </div>
        </fieldset>
      </form>
    </aside>
  );

  if (compact && mobileExpanded && typeof document !== "undefined") {
    return createPortal(
      <div
        ref={mobileLayerRef}
        className="quick-edit-layer"
        data-state={mobileSheetState}
        onKeyDown={(event) => {
          keepMobileFocusWithinLayer(event);
          if (event.defaultPrevented) return;
          if (event.key !== "Escape" || event.defaultPrevented) return;
          event.preventDefault();
          event.stopPropagation();
          requestMobileClose();
        }}
      >
        <button
          type="button"
          className="quick-edit-backdrop"
          aria-label={t("빠른 편집 닫기")}
          tabIndex={-1}
          onClick={requestMobileClose}
        />
        {quickEditPanel}
      </div>,
      document.body,
    );
  }

  return quickEditPanel;
}
