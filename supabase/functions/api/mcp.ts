import { Server } from "@modelcontextprotocol/sdk/server";
// Deno 2.5 needs the extensionless type export for the SDK's wildcard exports.
// @deno-types="npm:@modelcontextprotocol/sdk@1.32.2/server/webStandardStreamableHttp"
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
// @deno-types="npm:@modelcontextprotocol/sdk@1.32.2/types"
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import {
  IMPORT_LIMITS,
  TASK_ESTIMATE_MINUTES,
  TASK_PRIORITY,
} from "../_shared/data-contract.ts";
import {
  ApiError,
  CORS_EXPOSED_HEADERS,
  jsonResponse,
  type RequestContext,
} from "../_shared/http.ts";
import {
  isJsonObject,
  type JsonObject,
  readJsonObject,
  uuidValue,
} from "../_shared/validation.ts";
import {
  parseGptRoadmapImport,
  parseGptRoadmapImportResponse,
} from "./gpt-roadmap.ts";

export const MCP_RESOURCE = "https://www.molip.app/mcp";
export const MCP_METADATA =
  "https://www.molip.app/.well-known/oauth-protected-resource/mcp";
export const MCP_CHALLENGE =
  `Bearer resource_metadata="${MCP_METADATA}", scope="roadmap.write"`;

