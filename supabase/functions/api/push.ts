// Web Push reminders. The device routes (/push/settings, /push/subscriptions)
// act with the caller's JWT like every product route. The internal dispatch
// route is called by the database through pg_net with a shared secret: it
// opens no database connection, holds no database credential, and sends only
// to the allowed push services.

import { ApiError } from "../_shared/http.ts";
import {
  assertAllowedKeys,
  booleanValue,
  hasOwn,
  integerValue,
  isJsonObject,
  type JsonObject,
  localeValue,
  stringValue,
  timestampValue,
  uuidValue,
  validationError,
} from "../_shared/validation.ts";
import {
  type ReminderCopyInput,
  reminderNotification,
} from "../_shared/push-copy.ts";
import {
  base64UrlDecode,
  base64UrlEncode,
  createVapidSigner,
  encryptPushMessage,
  isAllowedPushEndpoint,
  type PushOutcome,
  sendPushMessage,
  type VapidCredentials,
  type VapidSigner,
} from "../_shared/web-push.ts";

export const PUSH_DISPATCH_MAX_BODY_BYTES = 256 * 1024;
export const PUSH_DISPATCH_MAX_MESSAGES = 50;
export const PUSH_DISPATCH_CONCURRENCY = 10;
/**
 * No push starts later than this after the request arrived. With the 5 s
 * request timeout the answer is ready well inside pg_net's 30 s limit, so a
 * timeout there always means the answer was lost.
 */
export const PUSH_DISPATCH_DEADLINE_MS = 20_000;
/**
 * The claim sets a batch's not_after one minute ahead. One further ahead than
 * this did not come from the claim, or the clocks disagree, so it is refused.
 */
export const PUSH_DISPATCH_MAX_LEAD_MS = 5 * 60 * 1000;

const DEFAULT_VAPID_SUBJECT = "https://www.molip.app";
const NOT_AFTER_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const DISPATCH_SECRET_PATTERN = /^[A-Za-z0-9_-]{43,}$/;
// The formats api_upsert_push_subscription and the table constraints accept.
const P256DH_PATTERN = /^B[A-P][A-Za-z0-9_-]{85}$/;
const AUTH_SECRET_PATTERN = /^[A-Za-z0-9_-]{22}$/;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The last instant JavaScript and Postgres both write as a plain ISO date. */
const MAX_EXPIRATION_MS = Date.UTC(9999, 11, 31, 23, 59, 59, 999);
const DISPATCH_MESSAGE_KEYS = [
  "delivery_id",
  "task_id",
  "endpoint",
  "p256dh",
  "auth",
  "locale",
  "time_zone",
  "title",
  "starts_at",
  "offset_minutes",
] as const;

const encoder = new TextEncoder();

export interface PushConfig {
  enabled: boolean;
  /** Settings that keep an enabled deployment dark: names, never values. */
  problems: string[];
  vapid: VapidCredentials;
  dispatchSecret: string;
}

function decodedKey(value: string): Uint8Array | null {
  try {
    return base64UrlDecode(value);
  } catch {
    return null;
  }
}

function vapidSubject(value: string): string | null {
  if (!value) return DEFAULT_VAPID_SUBJECT;
  if (value.length > 256) return null;
  if (/^mailto:[^\s@]+@[^\s@]+$/.test(value)) return value;
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && !url.username && !url.password) {
      return value;
    }
  } catch {
    // Not a URL either.
  }
  return null;
}

/**
 * Off unless PUSH_REMINDERS_ENABLED is "true" and the VAPID keys, the
 * dispatch secret and the optional subject are well formed.
 */
export function pushConfig(
  read: (name: string) => string | undefined,
): PushConfig {
  const publicKey = read("PUSH_VAPID_PUBLIC_KEY")?.trim() ?? "";
  const privateKey = read("PUSH_VAPID_PRIVATE_KEY")?.trim() ?? "";
  const dispatchSecret = read("PUSH_DISPATCH_SECRET")?.trim() ?? "";
  const subject = vapidSubject(read("PUSH_VAPID_SUBJECT")?.trim() ?? "");
  const publicBytes = decodedKey(publicKey);
  const config: PushConfig = {
    enabled: false,
    problems: [],
    vapid: {
      // Browsers and push services see one canonical spelling of the key.
      publicKey: publicBytes ? base64UrlEncode(publicBytes) : publicKey,
      privateKey,
      subject: subject ?? DEFAULT_VAPID_SUBJECT,
    },
    dispatchSecret,
  };
  if (read("PUSH_REMINDERS_ENABLED") !== "true") return config;

  const problems: string[] = [];
  if (publicBytes?.length !== 65 || publicBytes[0] !== 4) {
    problems.push("PUSH_VAPID_PUBLIC_KEY");
  }
  if (decodedKey(privateKey)?.length !== 32) {
    problems.push("PUSH_VAPID_PRIVATE_KEY");
  }
  if (!DISPATCH_SECRET_PATTERN.test(dispatchSecret)) {
    problems.push("PUSH_DISPATCH_SECRET");
  }
  if (subject === null) problems.push("PUSH_VAPID_SUBJECT");
  return { ...config, enabled: problems.length === 0, problems };
}

