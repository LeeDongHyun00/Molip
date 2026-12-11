import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

const baseValue = {
  schedule_input_mode: "end_time",
  duration_minutes: 45,
  end_day_offset: 0,
  reminder_enabled: false,
  reminder_offset_minutes: 15,
  repeat_frequency: "none",
  repeat_interval: 2,
  repeat_end_type: "count",
  repeat_end_date: "2026-09-30",
  repeat_end_count: 8,
};

test("ScheduleOptionsFields exposes accessible API-shaped controls", async (t) => {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });
  t.after(() => vite.close());

  const {
    ScheduleOptionsFields,
    TimeRangeField,
    mergeScheduleOptionsValue,
    repeatEndSelectionPatch,
  } = await vite.ssrLoadModule("/src/ScheduleFields.tsx");
  const { setI18nRuntimeLocale } = await vite.ssrLoadModule(
    "/src/i18nRuntime.js",
  );
  await (await vite.ssrLoadModule("/src/i18n.tsx")).loadTranslations();

  await t.test("patches one option without clearing hidden values", () => {
    const durationMode = mergeScheduleOptionsValue(baseValue, {
      schedule_input_mode: "duration",
    });

    assert.deepEqual(durationMode, {
      ...baseValue,
      schedule_input_mode: "duration",
    });
    assert.equal(durationMode.reminder_offset_minutes, 15);
    assert.equal(durationMode.repeat_end_date, "2026-09-30");
    assert.equal(durationMode.repeat_end_count, 8);
    assert.equal(baseValue.schedule_input_mode, "end_time");
  });

  await t.test("seeds only missing repeat-end values", () => {
    const missingValues = {
      ...baseValue,
      repeat_end_date: null,
      repeat_end_count: null,
    };

    assert.deepEqual(
      repeatEndSelectionPatch(missingValues, "date", "2026-07-27"),
      {
        repeat_end_type: "date",
        repeat_end_date: "2026-08-26",
      },
    );
    assert.deepEqual(
      repeatEndSelectionPatch(missingValues, "count", "2026-07-27"),
      {
        repeat_end_type: "count",
        repeat_end_count: 10,
      },
    );
    assert.deepEqual(
      repeatEndSelectionPatch(baseValue, "date", "2026-07-27"),
      { repeat_end_type: "date" },
    );
    assert.deepEqual(
      mergeScheduleOptionsValue(
        baseValue,
        repeatEndSelectionPatch(baseValue, "never", "2026-07-27"),
      ),
      {
        ...baseValue,
        repeat_end_type: "never",
      },
    );
  });

  await t.test("renders native mode radios and closed disclosures", () => {
    const markup = renderToStaticMarkup(
      React.createElement(ScheduleOptionsFields, {
        idPrefix: "editor-schedule",
        value: baseValue,
        startTime: "09:00",
        endTime: "10:00",
        scheduledDate: "2026-07-27",
        onChange() {},
        endTimeControl: React.createElement(
          "label",
          { htmlFor: "editor-end-time" },
          "종료 시각",
          React.createElement("input", {
            id: "editor-end-time",
            type: "time",
          }),
        ),
      }),
    );

    assert.match(markup, /<legend>시간 입력 방식<\/legend>/);
    assert.match(markup, /schedule-mode-segmented" data-mode="end_time"/);
    assert.match(
      markup,
      /type="radio"[^>]*name="editor-schedule-schedule-input-mode"[^>]*checked=""[^>]*value="end_time"/,
    );
    assert.match(
      markup,
      /type="radio"[^>]*name="editor-schedule-schedule-input-mode"[^>]*value="duration"/,
    );
    assert.doesNotMatch(markup, /value="end-time"/);
    assert.match(markup, /<label for="editor-end-time">종료 시각/);
    assert.match(
      markup,
      /aria-expanded="false" aria-controls="editor-schedule-reminder-panel"/,
    );
    assert.match(
      markup,
      /aria-expanded="false" aria-controls="editor-schedule-recurrence-panel"/,
    );
    assert.match(markup, /schedule-options-touch-target/);
    assert.match(markup, /09:00–10:00 · 1시간/);
  });

  await t.test("localizes visible day-period labels without changing clock values", () => {
    for (const [locale, morning, afternoon] of [
      ["ko", "오전", "오후"],
      ["en", "AM", "PM"],
      ["ja", "午前", "午後"],
      ["zh-CN", "上午", "下午"],
    ]) {
      setI18nRuntimeLocale(locale);
      const markup = renderToStaticMarkup(
        React.createElement(TimeRangeField, {
          idPrefix: `clock-${locale}`,
          startTime: "09:00",
          endTime: "13:30",
          onChange() {},
        }),
      );

      assert.match(markup, new RegExp(`>${morning}<\\/button>`));
      assert.match(markup, new RegExp(`>${afternoon}<\\/button>`));
    }
    setI18nRuntimeLocale("ko");
  });

  await t.test("connects stable errors and expanded option fields", () => {
    const value = {
      ...baseValue,
      schedule_input_mode: "duration",
      reminder_enabled: true,
      repeat_frequency: "monthly",
      repeat_end_type: "date",
    };
    const markup = renderToStaticMarkup(
      React.createElement(ScheduleOptionsFields, {
        idPrefix: "focus-schedule",
        value,
        startTime: "09:00",
        scheduledDate: "2026-07-27",
        onChange() {},
        errors: {
          duration_minutes: "소요 시간을 확인해 주세요.",
          reminder_offset_minutes: "알림 시점을 확인해 주세요.",
          repeat_end_date: "반복 종료 날짜를 확인해 주세요.",
        },
      }),
    );

    assert.match(
      markup,
      /class="schedule-duration-parts" aria-describedby="focus-schedule-duration-help focus-schedule-timing-summary focus-schedule-duration_minutes-error"/,
    );
    assert.match(
      markup,
      /id="focus-schedule-duration-hours"[^>]*aria-invalid="true"/,
    );
    assert.match(
      markup,
      /id="focus-schedule-duration-minutes"[^>]*aria-invalid="true"/,
    );
    assert.match(
      markup,
      /id="focus-schedule-duration-minutes"[^>]*step="1"/,
    );
    assert.match(
      markup,
      /id="focus-schedule-duration_minutes-error" class="schedule-options-error">소요 시간을 확인해 주세요\./,
    );
    assert.match(
      markup,
      /aria-expanded="true" aria-controls="focus-schedule-reminder-panel"/,
    );
    assert.match(
      markup,
      /id="focus-schedule-reminder-offset-minutes"[^>]*aria-invalid="true"/,
    );
    assert.match(
      markup,
      /aria-expanded="true" aria-controls="focus-schedule-recurrence-panel"/,
    );
    assert.match(markup, /<legend>반복 종료<\/legend>/);
    assert.match(
      markup,
      /class="schedule-repeat-end-segmented" data-end-type="date"/,
    );
    for (const [value, label] of [
      ["never", "계속"],
      ["date", "날짜"],
      ["count", "횟수"],
    ]) {
      assert.match(
        markup,
        new RegExp(
          `type="radio"[^>]*name="focus-schedule-repeat-end-type"`
          + `[^>]*value="${value}"[^>]*>[\\s\\S]*?<span>${label}<\\/span>`,
        ),
      );
    }
    assert.match(
      markup,
      /<input type="radio"[^>]*aria-controls="focus-schedule-repeat-end-detail"[^>]*name="focus-schedule-repeat-end-type"[^>]*checked=""[^>]*value="date"/,
    );
    assert.equal(
      markup.match(
        /aria-controls="focus-schedule-repeat-end-detail"/g,
      )?.length,
      1,
      "only the selected repeat-ending option controls the visible detail",
    );
    assert.match(
      markup,
      /id="focus-schedule-repeat-end-detail" class="schedule-repeat-end-detail" data-kind="date"/,
    );
    assert.match(markup, /<label for="focus-schedule-repeat-end-date">마지막 반복 날짜<\/label>/);
    assert.match(markup, /선택한 날짜의 반복 일정까지 포함합니다\./);
    assert.match(
      markup,
      /id="focus-schedule-repeat_end_date-error" class="schedule-options-error">반복 종료 날짜를 확인해 주세요\./,
    );
    assert.match(markup, /09:00–09:45 · 45분/);
  });

  await t.test("uses the same repeat-end fieldset in compact controls", () => {
    const markup = renderToStaticMarkup(
      React.createElement(ScheduleOptionsFields, {
        idPrefix: "quick-repeat",
        value: {
          ...baseValue,
          repeat_frequency: "daily",
          repeat_end_type: "count",
        },
        scheduledDate: "2026-07-27",
        sections: ["recurrence"],
        compactControls: true,
        defaultRecurrenceExpanded: true,
        onChange() {},
      }),
    );

    assert.match(markup, /<legend>반복 종료<\/legend>/);
    assert.match(
      markup,
      /class="schedule-repeat-end-segmented" data-end-type="count"/,
    );
    assert.doesNotMatch(
      markup,
      /<select[^>]*id="quick-repeat-repeat-end-type"/,
    );
    assert.match(
      markup,
      /id="quick-repeat-repeat-end-detail" class="schedule-repeat-end-detail" data-kind="count"/,
    );
    assert.equal(
      markup.match(
        /aria-controls="quick-repeat-repeat-end-detail"/g,
      )?.length,
      1,
    );
    assert.match(markup, /<label for="quick-repeat-repeat-end-count">전체 반복 횟수<\/label>/);
    assert.match(markup, /처음 일정을 포함한 전체 반복 횟수입니다\./);
  });

  await t.test("keeps repeat-end motion quiet and reducible", async () => {
    const css = await readFile(
      new URL("../src/styles/schedule.css", import.meta.url),
      "utf8",
    );

    assert.match(
      css,
      /\.schedule-repeat-end-segmented\s*\{[\s\S]*?grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/,
    );
    assert.match(css, /\.schedule-repeat-end-detail\s*\{/);
    assert.match(
      css,
      /@media \(prefers-reduced-motion:\s*reduce\)[\s\S]*?\.schedule-repeat-end-detail\s*\{[\s\S]*?animation:\s*none/,
    );
  });
});

test("the reminder help promises delivery only while push reminders are on", async (t) => {
  const vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });
  t.after(() => vite.close());

  const { ScheduleOptionsFields } = await vite.ssrLoadModule(
    "/src/ScheduleFields.tsx",
  );
  const { DARK_FEATURE_FLAGS, FeatureFlagsContext } = await vite.ssrLoadModule(
    "/src/featureFlags.ts",
  );
  await (await vite.ssrLoadModule("/src/i18n.tsx")).loadTranslations();
  const fields = React.createElement(ScheduleOptionsFields, {
    idPrefix: "help-schedule",
    value: { ...baseValue, reminder_enabled: true },
    startTime: "09:00",
    scheduledDate: "2026-07-27",
    onChange() {},
  });
  const help = (text) =>
    `id="help-schedule-reminder-offset-help" class="schedule-options-help">${text}<`;
  const current =
    "0분은 일정 시작 시각을 저장합니다. 현재 버전은 웹 알림을 전송하지 않습니다.";
  const delivered =
    "0분이면 시작 시각에 알려요. 알림을 받으려면 설정에서 이 기기의 알림을 켜 주세요.";

  for (const markup of [
    renderToStaticMarkup(fields),
    renderToStaticMarkup(React.createElement(
      FeatureFlagsContext.Provider,
      { value: DARK_FEATURE_FLAGS },
      fields,
    )),
    renderToStaticMarkup(React.createElement(
      FeatureFlagsContext.Provider,
      { value: { pushReminders: false, planGeneration: true } },
      fields,
    )),
  ]) {
    assert.ok(markup.includes(help(current)));
    assert.ok(!markup.includes(delivered));
  }

  const on = renderToStaticMarkup(React.createElement(
    FeatureFlagsContext.Provider,
    { value: { pushReminders: true, planGeneration: false } },
    fields,
  ));
  assert.ok(on.includes(help(delivered)));
  assert.ok(!on.includes(current));
  assert.match(
    on,
    /id="help-schedule-reminder-offset-minutes"[^>]*aria-describedby="[^"]*help-schedule-reminder-offset-help/,
  );
});
