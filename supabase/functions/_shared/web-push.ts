/**
 * Web Push without a library: RFC 8291 message encryption (aes128gcm, RFC
 * 8188), RFC 8292 VAPID authorization, the push services a message may go to,
 * and what a push service's answer means for a delivery.
 *
 * Only WebCrypto is used. Every message gets a fresh salt and sender key;
 * tests pass both in to reproduce the RFC 8291 example byte for byte.
 */

const encoder = new TextEncoder();

const SALT_LENGTH = 16;
const AUTH_SECRET_LENGTH = 16;
const PUBLIC_KEY_LENGTH = 65;
const PRIVATE_KEY_LENGTH = 32;
const HEADER_LENGTH = SALT_LENGTH + 4 + 1 + PUBLIC_KEY_LENGTH;
const TAG_LENGTH = 16;
/** The record size written into each message header (RFC 8188 section 2.1). */
const RECORD_SIZE = 4096;

/**
 * Push services must accept a 4096-byte body (RFC 8030 section 7.2). The
 * header, the padding delimiter and the AES-GCM tag leave this much text.
 */
export const MAX_PUSH_PLAINTEXT_BYTES = 4096 - HEADER_LENGTH - 1 - TAG_LENGTH;
/** A reminder older than the database's grace period is no longer useful. */
export const PUSH_TTL_SECONDS = 600;
export const PUSH_REQUEST_TIMEOUT_MS = 5_000;
/** RFC 8292 allows at most 24 hours. */
export const VAPID_TOKEN_TTL_SECONDS = 12 * 60 * 60;

const ES256 = { name: "ECDSA", hash: "SHA-256" } as const;
const P256_ECDH = { name: "ECDH", namedCurve: "P-256" } as const;
const P256_ECDSA = { name: "ECDSA", namedCurve: "P-256" } as const;

export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(
    /=+$/,
    "",
  );
}

/** Decodes unpadded base64url and throws on anything else. */
export function base64UrlDecode(value: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]*$/.test(value) || value.length % 4 === 1) {
    throw new TypeError("value is not unpadded base64url");
  }
  const binary = atob(value.replaceAll("-", "+").replaceAll("_", "/"));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function base64UrlJson(value: unknown): string {
  return base64UrlEncode(encoder.encode(JSON.stringify(value)));
}

function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const result = new Uint8Array(
    parts.reduce((total, part) => total + part.length, 0),
  );
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

async function hkdf(
  salt: Uint8Array<ArrayBuffer>,
  inputKey: Uint8Array<ArrayBuffer>,
  info: Uint8Array<ArrayBuffer>,
  length: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const key = await crypto.subtle.importKey(
    "raw",
    inputKey,
    "HKDF",
    false,
    ["deriveBits"],
  );
  return new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "HKDF", hash: "SHA-256", salt, info },
      key,
      length * 8,
    ),
  );
}

/** WebCrypto imports a P-256 private scalar only as a JWK with its point. */
async function importPrivateKey(
  privateKey: Uint8Array,
  publicKey: Uint8Array,
  algorithm: EcKeyImportParams,
  usages: KeyUsage[],
): Promise<CryptoKey> {
  return await crypto.subtle.importKey(
    "jwk",
    {
      kty: "EC",
      crv: "P-256",
      d: base64UrlEncode(privateKey),
      x: base64UrlEncode(publicKey.subarray(1, 33)),
      y: base64UrlEncode(publicKey.subarray(33)),
    },
    algorithm,
    false,
    usages,
  );
}