let checkedKeyPair: { publicKey: string; privateKey: string } | null = null;
let keyPairMatches: Promise<boolean> = Promise.resolve(false);

/**
 * WebCrypto accepts a VAPID private key next to someone else's public key.
 * Browsers would then subscribe with a key nothing can sign for, so a
 * mismatched pair keeps the feature off. Checked once per isolate and pair.
 */
function vapidKeysMatch(vapid: VapidCredentials): Promise<boolean> {
  if (
    checkedKeyPair?.publicKey !== vapid.publicKey ||
    checkedKeyPair.privateKey !== vapid.privateKey
  ) {
    checkedKeyPair = {
      publicKey: vapid.publicKey,
      privateKey: vapid.privateKey,
    };
    keyPairMatches = createVapidSigner(vapid).then(() => true, () => false);
  }
  return keyPairMatches;
}

/** pushConfig, plus the check that the two VAPID keys belong together. */
export async function resolvePushConfig(
  read: (name: string) => string | undefined,
): Promise<PushConfig> {
  const config = pushConfig(read);
  if (!config.enabled || await vapidKeysMatch(config.vapid)) return config;
  return {
    ...config,
    enabled: false,
    problems: ["PUSH_VAPID_PUBLIC_KEY", "PUSH_VAPID_PRIVATE_KEY"],
  };
}

let reportedProblems = "";

/** Says once per isolate and cause why an enabled deployment stays dark. */
export function reportPushConfigProblems(problems: string[]): void {
  const key = problems.join(",");
  if (!key || key === reportedProblems) return;
  reportedProblems = key;
  console.warn(JSON.stringify({
    category: "push_configuration_invalid",
    settings: problems,
  }));
}

function contractError(subject: string): ApiError {
  return new ApiError(
    500,
    "internal_error",
    `${subject} response is malformed`,
    undefined,
    undefined,
    "push_contract",
  );
}

export function parsePushSettingsUpdate(input: JsonObject): boolean {
  assertAllowedKeys(input, ["show_task_title"]);
  if (!hasOwn(input, "show_task_title")) {
    throw validationError("show_task_title is required");
  }
  return booleanValue(input.show_task_title, "show_task_title");
}

/** GET and PATCH /push/settings answer with exactly these two fields. */
export function pushSettingsResponse(
  value: unknown,
  config: PushConfig,
): JsonObject {
  if (!isJsonObject(value) || typeof value.show_task_title !== "boolean") {
    throw contractError("push settings");
  }
  return {
    vapid_public_key: config.vapid.publicKey,
    show_task_title: value.show_task_title,
  };
}

export interface PushSubscriptionArgs {
  endpoint: string;
  p256dh: string;
  auth_secret: string;
  expires_at: string | null;
  /**
   * Set by the web's start-up sync: only a row the caller already owns is
   * refreshed, so opening Molip never moves another account's device without
   * the "알림 켜기" click.
   */
  refresh_only: boolean;
}

/** PUT /push/subscriptions: a browser PushSubscription in API field names. */
export function parsePushSubscription(
  input: JsonObject,
): PushSubscriptionArgs {
  assertAllowedKeys(input, [
    "endpoint",
    "keys",
    "expiration_time",
    "refresh_only",
  ]);
  if (!hasOwn(input, "endpoint") || !hasOwn(input, "keys")) {
    throw validationError("endpoint and keys are required");
  }
  const endpoint = stringValue(input.endpoint, "endpoint") as string;
  if (!isAllowedPushEndpoint(endpoint)) {
    throw validationError(
      "endpoint must be an https URL of a supported push service, at most 1024 characters",
    );
  }
  if (!isJsonObject(input.keys)) {
    throw validationError("keys must be an object");
  }
  assertAllowedKeys(input.keys, ["p256dh", "auth"]);
  const { p256dh, auth } = input.keys;
  if (typeof p256dh !== "string" || !P256DH_PATTERN.test(p256dh)) {
    throw validationError(
      "p256dh must be an uncompressed P-256 public key in base64url",
    );
  }
  if (typeof auth !== "string" || !AUTH_SECRET_PATTERN.test(auth)) {
    throw validationError("auth must be a 16-byte secret in base64url");
  }
  const expiration = input.expiration_time ?? null;
  return {
    endpoint,
    p256dh,
    auth_secret: auth,
    expires_at: expiration === null ? null : new Date(
      integerValue(expiration, "expiration_time", 0, MAX_EXPIRATION_MS),
    ).toISOString(),
    refresh_only: hasOwn(input, "refresh_only")
      ? booleanValue(input.refresh_only, "refresh_only")
      : false,
  };
}

