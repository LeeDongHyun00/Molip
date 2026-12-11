import { characterCount } from "./data-contract.ts";
import { ApiError } from "./http.ts";
import { UUID_PATTERN } from "./uuid.ts";

export type JsonObject = Record<string, unknown>;

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const LOCAL_TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;
const RFC3339_PATTERN =
  /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(?:\.\d{1,9})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/i;
const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;
export const SUPPORTED_LOCALES = ["ko", "en", "ja", "zh-CN"] as const;
export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];
export const MAX_JSON_BODY_BYTES = 64 * 1024;
// This is an absolute wall-clock deadline, not an inactivity timeout: a client
// cannot keep the worker alive indefinitely by trickling small chunks.
export const REQUEST_BODY_READ_TIMEOUT_MS = 3_000;
// Preserve connection reuse for modest overages, but stop consuming once the
// rejected-body cleanup budget is exhausted.
export const MAX_REJECTED_BODY_DRAIN_BYTES = 64 * 1024;
const MAX_REQUEST_BODY_CHUNKS = 4_096;

export type RequestBodyReadFailure =
  | "timeout"
  | "stream_error"
  | "drain_limit";

export interface RequestBodyReadResult {
  text: string;
  byteLength: number;
  oversized: boolean;
  complete: boolean;
  failure: RequestBodyReadFailure | null;
}

export function validationError(message: string, details?: unknown): ApiError {
  return new ApiError(422, "validation_error", message, details);
}

function abandonRequestBody(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  reason: RequestBodyReadFailure,
): void {
  // Cancellation may wait on the upstream transport indefinitely. Initiate it
  // so the connection is not kept alive, but never make the response wait for
  // the cancellation promise to settle.
  try {
    void reader.cancel(reason).catch(() => undefined);
  } catch {
    // A transport that is already closed needs no further cleanup.
  }
}

async function readBeforeDeadline(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  deadline: number,
): Promise<
  | { type: "read"; result: ReadableStreamReadResult<Uint8Array> }
  | { type: "error" }
  | { type: "timeout" }
> {
  const remainingMs = deadline - performance.now();
  if (remainingMs <= 0) return { type: "timeout" };

  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      reader.read().then(
        (result) => ({ type: "read" as const, result }),
        () => ({ type: "error" as const }),
      ),
      new Promise<{ type: "timeout" }>((resolve) => {
        timeoutId = setTimeout(
          () => resolve({ type: "timeout" }),
          remainingMs,
        );
      }),
    ]);
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
  }
}

export async function readBoundedRequestBody(
  request: Request,
  options: {
    maxBytes: number;
    retainText?: boolean;
    alreadyRejected?: boolean;
    timeoutMs?: number;
    maxDrainBytes?: number;
  },
): Promise<RequestBodyReadResult> {
  const reader = request.body?.getReader();
  if (!reader) {
    return {
      text: "",
      byteLength: 0,
      oversized: false,
      complete: true,
      failure: null,
    };
  }

  const maxBytes = Math.max(0, Math.floor(options.maxBytes));
  const maxDrainBytes = Math.max(
    0,
    Math.floor(options.maxDrainBytes ?? MAX_REJECTED_BODY_DRAIN_BYTES),
  );
  const timeoutMs = Math.max(
    1,
    Math.floor(options.timeoutMs ?? REQUEST_BODY_READ_TIMEOUT_MS),
  );
  const alreadyRejected = options.alreadyRejected ?? false;
  const retainText = options.retainText ?? true;
  const absoluteByteLimit = alreadyRejected
    ? maxDrainBytes
    : maxBytes + maxDrainBytes;
  const decoder = new TextDecoder();
  const deadline = performance.now() + timeoutMs;
  let byteLength = 0;
  let chunkCount = 0;
  let text = "";
  let oversized = false;
  let complete = false;
  let failure: RequestBodyReadFailure | null = null;

  try {
    while (true) {
      if (chunkCount >= MAX_REQUEST_BODY_CHUNKS) {
        failure = "drain_limit";
        abandonRequestBody(reader, failure);
        break;
      }

      const read = await readBeforeDeadline(reader, deadline);
      if (read.type !== "read") {
        failure = read.type === "timeout" ? "timeout" : "stream_error";
        abandonRequestBody(reader, failure);
        break;
      }
      if (read.result.done) {
        complete = true;
        break;
      }

      chunkCount += 1;
      byteLength += read.result.value.byteLength;
      if (byteLength > maxBytes) {
        oversized = true;
        text = "";
      } else if (retainText && !alreadyRejected) {
        text += decoder.decode(read.result.value, { stream: true });
      }

      // Stop only after exceeding the combined accepted+cleanup budget. Using
      // >= would reject a body that lands exactly on the documented maximum
      // when maxDrainBytes is zero.
      if (byteLength > absoluteByteLimit) {
        failure = "drain_limit";
        abandonRequestBody(reader, failure);
        break;
      }
    }

    if (complete && retainText && !alreadyRejected && !oversized) {
      text += decoder.decode();
    }
  } finally {
    // releaseLock can fail while a timed-out read is still being settled by a
    // non-cooperative upstream stream. The request is already being abandoned.
    try {
      reader.releaseLock();
    } catch {
      // Intentionally ignored; never extend the request deadline for cleanup.
    }
  }

  return { text, byteLength, oversized, complete, failure };
}

