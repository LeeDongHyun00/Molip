import assert from "node:assert/strict";
import test from "node:test";

import { createServer } from "vite";

const HANGUL = /[ᄀ-ᇿ㄰-㆏가-힣]/;

let vite;
let messages;
let runtime;
let localize;
let shownIn;
let routeMessages;
let plan;
let goal;
let compose;
let contract;

test.before(async () => {
  vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });
  ({ messages } = await vite.ssrLoadModule("/src/locales/index.ts"));
  runtime = await vite.ssrLoadModule("/src/i18nRuntime.js");
  ({ localizeImportMessage: localize } = await vite.ssrLoadModule(
    "/src/plan-import/messages.ts",
  ));
  // The route's own catalog, as ImportPage hands it over in the browser.
  const { planImportMessages } = await vite.ssrLoadModule(
    "/src/locales/planImport.ts",
  );
  const route = await vite.ssrLoadModule("/src/plan-import/i18n.ts");
  route.registerImportMessages(planImportMessages);
  shownIn = route.translate;
  routeMessages = planImportMessages;
  plan = await vite.ssrLoadModule("/src/plan-import/plan.ts");
  goal = await vite.ssrLoadModule("/src/plan-import/goal.ts");
  compose = await vite.ssrLoadModule("/src/plan-import/compose.ts");
  contract = await vite.ssrLoadModule("/supabase/functions/_shared/data-contract.ts");
});

test.after(async () => {
  runtime.configureI18nRuntime(messages, "ko");
  await vite.close();
});

function failure(run) {
  try {
    run();
  } catch (error) {
    return error.message;
  }
  throw new Error("expected an error");
}

/**
 * Sentences that plan.ts, goal.ts and the shared intake rules put on /import
 * while those modules keep their Korean text: errors, review warnings, chip
 * presets, the outcome placeholder and the prompt the paste path copies.
 */
function shownSentences() {
  const stages = [{ title: "Prepare", tasks: [{ title: "Check" }] }];
  const valid = () => ({ project: { name: "Launch" }, stages });
  const withStage = (stage) => ({ ...valid(), stages: [{ title: "S", tasks: [{ title: "T" }], ...stage }] });
  const brief = { outcome: "Walk every morning", horizon: "4주 동안", minutes: "30" };
  return [
    failure(() => plan.parsePlan("  ")),
    failure(() => plan.parsePlan("x".repeat(48_001))),
    failure(() => plan.parsePlan("{")),
    failure(() => plan.parsePlan("# One\n- a\n# Two\n- b")),
    failure(() => plan.parsePlan("# Plan\n- Task\nA loose sentence")),
    failure(() => plan.parseAiPlan("Output only the outline")),
    failure(() => plan.validatePlan([])),
    failure(() => plan.validatePlan({ ...valid(), owner: "someone" })),
    failure(() => plan.validatePlan({ project: { name: "Launch", color: "red" }, stages })),
    failure(() => plan.validatePlan({ ...valid(), stages: [] })),
    failure(() => plan.validatePlan(withStage({ tasks: [] }))),
    failure(() => plan.validatePlan(withStage({ start_date: "2026-02-03", target_date: "2026-02-01" }))),
    failure(() => plan.validatePlan(withStage({
      start_date: "2026-02-01",
      target_date: "2026-02-03",
      tasks: [{ title: "T", scheduled_date: "2026-02-04" }],
    }))),
    failure(() => plan.validatePlan(withStage({ tasks: [{ title: "T", scheduled_date: "02/04" }] }))),
    failure(() => plan.validatePlan(withStage({ tasks: [{ title: "T", scheduled_date: "2026-02-30" }] }))),
    failure(() => plan.validatePlan({
      ...valid(),
      stages: Array.from({ length: 5 }, () => ({
        title: "S",
        tasks: Array.from({ length: 21 }, () => ({ title: "T" })),
      })),
    })),
    failure(() => plan.validatePlan({
      ...valid(),
      stages: Array.from({ length: 4 }, () => ({
        title: "S",
        tasks: Array.from({ length: 25 }, () => ({ title: "T", notes: "x".repeat(500) })),
      })),
    })),
    failure(() => plan.validatePlan({ project: { name: " " }, stages })),
    failure(() => plan.validatePlan(withStage({ title: "" }))),
    failure(() => plan.validatePlan(withStage({ description: "x".repeat(1001) }))),
    failure(() => plan.validatePlan(withStage({ tasks: [{ title: "" }] }))),
    failure(() => plan.validatePlan(withStage({ tasks: [{ title: "T", notes: "x".repeat(5001) }] }))),
    failure(() => plan.validatePlan(withStage({ tasks: [{ title: "T", estimate_minutes: 10_081 }] }))),
    failure(() => plan.validatePlan(withStage({ tasks: [{ title: "T", priority: 5 }] }))),
    failure(() => goal.validateBrief("x".repeat(121), brief)),
    failure(() => goal.validateBrief("Walk", { ...brief, outcome: "short" })),
    failure(() => goal.validateBrief("Walk", { ...brief, horizon: "" })),
    failure(() => goal.validateBrief("Walk", { ...brief, minutes: "" })),
    failure(() => goal.parseActionChoice("1,2")),
    failure(() => goal.parseActionChoice("1,2,3,4,5,6")),
    failure(() => goal.parseActionPair("1", 0)),
    failure(() => goal.parseActionPair("1,4", 0)),
    failure(() => compose.serverGoalRequest({
      goal: "x".repeat(2400),
      outcome: "",
      minutes: "",
      horizon: "4주 동안",
      availability: "",
    })),
    ...plan.parsePlan("# Plan\n## Stage\n- Task\n  detail").warnings,
    ...plan.parseAiPlan("Here you go\n# Plan\n### Stage\n- Task").warnings,
    ...plan.sourceWarnings("Run 5 km by 2026-03-01", plan.validatePlan(valid())),
    ...goal.goalWarnings(brief),
    ...goal.goalWarnings({ ...brief, minutes: "미정" }),
    goal.goalExamples("Walk")[0],
    ...Object.values(compose.INTAKE_QUESTIONS)
      .flatMap((question) => [question.prompt, ...question.options]),
    plan.PLAN_PROMPT,
  ];
}