function isTimestampText(value: unknown): value is string {
  return typeof value === "string" && value.length <= 64 &&
    Number.isFinite(Date.parse(value));
}

/** The device record never carries the endpoint or keys back. */
export function pushSubscriptionResponse(value: unknown): JsonObject {
  if (
    !isJsonObject(value) ||
    typeof value.id !== "string" || !UUID_PATTERN.test(value.id) ||
    !isTimestampText(value.created_at) || !isTimestampText(value.updated_at)
  ) {
    throw contractError("push subscription");
  }
  return {
    subscription: {
      id: value.id,
      created_at: value.created_at,
      updated_at: value.updated_at,
    },
  };
}

/** Compares the dispatch secret without leaking its length or content. */
export async function dispatchSecretMatches(
  given: string | null,
  expected: string,
): Promise<boolean> {
  if (given === null || !expected) return false;
  // Equal-length digests leave nothing for the comparison's timing to show.
  const [left, right] = await Promise.all(
    [given, expected].map(async (value) =>
      new Uint8Array(
        await crypto.subtle.digest("SHA-256", encoder.encode(value)),
      )
    ),
  );
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left[index] ^ right[index];
  }
  return difference === 0;
}

/** One reminder for one device, as _molip_push_claim_batches builds it. */
export interface PushDispatchMessage extends ReminderCopyInput {
  delivery_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

/**
 * pg_net keeps a request queued for as long as its worker is stalled. A batch
 * that arrives after its not_after would announce tasks late, so it is
 * refused before anything is sent, and the database fails it without a
 * resend. `now` is epoch milliseconds.
 */
function assertDispatchNotAfter(value: unknown, now: number): void {
  const notAfter = typeof value === "string" && NOT_AFTER_PATTERN.test(value)
    ? Date.parse(value)
    : Number.NaN;
  // The round trip also refuses dates like 2027-02-30 that parsing may roll
  // over to the next month.
  if (
    !Number.isFinite(notAfter) ||
    new Date(notAfter).toISOString() !==
      `${(value as string).slice(0, 19)}.000Z`
  ) {
    throw validationError(
      "not_after must be a UTC time in the form YYYY-MM-DDTHH:MM:SSZ",
    );
  }
  if (notAfter < now) throw validationError("not_after has passed");
  if (notAfter - now > PUSH_DISPATCH_MAX_LEAD_MS) {
    throw validationError("not_after is more than 5 minutes ahead");
  }
}

/**
 * The batch comes from the database, so any deviation from its contract is
 * refused whole: the database then fails the batch without sending it again.
 */
export function parsePushDispatch(
  input: JsonObject,
  now: number = Date.now(),
): PushDispatchMessage[] {
  assertAllowedKeys(input, ["batch_id", "not_after", "messages"]);
  uuidValue(input.batch_id, "batch_id");
  assertDispatchNotAfter(input.not_after, now);
  if (
    !Array.isArray(input.messages) || input.messages.length < 1 ||
    input.messages.length > PUSH_DISPATCH_MAX_MESSAGES
  ) {
    throw validationError(
      `messages must hold 1 to ${PUSH_DISPATCH_MAX_MESSAGES} messages`,
    );
  }
  const deliveries = new Set<string>();
  return input.messages.map((item: unknown, index: number) => {
    const field = (name: string) => `messages[${index}].${name}`;
    if (!isJsonObject(item)) {
      throw validationError(`messages[${index}] must be an object`);
    }
    assertAllowedKeys(item, DISPATCH_MESSAGE_KEYS);
    for (const key of DISPATCH_MESSAGE_KEYS) {
      if (!hasOwn(item, key)) {
        throw validationError(`${field(key)} is required`);
      }
    }
    const deliveryId = uuidValue(
      item.delivery_id,
      field("delivery_id"),
    ) as string;
    if (deliveries.has(deliveryId)) {
      throw validationError(`${field("delivery_id")} is repeated`);
    }
    deliveries.add(deliveryId);
    const p256dh = stringValue(item.p256dh, field("p256dh")) as string;
    if (!P256DH_PATTERN.test(p256dh)) {
      throw validationError(`${field("p256dh")} is not a P-256 public key`);
    }
    const auth = stringValue(item.auth, field("auth")) as string;
    if (!AUTH_SECRET_PATTERN.test(auth)) {
      throw validationError(`${field("auth")} is not a 16-byte secret`);
    }
    return {
      delivery_id: deliveryId,
      task_id: uuidValue(item.task_id, field("task_id")) as string,
      endpoint: stringValue(item.endpoint, field("endpoint"), {
        min: 1,
        max: 1024,
      }) as string,
      p256dh,
      auth,
      locale: localeValue(item.locale),
      time_zone: stringValue(item.time_zone, field("time_zone"), {
        min: 1,
        max: 64,
      }) as string,
      // The database cuts titles to 100 characters before they are queued.
      title: stringValue(item.title, field("title"), {
        min: 1,
        max: 100,
        nullable: true,
      }),
      starts_at: timestampValue(
        item.starts_at,
        field("starts_at"),
        false,
      ) as string,
      offset_minutes: integerValue(
        item.offset_minutes,
        field("offset_minutes"),
        0,
        525_600,
      ),
    };
  });
}

/** What the database reads back from the dispatch response. */
export interface PushDispatchResult {
  delivery_id: string;
  outcome: PushOutcome;
  http_status: number | null;
}

export interface PushDispatchOptions {
  vapid: VapidCredentials;
  /** When no further push may start, in the units of `now`. */
  deadline: number;
  now?: () => number;
  fetch?: typeof fetch;
  concurrency?: number;
  timeoutMs?: number;
}

async function deliver(
  message: PushDispatchMessage,
  authorization: (audience: string) => Promise<string>,
  options: PushDispatchOptions,
): Promise<PushDispatchResult> {
  const result = (
    outcome: PushOutcome,
    httpStatus: number | null = null,
  ): PushDispatchResult => ({
    delivery_id: message.delivery_id,
    outcome,
    http_status: httpStatus,
  });
  // The database allows the same hosts; this keeps a drifted or forged batch
  // from making the Edge Function call anywhere else.
  if (!isAllowedPushEndpoint(message.endpoint)) return result("failed");

  let body: Uint8Array<ArrayBuffer>;
  try {
    body = await encryptPushMessage(
      encoder.encode(JSON.stringify(reminderNotification(message))),
      { p256dh: message.p256dh, auth: message.auth },
    );
  } catch {
    // Keys no browser can decrypt with count against the device.
    return result("failed");
  }
  let header: string;
  try {
    header = await authorization(new URL(message.endpoint).origin);
  } catch {
    return result("retry");
  }
  const attempt = await sendPushMessage(message.endpoint, body, header, {
    fetch: options.fetch,
    timeoutMs: options.timeoutMs,
  });
  return result(attempt.outcome, attempt.httpStatus);
}

/**
 * Sends one batch with at most `concurrency` pushes in flight and answers one
 * result per message, in order. A message not started by the deadline is
 * answered `retry`: it was never sent, so trying again cannot duplicate it.
 */
export async function dispatchPushMessages(
  messages: PushDispatchMessage[],
  options: PushDispatchOptions,
): Promise<PushDispatchResult[]> {
  let signer: VapidSigner;
  try {
    signer = await createVapidSigner(options.vapid);
  } catch {
    throw new ApiError(
      500,
      "configuration_error",
      "Push reminders are not configured",
      undefined,
      undefined,
      "push_configuration_invalid",
    );
  }
  // One token per push service serves the whole batch.
  const tokens = new Map<string, Promise<string>>();
  const authorization = (audience: string) => {
    let token = tokens.get(audience);
    if (!token) {
      token = signer.authorization(audience);
      tokens.set(audience, token);
    }
    return token;
  };

  const now = options.now ?? (() => performance.now());
  const results = new Array<PushDispatchResult>(messages.length);
  let next = 0;
  const lane = async () => {
    while (next < messages.length) {
      const index = next;
      next += 1;
      const message = messages[index];
      results[index] = now() >= options.deadline
        ? {
          delivery_id: message.delivery_id,
          outcome: "retry",
          http_status: null,
        }
        : await deliver(message, authorization, options);
    }
  };
  await Promise.all(
    Array.from(
      {
        length: Math.min(
          options.concurrency ?? PUSH_DISPATCH_CONCURRENCY,
          messages.length,
        ),
      },
      lane,
    ),
  );
  return results;
}

/** Counts by outcome, the only part of a batch that is logged. */
export function outcomeCounts(
  results: PushDispatchResult[],
): Record<PushOutcome, number> {
  const counts: Record<PushOutcome, number> = {
    sent: 0,
    gone: 0,
    retry: 0,
    failed: 0,
  };
  for (const result of results) counts[result.outcome] += 1;
  return counts;
}