function assertReadableRequestBody(result: RequestBodyReadResult): void {
  if (result.failure === "timeout") {
    throw new ApiError(
      408,
      "request_timeout",
      "Request body was not received in time",
    );
  }
  if (result.failure === "stream_error") {
    throw new ApiError(
      400,
      "invalid_request_body",
      "Request body could not be read",
    );
  }
}

export async function drainRequestBody(request: Request): Promise<void> {
  const result = await readBoundedRequestBody(request, {
    maxBytes: MAX_JSON_BODY_BYTES,
    retainText: false,
  });
  if (result.oversized || result.failure === "drain_limit") {
    throw new ApiError(413, "payload_too_large", "Request body is too large");
  }
  assertReadableRequestBody(result);
}

export async function readJsonObject(
  request: Request,
  // Only the internal push dispatch route, whose batches the database
  // builds, raises this limit.
  options: { maxBytes?: number } = {},
): Promise<JsonObject> {
  const maxBytes = options.maxBytes ?? MAX_JSON_BODY_BYTES;
  const contentType = request.headers.get("content-type")?.split(";", 1)[0]
    .trim().toLowerCase();
  const unsupportedMediaType = contentType !== "application/json";

  const contentLength = request.headers.get("content-length");
  const parsedContentLength = contentLength === null
    ? null
    : Number(contentLength);

  const declaredOversized = parsedContentLength !== null &&
    Number.isFinite(parsedContentLength) &&
    parsedContentLength > maxBytes;
  // Small rejected bodies are still consumed to EOF for transport reuse. A
  // byte, chunk, or absolute time limit prevents oversized and slow bodies
  // from pinning an Edge worker while the gateway waits for the upload.
  const body = await readBoundedRequestBody(request, {
    maxBytes,
    alreadyRejected: unsupportedMediaType || declaredOversized,
  });

  if (unsupportedMediaType) {
    throw new ApiError(
      415,
      "unsupported_media_type",
      "Content-Type must be application/json",
    );
  }

  if (declaredOversized || body.oversized || body.failure === "drain_limit") {
    throw new ApiError(413, "payload_too_large", "Request body is too large");
  }
  assertReadableRequestBody(body);

  let value: unknown;
  try {
    value = JSON.parse(body.text);
  } catch {
    throw new ApiError(400, "invalid_json", "Request body must be valid JSON");
  }

  if (!isJsonObject(value)) {
    throw validationError("Request body must be a JSON object");
  }
  return value;
}

export function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function assertAllowedKeys(
  value: JsonObject,
  allowedKeys: readonly string[],
): void {
  const allowed = new Set(allowedKeys);
  const unexpected = Object.keys(value).filter((key) => !allowed.has(key));
  if (unexpected.length) {
    throw validationError("Request contains unsupported fields", {
      fields: unexpected,
    });
  }
}

export function hasOwn(value: JsonObject, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

export function stringValue(
  value: unknown,
  field: string,
  options: {
    trim?: boolean;
    min?: number;
    max?: number;
    nullable?: boolean;
  } = {},
): string | null {
  if (value === null && options.nullable) return null;
  if (typeof value !== "string") {
    throw validationError(`${field} must be a string`);
  }
  const parsed = options.trim ? value.trim() : value;
  const length = characterCount(parsed);
  if (options.min !== undefined && length < options.min) {
    throw validationError(
      `${field} must be at least ${options.min} character${
        options.min === 1 ? "" : "s"
      }`,
    );
  }
  if (options.max !== undefined && length > options.max) {
    throw validationError(`${field} must be at most ${options.max} characters`);
  }
  return parsed;
}

export function integerValue(
  value: unknown,
  field: string,
  min: number,
  max: number,
): number {
  if (
    !Number.isSafeInteger(value) || (value as number) < min ||
    (value as number) > max
  ) {
    throw validationError(
      `${field} must be an integer between ${min} and ${max}`,
    );
  }
  return value as number;
}

export function booleanValue(value: unknown, field: string): boolean {
  if (typeof value !== "boolean") {
    throw validationError(`${field} must be a boolean`);
  }
  return value;
}

export function uuidValue(
  value: unknown,
  field: string,
  nullable = false,
): string | null {
  if (value === null && nullable) return null;
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) {
    throw validationError(`${field} must be a valid UUID`);
  }
  return value.toLowerCase();
}

