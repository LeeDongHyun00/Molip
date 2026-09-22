import path from "node:path";
import { pathToFileURL } from "node:url";

export const publicOrigin = "https://www.molip.app";

export const publicGptApiProbes = Object.freeze([
  {
    name: "unauthenticated GPT roadmap import",
    path: "/api/v1/gpt/roadmaps",
    init: {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    },
    acceptsStatus: (status) => status === 401,
    expectedStatusDescription: "401",
    assertBody(body) {
      if (body?.error?.code !== "invalid_token") {
        throw new Error("expected error.code invalid_token");
      }
    },
  },
  {
    name: "malformed OAuth authorization request",
    path: "/api/v1/oauth/authorize?response_type=invalid",
    init: { method: "GET" },
    acceptsStatus: (status) => status >= 400 && status < 500,
    expectedStatusDescription: "4xx",
    assertBody(body) {
      if (body?.error?.code !== "validation_error") {
        throw new Error("expected error.code validation_error");
      }
    },
  },
  {
    name: "malformed OAuth token request",
    path: "/api/v1/oauth/token",
    init: {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "grant_type=invalid",
    },
    acceptsStatus: (status) => status >= 400 && status < 500,
    expectedStatusDescription: "4xx",
    assertBody(body) {
      if (body?.error !== "invalid_client") {
        throw new Error("expected OAuth error invalid_client");
      }
    },
  },
]);

function hasNoStore(value) {
  return /(?:^|,)\s*no-store\s*(?:,|$)/i.test(value);
}

export async function runPublicGptApiSmoke({
  origin = process.env.MOLIP_PUBLIC_ORIGIN ?? publicOrigin,
  fetchImpl = globalThis.fetch,
  log = console.log,
} = {}) {
  const normalizedOrigin = origin.replace(/\/$/, "");
  if (normalizedOrigin !== publicOrigin) {
    throw new Error(`MOLIP_PUBLIC_ORIGIN must be exactly ${publicOrigin}`);
  }

  for (const probe of publicGptApiProbes) {
    const response = await fetchImpl(`${normalizedOrigin}${probe.path}`, {
      ...probe.init,
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
    });
    const contentType = response.headers.get("content-type") ?? "";
    const cacheControl = response.headers.get("cache-control") ?? "";

    if (!probe.acceptsStatus(response.status)) {
      throw new Error(
        `${probe.name}: expected ${probe.expectedStatusDescription}, received ${response.status}`,
      );
    }
    if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
      throw new Error(
        `${probe.name}: expected JSON, received ${contentType || "no content type"}`,
      );
    }
    if (!hasNoStore(cacheControl)) {
      throw new Error(
        `${probe.name}: response must include Cache-Control: no-store`,
      );
    }
    if (response.headers.get("x-content-type-options") !== "nosniff") {
      throw new Error(
        `${probe.name}: response must include X-Content-Type-Options: nosniff`,
      );
    }

    let body;
    try {
      body = await response.json();
    } catch {
      throw new Error(`${probe.name}: response body is not valid JSON`);
    }
    probe.assertBody(body);
    log(
      `PASS ${probe.name}: ${response.status} application/json no-store nosniff`,
    );
  }
}

const invokedPath = process.argv[1]
  ? pathToFileURL(path.resolve(process.argv[1])).href
  : null;
if (invokedPath === import.meta.url) await runPublicGptApiSmoke();
