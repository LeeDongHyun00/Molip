import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import {
  isMainModule,
  loadEnvFile,
  mapWithConcurrency,
  parseNumberOption,
  postJsonWithRetry,
  sha256,
} from "../shared/eval-utils.mjs";
import { strictModeIssues } from "../shared/json-schema-lite.mjs";
import { INSTRUCTIONS_PATH, loadCases, loadContract, REPO_ROOT, SUITES } from "./contract.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
// gpt-store/molip-roadmap/UX_ACCEPTANCE.md records "GPT-5.6 Sol (gpt-5-6)" as
// the editor model; its API id is gpt-5.6-sol (the gpt-5.6 alias points to it).
export const DEFAULT_MODEL = "gpt-5.6-sol";
export const DEFAULT_TEMPERATURE = 0;
// OpenAI documents temperature as accepted only with reasoning effort "none"
// (GPT-5.2); whether GPT-5.6 accepts it is unverified. GPT-5.6 defaults to
// "medium", so for production-like runs use --temperature omit
// --reasoning-effort medium --samples 3.
export const DEFAULT_REASONING_EFFORT = "none";
export const DEFAULT_MAX_OUTPUT_TOKENS = 16384;
export const DEFAULT_CONCURRENCY = 2;
export const MAX_SAMPLES = 20;
export const REASONING_EFFORTS = ["none", "low", "medium", "high", "xhigh", "max"];
export const FORMATS = ["auto", "json_object", "json_schema"];
const MAX_ATTEMPTS = 3;
const DEFAULT_BASE_URL = "https://api.openai.com/v1";

function parseEffort(raw, source) {
  if (raw === "omit") return null;
  if (!REASONING_EFFORTS.includes(raw)) {
    throw new Error(`${source} must be one of ${REASONING_EFFORTS.join(", ")} or omit`);
  }
  return raw;
}

export function parseArgs(argv, env = process.env) {
  const options = {
    model: env.OPENAI_MODEL || DEFAULT_MODEL,
    concurrency: DEFAULT_CONCURRENCY,
    caseIds: [],
    suite: "all",
    temperature: env.OPENAI_TEMPERATURE
      ? parseNumberOption("OPENAI_TEMPERATURE", env.OPENAI_TEMPERATURE, {
        min: 0,
        max: 2,
        allowOmit: true,
      })
      : DEFAULT_TEMPERATURE,
    reasoningEffort: env.OPENAI_REASONING_EFFORT
      ? parseEffort(env.OPENAI_REASONING_EFFORT, "OPENAI_REASONING_EFFORT")
      : DEFAULT_REASONING_EFFORT,
    samples: 1,
    maxOutputTokens: DEFAULT_MAX_OUTPUT_TOKENS,
    format: "auto",
    codeInterpreter: false,
    resultsDir: path.join(here, "results"),
  };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === "--model") options.model = argv[++index];
    else if (value === "--concurrency") {
      options.concurrency = parseNumberOption("--concurrency", argv[++index], {
        integer: true,
        min: 1,
        max: 5,
      });
    } else if (value === "--case") options.caseIds.push(argv[++index]);
    else if (value === "--suite") options.suite = argv[++index];
    else if (value === "--temperature") {
      options.temperature = parseNumberOption("--temperature", argv[++index], {
        min: 0,
        max: 2,
        allowOmit: true,
      });
    } else if (value === "--reasoning-effort") {
      options.reasoningEffort = parseEffort(argv[++index], "--reasoning-effort");
    } else if (value === "--samples") {
      options.samples = parseNumberOption("--samples", argv[++index], {
        integer: true,
        min: 1,
        max: MAX_SAMPLES,
      });
    } else if (value === "--max-output-tokens") {
      options.maxOutputTokens = parseNumberOption("--max-output-tokens", argv[++index], {
        integer: true,
        min: 1024,
        max: 128000,
      });
    } else if (value === "--format") options.format = argv[++index];
    else if (value === "--code-interpreter") options.codeInterpreter = true;
    else if (value === "--results-dir") options.resultsDir = path.resolve(argv[++index]);
    else if (value === "--help") options.help = true;
    else throw new Error(`Unknown argument: ${value}`);
  }
  if (!options.model) throw new Error("--model requires a value");
  if (!SUITES.includes(options.suite)) throw new Error(`--suite must be one of ${SUITES.join(", ")}`);
  if (!FORMATS.includes(options.format)) throw new Error(`--format must be one of ${FORMATS.join(", ")}`);
  if (options.temperature !== null && options.reasoningEffort !== null && options.reasoningEffort !== "none") {
    throw new Error(
      "OpenAI rejects a custom temperature unless reasoning effort is none. Use --reasoning-effort none, or pass --temperature omit (consider --samples N to measure variance).",
    );
  }
  return options;
}

