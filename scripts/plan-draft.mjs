// Local runner for the plan generation core.
//
//   node scripts/plan-draft.mjs "8주 동안 영어 회화... 평일 하루 60분"
//   node scripts/plan-draft.mjs --file goal.txt --start 2026-10-26 --json
//
// Uses ANTHROPIC_API_KEY from the environment or the repo's .env.local (or the
// Antigravity CLI login with --provider agy). Runs
// the same TypeScript module the Edge Function uses, loaded through Vite so it
// works on the Node version CI pins. Each run is one paid API call; send only
// synthetic goals or your own.

import { readFile } from "node:fs/promises";
import process from "node:process";
import { createServer } from "vite";
import { agyProvider, claudeApiProvider } from "../experiments/shared/plan-providers.mjs";

const CORE = "/supabase/functions/_shared/plan-draft/index.ts";

function usage() {
  return [
    "Usage: node scripts/plan-draft.mjs [goal] [options]",
    "",
    "  --file <path>       Read the goal from a file (otherwise argument or stdin)",
    "  --start <date>      Plan start date, YYYY-MM-DD (default: today in --timezone)",
    "  --timezone <tz>     Time zone for the default start date (default: Asia/Seoul)",
    "  --model <id>        Model (api: the core's DEFAULT_PLAN_MODEL; agy: a Flash-Lite slug from agy models)",
    "  --effort <level>    low, medium or high, api only (default: the core's DEFAULT_PLAN_EFFORT)",
    "  --provider <name>   api (ANTHROPIC_API_KEY, default) or agy (Antigravity CLI login)",
    '  --answer <field=value>  Intake answer, repeatable (availability="평일 하루 30분", period="4주 동안")',
    "  --json              Print the full draft as JSON",
  ].join("\n");
}

export function parseArgs(argv) {
  const options = { goal: null, file: null, start: null, timezone: "Asia/Seoul", model: null, effort: null, provider: "api", answers: {}, json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === "--file") options.file = argv[++index];
    else if (value === "--start") options.start = argv[++index];
    else if (value === "--timezone") options.timezone = argv[++index];
    else if (value === "--model") options.model = argv[++index];
    else if (value === "--provider") options.provider = argv[++index];
    else if (value === "--answer") {
      const answer = argv[++index];
      const match = answer?.match(/^(availability|period)=(.*)$/s);
      if (!match) throw new Error('--answer must be availability=<text> or period=<text>');
      options.answers[match[1]] = match[2];
    }
    else if (value === "--effort") options.effort = argv[++index];
    else if (value === "--json") options.json = true;
    else if (value === "--help" || value === "-h") options.help = true;
    else if (value.startsWith("--")) throw new Error(`Unknown option: ${value}`);
    else if (options.goal === null) options.goal = value;
    else throw new Error("Pass the goal as a single quoted argument");
  }
  return options;
}

async function readApiKey() {
  if (process.env.ANTHROPIC_API_KEY) return process.env.ANTHROPIC_API_KEY;
  try {
    const text = await readFile(new URL("../.env.local", import.meta.url), "utf8");
    const match = text.match(/^\s*(?:export\s+)?ANTHROPIC_API_KEY\s*=\s*(.*)$/m);
    return match ? match[1].trim().replace(/^(['"])(.*)\1$/, "$2") : "";
  } catch {
    return "";
  }
}

async function readStdin() {
  if (process.stdin.isTTY) return "";
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

function today(timeZone) {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" })
    .format(new Date());
}

const VERDICT = { feasible: "가능", tight: "빠듯함", infeasible: "기간 안에 어려움" };
const BASIS = { capacity: "시간 계산", scope: "시간 정보 없음, 범위 판단" };

export function formatDraft(draft) {
  const { plan, analysis } = draft;
  const lines = [`프로젝트: ${plan.project.name}`];
  lines.push(
    [
      `주간 가용 시간: ${analysis.weekly_capacity_minutes ?? "알 수 없음"}분`,
      `할 일 합계: ${analysis.total_minutes}분`,
      `판정: ${VERDICT[analysis.feasibility]} (${BASIS[analysis.feasibility_basis]})`,
      `예상 종료: ${analysis.projected_end_date ?? "미정"}`,
    ].join(" | "),
  );
  if (analysis.availability_summary) lines.push(`가용 시간: ${analysis.availability_summary}`);
  if (analysis.window_end_date) {
    lines.push(`기간 끝: ${analysis.window_end_date} | 기간 안 가용 시간: ${analysis.window_capacity_minutes}분`);
  }
  if (analysis.scope.reason) lines.push(`범위 판단: ${analysis.scope.level} | ${analysis.scope.reason}`);
  plan.stages.forEach((stage, index) => {
    const period = stage.start_date ? ` (${stage.start_date} ~ ${stage.target_date})` : "";
    lines.push("", `[단계 ${index + 1}] ${stage.title}${period}`);
    for (const task of stage.tasks) {
      lines.push(`  ${task.scheduled_date ?? "날짜 미정  "}  ${String(task.estimate_minutes).padStart(3)}분  ${task.title}`);
    }
  });
  for (const [label, items] of [
    ["경고", analysis.warnings],
    ["질문", analysis.questions],
    ["운영 규칙", analysis.rules],
    ["가정", analysis.assumptions],
    ["안전 안내", analysis.safety_notes],
  ]) {
    if (items.length) lines.push("", `${label}:`, ...items.map((item) => `  - ${item}`));
  }
  lines.push(
    "",
    `모델: ${draft.model} | 프롬프트: ${draft.prompt_version} | 토큰 입력 ${draft.usage.input_tokens}, 출력 ${draft.usage.output_tokens}`,
  );
  return lines.join("\n");
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(usage());
    return;
  }
  const goal = options.file
    ? await readFile(options.file, "utf8")
    : options.goal ?? await readStdin();
  if (!goal.trim()) throw new Error(`No goal given.\n\n${usage()}`);
  if (!["api", "agy"].includes(options.provider)) throw new Error("--provider must be api or agy");
  const vite = await createServer({ appType: "custom", logLevel: "silent", server: { middlewareMode: true } });
  try {
    const core = await vite.ssrLoadModule(CORE);
    const composed = core.composeGoal(goal, options.answers);
    // Keep stdout machine-readable in --json mode.
    console.error(`사전 확인: ${JSON.stringify(core.assessGoal(composed), null, 2)}`);
    const apiKey = options.provider === "api" ? await readApiKey() : "";
    if (options.provider === "api" && !apiKey) {
      throw new Error("Set ANTHROPIC_API_KEY in the environment or .env.local, or use --provider agy");
    }
    try {
      const provider = options.provider === "agy"
        ? await agyProvider({ core, model: options.model ?? undefined })
        : claudeApiProvider({ core, apiKey, model: options.model ?? undefined, effort: options.effort ?? undefined });
      const draft = await provider.generate(composed, options.start ?? today(options.timezone));
      console.log(options.json ? JSON.stringify(draft, null, 2) : formatDraft(draft));
    } catch (error) {
      if (error instanceof core.PlanModelError) {
        console.error(`생성 실패 (${error.kind}${error.retryable ? ", 다시 시도 가능" : ""}): ${error.message}`);
        process.exitCode = 1;
        return;
      }
      throw error;
    }
  } finally {
    await vite.close();
  }
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
