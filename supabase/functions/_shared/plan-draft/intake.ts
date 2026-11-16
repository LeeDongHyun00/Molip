// Shared, deterministic intake for the browser, Edge and local tools. Detect
// stated time amounts only; frequency alone must not imply available minutes.
import { LIMITS } from "./contract.ts";

export type IntakeField = "availability" | "period";
export interface IntakeQuestion {
  id: IntakeField;
  prompt: string;
  options: string[];
  allow_unknown: true;
}
export interface IntakeAssessment {
  has_duration: boolean;
  has_period: boolean;
  has_deadline: boolean;
  missing: IntakeField[];
  questions: IntakeQuestion[];
}

export const DURATION =
  // Second branch: "1h/day", the English hour abbreviation, digits only so
  // words that start with "h" do not count.
  /(?:\d+(?:[.,]\d+)?|한|두|세|네|다섯|여섯|일곱|여덟|아홉|열|반)\s*(?:시간|분|hours?|hrs?|minutes?|mins?)|\d+(?:\.\d+)?\s*h(?![a-z])/i;

/** "주 3회" says how often, not for how long. */
export function quoteStatesDuration(quote: string): boolean {
  return DURATION.test(quote);
}

const CALENDAR_DATE = new RegExp(
  [
    /\d{4}-\d{2}-\d{2}|\d{1,2}\s*월\s*\d{1,2}\s*일/.source,
    // "11/15 시험", "deadline 10/31": month/day with a slash. Bounded to real
    // months and days; a fraction such as "1/2" still reads as a date. No
    // lookbehind, so older Safari can still parse the browser bundle.
    /(?:^|[^\d/])(?:1[0-2]|0?[1-9])\/(?:3[01]|[12]\d|0?[1-9])(?![\d/])/.source,
  ].join("|"),
);
// "이번 주 안에": within the current week, a period without a date.
const RELATIVE_PERIOD =
  /이번\s*주말|이번\s*주\s*안에|이번\s*달|다음\s*달|올해|연말/;
const PERIOD = new RegExp(
  [
    /(?:\d+|한|두|세|네)\s*(?:주|일|개월|달|년)\s*(?:동안|안에|뒤|후|까지|남았|계획|로드맵)|(?:이틀|사흘|나흘)\s*(?:동안|안에|뒤|후|까지)|기간:\s*(?:\d+|한|두|세|네)\s*(?:주|일|개월|달|년)/
      .source,
    // Bare weeks or months in a fragment: "러닝 5km, 8주, 주말 1시간",
    // "하루 1시간. 3개월". Not when a word or number follows, so "1주차",
    // "2주에 한 번" (a frequency) and "3개월 할부" do not count. Days are left
    // out because "주 3일" is a frequency.
    /(?:\d+|한|두|세|네)\s*(?:주|개월|달)(?!\s*[가-힣\d])/.source,
    // "2주에 10kg": a period followed by a weight target.
    /(?:\d+|한|두|세|네)\s*(?:주|개월|달)\s*에\s*\d+(?:\.\d+)?\s*(?:kg|KG|킬로)/
      .source,
  ].join("|"),
);
// "in 6 weeks", "3 months": English periods. Days are left out because
// "3 days a week" is a frequency.
const ENGLISH_PERIOD = /\b\d+\s*(?:weeks?|months?)\b/i;
const DEADLINE =
  // "다음 달 말까지", "3월 말까지", "상반기까지", "올해 안에": ends of months,
  // half years and the year are deadlines; schedule.ts resolves them to dates.
  /(?:이번\s*주말|(?:이번\s*달|이달)\s*말?|(?:다음\s*달|담\s*달)\s*말?|올해\s*말?|연말|상반기|하반기|오늘|내일|모레|[월화수목금토일]요일|\d{1,2}\s*월\s*말?)\s*까지|올해\s*안에/;
// "TOEIC 850 by Nov": an English month deadline.
const ENGLISH_DEADLINE =
  /\bby\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i;

/** Missing fields produce at most one question each, in display order. */
export function assessGoal(goal: string): IntakeAssessment {
  // Clock minutes describe a time of day, not an amount the user can spend.
  // Keep the grounding helper unchanged for existing scheduling behavior.
  const has_duration = quoteStatesDuration(
    goal.replace(/\d+\s*시\s*\d+\s*분/g, ""),
  );
  const has_deadline = CALENDAR_DATE.test(goal) || DEADLINE.test(goal) ||
    ENGLISH_DEADLINE.test(goal);
  const has_period = has_deadline || PERIOD.test(goal) ||
    ENGLISH_PERIOD.test(goal) || RELATIVE_PERIOD.test(goal);
  const questions: IntakeQuestion[] = [];
  if (!has_duration) {
    questions.push({
      id: "availability",
      prompt: "언제, 얼마나 시간을 쓸 수 있나요",
      options: [
        "평일 하루 30분",
        "매일 15분",
        "평일 하루 1시간",
        "주말 하루 2시간",
        "주 3회 1시간",
      ],
      allow_unknown: true,
    });
  }
  if (!has_period) {
    questions.push({
      id: "period",
      prompt: "얼마나 오래, 또는 언제까지 할까요",
      options: ["2주 동안", "4주 동안", "8주 동안", "3개월 동안"],
      allow_unknown: true,
    });
  }
  return {
    has_duration,
    has_period,
    has_deadline,
    missing: questions.map(({ id }) => id),
    questions,
  };
}

/** Keep a declined/blank answer visible to the model without inventing a value. */
export function composeGoal(
  goal: string,
  answers: Partial<Record<IntakeField, string>>,
): string {
  const lines = [goal.trim()];
  for (const field of ["availability", "period"] as const) {
    const answer = answers[field];
    if (answer === undefined) continue;
    lines.push(
      `${field === "availability" ? "쓸 수 있는 시간" : "기간"}: ${
        answer.trim() || "미정"
      }`,
    );
  }
  const composed = lines.join("\n");
  if (composed.length > LIMITS.goalChars) {
    throw new RangeError(`목표는 ${LIMITS.goalChars}자 이내로 적어 주세요`);
  }
  return composed;
}
