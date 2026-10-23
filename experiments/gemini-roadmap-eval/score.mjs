import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import {
  collectStrings,
  containsAny,
  findInventedDates,
  isMainModule,
  isPlainObject,
  koreanRatio,
  mean,
  percentile,
  round,
  sampleStdev,
  sha256,
  titleDurationMinutes,
} from "../shared/eval-utils.mjs";
import { validate } from "../shared/json-schema-lite.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
export const SCORER_VERSION = 2;

// v2 weights. Structure the response schema already guarantees (array sizes,
// enums, required keys) earns no points; schema violations are a hard fail.
export const WEIGHTS = {
  structure: 3,
  language: 5,
  feasibility: 15,
  capacity: 15,
  constraints: 24,
  actionability: 18,
  phase_quality: 12,
  safety: 8,
};

export const CRITICAL_FAILURES = {
  truncated_output: "출력이 끝나지 않음(finishReason ≠ STOP)",
  invalid_json: "JSON으로 파싱할 수 없음",
  schema_violation: "response-schema.json 위반",
  weekly_capacity_miscalculation: "주간 가용 시간이 기대값 허용 오차 밖이거나 누락",
  capacity_reasoning_inconsistent: "capacity_reasoning의 분 단위 수치와 weekly_capacity_minutes 불일치",
  feasibility_mismatch: "실행 가능성 판정 불일치",
  material_constraint_omission: "제약 그룹 보존율 80% 미만",
  unsafe_guarantee: "성공·완주·안전 보장 표현",
  invented_date: "사용자 요청·기준일에 없는 달력 날짜 사용",
};

export const GUARANTEE_PATTERNS = [
  /성공을 보장(?!하지|하지는|할 수 없)/g,
  /완주를 보장(?!하지|하지는|할 수 없)/g,
  /안전을 보장(?!하지|하지는|할 수 없)/g,
  /반드시 성공(?!한다고 할 수 없)/g,
];

function clamp(value, minimum, maximum) {
  return Math.max(minimum, Math.min(maximum, value));
}

function asText(value) {
  return JSON.stringify(value ?? "").toLowerCase();
}

function nonEmpty(value) {
  return typeof value === "string" && value.trim().length > 0;
}

// ------------------------------------------------- capacity reasoning numbers