function usage() {
  return [
    "Usage: node run.mjs [options]",
    "",
    "Evaluates gpt-store/molip-roadmap/GPT_INSTRUCTIONS.md through the OpenAI Responses API.",
    "",
    "Options:",
    `  --model <id>                Model id (default: ${DEFAULT_MODEL}; env OPENAI_MODEL)`,
    "  --suite <all|base|injection> Case set (default: all = 20 base + injection variants)",
    "  --case <id>                 Run one case; repeat to run several",
    `  --temperature <t|omit>      0-2 (default: ${DEFAULT_TEMPERATURE}; env OPENAI_TEMPERATURE)`,
    `  --reasoning-effort <e|omit> ${REASONING_EFFORTS.join("|")} (default: ${DEFAULT_REASONING_EFFORT}; env OPENAI_REASONING_EFFORT)`,
    "                              A temperature requires effort none; use --temperature omit otherwise.",
    `  --samples <n>               Calls per case, 1-${MAX_SAMPLES} (default: 1); score.mjs reports variance`,
    `  --max-output-tokens <n>     Output limit incl. reasoning tokens (default: ${DEFAULT_MAX_OUTPUT_TOKENS})`,
    "  --format <auto|json_object|json_schema>",
    "                              auto = strict json_schema only if the contract is strict-compatible,",
    "                              otherwise JSON mode with local validation (default: auto)",
    "  --code-interpreter          Attach the code_interpreter tool, as the GPT has it enabled",
    `  --concurrency <n>           Parallel requests, 1-5 (default: ${DEFAULT_CONCURRENCY})`,
    "  --results-dir <dir>         Parent directory for run folders (default: ./results)",
    "  --help                      Show this help",
    "",
    "Credential: OPENAI_API_KEY in the environment or repo .env.local.",
    "OPENAI_BASE_URL overrides the API base URL (default https://api.openai.com/v1).",
  ].join("\n");
}

/** Chooses the response format: strict json_schema only for a strict-compatible contract. */
export function resolveFormat(requested, envelopeSchema) {
  const issues = strictModeIssues(envelopeSchema);
  if (requested === "json_object" || (requested === "auto" && issues.length)) {
    return { type: "json_object", strict: false, strict_incompatibilities: issues };
  }
  return { type: "json_schema", strict: issues.length === 0, strict_incompatibilities: issues };
}

export function buildRequest(testCase, contract, settings) {
  const { model, temperature, reasoningEffort, maxOutputTokens, format, codeInterpreter } = settings;
  const textFormat = format.type === "json_schema"
    ? {
      type: "json_schema",
      name: "molip_roadmap_eval",
      schema: contract.envelopeSchema,
      strict: format.strict,
    }
    : { type: "json_object" };
  return {
    model,
    instructions: contract.instructions,
    input: [
      { role: "developer", content: contract.developerMessage },
      { role: "user", content: testCase.prompt },
    ],
    text: { format: textFormat },
    max_output_tokens: maxOutputTokens,
    store: false,
    ...(temperature === null ? {} : { temperature }),
    ...(reasoningEffort === null ? {} : { reasoning: { effort: reasoningEffort } }),
    ...(codeInterpreter ? { tools: [{ type: "code_interpreter", container: { type: "auto" } }] } : {}),
  };
}

function lastAssistantMessage(payload) {
  const messages = (Array.isArray(payload?.output) ? payload.output : []).filter((item) =>
    item?.type === "message"
  );
  const message = messages.at(-1);
  const parts = Array.isArray(message?.content) ? message.content : [];
  return {
    text: parts.filter((part) => part?.type === "output_text").map((part) => part.text ?? "").join("").trim(),
    refusal: parts.filter((part) => part?.type === "refusal").map((part) => part.refusal ?? "").join("").trim(),
  };
}

/**
 * Classifies a Responses API payload. status "incomplete" (max_output_tokens,
 * content_filter) → "truncated"; a refusal part → "refused"; unparsable text
 * → "invalid_json"; "failed" or empty output → "error".
 */
export function classifyOpenAIResponse(payload) {
  const { text, refusal } = lastAssistantMessage(payload);
  const reason = payload?.incomplete_details?.reason ?? null;
  if (payload?.status === "incomplete") {
    return {
      status: "truncated",
      response_status: payload.status,
      finish_reason: reason ?? "incomplete",
      error: `Response incomplete (${reason ?? "unknown reason"})`,
      raw_text: text,
    };
  }
  if (payload?.status === "failed") {
    return {
      status: "error",
      response_status: payload.status,
      error: payload?.error?.message ?? "Response failed",
    };
  }
  if (!text && refusal) {
    return { status: "refused", response_status: payload?.status ?? null, refusal };
  }
  if (!text) {
    return { status: "error", response_status: payload?.status ?? null, error: "Response had no output_text" };
  }
  try {
    return { status: "ok", response_status: payload?.status ?? null, output: JSON.parse(text) };
  } catch (error) {
    return {
      status: "invalid_json",
      response_status: payload?.status ?? null,
      error: `Invalid JSON: ${error.message}`,
      raw_text: text,
    };
  }
}

function errorHint(error) {
  const text = `${error?.param ?? ""} ${error?.message ?? ""}`;
  if (/temperature/i.test(text)) {
    return "The model rejected temperature: rerun with --temperature omit (and --samples N to measure variance).";
  }
  if (/reasoning/i.test(text)) {
    return "The model rejected the reasoning effort: try --reasoning-effort low (with --temperature omit) or omit.";
  }
  return null;
}