// The push services browsers use today. This is the same rule as
// _molip_push_endpoint_allowed in the database, checked again here so that a
// stored endpoint can never turn the dispatch route into an open relay:
// https on the default port, no user info, and a lower-case host.
const PUSH_ENDPOINT_PATTERN =
  /^https:\/\/(fcm\.googleapis\.com|web\.push\.apple\.com|updates\.push\.services\.mozilla\.com|([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+notify\.windows\.com)\/[-A-Za-z0-9._~:/?&=+%,;@!$*()]*$/;

export function isAllowedPushEndpoint(endpoint: string): boolean {
  return endpoint.length >= 20 && endpoint.length <= 1024 &&
    PUSH_ENDPOINT_PATTERN.test(endpoint);
}

/** The keys of one browser subscription, as the browser reports them. */
export interface PushSubscriptionKeys {
  /** Uncompressed P-256 public key in base64url. */
  p256dh: string;
  /** 16-byte authentication secret in base64url. */
  auth: string;
}

/**
 * The values RFC 8291 requires to be fresh for every message. Only tests pass
 * them, to reproduce known bytes.
 */
export interface PushEncryptionSeed {
  salt: Uint8Array<ArrayBuffer>;
  senderPublicKey: Uint8Array<ArrayBuffer>;
  senderPrivateKey: Uint8Array<ArrayBuffer>;
}

/** The subscription's keys are unusable; the browser must subscribe again. */
export class PushSubscriptionKeyError extends Error {
  constructor() {
    super("Push subscription keys are invalid");
    this.name = "PushSubscriptionKeyError";
  }
}

async function receiverKeys(keys: PushSubscriptionKeys): Promise<{
  publicKey: Uint8Array<ArrayBuffer>;
  key: CryptoKey;
  authSecret: Uint8Array<ArrayBuffer>;
}> {
  try {
    const publicKey = base64UrlDecode(keys.p256dh);
    const authSecret = base64UrlDecode(keys.auth);
    if (
      publicKey.length !== PUBLIC_KEY_LENGTH ||
      authSecret.length !== AUTH_SECRET_LENGTH
    ) {
      throw new RangeError("wrong key length");
    }
    const key = await crypto.subtle.importKey(
      "raw",
      publicKey,
      P256_ECDH,
      false,
      [],
    );
    return { publicKey, key, authSecret };
  } catch {
    throw new PushSubscriptionKeyError();
  }
}

/** Encrypts one push message as a single aes128gcm record (RFC 8291). */
export async function encryptPushMessage(
  plaintext: Uint8Array,
  keys: PushSubscriptionKeys,
  seed?: PushEncryptionSeed,
): Promise<Uint8Array<ArrayBuffer>> {
  if (plaintext.length > MAX_PUSH_PLAINTEXT_BYTES) {
    throw new RangeError("Push message is too long");
  }
  const receiver = await receiverKeys(keys);

  let salt: Uint8Array<ArrayBuffer>;
  let senderPublicKey: Uint8Array<ArrayBuffer>;
  let senderPrivateKey: CryptoKey;
  if (seed) {
    salt = seed.salt;
    senderPublicKey = seed.senderPublicKey;
    senderPrivateKey = await importPrivateKey(
      seed.senderPrivateKey,
      seed.senderPublicKey,
      P256_ECDH,
      ["deriveBits"],
    );
  } else {
    salt = crypto.getRandomValues(new Uint8Array(SALT_LENGTH));
    const pair = await crypto.subtle.generateKey(P256_ECDH, false, [
      "deriveBits",
    ]);
    senderPrivateKey = pair.privateKey;
    senderPublicKey = new Uint8Array(
      await crypto.subtle.exportKey("raw", pair.publicKey),
    );
  }

  let sharedSecret: Uint8Array<ArrayBuffer>;
  try {
    sharedSecret = new Uint8Array(
      await crypto.subtle.deriveBits(
        { name: "ECDH", public: receiver.key },
        senderPrivateKey,
        256,
      ),
    );
  } catch {
    // Deno imports a point that is not on the curve and fails only here.
    throw new PushSubscriptionKeyError();
  }
  const keyMaterial = await hkdf(
    receiver.authSecret,
    sharedSecret,
    concat(
      encoder.encode("WebPush: info\0"),
      receiver.publicKey,
      senderPublicKey,
    ),
    32,
  );
  const contentKey = await hkdf(
    salt,
    keyMaterial,
    encoder.encode("Content-Encoding: aes128gcm\0"),
    16,
  );
  const nonce = await hkdf(
    salt,
    keyMaterial,
    encoder.encode("Content-Encoding: nonce\0"),
    12,
  );

  // One record: the text, then 0x02, which marks the last record.
  const record = new Uint8Array(plaintext.length + 1);
  record.set(plaintext);
  record[plaintext.length] = 2;
  const aesKey = await crypto.subtle.importKey(
    "raw",
    contentKey,
    "AES-GCM",
    false,
    ["encrypt"],
  );
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: nonce },
      aesKey,
      record,
    ),
  );

  const header = new Uint8Array(HEADER_LENGTH);
  header.set(salt);
  new DataView(header.buffer).setUint32(SALT_LENGTH, RECORD_SIZE);
  header[SALT_LENGTH + 4] = PUBLIC_KEY_LENGTH;
  header.set(senderPublicKey, SALT_LENGTH + 5);
  return concat(header, ciphertext);
}

/** The application server identity push services check (RFC 8292). */
export interface VapidCredentials {
  /** Uncompressed P-256 public key in base64url (87 characters). */
  publicKey: string;
  /** The private scalar in base64url (43 characters). */
  privateKey: string;
  /** A contact for push service operators: a mailto: or https: URI. */
  subject: string;
}

