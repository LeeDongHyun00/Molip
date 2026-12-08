import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";

import {
  MIN_SCHEDULE_INPUT_MINUTES,
  changeIsoDatePart,
  composeClockTime,
  formatRecurrenceSummary,
  formatScheduleTimingSummary,
  parseClockTime,
  parseIsoDate,
  plannedMinutesBetween,
  resolveScheduleTiming,
  scheduleEndDayOffset,
  shiftScheduleStartPreservingDuration,
  stepClockTime,
  stepIsoDatePart,
  validateDurationMinutes,
  type ClockPart,
  type ClockPeriod,
  type ClockTimeParts,
  type IsoDatePart,
} from "./schedule.js";
import { useFeatureFlags } from "./featureFlags";
import {
  translate as t,
  useI18n,
} from "./i18n";

interface NumericSpinInputProps {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  padLength?: number;
  unit: string;
  onCommit: (value: number) => void;
  onStep: (amount: number, fromValue: number) => void;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function formatNumericValue(value: number, padLength: number): string {
  return String(value).padStart(padLength, "0");
}

function StepChevron({ direction }: { direction: "up" | "down" }) {
  const points = direction === "up" ? "3 7 8 2 13 7" : "3 3 8 8 13 3";
  return (
    <svg aria-hidden="true" viewBox="0 0 16 10">
      <polyline points={points} />
    </svg>
  );
}

function NumericSpinInput({
  id,
  label,
  value,
  min,
  max,
  padLength = 2,
  unit,
  onCommit,
  onStep,
}: NumericSpinInputProps) {
  const [draft, setDraft] = useState(() =>
    formatNumericValue(value, padLength),
  );
  const dirtyRef = useRef(false);

  useEffect(() => {
    if (!dirtyRef.current) {
      setDraft(formatNumericValue(value, padLength));
    }
  }, [padLength, value]);

  const commitDraft = () => {
    const parsed = Number.parseInt(draft, 10);
    const nextValue = Number.isFinite(parsed)
      ? clamp(parsed, min, max)
      : value;
    dirtyRef.current = false;
    setDraft(formatNumericValue(nextValue, padLength));
    onCommit(nextValue);
  };

  const step = (amount: number) => {
    const parsed = Number.parseInt(draft, 10);
    const fromValue = Number.isFinite(parsed)
      ? clamp(parsed, min, max)
      : value;
    dirtyRef.current = false;
    onStep(amount, fromValue);
  };

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    const nextDraft = event.currentTarget.value.replace(/\D/g, "");
    if (nextDraft.length <= Math.max(2, String(max).length)) {
      dirtyRef.current = true;
      setDraft(nextDraft);
    }
  };

  const handleFocus = (event: FocusEvent<HTMLInputElement>) => {
    event.currentTarget.select();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      step(event.key === "ArrowUp" ? 1 : -1);
      return;
    }
    if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      const nextValue = event.key === "Home" ? min : max;
      dirtyRef.current = false;
      setDraft(formatNumericValue(nextValue, padLength));
      onCommit(nextValue);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      commitDraft();
      event.currentTarget.select();
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      dirtyRef.current = false;
      setDraft(formatNumericValue(value, padLength));
      event.currentTarget.select();
    }
  };

  const preserveInputFocus = (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
  };

  return (
    <span className="schedule-spin">
      <input
        id={id}
        className="schedule-spin-input"
        type="text"
        inputMode="numeric"
        autoComplete="off"
        role="spinbutton"
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={t("{value}{unit}", { value, unit })}
        value={draft}
        onBlur={commitDraft}
        onChange={handleChange}
        onFocus={handleFocus}
        onKeyDown={handleKeyDown}
      />
      <span className="schedule-spin-unit" aria-hidden="true">
        {unit}
      </span>
      <span className="schedule-spin-controls" aria-hidden="false">
        <button
          type="button"
          tabIndex={-1}
          aria-label={t("{label} 늘리기", { label })}
          onClick={() => step(1)}
          onMouseDown={preserveInputFocus}
        >
          <StepChevron direction="up" />
        </button>
        <button
          type="button"
          tabIndex={-1}
          aria-label={t("{label} 줄이기", { label })}
          onClick={() => step(-1)}
          onMouseDown={preserveInputFocus}
        >
          <StepChevron direction="down" />
        </button>
      </span>
    </span>
  );
}

function CalendarIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24">
      <path d="M7 3v3M17 3v3M4 9h16M6 5h12a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z" />
      <path d="M8 13h3v3H8z" />
    </svg>
  );
}

function HorizontalChevron({ direction }: { direction: "left" | "right" }) {
  const points = direction === "left" ? "14 4 8 10 14 16" : "10 4 16 10 10 16";
  return (
    <svg aria-hidden="true" viewBox="0 0 24 20">
      <polyline points={points} />
    </svg>
  );
}

export interface ScheduleDateControlProps {
  value: string;
  onChange: (value: string) => void;
  compact?: boolean;
  min?: string;
  max?: string;
}

