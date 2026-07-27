import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

import { createServer } from "vite";

process.env.VITE_GOOGLE_CLIENT_ID =
  "test-client-id.apps.googleusercontent.com";

test("Google Identity nonce is random and passes the raw/hash contract", async () => {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });

  try {
    const { createGoogleNonce, hasGoogleIdentityClient } =
      await vite.ssrLoadModule("/src/googleIdentity.ts");
    const first = await createGoogleNonce();
    const second = await createGoogleNonce();

    assert.equal(hasGoogleIdentityClient(), true);
    assert.match(first.raw, /^[0-9a-f]{64}$/);
    assert.match(first.hashed, /^[0-9a-f]{64}$/);
    assert.notEqual(first.raw, second.raw);
    assert.equal(
      first.hashed,
      createHash("sha256").update(first.raw).digest("hex"),
    );
  } finally {
    await vite.close();
  }
});
