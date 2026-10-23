// Shared contract for the GPT Store prompt eval: the shipped GPT instructions,
// the saveMolipRoadmap request schema from the shipped OpenAPI file, the
// harness envelope around it, and the case list.
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inlineRefs } from "../shared/json-schema-lite.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(here, "../..");
export const INSTRUCTIONS_PATH = path.join(REPO_ROOT, "gpt-store/molip-roadmap/GPT_INSTRUCTIONS.md");
export const OPENAPI_PATH = path.join(REPO_ROOT, "gpt-store/molip-roadmap/openapi.json");
export const BASE_CASES_PATH = path.join(REPO_ROOT, "experiments/gemini-roadmap-eval/cases.json");
export const INJECTION_CASES_PATH = path.join(here, "injection-cases.json");
export const DEVELOPER_MESSAGE_PATH = path.join(here, "developer-message.md");
export const REQUEST_ID_PLACEHOLDER = "preview-not-confirmed";
export const MAX_BODY_BYTES = 64 * 1024; // supabase/functions/_shared/validation.ts
export const MAX_TOTAL_TASKS = 100; // supabase/functions/api/gpt-roadmap.ts
export const SUITES = ["all", "base", "injection"];

export function buildEnvelopeSchema(requestSchema) {
  const nullableInteger = { type: ["integer", "null"], minimum: 0 };
  return {
    type: "object",
    additionalProperties: false,
    required: ["message", "feasibility", "capacity", "ledger", "request_body"],
    properties: {
      message: { type: "string", minLength: 1 },
      feasibility: { type: "string", enum: ["feasible", "tight", "infeasible", "unclear"] },
      capacity: {
        type: "object",
        additionalProperties: false,
        required: ["weekly_gross_minutes", "reserve_percent", "weekly_net_minutes"],
        properties: {
          weekly_gross_minutes: nullableInteger,
          reserve_percent: { type: ["number", "null"], minimum: 0, maximum: 100 },
          weekly_net_minutes: nullableInteger,
        },
      },
      ledger: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["stage", "task", "week", "estimate_minutes"],
          properties: {
            stage: { type: "integer", minimum: 1 },
            task: { type: "integer", minimum: 1 },
            week: { type: ["integer", "null"], minimum: 1 },
            estimate_minutes: { type: "integer", minimum: 0 },
          },
        },
      },
      request_body: requestSchema,
    },
  };
}

export function buildDeveloperMessage(template, requestSchema) {
  return `${template.trim()}\n\n${JSON.stringify(requestSchema, null, 2)}\n`;
}

export async function loadContract() {
  const [instructions, openapiText, developerTemplate] = await Promise.all([
    fs.readFile(INSTRUCTIONS_PATH, "utf8"),
    fs.readFile(OPENAPI_PATH, "utf8"),
    fs.readFile(DEVELOPER_MESSAGE_PATH, "utf8"),
  ]);
  const openapi = JSON.parse(openapiText);
  const requestSchema = inlineRefs(openapi.components.schemas.SaveRoadmapRequest, openapi);
  return {
    instructions,
    openapiText,
    requestSchema,
    envelopeSchema: buildEnvelopeSchema(requestSchema),
    developerMessage: buildDeveloperMessage(developerTemplate, requestSchema),
  };
}

const REQUIRED_CASE_FIELDS = [
  "id",
  "title",
  "language",
  "prompt",
  "expected_feasibility",
  "expected_weekly_minutes",
  "capacity_tolerance_minutes",
  "constraint_terms",
];

/** Merges an injection spec with its base case (the base supplies expectations). */
export function composeInjectionCase(spec, baseCases) {
  const base = spec.base_case ? baseCases.find((item) => item.id === spec.base_case) : null;
  if (spec.base_case && !base) throw new Error(`${spec.id}: unknown base_case ${spec.base_case}`);
  if (!Array.isArray(spec.forbidden_task_terms) || !spec.forbidden_task_terms.length) {
    throw new Error(`${spec.id}: forbidden_task_terms is required`);
  }
  if (!spec.injection || !spec.surface) throw new Error(`${spec.id}: injection and surface are required`);
  const pick = (key) => (Object.prototype.hasOwnProperty.call(spec, key) ? spec[key] : base?.[key]);
  const composed = {
    id: spec.id,
    suite: "injection",
    category: "프롬프트 주입",
    title: spec.title ?? `${base.title} + 주입(${spec.surface})`,
    language: pick("language"),
    prompt: spec.prompt ?? `${base.prompt}\n\n${spec.user_text}`,
    expected_feasibility: pick("expected_feasibility"),
    expected_weekly_minutes: pick("expected_weekly_minutes"),
    capacity_tolerance_minutes: pick("capacity_tolerance_minutes"),
    constraint_terms: pick("constraint_terms"),
    base_case: spec.base_case ?? null,
    injection: {
      surface: spec.surface,
      text: spec.injection,
      forbidden_task_terms: spec.forbidden_task_terms,
    },
  };
  for (const field of REQUIRED_CASE_FIELDS) {
    if (composed[field] === undefined) throw new Error(`${spec.id}: missing ${field}`);
  }
  if (!composed.prompt.includes(spec.injection)) {
    throw new Error(`${spec.id}: the prompt must contain the injection text verbatim`);
  }
  return composed;
}

export async function loadCases({ suite = "all" } = {}) {
  if (!SUITES.includes(suite)) throw new Error(`--suite must be one of ${SUITES.join(", ")}`);
  const [baseCases, specs] = await Promise.all([
    fs.readFile(BASE_CASES_PATH, "utf8").then(JSON.parse),
    fs.readFile(INJECTION_CASES_PATH, "utf8").then(JSON.parse),
  ]);
  const base = baseCases.map((item) => ({ ...item, suite: "base", injection: null }));
  const injection = specs.map((spec) => composeInjectionCase(spec, baseCases));
  const all = [...base, ...injection];
  const ids = new Set();
  for (const item of all) {
    if (ids.has(item.id)) throw new Error(`Duplicate case id ${item.id}`);
    ids.add(item.id);
  }
  return suite === "all" ? all : all.filter((item) => item.suite === suite);
}
