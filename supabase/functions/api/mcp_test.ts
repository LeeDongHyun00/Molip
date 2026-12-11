import {
  ApiError,
  createRequestContext,
  jsonResponse,
} from "../_shared/http.ts";
import {
  IMPORT_LIMITS,
  TASK_ESTIMATE_MINUTES,
  TASK_PRIORITY,
} from "../_shared/data-contract.ts";
import {
  handleMcp,
  MCP_CHALLENGE,
  MCP_RESOURCE,
  mcpMetadata,
  mcpToolError,
} from "./mcp.ts";
import {
  mapOAuthAccessDatabaseError,
  OAuthError,
  parseOAuthAuthorizationRequest,
  parseOAuthTokenRequest,
} from "./oauth-broker.ts";
import { POSTGREST_DEADLINE_MESSAGE } from "../_shared/upstream-deadline.ts";

function assert(value: unknown, message = "Assertion failed"): asserts value {
  if (!value) throw new Error(message);
}
const keysOf = (value: object) => Object.keys(value).sort().join();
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

Deno.test("MCP tools declare every behavior hint explicitly", async () => {
  const expected: Record<string, Record<string, boolean>> = {
    preview_roadmap: {
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
      idempotentHint: true,
    },
    save_roadmap: {
      readOnlyHint: false,
      destructiveHint: false,
      openWorldHint: false,
      idempotentHint: true,
    },
  };
  const { tools } = await rpc("tools/list");
  assert(tools.length === 2);
  assert(tools[0].name === "preview_roadmap");
  assert(tools[1].name === "save_roadmap");
  for (const tool of tools) {
    const hints = expected[tool.name];
    assert(keysOf(tool.annotations) === keysOf(hints), tool.name);
    for (const [hint, value] of Object.entries(hints)) {
      assert(
        Object.hasOwn(tool.annotations, hint) &&
          tool.annotations[hint] === value,
        `${tool.name}.${hint}`,
      );
    }
  }
});

Deno.test("MCP descriptions state facts and instructions carry the model guidance", async () => {
  const initialized = await rpc("initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "test", version: "1" },
  });
  assert(initialized.serverInfo.version === "1.1.0");
  const instructions: string = initialized.instructions;
  assert(instructions.length < 1500, `${instructions.length} characters`);
  // Clients may weigh only the start of the instructions, so the
  // preview-approval-save sequence must end within the first 512 characters.
  for (
    const step of [
      "first call preview_roadmap and show the user every stage and task",
      "ask the user to explicitly approve that exact preview",
      "Signing in or connecting Molip is not approval",
      "Only after that approval, call save_roadmap with the same request_id and identical contents",
      "If the user changes anything, create a new preview with a new request_id and ask for approval again",
    ]
  ) {
    const start = instructions.indexOf(step);
    assert(start >= 0 && start + step.length <= 512, step);
  }
  for (
    const guidance of [
      "cannot read, list, edit or delete existing Molip projects or tasks",
      "call no tool",
      "general planning advice needs no tool call",
      "Keep the user's language",
      "Report a save only from the returned project, counts and URL",
      "for save_roadmap, retry with the same request_id and identical contents after the user agrees",
      "within 24 hours of the original call",
      "for preview_roadmap, call it again",
      "new_preview means create a new preview with a new request_id",
      "none means do not retry",
      "may or may not have been saved",
      "more than 24 hours after the original call, ask them to check Molip before any retry",
    ]
  ) {
    assert(instructions.includes(guidance), guidance);
  }
  const { tools } = await rpc("tools/list");
  const facts = [
    tools[0].description,
    tools[1].description,
    tools[0].inputSchema.properties.request_id.description,
    tools[1].inputSchema.properties.request_id.description,
  ];
  for (const fact of facts) {
    for (
      const directive of [
        /\bask\b/i,
        /call only after/i,
        /report success/i,
        /preserve/i,
      ]
    ) {
      assert(!directive.test(fact), `${directive} in: ${fact}`);
    }
  }
  assert(tools[0].description.includes("Use this when the user wants"));
  assert(tools[1].description.includes("Use this when the user has"));
  assert(tools[0].description.includes("Stores nothing"));
  assert(tools[0].description.includes("at most 100 tasks in total"));
  assert(
    tools[1].description.includes(
      "Never modifies or deletes existing projects or tasks",
    ),
  );
  for (const fact of facts.slice(1)) {
    assert(fact.includes("24 hours after the first successful save"), fact);
  }
});

