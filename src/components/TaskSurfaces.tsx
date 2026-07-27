import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  newIdempotencyKey,
  type Project,
  type Task,
  type TaskInput,
  type Timer,
} from "../api";
import {
  dayOffsetAfterDrag,
  formatDateTimeInTimeZone,
  formatDuration,
} from "../domain.js";
import {
  ScheduleDateControl,
  ScheduleOptionsFields,
  TimeRangeField,
  type ScheduleOptionsFieldErrors,
  type ScheduleOptionsValue,
} from "../ScheduleFields";
import {
  parseIsoDate,
  plannedMinutesBetween,
  plannedTaskMinutes,
} from "../schedule.js";
import { validateTaskScheduleInput } from "../taskScheduleValidation";
import type { UseTaskDraftSyncResult } from "../useTaskDraftSync";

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
    start_time: task.start_time,
    end_time: task.end_time,
    schedule_input_mode: task.schedule_input_mode,
    duration_minutes: task.duration_minutes,
    reminder_enabled: task.reminder_enabled,
    reminder_offset_minutes: task.reminder_offset_minutes,
    repeat_frequency: task.repeat_frequency,
    repeat_interval: task.repeat_interval,
    repeat_end_type: task.repeat_end_type,
    repeat_end_date: task.repeat_end_date,
    repeat_end_count: task.repeat_end_count,
  };
}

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

interface TaskFormFieldsProps {
  idPrefix: string;
  projects: Project[];
  values: TaskInput;
  showDateControl?: boolean;
  defaultScheduleDate?: string;
  scheduleErrors?: ScheduleOptionsFieldErrors;
  onChange(values: TaskInput): void;
}

