import type {
  Report,
  ReportPeriod,
  TaskActivityReport,
} from "../api";
import {
  addIsoDate,
  formatDuration,
} from "../domain.js";
import {
  formatNumber,
  intlLocale,
  translate as t,
  useI18n,
} from "../i18n";
import {
  canonicalReportAnchor,
  reportNavigationLabel,
} from "../reportCache.js";
import { dateTimeFormat } from "../intlCache.js";

const reportPeriodNames: Record<ReportPeriod, string> = {
  day: "일",
  week: "주",
  month: "월",
};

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

function calendarWeekdays(): string[] {
  return Array.from({ length: 7 }, (_, index) =>
    dateTimeFormat(intlLocale(), {
      weekday: "short",
      timeZone: "UTC",
    }).format(new Date(Date.UTC(2024, 0, 1 + index)))
  );
}

function reportRangeTitle(
  report: TaskActivityReport | null,
  period: ReportPeriod,
  anchor: string,
): string {
  const startDate = report?.start_date ?? canonicalReportAnchor(period, anchor);
  if (period === "month") {
    return formatCivilDate(startDate, { year: "numeric", month: "long" });
  }
  if (period === "week") {
    const lastDate = report
      ? addIsoDate(report.end_date_exclusive, -1)
      : addIsoDate(startDate, 6);
    return `${
      formatCivilDate(startDate, { month: "short", day: "numeric" })
    } – ${
      formatCivilDate(lastDate, { month: "short", day: "numeric" })
    }`;
  }
  return formatCivilDate(startDate, {
    year: "numeric",
    month: "long",
    day: "numeric",
    weekday: "long",
  });
}

function ActivitySkeleton({ period }: { period: ReportPeriod }) {
  const cells = period === "month" ? 35 : period === "week" ? 7 : 1;
  return (
    <div className={`activity-skeleton is-${period}`} aria-hidden="true">
      <div className="activity-skeleton-summary">
        <span /><span /><span />
      </div>
      <div className="activity-skeleton-grid">
        {Array.from({ length: cells }, (_, index) => <i key={index} />)}
      </div>
    </div>
  );
}

