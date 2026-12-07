import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import { decide, evaluateToolCall } from "../.claude/hooks/ops-guard.mjs";

// docs/AI_OPERATIONS.md promises this team: these checks fail when an agent
// definition, the orchestrator skill, the settings or the doc drift apart.
const AREAS = {
  REL: "ops-release",
  SEC: "ops-security",
  DB: "ops-database",
  LEGAL: "ops-legal",
  MON: "ops-monitoring",
  INFRA: "ops-infra",
  PERF: "ops-performance",
  DOCS: "ops-docs",
  SUP: "ops-support",
  MKT: "ops-marketing",
  MET: "ops-metrics",
  PAY: "ops-payments",
};
const GUARD_COMMAND = "node \"$CLAUDE_PROJECT_DIR/.claude/hooks/ops-guard.mjs\" --profile ops";

/** Reads the subset of YAML frontmatter these files use. */
function parseFrontmatter(text) {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(text);
  assert.ok(match, "missing frontmatter");
  const lines = match[1].split("\n");
  const data = {};
  for (let i = 0; i < lines.length; i++) {
    const field = /^([A-Za-z-]+):\s*(.*)$/.exec(lines[i]);
    if (!field) continue;
    const [, key, value] = field;
    if (value !== "") {
      data[key] = value.replace(/^"(.*)"$/, "$1");
      continue;
    }
    const block = [];
    while (i + 1 < lines.length && /^\s/.test(lines[i + 1])) block.push(lines[++i]);
    data[key] = block;
  }
  return { data, body: text.slice(match[0].length) };
}

const list = (value) => value.split(",").map((item) => item.trim());
const blockItems = (block) => block.map((line) => line.trim().replace(/^- /, ""));

async function definition(path) {
  return parseFrontmatter(await readFile(path, "utf8"));
}

function assertGuardHook(hooks, path) {
  const text = hooks.join("\n");
  assert.match(text, /PreToolUse:/, path);
  assert.match(text, /matcher: "\*"/, `${path} must guard every tool`);
  assert.ok(text.includes(`command: '${GUARD_COMMAND}'`), `${path} must run the guard with the ops profile`);
  assert.match(text, /onFailure: block/, `${path} must fail closed`);
}

test("the team is exactly twelve area auditors and one implementer", async () => {
  const files = (await readdir(".claude/agents"))
    .filter((name) => name.startsWith("ops-") && name.endsWith(".md"))
    .sort();
  assert.deepEqual(files, [...Object.values(AREAS), "ops-implementer"].map((name) => `${name}.md`).sort());
});

test("every ops agent runs on Opus 5.5 at max effort under the shared policy and the guard", async () => {
  for (const name of [...Object.values(AREAS), "ops-implementer"]) {
    const path = `.claude/agents/${name}.md`;
    const { data, body } = await definition(path);
    assert.equal(data.name, name, path);
    assert.equal(data.model, "claude-opus-5-5", path);
    assert.equal(data.effort, "max", path);
    assert.ok(list(data.disallowedTools).includes("Agent"), `${path} must not start other agents`);
    assert.ok(blockItems(data.skills).includes("ops-policy"), `${path} must preload ops-policy`);
    assertGuardHook(data.hooks, path);
    assert.match(data.description, /\/ops-run/, `${path} should say who starts it`);
    assert.match(body, /\.claude\/skills\/ops-policy\/SKILL\.md/, `${path} must point at the policy`);
    assert.ok(Number(data.maxTurns) > 0 && Number(data.maxTurns) <= 80, `${path} needs a turn cap`);
  }
});

test("area auditors are read-only and report under their own code", async () => {
  for (const [code, name] of Object.entries(AREAS)) {
    const path = `.claude/agents/${name}.md`;
    const { data, body } = await definition(path);
    const tools = list(data.tools);
    for (const tool of ["Write", "Edit", "NotebookEdit", "Agent"]) {
      assert.ok(!tools.includes(tool), `${path} must not have ${tool}`);
      assert.ok(list(data.disallowedTools).includes(tool), `${path} must disallow ${tool}`);
    }
    assert.ok(tools.includes("Read") && tools.includes("Bash"), path);
    assert.equal(data.isolation, undefined, `${path} works in the shared checkout`);
    assert.match(body, new RegExp(`area code ${code}\\.`), path);
  }
});

