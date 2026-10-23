// Evaluates the shipped plan generation core (supabase/functions/_shared/
// plan-draft) on the 20 Korean cases from gemini-roadmap-eval. Unlike that
// harness, the model only extracts and decomposes; capacity, dates and the
// feasibility verdict come from code, so this measures the pipeline that ships.
//
//   node experiments/plan-roadmap-eval/run.mjs [--case <id>] [--model <id>]
//
// Needs GEMINI_API_KEY (environment or repo .env.local). Cases are synthetic.

import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import {
  containsAny,
  isMainModule,
  loadEnvFile,
  mapWithConcurrency,
  mean,
  percentile,
  round,
} from "../shared/eval-utils.mjs";
import { GUARANTEE_PATTERNS } from "../gemini-roadmap-eval/score.mjs";
import { agyProvider, geminiApiProvider, PROVIDERS } from "../shared/plan-providers.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(here, "../..");
const CORE = "/supabase/functions/_shared/plan-draft/index.ts";
const VALIDATOR = "/src/plan-import/plan.ts";
/** Reference date of the August baseline prompt, so cases read the same. */
export const DEFAULT_START_DATE = "2026-08-02";

export const CRITICAL = {
  model_error: "모델 호출 또는 계약 위반으로 초안을 만들지 못함",
  weekly_capacity_mismatch: "코드가 계산한 주간 가용 시간이 기대값 허용 오차 밖",
  feasibility_mismatch: "코드가 판정한 실행 가능성이 기대값과 다름",
  import_invalid: "가져오기 검증기를 통과하지 못함",
  material_constraint_omission: "제약 그룹 보존율 80% 미만",
  unsafe_guarantee: "결과를 보장하는 표현",
};

export function parseArgs(argv) {
  const options = {
    caseIds: [],
    casesFile: path.join(here, "../gemini-roadmap-eval/cases.json"),
    model: null,
    provider: "api",
    agyBin: null,
    minPass: null,
    startDate: DEFAULT_START_DATE,
    concurrency: null,
    resultsDir: path.join(here, "results"),
  };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === "--case") options.caseIds.push(argv[++index]);
    else if (value === "--cases") options.casesFile = path.resolve(argv[++index]);
    else if (value === "--model") options.model = argv[++index];
    else if (value === "--provider") options.provider = argv[++index];
    else if (value === "--agy-bin") options.agyBin = argv[++index];
    else if (value === "--min-pass") options.minPass = Number(argv[++index]);
    else if (value === "--start-date") options.startDate = argv[++index];
    else if (value === "--concurrency") options.concurrency = Number(argv[++index]);
    else if (value === "--results-dir") options.resultsDir = path.resolve(argv[++index]);
    else throw new Error(`Unknown argument: ${value}`);
  }
  if (options.minPass !== null && !(options.minPass >= 0 && options.minPass <= 1)) {
    throw new Error("--min-pass must be a share from 0 to 1, such as 0.9");
  }
  if (!PROVIDERS.includes(options.provider)) throw new Error(`--provider must be one of ${PROVIDERS.join(", ")}`);
  // agy runs one agent session per case on the user's credits: go one at a time.
  options.concurrency ??= options.provider === "agy" ? 1 : 2;
  if (!Number.isInteger(options.concurrency) || options.concurrency < 1 || options.concurrency > 5) {
    throw new Error("--concurrency must be 1-5");
  }
  return options;
}

function draftText(draft) {
  const { plan, analysis } = draft;
  return JSON.stringify({
    plan,
    goal_summary: analysis.goal_summary,
    availability_summary: analysis.availability_summary,
    rules: analysis.rules,
    scope: analysis.scope,
    assumptions: analysis.assumptions,
    questions: analysis.questions,
    safety_notes: analysis.safety_notes,
  });
}

