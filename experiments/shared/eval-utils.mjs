// Shared helpers for the roadmap eval harnesses in experiments/*-roadmap-eval.
// Dependency-free so each harness runs with a plain `node` invocation.
import { createHash } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

/** True when `importMetaUrl` is the script node was started with. */
export function isMainModule(importMetaUrl) {
  if (!process.argv[1]) return false;
  try {
    return fileURLToPath(importMetaUrl) === fs.realpathSync(path.resolve(process.argv[1]));
  } catch {
    return false;
  }
}

/**
 * Loads KEY=value lines into process.env without overriding variables that are
 * already set. Set EVAL_SKIP_ENV_FILE=1 to skip (used by the hermetic tests).
 */
export async function loadEnvFile(filePath) {
  if (process.env.EVAL_SKIP_ENV_FILE === "1") return;
  try {
    const contents = await fsp.readFile(filePath, "utf8");
    for (const rawLine of contents.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
      if (!match || process.env[match[1]]) continue;
      let value = match[2].trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      process.env[match[1]] = value;
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

export function sha256(text) {
  return createHash("sha256").update(text).digest("hex");
}

export function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export async function mapWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length);
  let nextIndex = 0;
  async function runWorker() {
    while (true) {
      const current = nextIndex;
      nextIndex += 1;
      if (current >= items.length) return;
      results[current] = await worker(items[current], current);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, () => runWorker()),
  );
  return results;
}

/** Parses a Retry-After header (seconds or HTTP date); null when absent/invalid. */
export function parseRetryAfterMs(value, nowMs = Date.now()) {
  if (value === null || value === undefined || value === "") return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const dateMs = Date.parse(value);
  return Number.isNaN(dateMs) ? null : Math.max(0, dateMs - nowMs);
}

function describeError(error) {
  const cause = error?.cause?.code ?? error?.cause?.message;
  return `${error?.name ?? "Error"}: ${error?.message ?? String(error)}${
    cause ? ` (${cause})` : ""
  }`;
}

/**
 * POSTs JSON and retries transport failures, HTTP 408/429/5xx and non-JSON 2xx
 * bodies with exponential backoff (honouring Retry-After, capped at 60 s).
 * Never retries other 4xx responses. Model-output problems (truncation, invalid
 * JSON) are the caller's concern and are deliberately not retried here.
 *
 * Resolves to { kind: "ok" | "http_error" | "network_error" | "invalid_body", ... }.
 */
export async function postJsonWithRetry({
  url,
  headers,
  body,
  maxAttempts = 3,
  timeoutMs = 120_000,
  retryBaseMs = Number(process.env.EVAL_RETRY_BASE_MS ?? 1500),
  fetchImpl = globalThis.fetch,
}) {
  const backoff = (attempt) => retryBaseMs * 2 ** (attempt - 1);
  let last = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const startedAt = performance.now();
    let response;
    let rawText;
    try {
      response = await fetchImpl(url, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      rawText = await response.text();
    } catch (error) {
      // fetch() only rejects for transport-level failures (DNS, reset, abort,
      // timeout, interrupted body), all of which are worth retrying.
      last = { kind: "network_error", error: describeError(error), attempts: attempt };
      if (attempt < maxAttempts) {
        await sleep(backoff(attempt));
        continue;
      }
      return last;
    }
    const latencyMs = Math.round(performance.now() - startedAt);
    let payload = null;
    try {
      payload = JSON.parse(rawText);
    } catch {
      payload = null;
    }
    if (!response.ok) {
      last = {
        kind: "http_error",
        status: response.status,
        payload,
        body_excerpt: payload ? undefined : rawText.slice(0, 500),
        latencyMs,
        attempts: attempt,
      };
      const retryable = response.status === 408 || response.status === 429 ||
        response.status >= 500;
      if (retryable && attempt < maxAttempts) {
        const retryAfter = parseRetryAfterMs(response.headers.get("retry-after"));
        await sleep(Math.min(retryAfter ?? backoff(attempt), 60_000));
        continue;
      }
      return last;
    }
    if (payload === null) {
      last = {
        kind: "invalid_body",
        status: response.status,
        body_excerpt: rawText.slice(0, 500),
        latencyMs,
        attempts: attempt,
      };
      if (attempt < maxAttempts) {
        await sleep(backoff(attempt));
        continue;
      }
      return last;
    }
    return { kind: "ok", status: response.status, payload, latencyMs, attempts: attempt };
  }
  return last;
}

// ---------------------------------------------------------------- statistics

export function round(value, digits = 1) {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function mean(values) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

/** Lower nearest-rank percentile; identical to the v1 scorer so numbers compare. */
export function percentile(values, fraction) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * fraction));
  return sorted[index];
}

