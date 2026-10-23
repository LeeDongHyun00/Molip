import { addIsoDate, shiftReportAnchor } from "./domain.js";
import { intlLocale, translate as t } from "./i18nRuntime.js";
import { dateTimeFormat } from "./intlCache.js";

const REPORT_PERIODS = new Set(["day", "week", "month"]);

/**
 * @param {string} value
 * @returns {{year:number, month:number, day:number}|null}
 */
function parseIsoDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year
    || date.getUTCMonth() + 1 !== month
    || date.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

/** @param {number} value */
function twoDigits(value) {
  return String(value).padStart(2, "0");
}

/**
 * Use one stable representative for each report interval. This prevents, for
 * example, two dates in the same week from producing duplicate cache entries.
 *
 * @param {"day"|"week"|"month"} period
 * @param {string} anchor
 */
export function canonicalReportAnchor(period, anchor) {
  const parsed = parseIsoDate(anchor);
  if (!REPORT_PERIODS.has(period) || !parsed) return anchor;
  if (period === "day") return anchor;
  if (period === "month") {
    return `${parsed.year}-${twoDigits(parsed.month)}-01`;
  }

  const weekday = new Date(Date.UTC(
    parsed.year,
    parsed.month - 1,
    parsed.day,
  )).getUTCDay();
  const daysSinceMonday = weekday === 0 ? 6 : weekday - 1;
  return addIsoDate(anchor, -daysSinceMonday);
}

/**
 * @param {"day"|"week"|"month"} period
 * @param {string} anchor
 */
export function reportCacheKey(period, anchor) {
  return `${period}:${canonicalReportAnchor(period, anchor)}`;
}

/**
 * Return only the day/week/month cache entries touched by a mutation. Passing
 * both the previous and next scheduled dates safely covers task moves without
 * discarding unrelated report history.
 *
 * @param {...(string|null|undefined)} dates
 */
export function affectedReportCacheKeys(...dates) {
  const keys = new Set();
  for (const date of dates) {
    if (typeof date !== "string" || !parseIsoDate(date)) continue;
    for (const period of REPORT_PERIODS) {
      keys.add(reportCacheKey(period, date));
    }
  }
  return [...keys];
}

/**
 * Return the center period first, then alternately walk backward and forward.
 * The default radius intentionally stays at one: current, previous, next.
 * Larger plans remain available to explicit, user-driven pagination but should
 * not be used for eager background fetching.
 *
 * @param {"day"|"week"|"month"} period
 * @param {string} centerAnchor
 * @param {number} [radius]
 */
export function reportPrefetchPlan(period, centerAnchor, radius = 1) {
  const center = canonicalReportAnchor(period, centerAnchor);
  if (
    !REPORT_PERIODS.has(period)
    || !parseIsoDate(center)
    || !Number.isInteger(radius)
    || radius < 0
  ) {
    return [];
  }

  const offsets = [0];
  for (let distance = 1; distance <= radius; distance += 1) {
    offsets.push(-distance, distance);
  }

  return offsets.map((offset) => {
    const anchor = canonicalReportAnchor(
      period,
      shiftReportAnchor(center, period, offset),
    );
    return {
      offset,
      anchor,
      key: reportCacheKey(period, anchor),
    };
  });
}

/**
 * @param {"day"|"week"|"month"} period
 * @param {string} centerAnchor
 * @param {number} [radius]
 */
export function reportPrefetchAnchors(period, centerAnchor, radius = 1) {
  return reportPrefetchPlan(period, centerAnchor, radius)
    .map(({ anchor }) => anchor);
}

/**
 * @param {string} value
 */
function shortDate(value) {
  const parsed = parseIsoDate(value);
  if (!parsed) return value;
  return dateTimeFormat(intlLocale(), {
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day)));
}

/**
 * @param {string} start
 * @param {string} end
 */
function weekRangeLabel(start, end) {
  const startParts = parseIsoDate(start);
  const endParts = parseIsoDate(end);
  if (!startParts || !endParts) return `${start}–${end}`;
  if (startParts.year !== endParts.year) {
    return t("{startYear}년 {startDate}–{endYear}년 {endDate}", {
      startYear: startParts.year,
      startDate: shortDate(start),
      endYear: endParts.year,
      endDate: shortDate(end),
    });
  }
  if (startParts.month !== endParts.month) {
    return t("{year}년 {startDate}–{endDate}", {
      year: startParts.year,
      startDate: shortDate(start),
      endDate: shortDate(end),
    });
  }
  return t("{year}년 {month}월 {startDay}일–{endDay}일", {
    year: startParts.year,
    month: startParts.month,
    startDay: startParts.day,
    endDay: endParts.day,
  });
}

const CURRENT_LABELS = {
  day: "오늘",
  week: "이번 주",
  month: "이번 달",
};

const PREVIOUS_LABELS = {
  day: "어제",
  week: "지난 주",
  month: "지난 달",
};

const NEXT_LABELS = {
  day: "내일",
  week: "다음 주",
  month: "다음 달",
};

/**
 * Produce a navigation label that keeps the temporal relationship and exact
 * date visible. The exact date/range prevents a stale "오늘" label after
 * moving between periods.
 *
 * @param {"day"|"week"|"month"} period
 * @param {string} anchor
 * @param {string} today
 */
export function reportNavigationLabel(period, anchor, today) {
  const canonicalAnchor = canonicalReportAnchor(period, anchor);
  const canonicalToday = canonicalReportAnchor(period, today);
  if (
    !REPORT_PERIODS.has(period)
    || !parseIsoDate(canonicalAnchor)
    || !parseIsoDate(canonicalToday)
  ) {
    return anchor;
  }

  let relation = "";
  if (canonicalAnchor === canonicalToday) {
    relation = t(CURRENT_LABELS[period]);
  } else if (
    canonicalAnchor
    === canonicalReportAnchor(period, shiftReportAnchor(canonicalToday, period, -1))
  ) {
    relation = t(PREVIOUS_LABELS[period]);
  } else if (
    canonicalAnchor
    === canonicalReportAnchor(period, shiftReportAnchor(canonicalToday, period, 1))
  ) {
    relation = t(NEXT_LABELS[period]);
  }

  let range;
  if (period === "day") {
    const parsed = parseIsoDate(canonicalAnchor);
    range = t("{year}년 {date}", {
      year: parsed.year,
      date: shortDate(canonicalAnchor),
    });
  } else if (period === "week") {
    range = weekRangeLabel(canonicalAnchor, addIsoDate(canonicalAnchor, 6));
  } else {
    const parsed = parseIsoDate(canonicalAnchor);
    range = t("{year}년 {month}월", {
      year: parsed.year,
      month: parsed.month,
    });
  }

  return relation ? `${relation} · ${range}` : range;
}
