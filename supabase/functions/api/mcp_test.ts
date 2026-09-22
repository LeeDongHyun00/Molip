import { ApiError, createRequestContext } from "../_shared/http.ts";
import { handleMcp, MCP_RESOURCE, mcpMetadata } from "./mcp.ts";
import {
  OAuthError,
  parseOAuthAuthorizationRequest,
  parseOAuthTokenRequest,
} from "./oauth-broker.ts";

function assert(value: unknown, message = "Assertion failed"): asserts value {
  if (!value) throw new Error(message);
}
const roadmap = {
  request_id: "bcb1b74f-7a76-4ab8-a7f0-836a3c07e952",
  project: { name: "MCP test" },
  stages: [{ title: "Start", tasks: [{ title: "First step" }] }],
};
const receipt = {
  project: {
    id: "d6347f15-3b31-4471-a867-f6ea79a14c70",
    name: "MCP test",
    color: null,
  },
  created: { stages: 1, tasks: 1 },
};
async function rpc(
  method: string,
  params: Record<string, unknown> = {},
  save: Parameters<typeof handleMcp>[2] = () => {
    throw new Error("Unexpected write");
  },
) {
  const request = new Request(MCP_RESOURCE, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2025-11-25",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const response = await handleMcp(
    request,
    createRequestContext(request),
    save,
  );
  assert(response.status === 200, `HTTP ${response.status}`);
  assert(response.headers.get("cache-control") === "no-store");
  return (await response.json()).result;
}

Deno.test("MCP stateless initialization and tool discovery", async () => {
  const initialized = await rpc("initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "test", version: "1" },
  });
  assert(initialized.serverInfo.name === "molip-roadmap");
  const listed = await rpc("tools/list");
  assert(listed.tools.length === 2);
  assert(listed.tools[0].annotations.readOnlyHint === true);
  assert(listed.tools[1].annotations.readOnlyHint === false);
  assert(
    listed.tools[1]._meta.securitySchemes[0].scopes[0] === "roadmap.write",
  );
});

Deno.test("MCP preview normalizes all contents without saving", async () => {
  const result = await rpc("tools/call", {
    name: "preview_roadmap",
    arguments: roadmap,
  });
  assert(result.structuredContent.confirmation_required === true);
  assert(result.structuredContent.saved === false);
  assert(result.structuredContent.roadmap.stages[0].tasks[0].priority === 2);
});

Deno.test("MCP save uses scoped stable idempotency key and verified receipt", async () => {
  let calls = 0;
  const result = await rpc(
    "tools/call",
    { name: "save_roadmap", arguments: roadmap },
    (payload, key) => {
      calls++;
      assert(key === `mcp:${roadmap.request_id}`);
      assert(!("request_id" in payload));
      return Promise.resolve(receipt);
    },
  );
  assert(calls === 1);
  assert(
    result.structuredContent.url ===
      `https://www.molip.app/roadmap/${receipt.project.id}`,
  );
});

Deno.test("MCP rejects malformed UUID and unknown fields before writes", async () => {
  for (
    const input of [{ ...roadmap, request_id: "not-a-valid-uuid" }, {
      ...roadmap,
      user_id: "someone-else",
    }]
  ) {
    const result = await rpc("tools/call", {
      name: "save_roadmap",
      arguments: input,
    });
    assert(result.isError === true);
  }
});

Deno.test("MCP uncertain errors never claim no write or reveal internal details", async () => {
  const result = await rpc(
    "tools/call",
    { name: "save_roadmap", arguments: roadmap },
    () => {
      throw new Error("private database details");
    },
  );
  assert(result.isError === true);
  const error = JSON.parse(result.content[0].text);
  assert(error.status === "unconfirmed" && !("saved" in error));
  assert(!JSON.stringify(result).includes("private database"));
});

Deno.test("MCP revoked authorization returns reauthentication metadata", async () => {
  const result = await rpc(
    "tools/call",
    { name: "save_roadmap", arguments: roadmap },
    () => {
      throw new ApiError(401, "unauthorized", "Revoked");
    },
  );
  assert(
    result._meta["mcp/www_authenticate"][0].includes("resource_metadata="),
  );
});

Deno.test("MCP discovery advertises exact resource and PKCE", () => {
  assert(mcpMetadata("resource").resource === MCP_RESOURCE);
  assert(
    mcpMetadata("authorization").code_challenge_methods_supported?.[0] ===
      "S256",
  );
});

Deno.test("MCP authorization requires exact audience and S256 without changing legacy OAuth", () => {
  const url = new URL("https://www.molip.app/api/v1/mcp/oauth/authorize");
  url.search = new URLSearchParams({
    client_id: "test-client",
    redirect_uri: "https://example.com/callback",
    response_type: "code",
    state: "test-state",
    scope: "roadmap.write",
  }).toString();
  parseOAuthAuthorizationRequest(url);
  for (
    const resource of [undefined, "https://wrong.example/mcp", MCP_RESOURCE]
  ) {
    if (resource) url.searchParams.set("resource", resource);
    try {
      parseOAuthAuthorizationRequest(url, MCP_RESOURCE);
      throw new Error("Must reject");
    } catch (error) {
      assert(error instanceof OAuthError);
    }
  }
  url.searchParams.set("code_challenge", "a".repeat(43));
  url.searchParams.set("code_challenge_method", "S256");
  assert(
    parseOAuthAuthorizationRequest(url, MCP_RESOURCE).codeChallenge !== null,
  );
  url.searchParams.set("ui_locales", "ko-KR en");
  assert(
    parseOAuthAuthorizationRequest(url, MCP_RESOURCE).scope === "roadmap.write",
  );
  for (const value of ["<script>", "a".repeat(257), ""]) {
    url.searchParams.set("ui_locales", value);
    let rejected = false;
    try {
      parseOAuthAuthorizationRequest(url, MCP_RESOURCE);
    } catch (error) {
      rejected = error instanceof ApiError;
    }
    assert(rejected, "Malformed language hints must fail closed");
  }
  url.searchParams.set("ui_locales", "ko-KR");
  url.searchParams.append("ui_locales", "en");
  let duplicateRejected = false;
  try {
    parseOAuthAuthorizationRequest(url, MCP_RESOURCE);
  } catch (error) {
    duplicateRejected = error instanceof ApiError;
  }
  assert(duplicateRejected);
});

Deno.test("MCP exposes no deletion, mutation, or existing-account read tools", async () => {
  for (
    const name of [
      "delete_project",
      "delete_account",
      "update_project",
      "list_projects",
      "execute_sql",
    ]
  ) {
    const result = await rpc("tools/call", { name, arguments: {} });
    assert(result.isError === true);
  }
});

Deno.test("MCP token exchange refuses omitted or wrong resource", async () => {
  for (const resource of ["", "https://wrong.example/mcp"]) {
    const request = new Request(
      "https://www.molip.app/api/v1/mcp/oauth/token",
      {
        method: "POST",
        body: new URLSearchParams({
          grant_type: "refresh_token",
          client_id: "test-client",
          client_secret: "test-secret",
          refresh_token: "a".repeat(64),
          ...(resource ? { resource } : {}),
        }),
      },
    );
    try {
      await parseOAuthTokenRequest(request, MCP_RESOURCE);
      throw new Error("Must reject");
    } catch (error) {
      assert(
        error instanceof OAuthError && error.errorCode === "invalid_target",
      );
    }
  }
});