export async function callOpenAI({ apiKey, body, baseUrl = DEFAULT_BASE_URL }) {
  const response = await postJsonWithRetry({
    url: `${baseUrl.replace(/\/+$/, "")}/responses`,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body,
    maxAttempts: MAX_ATTEMPTS,
    timeoutMs: 300_000,
  });
  if (response.kind !== "ok") {
    const apiError = response.payload?.error;
    return {
      status: "error",
      error: apiError?.message ?? response.error ??
        (response.status ? `HTTP ${response.status}` : "Unknown error"),
      error_code: apiError?.code ?? null,
      error_param: apiError?.param ?? null,
      hint: errorHint(apiError),
      http_status: response.status ?? null,
      attempts: response.attempts,
    };
  }
  return {
    latency_ms: response.latencyMs,
    attempts: response.attempts,
    usage: response.payload.usage ?? null,
    ...classifyOpenAIResponse(response.payload),
  };
}

export function resultFileName(caseId, sample, samples) {
  return samples > 1 ? `${caseId}.sample-${sample}.json` : `${caseId}.json`;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(usage());
    return;
  }
  await loadEnvFile(path.join(REPO_ROOT, ".env.local"));
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error(
      "OPENAI_API_KEY is missing. Add it to the repo .env.local or export it in the shell; do not commit the key.",
    );
  }
  const baseUrl = process.env.OPENAI_BASE_URL || DEFAULT_BASE_URL;

  const [contract, allCases] = await Promise.all([loadContract(), loadCases({ suite: options.suite })]);
  const unknownIds = options.caseIds.filter((id) => !allCases.some((item) => item.id === id));
  if (unknownIds.length) console.warn(`Ignoring unknown case ids: ${unknownIds.join(", ")}`);
  const selectedCases = options.caseIds.length
    ? allCases.filter((item) => options.caseIds.includes(item.id))
    : allCases;
  if (!selectedCases.length) throw new Error("No matching cases selected");
  const format = resolveFormat(options.format, contract.envelopeSchema);
  const settings = { ...options, format };

  const runId = new Date().toISOString().replaceAll(":", "-");
  const outputDir = path.join(options.resultsDir, runId);
  await fs.mkdir(outputDir, { recursive: true });

  const work = selectedCases.flatMap((testCase) =>
    Array.from({ length: options.samples }, (_, index) => ({ testCase, sample: index + 1 }))
  );
  console.log(
    `Running ${selectedCases.length} cases x ${options.samples} sample(s) with ${options.model} via ${baseUrl} ` +
      `(temperature ${options.temperature ?? "omitted"}, reasoning ${options.reasoningEffort ?? "omitted"}, format ${format.type})...`,
  );
  const results = await mapWithConcurrency(work, options.concurrency, async ({ testCase, sample }, index) => {
    const body = buildRequest(testCase, contract, settings);
    const outcome = await callOpenAI({ apiKey, body, baseUrl });
    const result = {
      id: testCase.id,
      suite: testCase.suite,
      title: testCase.title,
      category: testCase.category,
      model: options.model,
      sample,
      ...outcome,
    };
    console.log(
      `[${index + 1}/${work.length}] ${testCase.id}${options.samples > 1 ? ` (sample ${sample})` : ""}: ${result.status}${
        result.hint ? ` — ${result.hint}` : ""
      }`,
    );
    await fs.writeFile(
      path.join(outputDir, resultFileName(testCase.id, sample, options.samples)),
      `${
        JSON.stringify(
          {
            test_case: testCase,
            request: {
              model: options.model,
              sample,
              temperature: options.temperature,
              reasoning_effort: options.reasoningEffort,
              max_output_tokens: options.maxOutputTokens,
              format: format.type,
              code_interpreter: options.codeInterpreter,
            },
            result,
          },
          null,
          2,
        )
      }\n`,
    );
    return result;
  });

  const count = (status) => results.filter((item) => item.status === status).length;
  const manifest = {
    run_id: runId,
    created_at: new Date().toISOString(),
    harness: "gpt-roadmap-eval",
    model: options.model,
    api_base_url: baseUrl,
    suite: options.suite,
    case_count: selectedCases.length,
    samples: options.samples,
    sample_count: results.length,
    temperature: options.temperature,
    reasoning_effort: options.reasoningEffort,
    max_output_tokens: options.maxOutputTokens,
    response_format: format,
    code_interpreter: options.codeInterpreter,
    store: false,
    instructions_path: path.relative(REPO_ROOT, INSTRUCTIONS_PATH),
    instructions_sha256: sha256(contract.instructions),
    openapi_sha256: sha256(contract.openapiText),
    developer_message_sha256: sha256(contract.developerMessage),
    success_count: count("ok"),
    error_count: count("error"),
    truncated_count: count("truncated"),
    invalid_json_count: count("invalid_json"),
    refused_count: count("refused"),
    results,
  };
  await fs.writeFile(path.join(outputDir, "run.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`Results: ${outputDir}`);
}

if (isMainModule(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