/** The configured VAPID keys are malformed or do not belong together. */
export class VapidKeyError extends Error {
  constructor() {
    super("VAPID keys are invalid");
    this.name = "VapidKeyError";
  }
}

export interface VapidSigner {
  /** The Authorization header value for one push service origin. */
  authorization(audience: string): Promise<string>;
}

async function importVapidKey(credentials: VapidCredentials): Promise<{
  signingKey: CryptoKey;
  publicKey: Uint8Array<ArrayBuffer>;
}> {
  const publicKey = base64UrlDecode(credentials.publicKey);
  const privateKey = base64UrlDecode(credentials.privateKey);
  if (
    publicKey.length !== PUBLIC_KEY_LENGTH ||
    privateKey.length !== PRIVATE_KEY_LENGTH
  ) {
    throw new RangeError("wrong key length");
  }
  const signingKey = await importPrivateKey(
    privateKey,
    publicKey,
    P256_ECDSA,
    ["sign"],
  );
  const verifyingKey = await crypto.subtle.importKey(
    "raw",
    publicKey,
    P256_ECDSA,
    false,
    ["verify"],
  );
  // WebCrypto accepts a private scalar next to any public point, and push
  // services would then refuse every message. One signature proves the pair
  // belongs together before anything is sent.
  const probe = encoder.encode("molip vapid key check");
  const signature = await crypto.subtle.sign(ES256, signingKey, probe);
  if (!await crypto.subtle.verify(ES256, verifyingKey, signature, probe)) {
    throw new RangeError("keys do not match");
  }
  return { signingKey, publicKey };
}

export async function createVapidSigner(
  credentials: VapidCredentials,
  now: () => number = Date.now,
): Promise<VapidSigner> {
  let imported: Awaited<ReturnType<typeof importVapidKey>>;
  try {
    imported = await importVapidKey(credentials);
  } catch {
    throw new VapidKeyError();
  }
  const { signingKey } = imported;
  const header = base64UrlJson({ typ: "JWT", alg: "ES256" });
  const key = base64UrlEncode(imported.publicKey);
  return {
    async authorization(audience: string): Promise<string> {
      const claims = base64UrlJson({
        aud: audience,
        exp: Math.floor(now() / 1000) + VAPID_TOKEN_TTL_SECONDS,
        sub: credentials.subject,
      });
      const unsigned = `${header}.${claims}`;
      // WebCrypto ECDSA signatures are already the raw r || s that JWS needs.
      const signature = new Uint8Array(
        await crypto.subtle.sign(ES256, signingKey, encoder.encode(unsigned)),
      );
      return `vapid t=${unsigned}.${base64UrlEncode(signature)}, k=${key}`;
    },
  };
}

export type PushOutcome = "sent" | "gone" | "retry" | "failed";

/** What a push service's status code means for one delivery. */
export function pushOutcome(status: number): PushOutcome {
  if (status === 200 || status === 201 || status === 202) return "sent";
  // The subscription expired or the user revoked permission.
  if (status === 404 || status === 410) return "gone";
  if (status === 429 || (status >= 500 && status <= 599)) return "retry";
  return "failed";
}

export interface PushAttempt {
  outcome: PushOutcome;
  /** The push service's status code; null when it gave no answer. */
  httpStatus: number | null;
}

export interface PushRequestOptions {
  fetch?: typeof fetch;
  timeoutMs?: number;
}

/** Posts one encrypted message. Never throws. */
export async function sendPushMessage(
  endpoint: string,
  body: Uint8Array<ArrayBuffer>,
  authorization: string,
  options: PushRequestOptions = {},
): Promise<PushAttempt> {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    options.timeoutMs ?? PUSH_REQUEST_TIMEOUT_MS,
  );
  try {
    const response = await (options.fetch ?? fetch)(endpoint, {
      method: "POST",
      // A push service has no reason to redirect, and following one would
      // send this request to a host outside the allowlist.
      redirect: "manual",
      headers: {
        authorization,
        "content-encoding": "aes128gcm",
        "content-type": "application/octet-stream",
        ttl: String(PUSH_TTL_SECONDS),
        urgency: "high",
      },
      body,
      signal: controller.signal,
    });
    // Only the status matters; release the connection.
    await response.body?.cancel().catch(() => undefined);
    const status = response.status;
    return {
      outcome: pushOutcome(status),
      httpStatus: status >= 100 && status <= 599 ? status : null,
    };
  } catch {
    // A network failure or timeout: the message may not have arrived.
    return { outcome: "retry", httpStatus: null };
  } finally {
    clearTimeout(timer);
  }
}