export function colorValue(value: unknown, nullable = true): string | null {
  if (value === null && nullable) return null;
  if (typeof value !== "string" || !COLOR_PATTERN.test(value)) {
    throw validationError("color must use #RRGGBB format");
  }
  return value;
}

export function dateValue(value: unknown, field: string): string {
  if (typeof value !== "string") {
    throw validationError(`${field} must use YYYY-MM-DD format`);
  }
  const match = DATE_PATTERN.exec(value);
  if (!match || match[1] === "0000") {
    throw validationError(`${field} must use YYYY-MM-DD format`);
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (
    Number.isNaN(date.valueOf()) ||
    date.toISOString().slice(0, 10) !== value
  ) {
    throw validationError(`${field} must be a valid calendar date`);
  }
  return value;
}

export function timestampValue(
  value: unknown,
  field: string,
  nullable = true,
): string | null {
  if (value === null && nullable) return null;
  if (typeof value !== "string") {
    throw validationError(`${field} must be a valid RFC3339 timestamp`);
  }
  const match = RFC3339_PATTERN.exec(value);
  if (!match || Number.isNaN(Date.parse(value))) {
    throw validationError(`${field} must be a valid RFC3339 timestamp`);
  }
  try {
    dateValue(match[1], field);
  } catch {
    throw validationError(`${field} must be a valid RFC3339 timestamp`);
  }
  return value;
}

export function localTimeValue(
  value: unknown,
  field: string,
  nullable = true,
): string | null {
  if (value === null && nullable) return null;
  if (typeof value !== "string" || !LOCAL_TIME_PATTERN.test(value)) {
    throw validationError(`${field} must use HH:MM`);
  }
  return value;
}

export function dateOrTimestampValue(value: string, field: string): string {
  try {
    return dateValue(value, field);
  } catch {
    const parsed = timestampValue(value, field, false);
    return parsed as string;
  }
}

export function timezoneValue(value: unknown): string {
  const timezone = stringValue(value, "timezone", {
    min: 1,
    max: 64,
  }) as string;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone }).format();
  } catch {
    throw validationError("timezone must be a valid IANA timezone");
  }
  return timezone;
}

export function localeValue(value: unknown): SupportedLocale {
  if (
    typeof value !== "string" ||
    !(SUPPORTED_LOCALES as readonly string[]).includes(value)
  ) {
    throw validationError(
      `locale must be one of ${SUPPORTED_LOCALES.join(", ")}`,
    );
  }
  return value as SupportedLocale;
}

export function idempotencyKey(request: Request): string {
  const key = request.headers.get("idempotency-key");
  if (!key) {
    throw new ApiError(
      400,
      "idempotency_key_required",
      "Idempotency-Key header is required",
    );
  }
  if (
    key.length < 8 ||
    key.length > 200 ||
    !/^[\x21-\x7e]+$/.test(key)
  ) {
    throw validationError(
      "Idempotency-Key must be 8 to 200 visible ASCII characters",
    );
  }
  return key;
}

export function singleQueryValue(
  searchParams: URLSearchParams,
  name: string,
): string | undefined {
  const values = searchParams.getAll(name);
  if (values.length > 1) {
    throw validationError(`${name} must not be repeated`);
  }
  return values[0];
}

export function assertAllowedQueryKeys(
  searchParams: URLSearchParams,
  allowedKeys: readonly string[],
): void {
  const allowed = new Set(allowedKeys);
  const unexpected = [...new Set(searchParams.keys())].filter((key) =>
    !allowed.has(key)
  );
  if (unexpected.length) {
    throw validationError("Query contains unsupported parameters", {
      parameters: unexpected,
    });
  }
}

export function queryBoolean(
  value: string | undefined,
  field: string,
): boolean | undefined {
  if (value === undefined) return undefined;
  if (value === "true") return true;
  if (value === "false") return false;
  throw validationError(`${field} must be true or false`);
}

export function queryInteger(
  value: string | undefined,
  field: string,
  min: number,
  max: number,
): number | undefined {
  if (value === undefined) return undefined;
  if (!/^-?\d+$/.test(value)) {
    throw validationError(`${field} must be an integer`);
  }
  return integerValue(Number(value), field, min, max);
}

// Presence and value are two checks because the completion route reads
// completed between them, and which error comes first is part of its answer.
export function requireBaseVersion(input: JsonObject): void {
  if (!hasOwn(input, "base_version")) {
    throw validationError("base_version is required");
  }
}

export function baseVersionValue(value: unknown): number {
  return integerValue(value, "base_version", 1, Number.MAX_SAFE_INTEGER);
}

export function queryBaseVersion(searchParams: URLSearchParams): number {
  const value = queryInteger(
    singleQueryValue(searchParams, "base_version"),
    "base_version",
    1,
    Number.MAX_SAFE_INTEGER,
  );
  if (value === undefined) {
    throw validationError("base_version is required");
  }
  return value;
}