test("the implementer edits only inside its own worktree", async () => {
  const { data } = await definition(".claude/agents/ops-implementer.md");
  assert.equal(data.isolation, "worktree");
  assert.ok(list(data.tools).includes("Edit"));
  assert.ok(!list(data.tools).includes("Agent"));
});

test("the orchestrator skill runs on the owner's request, pinned to Fable at max effort and guarded", async () => {
  const { data, body } = await definition(".claude/skills/ops-run/SKILL.md");
  assert.equal(data.name, "ops-run");
  // Claude must be able to invoke it: a cloud session's first message cannot
  // start with a slash, and only an invoked skill registers its guard hook.
  assert.equal(data["disable-model-invocation"], undefined);
  assert.match(data.description, /Use only when the owner explicitly asks/);
  assert.equal(data.model, "claude-fable-5-2");
  assert.equal(data.effort, "max");
  assertGuardHook(data.hooks, "ops-run");
  for (const [code, name] of Object.entries(AREAS)) {
    assert.match(body, new RegExp(`\\| ${code} \\| ${name} \\|`), `ops-run area table lacks ${code}`);
  }
  assert.match(body, /_Generated by \[Claude Code\]\(https:\/\/claude\.ai\/code\)_/);
  assert.match(body, /-F draft=true/);
  assert.doesNotMatch(
    body,
    /gh pr merge|gh workflow run|pulls\/\S*\/merge|workflows\/\S*\/dispatches/,
    "the playbook never merges or dispatches",
  );
});

test("the policy skill is preloaded, not a slash command", async () => {
  const { data, body } = await definition(".claude/skills/ops-policy/SKILL.md");
  assert.equal(data.name, "ops-policy");
  assert.equal(data["user-invocable"], "false");
  assert.equal(data["disable-model-invocation"], undefined, "disabling model invocation could block preloading");
  for (const heading of ["#### 발견", "#### 운영자에게 묻는 것", "#### 확인하지 못한 것", "#### 가드에 막힌 작업"]) {
    assert.ok(body.includes(heading), `report format lacks ${heading}`);
  }
});

test("settings register the guard for every session and fail closed", async () => {
  const settings = JSON.parse(await readFile(".claude/settings.json", "utf8"));
  const entry = settings.hooks.PreToolUse.find((item) => item.hooks.some((h) => h.command.includes("ops-guard.mjs")));
  assert.ok(entry, "the guard hook is registered");
  for (const tool of ["Bash", "Write", "Edit", "MultiEdit", "NotebookEdit"]) {
    assert.ok(entry.matcher.split("|").includes(tool), `matcher covers ${tool}`);
  }
  const hook = entry.hooks.find((h) => h.command.includes("ops-guard.mjs"));
  assert.equal(hook.command, "node \"$CLAUDE_PROJECT_DIR/.claude/hooks/ops-guard.mjs\"");
  assert.equal(hook.onFailure, "block");
  assert.ok(!hook.command.includes("--profile"), "the repo-wide hook picks its profile per call");
});

test("every permissions.deny rule is also denied by the guard", async () => {
  const settings = JSON.parse(await readFile(".claude/settings.json", "utf8"));
  assert.ok(settings.permissions.deny.length > 0);
  for (const rule of settings.permissions.deny) {
    const match = /^Bash\((.+) \*\)$/.exec(rule);
    assert.ok(match, `unexpected rule shape: ${rule}`);
    const hits = evaluateToolCall({ tool_name: "Bash", tool_input: { command: `${match[1]} example` } });
    assert.equal(decide(hits, "repo").decision, "deny", rule);
  }
});

test("the design doc lists the same team", async () => {
  const doc = await readFile("docs/AI_OPERATIONS.md", "utf8");
  for (const [code, name] of Object.entries(AREAS)) {
    assert.match(doc, new RegExp(`\\| ${code} \\| [^|]+ \\| \`${name}\` \\|`), `docs/AI_OPERATIONS.md lacks ${code}`);
  }
  for (const mode of ["baseline", "weekly", "release", "areas", "fix"]) {
    assert.ok(doc.includes(`\`${mode}`), `docs/AI_OPERATIONS.md lacks mode ${mode}`);
  }
});
