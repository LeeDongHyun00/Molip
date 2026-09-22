import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  publicGptApiProbes,
  publicOrigin,
  runPublicGptApiSmoke,
} from "../scripts/smoke-public-gpt-api.mjs";

const projectRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

const responseHeaders = {
  "cache-control": "no-store",
  "content-type": "application/json; charset=utf-8",
  "x-content-type-options": "nosniff",
};

function expectedResponse(url) {
  const path = new URL(url).pathname;
  if (path.endsWith("/gpt/roadmaps")) {
    return new Response(
      JSON.stringify({
        error: {
          code: "invalid_token",
          message: "A valid OAuth access token is required",
        },
      }),
      { status: 401, headers: responseHeaders },
    );
  }
  if (path.endsWith("/oauth/authorize")) {
    return new Response(
      JSON.stringify({
        error: {
          code: "validation_error",
          message: "response_type must be code",
        },
      }),
      { status: 422, headers: responseHeaders },
    );
  }
  return new Response(
    JSON.stringify({
      error: "invalid_client",
      error_description: "Client authentication failed",
    }),
    { status: 401, headers: responseHeaders },
  );
}

test("public GPT API smoke sends only fixed, credential-free failure probes", async () => {
  const requests = [];
  const logs = [];
  await runPublicGptApiSmoke({
    fetchImpl: async (url, init) => {
      requests.push({ url, init });
      return expectedResponse(url);
    },
    log: (line) => logs.push(line),
  });

  assert.equal(requests.length, 3);
  assert.equal(logs.length, 3);
  assert.deepEqual(
    requests.map(({ url }) => url),
    publicGptApiProbes.map(({ path }) => `${publicOrigin}${path}`),
  );
  for (const { init } of requests) {
    assert.equal(init.redirect, "manual");
    assert.equal(new Headers(init.headers).has("authorization"), false);
    assert.equal(new Headers(init.headers).has("cookie"), false);
  }
  assert.equal(requests[0].init.body, "{}");
  assert.equal(requests[2].init.body, "grant_type=invalid");
});

test("public GPT API smoke rejects an SPA HTML fallback", async () => {
  await assert.rejects(
    runPublicGptApiSmoke({
      fetchImpl: async () =>
        new Response("<!doctype html><title>Molip</title>", {
          status: 401,
          headers: {
            "cache-control": "no-store",
            "content-type": "text/html; charset=utf-8",
            "x-content-type-options": "nosniff",
          },
        }),
      log: () => {},
    }),
    /expected JSON, received text\/html/i,
  );
});

test("public GPT API smoke cannot be redirected to an arbitrary origin", async () => {
  let called = false;
  await assert.rejects(
    runPublicGptApiSmoke({
      origin: "https://attacker.example",
      fetchImpl: async () => {
        called = true;
        throw new Error("must not run");
      },
      log: () => {},
    }),
    /must be exactly https:\/\/www\.molip\.app/,
  );
  assert.equal(called, false);
});

test("controlled release keeps backend handoff and post-promotion smoke separate", async () => {
  const [workflow, deploymentGuide] = await Promise.all([
    readFile(
      path.join(projectRoot, ".github/workflows/supabase.yml"),
      "utf8",
    ),
    readFile(path.join(projectRoot, "docs/DEPLOYMENT.md"), "utf8"),
  ]);

  assert.match(
    workflow,
    /release_phase:[\s\S]*backend_handoff[\s\S]*post_promotion_smoke/,
  );
  assert.match(
    workflow,
    /handoff_run_id:[\s\S]*successful backend_handoff workflow run ID/,
  );
  assert.match(
    workflow,
    /WORKFLOW_REF:[\s\S]*github\.ref[\s\S]*refs\/heads\/main/,
  );
  assert.match(
    workflow,
    /WORKFLOW_ACTOR:[\s\S]*github\.actor[\s\S]*WORKFLOW_TRIGGERING_ACTOR:[\s\S]*github\.triggering_actor[\s\S]*REPOSITORY_OWNER:[\s\S]*github\.repository_owner/,
  );
  assert.match(workflow, /Only the repository owner may dispatch or re-run/);
  assert.match(
    workflow,
    /post_promotion_smoke[\s\S]*PROMOTED \$PREPARED_VERCEL_DEPLOYMENT_ID/,
  );
  assert.match(
    workflow,
    /release:[\s\S]*needs:[\s\S]*quality[\s\S]*if: needs\.prepare\.outputs\.release_phase == 'backend_handoff'/,
  );
  assert.match(
    workflow,
    /vercel-handoff:[\s\S]*needs:[\s\S]*release[\s\S]*if: needs\.prepare\.outputs\.release_phase == 'backend_handoff'/,
  );

  const smokeJob = workflow.slice(workflow.indexOf("  production-smoke:"));
  assert.match(
    smokeJob,
    /if: needs\.prepare\.outputs\.release_phase == 'post_promotion_smoke'/,
  );
  assert.match(smokeJob, /environment: production/);
  assert.match(smokeJob, /actions\/download-artifact@[0-9a-f]{40}/);
  assert.match(
    smokeJob,
    /vercel-handoff-\$\{\{ needs\.prepare\.outputs\.release_commit \}\}/,
  );
  assert.match(smokeJob, /run-id: \$\{\{ inputs\.handoff_run_id \}\}/);
  assert.match(
    smokeJob,
    /handoff evidence does not match the requested release commit and deployment ID/,
  );
  assert.match(
    smokeJob,
    /VERCEL_ACCESS_TOKEN: \$\{\{ secrets\.VERCEL_ACCESS_TOKEN \}\}/,
  );
  assert.match(
    smokeJob,
    /run: node scripts\/verify-vercel-deployment\.mjs production-domain/,
  );
  assert.match(smokeJob, /node scripts\/smoke-public-gpt-api\.mjs/);
  assert.doesNotMatch(workflow, /\bvercel\s+(?:promote|alias)\b/i);

  assert.match(
    deploymentGuide,
    /post-promotion smoke가 실패해도 이전 Vercel\/Edge로 되돌리지 않습니다/,
  );
  assert.match(deploymentGuide, /current deployment[\s\S]*forward-fix/);
});
