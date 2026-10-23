// Minimal Gemini generateContent client. fetch is injected so the Edge
// Function, local tools and tests share it without network-specific code.

export type PlanModelErrorKind =
  | "configuration"
  | "rate_limited"
  | "unavailable"
  | "timeout"
  | "blocked"
  | "truncated"
  | "invalid_json"
  | "invalid_output";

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

export interface GeminiRequest {
  apiKey: string;
  model: string;
  systemInstruction: string;
  userMessage: string;
  responseSchema: unknown;
  fetch?: typeof fetch;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxOutputTokens?: number;
  baseUrl?: string;
}

export interface GeminiUsage {
  input_tokens: number;
  output_tokens: number;
}

export interface GeminiResult {
  value: unknown;
  usage: GeminiUsage;
}

const DEFAULT_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";
const MODEL_ID = /^[a-z0-9][a-z0-9.-]{0,79}$/;

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** Calls the model once with deterministic sampling and JSON-schema output. */
export async function requestGemini(
  request: GeminiRequest,
): Promise<GeminiResult> {
  if (!request.apiKey) {
    throw new PlanModelError("configuration", "Gemini API key is not set");
  }
  if (!MODEL_ID.test(request.model)) {
    throw new PlanModelError("configuration", "Gemini model id is invalid");
  }

  const timeout = AbortSignal.timeout(request.timeoutMs ?? 60_000);
  const signal = request.signal
    ? AbortSignal.any([request.signal, timeout])
    : timeout;
  const fetcher = request.fetch ?? fetch;
  const url = `${
    request.baseUrl ?? DEFAULT_BASE_URL
  }/models/${request.model}:generateContent`;

  let response: Response;
  try {
    response = await fetcher(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-goog-api-key": request.apiKey,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: request.systemInstruction }] },
        contents: [{ role: "user", parts: [{ text: request.userMessage }] }],
        generationConfig: {
          temperature: 0,
          maxOutputTokens: request.maxOutputTokens ?? 8192,
          responseMimeType: "application/json",
          responseJsonSchema: request.responseSchema,
        },
      }),
      signal,
    });
  } catch (error) {
    if (request.signal?.aborted) throw error;
    if (timeout.aborted) {
      throw new PlanModelError("timeout", "The model did not answer in time");
    }
    throw new PlanModelError("unavailable", "The model could not be reached");
  }

  const raw = await response.text().catch(() => "");
  let body: unknown;
  try {
    body = raw ? JSON.parse(raw) : undefined;
  } catch {
    body = undefined;
  }

  if (!response.ok) {
    // Never echo the provider's error text: it can include request details.
    if (response.status === 429) {
      throw new PlanModelError(
        "rate_limited",
        "The model provider rate-limited the request",
        429,
      );
    }
    if (response.status >= 500) {
      throw new PlanModelError(
        "unavailable",
        "The model provider failed",
        response.status,
      );
    }
    throw new PlanModelError(
      "configuration",
      "The model provider rejected the request",
      response.status,
    );
  }
  if (!isObject(body)) {
    throw new PlanModelError(
      "unavailable",
      "The model returned an unreadable response",
    );
  }

  const feedback = isObject(body.promptFeedback) ? body.promptFeedback : null;
  if (feedback?.blockReason) {
    throw new PlanModelError("blocked", "The model declined this request");
  }

  const candidate =
    Array.isArray(body.candidates) && isObject(body.candidates[0])
      ? body.candidates[0]
      : null;
  if (!candidate) {
    throw new PlanModelError("blocked", "The model returned no answer");
  }
  const finish = typeof candidate.finishReason === "string"
    ? candidate.finishReason
    : "";
  if (
    finish === "SAFETY" || finish === "PROHIBITED_CONTENT" ||
    finish === "BLOCKLIST"
  ) {
    throw new PlanModelError("blocked", "The model declined this request");
  }
  if (finish !== "STOP") {
    throw new PlanModelError(
      "truncated",
      `The model stopped early (${finish || "unknown"})`,
    );
  }

  const content = isObject(candidate.content) ? candidate.content : null;
  const parts = Array.isArray(content?.parts) ? content.parts : [];
  const text = parts
    .map((
      part,
    ) => (isObject(part) && typeof part.text === "string" &&
        part.thought !== true
      ? part.text
      : "")
    )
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

  const usage = isObject(body.usageMetadata) ? body.usageMetadata : {};
  return {
    value,
    usage: {
      input_tokens: count(usage.promptTokenCount),
      output_tokens: count(usage.candidatesTokenCount) +
        count(usage.thoughtsTokenCount),
    },
  };
}
