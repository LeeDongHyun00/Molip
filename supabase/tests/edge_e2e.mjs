import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

import { createClient } from "@supabase/supabase-js";

const ORIGIN = process.env.TEST_FRONTEND_ORIGIN ?? "http://localhost:3000";
const PASSWORD = "correct horse battery staple";

function localStatus() {
  try {
    const configuredCli = process.env.SUPABASE_CLI_PATH;
    return JSON.parse(
      execFileSync(
        configuredCli ??
          (process.platform === "win32" ? "npx.cmd" : "npx"),
        configuredCli
          ? ["status", "-o", "json"]
          : ["supabase", "status", "-o", "json"],
        { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
      ),
    );
  } catch (error) {
    const stderr = error?.stderr?.toString().trim();
    throw new Error(
      [
        "The local Supabase stack is not available.",
        "Run `npx supabase start` and `npx supabase db reset --local` first.",
        stderr,
      ].filter(Boolean).join("\n"),
    );
  }
}

function firstValue(...values) {
  return values.find((value) => typeof value === "string" && value.length > 0);
}

function environment() {
  let status = {};
  if (
    !firstValue(
      process.env.SUPABASE_URL,
      process.env.API_URL,
      process.env.VITE_SUPABASE_URL,
    ) ||
    !firstValue(
      process.env.SUPABASE_PUBLISHABLE_KEY,
      process.env.SUPABASE_ANON_KEY,
      process.env.ANON_KEY,
      process.env.VITE_SUPABASE_PUBLISHABLE_KEY,
    )
  ) {
    status = localStatus();
  }

  const url = firstValue(
    process.env.SUPABASE_URL,
    process.env.API_URL,
    process.env.VITE_SUPABASE_URL,
    status.API_URL,
    status.api_url,
  );
  const publishableKey = firstValue(
    process.env.SUPABASE_PUBLISHABLE_KEY,
    process.env.SUPABASE_ANON_KEY,
    process.env.ANON_KEY,
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY,
    status.PUBLISHABLE_KEY,
    status.ANON_KEY,
    status.publishable_key,
    status.anon_key,
  );
  const secretKey = firstValue(
    process.env.SUPABASE_SECRET_KEY,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    process.env.SERVICE_ROLE_KEY,
    status.SECRET_KEY,
    status.SERVICE_ROLE_KEY,
    status.secret_key,
    status.service_role_key,
  );

  assert.ok(url, "A local SUPABASE_URL/API_URL is required");
  assert.ok(publishableKey, "A local publishable/anon key is required");
  return {
    url: url.replace(/\/$/, ""),
    publishableKey,
    secretKey,
  };
}

const env = environment();
const apiBase = `${env.url}/functions/v1/api/api/v1`;
const createdUserIds = [];
let verifiedEmailProviderRejection = false;
const localGateway = ["127.0.0.1", "localhost", "::1"].includes(
  new URL(env.url).hostname,
);

function client(key = env.publishableKey, authorization) {
  return createClient(env.url, key, {
    global: authorization
      ? { headers: { Authorization: `Bearer ${authorization}` } }
      : undefined,
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: false,
    },
  });
}

function waitForChannelSubscription(channel, timeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      callback(value);
    };
    const timeoutId = setTimeout(
      () =>
        finish(
          reject,
          new Error(
            `Realtime subscription did not settle within ${timeoutMs}ms`,
          ),
        ),
      timeoutMs,
    );

    channel.subscribe((status, error) => {
      if (status === "SUBSCRIBED") finish(resolve);
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        finish(
          reject,
          error ?? new Error(`Realtime channel ${status}`),
        );
      }
    });
  });
}