/** Sample standard deviation (n - 1); null below two values. */
export function sampleStdev(values) {
  if (values.length < 2) return null;
  const average = mean(values);
  const variance = values.reduce((sum, value) => sum + (value - average) ** 2, 0) /
    (values.length - 1);
  return Math.sqrt(variance);
}

// ---------------------------------------------------------------- text helpers

export function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Every string leaf with its JSON path, e.g. { path: "$.todos[0].title", text }. */
export function collectStrings(value, currentPath = "$", out = []) {
  if (typeof value === "string") out.push({ path: currentPath, text: value });
  else if (Array.isArray(value)) {
    value.forEach((item, index) => collectStrings(item, `${currentPath}[${index}]`, out));
  } else if (isPlainObject(value)) {
    for (const [key, item] of Object.entries(value)) {
      collectStrings(item, `${currentPath}.${key}`, out);
    }
  }
  return out;
}

export function containsAny(text, terms) {
  const haystack = String(text).toLowerCase();
  return terms.some((term) => haystack.includes(String(term).toLowerCase()));
}

/** Share of Hangul among letters (Hangul + Latin). */
export function koreanRatio(text) {
  const value = String(text);
  const korean = (value.match(/[가-힣]/g) ?? []).length;
  const letters = (value.match(/[A-Za-z가-힣]/g) ?? []).length;
  return letters ? korean / letters : 0;
}

/** 15–120 style duration in a title such as "영어 30분 학습" → 30 (minutes). */
export function titleDurationMinutes(title) {
  const match = String(title ?? "").match(/(\d+)\s*분(?![기석량야할배류])/u) ??
    String(title ?? "").match(/(\d+)\s*min(?:ute)?s?\b/i);
  return match ? Number(match[1]) : null;
}

// ---------------------------------------------------------------- calendar dates

const MONTH_NAMES = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};
const MONTH_TOKEN =
  "(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)";
const WEEKDAY_TOKEN =
  "(?:[월화수목금토일](?:요일)?|Mon|Tue|Tues|Wed|Thu|Thur|Thurs|Fri|Sat|Sun)";

function monthFromName(name) {
  return MONTH_NAMES[name.slice(0, 3).toLowerCase()];
}