export function ScheduleDateControl({
  value,
  onChange,
  compact = false,
  min,
  max,
}: ScheduleDateControlProps) {
  const { locale } = useI18n();
  const generatedId = useId();
  const parts = parseIsoDate(value);

  if (!parts) {
    return (
      <div className="schedule-date schedule-date--invalid" role="alert">
        {t("날짜를 확인해 주세요")}
      </div>
    );
  }

  const daysInCurrentMonth = new Date(
    Date.UTC(parts.year, parts.month, 0),
  ).getUTCDate();

  const commitBoundedDate = (nextDate: string | null) => {
    if (!nextDate) return;
    if (min && nextDate < min) {
      onChange(min);
      return;
    }
    if (max && nextDate > max) {
      onChange(max);
      return;
    }
    onChange(nextDate);
  };

  const changePart = (part: IsoDatePart, nextValue: number) => {
    const nextDate = changeIsoDatePart(value, part, nextValue);
    commitBoundedDate(nextDate);
  };

  const stepPart = (
    part: IsoDatePart,
    amount: number,
    fromValue: number,
  ) => {
    const editedDate = changeIsoDatePart(value, part, fromValue) ?? value;
    const nextDate = stepIsoDatePart(editedDate, part, amount);
    commitBoundedDate(nextDate);
  };

  const stepDay = (amount: number) => {
    const nextDate = stepIsoDatePart(value, "day", amount);
    commitBoundedDate(nextDate);
  };

  return (
    <div
      className={`schedule-date${compact ? " schedule-date--compact" : ""}`}
      aria-label={t("{year}년 {month}월 {day}일", {
        year: parts.year,
        month: parts.month,
        day: parts.day,
      })}
    >
      <button
        className="schedule-date-nav"
        type="button"
        aria-label={t("이전 날짜")}
        disabled={Boolean(min && value <= min)}
        onClick={() => stepDay(-1)}
      >
        <HorizontalChevron direction="left" />
      </button>

      <div className="schedule-date-card">
        <span className="schedule-date-icon">
          <CalendarIcon />
        </span>
        <span className="schedule-date-year" aria-hidden="true">
          {parts.year}
        </span>
        <span className="schedule-date-parts">
          <NumericSpinInput
            id={`${generatedId}-month`}
            label={t("월")}
            value={parts.month}
            min={1}
            max={12}
            unit={locale === "ko" ? t("월") : t("개월")}
            onCommit={(nextValue) => changePart("month", nextValue)}
            onStep={(amount, fromValue) =>
              stepPart("month", amount, fromValue)
            }
          />
          <NumericSpinInput
            id={`${generatedId}-day`}
            label={t("일")}
            value={parts.day}
            min={1}
            max={daysInCurrentMonth}
            unit={locale === "ko" ? t("일") : t("일 단위")}
            onCommit={(nextValue) => changePart("day", nextValue)}
            onStep={(amount, fromValue) =>
              stepPart("day", amount, fromValue)
            }
          />
        </span>
      </div>

      <button
        className="schedule-date-nav"
        type="button"
        aria-label={t("다음 날짜")}
        disabled={Boolean(max && value >= max)}
        onClick={() => stepDay(1)}
      >
        <HorizontalChevron direction="right" />
      </button>
    </div>
  );
}

interface ClockFieldProps {
  idPrefix: string;
  label: string;
  value: string | null;
  fallback: string;
  onChange: (value: string) => void;
  describedBy: string;
}

