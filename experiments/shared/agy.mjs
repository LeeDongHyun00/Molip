// Antigravity CLI (agy) transport for local validation before the server API.
//
// Runs `agy -p` in print mode with --output-format json and --json-schema
// (https://antigravity.google/docs/cli/headless/), from a fresh empty temp
// folder so the agent cannot write into the repository. Uses the signed-in
// Google account's Antigravity credits, not a Gemini API key. Node only.

import { spawn } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";

export const INSTALL_HINT =
  "Antigravity CLI가 없습니다. 설치: curl -fsSL https://antigravity.google/cli/install.sh | bash";
export const LOGIN_HINT = "agy에 로그인되어 있지 않습니다. 터미널에서 agy를 한 번 실행해 Google 계정으로 로그인하세요.";
const OUTPUT_LIMIT = 4 * 1024 * 1024;

/**
 * AGY_BIN, else `agy` on PATH, else the installer's default location. The
 * installer only edits shell profiles, so a terminal opened before installing
 * does not have ~/.local/bin on PATH yet.
 */
export function defaultAgyBin(env = process.env) {
  if (env.AGY_BIN) return env.AGY_BIN;
  for (const dir of (env.PATH ?? "").split(path.delimiter).filter(Boolean)) {
    try {
      accessSync(path.join(dir, "agy"), constants.X_OK);
      return "agy";
    } catch { /* keep looking */ }
  }
  const installed = path.join(os.homedir(), ".local", "bin", "agy");
  try {
    accessSync(installed, constants.X_OK);
    return installed;
  } catch {
    return "agy";
  }
}
const QUOTA = /quota|credit|rate.?limit|resource.?exhausted|\b429\b|too many requests/i;
// A used-up account quota (daily or weekly), as opposed to a short rate limit.
// agy 1.4.x answers with envelope status ERROR, "Individual quota reached. ...
// Resets in 152h21m10s." and an AGY_ERROR stderr line with RESOURCE_EXHAUSTED.
const EXHAUSTED = /quota (?:reached|exceeded|exhausted)|upgrade your subscription|resets in/i;
const RESETS_IN = /resets in [^.,;"\n]+/i;

/** Error with the same kinds and retry meaning as the server's PlanModelError. */
export class AgyError extends Error {
  constructor(kind, message) {
    super(message);
    this.name = "AgyError";
    this.kind = kind;
    // quota_exhausted is not retryable: the quota does not come back within any backoff.
    this.retryable = ["rate_limited", "unavailable", "timeout", "truncated", "invalid_json", "invalid_output"].includes(kind);
  }
}

/**
 * quota_exhausted when agy reports a used-up quota: envelope status ERROR (or
 * RESOURCE_EXHAUSTED on stderr) with a quota message. The "Resets in ..." part
 * is kept because it says when to run again; the rest of the text is not.
 */
function exhaustedError(status, reason, stderr, makeError) {
  if (status !== "ERROR" && !/RESOURCE_EXHAUSTED/.test(stderr)) return null;
  if (!EXHAUSTED.test(reason) && !EXHAUSTED.test(stderr)) return null;
  const resets = reason.match(RESETS_IN)?.[0] ?? stderr.match(RESETS_IN)?.[0];
  return makeError("quota_exhausted", `agy 할당량 소진${resets ? ` (${resets.trim()})` : ""}`);
}

function excerpt(text) {
  const line = String(text).split("\n").map((item) => item.trim()).find(Boolean) ?? "";
  return line.length > 200 ? `${line.slice(0, 199)}…` : line;
}

/** Runs one agy command and collects bounded output. */
export function runProcess({ bin, args, cwd, timeoutMs, spawnImpl = spawn }) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawnImpl(bin, args, { cwd, stdio: ["ignore", "pipe", "pipe"], env: process.env });
    } catch (error) {
      reject(error);
      return;
    }
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const append = (current, chunk) => (current.length < OUTPUT_LIMIT ? current + chunk : current);
    child.stdout.setEncoding("utf8").on("data", (chunk) => { stdout = append(stdout, chunk); });
    child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr = append(stderr, chunk); });
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), 2000).unref();
    }, timeoutMs);
    child.on("error", (error) => { clearTimeout(timer); reject(error); });
    child.on("close", (code) => { clearTimeout(timer); resolve({ code, stdout, stderr, timedOut }); });
  });
}

function parseEnvelope(stdout) {
  const text = stdout.trim();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    // Some versions print progress lines first; the envelope is the last line.
    const last = text.split("\n").reverse().find((line) => line.trim().startsWith("{"));
    try {
      return last ? JSON.parse(last) : null;
    } catch {
      return null;
    }
  }
}

function parseAnswer(envelope, makeError) {
  const structured = envelope.structured_output;
  if (structured && typeof structured === "object") return structured;
  const response = typeof envelope.response === "string" ? envelope.response.trim() : "";
  const body = response.replace(/^```(?:json)?\s*\n?([\s\S]*?)\n?```$/i, "$1").trim();
  try {
    return JSON.parse(body);
  } catch {
    throw makeError("invalid_json", "agy 응답이 JSON이 아닙니다");
  }
}

/**
 * Sends the plan prompt and schema through agy and returns the parsed answer.
 * `makeError(kind, message)` lets callers throw their own error class.
 */
