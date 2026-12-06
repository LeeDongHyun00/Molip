import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const container = process.env.MOLIP_TEST_DB_CONTAINER;
const base = new URL(process.env.MOLIP_TEST_API_URL ?? "http://127.0.0.1:54321/functions/v1/api/api/v1/");
assert.match(container ?? "", /^supabase_db_[A-Za-z0-9_.-]+$/);
assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(base.hostname));
assert.equal(base.protocol, "http:");
const resource = "https://www.molip.app/mcp";
const tag = randomUUID();
const clients = [`mcp-${tag}`, `gpt-${tag}`];
const users = [randomUUID(), randomUUID(), randomUUID()];
const tokens = users.map(() => `molip_at_${randomUUID()}${tag}`);
const gptToken = `molip_at_${randomUUID()}${tag}`;
const secret = `local-only-${tag}`;
const callback = "https://example.com/mcp-test-callback";
const q = (value) => `'${String(value).replaceAll("'", "''")}'`;
function sql(source) {
  try {
    return execFileSync("docker", ["exec", "-i", container, "psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "postgres"], { input: source, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }).trim();
  } catch { throw new Error("Isolated MCP fixture SQL failed"); }
}
const roadmap = () => ({ request_id: randomUUID(), project: { name: "MCP isolated QA" }, stages: [{ title: "Build", tasks: [{ title: "Verify integration", estimate_minutes: 5 }] }] });
const count = () => Number(sql(`select count(*) from public.projects where user_id in (${users.map(q).join(",")})`));
async function raw(path, token, body) {
  return fetch(new URL(path, base), { method: body ? "POST" : "GET", headers: { accept: "application/json, text/event-stream", "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(15000) });
}
async function connect(token) {
  const client = new Client({ name: "molip-e2e", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL("mcp", base), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  return client;
}
const sessions = [];
assert.equal(sql("select count(*) from public.oauth_action_endpoint_clients"), "0", "dedicated empty fixture required");
try {
  for (const [i, client] of clients.entries()) sql(`
    insert into public.oauth_action_clients(client_id,client_secret_hash,client_name,redirect_uri)
    values (${q(client)},public._molip_oauth_hash(${q(i === 0 ? secret : `other-${secret}`)}),'MCP fixture',${q(callback)});
    insert into public.oauth_action_endpoint_clients(endpoint,client_id) values (${q(i === 0 ? "mcp.roadmaps.create" : "gpt.roadmaps.create")},${q(client)});`);
  for (const [i, user] of users.entries()) sql(`
    insert into auth.users(id,email,raw_app_meta_data) values (${q(user)},${q(`${user}@example.invalid`)},'{"provider":"google","providers":["google"]}');
    ${i < 2 ? `insert into public.account_consents(user_id,terms_version,privacy_version,locale,age_confirmed_14_plus,terms_accepted,privacy_acknowledged) values (${q(user)},public._molip_current_legal_version(),public._molip_current_legal_version(),'en',true,true,true);` : ""}
    with g as (insert into public.oauth_action_grants(user_id,client_id) values (${q(user)},${q(clients[0])}) returning grant_id)
    insert into public.oauth_action_access_tokens(token_hash,grant_id,expires_at) select public._molip_oauth_hash(${q(tokens[i])}),grant_id,now()+interval '1 hour' from g;`);
  sql(`with g as (insert into public.oauth_action_grants(user_id,client_id) values (${q(users[0])},${q(clients[1])}) returning grant_id)
    insert into public.oauth_action_access_tokens(token_hash,grant_id,expires_at) select public._molip_oauth_hash(${q(gptToken)}),grant_id,now()+interval '1 hour' from g;`);

  for (const token of [null, "invalid-token", gptToken]) {
    const response = await raw("mcp", token);
    assert.equal(response.status, 401);
    assert.match(response.headers.get("www-authenticate"), /resource_metadata=/);
    await response.text();
  }
  const cross = await raw("gpt/roadmaps", tokens[0], roadmap());
  assert.equal(cross.status, 401); await cross.text();
  console.log("PASS missing/invalid tokens and bidirectional GPT/MCP audience isolation");
  const metadata = await (await raw("mcp/resource-metadata")).json();
  assert.equal(metadata.resource, resource);
  const client = await connect(tokens[0]); sessions.push(client);
  assert.equal((await client.listTools()).tools.length, 2);
  const input = roadmap();
  const preview = await client.callTool({ name: "preview_roadmap", arguments: input });
  assert.equal(preview.structuredContent.saved, false); assert.equal(count(), 0);
  const saved = await client.callTool({ name: "save_roadmap", arguments: input });
  assert.ok(!saved.isError, JSON.stringify(saved));
  const projectId = saved.structuredContent.project.id;
  assert.equal(sql(`select user_id from public.projects where id=${q(projectId)}`), users[0]);
  assert.equal(saved.structuredContent.created.tasks, 1);
  assert.equal(saved.structuredContent.url, `https://www.molip.app/roadmap/${projectId}`);
  const retry = await client.callTool({ name: "save_roadmap", arguments: input });
  assert.equal(retry.structuredContent.project.id, projectId); assert.equal(count(), 1);
  const conflict = await client.callTool({ name: "save_roadmap", arguments: { ...input, project: { name: "Changed" } } });
  assert.equal(conflict.isError, true); assert.equal(count(), 1);
  const other = await connect(tokens[1]); sessions.push(other);
  const otherSaved = await other.callTool({ name: "save_roadmap", arguments: input });
  assert.ok(!otherSaved.isError);
  assert.notEqual(otherSaved.structuredContent.project.id, projectId);
  assert.equal(sql(`select user_id from public.projects where id=${q(otherSaved.structuredContent.project.id)}`), users[1]);
  const unconsented = await connect(tokens[2]); sessions.push(unconsented);
  const denied = await unconsented.callTool({ name: "save_roadmap", arguments: roadmap() });
  assert.equal(denied.isError, true); assert.equal(count(), 2);
  const malformed = await client.callTool({ name: "save_roadmap", arguments: { ...roadmap(), stages: [] } });
  assert.equal(malformed.isError, true); assert.equal(count(), 2);
  console.log("PASS SDK initialization, preview, atomic save, replay, conflict, account isolation, consent, validation");

  const verifier = randomUUID().replaceAll("-", "").repeat(2);
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const authFields = { client_id: clients[0], redirect_uri: callback, response_type: "code", state: "mcp-fixture-state", scope: "roadmap.write", resource, code_challenge: challenge, code_challenge_method: "S256", ui_locales: "ko-KR" };
  for (const [fields, status] of [[{ ...authFields, resource: "https://wrong.example" }, 400], [{ ...authFields, code_challenge: "" }, 400], [authFields, 302]]) {
    const response = await fetch(new URL(`mcp/oauth/authorize?${new URLSearchParams(fields)}`, base), { redirect: "manual" });
    assert.equal(response.status, status); await response.text();
  }
  assert.throws(() => sql(`insert into public.oauth_action_authorizations(client_id,redirect_uri,state,scope) values (${q(clients[0])},${q(callback)},'test-state','roadmap.write')`));
  const code = `molip_code_${randomUUID()}${tag}`;
  sql(`insert into public.oauth_action_authorizations(client_id,redirect_uri,state,scope,code_challenge,code_challenge_method,user_id,status,authorization_code_hash,decided_at,code_expires_at)
    values (${q(clients[0])},${q(callback)},'mcp-state','roadmap.write',${q(challenge)},'S256',${q(users[0])},'approved',public._molip_oauth_hash(${q(code)}),now(),now()+interval '5 minutes');`);
  async function exchange(fields, expected, path = "mcp/oauth/token") {
    const response = await fetch(new URL(path, base), { method: "POST", headers: { authorization: `Basic ${Buffer.from(`${clients[0]}:${secret}`).toString("base64")}` }, body: new URLSearchParams(fields) });
    assert.equal(response.status, expected, path);
    return response.json();
  }
  const fields = { grant_type: "authorization_code", code, redirect_uri: callback, code_verifier: verifier };
  await exchange(fields, 400);
  await exchange(fields, 401, "oauth/token");
  await exchange({ ...fields, resource, code_verifier: "z".repeat(64) }, 400);
  const issued = await exchange({ ...fields, resource }, 200);
  await exchange({ ...fields, resource }, 400);
  const rotated = await exchange({ grant_type: "refresh_token", refresh_token: issued.refresh_token, resource }, 200);
  assert.notEqual(rotated.refresh_token, issued.refresh_token);
  await exchange({ grant_type: "refresh_token", refresh_token: issued.refresh_token, resource }, 400);
  const revoked = await raw("mcp", rotated.access_token); assert.equal(revoked.status, 401); await revoked.text();
  sql(`update public.oauth_action_access_tokens set expires_at=now()-interval '1 second' where token_hash=public._molip_oauth_hash(${q(tokens[1])})`);
  const expired = await raw("mcp", tokens[1]); assert.equal(expired.status, 401); await expired.text();
  console.log("PASS PKCE database guard, exact resource, legacy token boundary, code replay, refresh rotation/replay, expiry");
} finally {
  await Promise.allSettled(sessions.map((client) => client.close()));
  sql(`delete from public.oauth_action_endpoint_clients where client_id in (${clients.map(q).join(",")});
    delete from auth.users where id in (${users.map(q).join(",")});
    delete from public.oauth_action_clients where client_id in (${clients.map(q).join(",")});`);
}