function ClockField({
  idPrefix,
  label,
  value,
  fallback,
  onChange,
  describedBy,
}: ClockFieldProps) {
  useI18n();
  const parsed =
    parseClockTime(value) ??
    parseClockTime(fallback) ??
    ({ hour12: 9, minute: 0, period: "AM" } satisfies ClockTimeParts);

  const updatePart = (
    part: ClockPart,
    nextValue: number | ClockPeriod,
  ) => {
    const nextHour =
      part === "hour" ? Number(nextValue) : parsed.hour12;
    const nextMinute =
      part === "minute" ? Number(nextValue) : parsed.minute;
    const nextPeriod =
      part === "period" ? (nextValue as ClockPeriod) : parsed.period;
    const nextTime = composeClockTime(nextHour, nextMinute, nextPeriod);
    if (nextTime) onChange(nextTime);
  };

  const stepPart = (
    part: "hour" | "minute",
    amount: number,
    fromValue: number,
  ) => {
    const editedTime = composeClockTime(
      part === "hour" ? fromValue : parsed.hour12,
      part === "minute" ? fromValue : parsed.minute,
      parsed.period,
    );
    const nextTime = stepClockTime(editedTime ?? value, part, amount);
    if (nextTime) onChange(nextTime);
  };

  const handlePeriodKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
  ) => {
    if (
      event.key === "ArrowUp" ||
      event.key === "ArrowDown" ||
      event.key === "ArrowLeft" ||
      event.key === "ArrowRight"
    ) {
      event.preventDefault();
      const nextTime = stepClockTime(value ?? fallback, "period", 1);
      if (nextTime) onChange(nextTime);
      return;
    }
    if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      updatePart("period", event.key === "Home" ? "AM" : "PM");
    }
  };

  return (
    <fieldset
      className="schedule-clock"
      aria-describedby={describedBy}
    >
      <legend>{label}</legend>
      <div className="schedule-clock-value">
        <NumericSpinInput
          id={`${idPrefix}-hour`}
          label={t("{label} 시", { label })}
          value={parsed.hour12}
          min={1}
          max={12}
          unit={t("시")}
          onCommit={(nextValue) => updatePart("hour", nextValue)}
          onStep={(amount, fromValue) =>
            stepPart("hour", amount, fromValue)
          }
        />
        <span className="schedule-clock-colon" aria-hidden="true">
          :
        </span>
        <NumericSpinInput
          id={`${idPrefix}-minute`}
          label={t("{label} 분", { label })}
          value={parsed.minute}
          min={0}
          max={59}
          unit={t("분")}
          onCommit={(nextValue) => updatePart("minute", nextValue)}
          onStep={(amount, fromValue) =>
            stepPart("minute", amount, fromValue)
          }
        />
        <div
          className="schedule-period"
          role="group"
          aria-label={t("{label} 오전 또는 오후", { label })}
        >
          {(["AM", "PM"] as const).map((period) => (
            <button
              key={period}
              type="button"
              className={parsed.period === period ? "is-selected" : ""}
              aria-pressed={parsed.period === period}
              onClick={() => updatePart("period", period)}
              onKeyDown={handlePeriodKeyDown}
            >
              {t(period === "AM" ? "오전" : "오후")}
            </button>
          ))}
        </div>
      </div>
    </fieldset>
  );
}

function formatPlannedMinutes(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  if (hours === 0) {
    return t("예상 {minutes}분", { minutes: remainingMinutes });
  }
  if (remainingMinutes === 0) {
    return t("예상 {hours}시간", { hours });
  }
  return t("예상 {hours}시간 {minutes}분", {
    hours,
    minutes: remainingMinutes,
  });
}

function canonicalClockTime(
  value: string | null,
  fallback: string,
): string {
  const parsed = parseClockTime(value);
  return parsed
    ? (composeClockTime(parsed.hour12, parsed.minute, parsed.period) ?? fallback)
    : fallback;
}

export interface TimeRangeFieldProps {
  startTime: string | null;
  endTime: string | null;
  onChange: (startTime: string, endTime: string) => void;
  idPrefix: string;
}

export function TimeRangeField({
  startTime,
  endTime,
  onChange,
  idPrefix,
}: TimeRangeFieldProps) {
  const { locale } = useI18n();
  const durationId = `${idPrefix}-duration`;
  const canonicalStart = canonicalClockTime(startTime, "09:00");
  const canonicalEnd = canonicalClockTime(endTime, "09:30");
  const plannedMinutes = plannedMinutesBetween(canonicalStart, canonicalEnd);
  const endDayOffset = scheduleEndDayOffset(canonicalStart, canonicalEnd);

  return (
    <div
      className={`schedule-time-range${
        plannedMinutes === null ? " schedule-time-range--invalid" : ""
      }`}
    >
      <div className="schedule-time-fields">
        <ClockField
          idPrefix={`${idPrefix}-start`}
          label={t("시작")}
          value={canonicalStart}
          fallback="09:00"
          describedBy={durationId}
          onChange={(nextStart) => {
            const shifted = shiftScheduleStartPreservingDuration({
              startTime: canonicalStart,
              endTime: canonicalEnd,
              endDayOffset: endDayOffset ?? undefined,
              nextStartTime: nextStart,
            });
            onChange(
              nextStart,
              shifted.valid ? shifted.value.endTime : canonicalEnd,
            );
          }}
        />
        <span className="schedule-time-arrow" aria-hidden="true">
          <HorizontalChevron direction="right" />
        </span>
        <ClockField
          idPrefix={`${idPrefix}-end`}
          label={locale === "ko" ? t("종료") : t("종료 시각")}
          value={canonicalEnd}
          fallback="09:30"
          describedBy={durationId}
          onChange={(nextEnd) => onChange(canonicalStart, nextEnd)}
        />
      </div>
      <output
        id={durationId}
        className="schedule-duration"
        aria-live="polite"
      >
        {plannedMinutes === null
          ? t("종료 시각 확인")
          : `${
              endDayOffset === 1 ? t("다음 날 · ") : ""
            }${formatPlannedMinutes(plannedMinutes)}`}
      </output>
    </div>
  );
}

export type ScheduleOptionsInputMode = "end_time" | "duration";
export type ScheduleOptionsRepeatFrequency =
  | "none"
  | "daily"
  | "weekly"
  | "monthly"
  | "yearly";
export type ScheduleOptionsRepeatEndType = "never" | "date" | "count";

/**
 * API-shaped schedule options. The underscore form of `end_time` is
 * intentional; the schedule utility's hyphenated mode is an internal detail.
 */
