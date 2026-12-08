import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import { createServer } from "vite";

// Copies of supabase/functions/_shared/data-contract.ts that cannot import it,
// the GPT Action schema and the SQL migrations, must state the same numbers.
// The MCP tool description is checked in supabase/functions/api/mcp_test.ts.

const root = new URL("../", import.meta.url);
let vite, contract;
test.before(async () => {
  vite = await createServer({ appType: "custom", logLevel: "silent", server: { middlewareMode: true } });
  contract = await vite.ssrLoadModule("/supabase/functions/_shared/data-contract.ts");
});
test.after(async () => { await vite.close(); });

test("the contract module stays loadable by Deno, Vite and Node", async () => {
  const source = await readFile(new URL("supabase/functions/_shared/data-contract.ts", root), "utf8");
  // No imports, runtime globals or non-erasable TypeScript syntax.
  assert.doesNotMatch(
    source,
    /^\s*import\b|\bfrom\s*["']|\bimport\s*[(.]|\bDeno\.|\bprocess\.|\benum\s+\w+\s*\{|\bnamespace\s+\w+/m,
  );
});

test("the contract values are frozen, so no importer can widen them", () => {
  // The Edge Function checks input against these very objects.
  const values = Object.entries(contract).filter(([, value]) => typeof value === "object");
  assert.deepEqual(values.map(([name]) => name).sort(), [
    "IMPORT_LIMITS",
    "TASK_DURATION_MINUTES",
    "TASK_ESTIMATE_MINUTES",
    "TASK_PRIORITY",
    "TASK_WRITE_FIELDS",
    "TEXT_LIMITS",
  ]);
  for (const [name, value] of values) assert.ok(Object.isFrozen(value), `${name} is not frozen`);
});

test("the GPT Action schema states the contract limits", async () => {
  const { IMPORT_LIMITS: L, TASK_ESTIMATE_MINUTES: E, TASK_PRIORITY: P } = contract;
  const { schemas } = JSON.parse(
    await readFile(new URL("gpt-store/molip-roadmap/openapi.json", root), "utf8"),
  ).components;
  const { stages } = schemas.SaveRoadmapRequest.properties;
  const stage = schemas.StageInput.properties;
  const task = schemas.TaskInput.properties;
  const receipt = schemas.CreatedReceipt.properties;
  const range = (value) => [value.minimum, value.maximum];
  assert.deepEqual({
    projectName: schemas.ProjectInput.properties.name.maxLength,
    stages: [stages.minItems, stages.maxItems],
    stageTitle: stage.title.maxLength,
    stageDescription: stage.description.maxLength,
    tasksPerStage: [stage.tasks.minItems, stage.tasks.maxItems],
    taskTitle: task.title.maxLength,
    taskNotes: task.notes.maxLength,
    estimate: range(task.estimate_minutes),
    priority: range(task.priority),
    receipt: [range(receipt.stages), range(receipt.tasks)],
  }, {
    projectName: L.projectName,
    stages: [1, L.stages],
    stageTitle: L.stageTitle,
    stageDescription: L.stageDescription,
    tasksPerStage: [1, L.tasksPerStage],
    taskTitle: L.taskTitle,
    taskNotes: L.taskNotes,
    estimate: [E.min, E.max],
    priority: [P.min, P.max],
    receipt: [[1, L.stages], [1, L.tasks]],
  });
  assert.match(stages.description, new RegExp(`no more than ${L.tasks} tasks across all stages`));
});

test("the GPT instructions state the contract limits", async () => {
  const { IMPORT_LIMITS: L } = contract;
  const instructions = await readFile(new URL("gpt-store/molip-roadmap/GPT_INSTRUCTIONS.md", root), "utf8");
  // The GPT's own copy of the import limits, as prose with thousands separators.
  const sentence = /API limits: ([^.]*)\./.exec(instructions.replace(/\s+/g, " "))?.[1];
  assert.ok(sentence, "GPT_INSTRUCTIONS.md has no API limits sentence");
  const n = (value) => value.toLocaleString("en-US");
  for (const clause of [
    `project name 1–${n(L.projectName)} characters`,
    `1–${n(L.stages)} stages`,
    `stage title 1–${n(L.stageTitle)}`,
    `description at most ${n(L.stageDescription)}`,
    `1–${n(L.tasksPerStage)} tasks per stage and ${n(L.tasks)} total`,
    `task title 1–${n(L.taskTitle)}`,
    `notes at most ${n(L.taskNotes)}`,
  ]) {
    // No digit may extend a number at either end of the clause.
    assert.match(sentence, new RegExp(`(?<![\\d,])${clause}(?![\\d,]*\\d)`), `"${clause}" not in: ${sentence}`);
  }
});

// Replays the migrations in file-name order, as the database applies them, and
// keeps the latest body of each function and the latest named check
// constraint. A rename moves a body to its new name: the 20260730010000
// wrappers call the implementations they replaced under such names.
async function latestSql() {
  const directory = new URL("supabase/migrations/", root);
  const files = (await readdir(directory)).filter((name) => name.endsWith(".sql")).sort();
  const functions = new Map();
  const constraints = new Map();
  const statement = new RegExp([
    /\bcreate\s+(?:or\s+replace\s+)?function\s+(?:\w+\.)?(\w+)\s*\(/,
    /\balter\s+function\s+(?:\w+\.)?(\w+)\s*\([^)]*\)\s*rename\s+to\s+(\w+)/,
    /\bdrop\s+function\s+(?:if\s+exists\s+)?(?:\w+\.)?(\w+)/,
    /\bconstraint\s+(\w+)\s+check\s*\(/,
    /\bdrop\s+constraint\s+(?:if\s+exists\s+)?(\w+)/,
  ].map((part) => part.source).join("|"), "gi");
  for (const file of files) {
    const sql = (await readFile(new URL(file, directory), "utf8")).replace(/--[^\n]*/g, "");
    statement.lastIndex = 0;
    for (let match; (match = statement.exec(sql));) {
      const [, created, renamed, renamedTo, dropped, constraint, droppedConstraint] =
        match.map((name) => name?.toLowerCase());
      if (created) {
        // Skip the body so statements quoted inside it are not replayed. Only
        // dollar-quoted bodies are understood; any other form (`as '...'`,
        // `begin atomic`) must stop the test, or the next function's body
        // would be read as this one's.
        const quote = /\bas\s+(\$\w*\$)/gi;
        quote.lastIndex = statement.lastIndex;
        const opening = quote.exec(sql);
        const next = sql.slice(statement.lastIndex).search(/\bcreate\s+(?:or\s+replace\s+)?function\b/i);
        assert.ok(
          opening && (next === -1 || opening.index < statement.lastIndex + next),
          `${file}: ${created} has no dollar-quoted body`,
        );
        const end = sql.indexOf(opening[1], quote.lastIndex);
        assert.ok(end !== -1, `${file}: ${created} has an unterminated body`);
        functions.set(created, sql.slice(quote.lastIndex, end));
        statement.lastIndex = end + opening[1].length;
      } else if (renamed) {
        if (functions.has(renamed)) functions.set(renamedTo, functions.get(renamed));
        functions.delete(renamed);
      } else if (dropped) {
        functions.delete(dropped);
      } else if (constraint) {
        let depth = 1, at = statement.lastIndex;
        for (; depth && at < sql.length; at += 1) depth += { "(": 1, ")": -1 }[sql[at]] ?? 0;
        constraints.set(constraint, sql.slice(statement.lastIndex, at - 1));
      } else {
        constraints.delete(droppedConstraint);
      }
    }
  }
  return { functions, constraints };
}

// An entry point runs its own body and every public function it calls.
function reachable(functions, name, seen = new Set()) {
  assert.ok(functions.has(name), `no definition of ${name}`);
  seen.add(name);
  for (const [, callee] of functions.get(name).matchAll(/\bpublic\.(\w+)\s*\(/gi)) {
    const key = callee.toLowerCase();
    if (functions.has(key) && !seen.has(key)) reachable(functions, key, seen);
  }
  return seen;
}

// `if <condition> then raise exception using ..., message = 'MOLIP_VALIDATION: ...'`
const RAISE =
  /\bif\s+((?:(?!\bthen\b)[\s\S])+?)\s+then\s+raise\s+exception\s+using\s+errcode\s*=\s*'\w+'\s*,\s*message\s*=\s*'MOLIP_VALIDATION: ([^']*)'/gi;
// The numbers a SQL check compares with: `between a and b`, `> n`, `<= n`.
const bounds = (sql) =>
  [...sql.matchAll(/\bbetween\s+(\d+)\s+and\s+(\d+)|[<>]=?\s*(\d+)/gi)]
    .flatMap((match) => match.slice(1).filter(Boolean).map(Number));

test("the latest SQL definitions check the contract limits", async () => {
  const {
    TEXT_LIMITS: T,
    IMPORT_LIMITS: L,
    TASK_ESTIMATE_MINUTES: E,
    TASK_PRIORITY: P,
    TASK_DURATION_MINUTES: D,
  } = contract;
  const { functions, constraints } = await latestSql();
  const imports = ["api_import_gpt_roadmap", "api_import_browser_roadmap"];
  const projects = ["api_create_project", "api_update_project"];
  const stages = ["api_create_roadmap_stage", "api_update_roadmap_stage"];
  const tasks = ["api_create_task", "api_update_task"];
  const checks = [
    [imports, "project name must be between", [1, L.projectName]],
    [imports, "stages must contain", [1, L.stages]],
    [imports, "stage title must be between", [1, L.stageTitle]],
    [imports, "stage description must be a string of at most", [L.stageDescription]],
    [imports, "each stage must contain", [1, L.tasksPerStage]],
    [imports, "roadmap must contain at most", [L.tasks]],
    [imports, "task title must be between", [1, L.taskTitle]],
    [imports, "task notes must be a string of at most", [L.taskNotes]],
    [imports, "estimate_minutes must be an integer between", [E.min, E.max]],
    [imports, "priority must be an integer between", [P.min, P.max]],
    [projects, "project name must be between", [1, T.projectName]],
    [stages, "title must be between", [1, T.stageTitle]],
    [stages, "description is too long", [T.stageDescription]],
    [tasks, "title must be between", [1, T.taskTitle]],
    [tasks, "notes must be at most", [T.taskNotes]],
    [tasks, "estimate_minutes must be between", [E.min, E.max]],
    [tasks, "priority must be between", [P.min, P.max]],
    [tasks, "duration_minutes must be between", [D.min, D.max]],
    // The trigger that derives every stored schedule.
    [["_molip_derive_task_schedule"], "task duration must be between", [D.min, D.max]],
  ];
  const raises = new Map();
  for (const [entries, message, expected] of checks) {
    for (const entry of entries) {
      let found = 0;
      for (const name of reachable(functions, entry)) {
        if (!raises.has(name)) raises.set(name, [...functions.get(name).matchAll(RAISE)]);
        for (const [, condition, text] of raises.get(name)) {
          if (!text.startsWith(message)) continue;
          found += 1;
          assert.deepEqual(bounds(condition), expected, `${name}: if ${condition}`);
          const stated = (text.match(/\d+/g) ?? []).map(Number);
          if (stated.length) assert.deepEqual(stated, expected, `${name}: ${text}`);
        }
      }
      assert.ok(found, `${entry} no longer raises "${message}"`);
    }
  }
  for (const [name, expected] of [
    ["projects_name_length", [1, T.projectName]],
    ["roadmap_stages_title_length", [1, T.stageTitle]],
    ["roadmap_stages_description_length", [T.stageDescription]],
    ["tasks_title_length", [1, T.taskTitle]],
    ["tasks_notes_length", [T.taskNotes]],
    ["tasks_estimate_range", [E.min, E.max]],
    ["tasks_priority_range", [P.min, P.max]],
  ]) {
    assert.ok(constraints.has(name), `no check constraint ${name}`);
    assert.deepEqual(bounds(constraints.get(name)), expected, `${name}: ${constraints.get(name)}`);
  }
});

test("the web's schedule limits stay inside the stored duration contract", async () => {
  // schedule.js keeps its own numbers: tests/schedule.test.mjs loads it
  // without Vite, so it cannot import the TypeScript contract.
  const schedule = await vite.ssrLoadModule("/src/schedule.js");
  const { TASK_DURATION_MINUTES: D } = contract;
  assert.equal(schedule.MAX_SCHEDULE_DURATION_MINUTES, D.max);
  // A newly entered time may be held to a longer minimum, never a shorter one.
  assert.ok(schedule.MIN_SCHEDULE_INPUT_MINUTES >= D.min);
});

test("the focus timer's extension limits equal the contract", async () => {
  // focus.js keeps its own numbers for the same reason: tests/focus.test.mjs
  // loads it without Vite. budgetExtensionPatch stops at them, so a larger
  // value would send a write the server refuses, a smaller one would refuse
  // an extension the server accepts.
  const focus = await vite.ssrLoadModule("/src/focus.js");
  const { TASK_DURATION_MINUTES: D, TASK_ESTIMATE_MINUTES: E } = contract;
  assert.equal(focus.MAX_RANGE_MINUTES, D.max);
  assert.equal(focus.MAX_ESTIMATE_MINUTES, E.max);
});