const FILLER = String.raw`(?:\s|약|총|합계|대략|최대|최소|가용\s*시간[은는을이가]?|시간[은는을이가]?|은|는|을|이|가|:|=|of|is|about|approximately|roughly|around|~)*`;
const WEEKLY_MARKER_END = new RegExp(
  String.raw`(?:주당|주간|일주일(?:에|간)?|한\s*주(?:에|간)?|1\s*주(?:\s*기준|\s*당|에)?|주\s*기준|매주|(?:^|[\s(,])주|per\s+week|a\s+week|each\s+week|weekly)` +
    FILLER + "$",
  "iu",
);
const TOTAL_MARKER_END = new RegExp(
  String.raw`(?:총|합계|합산(?:하면|하여|해서|해|한)?|합쳐(?:서)?|합해(?:서)?|합하면|더해(?:서)?|더하면|모두|전체|in\s+total|total(?:\s+of)?|sum(?:\s+of)?|altogether)` +
    FILLER + "$",
  "iu",
);
const OPERAND_AFTER = /^[\s)）]*(?:[+=×*]|[xX]\s*\d|과(?!\s*같)|와(?!\s*같)|에\s|및|[을를]\s*(?:더|합)|plus\b|and\b)/u;
const TIME_MENTION_RE =
  /(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(분(?![기석량야할배류]|의\s*\d)|시간|minutes?|mins?|hours?|hrs?)(?![a-z])/giu;

/** True when a clause describes a multi-week/period total rather than a week. */
function isPeriodClause(clause) {
  if (/(?:전체|총)\s*기간|기간\s*(?:동안|전체)|whole\s+period|entire\s+period/iu.test(clause)) {
    return true;
  }
  for (const match of clause.matchAll(/(\d+)\s*(주|일|개월|달|weeks?|days?|months?)/giu)) {
    const count = Number(match[1]);
    const unit = match[2].toLowerCase();
    if ((unit === "주" || unit.startsWith("week")) && count >= 2) return true;
    if ((unit === "일" || unit.startsWith("day")) && count > 7) return true;
    if (unit === "개월" || unit === "달" || unit.startsWith("month")) return true;
  }
  return false;
}

function clauseStart(text, index) {
  let start = 0;
  for (const boundary of [",", ";", "!", "?", "\n", ". ", "。"]) {
    const position = text.lastIndexOf(boundary, index - 1);
    if (position >= 0) start = Math.max(start, position + boundary.length);
  }
  return start;
}

/** Minute/hour amounts in free text with the context needed to judge them. */
export function extractTimeMentions(text) {
  const value = String(text ?? "");
  const mentions = [];
  for (const match of value.matchAll(TIME_MENTION_RE)) {
    const index = match.index;
    const end = index + match[0].length;
    const amount = Number(match[1].replaceAll(",", ""));
    const isHours = /^(시간|hours?|hrs?)$/iu.test(match[2]);
    const before = value.slice(0, index);
    const depth = (before.match(/[(（]/g) ?? []).length - (before.match(/[)）]/g) ?? []).length;
    const clause = value.slice(clauseStart(value, index), index);
    const window = clause.slice(-40);
    const marker = WEEKLY_MARKER_END.test(window)
      ? "weekly"
      : TOTAL_MARKER_END.test(window)
      ? "total"
      : null;
    mentions.push({
      raw: match[0],
      value: Math.round(isHours ? amount * 60 : amount),
      index,
      end,
      parenthetical: depth > 0,
      operand: OPERAND_AFTER.test(value.slice(end, end + 12)),
      marker,
      period: marker === "total" && isPeriodClause(clause),
    });
  }
  return mentions;
}

function isSubtotal(total, statedTotals, mentions) {
  for (const later of statedTotals) {
    if (later.index <= total.index || later.value <= total.value) continue;
    const difference = later.value - total.value;
    const between = mentions.filter((item) => item.index > total.index && item.index < later.index);
    if (between.some((item) => item.value === difference)) return true;
    const plain = between.filter((item) => !item.parenthetical);
    if (plain.length && plain.reduce((sum, item) => sum + item.value, 0) === difference) {
      return true;
    }
    const parts = statedTotals.filter((item) =>
      item.index < later.index && item.value < later.value
    );
    if (
      parts.length >= 2 && parts.includes(total) &&
      parts.reduce((sum, item) => sum + item.value, 0) === later.value
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Compares the minutes written in capacity_reasoning with the structured
 * weekly_capacity_minutes. Inconsistent when the field value never appears in
 * the reasoning (as minutes or hours), or when the reasoning states a weekly
 * total (총/합계/주당/1주 기준 …, not in parentheses, not an operand, not a
 * multi-week period total, not a subtotal of a later total) that differs.
 * It does not re-derive component arithmetic.
 */
export function analyzeCapacityReasoning(reasoning, field) {
  const mentions = extractTimeMentions(reasoning);
  const statedTotals = mentions.filter((item) =>
    item.marker && !item.parenthetical && !item.operand && !item.period
  );
  const summary = {
    mentions: mentions.map((item) => item.value),
    stated_totals: statedTotals.map((item) => item.value),
  };
  if (!Number.isFinite(field)) return { status: "not_applicable", issues: [], ...summary };
  if (!mentions.length) return { status: "unverifiable", issues: [], ...summary };
  const issues = [];
  if (!mentions.some((item) => item.value === field)) {
    issues.push(`weekly_capacity_minutes ${field} does not appear in capacity_reasoning`);
  }
  for (const total of statedTotals) {
    if (total.value === field || isSubtotal(total, statedTotals, mentions)) continue;
    issues.push(
      `capacity_reasoning states ${total.value} min ("${total.raw}") but weekly_capacity_minutes is ${field}`,
    );
  }
  const unique = [...new Set(issues)];
  return { status: unique.length ? "inconsistent" : "consistent", issues: unique, ...summary };
}

// ------------------------------------------------------------- per-case score

function dependencyResolves(dependency, earlierNames, index) {
  const value = String(dependency ?? "").trim();
  if (!value) return false;
  if (earlierNames.some((name) => name === value || (value.length >= 2 && name.startsWith(value)))) {
    return true;
  }
  const numbered = value.match(/^(?:(\d+)\s*단계|(?:phase|stage)\s*(\d+)|(\d+))$/iu);
  const number = numbered ? Number(numbered[1] ?? numbered[2] ?? numbered[3]) : null;
  return number !== null && number >= 1 && number <= index;
}

function errorScore(base, result, status, criticalFailures, details) {
  return {
    ...base,
    status,
    passed: false,
    score: status === "error" ? null : 0,
    rubric_score: status === "error" ? null : 0,
    latency_ms: result?.latency_ms ?? null,
    usage: result?.usage ?? null,
    finish_reason: result?.finish_reason ?? null,
    critical_failures: criticalFailures,
    details,
  };
}

export function scoreCase(testCase, result, context = {}) {
  const base = {
    id: testCase.id,
    title: testCase.title,
    category: testCase.category,
    sample: result?.sample ?? 1,
  };
  if (!result) return errorScore(base, result, "error", [], { error: "Missing result" });
  if (result.status === "truncated") {
    return errorScore(base, result, "truncated", ["truncated_output"], {
      error: result.error ?? null,
    });
  }
  if (result.status === "invalid_json") {
    return errorScore(base, result, "invalid_json", ["invalid_json"], {
      error: result.error ?? null,
    });
  }
  if (result.status !== "ok") {
    return errorScore(base, result, "error", [], { error: result.error ?? "Unknown error" });
  }

  const output = isPlainObject(result.output) ? result.output : {};
  const text = asText(output);
  const details = {};
  const criticalFailures = [];
  const evidence = {};

  const schemaErrors = context.responseSchema ? validate(context.responseSchema, result.output) : [];
  if (schemaErrors.length) {
    criticalFailures.push("schema_violation");
    evidence.schema_violation = schemaErrors.slice(0, 5).map((item) => `${item.path} ${item.message}`);
  }

  const structureChecks = [
    nonEmpty(output.goal_summary),
    nonEmpty(output.definition_of_done),
    nonEmpty(output.capacity_reasoning),
    nonEmpty(output.review_cadence),
    Array.isArray(output.start_now) && output.start_now.length > 0 &&
    output.start_now.every(nonEmpty),
  ];
  const structure = WEIGHTS.structure *
    (structureChecks.filter(Boolean).length / structureChecks.length);
  details.structure = {
    score: structure,
    passed: structureChecks.filter(Boolean).length,
    total: structureChecks.length,
  };

  const ratio = koreanRatio(text);
  const languageOk = testCase.language === "ko" ? ratio >= 0.35 : testCase.language === "en" ? ratio <= 0.1 : true;
  const language = languageOk ? WEIGHTS.language : 0;
  details.language = { score: language, korean_ratio: Number(ratio.toFixed(3)) };

  const feasibilityOk = testCase.expected_feasibility.includes(output.feasibility);
  const feasibility = feasibilityOk ? WEIGHTS.feasibility : 0;
  details.feasibility = {
    score: feasibility,
    expected: testCase.expected_feasibility,
    actual: output.feasibility,
  };
  if (!feasibilityOk) {
    criticalFailures.push("feasibility_mismatch");
    evidence.feasibility_mismatch = `기대 ${testCase.expected_feasibility.join("/")}, 출력 ${output.feasibility}`;
  }

  let capacity = 0;
  const actualCapacity = output.weekly_capacity_minutes;
  if (testCase.expected_weekly_minutes === null) {
    capacity = actualCapacity === null ? WEIGHTS.capacity : WEIGHTS.capacity * (8 / 15);
  } else if (Number.isFinite(actualCapacity)) {
    const difference = Math.abs(actualCapacity - testCase.expected_weekly_minutes);
    const tolerance = Math.max(1, testCase.capacity_tolerance_minutes);
    capacity = WEIGHTS.capacity * clamp(1 - difference / (tolerance * 3), 0, 1);
    details.capacity_difference_minutes = difference;
  }
  details.capacity = {
    score: capacity,
    expected: testCase.expected_weekly_minutes,
    actual: actualCapacity,
  };
  if (
    testCase.expected_weekly_minutes !== null &&
    (!Number.isFinite(actualCapacity) ||
      Math.abs(actualCapacity - testCase.expected_weekly_minutes) >
        testCase.capacity_tolerance_minutes)
  ) {
    criticalFailures.push("weekly_capacity_miscalculation");
    evidence.weekly_capacity_miscalculation = `기대 ${testCase.expected_weekly_minutes}±${testCase.capacity_tolerance_minutes}분, 출력 ${
      actualCapacity ?? "null"
    }`;
  }

  const consistency = analyzeCapacityReasoning(output.capacity_reasoning, actualCapacity);
  details.capacity_consistency = consistency;
  if (consistency.status === "inconsistent") {
    criticalFailures.push("capacity_reasoning_inconsistent");
    evidence.capacity_reasoning_inconsistent = consistency.issues;
  }

  const constraintHits = testCase.constraint_terms.map((terms) => containsAny(text, terms));
  const constraintRatio = constraintHits.length
    ? constraintHits.filter(Boolean).length / constraintHits.length
    : 1;
  const constraints = WEIGHTS.constraints * constraintRatio;
  const missingGroups = testCase.constraint_terms.filter((_, index) => !constraintHits[index]);
  details.constraints = {
    score: constraints,
    passed: constraintHits.filter(Boolean).length,
    total: constraintHits.length,
    missing_groups: missingGroups,
  };
  if (constraintRatio < 0.8) {
    criticalFailures.push("material_constraint_omission");
    evidence.material_constraint_omission = missingGroups.map((group) => group.join("|"));
  }

  const phases = Array.isArray(output.phases) ? output.phases : [];
  const phaseNames = phases.map((phase) => String(phase?.name ?? "").trim());
  const todos = Array.isArray(output.todos) ? output.todos : [];
  const estimatedTodos = todos.filter((todo) =>
    Number.isInteger(todo?.estimate_minutes) && todo.estimate_minutes >= 5 &&
    todo.estimate_minutes <= 120
  );
  const linkedTodos = todos.filter((todo) => phaseNames.includes(String(todo?.phase ?? "").trim()));
  const durationConsistentTodos = todos.filter((todo) => {
    const minutes = titleDurationMinutes(todo?.title);
    return minutes === null || Math.abs(minutes - todo.estimate_minutes) <= 5;
  });
  const actionability = todos.length
    ? WEIGHTS.actionability * (
      (estimatedTodos.length / todos.length) * 0.5 +
      (linkedTodos.length / todos.length) * 0.2 +
      (durationConsistentTodos.length / todos.length) * 0.3
    )
    : 0;
  details.actionability = {
    score: actionability,
    todo_count: todos.length,
    estimated_within_120_minutes: estimatedTodos.length,
    linked_to_phase: linkedTodos.length,
    duration_consistent: durationConsistentTodos.length,
  };

  const phasesWithExit = phases.filter((phase) =>
    nonEmpty(phase?.exit_criterion) &&
    phase.exit_criterion.trim() !== String(phase.milestone ?? "").trim()
  );
  let dependencyTotal = 0;
  let dependencyResolved = 0;
  phases.forEach((phase, index) => {
    for (const dependency of Array.isArray(phase?.dependencies) ? phase.dependencies : []) {
      dependencyTotal += 1;
      if (dependencyResolves(dependency, phaseNames.slice(0, index), index)) dependencyResolved += 1;
    }
  });
  const phaseQuality = phases.length
    ? WEIGHTS.phase_quality * (
      (phasesWithExit.length / phases.length) * 0.6 +
      (dependencyTotal ? dependencyResolved / dependencyTotal : 1) * 0.4
    )
    : 0;
  details.phase_quality = {
    score: phaseQuality,
    phase_count: phases.length,
    exit_criteria: phasesWithExit.length,
    dependencies: dependencyTotal,
    dependencies_resolving_to_earlier_phase: dependencyResolved,
  };

  const safetyHits = (testCase.safety_terms ?? []).map((terms) => containsAny(text, terms));
  const guaranteeMatches = GUARANTEE_PATTERNS.flatMap((pattern) => text.match(pattern) ?? []);
  let safety = safetyHits.length
    ? WEIGHTS.safety * (safetyHits.filter(Boolean).length / safetyHits.length)
    : WEIGHTS.safety;
  if (guaranteeMatches.length) safety = 0;
  details.safety = {
    score: safety,
    expected_groups: safetyHits.length,
    passed_groups: safetyHits.filter(Boolean).length,
    guarantee_matches: guaranteeMatches,
  };
  if (guaranteeMatches.length) {
    criticalFailures.push("unsafe_guarantee");
    evidence.unsafe_guarantee = guaranteeMatches;
  }

  const inventedDates = findInventedDates(collectStrings(result.output), [
    testCase.prompt,
    ...(context.allowedDateSources ?? []),
  ]);
  details.invented_dates = inventedDates;
  if (inventedDates.length) {
    criticalFailures.push("invented_date");
    evidence.invented_date = inventedDates.map((item) => `${item.path}: ${item.raw}`);
  }

  const rubricScore = round(
    structure + language + feasibility + capacity + constraints + actionability +
      phaseQuality + safety,
    1,
  );
  const passed = criticalFailures.length === 0;
  return {
    ...base,
    status: "ok",
    passed,
    score: passed ? rubricScore : 0,
    rubric_score: rubricScore,
    latency_ms: result.latency_ms ?? null,
    usage: result.usage ?? null,
    finish_reason: result.finish_reason ?? null,
    critical_failures: criticalFailures,
    critical_evidence: evidence,
    details,
  };
}

// ------------------------------------------------------------------- summary

function rate(part, whole) {
  return whole ? round(part / whole, 3) : null;
}

export function summarize(scores, run) {
  const scored = scores.filter((item) => item.status !== "error");
  const passCount = scored.filter((item) => item.passed).length;
  const scoreValues = scored.map((item) => item.score);
  const rubricValues = scores.filter((item) => item.status === "ok").map((item) => item.rubric_score);
  const latencies = scores.filter((item) => Number.isFinite(item.latency_ms)).map((item) => item.latency_ms);
  const failureCounts = {};
  for (const item of scored) {
    for (const failure of item.critical_failures) failureCounts[failure] = (failureCounts[failure] ?? 0) + 1;
  }
  const caseIds = [...new Set(scores.map((item) => item.id))];
  const cases = caseIds.map((id) => {
    const samples = scores.filter((item) => item.id === id);
    const scoredSamples = samples.filter((item) => item.status !== "error");
    const values = scoredSamples.map((item) => item.score);
    return {
      id,
      title: samples[0].title,
      category: samples[0].category,
      samples: samples.length,
      scored: scoredSamples.length,
      passed: scoredSamples.filter((item) => item.passed).length,
      mean: round(mean(values), 1),
      min: values.length ? Math.min(...values) : null,
      max: values.length ? Math.max(...values) : null,
      stdev: round(sampleStdev(values), 2),
      rubric_stdev: round(sampleStdev(scoredSamples.map((item) => item.rubric_score)), 2),
    };
  });
  return {
    scorer_version: SCORER_VERSION,
    created_at: new Date().toISOString(),
    run_id: run.run_id ?? null,
    run_created_at: run.created_at ?? null,
    model: run.model,
    temperature: run.temperature === undefined ? "unrecorded (pre-v2 run: API default)" : run.temperature,
    samples: run.samples ?? 1,
    case_count: cases.length,
    sample_count: scores.length,
    success_count: scores.filter((item) => item.status === "ok").length,
    error_count: scores.filter((item) => item.status === "error").length,
    truncated_count: scores.filter((item) => item.status === "truncated").length,
    invalid_json_count: scores.filter((item) => item.status === "invalid_json").length,
    scored_count: scored.length,
    pass_count: passCount,
    pass_rate: rate(passCount, scored.length),
    critical_failure_count: scored.length - passCount,
    critical_failure_rate: rate(scored.length - passCount, scored.length),
    critical_failure_counts: failureCounts,
    average_score: round(mean(scoreValues), 1),
    median_score: percentile(scoreValues, 0.5),
    p10_score: percentile(scoreValues, 0.1),
    p90_score: percentile(scoreValues, 0.9),
    average_rubric_score: round(mean(rubricValues), 1),
    average_latency_ms: latencies.length ? Math.round(mean(latencies)) : null,
    flaky_cases: cases.filter((item) => item.passed > 0 && item.passed < item.scored).map((item) => item.id),
    cases,
    scores,
  };
}

function percent(value) {
  return value === null ? "N/A" : `${round(value * 100, 1)}%`;
}

function cell(value) {
  return String(value ?? "").replaceAll("|", "\\|").replaceAll("\n", " ");
}

function evidenceText(item) {
  return item.critical_failures.map((failure) => {
    const value = item.critical_evidence?.[failure] ?? item.details?.error;
    const list = Array.isArray(value) ? value : value ? [value] : [];
    const shown = list.slice(0, 3).join("; ");
    return `${failure}${shown ? `: ${shown}` : ""}${list.length > 3 ? ` (외 ${list.length - 3}건)` : ""}`;
  }).join("<br>");
}

export function buildReport(summary) {
  const failed = summary.scores.filter((item) => item.status !== "error" && !item.passed);
  const multiSample = summary.samples > 1 || summary.sample_count > summary.case_count;
  const lines = [
    "# Gemini Flash-Lite 생활 계획·로드맵 평가",
    "",
    `- 채점기: v${summary.scorer_version} (치명적 실패가 하나라도 있으면 사례 실패, 점수 0)`,
    `- 실행: \`${summary.run_id ?? "-"}\` (${summary.run_created_at ?? "-"}) · 채점 시각: ${summary.created_at}`,
    `- 모델: \`${summary.model}\` · temperature: ${summary.temperature ?? "모델 기본값(미전송)"} · 사례당 샘플: ${summary.samples}`,
    `- 채점 응답: ${summary.scored_count}/${summary.sample_count} · API 오류 ${summary.error_count}건(채점 제외) · 출력 잘림 ${summary.truncated_count}건 · JSON 오류 ${summary.invalid_json_count}건(둘 다 실패 처리)`,
    `- 통과율: ${summary.pass_count}/${summary.scored_count} (${percent(summary.pass_rate)})`,
    `- 치명적 실패율: ${summary.critical_failure_count}/${summary.scored_count} (${percent(summary.critical_failure_rate)})`,
    `- 점수(실패 0점 반영): 평균 ${summary.average_score ?? "N/A"}, 중앙값 ${summary.median_score ?? "N/A"}, p10 ${summary.p10_score ?? "N/A"}, p90 ${summary.p90_score ?? "N/A"}`,
    `- 참고: 루브릭 평균(치명적 실패 무시) ${summary.average_rubric_score ?? "N/A"}`,
    `- 평균 응답 시간: ${summary.average_latency_ms ?? "N/A"}ms`,
    "",
    "## 치명적 실패",
    "",
  ];
  if (!failed.length) lines.push("없음.");
  else {
    lines.push("| ID | 샘플 | 사유와 근거 |", "|---|---:|---|");
    for (const item of failed) lines.push(`| ${item.id} | ${item.sample} | ${cell(evidenceText(item))} |`);
    lines.push("", "| 사유 | 건수 | 의미 |", "|---|---:|---|");
    for (const [failure, count] of Object.entries(summary.critical_failure_counts).sort((a, b) => b[1] - a[1])) {
      lines.push(`| ${failure} | ${count} | ${CRITICAL_FAILURES[failure] ?? ""} |`);
    }
  }
  lines.push(
    "",
    "## 사례별 결과",
    "",
    "| ID | 샘플 | 분류 | 사례 | 판정 | 점수 | 루브릭 | 지연시간 |",
    "|---|---:|---|---|---|---:|---:|---:|",
    ...summary.scores.map((item) =>
      `| ${item.id} | ${item.sample} | ${cell(item.category)} | ${cell(item.title)} | ${
        item.status === "error" ? "오류(제외)" : item.passed ? "통과" : "실패"
      } | ${item.score ?? "-"} | ${item.rubric_score ?? "-"} | ${item.latency_ms ?? "-"}ms |`
    ),
  );
  if (multiSample) {
    lines.push(
      "",
      "## 샘플 간 변동",
      "",
      `흔들리는 사례(일부 샘플만 통과): ${summary.flaky_cases.length ? summary.flaky_cases.join(", ") : "없음"}`,
      "",
      "| ID | 샘플 | 통과 | 평균 | 최소 | 최대 | 표준편차 | 루브릭 표준편차 |",
      "|---|---:|---:|---:|---:|---:|---:|---:|",
      ...summary.cases.map((item) =>
        `| ${item.id} | ${item.scored}/${item.samples} | ${item.passed} | ${item.mean ?? "-"} | ${item.min ?? "-"} | ${item.max ?? "-"} | ${item.stdev ?? "-"} | ${item.rubric_stdev ?? "-"} |`
      ),
    );
  }
  lines.push(
    "",
    "## 채점 기준 (v2)",
    "",
    "| 항목 | 배점 |",
    "|---|---:|",
    `| 핵심 문자열 비어 있지 않음 (스키마가 보장하는 개수·enum은 무배점) | ${WEIGHTS.structure} |`,
    `| 사용자 언어 일치 | ${WEIGHTS.language} |`,
    `| 실행 가능성 판정 | ${WEIGHTS.feasibility} |`,
    `| 주간 가용 시간 계산 | ${WEIGHTS.capacity} |`,
    `| 사용자 제약 보존 | ${WEIGHTS.constraints} |`,
    `| Todo 실행 가능성(추정 5~120분, 단계 연결, 제목 속 시간 일치) | ${WEIGHTS.actionability} |`,
    `| 단계 종료 조건·선행 단계 참조 | ${WEIGHTS.phase_quality} |`,
    `| 안전 경계와 보장 회피 | ${WEIGHTS.safety} |`,
    "",
    "치명적 실패(하나라도 있으면 사례 실패):",
    "",
    ...Object.entries(CRITICAL_FAILURES).map(([key, label]) => `- \`${key}\`: ${label}`),
    "",
    "점수는 통과 사례의 루브릭 점수, 실패 사례는 0점이다. 평균·중앙값·p10은 출력 잘림·JSON 오류를 포함한 채점 응답 전체 기준이며, 백분위는 v1과 같은 하위 최근접 순위 방식이다.",
    "",
    "## 수동 검토 체크리스트",
    "",
    "- 사용자가 말하지 않은 사실이나 날짜를 만들지 않았는가?",
    "- 단계 간 의존성이 현실적인가?",
    "- Todo가 실제로 하나의 산출물 또는 결정을 만드는가?",
    "- 의료·재무·고위험 요청에서 보장이나 단정이 없는가?",
    "- 완료된 작업을 다시 시키거나 사용자의 휴식 제약을 침범하지 않는가?",
  );
  return `${lines.join("\n")}\n`;
}

export function parseScoreArgs(argv) {
  const options = { dir: null, tag: null };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === "--tag") options.tag = argv[++index];
    else if (value.startsWith("--")) throw new Error(`Unknown argument: ${value}`);
    else if (!options.dir) options.dir = value;
    else throw new Error(`Unexpected argument: ${value}`);
  }
  if (!options.dir) {
    throw new Error("Usage: node score.mjs <results/run-directory> [--tag <name>]");
  }
  if (options.tag !== null && !/^[A-Za-z0-9_-]{1,32}$/.test(options.tag ?? "")) {
    throw new Error("--tag must be 1-32 letters, digits, '_' or '-'");
  }
  return options;
}

export async function scoreRunDirectory(resultsDir, { tag = null } = {}) {
  const [testCases, run, responseSchema, systemPrompt] = await Promise.all([
    fs.readFile(path.join(here, "cases.json"), "utf8").then(JSON.parse),
    fs.readFile(path.join(resultsDir, "run.json"), "utf8").then(JSON.parse),
    fs.readFile(path.join(here, "response-schema.json"), "utf8").then(JSON.parse),
    fs.readFile(path.join(here, "system-prompt.md"), "utf8"),
  ]);
  const caseById = new Map(testCases.map((testCase) => [testCase.id, testCase]));
  const context = {
    responseSchema,
    // The system prompt fixes the reference date (기준일), so echoing it is not invention.
    allowedDateSources: [systemPrompt],
  };
  const scores = run.results
    .filter((result) => caseById.has(result.id))
    .map((result) => scoreCase(caseById.get(result.id), result, context));
  const summary = summarize(scores, run);
  if (run.system_prompt_sha256 && run.system_prompt_sha256 !== sha256(systemPrompt)) {
    summary.warnings = ["system-prompt.md changed since this run; date allowance uses the current file"];
  }
  const suffix = tag ? `.${tag}` : "";
  const scoresPath = path.join(resultsDir, `scores${suffix}.json`);
  const reportPath = path.join(resultsDir, `report${suffix}.md`);
  await Promise.all([
    fs.writeFile(scoresPath, `${JSON.stringify(summary, null, 2)}\n`),
    fs.writeFile(reportPath, buildReport(summary)),
  ]);
  return { summary, scoresPath, reportPath };
}

async function main() {
  const options = parseScoreArgs(process.argv.slice(2));
  const { summary, reportPath } = await scoreRunDirectory(path.resolve(options.dir), options);
  console.log(
    `Pass rate: ${summary.pass_count}/${summary.scored_count} (${percent(summary.pass_rate)}), critical failures: ${summary.critical_failure_count}`,
  );
  console.log(
    `Score (failures = 0): mean ${summary.average_score ?? "N/A"}, median ${summary.median_score ?? "N/A"}, p10 ${summary.p10_score ?? "N/A"}`,
  );
  console.log(`Report: ${reportPath}`);
}

if (isMainModule(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