export interface ScheduleOptionsValue {
  schedule_input_mode: ScheduleOptionsInputMode;
  duration_minutes: number | null;
  end_day_offset: 0 | 1;
  reminder_enabled: boolean;
  reminder_offset_minutes: number | null;
  repeat_frequency: ScheduleOptionsRepeatFrequency;
  repeat_interval: number;
  repeat_end_type: ScheduleOptionsRepeatEndType;
  repeat_end_date: string | null;
  repeat_end_count: number | null;
}

export type ScheduleOptionsFieldName = keyof ScheduleOptionsValue;
export type ScheduleOptionsFieldErrors = Partial<
  Record<ScheduleOptionsFieldName, string>
>;
export type ScheduleOptionsSection = "timing" | "reminder" | "recurrence";

export interface ScheduleOptionsFieldsProps {
  value: Readonly<ScheduleOptionsValue>;
  onChange: (value: ScheduleOptionsValue) => void;
  /**
   * Supplying a stable prefix makes field and error ids deterministic across
   * an editor surface. A useId-based prefix is used when omitted.
   */
  idPrefix?: string;
  errors?: ScheduleOptionsFieldErrors;
  disabled?: boolean;
  className?: string;
  scheduledDate?: string | null;
  startTime?: string | null;
  endTime?: string | null;
  /**
   * Limits the rendered property groups for compact inspector surfaces.
   * The full create form keeps all groups by default.
   */
  sections?: readonly ScheduleOptionsSection[];
  /**
   * Retained for compact inspector callers; visual density is supplied by
   * their `schedule-options-compact` class while control semantics stay shared.
   */
  compactControls?: boolean;
  /**
   * Keeps the start input in the same visual position while the timing mode
   * changes the field beside it.
   */
  startTimeControl?: ReactNode;
  /**
   * Existing end-time UI can be passed without coupling this reusable options
   * component to a particular clock control.
   */
  endTimeControl?: ReactNode;
  /**
   * Shortest range the timing summary accepts. Defaults to the rule for a
   * newly entered time; an editor passes the stored range's minimum while
   * that range is unchanged.
   */
  minimumDurationMinutes?: number;
  defaultReminderExpanded?: boolean;
  defaultRecurrenceExpanded?: boolean;
}

export function mergeScheduleOptionsValue(
  value: Readonly<ScheduleOptionsValue>,
  patch: Partial<ScheduleOptionsValue>,
): ScheduleOptionsValue {
  return { ...value, ...patch };
}

const DEFAULT_REPEAT_END_COUNT = 10;

export function repeatEndSelectionPatch(
  value: Readonly<ScheduleOptionsValue>,
  endType: ScheduleOptionsRepeatEndType,
  scheduledDate: string | null | undefined,
): Partial<ScheduleOptionsValue> {
  if (endType === "date" && !value.repeat_end_date && scheduledDate) {
    return {
      repeat_end_type: endType,
      repeat_end_date:
        stepIsoDatePart(scheduledDate, "day", 30) ?? scheduledDate,
    };
  }
  if (endType === "count" && value.repeat_end_count === null) {
    return {
      repeat_end_type: endType,
      repeat_end_count: DEFAULT_REPEAT_END_COUNT,
    };
  }
  return { repeat_end_type: endType };
}

function toUtilityScheduleInputMode(
  mode: ScheduleOptionsInputMode,
): "end-time" | "duration" {
  return mode === "end_time" ? "end-time" : "duration";
}

