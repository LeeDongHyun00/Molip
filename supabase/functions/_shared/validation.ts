import { ApiError } from "./http.ts";

export type JsonObject = Record<string, unknown>;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const LOCAL_TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;
const RFC3339_PATTERN =
  /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(?:\.\d{1,9})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/i;
const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;
export const SUPPORTED_LOCALES = ["ko", "en", "ja", "zh-CN"] as const;
export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];
export const MAX_JSON_BODY_BYTES = 64 * 1024;

export function validationError(message: string, details?: unknown): ApiError {
  return new ApiError(422, "validation_error", message, details);
}

export async function drainRequestBody(request: Request): Promise<void> {
  const reader = request.body?.getReader();
  if (!reader) return;
  try {
    while (!(await reader.read()).done) {
      // Consume every chunk so the upstream transport can finish cleanly.
    }
  } finally {
    reader.releaseLock();
  }
}

export async function readJsonObject(request: Request): Promise<JsonObject> {
  const contentType = request.headers.get("content-type")?.split(";", 1)[0]
    .trim().toLowerCase();
  const unsupportedMediaType = contentType !== "application/json";

  const contentLength = request.headers.get("content-length");
  const parsedContentLength = contentLength === null
    ? null
    : Number(contentLength);

  const reader = request.body?.getReader();
  const decoder = new TextDecoder();
  let byteLength = 0;
  let text = "";
  // A declared oversized body still has to be drained. Returning while the
  // Supabase gateway is forwarding an unread request can hold the response
  // until its upstream timeout, and canceling the stream can remain pending.
  let oversized = parsedContentLength !== null &&
    Number.isFinite(parsedContentLength) &&
    parsedContentLength > MAX_JSON_BODY_BYTES;

  if (reader) {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        if (unsupportedMediaType || oversized) continue;
        byteLength += value.byteLength;
        if (byteLength > MAX_JSON_BODY_BYTES) {
          oversized = true;
          text = "";
          continue;
        }
        text += decoder.decode(value, { stream: true });
      }
      if (!oversized) text += decoder.decode();
    } finally {
      reader.releaseLock();
    }
  }

  if (unsupportedMediaType) {
    throw new ApiError(
      415,
      "unsupported_media_type",
      "Content-Type must be application/json",
    );
  }

  if (oversized) {
    throw new ApiError(413, "payload_too_large", "Request body is too large");
  }

  let value: unknown;
  try {
    value = JSON.parse(text);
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
  const length = [...parsed].length;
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
