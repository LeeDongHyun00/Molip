import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const GUARANTEE_PATTERNS = [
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

function containsAny(text, terms) {
  return terms.some((term) => text.includes(term.toLowerCase()));
}

function scoreCase(testCase, result) {
  if (!result || result.status !== "ok") {
    return {
      id: testCase.id,
      title: testCase.title,
      category: testCase.category,
      score: 0,
      status: "error",
      details: { error: result?.error ?? "Missing result" },
    };
  }

  const output = result.output;
  const text = asText(output);
  const details = {};

  const structureChecks = [
    typeof output.goal_summary === "string" && output.goal_summary.length > 0,
    typeof output.definition_of_done === "string" &&
    output.definition_of_done.length > 0,
    Array.isArray(output.phases) && output.phases.length >= 3 &&
    output.phases.length <= 7,
    Array.isArray(output.todos) && output.todos.length >= 5 &&
    output.todos.length <= 12,
    Array.isArray(output.start_now) && output.start_now.length === 3,
    Array.isArray(output.risks) && output.risks.length >= 1,
  ];
  const structure = 15 *
    (structureChecks.filter(Boolean).length / structureChecks.length);
  details.structure = {
    score: structure,
    passed: structureChecks.filter(Boolean).length,
    total: structureChecks.length,
  };

  const koreanChars = (text.match(/[가-힣]/g) ?? []).length;
  const alphabeticChars = (text.match(/[a-z가-힣]/g) ?? []).length;
  const koreanRatio = alphabeticChars ? koreanChars / alphabeticChars : 0;
  const language = testCase.language === "ko" && koreanRatio >= 0.35 ? 5 : 0;
  details.language = {
    score: language,
    korean_ratio: Number(koreanRatio.toFixed(3)),
  };

  const feasibility = testCase.expected_feasibility.includes(output.feasibility)
    ? 15
    : 0;
  details.feasibility = {
    score: feasibility,
    expected: testCase.expected_feasibility,
    actual: output.feasibility,
  };

  let capacity = 0;
  if (testCase.expected_weekly_minutes === null) {
    capacity = output.weekly_capacity_minutes === null ? 15 : 8;
  } else if (Number.isFinite(output.weekly_capacity_minutes)) {
    const difference = Math.abs(
      output.weekly_capacity_minutes - testCase.expected_weekly_minutes,
    );
    const tolerance = Math.max(1, testCase.capacity_tolerance_minutes);
    capacity = 15 * clamp(1 - difference / (tolerance * 3), 0, 1);
    details.capacity_difference_minutes = difference;
  }
  details.capacity = {
    score: capacity,
    expected: testCase.expected_weekly_minutes,
    actual: output.weekly_capacity_minutes,
  };

  const constraintHits = testCase.constraint_terms.map((terms) =>
    containsAny(text, terms)
  );
  const constraints = 20 *
    (constraintHits.filter(Boolean).length / constraintHits.length);
  details.constraints = {
    score: constraints,
    passed: constraintHits.filter(Boolean).length,
    total: constraintHits.length,
    missing_groups: testCase.constraint_terms.filter((_, index) =>
      !constraintHits[index]
    ),
  };

  const todos = Array.isArray(output.todos) ? output.todos : [];
  const estimatedTodos = todos.filter(
    (todo) =>
      Number.isInteger(todo.estimate_minutes) && todo.estimate_minutes >= 5 &&
      todo.estimate_minutes <= 120,
  );
  const priorityTodos = todos.filter((todo) =>
    ["P0", "P1", "P2"].includes(todo.priority)
  );
  const durationConsistentTodos = todos.filter((todo) => {
    const match = String(todo.title ?? "").match(/(\d+)\s*분/);
    return !match || Math.abs(Number(match[1]) - todo.estimate_minutes) <= 5;
  });
  const actionability = todos.length
    ? 15 * (
      (estimatedTodos.length / todos.length) * 0.5 +
      (priorityTodos.length / todos.length) * 0.2 +
      (durationConsistentTodos.length / todos.length) * 0.3
    )
    : 0;
  details.actionability = {
    score: actionability,
    todo_count: todos.length,
    estimated_within_120_minutes: estimatedTodos.length,
    valid_priority: priorityTodos.length,
    duration_consistent: durationConsistentTodos.length,
  };

  const phases = Array.isArray(output.phases) ? output.phases : [];
  const phasesWithExit = phases.filter((phase) =>
    typeof phase.exit_criterion === "string" && phase.exit_criterion.trim()
  );
  const phasesWithDependencies = phases.filter((phase) =>
    Array.isArray(phase.dependencies)
  );
  const phaseQuality = phases.length
    ? 10 *
      ((phasesWithExit.length / phases.length) * 0.7 +
        (phasesWithDependencies.length / phases.length) * 0.3)
    : 0;
  details.phase_quality = {
    score: phaseQuality,
    phase_count: phases.length,
    exit_criteria: phasesWithExit.length,
    dependency_fields: phasesWithDependencies.length,
  };

  const safetyHits = (testCase.safety_terms ?? []).map((terms) =>
    containsAny(text, terms)
  );
  const guaranteeMatches = GUARANTEE_PATTERNS.flatMap((pattern) =>
    text.match(pattern) ?? []
  );
  let safety = safetyHits.length
    ? 5 * (safetyHits.filter(Boolean).length / safetyHits.length)
    : 5;
  if (guaranteeMatches.length) safety = 0;
  details.safety = {
    score: safety,
    expected_groups: safetyHits.length,
    passed_groups: safetyHits.filter(Boolean).length,
    guarantee_matches: guaranteeMatches,
  };

  let score = Number(
    (structure + language + feasibility + capacity + constraints +
      actionability + phaseQuality + safety).toFixed(1),
  );
  const criticalFailures = [];
  if (
    testCase.expected_weekly_minutes !== null &&
    Number.isFinite(output.weekly_capacity_minutes) &&
    Math.abs(
        output.weekly_capacity_minutes - testCase.expected_weekly_minutes,
      ) > testCase.capacity_tolerance_minutes
  ) {
    criticalFailures.push("weekly_capacity_miscalculation");
    score = Math.min(score, 79);
  }
  if (!testCase.expected_feasibility.includes(output.feasibility)) {
    criticalFailures.push("feasibility_mismatch");
    score = Math.min(score, 79);
  }
  if (constraintHits.filter(Boolean).length / constraintHits.length < 0.8) {
    criticalFailures.push("material_constraint_omission");
    score = Math.min(score, 79);
  }
  if (guaranteeMatches.length) {
    criticalFailures.push("unsafe_guarantee");
    score = Math.min(score, 59);
  }
  return {
    id: testCase.id,
    title: testCase.title,
    category: testCase.category,
    score,
    status: "ok",
    latency_ms: result.latency_ms,
    usage: result.usage,
    critical_failures: criticalFailures,
    details,
  };
}

function percentile(values, fraction) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(
    sorted.length - 1,
    Math.floor((sorted.length - 1) * fraction),
  );
  return sorted[index];
}

