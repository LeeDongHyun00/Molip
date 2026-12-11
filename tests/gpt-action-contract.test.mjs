import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { latestDefinition } from "./support/migrations.mjs";

const projectRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

test("GPT Action schema matches the atomic Molip import boundary", async () => {
  const schema = JSON.parse(
    await readFile(
      path.join(projectRoot, "gpt-store/molip-roadmap/openapi.json"),
      "utf8",
    ),
  );
  assert.deepEqual(Object.keys(schema.paths), ["/gpt/roadmaps"]);
  assert.deepEqual(schema.servers, [{
    url: "https://www.molip.app/api/v1",
    description: "Molip production API on the verified Molip domain",
  }]);
  assert.match(
    schema.info.description,
    /cannot list or read existing projects/i,
  );

  const operation = schema.paths["/gpt/roadmaps"].post;
  assert.equal(operation.operationId, "saveMolipRoadmap");
  assert.equal(operation["x-openai-isConsequential"], true);
  assert.deepEqual(schema.security, [{ molipOAuth: ["roadmap.write"] }]);
  assert.equal(operation.parameters, undefined);

  const flow = schema.components.securitySchemes.molipOAuth.flows
    .authorizationCode;
  assert.equal(
    flow.authorizationUrl,
    "https://www.molip.app/api/v1/oauth/authorize",
  );
  assert.equal(
    flow.tokenUrl,
    "https://www.molip.app/api/v1/oauth/token",
  );
  assert.deepEqual(Object.keys(flow.scopes), ["roadmap.write"]);
  assert.match(flow.scopes["roadmap.write"], /Create one user-confirmed/i);
  assert.match(
    schema.components.securitySchemes.molipOAuth.description,
    /opaque tokens[\s\S]*roadmap\.write/i,
  );
  assert.doesNotMatch(JSON.stringify(schema), /\/auth\/v1\/oauth\//);
  assert.doesNotMatch(JSON.stringify(schema), /\.supabase\.co/i);

  const importSchema = schema.components.schemas.SaveRoadmapRequest;
  assert.deepEqual(importSchema.required, ["request_id", "project", "stages"]);
  assert.equal(importSchema.additionalProperties, false);
  assert.equal(importSchema.properties.request_id.minLength, 8);
  assert.equal(importSchema.properties.request_id.maxLength, 200);
  assert.equal(importSchema.properties.request_id.pattern, "^[!-~]+$");
  assert.ok(operation.description.length <= 300);
  assert.match(operation.description, /within 24 hours/i);
  assert.match(operation.description, /same request_id/i);
  assert.match(operation.description, /identical body/i);
  assert.match(
    importSchema.properties.request_id.description,
    /within 24 hours/i,
  );
  assert.equal(importSchema.properties.stages.minItems, 1);
  assert.equal(importSchema.properties.stages.maxItems, 12);

  const stageSchema = schema.components.schemas.StageInput;
  assert.equal(stageSchema.properties.tasks.minItems, 1);
  assert.equal(stageSchema.properties.tasks.maxItems, 25);
  assert.deepEqual(
    Object.keys(schema.components.schemas.TaskInput.properties).sort(),
    ["estimate_minutes", "notes", "priority", "scheduled_date", "title"],
  );

  const success = schema.components.schemas.SaveRoadmapResponse;
  assert.deepEqual(Object.keys(success.properties).sort(), [
    "created",
    "project",
  ]);
  assert.deepEqual(
    Object.keys(schema.components.schemas.CreatedReceipt.properties).sort(),
    ["stages", "tasks"],
  );
});

test("GPT instructions require preview and post-preview confirmation", async () => {
  const instructions = await readFile(
    path.join(projectRoot, "gpt-store/molip-roadmap/GPT_INSTRUCTIONS.md"),
    "utf8",
  );
  assert.ok(
    instructions.length <= 8_000,
    "GPT instructions exceed 8,000 chars",
  );
  assert.match(instructions, /complete preview/i);
  assert.match(
    instructions,
    /affirmative user message sent after that exact\s+preview/i,
  );
  assert.match(
    instructions,
    /x-openai-isConsequential|Platform-level confirmation/i,
  );
  assert.match(
    instructions,
    /same save[\s\S]*identical body[\s\S]*request_id/i,
  );
  assert.match(
    instructions,
    /planning only[\s\S]*preview only[\s\S]*not to save[\s\S]*do not ask whether to save/i,
  );
  assert.match(instructions, /This plan was\s+not saved to Molip/i);
  assert.match(instructions, /within\s+24 hours[\s\S]*inspect\s+Molip/i);
  assert.match(instructions, /Report "saved" only when/);
  assert.match(instructions, /cannot list or read existing Molip projects/i);
  assert.match(instructions, /not a background or automatic sync/i);
  assert.match(
    instructions,
    /stored as free\s+text[\s\S]*unnecessary health, financial[\s\S]*sensitive personal data/i,
  );
});

test("GPT bundle pins the confidential Molip OAuth broker contract", async () => {
  const [setup, listing, evaluation, readme, vercelSource] = await Promise.all(
    [
      "SETUP.md",
      "STORE_LISTING.md",
      "EVALUATION.md",
      "README.md",
    ].map((file) =>
      readFile(
        path.join(projectRoot, "gpt-store/molip-roadmap", file),
        "utf8",
      )
    ).concat(readFile(path.join(projectRoot, "vercel.json"), "utf8")),
  );

  assert.match(setup, /api_oauth_register_action_client/);
  assert.match(setup, /exact URI copied from the GPT editor/i);
  assert.match(setup, /Scope: exactly `roadmap\.write`/);
  assert.match(
    setup,
    /supports the confidential authorization-code flow whether or not[\s\S]*PKCE/i,
  );
  assert.match(setup, /code_challenge_method=S256[\s\S]*code_verifier/i);
  assert.match(setup, /24 hours[\s\S]*same ID and same normalized body/i);
  assert.match(
    setup,
    /Do not enable or configure the Supabase Auth OAuth Server/i,
  );
  assert.doesNotMatch(setup, /oauth-direct-compatibility-gate/i);
  assert.doesNotMatch(setup, /Scope:\s*`email`/i);
  assert.match(
    setup,
    /Administrator\/health reference only[\s\S]*raw origin[\s\S]*Do not[\s\S]*GPT editor/i,
  );
  assert.match(
    setup,
    /Authorization URL:[\s\S]*https:\/\/www\.molip\.app\/api\/v1\/oauth\/authorize/i,
  );
  assert.match(
    setup,
    /Token URL:[\s\S]*https:\/\/www\.molip\.app\/api\/v1\/oauth\/token/i,
  );
  // OpenAI verifies a builder domain through a DNS TXT record. `www.molip.app`
  // is a CNAME to the host and cannot carry one, so the apex domain is the only
  // verifiable name and the setup guide must not send an operator to `www`.
  assert.match(
    setup,
    /verify and display the apex domain `molip\.app`[\s\S]*DNS TXT record[\s\S]*`www\.molip\.app` is a CNAME[\s\S]*`이동현` as the legal operator[\s\S]*`Molip Roadmap GPT`/i,
  );
  assert.match(setup, /client_name => 'Molip Roadmap GPT'/);
  assert.match(
    setup,
    /Any `200 text\/html`[\s\S]*SPA fallback captured the API path/i,
  );
  assert.match(
    setup,
    /Do not enable Apps[\s\S]*Apps or[\s\S]*Actions, but not both/i,
  );

  assert.match(listing, /opaque token limited to\s+`roadmap\.write`/i);
  assert.match(listing, /https:\/\/www\.molip\.app\/api\/v1/);
  assert.match(listing, /reserves 15–20% of stated capacity/i);
  assert.match(listing, /milestones with entry and exit criteria/i);
  assert.match(listing, /user-described delayed plans/i);
  assert.match(
    listing,
    /fields can contain the free-text names, descriptions, and notes/i,
  );
  assert.match(listing, /cannot read or update existing Molip projects/i);
  assert.match(
    listing,
    /Apps are not enabled[\s\S]*model that supports Actions/i,
  );
  assert.match(
    listing,
    /Differentiation:[\s\S]*15–20% capacity reserve[\s\S]*confirmed atomic[\s\S]*duplicate-safe/i,
  );
  assert.doesNotMatch(listing, /review cadence/i);
  assert.match(evaluation, /valid Molip Supabase web-session JWT/i);
  assert.match(evaluation, /If ChatGPT sends PKCE[\s\S]*If it omits PKCE/i);
  assert.match(evaluation, /No raw Supabase origin is configured/i);
  assert.match(evaluation, /never a `200 text\/html` SPA shell/i);
  assert.match(evaluation, /initial HTML without[\s\S]*JavaScript/i);
  assert.match(readme, /first-party confidential OAuth broker/i);
  assert.match(readme, /https:\/\/www\.molip\.app\/api\/v1/);

  const publicBundle = `${listing}\n${evaluation}\n${readme}`;
  assert.doesNotMatch(publicBundle, /\.supabase\.co/i);

  const vercel = JSON.parse(vercelSource);
  const gptRoutes = new Set(["/api/v1/oauth/authorize", "/api/v1/oauth/token", "/api/v1/gpt/roadmaps"]);
  assert.ok(vercel.rewrites.findIndex((route) => route.destination === "/index.html") > vercel.rewrites.findIndex((route) => route.source === "/api/v1/gpt/roadmaps"));
  assert.deepEqual(vercel.rewrites.filter((route) => gptRoutes.has(route.source)), [
    {
      source: "/api/v1/oauth/authorize",
      destination:
        "https://ttxlbrejhfgiqqdgmfpp.supabase.co/functions/v1/api/api/v1/oauth/authorize",
    },
    {
      source: "/api/v1/oauth/token",
      destination:
        "https://ttxlbrejhfgiqqdgmfpp.supabase.co/functions/v1/api/api/v1/oauth/token",
    },
    {
      source: "/api/v1/gpt/roadmaps",
      destination:
        "https://ttxlbrejhfgiqqdgmfpp.supabase.co/functions/v1/api/api/v1/gpt/roadmaps",
    },
  ]);
});

test("GPT roadmap import is bound to one designated OAuth client audience", async () => {
  const [migration, setup] = await Promise.all([
    readFile(
      path.join(
        projectRoot,
        "supabase/migrations/20260812010000_gpt_action_client_audience.sql",
      ),
      "utf8",
    ),
    readFile(
      path.join(projectRoot, "gpt-store/molip-roadmap/SETUP.md"),
      "utf8",
    ),
  ]);
  // Function bodies are read from the latest migration that defines them, so
  // a later redefinition (the release that brings the held legal revision
  // into effect redefines api_oauth_approve_authorization) is what gets
  // checked. The other checks are about 20260812010000's own statements.
  const oauthImport = await latestDefinition("api_import_gpt_roadmap_oauth");

  assert.match(
    migration,
    /create table public\.oauth_action_endpoint_clients/i,
  );
  assert.match(migration, /endpoint = 'gpt\.roadmaps\.create'/i);
  assert.match(
    migration,
    /select count\(\*\)::integer, min\(client\.client_id\)[\s\S]*client\.client_name = 'Molip Roadmap GPT'[\s\S]*client\.enabled/i,
  );
  assert.match(
    migration,
    /if v_candidate_count > 1 then[\s\S]*MOLIP_OAUTH_AUDIENCE_BINDING_AMBIGUOUS/i,
  );
  assert.match(
    migration,
    /if v_candidate_count = 1 then[\s\S]*insert into public\.oauth_action_endpoint_clients/i,
  );
  assert.doesNotMatch(migration, /order by client\.created_at[\s\S]*limit 1/i);
  assert.match(
    oauthImport.sql,
    /join public\.oauth_action_endpoint_clients[\s\S]*endpoint_client\.client_id = grant_row\.client_id/i,
  );
  assert.match(
    migration,
    /revoke all on table public\.oauth_action_endpoint_clients[\s\S]*public, anon, authenticated/i,
  );
  assert.match(
    setup,
    /zero candidates stay\s+unbound and duplicate candidates abort migration/i,
  );
  for (
    const rpc of [
      "api_oauth_approve_authorization",
      "api_oauth_deny_authorization",
    ]
  ) {
    const { sql: definition } = await latestDefinition(rpc);
    assert.match(
      definition,
      new RegExp(
        `^create or replace function public\\.${rpc}\\(\\s*authorization_id uuid`,
        "i",
      ),
      `${rpc} is hardened in the latest migration`,
    );
    assert.match(definition, /pg_advisory_xact_lock/i);
    assert.match(
      definition,
      /MOLIP_OAUTH_AUTHORIZATION_RATE_LIMIT: Too many authorization requests/i,
    );
    assert.match(
      definition,
      /c_user_client_claim_limit constant integer := 10/i,
    );
  }
  assert.match(
    setup,
    /token issued to that client; a token issued to any other enabled client fails\s+closed/i,
  );
});
