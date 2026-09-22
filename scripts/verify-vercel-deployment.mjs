import path from "node:path";
import { pathToFileURL } from "node:url";

export const vercelApiOrigin = "https://api.vercel.com";
export const productionDomain = "www.molip.app";

function required(value, name) {
  if (!value) throw new Error(`${name} must be set`);
  return value;
}

function deploymentUrl(idOrUrl, teamId) {
  const url = new URL(
    `/v13/deployments/${encodeURIComponent(idOrUrl)}`,
    vercelApiOrigin,
  );
  if (teamId) url.searchParams.set("teamId", teamId);
  return url;
}

function sourceCommit(deployment) {
  return deployment?.gitSource?.sha;
}

export function assertDeploymentMatches({
  deployment,
  deploymentId,
  projectId,
  releaseCommit,
}) {
  if (deployment?.id !== deploymentId) {
    throw new Error(
      "Vercel API response does not identify the requested deployment",
    );
  }
  if (deployment?.projectId !== projectId) {
    throw new Error("Vercel deployment does not belong to VERCEL_PROJECT_ID");
  }
  if (deployment?.readyState !== "READY") {
    throw new Error("Vercel deployment is not READY");
  }

  const actualCommit = sourceCommit(deployment);
  if (
    typeof actualCommit !== "string" ||
    actualCommit.toLowerCase() !== releaseCommit.toLowerCase()
  ) {
    throw new Error(
      "Vercel deployment source commit does not match RELEASE_COMMIT",
    );
  }
}

export async function fetchVercelDeployment({
  idOrUrl,
  accessToken,
  teamId,
  fetchImpl = globalThis.fetch,
}) {
  const response = await fetchImpl(deploymentUrl(idOrUrl, teamId), {
    headers: {
      authorization: `Bearer ${required(accessToken, "VERCEL_ACCESS_TOKEN")}`,
    },
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });

  if (!response.ok) {
    throw new Error(
      `Vercel deployment lookup failed with HTTP ${response.status}`,
    );
  }
  if (
    !/^application\/json(?:\s*;|$)/i.test(
      response.headers.get("content-type") ?? "",
    )
  ) {
    throw new Error("Vercel deployment lookup did not return JSON");
  }

  try {
    return await response.json();
  } catch {
    throw new Error("Vercel deployment lookup returned invalid JSON");
  }
}

export async function verifyVercelDeployment({
  lookup = "deployment",
  deploymentId,
  projectId,
  releaseCommit,
  accessToken,
  teamId,
  fetchImpl,
  log = console.log,
}) {
  required(deploymentId, "VERCEL_DEPLOYMENT_ID");
  required(projectId, "VERCEL_PROJECT_ID");
  required(releaseCommit, "RELEASE_COMMIT");
  const idOrUrl = lookup === "production-domain"
    ? productionDomain
    : deploymentId;
  const deployment = await fetchVercelDeployment({
    idOrUrl,
    accessToken,
    teamId,
    fetchImpl,
  });
  assertDeploymentMatches({
    deployment,
    deploymentId,
    projectId,
    releaseCommit,
  });
  log(
    `Verified Vercel ${lookup}: ${deploymentId} is READY for the configured project and release commit.`,
  );
  return deployment;
}

function usage() {
  return "Usage: node scripts/verify-vercel-deployment.mjs <prepared|production-domain>";
}

const invokedPath = process.argv[1]
  ? pathToFileURL(path.resolve(process.argv[1])).href
  : null;
if (invokedPath === import.meta.url) {
  const mode = process.argv[2];
  if (mode !== "prepared" && mode !== "production-domain") {
    throw new Error(usage());
  }
  await verifyVercelDeployment({
    lookup: mode === "production-domain" ? "production-domain" : "deployment",
    deploymentId: process.env.VERCEL_DEPLOYMENT_ID,
    projectId: process.env.VERCEL_PROJECT_ID,
    releaseCommit: process.env.RELEASE_COMMIT,
    accessToken: process.env.VERCEL_ACCESS_TOKEN,
    teamId: process.env.VERCEL_TEAM_ID,
  });
}
