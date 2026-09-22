import assert from "node:assert/strict";

// Credential-free discovery probes; never create grants or projects in production.
const origin = "https://www.molip.app";
const resource = `${origin}/mcp`;
for (const [path, expected] of [
  ["/.well-known/oauth-protected-resource/mcp", 200],
  ["/.well-known/oauth-authorization-server", 200],
  ["/mcp", 401],
]) {
  const response = await fetch(`${origin}${path}`, {
    redirect: "manual",
    signal: AbortSignal.timeout(15000),
    ...(path === "/mcp" ? { method: "POST", headers: { "content-type": "application/json" }, body: "{}" } : {}),
  });
  assert.equal(response.status, expected, path);
  assert.match(response.headers.get("content-type") ?? "", /application\/json/);
  assert.match(response.headers.get("cache-control") ?? "", /no-store/);
  const body = await response.json();
  if (path.includes("protected-resource")) {
    assert.equal(body.resource, resource);
    assert.deepEqual(body.authorization_servers, [origin]);
  } else if (path.includes("authorization-server")) {
    assert.equal(body.issuer, origin);
    assert.equal(body.token_endpoint, `${origin}/api/v1/mcp/oauth/token`);
    assert.deepEqual(body.code_challenge_methods_supported, ["S256"]);
  } else {
    assert.equal(body.error, "invalid_token");
    assert.match(response.headers.get("www-authenticate") ?? "", /resource_metadata="https:\/\/www\.molip\.app\/\.well-known\/oauth-protected-resource\/mcp"/);
  }
  console.log(`PASS MCP ${path}: ${expected} JSON no-store`);
}