async function openFocusChannel(actor, receiveUpdate, timeoutMs) {
  const expiresAt = Date.now() + timeoutMs;
  let attempt = 0;
  let lastError;

  while (Date.now() < expiresAt) {
    const realtimeDb = client(env.publishableKey, actor.accessToken);
    await realtimeDb.realtime.setAuth(actor.accessToken);
    const channel = realtimeDb
      .channel(`focus-e2e:${actor.id}:${crypto.randomUUID()}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "focus_states",
          filter: `user_id=eq.${actor.id}`,
        },
        receiveUpdate,
      );
    const remainingMs = expiresAt - Date.now();

    try {
      await waitForChannelSubscription(
        channel,
        Math.min(4_000, remainingMs),
      );
      return { channel, realtimeDb };
    } catch (error) {
      lastError = error;
      channel.teardown();
      realtimeDb.realtime.disconnect();
    }

    attempt += 1;
    const backoffMs = Math.min(250 * 2 ** (attempt - 1), 2_000);
    const delayMs = Math.min(backoffMs, expiresAt - Date.now());
    if (delayMs > 0) await delay(delayMs);
  }

  throw new Error(
    `Realtime did not become ready within ${timeoutMs}ms`,
    { cause: lastError },
  );
}

async function observeFocusUpdate(
  actor,
  action,
  payloadMatches,
  timeoutMs = 12_000,
) {
  const updates = [];
  let wakeUpdate = null;
  const receiveUpdate = (payload) => {
    updates.push(payload);
    wakeUpdate?.();
    wakeUpdate = null;
  };
  const waitForUpdate = async (predicate, label, waitMs = timeoutMs) => {
    const expiresAt = Date.now() + waitMs;
    while (true) {
      const matchIndex = updates.findIndex(predicate);
      if (matchIndex >= 0) {
        return updates.splice(matchIndex, 1)[0];
      }
      const remainingMs = expiresAt - Date.now();
      if (remainingMs <= 0) {
        throw new Error(`Timed out waiting for Realtime ${label}`);
      }
      const received = await Promise.race([
        new Promise((resolve) => {
          wakeUpdate = () => resolve(true);
        }),
        delay(remainingMs).then(() => false),
      ]);
      wakeUpdate = null;
      if (!received) {
        throw new Error(`Timed out waiting for Realtime ${label}`);
      }
    }
  };
  const readinessTimeoutMs = localGateway ? 20_000 : timeoutMs;
  const { channel, realtimeDb } = await openFocusChannel(
    actor,
    receiveUpdate,
    readinessTimeoutMs,
  );

  try {
    assert.ok(
      env.secretKey,
      "Realtime readiness probing requires the local secret/service-role key",
    );
    const admin = client(env.secretKey);
    let ready = false;
    let readinessError;
    for (let attempt = 0; attempt < 5 && !ready; attempt += 1) {
      const probeAt = new Date(Date.now() + attempt).toISOString();
      const { error } = await admin
        .from("focus_states")
        .update({ updated_at: probeAt })
        .eq("user_id", actor.id);
      assert.ifError(error);
      try {
        await waitForUpdate(
          (payload) =>
            Date.parse(payload.new.updated_at) === Date.parse(probeAt),
          "readiness probe",
          4_000,
        );
        ready = true;
      } catch (error) {
        readinessError = error;
      }
    }
    if (!ready) throw readinessError;

    const result = await action();
    const payload = await waitForUpdate(
      (candidate) => payloadMatches(result, candidate),
      "focus update",
    );
    return { result, payload };
  } finally {
    await realtimeDb.removeChannel(channel);
    realtimeDb.realtime.disconnect();
  }
}

async function stampGoogleOnlyFixtureAndSignIn(supabase, userId, email) {
  assert.ok(
    env.secretKey,
    "Google-only Edge E2E fixtures require the local secret/service-role key",
  );
  const admin = client(env.secretKey);
  const { data: updated, error: updateError } =
    await admin.auth.admin.updateUserById(userId, {
      app_metadata: {
        provider: "google",
        providers: ["google"],
        molip_e2e_fixture: true,
      },
    });
  assert.ifError(updateError);
  assert.equal(updated.user.app_metadata.provider, "google");
  assert.deepEqual(updated.user.app_metadata.providers, ["google"]);

  const { data: signedIn, error: signInError } =
    await supabase.auth.signInWithPassword({ email, password: PASSWORD });
  assert.ifError(signInError);
  assert.ok(signedIn.session?.access_token);

  const encodedPayload = signedIn.session.access_token.split(".")[1];
  assert.ok(encodedPayload, "fixture access token must be a JWT");
  const payload = JSON.parse(
    Buffer.from(encodedPayload, "base64url").toString("utf8"),
  );
  assert.equal(payload.app_metadata?.provider, "google");
  assert.deepEqual(payload.app_metadata?.providers, ["google"]);
  return signedIn.session.access_token;
}

async function signUp(label, timezone, locale = "ko", acceptLegal = true) {
  const suffix = `${Date.now()}-${crypto.randomUUID()}`;
  const email = `molip-e2e-${label}-${suffix}@example.com`;
  const supabase = client();
  const { data, error } = await supabase.auth.signUp({
    email,
    password: PASSWORD,
    options: { data: { timezone, locale } },
  });
  assert.ifError(error);
  assert.ok(
    data.session?.access_token,
    "Local Auth must have email confirmation disabled for this E2E test",
  );
  assert.ok(data.user?.id);
  createdUserIds.push(data.user.id);
  if (!verifiedEmailProviderRejection) {
    const rejectedEmailSession = await rawRequest(null, "/auth/me", {
      authorization: data.session.access_token,
    });
    expectError(
      rejectedEmailSession,
      401,
      "authentication_provider_not_allowed",
    );
    verifiedEmailProviderRejection = true;
  }
  const accessToken = await stampGoogleOnlyFixtureAndSignIn(
    supabase,
    data.user.id,
    email,
  );
  const actor = {
    id: data.user.id,
    email,
    accessToken,
    db: client(env.publishableKey, accessToken),
  };
  if (acceptLegal) {
    await request(actor, "/auth/me/consent", {
      method: "POST",
      body: {
        document_version: "2026-08-02",
        locale,
        age_confirmed_14_plus: true,
        terms_accepted: true,
        privacy_acknowledged: true,
      },
    });
  }
  return actor;
}

async function signUpWithoutPreferences(label) {
  const suffix = `${Date.now()}-${crypto.randomUUID()}`;
  const email = `molip-e2e-${label}-${suffix}@example.com`;
  const supabase = client();
  const { data, error } = await supabase.auth.signUp({
    email,
    password: PASSWORD,
  });
  assert.ifError(error);
  assert.ok(
    data.session?.access_token,
    "Local Auth must have email confirmation disabled for this E2E test",
  );
  assert.ok(data.user?.id);
  createdUserIds.push(data.user.id);
  const accessToken = await stampGoogleOnlyFixtureAndSignIn(
    supabase,
    data.user.id,
    email,
  );
  const actor = {
    id: data.user.id,
    email,
    accessToken,
    db: client(env.publishableKey, accessToken),
  };
  await request(actor, "/auth/me/consent", {
    method: "POST",
    body: {
      document_version: "2026-08-02",
      locale: "ko",
      age_confirmed_14_plus: true,
      terms_accepted: true,
      privacy_acknowledged: true,
    },
  });
  return actor;
}

async function rawRequest(
  actor,
  path,
  {
    method = "GET",
    body,
    idempotencyKey,
    origin = ORIGIN,
    authorization = actor?.accessToken,
    apikey = true,
    contentType = body === undefined ? undefined : "application/json",
    extraHeaders,
  } = {},
) {
  const headers = new Headers(extraHeaders);
  headers.set("accept", "application/json");
  if (apikey) headers.set("apikey", env.publishableKey);
  if (authorization) headers.set("authorization", `Bearer ${authorization}`);
  if (origin !== null) headers.set("origin", origin);
  if (idempotencyKey) headers.set("idempotency-key", idempotencyKey);
  if (contentType) headers.set("content-type", contentType);

  const response = await fetch(`${apiBase}${path}`, {
    method,
    headers,
    body: body === undefined
      ? undefined
      : typeof body === "string"
      ? body
      : JSON.stringify(body),
  });
  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  return { response, data };
}

async function request(actor, path, options = {}) {
  const result = await rawRequest(actor, path, options);
  if (!result.response.ok) {
    throw new Error(
      `${options.method ?? "GET"} ${path} returned ${result.response.status}: ${
        JSON.stringify(result.data)
      }`,
    );
  }
  return result;
}

function expectError(result, status, code) {
  assert.equal(result.response.status, status, JSON.stringify(result.data));
  assert.equal(result.data?.error?.code, code, JSON.stringify(result.data));
  assert.equal(typeof result.data?.error?.message, "string");
  assert.equal(
    result.response.headers.get("cache-control"),
    "no-store",
    "error responses must not be cached",
  );
}

function localDate(timezone, instant = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant);
  const value = Object.fromEntries(
    parts.filter(({ type }) => type !== "literal").map(({ type, value }) => [
      type,
      value,
    ]),
  );
  return `${value.year}-${value.month}-${value.day}`;
}

function mondayOf(date) {
  const instant = new Date(`${date}T00:00:00.000Z`);
  const daysFromMonday = (instant.getUTCDay() + 6) % 7;
  instant.setUTCDate(instant.getUTCDate() - daysFromMonday);
  return instant.toISOString().slice(0, 10);
}

function shiftDate(date, days) {
  const instant = new Date(`${date}T00:00:00.000Z`);
  instant.setUTCDate(instant.getUTCDate() + days);
  return instant.toISOString().slice(0, 10);
}

function assertTaskContract(task) {
  assert.ok(task && typeof task === "object");
  assert.ok(
    Number.isSafeInteger(task.version) && task.version >= 1,
    `task version must be a positive safe integer: ${JSON.stringify(task)}`,
  );
  assert.ok(
    !Number.isNaN(Date.parse(task.updated_at)),
    `task updated_at must be an RFC3339 timestamp: ${JSON.stringify(task)}`,
  );
  for (
    const field of [
      "schedule_input_mode",
      "duration_minutes",
      "end_day_offset",
      "reminder_enabled",
      "reminder_offset_minutes",
      "repeat_frequency",
      "repeat_interval",
      "repeat_end_type",
      "repeat_end_date",
      "repeat_end_count",
      "recurrence_series_id",
      "recurrence_sequence",
      "recurrence_anchor_date",
      "next_occurrence_id",
    ]
  ) {
    assert.ok(
      Object.hasOwn(task, field),
      `task response is missing ${field}: ${JSON.stringify(task)}`,
    );
  }
  assert.ok(
    task.end_day_offset === 0 || task.end_day_offset === 1,
    `task end_day_offset must be 0 or 1: ${JSON.stringify(task)}`,
  );
}

async function cleanup() {
  if (!env.secretKey) {
    console.warn(
      "No local secret/service-role key was found; test users will be removed by the next db reset.",
    );
    return;
  }
  const admin = client(env.secretKey);
  for (const id of createdUserIds.reverse()) {
    const { error } = await admin.auth.admin.deleteUser(id);
    if (error) {
      console.warn(`Could not remove local test user ${id}: ${error.message}`);
    }
  }
}

async function main() {
  console.log(`Molip Edge E2E: ${apiBase}`);

  const health = await request(null, "/health", {
    origin: null,
    authorization: null,
  });
  assert.equal(health.data.status, "ok");
  assert.ok(!Number.isNaN(Date.parse(health.data.server_now)));
  assert.equal(health.data.capabilities?.roadmap, true);
  assert.equal(health.data.capabilities?.roadmap_today, true);
  assert.equal(health.data.capabilities?.roadmap_stage_update, true);
  assert.equal(health.data.capabilities?.gpt_roadmap_import, true);

  const corsHealth = await request(null, "/health", {
    authorization: null,
  });
  assert.match(
    corsHealth.response.headers.get("access-control-expose-headers") ?? "",
    /retry-after/i,
    "browser clients must be able to read Retry-After",
  );

  const preflight = await rawRequest(null, "/projects", {
    method: "OPTIONS",
    authorization: null,
    apikey: false,
    extraHeaders: {
      "access-control-request-method": "POST",
      "access-control-request-headers":
        "authorization, apikey, content-type, idempotency-key",
    },
  });
  assert.ok(
    [200, 204].includes(preflight.response.status),
    `unexpected preflight status ${preflight.response.status}`,
  );
  const preflightOrigin = preflight.response.headers.get(
    "access-control-allow-origin",
  );
  if (localGateway) {
    assert.ok(
      [ORIGIN, "*"].includes(preflightOrigin),
      `unexpected local gateway origin ${preflightOrigin}`,
    );
  } else {
    assert.equal(preflightOrigin, ORIGIN);
  }
  assert.match(
    preflight.response.headers.get("access-control-allow-headers") ?? "",
    /authorization/i,
  );
  assert.match(
    preflight.response.headers.get("access-control-allow-headers") ?? "",
    /idempotency-key/i,
  );

  const rejectedOrigin = await rawRequest(null, "/health", {
    origin: "https://attacker.invalid",
    authorization: null,
  });
  expectError(rejectedOrigin, 403, "origin_not_allowed");
  const rejectedAllowOrigin = rejectedOrigin.response.headers.get(
    "access-control-allow-origin",
  );
  if (localGateway) {
    assert.ok(
      rejectedAllowOrigin === null || rejectedAllowOrigin === "*",
      `unexpected local gateway origin ${rejectedAllowOrigin}`,
    );
  } else {
    assert.equal(rejectedAllowOrigin, null);
  }

  const unauthorized = await rawRequest(null, "/projects", {
    authorization: null,
  });
  expectError(unauthorized, 401, "unauthorized");

  const consentActor = await signUp(
    "consent-gate",
    "Asia/Seoul",
    "ko",
    false,
  );
  const gatedProjects = await rawRequest(consentActor, "/projects");
  expectError(gatedProjects, 403, "consent_required");
  const disconnectedWithoutConsent = await request(
    consentActor,
    "/oauth/grants/revoke",
    { method: "POST" },
  );
  assert.deepEqual(disconnectedWithoutConsent.data, { disconnected: true });
  const disconnectWithBody = await rawRequest(
    consentActor,
    "/oauth/grants/revoke",
    { method: "POST", body: {} },
  );
  expectError(disconnectWithBody, 422, "validation_error");
  const pendingConsentProfile = await request(consentActor, "/auth/me");
  assert.equal(pendingConsentProfile.data.user.consent_required, true);
  assert.equal(pendingConsentProfile.data.user.consent_version, null);
  const staleConsent = await rawRequest(consentActor, "/auth/me/consent", {
    method: "POST",
    body: {
      document_version: "2026-07-29",
      locale: "ko",
      age_confirmed_14_plus: true,
      terms_accepted: true,
      privacy_acknowledged: true,
    },
  });
  expectError(staleConsent, 422, "validation_error");
  const acceptedConsent = await request(consentActor, "/auth/me/consent", {
    method: "POST",
    body: {
      document_version: "2026-08-02",
      locale: "ko",
      age_confirmed_14_plus: true,
      terms_accepted: true,
      privacy_acknowledged: true,
    },
  });
  assert.equal(acceptedConsent.data.user.consent_required, false);
  assert.equal(acceptedConsent.data.user.consent_version, "2026-08-02");
  await request(consentActor, "/projects");

  const alice = await signUp("alice", "Asia/Seoul");
  const bob = await signUp("bob", "UTC");
  const effectiveTimerActor = await signUp("timer-effective", "UTC");

  const me = await request(alice, "/auth/me");
  assert.deepEqual({
    id: me.data.user.id,
    email: me.data.user.email,
    timezone: me.data.user.timezone,
    locale: me.data.user.locale,
    preferences_initialized: me.data.user.preferences_initialized,
  }, {
    id: alice.id,
    email: alice.email,
    timezone: "Asia/Seoul",
    locale: "ko",
    preferences_initialized: true,
  });
  assert.equal(me.data.user.consent_required, false);
  assert.equal(me.data.user.consent_version, "2026-08-02");

  const profileUpdate = await request(alice, "/auth/me", {
    method: "PATCH",
    body: { timezone: "America/New_York", locale: "ja" },
  });
  assert.deepEqual({
    id: profileUpdate.data.user.id,
    email: profileUpdate.data.user.email,
    timezone: profileUpdate.data.user.timezone,
    locale: profileUpdate.data.user.locale,
    preferences_initialized:
      profileUpdate.data.user.preferences_initialized,
  }, {
    id: alice.id,
    email: alice.email,
    timezone: "America/New_York",
    locale: "ja",
    preferences_initialized: true,
  });
  const localeOnlyUpdate = await request(alice, "/auth/me", {
    method: "PATCH",
    body: { locale: "zh-CN" },
  });
  assert.equal(localeOnlyUpdate.data.user.timezone, "America/New_York");
  assert.equal(localeOnlyUpdate.data.user.locale, "zh-CN");
  await request(alice, "/auth/me", {
    method: "PATCH",
    body: { timezone: "Asia/Seoul", locale: "ko" },
  });
  const badTimezone = await rawRequest(alice, "/auth/me", {
    method: "PATCH",
    body: { timezone: "Mars/Olympus_Mons" },
  });
  expectError(badTimezone, 422, "validation_error");
  const badLocale = await rawRequest(alice, "/auth/me", {
    method: "PATCH",
    body: { locale: "fr" },
  });
  expectError(badLocale, 422, "validation_error");
  const emptyProfilePatch = await rawRequest(alice, "/auth/me", {
    method: "PATCH",
    body: {},
  });
  expectError(emptyProfilePatch, 422, "validation_error");
  const unsupportedProfileField = await rawRequest(alice, "/auth/me", {
    method: "PATCH",
    body: { locale: "en", role: "admin" },
  });
  expectError(unsupportedProfileField, 422, "validation_error");
  const profileAfterRejectedPatches = await request(alice, "/auth/me");
  assert.equal(profileAfterRejectedPatches.data.user.timezone, "Asia/Seoul");
  assert.equal(profileAfterRejectedPatches.data.user.locale, "ko");
  assert.equal(
    profileAfterRejectedPatches.data.user.preferences_initialized,
    true,
  );

  const googleLike = await signUpWithoutPreferences("google-preferences");
  const uninitializedProfile = await request(googleLike, "/auth/me");
  assert.deepEqual({
    id: uninitializedProfile.data.user.id,
    email: uninitializedProfile.data.user.email,
    timezone: uninitializedProfile.data.user.timezone,
    locale: uninitializedProfile.data.user.locale,
    preferences_initialized:
      uninitializedProfile.data.user.preferences_initialized,
  }, {
    id: googleLike.id,
    email: googleLike.email,
    timezone: "UTC",
    locale: "ko",
    preferences_initialized: false,
  });
  const claimedProfile = await request(
    googleLike,
    "/auth/me/preferences/claim",
    {
      method: "POST",
      body: { timezone: "Asia/Tokyo", locale: "ja" },
    },
  );
  assert.deepEqual({
    id: claimedProfile.data.user.id,
    email: claimedProfile.data.user.email,
    timezone: claimedProfile.data.user.timezone,
    locale: claimedProfile.data.user.locale,
    preferences_initialized:
      claimedProfile.data.user.preferences_initialized,
  }, {
    id: googleLike.id,
    email: googleLike.email,
    timezone: "Asia/Tokyo",
    locale: "ja",
    preferences_initialized: true,
  });
  const replayedClaim = await request(
    googleLike,
    "/auth/me/preferences/claim",
    {
      method: "POST",
      body: { timezone: "America/New_York", locale: "en" },
    },
  );
  assert.equal(replayedClaim.data.user.timezone, "Asia/Tokyo");
  assert.equal(replayedClaim.data.user.locale, "ja");
  const incompleteClaim = await rawRequest(
    googleLike,
    "/auth/me/preferences/claim",
    {
      method: "POST",
      body: { locale: "ko" },
    },
  );
  expectError(incompleteClaim, 422, "validation_error");

  const malformed = await rawRequest(alice, "/projects", {
    method: "POST",
    body: "{",
    idempotencyKey: "malformed-json-key",
  });
  expectError(malformed, 400, "invalid_json");
  const oversized = await rawRequest(alice, "/projects", {
    method: "POST",
    body: `"${"x".repeat(64 * 1024)}"`,
    idempotencyKey: "oversized-json-key",
  });
  expectError(oversized, 413, "payload_too_large");
  const wrongMediaType = await rawRequest(alice, "/projects", {
    method: "POST",
    body: "{}",
    contentType: "text/plain",
    idempotencyKey: "wrong-media-type-key",
  });
  expectError(wrongMediaType, 415, "unsupported_media_type");

  const sharedProjectKey = `shared-project-${crypto.randomUUID()}`;
  const aliceProjectRequests = await Promise.all([
    rawRequest(alice, "/projects", {
      method: "POST",
      body: { name: "Alice project", color: "#123ABC" },
      idempotencyKey: sharedProjectKey,
    }),
    rawRequest(alice, "/projects", {
      method: "POST",
      body: { name: "Alice project", color: "#123ABC" },
      idempotencyKey: sharedProjectKey,
    }),
  ]);
  for (const result of aliceProjectRequests) {
    assert.equal(result.response.status, 201, JSON.stringify(result.data));
  }
  assert.deepEqual(aliceProjectRequests[0].data, aliceProjectRequests[1].data);
  const aliceProject = aliceProjectRequests[0].data;

  const changedReplay = await rawRequest(alice, "/projects", {
    method: "POST",
    body: { name: "Different payload" },
    idempotencyKey: sharedProjectKey,
  });
  expectError(changedReplay, 409, "conflict");

  const bobProject = (
    await request(bob, "/projects", {
      method: "POST",
      body: { name: "Bob project" },
      idempotencyKey: sharedProjectKey,
    })
  ).data;
  assert.notEqual(bobProject.id, aliceProject.id);

  const aliceProjects = await request(alice, "/projects");
  assert.equal(
    aliceProjects.data.projects.filter(({ id }) => id === aliceProject.id)
      .length,
    1,
  );
  assert.ok(
    aliceProjects.data.projects.every(({ id }) => id !== bobProject.id),
  );

  const bobProjectAsAlice = await rawRequest(
    alice,
    `/projects/${bobProject.id}`,
  );
  expectError(bobProjectAsAlice, 404, "not_found");
  const { data: rlsHiddenProjects, error: rlsReadError } = await alice.db
    .from("projects")
    .select("id")
    .eq("id", bobProject.id);
  assert.ifError(rlsReadError);
  assert.deepEqual(rlsHiddenProjects, []);

  const { error: spoofOwnerError } = await alice.db.from("projects").insert({
    user_id: bob.id,
    name: "spoofed owner",
  });
  assert.ok(spoofOwnerError, "RLS must reject a forged project user_id");

  const today = localDate("Asia/Seoul");
  const dayStart = new Date(`${today}T00:00:00+09:00`);
  const dayEnd = new Date(dayStart.getTime() + 86_400_000);
  const createTaskKey = `boundary-task-${crypto.randomUUID()}`;
  const boundaryTaskBody = {
    project_id: aliceProject.id,
    title: "Boundary task",
    notes: "searchable needle",
    estimate_minutes: 25,
    priority: 4,
    due_at: dayStart.toISOString(),
    scheduled_date: null,
    start_time: "09:15",
    end_time: "10:45",
  };
  const boundaryTask = (
    await request(alice, "/tasks", {
      method: "POST",
      body: boundaryTaskBody,
      idempotencyKey: createTaskKey,
    })
  ).data;
  assertTaskContract(boundaryTask);
  assert.equal(boundaryTask.start_time, "09:15");
  assert.equal(boundaryTask.end_time, "10:45");
  assert.equal(boundaryTask.schedule_input_mode, "end_time");
  assert.equal(boundaryTask.duration_minutes, 90);
  assert.equal(
    boundaryTask.estimate_minutes,
    90,
    "the server must derive estimates from the planned time range",
  );
  assert.ok(!("planned_start_time" in boundaryTask));
  assert.ok(!("planned_end_time" in boundaryTask));
  const boundaryReplay = await request(alice, "/tasks", {
    method: "POST",
    body: boundaryTaskBody,
    idempotencyKey: createTaskKey,
  });
  assert.deepEqual(boundaryReplay.data, boundaryTask);

  const outsideTask = (
    await request(alice, "/tasks", {
      method: "POST",
      body: {
        title: "Exact next-day boundary",
        due_at: dayEnd.toISOString(),
      },
      idempotencyKey: `outside-task-${crypto.randomUUID()}`,
    })
  ).data;
  const secondTimerTask = (
    await request(alice, "/tasks", {
      method: "POST",
      body: { title: "Timer competitor", priority: 1 },
      idempotencyKey: `timer-task-${crypto.randomUUID()}`,
    })
  ).data;
  const scheduledOnlyTask = (
    await request(alice, "/tasks", {
      method: "POST",
      body: { title: "Scheduled-only task", scheduled_date: today },
      idempotencyKey: `scheduled-task-${crypto.randomUUID()}`,
    })
  ).data;
  const futureDate = shiftDate(today, 7);
  const scheduleContractTask = (
    await request(alice, "/tasks", {
      method: "POST",
      body: {
        title: "Duration, reminder, and repeat contract",
        scheduled_date: futureDate,
        start_time: "09:15",
        end_day_offset: 0,
        schedule_input_mode: "duration",
        duration_minutes: 90,
        reminder_enabled: true,
        reminder_offset_minutes: 15,
        repeat_frequency: "weekly",
        repeat_interval: 2,
        repeat_end_type: "count",
        repeat_end_count: 3,
      },
      idempotencyKey: `schedule-contract-${crypto.randomUUID()}`,
    })
  ).data;
  assertTaskContract(scheduleContractTask);
  assert.equal(scheduleContractTask.scheduled_date, futureDate);
  assert.equal(scheduleContractTask.start_time, "09:15");
  assert.equal(scheduleContractTask.end_time, "10:45");
  assert.equal(scheduleContractTask.schedule_input_mode, "duration");
  assert.equal(scheduleContractTask.duration_minutes, 90);
  assert.equal(scheduleContractTask.end_day_offset, 0);
  assert.equal(scheduleContractTask.estimate_minutes, 90);
  assert.equal(scheduleContractTask.reminder_enabled, true);
  assert.equal(scheduleContractTask.reminder_offset_minutes, 15);
  assert.equal(scheduleContractTask.repeat_frequency, "weekly");
  assert.equal(scheduleContractTask.repeat_interval, 2);
  assert.equal(scheduleContractTask.repeat_end_type, "count");
  assert.equal(scheduleContractTask.repeat_end_count, 3);
  assert.equal(scheduleContractTask.recurrence_series_id, scheduleContractTask.id);
  assert.equal(scheduleContractTask.recurrence_sequence, 1);
  assert.equal(scheduleContractTask.recurrence_anchor_date, futureDate);
  assert.match(
    scheduleContractTask.next_occurrence_id,
    /^[0-9a-f-]{36}$/i,
  );
  const scheduleContractPreview = (
    await request(
      alice,
      `/tasks/${scheduleContractTask.next_occurrence_id}`,
    )
  ).data;
  assert.equal(
    scheduleContractPreview.scheduled_date,
    shiftDate(futureDate, 14),
  );
  assert.equal(scheduleContractPreview.recurrence_sequence, 2);
  assert.equal(scheduleContractPreview.end_day_offset, 0);

  const overnightTask = (
    await request(alice, "/tasks", {
      method: "POST",
      body: {
        title: "Overnight recurring contract",
        scheduled_date: futureDate,
        start_time: "23:30",
        end_day_offset: 1,
        schedule_input_mode: "duration",
        duration_minutes: 90,
        repeat_frequency: "daily",
        repeat_end_type: "count",
        repeat_end_count: 3,
      },
      idempotencyKey: `overnight-contract-${crypto.randomUUID()}`,
    })
  ).data;
  assertTaskContract(overnightTask);
  assert.equal(overnightTask.start_time, "23:30");
  assert.equal(overnightTask.end_time, "01:00");
  assert.equal(overnightTask.end_day_offset, 1);
  assert.equal(overnightTask.duration_minutes, 90);
  assert.equal(overnightTask.estimate_minutes, 90);
  assert.match(overnightTask.next_occurrence_id, /^[0-9a-f-]{36}$/i);
  const overnightPreview = (
    await request(alice, `/tasks/${overnightTask.next_occurrence_id}`)
  ).data;
  assert.equal(overnightPreview.scheduled_date, shiftDate(futureDate, 1));
  assert.equal(overnightPreview.end_day_offset, 1);
  assert.equal(overnightPreview.duration_minutes, 90);

  const completedOvernightPreview = (
    await request(
      alice,
      `/tasks/${overnightPreview.id}/completion`,
      {
        method: "POST",
        body: {
          completed: true,
          base_version: overnightPreview.version,
        },
        idempotencyKey:
          `overnight-preview-complete-${crypto.randomUUID()}`,
      },
    )
  ).data;
  assert.ok(completedOvernightPreview.completed_at);
  assert.equal(completedOvernightPreview.end_day_offset, 1);
  assert.match(
    completedOvernightPreview.next_occurrence_id,
    /^[0-9a-f-]{36}$/i,
  );
  const overnightThirdOccurrence = (
    await request(
      alice,
      `/tasks/${completedOvernightPreview.next_occurrence_id}`,
    )
  ).data;
  assert.equal(
    overnightThirdOccurrence.scheduled_date,
    shiftDate(futureDate, 2),
  );
  assert.equal(overnightThirdOccurrence.end_day_offset, 1);
  assert.equal(overnightThirdOccurrence.duration_minutes, 90);

  const linkedPreviewDelete = await rawRequest(
    alice,
    `/tasks/${scheduleContractPreview.id}`
      + `?base_version=${scheduleContractPreview.version}`,
    {
      method: "DELETE",
      idempotencyKey: `linked-preview-delete-${crypto.randomUUID()}`,
    },
  );
  expectError(linkedPreviewDelete, 409, "conflict");
  const protectedScheduleContract = (
    await request(alice, `/tasks/${scheduleContractTask.id}`)
  ).data;
  assert.equal(
    protectedScheduleContract.next_occurrence_id,
    scheduleContractPreview.id,
    "a rejected preview deletion must preserve the recurrence link",
  );
  const protectedSchedulePreview = (
    await request(alice, `/tasks/${scheduleContractPreview.id}`)
  ).data;
  assert.equal(protectedSchedulePreview.id, scheduleContractPreview.id);
  const terminateScheduleContractKey =
    `terminate-schedule-contract-${crypto.randomUUID()}`;
  const terminateScheduleContractPath =
    `/tasks/${protectedScheduleContract.id}`
    + `?base_version=${protectedScheduleContract.version}`;
  const terminatedScheduleContract = await request(
    alice,
    terminateScheduleContractPath,
    {
      method: "DELETE",
      idempotencyKey: terminateScheduleContractKey,
    },
  );
  assert.equal(terminatedScheduleContract.response.status, 204);
  const terminatedScheduleContractReplay = await request(
    alice,
    terminateScheduleContractPath,
    {
      method: "DELETE",
      idempotencyKey: terminateScheduleContractKey,
    },
  );
  assert.equal(terminatedScheduleContractReplay.response.status, 204);
  expectError(
    await rawRequest(alice, `/tasks/${scheduleContractTask.id}`),
    404,
    "not_found",
  );
  expectError(
    await rawRequest(alice, `/tasks/${scheduleContractPreview.id}`),
    404,
    "not_found",
  );

  const mismatchedOvernightOffset = await rawRequest(alice, "/tasks", {
    method: "POST",
    body: {
      title: "Mismatched overnight offset",
      scheduled_date: futureDate,
      start_time: "23:30",
      end_time: "01:00",
      end_day_offset: 0,
    },
    idempotencyKey: `overnight-mismatch-${crypto.randomUUID()}`,
  });
  expectError(mismatchedOvernightOffset, 422, "validation_error");

  const unsupportedTaskField = await rawRequest(alice, "/tasks", {
    method: "POST",
    body: {
      title: "Unsupported task contract",
      bogus_field: true,
    },
    idempotencyKey: `unsupported-task-field-${crypto.randomUUID()}`,
  });
  expectError(unsupportedTaskField, 422, "validation_error");

  const finalSupportedDateTask = (
    await request(alice, "/tasks", {
      method: "POST",
      body: {
        title: "Final supported recurrence date",
        scheduled_date: "9999-12-31",
        repeat_frequency: "daily",
      },
      idempotencyKey: `final-date-task-${crypto.randomUUID()}`,
    })
  ).data;
  const finalSupportedDateCompletion = await request(
    alice,
    `/tasks/${finalSupportedDateTask.id}/completion`,
    {
      method: "POST",
      body: {
        completed: true,
        base_version: finalSupportedDateTask.version,
      },
      idempotencyKey: `final-date-complete-${crypto.randomUUID()}`,
    },
  );
  assert.ok(finalSupportedDateCompletion.data.completed_at);
  assert.equal(finalSupportedDateCompletion.data.next_occurrence_id, null);
  const completedRecurrenceChange = await rawRequest(
    alice,
    `/tasks/${finalSupportedDateTask.id}`,
    {
      method: "PATCH",
      body: {
        repeat_interval: 2,
        base_version: finalSupportedDateCompletion.data.version,
      },
      idempotencyKey: `completed-recurrence-${crypto.randomUUID()}`,
    },
  );
  expectError(completedRecurrenceChange, 409, "conflict");

  const atomicTimerTask = (
    await request(alice, "/tasks", {
      method: "POST",
      body: { title: "Atomic completion timer" },
      idempotencyKey: `atomic-timer-task-${crypto.randomUUID()}`,
    })
  ).data;
  const bobCalendarTask = (
    await request(bob, "/tasks", {
      method: "POST",
      body: { title: "Bob private calendar task", scheduled_date: today },
      idempotencyKey: `bob-calendar-task-${crypto.randomUUID()}`,
    })
  ).data;
  const effectiveTimerTask = (
    await request(effectiveTimerActor, "/tasks", {
      method: "POST",
      body: { title: "Effective intent timer task" },
      idempotencyKey: `effective-timer-task-${crypto.randomUUID()}`,
    })
  ).data;

  const crossOwnerTask = await rawRequest(alice, "/tasks", {
    method: "POST",
    body: { title: "Cross owner", project_id: bobProject.id },
    idempotencyKey: `cross-task-${crypto.randomUUID()}`,
  });
  assert.ok(
    [403, 404, 422].includes(crossOwnerTask.response.status),
    JSON.stringify(crossOwnerTask.data),
  );

  const firstPage = await request(alice, "/tasks?limit=2&offset=0");
  assert.equal(firstPage.data.tasks.length, 2);
  assert.equal(firstPage.data.has_more, true);
  assert.equal(firstPage.data.next_offset, 2);
  firstPage.data.tasks.forEach(assertTaskContract);
  const secondPage = await request(
    alice,
    `/tasks?limit=2&offset=${firstPage.data.next_offset}`,
  );
  assert.equal(secondPage.data.tasks.length, 2);
  assert.equal(secondPage.data.next_offset, 4);
  assert.equal(
    new Set([
      ...firstPage.data.tasks.map(({ id }) => id),
      ...secondPage.data.tasks.map(({ id }) => id),
    ]).size,
    4,
    "offset pages must not repeat tasks",
  );

  const keysetFirstPage = await request(alice, "/tasks?limit=2");
  assert.equal(keysetFirstPage.data.tasks.length, 2);
  assert.equal(keysetFirstPage.data.has_more, true);
  assert.match(keysetFirstPage.data.next_cursor, /^[A-Za-z0-9_-]+$/);
  const insertedAfterFirstPage = (
    await request(alice, "/tasks", {
      method: "POST",
      body: { title: "Inserted during keyset traversal" },
      idempotencyKey: `keyset-insert-${crypto.randomUUID()}`,
    })
  ).data;
  const keysetSecondPage = await request(
    alice,
    `/tasks?limit=2&cursor=${encodeURIComponent(keysetFirstPage.data.next_cursor)}`,
  );
  assert.equal(keysetSecondPage.data.tasks.length, 2);
  assert.equal(keysetSecondPage.data.next_offset, null);
  assert.equal(
    new Set([
      ...keysetFirstPage.data.tasks.map(({ id }) => id),
      ...keysetSecondPage.data.tasks.map(({ id }) => id),
    ]).size,
    4,
    "keyset pages must not repeat tasks after a concurrent insert",
  );
  assert.ok(
    !keysetSecondPage.data.tasks.some(
      ({ id }) => id === insertedAfterFirstPage.id,
    ),
    "a task inserted ahead of the cursor must not shift the remaining traversal",
  );

  const todayCarryover = (
    await request(alice, "/tasks", {
      method: "POST",
      body: {
        title: "Today pagination contract carryover",
        scheduled_date: shiftDate(today, -1),
        start_time: "23:30",
        end_time: "01:00",
      },
      idempotencyKey: `today-carryover-${crypto.randomUUID()}`,
    })
  ).data;
  const todayPageItem = (
    await request(alice, "/tasks", {
      method: "POST",
      body: {
        title: "Today pagination contract regular",
        scheduled_date: today,
      },
      idempotencyKey: `today-page-item-${crypto.randomUUID()}`,
    })
  ).data;
  const todayPageOne = await request(
    alice,
    "/tasks?today=true&q=Today%20pagination%20contract&limit=1",
  );
  assert.equal(todayPageOne.data.tasks.length, 1);
  assert.equal(todayPageOne.data.tasks[0].id, todayPageItem.id);
  assert.equal(todayPageOne.data.has_more, true);
  assert.match(todayPageOne.data.next_cursor, /^[A-Za-z0-9_-]+$/);
  const todayPageTwo = await request(
    alice,
    "/tasks?today=true&q=Today%20pagination%20contract&limit=1"
      + `&cursor=${encodeURIComponent(todayPageOne.data.next_cursor)}`,
  );
  assert.equal(todayPageTwo.data.tasks.length, 1);
  assert.equal(todayPageTwo.data.tasks[0].id, todayCarryover.id);
  assert.equal(todayPageTwo.data.has_more, false);
  assert.equal(todayPageTwo.data.next_cursor, null);
  const todayOffsetPage = await request(
    alice,
    "/tasks?today=true&q=Today%20pagination%20contract&limit=1&offset=1",
  );
  assert.deepEqual(
    todayOffsetPage.data.tasks.map(({ id }) => id),
    [todayCarryover.id],
    "Today cursor and offset pages must use the same carry-over candidate set",
  );
  const todayDateWithCarryover = await request(
    alice,
    `/tasks/day?date=${today}`,
  );
  assert.ok(
    todayDateWithCarryover.data.tasks.some(
      ({ id, end_day_offset: endDayOffset }) =>
        id === todayCarryover.id && endDayOffset === 1,
    ),
    "the date endpoint must include the same unfinished overnight carry-over",
  );
  for (const temporaryTask of [todayPageItem, todayCarryover]) {
    const deletedTemporaryTask = await request(
      alice,
      `/tasks/${temporaryTask.id}?base_version=${temporaryTask.version}`,
      {
        method: "DELETE",
        idempotencyKey:
          `today-pagination-cleanup-${temporaryTask.id}`,
      },
    );
    assert.equal(deletedTemporaryTask.response.status, 204);
  }

  const filteredToday = await request(
    alice,
    "/tasks?today=true&q=needle&priority=4",
  );
  assert.deepEqual(
    filteredToday.data.tasks.map(({ id }) => id),
    [boundaryTask.id],
  );
  const allToday = await request(alice, "/tasks?today=true");
  const todayIds = allToday.data.tasks.map(({ id }) => id);
  assert.ok(todayIds.includes(boundaryTask.id));
  assert.ok(todayIds.includes(scheduledOnlyTask.id));
  assert.ok(!todayIds.includes(outsideTask.id));

  const tasksForToday = await request(alice, `/tasks/day?date=${today}`);
  assert.equal(tasksForToday.data.date, today);
  assert.equal(tasksForToday.data.timezone, "Asia/Seoul");
  assert.deepEqual(
    tasksForToday.data.tasks.map(({ id }) => id).sort(),
    [boundaryTask.id, scheduledOnlyTask.id].sort(),
  );
  assert.ok(
    tasksForToday.data.tasks.every(({ id }) => id !== bobCalendarTask.id),
  );

  const bobTasksForToday = await request(bob, `/tasks/day?date=${today}`);
  assert.deepEqual(
    bobTasksForToday.data.tasks.map(({ id }) => id),
    [bobCalendarTask.id],
  );

  const bootstrap = await request(alice, `/bootstrap?date=${today}&today=true`);
  assert.equal(bootstrap.data.date, today);
  assert.equal(bootstrap.data.timezone, "Asia/Seoul");
  assert.ok(Array.isArray(bootstrap.data.projects));
  assert.equal(typeof bootstrap.data.tasks.has_more, "boolean");
  assert.equal(typeof bootstrap.data.timer.revision, "number");
  assert.equal(bootstrap.data.days.length, 3);
  assert.equal(bootstrap.data.days[1].date, today);
  assert.deepEqual(
    bootstrap.data.days[1].tasks.map(({ id }) => id).sort(),
    tasksForToday.data.tasks.map(({ id }) => id).sort(),
    "the bootstrap day plan must equal the date endpoint",
  );
  assert.deepEqual(
    bootstrap.data.tasks.tasks.map(({ id }) => id).sort(),
    allToday.data.tasks.map(({ id }) => id).sort(),
    "the bootstrap task page must equal the filtered list endpoint",
  );
  assert.ok(
    bootstrap.data.days[1].tasks.every((task) => "roadmap_stage_id" in task),
    "bootstrap day tasks carry the full public task shape",
  );
  expectError(await rawRequest(alice, "/bootstrap"), 422, "validation_error");
  expectError(
    await rawRequest(alice, `/bootstrap?date=${today}&unknown=1`),
    422,
    "validation_error",
  );

  for (const period of ["day", "week", "month"]) {
    const activity = await request(
      alice,
      `/reports/tasks?period=${period}&anchor=${today}`,
    );
    assert.equal(activity.data.period, period);
    assert.equal(activity.data.anchor, today);
    assert.equal(activity.data.timezone, "Asia/Seoul");
    assert.equal(
      activity.data.summary.total_tasks,
      activity.data.summary.completed_tasks +
        activity.data.summary.incomplete_tasks,
    );
    assert.equal(
      activity.data.summary.total_tasks,
      activity.data.days.reduce(
        (total, day) => total + day.total_tasks,
        0,
      ),
    );
    assert.ok(activity.data.days.some(({ date }) => date === today));
  }

  const dailyActivity = await request(
    alice,
    `/reports/tasks?period=day&anchor=${today}`,
  );
  assert.deepEqual(dailyActivity.data.summary, {
    total_tasks: 2,
    completed_tasks: 0,
    incomplete_tasks: 2,
  });
  assert.equal(dailyActivity.data.days.length, 1);

  const bobActivity = await request(
    bob,
    `/reports/tasks?period=day&anchor=${today}`,
  );
  assert.deepEqual(bobActivity.data.summary, {
    total_tasks: 1,
    completed_tasks: 0,
    incomplete_tasks: 1,
  });

  for (
    const path of [
      "/reports/tasks",
      `/reports/tasks?period=year&anchor=${today}`,
      "/reports/tasks?period=month&anchor=2026-02-29",
      `/reports/tasks?period=day&period=week&anchor=${today}`,
      `/reports/tasks?period=day&anchor=${today}&extra=true`,
      "/tasks/day?date=2026-02-29",
      `/tasks/day?date=${today}&date=${today}`,
      `/tasks/day?date=${today}&extra=true`,
      "/tasks?limit=0",
      "/tasks?limit=101",
      "/tasks?offset=-1",
      "/tasks?cursor=not%2Fbase64",
      "/tasks?cursor=abcde",
      `/tasks?cursor=${encodeURIComponent(keysetFirstPage.data.next_cursor)}&offset=0`,
      "/tasks?limit=2&limit=3",
    ]
  ) {
    expectError(
      await rawRequest(alice, path),
      422,
      "validation_error",
    );
  }

  const rescheduleKey = `reschedule-${crypto.randomUUID()}`;
  const rescheduleBody = {
    start_time: "10:00",
    end_time: "10:30",
    estimate_minutes: 999,
    base_version: boundaryTask.version,
  };
  const rescheduledTask = await request(alice, `/tasks/${boundaryTask.id}`, {
    method: "PATCH",
    body: rescheduleBody,
    idempotencyKey: rescheduleKey,
  });
  assertTaskContract(rescheduledTask.data);
  assert.ok(rescheduledTask.data.version > boundaryTask.version);
  assert.equal(rescheduledTask.data.start_time, "10:00");
  assert.equal(rescheduledTask.data.end_time, "10:30");
  assert.equal(
    rescheduledTask.data.estimate_minutes,
    30,
    "task updates must derive estimates in the database",
  );
  const rescheduleReplay = await request(
    alice,
    `/tasks/${boundaryTask.id}`,
    {
      method: "PATCH",
      body: rescheduleBody,
      idempotencyKey: rescheduleKey,
    },
  );
  assert.deepEqual(
    rescheduleReplay.data,
    rescheduledTask.data,
    "a retried task patch must replay the original response",
  );

  const stalePatch = await rawRequest(alice, `/tasks/${boundaryTask.id}`, {
    method: "PATCH",
    body: {
      title: "A stale client must not overwrite the current task",
      base_version: boundaryTask.version,
    },
    idempotencyKey: `stale-patch-${crypto.randomUUID()}`,
  });
  expectError(stalePatch, 409, "conflict");

  for (
    const body of [
      { start_time: "11:00", end_time: null },
      { start_time: "9:00", end_time: "10:00" },
    ]
  ) {
    expectError(
      await rawRequest(alice, `/tasks/${boundaryTask.id}`, {
        method: "PATCH",
        body: {
          ...body,
          base_version: rescheduledTask.data.version,
        },
        idempotencyKey: `invalid-patch-${crypto.randomUUID()}`,
      }),
      422,
      "validation_error",
    );
  }

  const clearedTask = await request(alice, `/tasks/${boundaryTask.id}`, {
    method: "PATCH",
    body: {
      project_id: null,
      due_at: null,
      scheduled_date: null,
      start_time: null,
      end_time: null,
      title: "Boundary task updated",
      base_version: rescheduledTask.data.version,
    },
    idempotencyKey: `clear-task-${crypto.randomUUID()}`,
  });
  assertTaskContract(clearedTask.data);
  assert.ok(clearedTask.data.version > rescheduledTask.data.version);
  assert.equal(clearedTask.data.project_id, null);
  assert.equal(clearedTask.data.due_at, null);
  assert.equal(clearedTask.data.scheduled_date, null);
  assert.equal(clearedTask.data.start_time, null);
  assert.equal(clearedTask.data.end_time, null);

  const completionKey = `complete-task-${crypto.randomUUID()}`;
  const completionBody = {
    completed: true,
    base_version: clearedTask.data.version,
  };
  const completion = await request(
    alice,
    `/tasks/${boundaryTask.id}/completion`,
    {
      method: "POST",
      body: completionBody,
      idempotencyKey: completionKey,
    },
  );
  assertTaskContract(completion.data);
  assert.ok(completion.data.completed_at);
  assert.ok(completion.data.version > clearedTask.data.version);
  const completionTimestamp = completion.data.completed_at;
  const completionReplay = await request(
    alice,
    `/tasks/${boundaryTask.id}/completion`,
    {
      method: "POST",
      body: completionBody,
      idempotencyKey: completionKey,
    },
  );
  assert.deepEqual(
    completionReplay.data,
    completion.data,
    "an idempotency-key replay must preserve the completion timestamp",
  );
  const completionNoOp = await request(
    alice,
    `/tasks/${boundaryTask.id}/completion`,
    {
      method: "POST",
      body: {
        completed: true,
        base_version: completion.data.version,
      },
      idempotencyKey: `complete-no-op-${crypto.randomUUID()}`,
    },
  );
  assert.equal(completionNoOp.data.completed_at, completionTimestamp);
  assert.equal(
    completionNoOp.data.version,
    completion.data.version,
    "setting the same completion state must not increment task version",
  );
  const staleCompletion = await rawRequest(
    alice,
    `/tasks/${boundaryTask.id}/completion`,
    {
      method: "POST",
      body: {
        completed: false,
        base_version: clearedTask.data.version,
      },
      idempotencyKey: `stale-completion-${crypto.randomUUID()}`,
    },
  );
  expectError(staleCompletion, 409, "conflict");

  const disposable = (
    await request(alice, "/tasks", {
      method: "POST",
      body: { title: "Disposable" },
      idempotencyKey: `disposable-${crypto.randomUUID()}`,
    })
  ).data;
  const deleteKey = `delete-task-${crypto.randomUUID()}`;
  const deletePath = `/tasks/${disposable.id}?base_version=${disposable.version}`;
  const deleted = await request(alice, deletePath, {
    method: "DELETE",
    idempotencyKey: deleteKey,
  });
  assert.equal(deleted.response.status, 204);
  const deleteReplay = await request(alice, deletePath, {
    method: "DELETE",
    idempotencyKey: deleteKey,
  });
  assert.equal(deleteReplay.response.status, 204);
  const deletedRead = await rawRequest(alice, `/tasks/${disposable.id}`);
  expectError(deletedRead, 404, "not_found");

  const missingKeyOversizedTimer = await rawRequest(
    alice,
    "/timers/start",
    {
      method: "POST",
      body: `"${"x".repeat(64 * 1024)}"`,
    },
  );
  expectError(missingKeyOversizedTimer, 413, "payload_too_large");

  const focusBeforeInvalidStarts = await request(alice, "/timers/current");
  const completedTimerStart = await rawRequest(alice, "/timers/start", {
    method: "POST",
    body: {
      task_id: boundaryTask.id,
      expected_timer_id: null,
      base_revision: focusBeforeInvalidStarts.data.revision,
    },
    idempotencyKey: `completed-timer-start-${crypto.randomUUID()}`,
  });
  expectError(completedTimerStart, 409, "conflict");
  const deletedTimerStart = await rawRequest(alice, "/timers/start", {
    method: "POST",
    body: {
      task_id: disposable.id,
      expected_timer_id: null,
      base_revision: focusBeforeInvalidStarts.data.revision,
    },
    idempotencyKey: `deleted-timer-start-${crypto.randomUUID()}`,
  });
  expectError(deletedTimerStart, 404, "not_found");

  const directTimerWrite = await alice.db.from("timers").insert({
    user_id: alice.id,
    task_id: secondTimerTask.id,
    status: "running",
    started_at: new Date().toISOString(),
    segment_started_at: new Date().toISOString(),
  });
  assert.ok(
    directTimerWrite.error,
    "authenticated clients must not directly forge timer rows",
  );
  const ownFocusState = await alice.db
    .from("focus_states")
    .select("user_id, current_timer_id, revision");
  assert.ifError(ownFocusState.error);
  assert.equal(ownFocusState.data.length, 1);
  assert.equal(ownFocusState.data[0].user_id, alice.id);
  const directFocusWrite = await alice.db
    .from("focus_states")
    .update({ revision: ownFocusState.data[0].revision + 1 })
    .eq("user_id", alice.id);
  assert.ok(
    directFocusWrite.error,
    "authenticated clients must not forge canonical focus revisions",
  );
  const unversionedPause = await rawRequest(alice, "/timers/pause", {
    method: "POST",
    body: { task_id: null },
    idempotencyKey: `unversioned-pause-${crypto.randomUUID()}`,
  });
  expectError(
    unversionedPause,
    409,
    "conflict",
  );

  const observedTimerStarts = await observeFocusUpdate(
    alice,
    () =>
      Promise.all([
        rawRequest(alice, "/timers/start", {
          method: "POST",
          body: {
            task_id: outsideTask.id,
            expected_timer_id: null,
            base_revision: focusBeforeInvalidStarts.data.revision,
          },
          idempotencyKey: `timer-start-a-${crypto.randomUUID()}`,
        }),
        rawRequest(alice, "/timers/start", {
          method: "POST",
          body: {
            task_id: secondTimerTask.id,
            expected_timer_id: null,
            base_revision: focusBeforeInvalidStarts.data.revision,
          },
          idempotencyKey: `timer-start-b-${crypto.randomUUID()}`,
        }),
      ]),
    (results, payload) =>
      results.some(
        ({ response, data }) =>
          response.status === 200
          && data.revision === payload.new.revision,
      ),
  );
  const timerStarts = observedTimerStarts.result;
  assert.deepEqual(
    timerStarts.map(({ response }) => response.status).sort(),
    [200, 409],
    timerStarts.map(({ data }) => JSON.stringify(data)).join("\n"),
  );
  const started = timerStarts.find(({ response }) => response.status === 200);
  const rejectedStart = timerStarts.find(
    ({ response }) => response.status === 409,
  );
  assert.equal(started.data.timer.status, "running");
  assert.equal(started.data.revision, focusBeforeInvalidStarts.data.revision + 1);
  assert.equal(
    observedTimerStarts.payload.new.revision,
    started.data.revision,
    "the other client receives the winning focus revision through Realtime",
  );
  assert.equal(
    rejectedStart.data.error.details.current.timer.id,
    started.data.timer.id,
    "a stale client receives the canonical winning timer in conflict details",
  );
  assert.ok(!Number.isNaN(Date.parse(started.data.server_now)));

  await delay(1_150);
  const recovered = await request(alice, "/timers/current");
  assert.equal(recovered.data.timer.id, started.data.timer.id);
  assert.ok(
    recovered.data.elapsed_seconds >= started.data.elapsed_seconds + 1,
    "current timer must advance from server wall-clock timestamps",
  );

  const paused = await request(alice, "/timers/pause", {
    method: "POST",
    body: {
      expected_timer_id: recovered.data.timer.id,
      base_revision: recovered.data.revision,
    },
    idempotencyKey: `timer-pause-${crypto.randomUUID()}`,
  });
  assert.equal(paused.data.timer.status, "paused");
  assert.equal(paused.data.revision, started.data.revision + 1);
  const pausedElapsed = paused.data.elapsed_seconds;
  await delay(1_150);
  const stillPaused = await request(alice, "/timers/current");
  assert.equal(stillPaused.data.elapsed_seconds, pausedElapsed);

  const resumed = await request(alice, "/timers/resume", {
    method: "POST",
    body: {
      expected_timer_id: paused.data.timer.id,
      base_revision: paused.data.revision,
    },
    idempotencyKey: `timer-resume-${crypto.randomUUID()}`,
  });
  await delay(1_150);
  const stopped = await request(alice, "/timers/stop", {
    method: "POST",
    body: {
      expected_timer_id: resumed.data.timer.id,
      base_revision: resumed.data.revision,
    },
    idempotencyKey: `timer-stop-${crypto.randomUUID()}`,
  });
  assert.equal(stopped.data.timer, null);
  assert.equal(stopped.data.revision, resumed.data.revision + 1);
  assert.ok(stopped.data.elapsed_seconds >= pausedElapsed + 1);

  const activeRows = await alice.db
    .from("timers")
    .select("id")
    .in("status", ["running", "paused"]);
  assert.ifError(activeRows.error);
  assert.equal(activeRows.data.length, 0);

  const trackedTaskId = started.data.timer.task_id;
  const trackedTask = await request(alice, `/tasks/${trackedTaskId}`);
  assert.ok(trackedTask.data.tracked_seconds >= pausedElapsed + 1);

  const effectiveFocusBeforeStart = await request(
    effectiveTimerActor,
    "/timers/current",
  );
  const incompleteEffectiveIntent = await rawRequest(
    effectiveTimerActor,
    "/timers/start",
    {
      method: "POST",
      body: {
        task_id: effectiveTimerTask.id,
        expected_timer_id: null,
        base_revision: effectiveFocusBeforeStart.data.revision,
        effective_at: new Date().toISOString(),
      },
      idempotencyKey: `timer-effective-incomplete-${crypto.randomUUID()}`,
    },
  );
  expectError(incompleteEffectiveIntent, 422, "validation_error");
  assert.match(
    incompleteEffectiveIntent.data.error.message,
    /effective_at.*effective_elapsed_seconds.*together/i,
  );

  const effectiveStartAt = new Date(Date.now() - 30_000);
  const effectivePauseAt = new Date(effectiveStartAt.getTime() + 10_000);
  const effectiveResumeAt = new Date(effectiveStartAt.getTime() + 12_000);
  const effectiveStopAt = new Date(effectiveStartAt.getTime() + 17_000);
  const effectiveStart = await request(effectiveTimerActor, "/timers/start", {
    method: "POST",
    body: {
      task_id: effectiveTimerTask.id,
      expected_timer_id: null,
      base_revision: effectiveFocusBeforeStart.data.revision,
      effective_at: effectiveStartAt.toISOString(),
      effective_elapsed_seconds: 0,
    },
    idempotencyKey: `timer-effective-start-${crypto.randomUUID()}`,
  });
  assert.equal(
    Date.parse(effectiveStart.data.timer.started_at),
    effectiveStartAt.getTime(),
    "v3 start stores the click time rather than request processing time",
  );

  const inconsistentEffectivePause = await rawRequest(
    effectiveTimerActor,
    "/timers/pause",
    {
      method: "POST",
      body: {
        expected_timer_id: effectiveStart.data.timer.id,
        base_revision: effectiveStart.data.revision,
        effective_at: effectivePauseAt.toISOString(),
        effective_elapsed_seconds: 99,
      },
      idempotencyKey: `timer-effective-invalid-${crypto.randomUUID()}`,
    },
  );
  expectError(inconsistentEffectivePause, 422, "validation_error");

  const effectivePauseKey = `timer-effective-pause-${crypto.randomUUID()}`;
  const effectivePauseBody = {
    expected_timer_id: effectiveStart.data.timer.id,
    base_revision: effectiveStart.data.revision,
    effective_at: effectivePauseAt.toISOString(),
    effective_elapsed_seconds: 10,
  };
  const effectivePause = await request(
    effectiveTimerActor,
    "/timers/pause",
    {
    method: "POST",
    body: effectivePauseBody,
    idempotencyKey: effectivePauseKey,
    },
  );
  assert.equal(effectivePause.data.timer.status, "paused");
  assert.equal(effectivePause.data.elapsed_seconds, 10);

  const effectivePauseReplay = await request(
    effectiveTimerActor,
    "/timers/pause",
    {
    method: "POST",
    body: effectivePauseBody,
    idempotencyKey: effectivePauseKey,
    },
  );
  assert.deepEqual(
    effectivePauseReplay.data,
    effectivePause.data,
    "v3 replays an identical effective intent exactly",
  );
  const changedEffectivePause = await rawRequest(
    effectiveTimerActor,
    "/timers/pause",
    {
    method: "POST",
    body: {
      ...effectivePauseBody,
      effective_elapsed_seconds: 11,
    },
    idempotencyKey: effectivePauseKey,
    },
  );
  expectError(changedEffectivePause, 409, "conflict");

  const effectiveResume = await request(
    effectiveTimerActor,
    "/timers/resume",
    {
    method: "POST",
    body: {
      expected_timer_id: effectivePause.data.timer.id,
      base_revision: effectivePause.data.revision,
      effective_at: effectiveResumeAt.toISOString(),
      effective_elapsed_seconds: 10,
    },
    idempotencyKey: `timer-effective-resume-${crypto.randomUUID()}`,
    },
  );
  assert.equal(effectiveResume.data.timer.status, "running");

  const effectiveStop = await request(effectiveTimerActor, "/timers/stop", {
    method: "POST",
    body: {
      expected_timer_id: effectiveResume.data.timer.id,
      base_revision: effectiveResume.data.revision,
      effective_at: effectiveStopAt.toISOString(),
      effective_elapsed_seconds: 15,
    },
    idempotencyKey: `timer-effective-stop-${crypto.randomUUID()}`,
  });
  assert.equal(effectiveStop.data.timer, null);
  assert.equal(effectiveStop.data.elapsed_seconds, 15);

  const effectiveTimerRow = await effectiveTimerActor.db
    .from("timers")
    .select("accumulated_milliseconds, stopped_at")
    .eq("id", effectiveStart.data.timer.id)
    .single();
  assert.ifError(effectiveTimerRow.error);
  assert.equal(
    Number(effectiveTimerRow.data.accumulated_milliseconds),
    15_000,
  );
  assert.equal(
    Date.parse(effectiveTimerRow.data.stopped_at),
    effectiveStopAt.getTime(),
  );

  const effectiveSegments = await effectiveTimerActor.db
    .from("timer_segments")
    .select("started_at, ended_at")
    .eq("timer_id", effectiveStart.data.timer.id)
    .order("started_at", { ascending: true });
  assert.ifError(effectiveSegments.error);
  assert.deepEqual(
    effectiveSegments.data.map(({ started_at, ended_at }) => [
      Date.parse(started_at),
      Date.parse(ended_at),
    ]),
    [
      [effectiveStartAt.getTime(), effectivePauseAt.getTime()],
      [effectiveResumeAt.getTime(), effectiveStopAt.getTime()],
    ],
    "rapid pause, resume, and stop retain all click-time segment boundaries",
  );

  const overlappingEffectiveStart = await rawRequest(
    effectiveTimerActor,
    "/timers/start",
    {
      method: "POST",
      body: {
        task_id: effectiveTimerTask.id,
        expected_timer_id: null,
        base_revision: effectiveStop.data.revision,
        effective_at: new Date(
          effectiveStopAt.getTime() - 1_000,
        ).toISOString(),
        effective_elapsed_seconds: 0,
      },
      idempotencyKey: `timer-effective-overlap-${crypto.randomUUID()}`,
    },
  );
  expectError(overlappingEffectiveStart, 422, "validation_error");

  const excessiveFutureStart = await rawRequest(
    effectiveTimerActor,
    "/timers/start",
    {
    method: "POST",
    body: {
      task_id: effectiveTimerTask.id,
      expected_timer_id: null,
      base_revision: effectiveStop.data.revision,
      effective_at: new Date(Date.now() + 6_000).toISOString(),
      effective_elapsed_seconds: 0,
    },
    idempotencyKey: `timer-effective-excessive-future-${crypto.randomUUID()}`,
    },
  );
  expectError(excessiveFutureStart, 422, "validation_error");

  const futureEffectiveStart = await request(
    effectiveTimerActor,
    "/timers/start",
    {
    method: "POST",
    body: {
      task_id: effectiveTimerTask.id,
      expected_timer_id: null,
      base_revision: effectiveStop.data.revision,
      effective_at: new Date(Date.now() + 800).toISOString(),
      effective_elapsed_seconds: 0,
    },
    idempotencyKey: `timer-effective-future-${crypto.randomUUID()}`,
    },
  );
  assert.ok(
    Date.parse(futureEffectiveStart.data.timer.started_at) <=
      Date.parse(futureEffectiveStart.data.server_now),
    "a tolerated future start never stores a future boundary",
  );

  const futurePauseAt = new Date(Date.now() + 800);
  const futureEffectivePause = await request(
    effectiveTimerActor,
    "/timers/pause",
    {
    method: "POST",
    body: {
      expected_timer_id: futureEffectiveStart.data.timer.id,
      base_revision: futureEffectiveStart.data.revision,
      effective_at: futurePauseAt.toISOString(),
      effective_elapsed_seconds: futureEffectiveStart.data.elapsed_seconds,
    },
    idempotencyKey: `timer-effective-future-pause-${crypto.randomUUID()}`,
    },
  );
  const futurePauseSegments = await effectiveTimerActor.db
    .from("timer_segments")
    .select("ended_at")
    .eq("timer_id", futureEffectiveStart.data.timer.id);
  assert.ifError(futurePauseSegments.error);
  assert.equal(futurePauseSegments.data.length, 1);
  assert.ok(
    Date.parse(futurePauseSegments.data[0].ended_at) <=
      Date.parse(futureEffectivePause.data.server_now),
    "future-skew pause validates and stores the same clamped boundary",
  );

  const futureEffectiveResume = await request(
    effectiveTimerActor,
    "/timers/resume",
    {
    method: "POST",
    body: {
      expected_timer_id: futureEffectivePause.data.timer.id,
      base_revision: futureEffectivePause.data.revision,
      effective_at: futureEffectivePause.data.server_now,
      effective_elapsed_seconds: futureEffectivePause.data.elapsed_seconds,
    },
    idempotencyKey: `timer-effective-future-resume-${crypto.randomUUID()}`,
    },
  );
  const futureStopAt = new Date(Date.now() + 800);
  const futureEffectiveStop = await request(
    effectiveTimerActor,
    "/timers/stop",
    {
    method: "POST",
    body: {
      expected_timer_id: futureEffectiveResume.data.timer.id,
      base_revision: futureEffectiveResume.data.revision,
      effective_at: futureStopAt.toISOString(),
      effective_elapsed_seconds: futureEffectiveResume.data.elapsed_seconds,
    },
    idempotencyKey: `timer-effective-future-stop-${crypto.randomUUID()}`,
    },
  );
  const futureTimerRow = await effectiveTimerActor.db
    .from("timers")
    .select("stopped_at")
    .eq("id", futureEffectiveStart.data.timer.id)
    .single();
  assert.ifError(futureTimerRow.error);
  assert.ok(
    Date.parse(futureTimerRow.data.stopped_at) <=
      Date.parse(futureEffectiveStop.data.server_now),
    "future-skew stop validates and stores the same clamped boundary",
  );

  const legacyStart = await rawRequest(alice, "/timers/start", {
    method: "POST",
    body: { task_id: secondTimerTask.id },
    idempotencyKey: `legacy-timer-start-${crypto.randomUUID()}`,
  });
  expectError(legacyStart, 409, "conflict");
  assert.match(legacyStart.data.error.message, /upgrade|required|reload/i);
  const currentAfterLegacyReject = await request(alice, "/timers/current");
  assert.equal(currentAfterLegacyReject.data.timer, null);
  assert.equal(
    currentAfterLegacyReject.data.revision,
    stopped.data.revision,
    "a fresh revision-less start must not advance focus state",
  );

  const atomicStart = await request(alice, "/timers/start", {
    method: "POST",
    body: {
      task_id: atomicTimerTask.id,
      expected_timer_id: null,
      base_revision: currentAfterLegacyReject.data.revision,
    },
    idempotencyKey: `atomic-timer-start-${crypto.randomUUID()}`,
  });
  assert.equal(atomicStart.data.timer.task_id, atomicTimerTask.id);
  assert.equal(
    atomicStart.data.revision,
    currentAfterLegacyReject.data.revision + 1,
    "a revisioned start atomically advances the canonical revision",
  );

  const delayedLegacyStop = await rawRequest(alice, "/timers/stop", {
    method: "POST",
    body: {},
    idempotencyKey: `legacy-timer-stop-${crypto.randomUUID()}`,
  });
  expectError(delayedLegacyStop, 409, "conflict");
  const currentAfterLegacyStop = await request(alice, "/timers/current");
  assert.equal(currentAfterLegacyStop.data.timer.id, atomicStart.data.timer.id);
  assert.equal(
    currentAfterLegacyStop.data.revision,
    atomicStart.data.revision,
    "a delayed revision-less stop cannot stop a newer device's timer",
  );

  await delay(1_150);
  const atomicTimerCompletion = await request(
    alice,
    `/tasks/${atomicTimerTask.id}/completion`,
    {
      method: "POST",
      body: {
        completed: true,
        base_version: atomicTimerTask.version,
      },
      idempotencyKey: `atomic-timer-completion-${crypto.randomUUID()}`,
    },
  );
  assert.ok(atomicTimerCompletion.data.completed_at);
  assert.ok(
    atomicTimerCompletion.data.tracked_seconds >= 1,
    "completing a running task must finalize its active timer segment",
  );
  const currentAfterCompletion = await request(alice, "/timers/current");
  assert.equal(
    currentAfterCompletion.data.timer,
    null,
    "task completion and active timer stop must commit atomically",
  );
  const { data: atomicTimerRows, error: atomicTimerRowsError } = await alice.db
    .from("timers")
    .select("status, stopped_at, segment_started_at")
    .eq("task_id", atomicTimerTask.id);
  assert.ifError(atomicTimerRowsError);
  assert.equal(atomicTimerRows.length, 1);
  assert.equal(atomicTimerRows[0].status, "stopped");
  assert.ok(!Number.isNaN(Date.parse(atomicTimerRows[0].stopped_at)));
  assert.equal(atomicTimerRows[0].segment_started_at, null);
  const resumeAfterCompletion = await rawRequest(alice, "/timers/resume", {
    method: "POST",
    body: {
      expected_timer_id: atomicStart.data.timer.id,
      base_revision: atomicStart.data.revision,
    },
    idempotencyKey: `completed-timer-resume-${crypto.randomUUID()}`,
  });
  expectError(resumeAfterCompletion, 409, "conflict");
  const restartAfterCompletion = await rawRequest(alice, "/timers/start", {
    method: "POST",
    body: {
      task_id: atomicTimerTask.id,
      expected_timer_id: null,
      base_revision: currentAfterCompletion.data.revision,
    },
    idempotencyKey: `completed-timer-restart-${crypto.randomUUID()}`,
  });
  expectError(restartAfterCompletion, 409, "conflict");

  const daily = await request(alice, `/reports/daily?date=${today}`);
  assert.ok(daily.data.total_seconds >= trackedTask.data.tracked_seconds);
  assert.ok(
    daily.data.tasks.some(
      ({ task_id, seconds }) =>
        task_id === trackedTaskId && seconds >= pausedElapsed + 1,
    ),
  );
  assert.ok(
    daily.data.tasks.some(
      ({ task_id, seconds }) => task_id === atomicTimerTask.id && seconds >= 1,
    ),
  );
  assert.equal(daily.data.completed_tasks, 4);

  const weekly = await request(
    alice,
    `/reports/weekly?week_start=${mondayOf(today)}`,
  );
  assert.ok(weekly.data.total_seconds >= daily.data.total_seconds);
  const badWeek = await rawRequest(
    alice,
    `/reports/weekly?week_start=${today}`,
  );
  if (mondayOf(today) !== today) {
    expectError(badWeek, 422, "validation_error");
  }

  const bobDaily = await request(bob, "/reports/daily");
  assert.equal(bobDaily.data.total_seconds, 0);
  assert.equal(bobDaily.data.completed_tasks, 0);
  assert.deepEqual(bobDaily.data.tasks, []);

  const updateProjectKey = `project-update-${crypto.randomUUID()}`;
  const updateProjectOptions = {
    method: "PATCH",
    body: { name: "Alice project updated", color: null },
    idempotencyKey: updateProjectKey,
  };
  const updatedProject = await request(
    alice,
    `/projects/${aliceProject.id}`,
    updateProjectOptions,
  );
  assert.equal(updatedProject.data.name, "Alice project updated");
  assert.equal(updatedProject.data.color, null);
  const updatedProjectReplay = await request(
    alice,
    `/projects/${aliceProject.id}`,
    updateProjectOptions,
  );
  assert.deepEqual(updatedProjectReplay.data, updatedProject.data);

  const missingProjectUpdateKey = await rawRequest(
    alice,
    `/projects/${aliceProject.id}`,
    {
      method: "PATCH",
      body: { name: "Must not update" },
    },
  );
  expectError(
    missingProjectUpdateKey,
    400,
    "idempotency_key_required",
  );

  const directProjectUpdate = await alice.db
    .from("projects")
    .update({ name: "Direct update must fail" })
    .eq("id", aliceProject.id);
  assert.ok(
    directProjectUpdate.error,
    "authenticated callers must not update projects directly",
  );
  const directProjectDelete = await alice.db
    .from("projects")
    .delete()
    .eq("id", aliceProject.id);
  assert.ok(
    directProjectDelete.error,
    "authenticated callers must not delete projects directly",
  );

  const deleteProjectKey = `project-delete-${crypto.randomUUID()}`;
  const missingProjectDeleteKey = await rawRequest(
    alice,
    `/projects/${aliceProject.id}`,
    { method: "DELETE" },
  );
  expectError(
    missingProjectDeleteKey,
    400,
    "idempotency_key_required",
  );
  const projectDelete = await request(
    alice,
    `/projects/${aliceProject.id}`,
    {
      method: "DELETE",
      idempotencyKey: deleteProjectKey,
    },
  );
  assert.equal(projectDelete.response.status, 204);
  const projectDeleteReplay = await request(
    alice,
    `/projects/${aliceProject.id}`,
    {
      method: "DELETE",
      idempotencyKey: deleteProjectKey,
    },
  );
  assert.equal(projectDeleteReplay.response.status, 204);

  const deletionActor = await signUp("account-delete", "UTC", "en");
  const deletionProject = (
    await request(deletionActor, "/projects", {
      method: "POST",
      body: { name: "Delete with account" },
      idempotencyKey: `account-delete-project-${crypto.randomUUID()}`,
    })
  ).data;
  const deletionTask = (
    await request(deletionActor, "/tasks", {
      method: "POST",
      body: {
        title: "Delete active focus data with account",
        project_id: deletionProject.id,
      },
      idempotencyKey: `account-delete-task-${crypto.randomUUID()}`,
    })
  ).data;
  const deletionFocus = await request(deletionActor, "/timers/start", {
    method: "POST",
    body: {
      task_id: deletionTask.id,
      expected_timer_id: null,
      base_revision: 0,
    },
    idempotencyKey: `account-delete-focus-${crypto.randomUUID()}`,
  });
  assert.equal(deletionFocus.data.timer.task_id, deletionTask.id);

  const accountDeletion = await request(deletionActor, "/auth/me", {
    method: "DELETE",
  });
  assert.equal(accountDeletion.response.status, 204);
  createdUserIds.splice(createdUserIds.indexOf(deletionActor.id), 1);

  assert.ok(
    env.secretKey,
    "account deletion verification requires the local secret/service-role key",
  );
  const admin = client(env.secretKey);
  const deletedAuthUser = await admin.auth.admin.getUserById(deletionActor.id);
  assert.ok(
    deletedAuthUser.error || !deletedAuthUser.data.user,
    "self-service deletion must remove the Auth identity",
  );
  for (const table of [
    "projects",
    "tasks",
    "timers",
    "timer_segments",
    "focus_states",
  ]) {
    const { count, error } = await deletionActor.db
      .from(table)
      .select("*", { count: "exact", head: true })
      .eq("user_id", deletionActor.id);
    assert.ifError(error);
    assert.equal(
      count,
      0,
      `account deletion must cascade ${table}`,
    );
  }
  const deletedProfile = await deletionActor.db
    .from("profiles")
    .select("id", { count: "exact", head: true })
    .eq("id", deletionActor.id);
  assert.ifError(deletedProfile.error);
  assert.equal(
    deletedProfile.count,
    0,
    "account deletion must remove the product profile",
  );
  // The deleted account's access token is still signed and unexpired. Auth or
  // the database's identity check must refuse it as a 401, not a 500.
  for (const path of ["/tasks", "/auth/me"]) {
    expectError(await rawRequest(deletionActor, path), 401, "unauthorized");
  }
  const deletedIdentity = await deletionActor.db.rpc(
    "api_current_consent_status",
  );
  assert.equal(
    deletedIdentity.error?.code,
    "28000",
    JSON.stringify(deletedIdentity.error),
  );
  assert.equal(
    deletedIdentity.error?.message,
    "MOLIP_AUTH: Authenticated account no longer exists",
  );
  // An account whose profile row alone is gone is an operator fault: the
  // database's identity check reports it and the Edge answers 500. The Auth
  // user stays, so the cleanup at the end removes it like the others.
  const profilelessActor = await signUp("profile-missing", "UTC", "en");
  const removedProfile = await admin
    .from("profiles")
    .delete()
    .eq("id", profilelessActor.id);
  assert.ifError(removedProfile.error);
  expectError(
    await rawRequest(profilelessActor, "/tasks"),
    500,
    "profile_missing",
  );
  const survivingAlice = await request(alice, "/auth/me");
  assert.equal(
    survivingAlice.data.user.id,
    alice.id,
    "self-service deletion must not affect another account",
  );

  console.log(
    "Edge E2E passed: auth, profile locale, account deletion, RLS, Realtime, versioned CRUD, pagination, schedules, timer invariants, reports, CORS.",
  );

  // Ordinary web JWTs must import atomically without borrowing GPT/MCP grants.
  const importer = await signUp("browser-import", "Asia/Seoul");
  const otherImporter = await signUp("browser-import-other", "UTC");
  const pendingImporter = await signUp("browser-import-consent", "UTC", "en", false);
  const draft = {
    request_id: crypto.randomUUID(), project: { name: "Browser import E2E" },
    stages: [{ title: "Verify", start_date: "2026-09-30", target_date: "2026-10-01", tasks: [
      { title: "Create one roadmap", estimate_minutes: 5, scheduled_date: "2026-09-30" },
      { title: "Retry without duplication", notes: "Original notes preserved" },
    ] }],
  };
  const sendImport = (actor, body = draft, key = body.request_id) =>
    rawRequest(actor, "/roadmap/import", { method: "POST", body, idempotencyKey: key });
  const savedImport = await sendImport(importer);
  assert.equal(savedImport.response.status, 201, JSON.stringify(savedImport.data));
  assert.deepEqual(savedImport.data.created, { stages: 1, tasks: 2 });
  const importedId = savedImport.data.project.id;
  assert.equal((await sendImport(importer)).data.project.id, importedId);
  assert.equal((await request(importer, "/projects")).data.projects.length, 1);
  const importedSnapshot = (await request(importer, `/projects/${importedId}/roadmap`)).data;
  assert.equal(importedSnapshot.tasks.length, 2);
  assert.equal(importedSnapshot.tasks.find(task => task.title === "Create one roadmap").scheduled_date, "2026-09-30");
  expectError(await sendImport(importer, { ...draft, project: { name: "Conflicting retry" } }), 409, "conflict");
  expectError(await sendImport(pendingImporter), 403, "consent_required");
  const otherImport = await sendImport(otherImporter);
  assert.equal(otherImport.response.status, 201);
  assert.notEqual(otherImport.data.project.id, importedId);
  expectError(await rawRequest(otherImporter, `/projects/${importedId}/roadmap`), 404, "not_found");
  const invalid = structuredClone(draft); invalid.request_id = crypto.randomUUID();
  invalid.stages[0].tasks[1].scheduled_date = "2026-02-30";
  expectError(await sendImport(importer, invalid), 422, "validation_error");
  expectError(await sendImport(importer, draft, "mismatched-key"), 422, "validation_error");
  assert.equal((await request(importer, "/projects")).data.projects.length, 1);
  const anonymousImport = await fetch(`${apiBase}/roadmap/import`, {
    method: "POST", headers: { "content-type": "application/json", Origin: ORIGIN }, body: JSON.stringify(draft),
  });
  assert.equal(anonymousImport.status, 401); await anonymousImport.text();
  console.log("Browser import E2E passed: web JWT, consent, atomic save, replay, conflict, dates, account isolation, anonymous rejection.");
}

try {
  await main();
} finally {
  await cleanup();
}