test("sentences from the Korean-only plan modules reach /import translated", () => {
  const sentences = shownSentences();
  assert.equal(sentences.filter((sentence) => HANGUL.test(sentence)).length, sentences.length);
  for (const locale of ["en", "ja", "zh-CN"]) {
    runtime.configureI18nRuntime(messages, locale);
    for (const sentence of sentences) {
      const shown = localize(sentence, shownIn);
      // Only the values a person typed may stay as they were; these are English.
      assert.doesNotMatch(shown, HANGUL, `${locale}: ${sentence} -> ${shown}`);
    }
  }
  runtime.configureI18nRuntime(messages, "ko");
  for (const sentence of sentences) {
    assert.equal(localize(sentence, shownIn), sentence);
  }
});

test("the import limit sentences state the contract's numbers in every language", () => {
  // plan.ts builds these Korean sentences from the contract, and they are the
  // catalog keys, so a limit change that leaves a key or a translation behind
  // fails here instead of showing the old number or untranslated Korean.
  const { IMPORT_LIMITS: L } = contract;
  const tasks = (length) => Array.from({ length }, () => ({ title: "T" }));
  const withStages = (count, perStage) => ({
    project: { name: "Launch" },
    stages: Array.from({ length: count }, () => ({ title: "S", tasks: tasks(perStage) })),
  });
  const sentences = [
    [failure(() => plan.validatePlan(withStages(L.stages + 1, 1))), [L.stages]],
    [failure(() => plan.validatePlan(withStages(1, L.tasksPerStage + 1))), [L.tasksPerStage]],
    [failure(() => plan.validatePlan(withStages(Math.ceil((L.tasks + 1) / L.tasksPerStage), L.tasksPerStage))), [L.tasks]],
    [plan.PLAN_PROMPT, [L.stages, L.tasksPerStage, L.tasks]],
  ];
  // Other numbers, such as the lower bound 1 or the prompt's 0 for an unknown
  // duration, are not limits; the limits must appear once each, in order.
  const limits = (sentence, expected) =>
    (sentence.match(/\d+/g) ?? []).map(Number).filter((number) => expected.includes(number));
  for (const [source, expected] of sentences) {
    assert.deepEqual(limits(source, expected), expected, source);
    for (const locale of ["en", "ja", "zh-CN"]) {
      const translated = routeMessages[locale][source];
      assert.equal(typeof translated, "string", `${locale} has no sentence for: ${source}`);
      assert.deepEqual(limits(translated, expected), expected, `${locale}: ${translated}`);
    }
  }
});

test("values inside translated sentences keep what the person wrote", () => {
  runtime.configureI18nRuntime(messages, "en");
  const [conditions] = goal.goalWarnings({ outcome: "Walk every morning", horizon: "4주 동안", minutes: "30" });
  assert.equal(
    localize(conditions, shownIn),
    "Your conditions: Walk every morning / Period: For 4 weeks / Time per session: 30 min",
  );
  assert.equal(
    localize("이미 번역된 문장이 아닌 서버 문장", shownIn),
    "이미 번역된 문장이 아닌 서버 문장",
  );
  assert.equal(localize("Server message", shownIn), "Server message");
});

test("the translated copy keeps the promises the Korean source makes", () => {
  // A saved plan reaches Molip, so no sentence may promise that the goal or
  // the text stays on the device; the Korean source only says it is not sent
  // to make the draft.
  for (const [key, value] of Object.entries(routeMessages.en)) {
    assert.doesNotMatch(value, /leaves this device/, key);
  }
  assert.match(
    routeMessages
      .en["적은 목표를 미국 Anthropic의 Claude로 보내 초안을 만드는 데 동의해요. 원문은 저장하지 않아요."],
    // The consent sentence must name who does not store the text.
    /Molip does not store the original text\./,
  );
  // 재무 covers finances in general, not only a household budget (家計).
  for (const [key, value] of Object.entries(routeMessages.ja)) {
    assert.doesNotMatch(value, /家計/, key);
  }
});

test("the paste path asks for AI answers without naming another product", async () => {
  runtime.configureI18nRuntime(messages, "ko");
  const React = (await import("react")).default;
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { default: PlanImporter } = await vite.ssrLoadModule("/src/plan-import/PlanImporter.tsx");
  const markup = renderToStaticMarkup(React.createElement(PlanImporter, {
    onSave: async () => ({ url: "#", label: "열기" }),
  }));
  assert.match(markup, /AI 답변, 메모, 체크리스트를 그대로 가져와요/);
  assert.doesNotMatch(markup, /ChatGPT/);
  const stream = await vite.ssrLoadModule("/src/plan-import/gpu-stream.ts");
  const stuck = { [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => {}) }) };
  await assert.rejects(
    stream.collectText(stuck, () => {}, new AbortController().signal, 5),
    (error) => /다른 AI/.test(error.message) && !/ChatGPT/.test(error.message),
  );
});