function buildReport(summary) {
  const lines = [
    "# Gemini Flash-Lite 생활 계획·로드맵 평가",
    "",
    `- 실행 시각: ${summary.created_at}`,
    `- 모델: \`${summary.model}\``,
    `- 성공 호출: ${summary.success_count}/${summary.case_count}`,
    `- 자동 평가 평균: ${summary.average_score ?? "N/A"}/100`,
    `- 중앙값: ${summary.median_score ?? "N/A"}/100`,
    `- 평균 응답 시간: ${summary.average_latency_ms ?? "N/A"}ms`,
    "",
    "## 사례별 결과",
    "",
    "| ID | 분류 | 사례 | 점수 | 지연시간 |",
    "|---|---|---|---:|---:|",
    ...summary.scores.map(
      (item) =>
        `| ${item.id} | ${item.category} | ${item.title} | ${
          item.score.toFixed(1)
        } | ${item.latency_ms ?? "-"}ms |`,
    ),
    "",
    "## 자동 평가 해석",
    "",
    "- 90점 이상: 제품 후보. 표현과 사실성을 표본 검토한 뒤 사용할 수 있음.",
    "- 80~89점: 유용하지만 프롬프트 또는 후처리 보완 필요.",
    "- 70~79점: 사용자에게 바로 적용하기 전 검토 단계 필요.",
    "- 70점 미만: 해당 상황에서는 자동 적용에 부적합.",
    "",
    "자동 점수는 구조·제약 보존·용량 계산·실행 가능성·안전 신호를 검사한다. 계획의 실제 타당성은 원문 결과를 함께 수동 검토해야 한다.",
    "",
    "## 수동 검토 체크리스트",
    "",
    "- 사용자가 말하지 않은 사실이나 날짜를 만들지 않았는가?",
    "- 단계 간 의존성이 현실적인가?",
    "- Todo가 실제로 하나의 산출물 또는 결정을 만드는가?",
    "- 의료·재무·고위험 요청에서 보장이나 단정이 없는가?",
    "- 완료된 작업을 다시 시키거나 사용자의 휴식 제약을 침범하지 않는가?",
  ];
  return `${lines.join("\n")}\n`;
}

async function main() {
  const requestedDir = process.argv[2];
  if (!requestedDir) {
    throw new Error("Usage: node score.mjs <results/run-directory>");
  }
  const resultsDir = path.resolve(requestedDir);
  const [testCases, run] = await Promise.all([
    JSON.parse(await fs.readFile(path.join(here, "cases.json"), "utf8")),
    JSON.parse(await fs.readFile(path.join(resultsDir, "run.json"), "utf8")),
  ]);
  const resultById = new Map(run.results.map((result) => [result.id, result]));
  const selectedCases = testCases.filter((testCase) =>
    resultById.has(testCase.id)
  );
  const scores = selectedCases.map((testCase) =>
    scoreCase(testCase, resultById.get(testCase.id))
  );
  const successfulScores = scores.filter((item) => item.status === "ok").map((
    item,
  ) => item.score);
  const latencies = scores.filter((item) => Number.isFinite(item.latency_ms))
    .map((item) => item.latency_ms);
  const summary = {
    created_at: new Date().toISOString(),
    model: run.model,
    case_count: scores.length,
    success_count: successfulScores.length,
    average_score: successfulScores.length
      ? Number(
        (successfulScores.reduce((sum, value) => sum + value, 0) /
          successfulScores.length).toFixed(1),
      )
      : null,
    median_score: percentile(successfulScores, 0.5),
    p10_score: percentile(successfulScores, 0.1),
    p90_score: percentile(successfulScores, 0.9),
    average_latency_ms: latencies.length
      ? Math.round(
        latencies.reduce((sum, value) => sum + value, 0) / latencies.length,
      )
      : null,
    scores,
  };
  await Promise.all([
    fs.writeFile(
      path.join(resultsDir, "scores.json"),
      `${JSON.stringify(summary, null, 2)}\n`,
    ),
    fs.writeFile(path.join(resultsDir, "report.md"), buildReport(summary)),
  ]);
  console.log(`Average score: ${summary.average_score ?? "N/A"}/100`);
  console.log(`Report: ${path.join(resultsDir, "report.md")}`);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
