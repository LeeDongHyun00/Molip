// Offline tests for run.mjs. The end-to-end test points GEMINI_BASE_URL at a
// local HTTP server; every response body below is a hand-written FIXTURE, not
// real Gemini output. No request ever leaves 127.0.0.1.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { buildRequest, classifyGeminiResponse, parseArgs, resultFileName } from "./run.mjs";
import { scoreRunDirectory } from "./score.mjs";

const execFileAsync = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const runScript = path.join(here, "run.mjs");

test("defaults: temperature 0, one sample, no seed; env and CLI overrides", () => {
  const defaults = parseArgs([], {});
  assert.equal(defaults.temperature, 0);
  assert.equal(defaults.samples, 1);
  assert.equal(defaults.seed, null);
  assert.equal(defaults.model, "gemini-2.5-flash-lite");
  assert.equal(parseArgs([], { GEMINI_TEMPERATURE: "0.7" }).temperature, 0.7);
  assert.equal(parseArgs(["--temperature", "0.2"], { GEMINI_TEMPERATURE: "0.7" }).temperature, 0.2);
  assert.equal(parseArgs(["--temperature", "omit"], {}).temperature, null);
  assert.equal(parseArgs(["--samples", "5", "--seed", "7"], {}).samples, 5);
  assert.throws(() => parseArgs(["--samples", "0"], {}), /--samples/);
  assert.throws(() => parseArgs(["--temperature", "3"], {}), /--temperature/);
  assert.throws(() => parseArgs(["--concurrency", "9"], {}), /--concurrency/);
  assert.throws(() => parseArgs(["--bogus"], {}), /Unknown argument/);
});

test("request keeps the legacy shape and adds temperature/seed only when set", () => {
  const testCase = { id: "x", category: "c", prompt: "p" };
  const body = buildRequest("sys", { type: "object" }, testCase);
  assert.deepEqual(body.generationConfig, {
    maxOutputTokens: 8192,
    responseMimeType: "application/json",
    responseJsonSchema: { type: "object" },
    temperature: 0,
  });
  assert.equal(body.systemInstruction.parts[0].text, "sys");
  assert.match(body.contents[0].parts[0].text, /평가 사례 ID: x/);
  const omitted = buildRequest("sys", {}, testCase, { temperature: null, seed: 11 });
  assert.equal("temperature" in omitted.generationConfig, false);
  assert.equal(omitted.generationConfig.seed, 11);
});

test("finishReason and JSON parsing are classified instead of crashing", () => {
  const payload = (text, finishReason) => ({
    candidates: [{ content: { parts: [{ text }] }, finishReason }],
  });
  assert.deepEqual(classifyGeminiResponse(payload("{\"a\":1}", "STOP")), {
    status: "ok",
    finish_reason: "STOP",
    output: { a: 1 },
  });
  const truncated = classifyGeminiResponse(payload("{\"a\":", "MAX_TOKENS"));
  assert.equal(truncated.status, "truncated");
  assert.equal(truncated.finish_reason, "MAX_TOKENS");
  assert.equal(truncated.raw_text, "{\"a\":");
  assert.equal(classifyGeminiResponse(payload("{\"a\":1}", "SAFETY")).status, "truncated");
  const invalid = classifyGeminiResponse(payload("```json {}", "STOP"));
  assert.equal(invalid.status, "invalid_json");
  assert.match(invalid.error, /Invalid JSON/);
  assert.equal(classifyGeminiResponse({ promptFeedback: { blockReason: "SAFETY" } }).status, "error");
  assert.equal(resultFileName("01", 1, 1), "01.json");
  assert.equal(resultFileName("01", 2, 3), "01.sample-2.json");
});

function startMockGemini(handler) {
  const requests = [];
  const server = http.createServer(async (request, response) => {
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const entry = { method: request.method, url: request.url, headers: request.headers, body: JSON.parse(raw) };
    requests.push(entry);
    const { status = 200, body, headers = {} } = handler(entry, requests);
    response.writeHead(status, { "Content-Type": "application/json", ...headers });
    response.end(typeof body === "string" ? body : JSON.stringify(body));
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({ server, requests, port: server.address().port }));
  });
}

// FIXTURE: minimal schema-valid Gemini plan text.
const fixturePlan = JSON.stringify({
  goal_summary: "고정 응답",
  definition_of_done: "고정 응답",
  assumptions: [],
  weekly_capacity_minutes: 150,
  capacity_reasoning: "평일 30분 3회(90분) + 주말 60분 1회(60분) = 총 150분",
  feasibility: "tight",
  phases: [1, 2, 3].map((n) => ({ name: `${n}단계`, timing: `${n}주차`, milestone: "m", exit_criterion: "e", dependencies: [] })),
  todos: [1, 2, 3, 4, 5].map((n) => ({ phase: "1단계", title: `작업 ${n}`, priority: "P1", estimate_minutes: 30, timing: "1주차", dependency: "없음" })),
  start_now: ["a", "b", "c"],
  risks: [{ risk: "r", early_warning: "w", mitigation: "m" }],
  scope_adjustments: [],
  safety_notes: [],
  review_cadence: "매주",
});

