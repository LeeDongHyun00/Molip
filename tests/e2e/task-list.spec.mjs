import { TASKS } from "./support/backend.mjs";
import { expect, isPhone, openView, test } from "./support/fixtures.mjs";

// Criteria 8 and 9 of #37: a phone list keeps a row's planned time, and the
// row's focus action is readable without hovering.

function taskRow(page, task) {
  return page.locator(".quiet-task-row", { hasText: task.title });
}

test("a phone day list shows a timed row's time range without sideways scrolling", async ({ page }, testInfo) => {
  test.skip(!isPhone(testInfo), "criterion 8 is about the 390px phone list");
  await openView(page, "/today");

  const time = taskRow(page, TASKS.evening).locator(".task-schedule-time");
  await expect(time).toHaveText("21:00–21:20");
  await time.scrollIntoViewIfNeeded();
  // Fully inside the viewport: neither hidden nor clipped by its row.
  await expect(time).toBeInViewport({ ratio: 1 });

  const widths = await page.evaluate(() => {
    const main = document.getElementById("main-content");
    return {
      viewport: document.documentElement.clientWidth,
      page: document.documentElement.scrollWidth,
      mainOverflow: main.scrollWidth - main.clientWidth,
    };
  });
  expect(widths.viewport).toBe(390);
  expect(widths.page).toBeLessThanOrEqual(widths.viewport);
  expect(widths.mainOverflow).toBeLessThanOrEqual(0);
});

test("the row's focus label is 12px or larger with 4.5:1 contrast at rest", async ({ page }, testInfo) => {
  test.skip(isPhone(testInfo), "the phone row shows the icon without the label");
  await openView(page, "/today");

  const label = page
    .getByRole("button", { name: `${TASKS.dateOnly.title} 집중 시작`, exact: true })
    .locator(":scope > span")
    .last();
  await expect(label).toHaveText("집중");
  // At rest: no pointer over the list and no entry animation or transition
  // still running.
  await page.mouse.move(0, 0);
  await page.evaluate(() =>
    Promise.all(
      document.getAnimations()
        .filter((animation) =>
          animation.effect?.getComputedTiming().iterations !== Infinity
        )
        .map((animation) => animation.finished.catch(() => undefined)),
    )
  );

  const { fontSize, contrast } = await label.evaluate((element) => {
    function parse(value) {
      const numbers = (value.match(/[\d.]+/g) ?? []).map(Number);
      if (value.startsWith("rgb")) {
        const [r, g, b, a = 1] = numbers;
        return { r, g, b, a };
      }
      if (value.startsWith("color(srgb")) {
        const [r, g, b, a = 1] = numbers;
        return { r: r * 255, g: g * 255, b: b * 255, a };
      }
      throw new Error(`Unsupported color: ${value}`);
    }
    function luminance({ r, g, b }) {
      const channel = (value) => {
        const unit = value / 255;
        return unit <= 0.03928 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    }
    const mix = (top, bottom, alpha) => ({
      r: top.r * alpha + bottom.r * (1 - alpha),
      g: top.g * alpha + bottom.g * (1 - alpha),
      b: top.b * alpha + bottom.b * (1 - alpha),
    });

    const chain = [];
    for (let node = element; node; node = node.parentElement) chain.unshift(node);
    // Backgrounds stack from the page down; opacity on the label or any
    // ancestor fades the text toward what lies beneath it.
    let background = { r: 255, g: 255, b: 255 };
    let opacity = 1;
    for (const node of chain) {
      const style = getComputedStyle(node);
      opacity *= Number(style.opacity);
      const color = parse(style.backgroundColor);
      background = mix(color, background, color.a);
    }
    const style = getComputedStyle(element);
    const foreground = parse(style.color);
    const text = mix(foreground, background, foreground.a * opacity);
    const [lighter, darker] = [luminance(text), luminance(background)]
      .sort((first, second) => second - first);
    return {
      fontSize: Number.parseFloat(style.fontSize),
      contrast: (lighter + 0.05) / (darker + 0.05),
    };
  });
  expect(fontSize).toBeGreaterThanOrEqual(12);
  expect(contrast).toBeGreaterThanOrEqual(4.5);
});
