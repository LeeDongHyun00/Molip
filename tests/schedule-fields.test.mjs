import assert from "node:assert/strict";
import test from "node:test";

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

const baseValue = {
  schedule_input_mode: "end_time",
  duration_minutes: 45,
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
    mergeScheduleOptionsValue,
  } = await vite.ssrLoadModule("/src/ScheduleFields.tsx");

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
    assert.match(markup, /<label for="focus-schedule-repeat-end-date">반복 종료 날짜<\/label>/);
    assert.match(
      markup,
      /id="focus-schedule-repeat_end_date-error" class="schedule-options-error">반복 종료 날짜를 확인해 주세요\./,
    );
    assert.match(markup, /09:00–09:45 · 45분/);
  });
});