// Ordered: earlier patterns win when matches overlap.
const DATE_PATTERNS = [
  {
    // 2026-08-02, 2026/8/2, 2026.08.02, 2026. 8. 2.
    re: /(?<!\d)(\d{4})\s*([-/.])\s*(\d{1,2})\s*\2\s*(\d{1,2})(?!\d)/gu,
    parts: (m) => [Number(m[1]), Number(m[3]), Number(m[4])],
  },
  {
    // 2026년 8월 2일, 8월 2일
    re: /(?:(\d{4})\s*년\s*)?(?<!\d)(\d{1,2})\s*월\s*(\d{1,2})\s*일/gu,
    parts: (m) => [m[1] ? Number(m[1]) : null, Number(m[2]), Number(m[3])],
  },
  {
    // 08/02/2026 (US order)
    re: /(?<![\d/])(\d{1,2})\/(\d{1,2})\/(\d{4})(?![\d/])/gu,
    parts: (m) => [Number(m[3]), Number(m[1]), Number(m[2])],
  },
  {
    // 8/2(토), 8/2 (Sat) — bare M/D is only treated as a date with a weekday
    // marker, because "1/2" or "3/4 완료" are usually fractions.
    re: new RegExp(
      String.raw`(?<![\d/])(\d{1,2})\/(\d{1,2})(?![\d/])\s*\(\s*${WEEKDAY_TOKEN}\.?\s*\)`,
      "giu",
    ),
    parts: (m) => [null, Number(m[1]), Number(m[2])],
  },
  {
    // August 2, 2026 / Aug 2 / August 2nd (capitalised to avoid the verb "may")
    re: new RegExp(
      String.raw`\b${MONTH_TOKEN}\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b(?:,?\s+(\d{4}))?`,
      "gu",
    ),
    parts: (m) => [m[3] ? Number(m[3]) : null, monthFromName(m[1]), Number(m[2])],
  },
  {
    // 2 August 2026 / 2nd Aug
    re: new RegExp(
      String.raw`\b(\d{1,2})(?:st|nd|rd|th)?\s+${MONTH_TOKEN}\b\.?(?:,?\s+(\d{4}))?`,
      "gu",
    ),
    parts: (m) => [m[3] ? Number(m[3]) : null, monthFromName(m[2]), Number(m[1])],
  },
];

function pad(value) {
  return String(value).padStart(2, "0");
}

/**
 * Explicit calendar dates in free text (ISO-like, Korean, US numeric, English
 * month names, and M/D with a weekday). Relative phrases such as "다음 주
 * 월요일", "1주차" or "this weekend" are intentionally not dates.
 */
export function findCalendarDates(text) {
  const value = String(text ?? "");
  const found = [];
  for (const pattern of DATE_PATTERNS) {
    for (const match of value.matchAll(pattern.re)) {
      const start = match.index;
      const end = start + match[0].length;
      if (found.some((item) => start < item.end && end > item.start)) continue;
      const [year, month, day] = pattern.parts(match);
      if (!(month >= 1 && month <= 12 && day >= 1 && day <= 31)) continue;
      found.push({
        raw: match[0].trim(),
        start,
        end,
        year,
        month,
        day,
        normalized: year ? `${year}-${pad(month)}-${pad(day)}` : `--${pad(month)}-${pad(day)}`,
      });
    }
  }
  return found.sort((a, b) => a.start - b.start);
}

function sameDate(a, b) {
  return a.month === b.month && a.day === b.day &&
    (a.year === null || b.year === null || a.year === b.year);
}

/**
 * Dates that appear in `strings` ({ path, text }[]) but in none of the
 * `allowedSources` texts (the user prompt, plus any reference date the harness
 * itself supplied). A year-less mention matches the same month/day.
 */
export function findInventedDates(strings, allowedSources) {
  const allowed = allowedSources.flatMap((source) => findCalendarDates(source));
  const invented = [];
  for (const { path: fieldPath, text } of strings) {
    for (const date of findCalendarDates(text)) {
      if (!allowed.some((candidate) => sameDate(candidate, date))) {
        invented.push({ path: fieldPath, raw: date.raw, normalized: date.normalized });
      }
    }
  }
  return invented;
}

/** Parses "--flag value" numbers with range checks; "omit" → null when allowed. */
export function parseNumberOption(name, raw, { integer = false, min, max, allowOmit = false }) {
  if (allowOmit && (raw === "omit" || raw === "none" || raw === "default")) return null;
  const value = Number(raw);
  if (
    raw === undefined || raw === "" || !Number.isFinite(value) ||
    (integer && !Number.isInteger(value)) ||
    (min !== undefined && value < min) || (max !== undefined && value > max)
  ) {
    throw new Error(
      `${name} must be ${integer ? "an integer" : "a number"} from ${min} to ${max}${
        allowOmit ? ' (or "omit")' : ""
      }; got ${JSON.stringify(raw)}`,
    );
  }
  return value;
}