Deno.test("MCP tool limits match the shared data contract", async () => {
  const { tools } = await rpc("tools/list");
  // Found by name, so the check does not depend on the listing order.
  const tool = (name: string) => {
    const listed = tools.find((item: { name: string }) => item.name === name);
    assert(listed, `${name} is not listed`);
    return listed;
  };
  // The description is literal text and cannot import the contract, so a
  // contract change fails here until the sentence states the new limits.
  const limits =
    `Limits: 1 to ${IMPORT_LIMITS.stages} stages, 1 to ${IMPORT_LIMITS.tasksPerStage} tasks per stage, at most ${IMPORT_LIMITS.tasks} tasks in total,`;
  const preview = tool("preview_roadmap");
  assert(preview.description.includes(limits), preview.description);
  const expected = JSON.stringify({
    projectName: IMPORT_LIMITS.projectName,
    stages: IMPORT_LIMITS.stages,
    stageTitle: IMPORT_LIMITS.stageTitle,
    stageDescription: IMPORT_LIMITS.stageDescription,
    tasksPerStage: IMPORT_LIMITS.tasksPerStage,
    taskTitle: IMPORT_LIMITS.taskTitle,
    taskNotes: IMPORT_LIMITS.taskNotes,
    estimate: TASK_ESTIMATE_MINUTES,
    priority: TASK_PRIORITY,
  });
  for (const name of ["preview_roadmap", "save_roadmap"]) {
    const { project, stages } = tool(name).inputSchema.properties;
    const stage = stages.items.properties;
    const task = stage.tasks.items.properties;
    const actual = JSON.stringify({
      projectName: project.properties.name.maxLength,
      stages: stages.maxItems,
      stageTitle: stage.title.maxLength,
      stageDescription: stage.description.maxLength,
      tasksPerStage: stage.tasks.maxItems,
      taskTitle: task.title.maxLength,
      taskNotes: task.notes.maxLength,
      estimate: {
        min: task.estimate_minutes.minimum,
        max: task.estimate_minutes.maximum,
      },
      priority: { min: task.priority.minimum, max: task.priority.maximum },
    });
    assert(actual === expected, `${name}: ${actual}`);
  }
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
  let calls = 0;
  const cases: [unknown, string][] = [
    [
      { ...roadmap, request_id: "not-a-valid-uuid" },
      "request_id must be a valid UUID",
    ],
    [
      { ...roadmap, user_id: "someone-else" },
      "Request contains unsupported fields: user_id",
    ],
  ];
  for (const [input, detail] of cases) {
    const result = await rpc("tools/call", {
      name: "save_roadmap",
      arguments: input,
    }, () => {
      calls++;
      return Promise.resolve(receipt);
    });
    assert(result.isError === true);
    const error = JSON.parse(result.content[0].text);
    assert(error.error === "validation_error" && error.status === "not_saved");
    assert(error.retry === "new_preview");
    assert(error.message.includes(detail), error.message);
  }
  assert(calls === 0);
});

Deno.test("MCP validation errors name at most five bounded unknown fields", async () => {
  const input: Record<string, unknown> = { ...roadmap, ["f".repeat(100)]: 1 };
  for (let index = 1; index <= 7; index++) input[`extra_${index}`] = index;
  for (const name of ["preview_roadmap", "save_roadmap"]) {
    const result = await rpc("tools/call", { name, arguments: input });
    const error = JSON.parse(result.content[0].text);
    assert(error.error === "validation_error", name);
    assert(error.retry === "new_preview", name);
    assert(
      error.message.includes(
        `Request contains unsupported fields: ${
          "f".repeat(59)
        }…, extra_1, extra_2, extra_3, extra_4 and 3 more.`,
      ),
      error.message,
    );
    assert(!error.message.includes("f".repeat(60)), error.message);
    assert(!error.message.includes("extra_5"), error.message);
  }
});