function TaskFormFields({
  idPrefix,
  projects,
  values,
  showDateControl = true,
  defaultScheduleDate,
  scheduleErrors,
  onChange,
}: TaskFormFieldsProps) {
  const startTime = values.start_time ?? "09:00";
  const endTime = values.end_time ?? "09:30";
  const scheduleOptions: ScheduleOptionsValue = {
    schedule_input_mode: values.schedule_input_mode ?? "end_time",
    duration_minutes:
      values.duration_minutes
      ?? plannedMinutesBetween(startTime, endTime)
      ?? 30,
    reminder_enabled: values.reminder_enabled ?? false,
    reminder_offset_minutes: values.reminder_offset_minutes ?? 10,
    repeat_frequency: values.repeat_frequency ?? "none",
    repeat_interval: values.repeat_interval ?? 1,
    repeat_end_type: values.repeat_end_type ?? "never",
    repeat_end_date: values.repeat_end_date ?? null,
    repeat_end_count: values.repeat_end_count ?? null,
  };

  function updateTimes(nextStartTime: string, nextEndTime: string) {
    const estimateMinutes = plannedMinutesBetween(nextStartTime, nextEndTime);
    onChange({
      ...values,
      start_time: nextStartTime,
      end_time: nextEndTime,
      estimate_minutes: estimateMinutes ?? values.estimate_minutes,
      schedule_input_mode: "end_time",
      duration_minutes: estimateMinutes ?? values.duration_minutes ?? null,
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
      {showDateControl && !values.scheduled_date ? (
        <div className="form-schedule-date wide">
          <span>일정</span>
          <button
            type="button"
            className="text-button"
            onClick={() => onChange({
              ...values,
              scheduled_date: defaultScheduleDate ?? "",
              start_time: values.start_time ?? "09:00",
              end_time: values.end_time ?? "09:30",
              schedule_input_mode: values.schedule_input_mode ?? "end_time",
              duration_minutes: values.duration_minutes ?? 30,
            })}
          >
            일정 추가
          </button>
        </div>
      ) : null}
      {values.scheduled_date ? (
        <>
          {showDateControl ? (
            <div className="form-schedule-date wide">
              <span>날짜</span>
              <ScheduleDateControl
                compact
                value={values.scheduled_date}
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
                일정 없음
              </button>
            </div>
          ) : null}
          <div className="form-time-range wide">
            {scheduleOptions.schedule_input_mode === "duration" ? (
              <label
                className="schedule-options-field"
                htmlFor={`${idPrefix}-duration-start`}
              >
                시작 시각
                <input
                  id={`${idPrefix}-duration-start`}
                  type="time"
                  value={startTime}
                  onChange={(event) => onChange({
                    ...values,
                    start_time: event.currentTarget.value,
                  })}
                />
              </label>
            ) : null}
            <ScheduleOptionsFields
              idPrefix={`${idPrefix}-schedule-options`}
              value={scheduleOptions}
              scheduledDate={values.scheduled_date}
              startTime={startTime}
              endTime={endTime}
              errors={scheduleErrors}
              endTimeControl={(
                <TimeRangeField
                  idPrefix={`${idPrefix}-time`}
                  startTime={startTime}
                  endTime={endTime}
                  onChange={updateTimes}
                />
              )}
              onChange={(nextOptions) => onChange({
                ...values,
                ...nextOptions,
              })}
            />
          </div>
        </>
      ) : null}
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

export function NewTaskForm({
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
      schedule_input_mode: "end_time",
      duration_minutes: 30,
      reminder_enabled: false,
      reminder_offset_minutes: 10,
      repeat_frequency: "none",
      repeat_interval: 1,
      repeat_end_type: "never",
      repeat_end_date: null,
      repeat_end_count: null,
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
  const plannedMinutes = values.schedule_input_mode === "duration"
    ? values.duration_minutes ?? null
    : plannedMinutesBetween(values.start_time, values.end_time);
  const scheduleValidation = validateTaskScheduleInput(values);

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
            scheduleValidation.valid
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
          scheduleErrors={
            scheduleValidation.valid ? undefined : scheduleValidation.errors
          }
          onChange={(nextValues) => {
            setValues(nextValues);
            setCreateKey(newIdempotencyKey());
          }}
        />
        {!scheduleValidation.valid ? (
          <p className="error" role="alert">
            {Object.values(scheduleValidation.errors)[0]}
          </p>
        ) : null}
        <button
          className="primary-button"
          disabled={
            busy
            || !values.title.trim()
            || plannedMinutes === null
            || !scheduleValidation.valid
          }
        >
          할 일 추가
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
  pendingTaskIds: ReadonlySet<string>;
  onSelect(task: Task): void;
  onComplete(task: Task, completed: boolean): Promise<void>;
  onStart(task: Task): Promise<void>;
}

export function TaskList(props: TaskListProps) {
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

export type DayOffset = -1 | 0 | 1;

export function relativeDayName(
  offset: DayOffset,
): "어제" | "오늘" | "내일" {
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

export function DayPlanner({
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
  pendingTaskIds,
  onSelect,
  onComplete,
  onStart,
}: TaskListProps & { task: Task }) {
  const project = projects.find((item) => item.id === task.project_id);
  const isTimed = currentTimer?.task_id === task.id;
  const isSelected = selectedTaskId === task.id;
  const taskBusy = busy || pendingTaskIds.has(task.id);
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
          disabled={taskBusy}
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
        disabled={taskBusy || Boolean(currentTimer) || Boolean(task.completed_at)}
        onClick={() => void onStart(task)}
      >
        <span className="task-focus-icon" aria-hidden="true" />
        <span>{isTimed ? "진행 중" : "집중"}</span>
      </button>
    </li>
  );
}

export function QuickEditPanel({
  task,
  projects,
  currentTimer,
  busy,
  onClose,
  onDelete,
  onStart,
  draftSync,
  defaultScheduleDate,
  compact,
}: {
  task: Task | null;
  projects: Project[];
  currentTimer: Timer | null;
  busy: boolean;
  onClose(): void;
  onDelete(task: Task): Promise<boolean>;
  onStart(task: Task): Promise<void>;
  draftSync: UseTaskDraftSyncResult;
  defaultScheduleDate: string;
  compact: boolean;
}) {
  const onCloseRef = useRef(onClose);
  const panelRef = useRef<HTMLElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  useEffect(() => {
    if (task) draftSync.registerTask(task);
  }, [draftSync.registerTask, task]);
  useEffect(() => {
    if (!compact || !task) return;
    restoreFocusRef.current = document.querySelector<HTMLElement>(
      `.quiet-task-row[data-task-id="${task.id}"] .task-row-main`,
    );
    closeButtonRef.current?.focus();
  }, [compact, task?.id]);

  const draft = task ? draftSync.draftsById[task.id] : undefined;
  const editing: TaskInput | null = draft?.values
    ?? (task ? taskToInput(task) : null);
  const dirty = Boolean(draft?.dirtyFields.size);
  const saving = draft?.status === "saving";
  const conflict = draft?.status === "conflict";

  function finishClose() {
    const restoreFocus = restoreFocusRef.current;
    onCloseRef.current();
    if (compact && restoreFocus?.isConnected) {
      window.requestAnimationFrame(() => restoreFocus.focus());
    }
  }

  async function requestClose() {
    if (task && dirty) {
      const valid = Boolean(draft?.values.title.trim())
        && Boolean(
          draft && validateTaskScheduleInput(draft.values).valid,
        );
      if (!valid) {
        if (
          !window.confirm(
            "저장할 수 없는 입력이 있습니다. 변경을 버리고 닫을까요?",
          )
        ) {
          return;
        }
        draftSync.discardDraft(task.id);
        finishClose();
        return;
      }
      if (!window.confirm("변경 사항을 모두 저장한 뒤 닫을까요?")) return;
      const saved = await draftSync.flushTaskFully(task.id).catch(() => null);
      if (!saved) {
        if (
          window.confirm(
            "지금 저장하지 못했습니다. 로컬 복구본을 유지하고 닫을까요?",
          )
        ) {
          finishClose();
        }
        return;
      }
    }
    finishClose();
  }

  if (!task || !editing) {
    return (
      <aside className="quick-panel quick-panel-empty" aria-label="선택한 할 일 상세">
        <div className="panel-empty-orbit" aria-hidden="true"><span>●</span></div>
        <h2>할 일을 선택하세요</h2>
      </aside>
    );
  }

  const currentTask = task;
  const currentEditing = editing;
  const isTimed = currentTimer?.task_id === currentTask.id;
  const editingPlannedMinutes = currentEditing.schedule_input_mode === "duration"
    ? currentEditing.duration_minutes ?? null
    : plannedMinutesBetween(
        currentEditing.start_time,
        currentEditing.end_time,
      );
  const scheduleValidation = validateTaskScheduleInput(currentEditing);
  const scheduleIsValid = scheduleValidation.valid;
  async function saveEditing(): Promise<Task | null> {
    if (!currentEditing.title.trim() || !scheduleIsValid) return null;
    if (currentEditing.title !== currentEditing.title.trim()) {
      draftSync.updateDraft(currentTask.id, {
        title: currentEditing.title.trim(),
      });
    }
    return draftSync.flushTask(currentTask.id).catch(() => null);
  }

  return (
    <aside
      ref={panelRef}
      className={`quick-panel${compact ? " is-mobile-sheet" : ""}`}
      aria-labelledby="quick-panel-title"
      role={compact ? "dialog" : undefined}
      tabIndex={compact ? -1 : undefined}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        if (!panelRef.current?.contains(event.target as Node)) return;
        event.preventDefault();
        event.stopPropagation();
        void requestClose();
      }}
    >
      <div className="quick-panel-heading">
        <h2 id="quick-panel-title">빠른 편집</h2>
        <button
          ref={closeButtonRef}
          type="button"
          className="icon-button"
          onClick={() => void requestClose()}
          aria-label="빠른 편집 닫기"
        >
          ×
        </button>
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
            ? "다른 곳의 변경과 충돌했습니다."
            : saving
              ? "변경 사항을 저장하는 중입니다."
              : dirty
                ? "저장할 변경이 있습니다."
                : "모든 변경이 저장되었습니다."}
        </span>
        {conflict ? (
          <div className="notice" role="alert">
            <p>다른 기기나 탭에서 같은 할 일이 변경되었습니다.</p>
            <div className="button-row">
              <button
                type="button"
                onClick={() =>
                  draftSync.resolveConflict(task.id, "keep-local")
                }
              >
                내 변경 다시 저장
              </button>
              <button
                type="button"
                onClick={() =>
                  draftSync.resolveConflict(task.id, "accept-server")
                }
              >
                서버 변경 사용
              </button>
            </div>
          </div>
        ) : null}
        {draft?.recoveredFromSafetyStore ? (
          <div className="notice recovery-notice" role="status">
            <p>이 브라우저에 남아 있던 저장 전 변경을 복구했습니다.</p>
            <button
              type="button"
              className="text-button"
              onClick={() => draftSync.discardDraft(task.id)}
            >
              복구본 버리기
            </button>
          </div>
        ) : null}
        <div
          className="quick-edit-scroll"
        >
          <TaskFormFields
            idPrefix={`quick-${task.id}`}
            projects={projects}
            values={editing}
            defaultScheduleDate={defaultScheduleDate}
            scheduleErrors={
              scheduleValidation.valid ? undefined : scheduleValidation.errors
            }
            onChange={(next) => draftSync.updateDraft(task.id, next)}
          />
          {!scheduleValidation.valid ? (
            <p className="error" role="alert">
              {Object.values(scheduleValidation.errors)[0]}
            </p>
          ) : null}
          <div className="quick-summary">
            <span>예상 집중</span>
            <strong>
              {!editing.scheduled_date
                ? `${editing.estimate_minutes ?? task.estimate_minutes}분`
                : editingPlannedMinutes === null
                  ? "확인 필요"
                  : `${editingPlannedMinutes}분`}
            </strong>
            <small>저장된 집중 시간 {formatDuration(task.tracked_seconds)}</small>
          </div>
        </div>
        <div className="quick-edit-actions">
          <button
            type="submit"
            className="save-button"
            disabled={
              busy
              || saving
              || conflict
              || !editing.title.trim()
              || !scheduleIsValid
            }
          >
            {saving ? "저장 중…" : dirty ? "변경 저장" : "저장됨"}
          </button>
          <button
            type="button"
            className="focus-start-button"
            disabled={
              busy
              || saving
              || conflict
              || Boolean(currentTimer)
              || Boolean(task.completed_at)
              || !editing.title.trim()
              || !scheduleIsValid
            }
            onClick={() => {
              void (async () => {
                const updated = await saveEditing();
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
            disabled={busy || saving || isTimed}
            onClick={() => {
              void (async () => {
                if (!window.confirm(`“${task.title}” 할 일을 삭제할까요?`)) {
                  return;
                }

                // Deletion supersedes a trailing draft save. Cancel it before
                // the DELETE starts so a delayed PATCH cannot recreate stale
                // recovery state or race the server mutation.
                draftSync.removeDraft(task.id);
                const deleted = await onDelete(task);
                if (!deleted) {
                  // The task still exists. Restore the user's unsaved intent
                  // and resume the normal debounced save path.
                  draftSync.registerTask(task);
                  draftSync.updateDraft(task.id, editing);
                }
              })();
            }}
          >
            할 일 삭제
          </button>
        </div>
      </form>
    </aside>
  );
}
