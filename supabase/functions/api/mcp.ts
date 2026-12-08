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
  ApiError,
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
  title: { ...text(300), minLength: 1 },
  notes: text(5000),
  estimate_minutes: { type: "integer", minimum: 0, maximum: 10080 },
  priority: { type: "integer", minimum: 0, maximum: 4 },
  scheduled_date: date,
}, ["title"]);
export const roadmapInputSchema = object({
  request_id: {
    type: "string",
    format: "uuid",
    description:
      "Generate once for this preview. Keep the same ID and exact payload for approval, saving, and one user-approved retry within 24 hours.",
  },
  project: object({
    name: { ...text(120), minLength: 1 },
    color: { type: ["string", "null"], pattern: "^#[0-9A-Fa-f]{6}$" },
  }, ["name"]),
  stages: {
    type: "array",
    minItems: 1,
    maxItems: 12,
    items: object({
      title: { ...text(120), minLength: 1 },
      description: text(1000),
      start_date: date,
      target_date: date,
      tasks: { type: "array", minItems: 1, maxItems: 25, items: task },
    }, ["title", "tasks"]),
  },
}, ["request_id", "project", "stages"]);

type ImportRoadmap = (payload: JsonObject, key: string) => Promise<unknown>;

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
    version: "1.0.1",
    icons: [{
      src: "https://www.molip.app/assets/brand/molip-mcp-icon.png",
      mimeType: "image/png",
      sizes: ["256x256"],
    }],
  }, {
    capabilities: { tools: {} },
    instructions:
      "Create new Molip projects only. Preview the complete roadmap, then ask the user to approve the exact contents before save_roadmap. Login is not save approval. Never claim existing-account reads or edits. Preserve the original request ID and payload for one approved retry within 24 hours; after that ask the user to check Molip first.",
  });
  const securitySchemes = [{ type: "oauth2", scopes: ["roadmap.write"] }];
  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: [
      {
        name: "preview_roadmap",
        title: "Preview a Molip roadmap",
        description:
          "Validate and show every stage and task before saving. Does not store anything. Maximum 100 tasks and 64 KiB request. Ask for explicit approval after the preview; revised contents require a new preview and approval.",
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
          "Create one NEW project with all stages and tasks atomically. Call only after preview_roadmap and the user's explicit approval of that exact preview. Never overwrites existing work. For an uncertain result, preserve ID and body for one approved retry within 24 hours. Report success only from the returned project ID and counts.",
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
      const code = error instanceof ApiError ? error.code : "internal_error";
      return {
        isError: true,
        content: [{
          type: "text" as const,
          text: JSON.stringify({
            error: code,
            status: "unconfirmed",
            message:
              "Saving is unconfirmed. Do not change the original request ID or payload. Correct validation errors with a new preview and approval; retry uncertain results only with approval within 24 hours.",
          }),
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
        "x-request-id, www-authenticate",
      );
    }
    return response;
  } finally {
    await server.close();
  }
}
