import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
} from "react";

import {
  changeIsoDatePart,
  composeClockTime,
  parseClockTime,
  parseIsoDate,
  plannedMinutesBetween,
  stepClockTime,
  stepIsoDatePart,
  type ClockPart,
  type ClockPeriod,
  type ClockTimeParts,
  type IsoDatePart,
} from "./schedule.js";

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
        aria-valuetext={`${value}${unit}`}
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
          aria-label={`${label} 늘리기`}
          onClick={() => step(1)}
          onMouseDown={preserveInputFocus}
        >
          <StepChevron direction="up" />
        </button>
        <button
          type="button"
          tabIndex={-1}
          aria-label={`${label} 줄이기`}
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
}

export function ScheduleDateControl({
  value,
  onChange,
  compact = false,
}: ScheduleDateControlProps) {
  const generatedId = useId();
  const parts = parseIsoDate(value);

  if (!parts) {
    return (
      <div className="schedule-date schedule-date--invalid" role="alert">
        날짜를 확인해 주세요
      </div>
    );
  }

  const daysInCurrentMonth = new Date(
    Date.UTC(parts.year, parts.month, 0),
  ).getUTCDate();

  const changePart = (part: IsoDatePart, nextValue: number) => {
    const nextDate = changeIsoDatePart(value, part, nextValue);
    if (nextDate) onChange(nextDate);
  };

  const stepPart = (
    part: IsoDatePart,
    amount: number,
    fromValue: number,
  ) => {
    const editedDate = changeIsoDatePart(value, part, fromValue) ?? value;
    const nextDate = stepIsoDatePart(editedDate, part, amount);
    if (nextDate) onChange(nextDate);
  };

  const stepDay = (amount: number) => {
    const nextDate = stepIsoDatePart(value, "day", amount);
    if (nextDate) onChange(nextDate);
  };

  return (
    <div
      className={`schedule-date${compact ? " schedule-date--compact" : ""}`}
      aria-label={`${parts.year}년 ${parts.month}월 ${parts.day}일`}
    >
      <button
        className="schedule-date-nav"
        type="button"
        aria-label="이전 날짜"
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
            label="월"
            value={parts.month}
            min={1}
            max={12}
            unit="월"
            onCommit={(nextValue) => changePart("month", nextValue)}
            onStep={(amount, fromValue) =>
              stepPart("month", amount, fromValue)
            }
          />
          <NumericSpinInput
            id={`${generatedId}-day`}
            label="일"
            value={parts.day}
            min={1}
            max={daysInCurrentMonth}
            unit="일"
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
        aria-label="다음 날짜"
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
          label={`${label} 시`}
          value={parsed.hour12}
          min={1}
          max={12}
          unit="시"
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
          label={`${label} 분`}
          value={parsed.minute}
          min={0}
          max={59}
          unit="분"
          onCommit={(nextValue) => updatePart("minute", nextValue)}
          onStep={(amount, fromValue) =>
            stepPart("minute", amount, fromValue)
          }
        />
        <div
          className="schedule-period"
          role="group"
          aria-label={`${label} 오전 또는 오후`}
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
              {period}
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
  if (hours === 0) return `예상 ${remainingMinutes}분`;
  if (remainingMinutes === 0) return `예상 ${hours}시간`;
  return `예상 ${hours}시간 ${remainingMinutes}분`;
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
  const durationId = `${idPrefix}-duration`;
  const canonicalStart = canonicalClockTime(startTime, "09:00");
  const canonicalEnd = canonicalClockTime(endTime, "09:30");
  const plannedMinutes = plannedMinutesBetween(canonicalStart, canonicalEnd);

  return (
    <div
      className={`schedule-time-range${
        plannedMinutes === null ? " schedule-time-range--invalid" : ""
      }`}
    >
      <div className="schedule-time-fields">
        <ClockField
          idPrefix={`${idPrefix}-start`}
          label="시작"
          value={canonicalStart}
          fallback="09:00"
          describedBy={durationId}
          onChange={(nextStart) => onChange(nextStart, canonicalEnd)}
        />
        <span className="schedule-time-arrow" aria-hidden="true">
          <HorizontalChevron direction="right" />
        </span>
        <ClockField
          idPrefix={`${idPrefix}-end`}
          label="종료"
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
          ? "종료 시각 확인"
          : formatPlannedMinutes(plannedMinutes)}
      </output>
    </div>
  );
}