export async function requestAgy({
  systemInstruction,
  userMessage,
  schema,
  model,
  bin = defaultAgyBin(),
  binArgs = [],
  timeoutMs = 240_000,
  printTimeout = "3m",
  makeError = (kind, message) => new AgyError(kind, message),
  spawnImpl,
}) {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "molip-agy-"));
  try {
    const schemaPath = path.join(workspace, "plan-schema.json");
    await writeFile(schemaPath, JSON.stringify(schema));
    // agy has its own agent system prompt, so the plan instructions travel in
    // the prompt. Tools are not needed and the workspace is disposable.
    const prompt = [
      systemInstruction,
      "",
      userMessage,
      "",
      "주어진 JSON 스키마에 맞는 JSON만 출력한다. 파일을 만들거나 명령을 실행하지 않는다.",
    ].join("\n");
    const args = [
      ...binArgs,
      "-p",
      prompt,
      "--output-format",
      "json",
      "--json-schema",
      schemaPath,
      "--print-timeout",
      printTimeout,
      ...(model ? ["--model", model] : []),
    ];
    let result;
    try {
      result = await runProcess({ bin, args, cwd: workspace, timeoutMs, spawnImpl });
    } catch (error) {
      if (error?.code === "ENOENT") throw makeError("configuration", INSTALL_HINT);
      throw makeError("unavailable", `agy를 실행하지 못했습니다: ${excerpt(error?.message ?? error)}`);
    }
    if (result.timedOut) throw makeError("timeout", "agy가 제한 시간 안에 답하지 않았습니다");
    if (/authentication required|not (?:signed|logged) in|login required/i.test(result.stderr)) {
      throw makeError("configuration", LOGIN_HINT);
    }

    const envelope = parseEnvelope(result.stdout);
    if (!envelope) {
      const exhausted = exhaustedError(null, "", result.stderr, makeError);
      if (exhausted) throw exhausted;
      if (QUOTA.test(result.stderr)) throw makeError("rate_limited", `agy 사용량 한도: ${excerpt(result.stderr)}`);
      if (/unknown model|model .*not found|available models/i.test(result.stderr)) {
        throw makeError("configuration", `agy 모델을 찾지 못했습니다: ${excerpt(result.stderr)}`);
      }
      throw makeError("unavailable", `agy가 결과를 내지 않았습니다 (종료 코드 ${result.code}): ${excerpt(result.stderr)}`);
    }
    if (envelope.status !== "SUCCESS") {
      const reason = excerpt(envelope.error?.message ?? envelope.error ?? result.stderr);
      const detail = String(envelope.error?.message ?? envelope.error ?? "");
      const exhausted = exhaustedError(envelope.status, detail, result.stderr, makeError);
      if (exhausted) throw exhausted;
      if (QUOTA.test(reason) || QUOTA.test(result.stderr)) throw makeError("rate_limited", `agy 사용량 한도: ${reason}`);
      if (envelope.status === "CANCELED" || envelope.status === "INTERRUPTED") {
        throw makeError("timeout", `agy 실행이 중단되었습니다: ${reason}`);
      }
      if (envelope.status === "INVALID") throw makeError("invalid_output", `agy가 스키마에 맞는 답을 내지 못했습니다: ${reason}`);
      throw makeError("unavailable", `agy 실행 실패 (${envelope.status}): ${reason}`);
    }

    const usage = envelope.usage ?? {};
    const count = (value) => (Number.isFinite(value) ? value : 0);
    return {
      value: parseAnswer(envelope, makeError),
      usage: {
        input_tokens: count(usage.input_tokens),
        output_tokens: count(usage.output_tokens) + count(usage.thinking_tokens),
      },
      meta: {
        status: envelope.status,
        duration_seconds: envelope.duration_seconds ?? null,
        num_turns: envelope.num_turns ?? null,
      },
    };
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
}

/** Model slugs from `agy models`, tolerant of JSON or plain-text listings. */
export async function listAgyModels({ bin = defaultAgyBin(), binArgs = [], timeoutMs = 60_000, spawnImpl } = {}) {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "molip-agy-"));
  try {
    let result;
    try {
      result = await runProcess({ bin, args: [...binArgs, "models"], cwd, timeoutMs, spawnImpl });
    } catch (error) {
      if (error?.code === "ENOENT") throw new AgyError("configuration", INSTALL_HINT);
      throw error;
    }
    if (/authentication required|not (?:signed|logged) in|login required/i.test(result.stderr)) {
      throw new AgyError("configuration", LOGIN_HINT);
    }
    const text = result.stdout;
    try {
      const parsed = JSON.parse(text);
      const items = Array.isArray(parsed) ? parsed : parsed.models ?? [];
      return items.map((item) => (typeof item === "string" ? item : item.slug ?? item.id ?? item.name)).filter(Boolean);
    } catch {
      return [...new Set(text.match(/\b[a-z][a-z0-9]*(?:[.-][a-z0-9]+)+\b/g) ?? [])];
    }
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

/** Prefers a Flash-Lite slug, the model family the server will use. */
export function pickFlashLite(models) {
  return models.find((slug) => /flash-lite/i.test(slug)) ?? null;
}

/**
 * Flash-Lite when agy offers it, otherwise the lightest Gemini Flash. As of
 * agy 1.4.6 the list has no Flash-Lite, so validation runs on a stronger model
 * and checks the prompt and the code path rather than Flash-Lite quality.
 */
export function pickValidationModel(models) {
  const lite = pickFlashLite(models);
  if (lite) return { model: lite, substitute: false };
  const lightest = ["low", "medium", "high"]
    .map((level) => models.find((slug) => new RegExp(`^gemini-.*flash-${level}$`, "i").test(slug)))
    .find(Boolean);
  return lightest ? { model: lightest, substitute: true } : null;
}
