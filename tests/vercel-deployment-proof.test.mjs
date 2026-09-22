import assert from "node:assert/strict";
import test from "node:test";

import {
  assertDeploymentMatches,
  productionDomain,
  verifyVercelDeployment,
} from "../scripts/verify-vercel-deployment.mjs";

const deploymentId = "dpl_0123456789abcdef";
const projectId = "prj_0123456789abcdef";
const releaseCommit = "a".repeat(40);

function deployment(overrides = {}) {
  return {
    id: deploymentId,
    projectId,
    readyState: "READY",
    gitSource: { sha: releaseCommit },
    ...overrides,
  };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

test("prepared deployment proof uses the fixed Vercel v13 API without redirects", async () => {
  let request;
  const logs = [];
  await verifyVercelDeployment({
    deploymentId,
    projectId,
    releaseCommit,
    accessToken: "test-token",
    teamId: "team_0123456789",
    fetchImpl: async (url, init) => {
      request = { url, init };
      return jsonResponse(deployment());
    },
    log: (line) => logs.push(line),
  });

  assert.equal(
    request.url.href,
    `https://api.vercel.com/v13/deployments/${deploymentId}?teamId=team_0123456789`,
  );
  assert.equal(request.init.redirect, "error");
  assert.equal(request.init.headers.authorization, "Bearer test-token");
  assert.equal(logs.length, 1);
  assert.doesNotMatch(logs[0], /test-token/);
});

test("production-domain proof resolves www to the exact prepared deployment", async () => {
  let request;
  await verifyVercelDeployment({
    lookup: "production-domain",
    deploymentId,
    projectId,
    releaseCommit,
    accessToken: "test-token",
    fetchImpl: async (url) => {
      request = url;
      return jsonResponse(deployment());
    },
    log: () => {},
  });

  assert.equal(
    request.href,
    `https://api.vercel.com/v13/deployments/${productionDomain}`,
  );
});

test("deployment proof rejects another ID/project, non-READY state, and a different source commit", () => {
  for (
    const invalid of [
      deployment({ id: "dpl_other" }),
      deployment({ projectId: "prj_other" }),
      deployment({ readyState: "BUILDING" }),
      deployment({ gitSource: { sha: "b".repeat(40) } }),
      deployment({ gitSource: undefined }),
    ]
  ) {
    assert.throws(
      () =>
        assertDeploymentMatches({
          deployment: invalid,
          deploymentId,
          projectId,
          releaseCommit,
        }),
      /Vercel (?:API response|deployment)/,
    );
  }
});
