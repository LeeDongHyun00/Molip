import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_MODEL = "gemini-2.5-flash-lite";
const DEFAULT_CONCURRENCY = 2;
const MAX_RETRIES = 3;

async function readJson(name) {
  return JSON.parse(await fs.readFile(path.join(here, name), "utf8"));
}

async function loadEnvFile(filePath) {
  try {
    const contents = await fs.readFile(filePath, "utf8");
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

function parseArgs(argv) {
  const options = {
    model: DEFAULT_MODEL,
    concurrency: DEFAULT_CONCURRENCY,
    caseIds: [],
  };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === "--model") options.model = argv[++index];
    else if (value === "--concurrency") {
      options.concurrency = Number(argv[++index]);
    } else if (value === "--case") options.caseIds.push(argv[++index]);
    else if (value === "--help") options.help = true;
    else throw new Error(`Unknown argument: ${value}`);
  }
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
    `  --model <id>          Model id (default: ${DEFAULT_MODEL})`,
    `  --concurrency <n>     Parallel requests, 1-5 (default: ${DEFAULT_CONCURRENCY})`,
    "  --case <id>           Run one case; repeat to run several",
    "  --help                Show this help",
    "",
    "Credential: set GEMINI_API_KEY in the environment or repo .env.local.",
  ].join("\n");
}

function buildRequest(systemPrompt, responseSchema, testCase) {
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
      maxOutputTokens: 8192,
      responseMimeType: "application/json",
      responseJsonSchema: responseSchema,
    },
  };
}

function extractText(payload) {
  const parts = payload?.candidates?.[0]?.content?.parts ?? [];
  return parts.map((part) => part.text ?? "").join("").trim();
}

function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function callGemini({ apiKey, model, body, testCase }) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${
    encodeURIComponent(model)
  }:generateContent`;
  let lastError;
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt += 1) {
    const startedAt = performance.now();
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(120_000),
      });
      const payload = await response.json();
      const latencyMs = Math.round(performance.now() - startedAt);
      if (!response.ok) {
        const message = payload?.error?.message ?? `HTTP ${response.status}`;
        const retryable = response.status === 429 || response.status >= 500;
        if (retryable && attempt < MAX_RETRIES) {
          await sleep(1_500 * 2 ** (attempt - 1));
          continue;
        }
        throw new Error(message);
      }
      const text = extractText(payload);
      if (!text) throw new Error("Gemini returned no candidate text");
      const output = JSON.parse(text);
      return {
        id: testCase.id,
        title: testCase.title,
        category: testCase.category,
        model,
        status: "ok",
        latency_ms: latencyMs,
        usage: payload.usageMetadata ?? null,
        finish_reason: payload?.candidates?.[0]?.finishReason ?? null,
        output,
      };
    } catch (error) {
      lastError = error;
      if (
        attempt < MAX_RETRIES &&
        /fetch|timeout|network/i.test(String(error.message))
      ) {
        await sleep(1_500 * 2 ** (attempt - 1));
        continue;
      }
      break;
    }
  }
  return {
    id: testCase.id,
    title: testCase.title,
    category: testCase.category,
    model,
    status: "error",
    error: lastError?.message ?? "Unknown error",
  };
}

async function mapWithConcurrency(items, concurrency, worker) {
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
  await Promise.all(Array.from({ length: concurrency }, () => runWorker()));
  return results;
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

  const [allCases, responseSchema, systemPrompt] = await Promise.all([
    readJson("cases.json"),
    readJson("response-schema.json"),
    fs.readFile(path.join(here, "system-prompt.md"), "utf8"),
  ]);
  const selectedCases = options.caseIds.length
    ? allCases.filter((item) => options.caseIds.includes(item.id))
    : allCases;
  if (!selectedCases.length) throw new Error("No matching cases selected");

  const runId = new Date().toISOString().replaceAll(":", "-");
  const outputDir = path.join(here, "results", runId);
  await fs.mkdir(outputDir, { recursive: true });

  console.log(`Running ${selectedCases.length} cases with ${options.model}...`);
  const results = await mapWithConcurrency(
    selectedCases,
    options.concurrency,
    async (testCase, index) => {
      const body = buildRequest(systemPrompt, responseSchema, testCase);
      const result = await callGemini({
        apiKey,
        model: options.model,
        body,
        testCase,
      });
      console.log(
        `[${
          index + 1
        }/${selectedCases.length}] ${testCase.id}: ${result.status}`,
      );
      await fs.writeFile(
        path.join(outputDir, `${testCase.id}.json`),
        `${
          JSON.stringify(
            { test_case: testCase, request: { model: options.model }, result },
            null,
            2,
          )
        }\n`,
      );
      return result;
    },
  );

  const manifest = {
    run_id: runId,
    created_at: new Date().toISOString(),
    model: options.model,
    case_count: selectedCases.length,
    success_count: results.filter((item) => item.status === "ok").length,
    error_count: results.filter((item) => item.status === "error").length,
    results,
  };
  await fs.writeFile(
    path.join(outputDir, "run.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  console.log(`Results: ${outputDir}`);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
