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

const here = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_MODEL = "gemini-2.5-flash-lite";
export const DEFAULT_CONCURRENCY = 2;
export const DEFAULT_TEMPERATURE = 0;
export const DEFAULT_MAX_OUTPUT_TOKENS = 8192;
export const MAX_SAMPLES = 20;
const MAX_ATTEMPTS = 3;
const DEFAULT_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

async function readJson(name) {
  return JSON.parse(await fs.readFile(path.join(here, name), "utf8"));
}

export function parseArgs(argv, env = process.env) {
  const options = {
    model: DEFAULT_MODEL,
    concurrency: DEFAULT_CONCURRENCY,
    caseIds: [],
    temperature: env.GEMINI_TEMPERATURE
      ? parseNumberOption("GEMINI_TEMPERATURE", env.GEMINI_TEMPERATURE, {
        min: 0,
        max: 2,
        allowOmit: true,
      })
      : DEFAULT_TEMPERATURE,
    seed: env.GEMINI_SEED
      ? parseNumberOption("GEMINI_SEED", env.GEMINI_SEED, {
        integer: true,
        min: 0,
        max: 2 ** 31 - 1,
      })
      : null,
    samples: 1,
    maxOutputTokens: DEFAULT_MAX_OUTPUT_TOKENS,
    resultsDir: path.join(here, "results"),
  };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === "--model") options.model = argv[++index];
    else if (value === "--concurrency") {
      options.concurrency = Number(argv[++index]);
    } else if (value === "--case") options.caseIds.push(argv[++index]);
    else if (value === "--temperature") {
      options.temperature = parseNumberOption("--temperature", argv[++index], {
        min: 0,
        max: 2,
        allowOmit: true,
      });
    } else if (value === "--seed") {
      options.seed = parseNumberOption("--seed", argv[++index], {
        integer: true,
        min: 0,
        max: 2 ** 31 - 1,
      });
    } else if (value === "--samples") {
      options.samples = parseNumberOption("--samples", argv[++index], {
        integer: true,
        min: 1,
        max: MAX_SAMPLES,
      });
    } else if (value === "--max-output-tokens") {
      options.maxOutputTokens = parseNumberOption("--max-output-tokens", argv[++index], {
        integer: true,
        min: 256,
        max: 65536,
      });
    } else if (value === "--results-dir") {
      options.resultsDir = path.resolve(argv[++index]);
    } else if (value === "--help") options.help = true;
    else throw new Error(`Unknown argument: ${value}`);
  }
  if (!options.model) throw new Error("--model requires a value");
  if (
    !Number.isInteger(options.concurrency) || options.concurrency < 1 ||
    options.concurrency > 5
  ) {
    throw new Error("--concurrency must be an integer from 1 to 5");
  }
  return options;
}

function usage() {
  return [
    "Usage: node run.mjs [options]",
    "",
    "Options:",
    `  --model <id>              Model id (default: ${DEFAULT_MODEL})`,
    `  --concurrency <n>         Parallel requests, 1-5 (default: ${DEFAULT_CONCURRENCY})`,
    "  --case <id>               Run one case; repeat to run several",
    `  --temperature <t|omit>    Sampling temperature 0-2 (default: ${DEFAULT_TEMPERATURE};`,
    "                            env GEMINI_TEMPERATURE). \"omit\" sends none (model default).",
    "  --seed <n>                Optional seed; sample k uses seed + k - 1 (env GEMINI_SEED)",
    `  --samples <n>             Calls per case, 1-${MAX_SAMPLES} (default: 1); score.mjs reports variance`,
    `  --max-output-tokens <n>   Output token limit (default: ${DEFAULT_MAX_OUTPUT_TOKENS})`,
    "  --results-dir <dir>       Parent directory for run folders (default: ./results)",
    "  --help                    Show this help",
    "",
    "Credential: set GEMINI_API_KEY in the environment or repo .env.local.",
    "GEMINI_BASE_URL overrides the API base URL (used by the offline tests).",
  ].join("\n");
}

export function buildRequest(systemPrompt, responseSchema, testCase, generation = {}) {
  const {
    temperature = DEFAULT_TEMPERATURE,
    seed = null,
    maxOutputTokens = DEFAULT_MAX_OUTPUT_TOKENS,
  } = generation;
  return {
    systemInstruction: {
      parts: [{ text: systemPrompt }],
    },
    contents: [
      {
        role: "user",
        parts: [
          {
            text: [
              `평가 사례 ID: ${testCase.id}`,
              `분류: ${testCase.category}`,
              "사용자 요청:",
              testCase.prompt,
            ].join("\n"),
          },
        ],
      },
    ],
    generationConfig: {
      maxOutputTokens,
      responseMimeType: "application/json",
      responseJsonSchema: responseSchema,
      ...(temperature === null ? {} : { temperature }),
      ...(seed === null ? {} : { seed }),
    },
  };
}

function extractText(payload) {
  const parts = payload?.candidates?.[0]?.content?.parts ?? [];
  return parts.map((part) => part.text ?? "").join("").trim();
}

/**
 * Turns a successful (HTTP 2xx) generateContent payload into a result status:
 * - any finishReason other than STOP (MAX_TOKENS, SAFETY, ...) → "truncated"
 *   (the text is kept as raw_text but never parsed or scored as a plan);
 * - STOP with unparsable text → "invalid_json";
 * - no candidate at all → "error" (e.g. a blocked prompt).
 */