export function TaskActivityCalendar({
  report,
  focusReport,
  period,
  anchor,
  today,
  loading,
  onPeriodChange,
  onMove,
  onToday,
  onSelectDay,
}: {
  report: TaskActivityReport | null;
  focusReport: Report | null;
  period: ReportPeriod;
  anchor: string;
  today: string;
  loading: boolean;
  onPeriodChange(period: ReportPeriod): void;
  onMove(direction: -1 | 1): void;
  onToday(): void;
  onSelectDay(date: string): void;
}) {
  useI18n();
  const summary = report?.summary ?? {
    total_tasks: 0,
    completed_tasks: 0,
    incomplete_tasks: 0,
  };
  const firstWeekday = report?.period === "month"
    ? (new Date(`${report.start_date}T00:00:00.000Z`).getUTCDay() + 6) % 7
    : 0;
  const initialLoading = loading && !report;
  const navigationLabel = reportNavigationLabel(period, anchor, today);

  return (
    <section
      className={`activity-board ${initialLoading ? "is-initial-loading" : ""}`}
      aria-labelledby="activity-title"
      aria-busy={loading}
    >
      <header className="activity-toolbar">
        <div>
          <h2 id="activity-title">{reportRangeTitle(report, period, anchor)}</h2>
        </div>
        <div className="activity-toolbar-actions">
          <div
            className="period-switch"
            role="group"
            aria-label={t("기록 기간 선택")}
          >
            {(["day", "week", "month"] as ReportPeriod[]).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={period === value}
                onClick={() => onPeriodChange(value)}
              >
                {t(reportPeriodNames[value])}
              </button>
            ))}
          </div>
          <div className="calendar-navigation">
            <button
              type="button"
              onClick={() => onMove(-1)}
              aria-label={t("이전 {period}", {
                period: t(reportPeriodNames[period]),
              })}
            >
              ←
            </button>
            <button
              type="button"
              className="calendar-navigation-current"
              onClick={onToday}
              title={t("현재 기간으로 이동")}
            >
              {navigationLabel}
            </button>
            <button
              type="button"
              onClick={() => onMove(1)}
              aria-label={t("다음 {period}", {
                period: t(reportPeriodNames[period]),
              })}
            >
              →
            </button>
          </div>
        </div>
      </header>

      {initialLoading ? (
        <ActivitySkeleton period={period} />
      ) : (
        <>
          <dl className="activity-summary">
            <div className="is-total">
              <span className="activity-summary-icon" aria-hidden="true">◇</span>
              <dt>{t("전체 업무")}</dt>
              <dd>{summary.total_tasks}</dd>
            </div>
            <div className="is-completed">
              <span className="activity-summary-icon" aria-hidden="true">✓</span>
              <dt>{t("완료")}</dt>
              <dd>{summary.completed_tasks}</dd>
            </div>
            <div className="is-incomplete">
              <span className="activity-summary-icon" aria-hidden="true">○</span>
              <dt>{t("미완료")}</dt>
              <dd>{summary.incomplete_tasks}</dd>
            </div>
          </dl>

          {focusReport ? (
            <section
              className="focus-report-summary"
              aria-labelledby="focus-report-title"
            >
              <div className="focus-report-total">
                <small id="focus-report-title">
                  {period === "day"
                    ? t("일간 집중 시간")
                    : t("주간 집중 시간")}
                </small>
                <strong>{formatDuration(focusReport.total_seconds)}</strong>
                <span>
                  {t("완료한 업무 {count}개", {
                    count: focusReport.completed_tasks,
                  })}
                </span>
              </div>
              <div className="focus-report-tasks">
                <span>{t("할 일별 누적")}</span>
                {focusReport.tasks.length ? (
                  <ul>
                    {focusReport.tasks.map((task) => (
                      <li key={task.task_id}>
                        <span>{task.title}</span>
                        <strong>{formatDuration(task.seconds)}</strong>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>{t("이 기간의 집중 기록이 없습니다.")}</p>
                )}
              </div>
            </section>
          ) : null}

          {period === "month" ? (
            <div
              className="month-calendar"
              role="group"
              aria-label={t("월간 업무 달력")}
            >
              <div className="calendar-weekdays" aria-hidden="true">
                {calendarWeekdays().map((day) => (
                  <span key={day}>{day}</span>
                ))}
              </div>
              <div className="calendar-days">
                {Array.from({ length: firstWeekday }, (_, index) => (
                  <span className="calendar-blank" key={`blank-${index}`} />
                ))}
                {(report?.days ?? []).map((day) => {
                  const ratio = day.total_tasks > 0
                    ? Math.round((day.completed_tasks / day.total_tasks) * 100)
                    : 0;
                  return (
                    <button
                      type="button"
                      key={day.date}
                      className={[
                        "calendar-day",
                        day.total_tasks ? "has-work" : "",
                        day.total_tasks > 0 && day.incomplete_tasks === 0
                          ? "is-complete"
                          : "",
                      ].filter(Boolean).join(" ")}
                      onClick={() => onSelectDay(day.date)}
                    >
                      <time dateTime={day.date}>
                        <span aria-hidden="true">
                          {Number(day.date.slice(-2))}
                        </span>
                        {/* A cell shows a bare day number and compact
                            figures, and phones drop some of them. The
                            sentence is the cell's name at every size. */}
                        <span className="visually-hidden">
                          {t(
                            "{date}: 전체 {total}개, 완료 {completed}개, 미완료 {incomplete}개",
                            {
                              date: formatCivilDate(day.date, {
                                month: "long",
                                day: "numeric",
                                weekday: "long",
                              }),
                              total: day.total_tasks,
                              completed: day.completed_tasks,
                              incomplete: day.incomplete_tasks,
                            },
                          )}
                        </span>
                      </time>
                      <strong aria-hidden="true">
                        {day.total_tasks
                          ? t("{count}개", { count: day.total_tasks })
                          : "–"}
                      </strong>
                      <span><i style={{ width: `${ratio}%` }} /></span>
                      <small aria-hidden="true">
                        {day.total_tasks
                          ? t("{completed}/{total} 완료", {
                              completed: day.completed_tasks,
                              total: day.total_tasks,
                            })
                          : t("계획 없음")}
                      </small>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className={`activity-day-list is-${period}`}>
              {(report?.days ?? []).map((day) => {
                const ratio = day.total_tasks > 0
                  ? Math.round((day.completed_tasks / day.total_tasks) * 100)
                  : 0;
                return (
                  <button
                    type="button"
                    className="activity-day-card"
                    key={day.date}
                    onClick={() => onSelectDay(day.date)}
                  >
                    <span>
                      <small>
                        {formatCivilDate(day.date, { weekday: "short" })}
                      </small>
                      <strong>
                        {formatCivilDate(day.date, {
                          month: "short",
                          day: "numeric",
                        })}
                      </strong>
                    </span>
                    <span className="day-count">
                      <b>{day.total_tasks}</b> {t("전체 합계")}
                    </span>
                    <span className="day-count is-completed">
                      <b>{day.completed_tasks}</b> {t("완료")}
                    </span>
                    <span className="day-count is-incomplete">
                      <b>{day.incomplete_tasks}</b> {t("미완료")}
                    </span>
                    <span className="day-progress">
                      <i style={{ width: `${ratio}%` }} />
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </>
      )}
      {loading && !initialLoading ? (
        <span className="activity-loading" role="status">
          <i aria-hidden="true" />
          <span className="visually-hidden">{t("기록 갱신 중")}</span>
        </span>
      ) : null}
    </section>
  );
}

/**
 * This week's focus time and completions under today's list. The focus time
 * uses the activity view's format so the two screens read the same, and the
 * link opens that view on the same week.
 */
export function WeeklySummary({
  report,
  onOpenActivity,
}: {
  report: Report;
  onOpenActivity(): void;
}) {
  useI18n();
  return (
    <section className="weekly-summary" aria-label={t("이번 주 요약")}>
      <h2>{t("이번 주")}</h2>
      <p className="weekly-summary-values">
        <span>
          {t("집중 {duration}", {
            duration: formatDuration(report.total_seconds),
          })}
        </span>
        <span>
          {t("완료 {count}개", {
            count: formatNumber(report.completed_tasks),
          })}
        </span>
      </p>
      <button
        type="button"
        className="weekly-summary-link"
        onClick={onOpenActivity}
      >
        {t("기록 보기")}
      </button>
    </section>
  );
}
