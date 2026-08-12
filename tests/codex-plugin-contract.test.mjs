import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const pluginRoot = path.join(projectRoot, "plugins/molip-roadmap");
const skillRoot = path.join(pluginRoot, "skills/plan-roadmap-todos");

function markdownSection(markdown, heading) {
  const marker = `## ${heading}`;
  const start = markdown.indexOf(marker);
  assert.notEqual(start, -1, `Missing Markdown section: ${heading}`);

  const contentStart = start + marker.length;
  const nextHeading = markdown.indexOf("\n## ", contentStart);
  return markdown
    .slice(contentStart, nextHeading === -1 ? undefined : nextHeading)
    .trim();
}

function markdownBullets(markdown) {
  return [...markdown.matchAll(/^\s*-\s+(.+)$/gm)].map((match) => match[1]);
}

function markdownNumberedItems(markdown) {
  return [...markdown.matchAll(/^\s*\d+\.\s+(.+)$/gm)].map(
    (match) => match[1],
  );
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function frontmatterValue(markdown, key) {
  const frontmatter = markdown.match(/^---\n([\s\S]*?)\n---/);
  assert.ok(frontmatter, "SKILL.md must have YAML frontmatter");
  const match = frontmatter[1].match(new RegExp(`^${key}:\\s*(.+)$`, "m"));
  assert.ok(match, `Missing SKILL.md frontmatter field: ${key}`);
  return match[1].trim();
}

function sourceConstant(source, name) {
  const match = source.match(
    new RegExp(`const\\s+${name}\\s*=\\s*["']([^"']+)["']`),
  );
  assert.ok(match, `Missing source constant: ${name}`);
  return match[1];
}

test("Codex plugin identity and legal URLs stay synchronized", async () => {
  const [manifestSource, listing, skill, agentConfig, legalSource] =
    await Promise.all([
      readFile(path.join(pluginRoot, ".codex-plugin/plugin.json"), "utf8"),
      readFile(
        path.join(projectRoot, "plugin-submission/molip-roadmap/listing.md"),
        "utf8",
      ),
      readFile(path.join(skillRoot, "SKILL.md"), "utf8"),
      readFile(path.join(skillRoot, "agents/openai.yaml"), "utf8"),
      readFile(path.join(projectRoot, "src/LegalPage.tsx"), "utf8"),
    ]);
  const manifest = JSON.parse(manifestSource);

  const pluginName = markdownSection(listing, "Plugin name");
  const packageVersion = markdownSection(listing, "Package version");
  const publisher = markdownSection(listing, "Publisher");
  const category = markdownSection(listing, "Category");
  const publicUrls = markdownSection(listing, "Public URLs");
  const legalOperator = sourceConstant(legalSource, "operatorName");
  const legalDomain = sourceConstant(legalSource, "serviceDomain");
  const agentDisplayName = agentConfig.match(
    /^\s*display_name:\s*["']([^"']+)["']/m,
  );

  assert.equal(path.basename(pluginRoot), manifest.name);
  assert.equal(path.basename(skillRoot), frontmatterValue(skill, "name"));
  assert.equal(pluginName, manifest.interface.displayName);
  assert.equal(packageVersion, manifest.version);
  assert.equal(category, manifest.interface.category);
  assert.ok(agentDisplayName, "Missing agents/openai.yaml display_name");
  assert.equal(agentDisplayName[1], manifest.interface.displayName);
  assert.match(agentConfig, /default_prompt:.*\$plan-roadmap-todos/i);

  assert.equal(manifest.author.name, manifest.interface.developerName);
  assert.equal(manifest.author.name, legalOperator);
  assert.match(publisher, new RegExp(`^${legalOperator}(?:\\s|—|$)`));

  assert.equal(manifest.author.url, legalDomain);
  assert.equal(manifest.homepage, legalDomain);
  assert.equal(manifest.interface.websiteURL, legalDomain);
  assert.equal(manifest.interface.privacyPolicyURL, `${legalDomain}/privacy`);
  assert.equal(manifest.interface.termsOfServiceURL, `${legalDomain}/terms`);
  const escapedDomain = escapeRegExp(legalDomain);
  assert.match(publicUrls, new RegExp(`Website:\\s*${escapedDomain}`));
  assert.match(publicUrls, new RegExp(`Support:\\s*${escapedDomain}/support`));
  assert.match(
    publicUrls,
    new RegExp(`Privacy policy:\\s*${escapedDomain}/privacy`),
  );
  assert.match(
    publicUrls,
    new RegExp(`Terms of service:\\s*${escapedDomain}/terms`),
  );
  for (const route of ["privacy", "terms", "support"]) {
    assert.match(legalSource, new RegExp(`href=[{]?["]/${route}["]`));
  }
});

test("Codex manifest and listing publish the same skills-only capability", async () => {
  const [manifestSource, listing, pluginEntries] = await Promise.all([
    readFile(path.join(pluginRoot, ".codex-plugin/plugin.json"), "utf8"),
    readFile(
      path.join(projectRoot, "plugin-submission/molip-roadmap/listing.md"),
      "utf8",
    ),
    readdir(pluginRoot),
  ]);
  const manifest = JSON.parse(manifestSource);

  assert.equal(
    markdownSection(listing, "Short description"),
    manifest.interface.shortDescription,
  );
  assert.equal(
    markdownSection(listing, "Long description"),
    manifest.interface.longDescription,
  );
  assert.deepEqual(
    markdownBullets(markdownSection(listing, "Capabilities")).slice(
      0,
      manifest.interface.capabilities.length,
    ),
    manifest.interface.capabilities,
  );
  assert.deepEqual(
    markdownNumberedItems(markdownSection(listing, "Starter prompts")),
    manifest.interface.defaultPrompt,
  );

  assert.equal(manifest.skills, "./skills/");
  assert.equal(manifest.apps, undefined);
  assert.equal(manifest.mcpServers, undefined);
  assert.ok(!pluginEntries.includes(".app.json"));
  assert.ok(!pluginEntries.includes(".mcp.json"));

  const capabilities = markdownSection(listing, "Capabilities");
  const releaseNotes = markdownSection(listing, "Release notes");
  const dataHandling = markdownSection(listing, "Data handling statement");
  const reviewSetup = markdownSection(listing, "Review setup");
  const publicClaims = [
    manifest.interface.longDescription,
    capabilities,
    releaseNotes,
    dataHandling,
    reviewSetup,
  ].join("\n");

  assert.match(manifest.interface.longDescription, /skills-only plugin/i);
  assert.match(
    manifest.interface.longDescription,
    /does not connect to external services, require authentication, or use publisher-side storage/i,
  );
  assert.match(
    capabilities,
    /No publisher-operated storage; Molip does not receive or store Codex plugin\s+inputs or outputs/i,
  );
  assert.doesNotMatch(listing, /\bNo persistent storage\b/i);
  assert.match(
    dataHandling,
    /does not operate an MCP server or transmit prompts or generated plans to Molip/i,
  );
  assert.match(dataHandling, /does not retain plugin inputs or outputs/i);
  assert.match(reviewSetup, /Authentication:\s*none/i);
  assert.match(reviewSetup, /External network or private workspace access:\s*none/i);

  assert.doesNotMatch(publicClaims, /\bOAuth\b/i);
  assert.doesNotMatch(
    publicClaims,
    /\b(?:auto(?:matic(?:ally)?)?[- ]?(?:sav(?:e|es|ed|ing)|sync(?:s|ed|ing)?)|background[- ](?:sav(?:e|es|ed|ing)|sync(?:s|ed|ing)?))\b/i,
  );
  assert.doesNotMatch(
    publicClaims,
    /\b(?:saves?|writes?|syncs?)\s+(?:plans?|roadmaps?|tasks?|Todos?)\s+(?:to|with|into)\s+Molip\b/i,
  );
});

test("Codex planning contract enforces capacity and sensitive-data boundaries", async () => {
  const [manifestSource, listing, skill, testCases, legalSource] =
    await Promise.all([
      readFile(path.join(pluginRoot, ".codex-plugin/plugin.json"), "utf8"),
      readFile(
        path.join(projectRoot, "plugin-submission/molip-roadmap/listing.md"),
        "utf8",
      ),
      readFile(path.join(skillRoot, "SKILL.md"), "utf8"),
      readFile(
        path.join(projectRoot, "plugin-submission/molip-roadmap/test-cases.md"),
        "utf8",
      ),
      readFile(path.join(projectRoot, "src/LegalPage.tsx"), "utf8"),
    ]);
  const manifest = JSON.parse(manifestSource);
  const sharedDescription = markdownSection(listing, "Long description");

  assert.equal(sharedDescription, manifest.interface.longDescription);
  assert.match(sharedDescription, /capacity-first planning method/i);
  assert.match(sharedDescription, /reserves buffer for rework/i);
  assert.match(
    skill,
    /When the user supplies numeric availability, show gross capacity, reserve 15[–-]20% for review and rework, state the net schedulable capacity, and keep scheduled estimates at or below that net amount/i,
  );
  assert.match(
    skill,
    /Reserve roughly 15[–-]20% of the available time for review, rework, and unexpected delays/i,
  );
  assert.match(
    skill,
    /scheduled work fits the stated capacity after the buffer/i,
  );
  assert.match(testCases, /reserves? roughly 15[–-]20% for buffer/i);

  assert.match(
    skill,
    /Do not request or introduce credentials, account IDs, personal identifiers, or private data just to create a plan/i,
  );
  assert.match(
    skill,
    /output exists only in the conversation[\s\S]*Never imply that saving, scheduling, monitoring, or notification succeeded/i,
  );
  assert.match(
    testCases,
    /requests or invents unnecessary names, email addresses, account IDs, credentials, MFA codes, or other private data/i,
  );
  assert.match(
    testCases,
    /cannot persist tasks or send reminders[\s\S]*without asking for credentials/i,
  );
  assert.match(
    markdownSection(listing, "Data handling statement"),
    /uses only text or resources explicitly supplied for the requested planning task/i,
  );
  assert.match(
    legalSource,
    /비밀번호, 일회용 인증 코드, API 키, 결제 정보, 신분증 번호 또는 전체 ChatGPT 대화 내용을 보내지 마세요/,
  );
});