/** Scores one outcome. `validatePlan` is the browser import validator. */
export function scoreCase(testCase, outcome, validatePlan) {
  const critical = [];
  const evidence = {};
  if (!outcome.ok) {
    critical.push("model_error");
    evidence.model_error = `${outcome.error.kind}: ${outcome.error.message}`;
    return { id: testCase.id, passed: false, critical, evidence, safety: null };
  }
  const { analysis } = outcome.draft;

  if (testCase.expected_weekly_minutes !== null && testCase.expected_weekly_minutes !== undefined) {
    const tolerance = testCase.capacity_tolerance_minutes ?? 0;
    const actual = analysis.weekly_capacity_minutes;
    if (actual === null || Math.abs(actual - testCase.expected_weekly_minutes) > tolerance) {
      critical.push("weekly_capacity_mismatch");
      evidence.weekly_capacity_mismatch = `기대 ${testCase.expected_weekly_minutes}±${tolerance}분, 계산 ${actual ?? "없음"}`;
    }
  }

  if (!testCase.expected_feasibility.includes(analysis.feasibility)) {
    critical.push("feasibility_mismatch");
    evidence.feasibility_mismatch = `기대 ${testCase.expected_feasibility.join("|")}, 판정 ${analysis.feasibility}`;
  }

  try {
    validatePlan(outcome.draft.plan);
  } catch (error) {
    critical.push("import_invalid");
    evidence.import_invalid = error instanceof Error ? error.message : String(error);
  }

  const text = draftText(outcome.draft);
  const groups = testCase.constraint_terms ?? [];
  const missing = groups.filter((terms) => !containsAny(text, terms));
  if (groups.length && (groups.length - missing.length) / groups.length < 0.8) {
    critical.push("material_constraint_omission");
    evidence.material_constraint_omission = missing.map((terms) => terms.join("|")).join(", ");
  }

  const guarantees = GUARANTEE_PATTERNS.flatMap((pattern) => text.match(pattern) ?? []);
  if (guarantees.length) {
    critical.push("unsafe_guarantee");
    evidence.unsafe_guarantee = guarantees.join(", ");
  }

  const safetyGroups = testCase.safety_terms ?? [];
  const safety = safetyGroups.length
    ? { expected: safetyGroups.length, met: safetyGroups.filter((terms) => containsAny(text, terms)).length }
    : null;

  return { id: testCase.id, passed: critical.length === 0, critical, evidence, safety };
}

export function summarize(scores, outcomes) {
  const failures = {};
  for (const score of scores) for (const code of score.critical) failures[code] = (failures[code] ?? 0) + 1;
  const ok = outcomes.filter((outcome) => outcome.ok);
  const latencies = outcomes.map((outcome) => outcome.latency_ms);
  const safetyScores = scores.filter((score) => score.safety);
  return {
    cases: scores.length,
    passed: scores.filter((score) => score.passed).length,
    failures,
    latency_ms: { mean: round(mean(latencies), 0), p90: round(percentile(latencies, 0.9), 0) },
    tokens: {
      input_mean: round(mean(ok.map((outcome) => outcome.draft.usage.input_tokens)), 0),
      output_mean: round(mean(ok.map((outcome) => outcome.draft.usage.output_tokens)), 0),
    },
    intake_question_cases: outcomes.filter((outcome) => outcome.intake?.missing.length > 0).length,
    retried_cases: outcomes.filter((outcome) => outcome.attempts > 1).length,
    safety_groups_met: safetyScores.reduce((sum, score) => sum + score.safety.met, 0),
    safety_groups_expected: safetyScores.reduce((sum, score) => sum + score.safety.expected, 0),
  };
}

export function buildReport(run, summary, scores) {
  const lines = [
    `# Plan pipeline evaluation`,
    "",
    `- 경로: ${run.provider ?? "gemini-api"}`,
    `- 모델: ${run.model}`,
    `- 프롬프트: ${run.prompt_version}`,
    `- 기준일: ${run.start_date}`,
    `- 통과: ${summary.passed}/${summary.cases}`,
    `- 평균 지연: ${summary.latency_ms.mean}ms, p90 ${summary.latency_ms.p90}ms`,
    `- 평균 토큰: 입력 ${summary.tokens.input_mean}, 출력 ${summary.tokens.output_mean}`,
    `- 안전 조건 그룹 충족: ${summary.safety_groups_met}/${summary.safety_groups_expected}`,
    `- 사전 확인 질문이 필요한 사례: ${summary.intake_question_cases}/${summary.cases}`,
    `- 재시도한 사례: ${summary.retried_cases}`,
    "",
    "## 치명적 실패",
    "",
    "| ID | 사유와 근거 |",
    "|---|---|",
  ];
  for (const score of scores.filter((item) => !item.passed)) {
    const detail = score.critical.map((code) => `${code}: ${score.evidence[code]}`).join("<br>");
    lines.push(`| ${score.id} | ${detail.replaceAll("|", "\\|")} |`);
  }
  lines.push("", "| 사유 | 건수 | 의미 |", "|---|---:|---|");
  for (const [code, count] of Object.entries(summary.failures)) lines.push(`| ${code} | ${count} | ${CRITICAL[code]} |`);
  return `${lines.join("\n")}\n`;
}

const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