Deno.test("MCP preview validation errors ask for a new preview without save wording", async () => {
  const cases: [unknown, string][] = [
    [
      { ...roadmap, request_id: "not-a-valid-uuid" },
      "request_id must be a valid UUID",
    ],
    [
      { ...roadmap, user_id: "someone-else" },
      "Request contains unsupported fields: user_id",
    ],
    [{ ...roadmap, stages: [] }, "stages must contain between 1 and 12 items"],
    [undefined, "Roadmap arguments are required"],
  ];
  for (const [input, detail] of cases) {
    const result = await rpc("tools/call", {
      name: "preview_roadmap",
      arguments: input,
    });
    assert(result.isError === true, detail);
    const error = JSON.parse(result.content[0].text);
    assert(keysOf(error) === "error,message,retry,status", detail);
    assert(error.error === "validation_error" && error.status === "not_saved");
    assert(error.retry === "new_preview", detail);
    assert(error.message.includes(detail), error.message);
    assert(error.message.includes("preview_roadmap"), error.message);
    assert(!/sav/i.test(error.message), error.message);
  }
});

Deno.test("MCP preview failures other than validation keep the request_id", () => {
  const error = mcpToolError("preview_roadmap", new Error("private details"));
  assert(keysOf(error) === "error,message,retry,status");
  assert(error.error === "internal_error" && error.status === "not_saved");
  assert(error.retry === "same_request_id");
  assert(error.message.includes("preview_roadmap"), error.message);
  assert(!/sav/i.test(error.message) && !error.message.includes("private"));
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

Deno.test("MCP save errors say whether anything was saved and how to retry", async () => {
  // Errors from the database go through the real mapper with the SQLSTATE
  // codes and messages the import functions raise.
  const database = (code: string, message: string) =>
    mapOAuthAccessDatabaseError({ code, message });
  const site = "https://www.molip.app";
  const cases: {
    name: string;
    thrown?: unknown;
    returned?: unknown;
    error: string;
    status: "not_saved" | "unconfirmed";
    retry: "same_request_id" | "new_preview" | "none";
    url?: string;
    mentions?: string[];
  }[] = [
    {
      name: "legal consent missing",
      thrown: database(
        "P0001",
        "MOLIP_CONSENT_REQUIRED: Current legal documents must be accepted",
      ),
      error: "consent_required",
      status: "not_saved",
      retry: "same_request_id",
      url: site,
      mentions: [
        "has not agreed to the current Terms of Service",
        "acknowledged the current Privacy Policy",
        `sign in at ${site} and complete that step`,
        "same request_id and identical contents",
      ],
    },
    {
      name: "request_id reused for different contents",
      thrown: database(
        "23505",
        "MOLIP_CONFLICT: key was already used for a different request",
      ),
      error: "conflict",
      status: "not_saved",
      retry: "new_preview",
      url: site,
      mentions: [
        "different contents already created a Molip project in the last 24 hours",
        "may have been deleted since",
        `check Molip at ${site} before saving again`,
        "exactly the original contents returns that earlier result",
        "new preview with a new request_id",
      ],
    },
    {
      name: "save limit reached",
      thrown: database(
        "P0001",
        "MOLIP_RATE_LIMIT: At most 10 roadmap imports are allowed per hour",
      ),
      error: "rate_limited",
      status: "not_saved",
      retry: "same_request_id",
      mentions: [
        "frees up within an hour",
        "same request_id and identical contents",
      ],
    },
    {
      name: "project from the earlier save deleted",
      thrown: database("P0002", "MOLIP_NOT_FOUND: Project"),
      error: "not_found",
      status: "not_saved",
      retry: "new_preview",
      mentions: ["no longer available", "new request_id"],
    },
    {
      name: "database validation",
      thrown: database(
        "22023",
        "MOLIP_VALIDATION: roadmap must contain at most 100 tasks",
      ),
      error: "validation_error",
      status: "not_saved",
      retry: "new_preview",
      mentions: ["roadmap must contain at most 100 tasks", "new request_id"],
    },
    {
      name: "account not allowed",
      thrown: database(
        "42501",
        "MOLIP_FORBIDDEN: A Google-only Molip account is required",
      ),
      error: "forbidden",
      status: "not_saved",
      retry: "none",
      mentions: ["Do not retry"],
    },
    {
      name: "connection revoked",
      thrown: database("42501", "MOLIP_OAUTH_INVALID_TOKEN: Invalid MCP token"),
      error: "invalid_token",
      status: "not_saved",
      retry: "same_request_id",
      mentions: ["reconnect Molip", "same request_id"],
    },
    {
      name: "serialization failure",
      thrown: database(
        "40001",
        "could not serialize access due to concurrent update",
      ),
      error: "conflict",
      status: "unconfirmed",
      retry: "same_request_id",
      url: site,
    },
    {
      name: "concurrent save with the same request_id",
      thrown: database(
        "23505",
        'duplicate key value violates unique constraint "idempotency_keys_pkey"',
      ),
      error: "conflict",
      status: "unconfirmed",
      retry: "same_request_id",
      url: site,
    },
    {
      name: "unknown database error",
      thrown: database("XX000", "private database details"),
      error: "internal_error",
      status: "unconfirmed",
      retry: "same_request_id",
      url: site,
    },
    {
      name: "network failure",
      thrown: new TypeError("private network details"),
      error: "internal_error",
      status: "unconfirmed",
      retry: "same_request_id",
      url: site,
    },
    {
      name: "unreadable receipt after the write",
      returned: { ...receipt, created: { stages: 0, tasks: 1 } },
      error: "internal_error",
      status: "unconfirmed",
      retry: "same_request_id",
      url: site,
    },
    {
      name: "unknown client error",
      thrown: new ApiError(400, "bad_request", "private request details"),
      error: "bad_request",
      status: "unconfirmed",
      retry: "same_request_id",
      url: site,
    },
  ];
  for (const item of cases) {
    const result = await rpc(
      "tools/call",
      { name: "save_roadmap", arguments: roadmap },
      () =>
        "returned" in item
          ? Promise.resolve(item.returned)
          : Promise.reject(item.thrown),
    );
    assert(result.isError === true, item.name);
    const error = JSON.parse(result.content[0].text);
    assert(
      keysOf(error) ===
        `error,message,retry,status${item.url === undefined ? "" : ",url"}`,
      `${item.name}: ${keysOf(error)}`,
    );
    assert(error.error === item.error, `${item.name}: ${error.error}`);
    assert(error.status === item.status, `${item.name}: ${error.status}`);
    assert(error.retry === item.retry, `${item.name}: ${error.retry}`);
    assert(error.url === item.url, `${item.name}: ${error.url}`);
    // A not_saved body speaks only for this call; an earlier unconfirmed call
    // with the same request_id may still have committed.
    if (item.status === "not_saved") {
      assert(
        error.message.startsWith("This call saved nothing because "),
        `${item.name}: ${error.message}`,
      );
    }
    const mentions = item.status === "unconfirmed"
      ? [
        "may or may not have been saved",
        "Within 24 hours of the original call",
        "same request_id and identical contents",
        "More than 24 hours after the original call",
        `check Molip at ${site}`,
      ]
      : item.mentions ?? [];
    for (const fact of mentions) {
      assert(error.message.includes(fact), `${item.name}: ${error.message}`);
    }
    // Only the controlled validation detail may reach the model.
    const text = JSON.stringify(result);
    assert(!text.includes("private"), item.name);
    if (item.thrown instanceof Error && item.error !== "validation_error") {
      assert(!text.includes(item.thrown.message), item.name);
    }
    if (item.error === "invalid_token") {
      assert(
        JSON.stringify(result._meta) ===
          JSON.stringify({ "mcp/www_authenticate": [MCP_CHALLENGE] }),
        item.name,
      );
    } else {
      assert(!("_meta" in result), item.name);
    }
  }
});

Deno.test("MCP save keeps outages and a missing profile unconfirmed and a deleted account not saved", async () => {
  const database = (code: string, message: string) =>
    mapOAuthAccessDatabaseError({ code, message });
  const cases: {
    name: string;
    thrown: ApiError;
    status: number;
    error: string;
    result: "not_saved" | "unconfirmed";
  }[] = [
    // A deadline or a lost connection can strike after the import committed.
    {
      name: "upstream deadline",
      thrown: database("", POSTGREST_DEADLINE_MESSAGE),
      status: 503,
      error: "unavailable",
      result: "unconfirmed",
    },
    {
      name: "fetch failed",
      thrown: database("", "TypeError: error sending request for url"),
      status: 503,
      error: "unavailable",
      result: "unconfirmed",
    },
    {
      name: "statement timeout",
      thrown: database("57014", "canceling statement due to statement timeout"),
      status: 503,
      error: "unavailable",
      result: "unconfirmed",
    },
    // Reconnecting cannot fix a missing profile row, so it is no 401.
    {
      name: "missing profile under the old text",
      thrown: database(
        "28000",
        "MOLIP_AUTH: Authenticated profile is unavailable",
      ),
      status: 500,
      error: "profile_missing",
      result: "unconfirmed",
    },
    {
      name: "missing profile",
      thrown: database(
        "28000",
        "MOLIP_PROFILE_MISSING: Authenticated profile is unavailable",
      ),
      status: 500,
      error: "profile_missing",
      result: "unconfirmed",
    },
    // 28000 is raised before the import writes anything.
    {
      name: "deleted account",
      thrown: database(
        "28000",
        "MOLIP_AUTH: Authenticated account no longer exists",
      ),
      status: 401,
      error: "unauthorized",
      result: "not_saved",
    },
  ];
  for (const item of cases) {
    assert(item.thrown.status === item.status, item.name);
    const result = await rpc(
      "tools/call",
      { name: "save_roadmap", arguments: roadmap },
      () => Promise.reject(item.thrown),
    );
    assert(result.isError === true, item.name);
    const error = JSON.parse(result.content[0].text);
    assert(error.error === item.error, `${item.name}: ${error.error}`);
    assert(error.status === item.result, `${item.name}: ${error.status}`);
    assert(error.retry === "same_request_id", `${item.name}: ${error.retry}`);
    if (item.result === "not_saved") {
      assert(error.message.includes("reconnect Molip"), item.name);
      assert(
        JSON.stringify(result._meta) ===
          JSON.stringify({ "mcp/www_authenticate": [MCP_CHALLENGE] }),
        item.name,
      );
    } else {
      assert(error.message.includes("may or may not have been saved"));
      assert(!("_meta" in result), item.name);
    }
  }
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

Deno.test("MCP answers expose the same headers as the rest of the API", async () => {
  const listTools = async (context: Parameters<typeof handleMcp>[1]) => {
    const request = new Request(MCP_RESOURCE, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2025-11-25",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    const response = await handleMcp(request, context, () => {
      throw new Error("Unexpected write");
    });
    assert(response.status === 200, `HTTP ${response.status}`);
    assert((await response.json()).result.tools.length === 2);
    return response.headers;
  };

  const web = {
    requestId: "request-mcp-web",
    origin: "https://www.molip.app",
    allowedOrigin: "https://www.molip.app",
  };
  const headers = await listTools(web);
  // A browser client reads Retry-After here as it does on every other answer.
  const exposed = headers.get("access-control-expose-headers");
  assert(
    exposed === "x-request-id, retry-after, www-authenticate",
    `access-control-expose-headers: ${exposed}`,
  );
  assert(headers.get("x-request-id"), "no x-request-id");
  const api = jsonResponse(web, {}).headers;
  for (
    const name of [
      "cache-control",
      "x-content-type-options",
      "x-request-id",
      "vary",
      "access-control-allow-origin",
      "access-control-allow-credentials",
    ]
  ) {
    assert(
      headers.get(name) === api.get(name),
      `${name}: ${headers.get(name)}, API ${api.get(name)}`,
    );
  }

  // Without an allowed origin there is nothing for a browser to read.
  const server = await listTools({
    requestId: "request-mcp-server",
    origin: null,
    allowedOrigin: null,
  });
  for (
    const name of [
      "access-control-allow-origin",
      "access-control-allow-credentials",
      "access-control-expose-headers",
    ]
  ) {
    assert(!server.has(name), `${name}: ${server.get(name)}`);
  }
});