test("end to end against a mock endpoint: retries 503, writes per-sample files, records truncation and invalid JSON", async () => {
  const resultsRoot = await fs.mkdtemp(path.join(os.tmpdir(), "gemini-run-"));
  const { server, requests, port } = await startMockGemini((entry, all) => {
    const text = entry.body.contents[0].parts[0].text;
    const seed = entry.body.generationConfig.seed;
    if (text.includes("06_beginner_10k")) {
      const firstFor06 = all.filter((item) => item.body.contents[0].parts[0].text.includes("06_beginner_10k")).length === 1;
      if (firstFor06) return { status: 503, body: { error: { message: "fixture overload" } }, headers: { "Retry-After": "0" } };
      return { body: { candidates: [{ content: { parts: [{ text: fixturePlan }] }, finishReason: "STOP" }], usageMetadata: { totalTokenCount: 1 } } };
    }
    if (seed === 100) {
      return { body: { candidates: [{ content: { parts: [{ text: "{\"goal_summary\": \"잘" }] }, finishReason: "MAX_TOKENS" }] } };
    }
    return { body: { candidates: [{ content: { parts: [{ text: "```json\n{}\n```" }] }, finishReason: "STOP" }] } };
  });
  try {
    const { stdout } = await execFileAsync(process.execPath, [
      runScript,
      "--case", "06_beginner_10k",
      "--case", "09_topik_12_weeks",
      "--samples", "2",
      "--seed", "100",
      "--concurrency", "1",
      "--results-dir", resultsRoot,
    ], {
      env: {
        ...process.env,
        GEMINI_API_KEY: "test-key-not-real",
        GEMINI_BASE_URL: `http://127.0.0.1:${port}/v1beta`,
        EVAL_SKIP_ENV_FILE: "1",
        EVAL_RETRY_BASE_MS: "1",
      },
    });
    assert.match(stdout, /Running 2 cases x 2 sample\(s\)/);
    assert.equal(requests.length, 5, "4 samples + 1 retry after the 503");
    for (const request of requests) {
      assert.equal(request.method, "POST");
      assert.equal(request.url, "/v1beta/models/gemini-2.5-flash-lite:generateContent");
      assert.equal(request.headers["x-goog-api-key"], "test-key-not-real");
      assert.equal(request.body.generationConfig.temperature, 0);
    }
    assert.deepEqual(requests.map((item) => item.body.generationConfig.seed), [100, 100, 101, 100, 101]);

    const runDir = stdout.match(/Results: (.+)/)[1].trim();
    const files = (await fs.readdir(runDir)).sort();
    assert.deepEqual(files, [
      "06_beginner_10k.sample-1.json",
      "06_beginner_10k.sample-2.json",
      "09_topik_12_weeks.sample-1.json",
      "09_topik_12_weeks.sample-2.json",
      "run.json",
    ]);
    const manifest = JSON.parse(await fs.readFile(path.join(runDir, "run.json"), "utf8"));
    assert.equal(manifest.samples, 2);
    assert.equal(manifest.sample_count, 4);
    assert.equal(manifest.temperature, 0);
    assert.equal(manifest.success_count, 2);
    assert.equal(manifest.truncated_count, 1);
    assert.equal(manifest.invalid_json_count, 1);
    assert.equal(manifest.error_count, 0);
    assert.equal(manifest.results[0].attempts, 2);
    assert.equal(JSON.stringify(manifest).includes("test-key-not-real"), false, "the API key is never written");

    const { summary } = await scoreRunDirectory(runDir);
    const statuses = summary.scores.map((item) => `${item.id}#${item.sample}:${item.status}`);
    assert.deepEqual(statuses, [
      "06_beginner_10k#1:ok",
      "06_beginner_10k#2:ok",
      "09_topik_12_weeks#1:truncated",
      "09_topik_12_weeks#2:invalid_json",
    ]);
    assert.equal(summary.scored_count, 4);
    assert.ok(summary.critical_failure_counts.truncated_output === 1);
    assert.ok(summary.critical_failure_counts.invalid_json === 1);
  } finally {
    server.close();
    await fs.rm(resultsRoot, { recursive: true, force: true });
  }
});

test("missing API key exits before any request or results directory", async () => {
  const resultsRoot = await fs.mkdtemp(path.join(os.tmpdir(), "gemini-nokey-"));
  const { server, requests, port } = await startMockGemini(() => ({ body: {} }));
  try {
    await assert.rejects(
      execFileAsync(process.execPath, [runScript, "--results-dir", resultsRoot], {
        env: { ...process.env, GEMINI_API_KEY: "", GEMINI_BASE_URL: `http://127.0.0.1:${port}`, EVAL_SKIP_ENV_FILE: "1" },
      }),
      /GEMINI_API_KEY is missing/,
    );
    assert.equal(requests.length, 0);
    assert.deepEqual(await fs.readdir(resultsRoot), []);
  } finally {
    server.close();
    await fs.rm(resultsRoot, { recursive: true, force: true });
  }
});
