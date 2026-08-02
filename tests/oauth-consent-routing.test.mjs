import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

function memoryStorage() {
  const values = new Map();
  return {
    values,
    storage: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, String(value)),
      removeItem: (key) => values.delete(key),
    },
  };
}

test("OAuth consent routing accepts its canonical path and a safe ID", async () => {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });

  try {
    const consent = await vite.ssrLoadModule("/src/oauthConsent.ts");
    const id = "29a6ca14-d383-4ac8-a2fb_token.v1~safe";
    const target = `https://www.molip.app/oauth/consent?authorization_id=${id}`;

    assert.equal(consent.isOAuthConsentPath("/oauth/consent"), true);
    assert.equal(consent.isOAuthConsentPath("/oauth/consent/"), true);
    assert.equal(consent.isOAuthConsentPath("/OAuth/consent"), false);
    assert.equal(consent.isSafeOAuthAuthorizationId(id), true);
    assert.equal(consent.isSafeOAuthAuthorizationId("unsafe/value"), false);
    assert.equal(consent.isSafeOAuthAuthorizationId("x".repeat(513)), false);
    assert.equal(
      consent.canonicalOAuthConsentReturnTarget(
        target,
        "https://www.molip.app",
      ),
      consent.oauthConsentReturnTarget("https://www.molip.app", id),
    );
    assert.equal(
      consent.canonicalOAuthConsentReturnTarget(
        "https://evil.example/oauth/consent?authorization_id=safe",
        "https://www.molip.app",
      ),
      null,
    );
    assert.equal(
      consent.canonicalOAuthConsentReturnTarget(
        `${target}&next=https%3A%2F%2Fevil.example`,
        "https://www.molip.app",
      ),
      null,
    );
    assert.equal(
      consent.canonicalOAuthConsentReturnTarget(
        `${target}&authorization_id=second`,
        "https://www.molip.app",
      ),
      null,
    );
  } finally {
    await vite.close();
  }
});

test("OAuth consent request survives a Google redirect for ten minutes only", async () => {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });

  try {
    const consent = await vite.ssrLoadModule("/src/oauthConsent.ts");
    const { storage, values } = memoryStorage();
    const now = 1_800_000_000_000;
    const location = {
      origin: "https://www.molip.app",
      pathname: "/oauth/consent",
      search: "?authorization_id=auth-request_1",
    };

    assert.deepEqual(
      consent.resolveOAuthConsentRequest(location, storage, now),
      { authorizationId: "auth-request_1", source: "query" },
    );
    assert.deepEqual(
      consent.resolveOAuthConsentRequest(
        { ...location, search: "?code=supabase-pkce-code" },
        storage,
        now + consent.OAUTH_CONSENT_RETURN_TTL_MS - 1,
      ),
      { authorizationId: "auth-request_1", source: "storage" },
    );
    assert.deepEqual(
      consent.resolveOAuthConsentRequest(
        { ...location, search: "" },
        storage,
        now + consent.OAUTH_CONSENT_RETURN_TTL_MS + 1,
      ),
      { authorizationId: null, reason: "missing" },
    );
    assert.equal(values.size, 0);

    consent.rememberOAuthConsentAuthorization("old-request", storage, now);
    assert.deepEqual(
      consent.resolveOAuthConsentRequest(
        { ...location, search: "?authorization_id=bad/value" },
        storage,
        now + 1,
      ),
      { authorizationId: null, reason: "invalid" },
    );
    assert.equal(values.size, 0, "an invalid explicit request must clear stale state");
  } finally {
    await vite.close();
  }
});

test("OAuth consent panel exposes the account, scopes, callback host, and decisions", async () => {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });

  try {
    const { OAuthAuthorizationPanel } = await vite.ssrLoadModule(
      "/src/OAuthConsentPage.tsx",
    );
    const markup = renderToStaticMarkup(
      React.createElement(OAuthAuthorizationPanel, {
        busy: false,
        details: {
          authorization_id: "request-1",
          redirect_uri: "https://chat.openai.com/aip/callback",
          client: {
            id: "registered-client",
            name: "Molip Roadmap GPT",
            uri: "https://chatgpt.com/",
            logo_uri: "https://www.molip.app/icon.svg",
          },
          user: { id: "user-1", email: "owner@example.com" },
          scope: "roadmap.write",
        },
        error: "",
        onApprove: () => undefined,
        onDeny: () => undefined,
        onOtherAccount: () => undefined,
      }),
    );

    assert.match(markup, /id="oauth-consent-title"/);
    assert.match(markup, /Molip Roadmap GPT/);
    assert.match(markup, /owner@example\.com/);
    assert.match(markup, /roadmap\.write/);
    assert.match(markup, /chat\.openai\.com/);
    assert.match(markup, /허용하고 연결/);
    assert.match(markup, /허용하지 않음/);
    assert.match(markup, /다른 Molip 계정으로 연결/);
    assert.match(markup, /href="\/privacy"/);
    assert.match(markup, /href="\/terms"/);
  } finally {
    await vite.close();
  }
});

test("OAuth consent uses the Molip session broker and manual redirects", async () => {
  const [main, page, api, config, html] = await Promise.all([
    readFile(new URL("../src/main.tsx", import.meta.url), "utf8"),
    readFile(new URL("../src/OAuthConsentPage.tsx", import.meta.url), "utf8"),
    readFile(new URL("../src/api.ts", import.meta.url), "utf8"),
    readFile(new URL("../supabase/config.toml", import.meta.url), "utf8"),
    readFile(new URL("../index.html", import.meta.url), "utf8"),
  ]);

  assert.ok(
    main.indexOf("{oauthConsentPage")
      < main.indexOf(": legalPage ? <LegalPage"),
    "OAuth consent must render before legal and app surfaces",
  );
  assert.match(page, /api\.oauthAuthorization\(authorizationId/);
  assert.match(page, /api\.approveOAuthAuthorization\(authorizationId/);
  assert.match(page, /api\.denyOAuthAuthorization\(authorizationId/);
  assert.doesNotMatch(page, /auth\.oauth|VITE_MOLIP_GPT_OAUTH_CLIENT_ID/);
  assert.match(page, /window\.location\.assign\(target\.toString\(\)\)/);
  assert.match(api, /loginWithGoogle\([\s\S]*?optionalReturnTarget\?: string/);
  assert.match(api, /canonicalOAuthConsentReturnTarget/);
  assert.match(api, /`\/oauth\/authorization\/\$\{encodeURIComponent\(authorizationId\)\}`/);
  assert.match(api, /body: JSON\.stringify\(\{\}\)/);
  assert.doesNotMatch(config, /\[auth\.oauth_server\]/);
  assert.match(
    html,
    /<meta name="referrer" content="no-referrer" \/>/,
    "the opaque authorization id must never be sent in a Referer header",
  );
});