function optionalNumber(value: string): number | null {
  if (value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function formatReminderSummary(
  enabled: boolean,
  offsetMinutes: number | null,
): string {
  if (!enabled) return t("알림 없음");
  if (offsetMinutes === null || !Number.isFinite(offsetMinutes)) {
    return t("알림 시간 확인 필요");
  }
  if (offsetMinutes === 0) return t("시작 시간");
  if (offsetMinutes % (24 * 60) === 0) {
    return t("{days}일 전", { days: offsetMinutes / (24 * 60) });
  }
  if (offsetMinutes % 60 === 0) {
    return t("{hours}시간 전", { hours: offsetMinutes / 60 });
  }
  return t("{minutes}분 전", { minutes: offsetMinutes });
}

function weekdayForIsoDate(value: string | null | undefined): number | null {
  const parts = parseIsoDate(value);
  if (!parts) return null;
  return new Date(
    Date.UTC(parts.year, parts.month - 1, parts.day),
  ).getUTCDay();
}

function formatFallbackRecurrenceSummary(
  value: Readonly<ScheduleOptionsValue>,
): string {
  if (value.repeat_frequency === "none") return t("반복 안 함");
  if (value.repeat_frequency === "weekly") {
    return value.repeat_interval === 1
      ? t("매주")
      : t("{interval}주마다", { interval: value.repeat_interval });
  }
  return t("반복 설정 확인 필요");
}

function formatScheduleOptionsRecurrenceSummary(
  value: Readonly<ScheduleOptionsValue>,
  scheduledDate: string | null | undefined,
): string {
  if (value.repeat_frequency === "none") return t("반복 안 함");

  const weekday = weekdayForIsoDate(scheduledDate);
  if (value.repeat_frequency === "weekly" && weekday === null) {
    return formatFallbackRecurrenceSummary(value);
  }

  const end =
    value.repeat_end_type === "date"
      ? { type: "until" as const, date: value.repeat_end_date ?? "" }
      : value.repeat_end_type === "count"
        ? { type: "count" as const, count: value.repeat_end_count ?? 0 }
        : { type: "never" as const };
  const summary = formatRecurrenceSummary({
    frequency: value.repeat_frequency,
    interval: value.repeat_interval,
    weekdays:
      value.repeat_frequency === "weekly" && weekday !== null
        ? [weekday]
        : [],
    end,
  });
  return summary ?? formatFallbackRecurrenceSummary(value);
}

function ErrorMessage({
  id,
  children,
}: {
  id: string;
  children: string | undefined;
}) {
  useI18n();
  if (!children) return null;
  return (
    <p id={id} className="schedule-options-error">
      {t(children)}
    </p>
  );
}

function ReminderBellIcon() {
  return (
    <span className="schedule-reminder-bell" aria-hidden="true">
      <svg viewBox="0 0 24 24">
        <path
          className="schedule-reminder-bell-body"
          d="M6.8 16.6h10.4l-1.5-2.4V9.8a3.7 3.7 0 0 0-7.4 0v4.4z"
        />
        <path
          className="schedule-reminder-bell-clapper"
          d="M10.2 19a2 2 0 0 0 3.6 0"
        />
      </svg>
    </span>
  );
}

/**
 * Accessible, API-shaped scheduling options for create and edit surfaces.
 *
 * This component is controlled. Mode and disclosure changes merge only their
 * own fields, so hidden duration, reminder, and recurrence values survive a
 * round trip while the editor remains open.
 */
export function ScheduleOptionsFields({
  value,
  onChange,
  idPrefix,
  errors = {},
  disabled = false,
  className,
  scheduledDate,
  startTime,
  endTime,
  sections = ["timing", "reminder", "recurrence"],
  startTimeControl,
  endTimeControl,
  minimumDurationMinutes = MIN_SCHEDULE_INPUT_MINUTES,
  defaultReminderExpanded = value.reminder_enabled,
  defaultRecurrenceExpanded = value.repeat_frequency !== "none",
}: ScheduleOptionsFieldsProps) {
  const { locale } = useI18n();
  const generatedId = useId().replace(/:/g, "");
  const baseId = idPrefix ?? `schedule-options-${generatedId}`;
  const [reminderExpanded, setReminderExpanded] = useState(
    defaultReminderExpanded,
  );
  const [recurrenceExpanded, setRecurrenceExpanded] = useState(
    defaultRecurrenceExpanded,
  );
  const showTiming = sections.includes("timing");
  const showReminder = sections.includes("reminder");
  const showRecurrence = sections.includes("recurrence");

  const update = (patch: Partial<ScheduleOptionsValue>) => {
    onChange(mergeScheduleOptionsValue(value, patch));
  };
  const errorId = (field: ScheduleOptionsFieldName) =>
    `${baseId}-${field}-error`;
  const describedBy = (
    field: ScheduleOptionsFieldName,
    ...descriptionIds: Array<string | undefined>
  ) =>
    [...descriptionIds, errors[field] ? errorId(field) : undefined]
      .filter((item): item is string => Boolean(item))
      .join(" ") || undefined;
  const invalid = (field: ScheduleOptionsFieldName) =>
    errors[field] ? true : undefined;

  const timingSummaryId = `${baseId}-timing-summary`;
  const timingFieldsId = `${baseId}-timing-fields`;
  const timeModeHelpId = `${baseId}-time-mode-help`;
  const durationHelpId = `${baseId}-duration-help`;
  const reminderPanelId = `${baseId}-reminder-panel`;
  const reminderSummaryId = `${baseId}-reminder-summary`;
  const reminderOffsetHelpId = `${baseId}-reminder-offset-help`;
  // Reminders are delivered only while the server advertises push_reminders;
  // until then the help keeps saying that the web sends none.
  const { pushReminders } = useFeatureFlags();
  const recurrencePanelId = `${baseId}-recurrence-panel`;
  const recurrenceSummaryId = `${baseId}-recurrence-summary`;
  const recurrenceEndDetailId = `${baseId}-repeat-end-detail`;
  const recurrenceEndHelpId = `${baseId}-repeat-end-help`;

  const resolvedTiming = startTime
    ? resolveScheduleTiming({
        mode: toUtilityScheduleInputMode(value.schedule_input_mode),
        startTime,
        endTime,
        endDayOffset:
          value.schedule_input_mode === "end_time"
            ? value.end_day_offset
            : undefined,
        durationMinutes: value.duration_minutes,
        minimumDurationMinutes,
      })
    : null;
  const timingSummary =
    resolvedTiming?.valid
      ? formatScheduleTimingSummary({
          ...resolvedTiming.value,
          minimumDurationMinutes,
        })
      : value.schedule_input_mode === "duration"
        ? validateDurationMinutes(
            value.duration_minutes,
            minimumDurationMinutes,
          ).valid
          ? t("{minutes}분 소요", {
              minutes: value.duration_minutes ?? 0,
            })
          : t("소요 시간을 확인해 주세요")
        : t("종료 시각을 직접 입력합니다");
  const reminderSummary = formatReminderSummary(
    value.reminder_enabled,
    value.reminder_offset_minutes,
  );
  const recurrenceSummary = formatScheduleOptionsRecurrenceSummary(
    value,
    scheduledDate,
  );

  const rootClassName = [
    "schedule-options-fields",
    className,
  ].filter(Boolean).join(" ");

  return (
    <div className={rootClassName}>
      {showTiming ? (
        <>
          <fieldset
            className="schedule-options-section schedule-options-time-mode"
            aria-describedby={describedBy(
              "schedule_input_mode",
              timeModeHelpId,
              timingSummaryId,
            )}
          >
            <legend>{t("시간 입력 방식")}</legend>
            <p id={timeModeHelpId} className="schedule-options-help">
              {t("시작 시각은 유지하고, 끝을 정하는 방식만 바꿉니다.")}
            </p>
            <div
              className="schedule-options-radio-group schedule-mode-segmented"
              data-mode={value.schedule_input_mode}
            >
              {([
                ["end_time", t("종료 시각")],
                ["duration", t("소요 시간")],
              ] as const).map(([mode, label]) => (
                <label
                  key={mode}
                  className="schedule-options-radio schedule-options-touch-target"
                >
                  <input
                    type="radio"
                    name={`${baseId}-schedule-input-mode`}
                    value={mode}
                    checked={value.schedule_input_mode === mode}
                    disabled={disabled}
                    aria-controls={timingFieldsId}
                    aria-invalid={invalid("schedule_input_mode")}
                    onChange={() => update({ schedule_input_mode: mode })}
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
            <ErrorMessage
              id={errorId("schedule_input_mode")}
              children={errors.schedule_input_mode}
            />
          </fieldset>

          <div id={timingFieldsId} className="schedule-options-timing-fields">
            <div
              key={value.schedule_input_mode}
              className={`schedule-options-timing-pane is-${value.schedule_input_mode}`}
            >
              {startTimeControl}
              {value.schedule_input_mode === "end_time" ? (
                endTimeControl ?? (
                  <p className="schedule-options-help">
                    {t("종료 시각 입력 컨트롤을 이 위치에 연결해 주세요.")}
                  </p>
                )
              ) : (
                <fieldset
                  className="schedule-duration-parts"
                  aria-describedby={describedBy(
                    "duration_minutes",
                    durationHelpId,
                    timingSummaryId,
                  )}
                >
                  <legend>{t("소요 시간")}</legend>
                  <label htmlFor={`${baseId}-duration-hours`}>
                    <input
                      id={`${baseId}-duration-hours`}
                      className="schedule-options-input schedule-options-touch-target"
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={23}
                      step={1}
                      value={
                        value.duration_minutes === null
                          ? ""
                          : Math.floor(value.duration_minutes / 60)
                      }
                      disabled={disabled}
                      aria-invalid={invalid("duration_minutes")}
                      onChange={(event) => {
                        const hours = optionalNumber(event.currentTarget.value);
                        update({
                          duration_minutes: hours === null
                            ? null
                            : hours * 60 + (value.duration_minutes ?? 0) % 60,
                        });
                      }}
                    />
                    <span>
                      {locale === "ko" ? t("시간") : t("시간 단위")}
                    </span>
                  </label>
                  <label htmlFor={`${baseId}-duration-minutes`}>
                    <input
                      id={`${baseId}-duration-minutes`}
                      className="schedule-options-input schedule-options-touch-target"
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={59}
                      step={1}
                      value={
                        value.duration_minutes === null
                          ? ""
                          : value.duration_minutes % 60
                      }
                      disabled={disabled}
                      aria-invalid={invalid("duration_minutes")}
                      onChange={(event) => {
                        const minutes = optionalNumber(event.currentTarget.value);
                        update({
                          duration_minutes: minutes === null
                            ? null
                            : Math.floor((value.duration_minutes ?? 0) / 60) * 60
                              + minutes,
                        });
                      }}
                    />
                    <span>{t("분")}</span>
                  </label>
                  <span id={durationHelpId} className="schedule-options-help">
                    {t("{minimum}분 이상 23시간 59분 이하", {
                      minimum: MIN_SCHEDULE_INPUT_MINUTES,
                    })}
                  </span>
                  <ErrorMessage
                    id={errorId("duration_minutes")}
                    children={errors.duration_minutes}
                  />
                </fieldset>
              )}
            </div>
          </div>
          <output id={timingSummaryId} className="schedule-options-summary">
            {timingSummary}
          </output>
        </>
      ) : null}

      {showReminder ? (
        <section
        className="schedule-options-section"
        aria-labelledby={`${baseId}-reminder-heading`}
      >
        <h3 id={`${baseId}-reminder-heading`}>{t("알림 설정")}</h3>
        <button
          type="button"
          className="schedule-options-disclosure schedule-options-touch-target"
          aria-expanded={reminderExpanded}
          aria-controls={reminderPanelId}
          disabled={disabled}
          onClick={() => setReminderExpanded((expanded) => !expanded)}
        >
          <span>{t("알림 시간 저장")}</span>
          <span id={reminderSummaryId}>{reminderSummary}</span>
        </button>
        <div id={reminderPanelId} hidden={!reminderExpanded}>
          <button
            type="button"
            className="schedule-reminder-toggle schedule-options-touch-target"
            role="switch"
            aria-checked={value.reminder_enabled}
            aria-invalid={invalid("reminder_enabled")}
            aria-describedby={describedBy(
              "reminder_enabled",
              reminderSummaryId,
            )}
            disabled={disabled}
            onClick={() => {
              const enabled = !value.reminder_enabled;
              update({
                reminder_enabled: enabled,
                reminder_offset_minutes:
                  enabled && value.reminder_offset_minutes === null
                    ? 10
                    : value.reminder_offset_minutes,
              });
            }}
          >
            <span className="schedule-reminder-toggle-copy">
              <ReminderBellIcon />
              <span>
                <strong>{t("알림")}</strong>
                <small>
                  {value.reminder_enabled ? t("켜짐") : t("꺼짐")}
                </small>
              </span>
            </span>
            <span className="schedule-switch-track" aria-hidden="true">
              <span />
            </span>
          </button>
          <ErrorMessage
            id={errorId("reminder_enabled")}
            children={errors.reminder_enabled}
          />
          {value.reminder_enabled ? (
            <div className="schedule-options-field">
              <label htmlFor={`${baseId}-reminder-offset-minutes`}>
                {t("시작 전")}
              </label>
              <span className="schedule-options-inline-field">
                <input
                  id={`${baseId}-reminder-offset-minutes`}
                  className="schedule-options-input schedule-options-touch-target"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={525_600}
                  step={5}
                  value={value.reminder_offset_minutes ?? ""}
                  disabled={disabled}
                  aria-invalid={invalid("reminder_offset_minutes")}
                  aria-describedby={describedBy(
                    "reminder_offset_minutes",
                    reminderOffsetHelpId,
                    reminderSummaryId,
                  )}
                  onChange={(event) =>
                    update({
                      reminder_offset_minutes: optionalNumber(
                        event.currentTarget.value,
                      ),
                    })
                  }
                />
                <span aria-hidden="true">{t("분")}</span>
              </span>
              <span
                id={reminderOffsetHelpId}
                className="schedule-options-help"
              >
                {pushReminders
                  ? t(
                    "0분이면 시작 시각에 알려요. 알림을 받으려면 설정에서 이 기기의 알림을 켜 주세요.",
                  )
                  : t(
                    "0분은 일정 시작 시각을 저장합니다. 현재 버전은 웹 알림을 전송하지 않습니다.",
                  )}
              </span>
              <ErrorMessage
                id={errorId("reminder_offset_minutes")}
                children={errors.reminder_offset_minutes}
              />
            </div>
          ) : null}
        </div>
        </section>
      ) : null}

      {showRecurrence ? (
        <section
        className="schedule-options-section"
        aria-labelledby={`${baseId}-recurrence-heading`}
      >
        <h3 id={`${baseId}-recurrence-heading`}>{t("반복")}</h3>
        <button
          type="button"
          className="schedule-options-disclosure schedule-options-touch-target"
          aria-expanded={recurrenceExpanded}
          aria-controls={recurrencePanelId}
          disabled={disabled}
          onClick={() => setRecurrenceExpanded((expanded) => !expanded)}
        >
          <span>{t("반복 설정")}</span>
          <span id={recurrenceSummaryId}>{recurrenceSummary}</span>
        </button>
        <div id={recurrencePanelId} hidden={!recurrenceExpanded}>
          <div className="schedule-options-field">
            <label htmlFor={`${baseId}-repeat-frequency`}>
              {t("반복 주기")}
            </label>
            <select
              id={`${baseId}-repeat-frequency`}
              className="schedule-options-select schedule-options-touch-target"
              value={value.repeat_frequency}
              disabled={disabled}
              aria-invalid={invalid("repeat_frequency")}
              aria-describedby={describedBy(
                "repeat_frequency",
                recurrenceSummaryId,
              )}
              onChange={(event) =>
                update({
                  repeat_frequency:
                    event.currentTarget
                      .value as ScheduleOptionsRepeatFrequency,
                })
              }
            >
              <option value="none">{t("반복 안 함")}</option>
              <option value="daily">{t("매일")}</option>
              <option value="weekly">{t("매주")}</option>
              <option value="monthly">{t("매월")}</option>
              <option value="yearly">{t("매년")}</option>
            </select>
            <ErrorMessage
              id={errorId("repeat_frequency")}
              children={errors.repeat_frequency}
            />
          </div>

          {value.repeat_frequency !== "none" ? (
            <>
              <div className="schedule-options-field">
                <label htmlFor={`${baseId}-repeat-interval`}>
                  {t("반복 간격")}
                </label>
                <input
                  id={`${baseId}-repeat-interval`}
                  className="schedule-options-input schedule-options-touch-target"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={365}
                  step={1}
                  value={value.repeat_interval}
                  disabled={disabled}
                  aria-invalid={invalid("repeat_interval")}
                  aria-describedby={describedBy(
                    "repeat_interval",
                    recurrenceSummaryId,
                  )}
                  onChange={(event) =>
                    update({
                      repeat_interval:
                        optionalNumber(event.currentTarget.value) ?? 0,
                    })
                  }
                />
                <ErrorMessage
                  id={errorId("repeat_interval")}
                  children={errors.repeat_interval}
                />
              </div>

              <fieldset
                className="schedule-options-fieldset schedule-repeat-end"
                aria-describedby={describedBy(
                  "repeat_end_type",
                  recurrenceSummaryId,
                )}
              >
                <legend>{t("반복 종료")}</legend>
                <div
                  className="schedule-repeat-end-segmented"
                  data-end-type={value.repeat_end_type}
                >
                  {([
                    ["never", t("계속")],
                    ["date", t("날짜")],
                    ["count", t("횟수")],
                  ] as const).map(([endType, label]) => (
                    <label
                      key={endType}
                      className="schedule-repeat-end-option schedule-options-touch-target"
                    >
                      <input
                        type="radio"
                        name={`${baseId}-repeat-end-type`}
                        value={endType}
                        checked={value.repeat_end_type === endType}
                        disabled={disabled}
                        aria-invalid={invalid("repeat_end_type")}
                        aria-controls={
                          value.repeat_end_type === endType
                          && endType !== "never"
                            ? recurrenceEndDetailId
                            : undefined
                        }
                        onChange={() =>
                          update(
                            repeatEndSelectionPatch(
                              value,
                              endType,
                              scheduledDate,
                            ),
                          )
                        }
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>
                <ErrorMessage
                  id={errorId("repeat_end_type")}
                  children={errors.repeat_end_type}
                />
              </fieldset>

              {value.repeat_end_type === "date" ? (
                <div
                  key="date"
                  id={recurrenceEndDetailId}
                  className="schedule-repeat-end-detail"
                  data-kind="date"
                >
                  <div className="schedule-options-field">
                    <label htmlFor={`${baseId}-repeat-end-date`}>
                      {t("마지막 반복 날짜")}
                    </label>
                    <input
                      id={`${baseId}-repeat-end-date`}
                      className="schedule-options-input schedule-options-touch-target"
                      type="date"
                      value={value.repeat_end_date ?? ""}
                      disabled={disabled}
                      aria-invalid={invalid("repeat_end_date")}
                      aria-describedby={describedBy(
                        "repeat_end_date",
                        recurrenceEndHelpId,
                        recurrenceSummaryId,
                      )}
                      onChange={(event) =>
                        update({
                          repeat_end_date:
                            event.currentTarget.value || null,
                        })
                      }
                    />
                  </div>
                  <p
                    id={recurrenceEndHelpId}
                    className="schedule-options-help"
                  >
                    {t("선택한 날짜의 반복 일정까지 포함합니다.")}
                  </p>
                  <ErrorMessage
                    id={errorId("repeat_end_date")}
                    children={errors.repeat_end_date}
                  />
                </div>
              ) : null}

              {value.repeat_end_type === "count" ? (
                <div
                  key="count"
                  id={recurrenceEndDetailId}
                  className="schedule-repeat-end-detail"
                  data-kind="count"
                >
                  <div className="schedule-options-field">
                    <label htmlFor={`${baseId}-repeat-end-count`}>
                      {t("전체 반복 횟수")}
                    </label>
                    <span className="schedule-repeat-end-count">
                      <input
                        id={`${baseId}-repeat-end-count`}
                        className="schedule-options-input schedule-options-touch-target"
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={10_000}
                        step={1}
                        value={value.repeat_end_count ?? ""}
                        disabled={disabled}
                        aria-invalid={invalid("repeat_end_count")}
                        aria-describedby={describedBy(
                          "repeat_end_count",
                          recurrenceEndHelpId,
                          recurrenceSummaryId,
                        )}
                        onChange={(event) =>
                          update({
                            repeat_end_count: optionalNumber(
                              event.currentTarget.value,
                            ),
                          })
                        }
                      />
                      <span aria-hidden="true">{t("회")}</span>
                    </span>
                  </div>
                  <p
                    id={recurrenceEndHelpId}
                    className="schedule-options-help"
                  >
                    {t("처음 일정을 포함한 전체 반복 횟수입니다.")}
                  </p>
                  <ErrorMessage
                    id={errorId("repeat_end_count")}
                    children={errors.repeat_end_count}
                  />
                </div>
              ) : null}
            </>
          ) : null}
        </div>
        </section>
      ) : null}
    </div>
  );
}