export function mcpMetadata(kind: "resource" | "authorization") {
  return kind === "resource"
    ? {
      resource: MCP_RESOURCE,
      authorization_servers: ["https://www.molip.app"],
      scopes_supported: ["roadmap.write"],
      bearer_methods_supported: ["header"],
      resource_name: "Molip Roadmap",
      resource_policy_uri: "https://www.molip.app/privacy",
      resource_tos_uri: "https://www.molip.app/terms",
    }
    : {
      issuer: "https://www.molip.app",
      authorization_endpoint:
        "https://www.molip.app/api/v1/mcp/oauth/authorize",
      token_endpoint: "https://www.molip.app/api/v1/mcp/oauth/token",
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      scopes_supported: ["roadmap.write"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: [
        "client_secret_basic",
        "client_secret_post",
      ],
    };
}

const text = (maxLength: number) => ({ type: "string", maxLength });
const date = { type: ["string", "null"], format: "date" };
const object = (properties: Record<string, unknown>, required: string[]) => ({
  type: "object" as const,
  properties,
  required,
  additionalProperties: false,
});
const task = object({
  title: { ...text(IMPORT_LIMITS.taskTitle), minLength: 1 },
  notes: text(IMPORT_LIMITS.taskNotes),
  estimate_minutes: {
    type: "integer",
    minimum: TASK_ESTIMATE_MINUTES.min,
    maximum: TASK_ESTIMATE_MINUTES.max,
  },
  priority: {
    type: "integer",
    minimum: TASK_PRIORITY.min,
    maximum: TASK_PRIORITY.max,
  },
  scheduled_date: date,
}, ["title"]);
export const roadmapInputSchema = object({
  request_id: {
    type: "string",
    format: "uuid",
    description:
      "UUID that identifies one previewed roadmap. For 24 hours after the first successful save, save_roadmap with the same request_id and identical contents returns the original result without creating a duplicate; the same request_id with different contents is rejected.",
  },
  project: object({
    name: { ...text(IMPORT_LIMITS.projectName), minLength: 1 },
    color: { type: ["string", "null"], pattern: "^#[0-9A-Fa-f]{6}$" },
  }, ["name"]),
  stages: {
    type: "array",
    minItems: 1,
    maxItems: IMPORT_LIMITS.stages,
    items: object({
      title: { ...text(IMPORT_LIMITS.stageTitle), minLength: 1 },
      description: text(IMPORT_LIMITS.stageDescription),
      start_date: date,
      target_date: date,
      tasks: {
        type: "array",
        minItems: 1,
        maxItems: IMPORT_LIMITS.tasksPerStage,
        items: task,
      },
    }, ["title", "tasks"]),
  },
}, ["request_id", "project", "stages"]);

type ImportRoadmap = (payload: JsonObject, key: string) => Promise<unknown>;

export interface McpToolError {
  error: string;
  status: "not_saved" | "unconfirmed";
  message: string;
  retry: "same_request_id" | "new_preview" | "none";
  url?: string;
}

const MOLIP_APP_URL = "https://www.molip.app";
// The controlled conflict for a request_id bound to other contents. The
// idempotency row is written only when an import commits, so it proves that an
// earlier call with this request_id created a project. Other conflicts, such as
// a concurrent save with the same request_id, stay unconfirmed because that
// other save may have committed.
const REUSED_REQUEST_ID = "key was already used for a different request";
const MAX_LISTED_FIELDS = 5;
const MAX_FIELD_NAME_LENGTH = 60;

// Unknown-field errors carry the offending names in details, and the model
// needs them to fix its call. The names come from the call's own arguments, so
// both the list and each name are bounded.
function validationDetail(error: ApiError): string {
  const fields = isJsonObject(error.details) ? error.details.fields : undefined;
  if (
    !Array.isArray(fields) || fields.length === 0 ||
    !fields.every((field) => typeof field === "string")
  ) {
    return error.message;
  }
  const listed = fields.slice(0, MAX_LISTED_FIELDS).map((field: string) => {
    const characters = [...field];
    return characters.length > MAX_FIELD_NAME_LENGTH
      ? `${characters.slice(0, MAX_FIELD_NAME_LENGTH - 1).join("")}…`
      : field;
  });
  const more = fields.length - listed.length;
  return `${error.message}: ${listed.join(", ")}${
    more > 0 ? ` and ${more} more` : ""
  }`;
}

/**
 * Tells the model whether a failed call stored anything and how it may retry.
 * The import is a single database transaction, so the errors allowlisted here,
 * raised before it or inside it, leave nothing behind. Anything else (a
 * timeout, an unreadable receipt, an unknown error) can follow a commit, so it
 * stays unconfirmed.
 */
export function mcpToolError(tool: string, error: unknown): McpToolError {
  const code = error instanceof ApiError ? error.code : "internal_error";
  const notSaved = (
    message: string,
    retry: McpToolError["retry"],
    url?: string,
  ): McpToolError => ({
    error: code,
    status: "not_saved",
    message,
    retry,
    ...(url ? { url } : {}),
  });
  // Validation messages are developer-written or controlled database text, so
  // they are the only error messages passed on to the model.
  const invalid = error instanceof ApiError && error.status === 422 &&
      error.code === "validation_error"
    ? validationDetail(error)
    : null;
  if (tool === "preview_roadmap") {
    return invalid === null
      ? notSaved(
        "The preview could not be produced. Call preview_roadmap again with the same request_id and contents.",
        "same_request_id",
      )
      : notSaved(
        `The roadmap is invalid: ${invalid}. Correct it and call preview_roadmap again with a new request_id.`,
        "new_preview",
      );
  }
  // Save failures speak only for this call: the token, account, consent and
  // validation checks run before the idempotency lookup, so an earlier
  // unconfirmed call with the same request_id may still have committed.
  if (invalid !== null) {
    return notSaved(
      `This call saved nothing because the roadmap is invalid: ${invalid}. Correct it, show the user a new preview with a new request_id and get approval before saving.`,
      "new_preview",
    );
  }
  if (error instanceof ApiError) {
    if (error.status === 401) {
      return notSaved(
        "This call saved nothing because the Molip connection expired or was revoked. Ask the user to reconnect Molip, then retry save_roadmap with the same request_id and identical contents.",
        "same_request_id",
      );
    }
    if (error.code === "consent_required") {
      return notSaved(
        `This call saved nothing because this Molip account has not agreed to the current Terms of Service and acknowledged the current Privacy Policy. Ask the user to sign in at ${MOLIP_APP_URL} and complete that step, then retry save_roadmap with the same request_id and identical contents.`,
        "same_request_id",
        MOLIP_APP_URL,
      );
    }
    if (error.code === "conflict" && error.message === REUSED_REQUEST_ID) {
      return notSaved(
        `This call saved nothing because an earlier save_roadmap call with this request_id and different contents already created a Molip project in the last 24 hours; that project may have been deleted since. Tell the user and ask them to check Molip at ${MOLIP_APP_URL} before saving again. A retry with exactly the original contents returns that earlier result. To save these contents as another project, show the user a new preview with a new request_id and get approval.`,
        "new_preview",
        MOLIP_APP_URL,
      );
    }
    if (error.code === "rate_limited") {
      return notSaved(
        "This call saved nothing because this Molip account has reached its limit for saving roadmaps; the limit frees up within an hour. Try again later with the same request_id and identical contents.",
        "same_request_id",
      );
    }
    if (error.code === "not_found") {
      return notSaved(
        "This call saved nothing because the project saved earlier with this request_id is no longer available in Molip. To save the roadmap again, show the user a new preview with a new request_id and get approval.",
        "new_preview",
      );
    }
    if (error.code === "forbidden") {
      return notSaved(
        "This call saved nothing because this Molip account or connection is not allowed to save roadmaps. Do not retry.",
        "none",
      );
    }
  }
  return {
    error: code,
    status: "unconfirmed",
    message:
      `Saving is unconfirmed: the roadmap may or may not have been saved. Within 24 hours of the original call, a retry of save_roadmap with the same request_id and identical contents returns the original result without creating a duplicate; retry only if the user agrees. More than 24 hours after the original call, ask the user to check Molip at ${MOLIP_APP_URL} before any retry.`,
    retry: "same_request_id",
    url: MOLIP_APP_URL,
  };
}

export async function handleMcp(
  request: Request,
  context: RequestContext,
  importRoadmap: ImportRoadmap,
): Promise<Response> {
  if (request.method !== "POST") {
    return jsonResponse(context, { error: "method_not_allowed" }, 405, {
      allow: "POST, OPTIONS",
    });
  }
  // Apply the same bounded body reader as Actions before the SDK parses JSON.
  const message = await readJsonObject(request);
  const server = new Server({
    name: "molip-roadmap",
    version: "1.1.0",
    icons: [{
      src: "https://www.molip.app/assets/brand/molip-mcp-icon.png",
      mimeType: "image/png",
      sizes: ["256x256"],
    }],
  }, {
    capabilities: { tools: {} },
    instructions:
      "To save a roadmap from the conversation to Molip, first call preview_roadmap and show the user every stage and task. Then ask the user to explicitly approve that exact preview. Signing in or connecting Molip is not approval. Only after that approval, call save_roadmap with the same request_id and identical contents. If the user changes anything, create a new preview with a new request_id and ask for approval again. Molip Roadmap only creates new projects. It cannot read, list, edit or delete existing Molip projects or tasks; if asked to, say it is not possible and call no tool. Use the tools only for a roadmap the user wants in Molip; general planning advice needs no tool call. Keep the user's language for project, stage and task text. Report a save only from the returned project, counts and URL. On a tool error, follow its retry field. same_request_id means: for save_roadmap, retry with the same request_id and identical contents after the user agrees (within 24 hours of the original call this returns the original result, not a duplicate); for preview_roadmap, call it again. new_preview means create a new preview with a new request_id. none means do not retry. When status is unconfirmed, tell the user the roadmap may or may not have been saved; more than 24 hours after the original call, ask them to check Molip before any retry.",
  });
  const securitySchemes = [{ type: "oauth2", scopes: ["roadmap.write"] }];
  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: [
      {
        name: "preview_roadmap",
        title: "Preview a Molip roadmap",
        description:
          "Validates and normalizes one new Molip project with its stages and tasks, and returns the normalized contents with saved: false and confirmation_required: true. Use this when the user wants to review a roadmap from the conversation before it is saved to Molip as a new project. Stores nothing. Limits: 1 to 12 stages, 1 to 25 tasks per stage, at most 100 tasks in total, and at most 64 KiB per request. save_roadmap with the same request_id and identical contents stores exactly this preview.",
        inputSchema: roadmapInputSchema,
        securitySchemes,
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          openWorldHint: false,
          idempotentHint: true,
        },
        _meta: { securitySchemes },
      },
      {
        name: "save_roadmap",
        title: "Save an approved Molip roadmap",
        description:
          "Creates one NEW Molip project with all of its stages and tasks in a single all-or-nothing operation. Use this when the user has explicitly approved a preview_roadmap result and wants it saved to Molip. Never modifies or deletes existing projects or tasks. Idempotent per request_id for 24 hours after the first successful save: the same request_id with identical contents returns the original result without creating a duplicate, and the same request_id with different contents is rejected without saving anything. Returns the project, the created stage and task counts, and the project URL.",
        inputSchema: roadmapInputSchema,
        securitySchemes,
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          openWorldHint: false,
          idempotentHint: true,
        },
        _meta: { securitySchemes },
      },
    ],
  }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    if (!["preview_roadmap", "save_roadmap"].includes(params.name)) {
      return {
        isError: true,
        content: [{ type: "text" as const, text: "Unknown tool" }],
      };
    }
    try {
      if (!isJsonObject(params.arguments)) {
        throw new ApiError(
          422,
          "validation_error",
          "Roadmap arguments are required",
        );
      }
      const { requestId, payload } = parseGptRoadmapImport(params.arguments);
      uuidValue(requestId, "request_id");
      if (params.name === "preview_roadmap") {
        const result = {
          saved: false,
          roadmap: { request_id: requestId, ...payload },
          confirmation_required: true,
        };
        return {
          structuredContent: result,
          content: [{ type: "text" as const, text: JSON.stringify(result) }],
        };
      }
      const receipt = parseGptRoadmapImportResponse(
        await importRoadmap(payload, `mcp:${requestId}`),
      );
      const saved = {
        ...receipt,
        url: `https://www.molip.app/roadmap/${receipt.project.id}`,
      };
      return {
        structuredContent: saved,
        content: [{ type: "text" as const, text: JSON.stringify(saved) }],
      };
    } catch (error) {
      return {
        isError: true,
        content: [{
          type: "text" as const,
          text: JSON.stringify(mcpToolError(params.name, error)),
        }],
        ...(error instanceof ApiError && error.status === 401
          ? { _meta: { "mcp/www_authenticate": [MCP_CHALLENGE] } }
          : {}),
      };
    }
  });
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  try {
    await server.connect(transport);
    const response = await transport.handleRequest(request, {
      parsedBody: message,
    });
    response.headers.set("cache-control", "no-store");
    response.headers.set("x-content-type-options", "nosniff");
    response.headers.set("x-request-id", context.requestId);
    response.headers.append("vary", "Origin");
    if (context.allowedOrigin) {
      response.headers.set(
        "access-control-allow-origin",
        context.allowedOrigin,
      );
      response.headers.set("access-control-allow-credentials", "true");
      response.headers.set(
        "access-control-expose-headers",
        CORS_EXPOSED_HEADERS,
      );
    }
    return response;
  } finally {
    await server.close();
  }
}