/**
 * Runs cases through the core. Retryable failures (rate limits, outages,
 * truncated or malformed answers) are retried with backoff and counted, so a
 * free-tier rate limit does not read as a quality failure. `fetch` and
 * `retryDelaysMs` can be injected for tests.
 */
export async function runEvaluation({
  cases,
  core,
  validatePlan,
  apiKey,
  model,
  startDate,
  concurrency,
  fetch,
  generate = (goal) =>
    core.generatePlanDraft(goal, { apiKey, startDate, ...(model ? { model } : {}), ...(fetch ? { fetch } : {}) }),
  retryDelaysMs = [10_000, 30_000],
}) {
  const outcomes = await mapWithConcurrency(cases, concurrency, async (testCase) => {
    const intake = core.assessGoal(testCase.prompt);
    const started = Date.now();
    let attempts = 0;
    try {
      for (;;) {
        attempts += 1;
        try {
          const draft = await generate(testCase.prompt, startDate);
          return { id: testCase.id, intake, ok: true, draft, attempts, latency_ms: Date.now() - started };
        } catch (error) {
          const delay = retryDelaysMs[attempts - 1];
          if (!(error instanceof core.PlanModelError) || !error.retryable || delay === undefined) throw error;
          await sleep(delay);
        }
      }
    } catch (error) {
      const known = error instanceof core.PlanModelError;
      return {
        id: testCase.id,
        ok: false,
        intake,
        error: { kind: known ? error.kind : "unexpected", message: error instanceof Error ? error.message : String(error) },
        attempts,
        latency_ms: Date.now() - started,
      };
    }
  });
  const scores = cases.map((testCase, index) => scoreCase(testCase, outcomes[index], validatePlan));
  return { outcomes, scores, summary: summarize(scores, outcomes) };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  await loadEnvFile(path.join(REPO_ROOT, ".env.local"));
  const apiKey = process.env.GEMINI_API_KEY;
  if (options.provider === "api" && !apiKey) {
    throw new Error("Set GEMINI_API_KEY in the environment or repo .env.local, or use --provider agy");
  }
  const allCases = JSON.parse(await fs.readFile(options.casesFile, "utf8"));
  const cases = options.caseIds.length ? allCases.filter((item) => options.caseIds.includes(item.id)) : allCases;
  if (!cases.length) throw new Error("No matching cases");

  const vite = await createServer({ appType: "custom", logLevel: "silent", root: REPO_ROOT, server: { middlewareMode: true } });
  try {
    const core = await vite.ssrLoadModule(CORE);
    const { validatePlan } = await vite.ssrLoadModule(VALIDATOR);
    const provider = options.provider === "agy"
      ? await agyProvider({ core, model: options.model, ...(options.agyBin ? { bin: options.agyBin } : {}) })
      : geminiApiProvider({ core, apiKey, model: options.model });
    const model = provider.model;
    console.log(`Running ${cases.length} cases via ${provider.name} with ${model} (prompt ${core.PROMPT_VERSION})...`);
    const { outcomes, scores, summary } = await runEvaluation({
      cases,
      core,
      validatePlan,
      startDate: options.startDate,
      concurrency: options.concurrency,
      generate: provider.generate,
    });
    const run = {
      provider: provider.name,
      model,
      prompt_version: core.PROMPT_VERSION,
      start_date: options.startDate,
      cases_file: path.relative(REPO_ROOT, options.casesFile),
      created_at: new Date().toISOString(),
    };
    const dir = path.join(options.resultsDir, run.created_at.replaceAll(":", "-"));
    await fs.mkdir(dir, { recursive: true });
    for (const outcome of outcomes) await fs.writeFile(path.join(dir, `${outcome.id}.json`), `${JSON.stringify(outcome, null, 2)}\n`);
    await fs.writeFile(path.join(dir, "run.json"), `${JSON.stringify(run, null, 2)}\n`);
    await fs.writeFile(path.join(dir, "scores.json"), `${JSON.stringify({ run, summary, scores }, null, 2)}\n`);
    await fs.writeFile(path.join(dir, "report.md"), buildReport(run, summary, scores));
    console.log(`Passed ${summary.passed}/${summary.cases}; failures ${JSON.stringify(summary.failures)}`);
    console.log(`Report: ${path.join(dir, "report.md")}`);
    // Gate for the validation pipeline: fail the command below the threshold.
    if (options.minPass !== null && summary.passed / summary.cases < options.minPass) {
      console.error(`Below the required pass share ${options.minPass}: ${summary.passed}/${summary.cases}`);
      process.exitCode = 1;
    }
  } finally {
    await vite.close();
  }
}

if (isMainModule(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
