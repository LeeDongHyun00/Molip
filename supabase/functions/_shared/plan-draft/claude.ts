// Claude Messages API client for the plan step. fetch is injected so the Edge
// Function, local tools and tests share it without network-specific code.

import Anthropic, { type ClientOptions } from "@anthropic-ai/sdk";

export type PlanModelErrorKind =
  | "configuration"
  | "rate_limited"
  | "quota_exhausted"
  | "unavailable"
  | "timeout"
  | "blocked"
  | "truncated"
  | "invalid_json"
  | "invalid_output";

// quota_exhausted is deliberately missing: used-up credits or a long limit
// window do not come back within any backoff, so callers should stop instead.
const RETRYABLE: ReadonlySet<PlanModelErrorKind> = new Set([
  "rate_limited",
  "unavailable",
  "timeout",
  "truncated",
  "invalid_json",
  "invalid_output",
]);

/** A failure of the model step. `retryable` says whether trying again can help. */
export class PlanModelError extends Error {
  readonly kind: PlanModelErrorKind;
  readonly retryable: boolean;
  readonly status: number | null;

  constructor(
    kind: PlanModelErrorKind,
    message: string,
    status: number | null = null,
  ) {
    super(message);
    this.name = "PlanModelError";
    this.kind = kind;
    this.retryable = RETRYABLE.has(kind);
    this.status = status;
  }
}

export type PlanEffort = "low" | "medium" | "high";

export interface ClaudeRequest {
  apiKey: string;
  model: string;
  system: string;
  userMessage: string;
  outputSchema: Record<string, unknown>;
  effort: PlanEffort;
  fetch?: typeof fetch;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxTokens?: number;
  baseUrl?: string;
}

export interface PlanModelUsage {
  input_tokens: number;
  output_tokens: number;
}

export interface ClaudeResult {
  value: unknown;
  usage: PlanModelUsage;
}

const MODEL_ID = /^claude-[a-z0-9-]{1,72}$/;

/** A retry-after under 5 minutes is a per-minute limit, not a used-up quota. */
const SHORT_RETRY_AFTER_MS = 5 * 60_000;

function retryAfterMs(value: string | null | undefined): number | null {
  if (value === null || value === undefined || value.trim() === "") {
    return null;
  }
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, date - Date.now());
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** Maps SDK errors to plan errors. Never echoes provider text, which can
 * include request details. */
function mapRequestError(error: unknown, signal?: AbortSignal): never {
  if (signal?.aborted) throw error;
  if (error instanceof Anthropic.APIConnectionTimeoutError) {
    throw new PlanModelError("timeout", "The model did not answer in time");
  }
  if (error instanceof Anthropic.APIConnectionError) {
    throw new PlanModelError("unavailable", "The model could not be reached");
  }
  if (error instanceof Anthropic.RateLimitError) {
    // Only read for classification; provider text is never passed on.
    const wait = retryAfterMs(error.headers?.get("retry-after"));
    if (wait !== null && wait >= SHORT_RETRY_AFTER_MS) {
      throw new PlanModelError(
        "quota_exhausted",
        "The model provider's quota is exhausted",
        429,
      );
    }
    throw new PlanModelError(
      "rate_limited",
      "The model provider rate-limited the request",
      429,
    );
  }
  if (error instanceof Anthropic.APIError) {
    const status = typeof error.status === "number" ? error.status : null;
    // 402 billing_error: the account is out of credit or cannot be charged.
    if (status === 402) {
      throw new PlanModelError(
        "quota_exhausted",
        "The model provider's quota is exhausted",
        402,
      );
    }
    // 5xx includes 529 (overloaded), which clears on its own.
    if (status !== null && status >= 500) {
      throw new PlanModelError(
        "unavailable",
        "The model provider failed",
        status,
      );
    }
    throw new PlanModelError(
      "configuration",
      "The model provider rejected the request",
      status,
    );
  }
  throw error;
}

/** Calls the model once with a JSON-schema output format. */
export async function requestClaude(
  request: ClaudeRequest,
): Promise<ClaudeResult> {
  if (!request.apiKey) {
    throw new PlanModelError("configuration", "Anthropic API key is not set");
  }
  if (!MODEL_ID.test(request.model)) {
    throw new PlanModelError("configuration", "Claude model id is invalid");
  }

  const client = new Anthropic({
    apiKey: request.apiKey,
    ...(request.baseUrl ? { baseURL: request.baseUrl } : {}),
    // Deno's fetch overloads and the SDK's Fetch type disagree only on
    // body typings; the runtime contract is the same WHATWG fetch.
    ...(request.fetch
      ? { fetch: request.fetch as unknown as ClientOptions["fetch"] }
      : {}),
    // The route already retries a bad answer once inside its own deadline;
    // SDK retries on top would overrun it.
    maxRetries: 0,
    timeout: request.timeoutMs ?? 60_000,
  });

  let message: Anthropic.Message;
  try {
    message = await client.messages.create(
      {
        model: request.model,
        max_tokens: request.maxTokens ?? 16_000,
        system: request.system,
        messages: [{ role: "user", content: request.userMessage }],
        output_config: {
          effort: request.effort,
          format: { type: "json_schema", schema: request.outputSchema },
        },
      },
      request.signal ? { signal: request.signal } : undefined,
    );
  } catch (error) {
    mapRequestError(error, request.signal);
  }

  if (message.stop_reason === "refusal") {
    throw new PlanModelError("blocked", "The model declined this request");
  }
  if (message.stop_reason !== "end_turn") {
    throw new PlanModelError(
      "truncated",
      `The model stopped early (${message.stop_reason ?? "unknown"})`,
    );
  }

  const text = message.content
    .map((block) => (block.type === "text" ? block.text : ""))
    .join("");
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new PlanModelError(
      "invalid_json",
      "The model returned malformed JSON",
    );
  }

  const usage = message.usage;
  return {
    value,
    usage: {
      // Cached prompt tokens are still input the request consumed.
      input_tokens: count(usage.input_tokens) +
        count(usage.cache_creation_input_tokens) +
        count(usage.cache_read_input_tokens),
      // Includes thinking tokens, which are billed as output.
      output_tokens: count(usage.output_tokens),
    },
  };
}