export function classifyGeminiResponse(payload) {
  const candidate = payload?.candidates?.[0];
  if (!candidate) {
    const blockReason = payload?.promptFeedback?.blockReason;
    return {
      status: "error",
      finish_reason: null,
      error: blockReason ? `Prompt blocked: ${blockReason}` : "Gemini returned no candidates",
    };
  }
  const finishReason = candidate.finishReason ?? null;
  const text = extractText(payload);
  if (finishReason && finishReason !== "STOP") {
    return {
      status: "truncated",
      finish_reason: finishReason,
      error: `finishReason ${finishReason}: generation did not complete`,
      raw_text: text,
    };
  }
  if (!text) {
    return { status: "error", finish_reason: finishReason, error: "Gemini returned no candidate text" };
  }
  try {
    return { status: "ok", finish_reason: finishReason, output: JSON.parse(text) };
  } catch (error) {
    return {
      status: "invalid_json",
      finish_reason: finishReason,
      error: `Invalid JSON: ${error.message}`,
      raw_text: text,
    };
  }
}

export async function callGemini({ apiKey, model, body, baseUrl = DEFAULT_BASE_URL }) {
  const endpoint = `${baseUrl.replace(/\/+$/, "")}/models/${
    encodeURIComponent(model)
  }:generateContent`;
  const response = await postJsonWithRetry({
    url: endpoint,
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey,
    },
    body,
    maxAttempts: MAX_ATTEMPTS,
  });
  if (response.kind !== "ok") {
    const message = response.payload?.error?.message ??
      response.error ??
      (response.status ? `HTTP ${response.status}` : "Unknown error");
    return {
      status: "error",
      error: message,
      http_status: response.status ?? null,
      attempts: response.attempts,
    };
  }
  return {
    latency_ms: response.latencyMs,
    attempts: response.attempts,
    usage: response.payload.usageMetadata ?? null,
    ...classifyGeminiResponse(response.payload),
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

  await loadEnvFile(path.resolve(here, "../../.env.local"));
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY is missing. Add it to the repo .env.local or export it in the shell; do not commit the key.",
    );
  }
  const baseUrl = process.env.GEMINI_BASE_URL || DEFAULT_BASE_URL;

  const [allCases, responseSchema, systemPrompt] = await Promise.all([
    readJson("cases.json"),
    readJson("response-schema.json"),
    fs.readFile(path.join(here, "system-prompt.md"), "utf8"),
  ]);
  const unknownIds = options.caseIds.filter((id) => !allCases.some((item) => item.id === id));
  if (unknownIds.length) console.warn(`Ignoring unknown case ids: ${unknownIds.join(", ")}`);
  const selectedCases = options.caseIds.length
    ? allCases.filter((item) => options.caseIds.includes(item.id))
    : allCases;
  if (!selectedCases.length) throw new Error("No matching cases selected");

  const runId = new Date().toISOString().replaceAll(":", "-");
  const outputDir = path.join(options.resultsDir, runId);
  await fs.mkdir(outputDir, { recursive: true });

  const work = selectedCases.flatMap((testCase) =>
    Array.from({ length: options.samples }, (_, index) => ({ testCase, sample: index + 1 }))
  );
  console.log(
    `Running ${selectedCases.length} cases x ${options.samples} sample(s) with ${options.model} (temperature ${
      options.temperature ?? "model default"
    })...`,
  );
  const results = await mapWithConcurrency(
    work,
    options.concurrency,
    async ({ testCase, sample }, index) => {
      const seed = options.seed === null ? null : options.seed + sample - 1;
      const generation = {
        temperature: options.temperature,
        seed,
        maxOutputTokens: options.maxOutputTokens,
      };
      const body = buildRequest(systemPrompt, responseSchema, testCase, generation);
      const outcome = await callGemini({ apiKey, model: options.model, body, baseUrl });
      const result = {
        id: testCase.id,
        title: testCase.title,
        category: testCase.category,
        model: options.model,
        sample,
        ...outcome,
      };
      console.log(
        `[${index + 1}/${work.length}] ${testCase.id}${
          options.samples > 1 ? ` (sample ${sample})` : ""
        }: ${result.status}${result.finish_reason && result.finish_reason !== "STOP" ? ` ${result.finish_reason}` : ""}`,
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
                seed,
                max_output_tokens: options.maxOutputTokens,
              },
              result,
            },
            null,
            2,
          )
        }\n`,
      );
      return result;
    },
  );

  const count = (status) => results.filter((item) => item.status === status).length;
  const manifest = {
    run_id: runId,
    created_at: new Date().toISOString(),
    model: options.model,
    case_count: selectedCases.length,
    samples: options.samples,
    sample_count: results.length,
    temperature: options.temperature,
    seed: options.seed,
    max_output_tokens: options.maxOutputTokens,
    system_prompt_sha256: sha256(systemPrompt),
    response_schema_sha256: sha256(JSON.stringify(responseSchema)),
    success_count: count("ok"),
    error_count: count("error"),
    truncated_count: count("truncated"),
    invalid_json_count: count("invalid_json"),
    results,
  };
  await fs.writeFile(
    path.join(outputDir, "run.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  console.log(`Results: ${outputDir}`);
}

if (isMainModule(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
