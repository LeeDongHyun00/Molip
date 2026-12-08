import { PROJECT, TASKS } from "./support/backend.mjs";
import { expect, isPhone, openView, test } from "./support/fixtures.mjs";

// Mismatches 2 and 3 of #66. The Edge Function trims a project name and then
// accepts 1 to 120 characters counted in Unicode code points
// (TEXT_LIMITS.projectName and characterCount in
// supabase/functions/_shared/data-contract.ts). The web used to stop at 100
// UTF-16 code units of the untrimmed text: it refused 61 emoji the server
// takes, and a 101-120 character name stored through the API, the GPT or the
// MCP could not be renamed. A 120-character name must also fit every place the
// web shows a project name, on a wide screen and on a phone.

const API_PREFIX = "/functions/v1/api/api/v1";
const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-expose-headers": "*",
};
// The server's limit: TEXT_LIMITS.projectName code points after trim().
const LIMIT = 120;
const EMOJI = "\u{1F680}";
// No break opportunity at all: the widest a name can lay out.
const UNBROKEN_120 = "W".repeat(LIMIT);
const KOREAN_120 = "정보처리기사 실기 대비 ".repeat(10).slice(0, LIMIT);
const STORED_115 = `${"로드맵 정리 ".repeat(17).slice(0, 114)}a`;

function codePoints(text) {
  return [...text].length;
}

/**
 * Answers project writes the way handleProjects and handleProject in
 * supabase/functions/api/index.ts do, because support/backend.mjs has no
 * project writes: the name is trimmed and must then hold 1 to 120 code points,
 * or the write is refused with 422 and nothing changes. Every other request
 * falls through to the shared double.
 */
async function answerProjectWrites(page, world) {
  let sequence = 0;
  await page.route(`**${API_PREFIX}/projects**`, async (route) => {
    const request = route.request();
    const method = request.method();
    const url = new URL(request.url());
    const path = url.pathname.slice(
      url.pathname.indexOf(API_PREFIX) + API_PREFIX.length,
    );
    const update = /^\/projects\/([0-9a-f-]{36})$/.exec(path);
    const create = path === "/projects";
    if (!(create && method === "POST") && !(update && method === "PATCH")) {
      return route.fallback();
    }
    const body = request.postDataJSON();
    world.requests.push(`${method} ${path}`);
    world.writes.push({ method, path, body });
    const reply = (status, payload) => route.fulfill({
      status,
      headers: { ...CORS_HEADERS, "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    const name = typeof body?.name === "string" ? body.name.trim() : null;
    if (name === null || codePoints(name) < 1 || codePoints(name) > LIMIT) {
      return reply(422, {
        error: {
          code: "validation_error",
          message: `name must be at most ${LIMIT} characters`,
        },
      });
    }
    if (create) {
      sequence += 1;
      const project = {
        id: `55555555-5555-4555-8555-${String(sequence).padStart(12, "0")}`,
        name,
        color: body.color ?? null,
      };
      world.projects.push(project);
      return reply(201, project);
    }
    const index = world.projects.findIndex((entry) => entry.id === update[1]);
    if (index < 0) {
      return reply(404, { error: { code: "not_found", message: "Project not found" } });
    }
    world.projects[index] = {
      ...world.projects[index],
      name,
      ...("color" in body ? { color: body.color } : {}),
    };
    return reply(200, world.projects[index]);
  });
}

function projectWrites(world) {
  return world.writes
    .filter((write) => write.path?.startsWith("/projects"))
    .map(({ method, path, body }) => ({ method, path, body }));
}

async function openComposer(page) {
  await page.locator(".add-project-button").click();
  const dialog = page.getByRole("dialog", { name: "새 프로젝트" });
  await expect(dialog).toBeVisible();
  const input = dialog.locator("#new-project-name");
  await expect(input).toBeFocused();
  return {
    dialog,
    input,
    counter: dialog.locator(".project-name-help > span:last-child"),
    create: dialog.getByRole("button", { name: "프로젝트 만들기", exact: true }),
  };
}

async function openRename(page, project) {
  await openView(page, "/settings");
  await page.locator(`[aria-controls="project-menu-${project.id}"]`).click();
  await page.locator(`#project-menu-${project.id}`)
    .getByRole("button", { name: "이름 변경", exact: true })
    .click();
  const form = page.locator(`#project-editor-${project.id}`);
  await expect(form).toBeVisible();
  return {
    form,
    input: form.locator(`#project-${project.id}`),
    save: form.getByRole("button", { name: "저장", exact: true }),
  };
}

test.describe("a new project", () => {
  test.beforeEach(async ({ page, world }) => {
    await answerProjectWrites(page, world);
    await openView(page, "/today");
  });

  test("takes a 120-character name", async ({ page, world }) => {
    const composer = await openComposer(page);
    await composer.input.fill(KOREAN_120);
    await expect(composer.input).toHaveValue(KOREAN_120);
    await expect(composer.input).not.toHaveAttribute("aria-invalid", "true");
    await expect(composer.counter).toHaveText(`${LIMIT}/${LIMIT}`);
    await expect(composer.counter)
      .toHaveAttribute("aria-label", `${LIMIT}자, 최대 ${LIMIT}자`);
    await expect(composer.create).toBeEnabled();
    await composer.create.click();

    await expect(composer.dialog).toBeHidden();
    expect(projectWrites(world)).toStrictEqual([{
      method: "POST",
      path: "/projects",
      body: { name: KOREAN_120, color: null },
    }]);
    await expect(page.locator(".global-error")).toHaveCount(0);
  });

  test("refuses 121 characters without a request until one is removed", async ({ page, world }) => {
    const composer = await openComposer(page);
    const tooLong = `${UNBROKEN_120}X`;
    await composer.input.fill(tooLong);
    await expect(composer.input).toHaveValue(tooLong);
    await expect(composer.input).toHaveAttribute("aria-invalid", "true");
    await expect(composer.counter).toHaveText(`${LIMIT + 1}/${LIMIT}`);
    await expect(composer.create).toBeDisabled();
    // Enter and a script-driven submit reach the form's submit path past the
    // disabled button; it must refuse the name as well.
    await composer.input.press("Enter");
    await composer.dialog.locator("form")
      .evaluate((form) => form.requestSubmit());
    await expect(composer.dialog).toBeVisible();

    await composer.input.press("End");
    await composer.input.press("Backspace");
    await expect(composer.input).not.toHaveAttribute("aria-invalid", "true");
    await expect(composer.counter).toHaveText(`${LIMIT}/${LIMIT}`);
    await expect(composer.create).toBeEnabled();
    await composer.create.click();
    await expect(composer.dialog).toBeHidden();
    // The only write is the 120-character one: the refused submits sent none.
    expect(projectWrites(world)).toStrictEqual([{
      method: "POST",
      path: "/projects",
      body: { name: UNBROKEN_120, color: null },
    }]);
  });

  test("counts 61 emoji as 61 characters, not 122 UTF-16 units", async ({ page, world }) => {
    const composer = await openComposer(page);
    const emoji = EMOJI.repeat(61);
    expect(emoji.length).toBe(122);
    await composer.input.fill(emoji);
    await expect(composer.input).toHaveValue(emoji);
    await expect(composer.counter).toHaveText(`61/${LIMIT}`);
    await expect(composer.input).not.toHaveAttribute("aria-invalid", "true");
    await composer.create.click();
    await expect(composer.dialog).toBeHidden();
    expect(projectWrites(world)).toStrictEqual([{
      method: "POST",
      path: "/projects",
      body: { name: emoji, color: null },
    }]);
  });

  test("refuses 121 emoji", async ({ page, world }) => {
    const composer = await openComposer(page);
    const emoji = EMOJI.repeat(LIMIT + 1);
    await composer.input.fill(emoji);
    await expect(composer.input).toHaveValue(emoji);
    await expect(composer.counter).toHaveText(`${LIMIT + 1}/${LIMIT}`);
    await expect(composer.input).toHaveAttribute("aria-invalid", "true");
    await expect(composer.create).toBeDisabled();
    await composer.dialog.locator("form")
      .evaluate((form) => form.requestSubmit());

    await composer.input.press("End");
    await composer.input.press("Backspace");
    await expect(composer.input).toHaveValue(EMOJI.repeat(LIMIT));
    await expect(composer.create).toBeEnabled();
    await composer.create.click();
    await expect(composer.dialog).toBeHidden();
    expect(projectWrites(world)).toStrictEqual([{
      method: "POST",
      path: "/projects",
      body: { name: EMOJI.repeat(LIMIT), color: null },
    }]);
  });

  test("trims a 120-character name typed between spaces", async ({ page, world }) => {
    const composer = await openComposer(page);
    const padded = `   ${KOREAN_120}  `;
    await composer.input.fill(padded);
    await expect(composer.input).toHaveValue(padded);
    await expect(composer.counter).toHaveText(`${LIMIT}/${LIMIT}`);
    await expect(composer.input).not.toHaveAttribute("aria-invalid", "true");
    await composer.create.click();
    await expect(composer.dialog).toBeHidden();
    expect(projectWrites(world)).toStrictEqual([{
      method: "POST",
      path: "/projects",
      body: { name: KOREAN_120, color: null },
    }]);
  });
});

test.describe("renaming a project", () => {
  const stored = { ...PROJECT, name: STORED_115 };
  test.use({
    worldOptions: {
      projects: [stored, { id: "33333333-3333-4333-8333-333333333334", name: "집안일", color: null }],
    },
  });

  test.beforeEach(async ({ page, world }) => {
    expect(codePoints(STORED_115)).toBe(115);
    await answerProjectWrites(page, world);
  });

  test("saves an edit of a stored 115-character name", async ({ page, world }) => {
    const rename = await openRename(page, stored);
    await expect(rename.input).toHaveValue(STORED_115);
    // The person changes the last letter, as a typo fix would.
    await rename.input.press("End");
    await rename.input.press("Backspace");
    await rename.input.pressSequentially("b");
    const renamed = `${STORED_115.slice(0, -1)}b`;
    await expect(rename.input).toHaveValue(renamed);
    await expect(rename.input).not.toHaveAttribute("aria-invalid", "true");
    await expect(rename.save).toBeEnabled();
    await rename.save.click();

    await expect(rename.form).toBeHidden();
    expect(projectWrites(world)).toStrictEqual([{
      method: "PATCH",
      path: `/projects/${stored.id}`,
      body: { name: renamed, color: stored.color },
    }]);
    await expect(page.locator(".project-row-overview > strong").first())
      .toHaveText(renamed);
    await expect(page.locator(".global-error")).toHaveCount(0);
  });

  test("refuses 121 characters and saves 120, counted after trimming", async ({ page, world }) => {
    const rename = await openRename(page, stored);
    const describedBy = await rename.input.getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();
    const counter = page.locator(`[id="${describedBy}"]`);
    await expect(counter).toContainText(`115/${LIMIT}`);

    await rename.input.fill(`${UNBROKEN_120}X`);
    await expect(rename.input).toHaveAttribute("aria-invalid", "true");
    await expect(rename.save).toBeDisabled();
    // The reason is on screen and in the field's description.
    await expect(counter).toContainText(`${LIMIT + 1}/${LIMIT}`);
    await expect(rename.input).toHaveAccessibleDescription(
      new RegExp(`${LIMIT + 1}자, 최대 ${LIMIT}자`),
    );
    await rename.input.press("Enter");
    await rename.form.evaluate((form) => form.requestSubmit());
    await expect(rename.form).toBeVisible();

    await rename.input.fill(` ${KOREAN_120} `);
    await expect(rename.input).not.toHaveAttribute("aria-invalid", "true");
    await expect(counter).toContainText(`${LIMIT}/${LIMIT}`);
    await expect(rename.save).toBeEnabled();
    await rename.save.click();
    await expect(rename.form).toBeHidden();
    expect(projectWrites(world)).toStrictEqual([{
      method: "PATCH",
      path: `/projects/${stored.id}`,
      body: { name: KOREAN_120, color: stored.color },
    }]);
  });
});

/**
 * How far `target` (the first match) reaches past the page, its parent, the
 * closest `region` around it and the viewport, in CSS pixels; 0 or less
 * means it fits. `text` is text spilling out of a box that does not clip it;
 * a box that clips its own text (an ellipsis) or wraps it fits. `shown` is
 * the element's text, value or option labels, so a check cannot pass on an
 * element that does not hold the name.
 */
async function measure(page, target, region) {
  const element = page.locator(target).first();
  await expect(element).toBeVisible();
  return element.evaluate((node, regionSelector) => {
    const root = document.documentElement;
    const box = node.getBoundingClientRect();
    const past = (outer) => {
      const rect = outer.getBoundingClientRect();
      return Math.max(rect.left - box.left, box.right - rect.right);
    };
    const style = getComputedStyle(node);
    let shown = node.textContent;
    if (node instanceof HTMLSelectElement) {
      shown = [...node.options].map((option) => option.text).join("\n");
    } else if (node instanceof HTMLInputElement) {
      shown = node.value;
    }
    return {
      shown,
      overflow: {
        page: root.scrollWidth - root.clientWidth,
        parent: past(node.parentElement),
        region: past(node.closest(regionSelector) ?? root),
        viewport: Math.max(-box.left, box.right - root.clientWidth),
        text: style.overflowX === "visible" && style.display !== "inline"
          ? node.scrollWidth - node.clientWidth
          : 0,
      },
    };
  }, region);
}

async function expectFits(page, place, { target, region, name }) {
  const { shown, overflow } = await measure(page, target, region);
  if (name) expect.soft(shown, `${place} shows the name`).toContain(name);
  expect.soft(
    Math.max(...Object.values(overflow)),
    `${place} ${JSON.stringify(overflow)}`,
  ).toBeLessThanOrEqual(1);
}

/**
 * The stored roadmap names its project with the project's current name. The
 * shared double always answers with PROJECT's fixed name, so its two roadmap
 * reads are answered here with the world's project.
 */
async function answerRoadmapsWithWorldProject(page, world) {
  await page.route(`**${API_PREFIX}/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.slice(
      url.pathname.indexOf(API_PREFIX) + API_PREFIX.length,
    );
    const snapshot = () => ({
      project: world.projects.find((entry) => entry.id === PROJECT.id),
      stages: world.stages,
      tasks: world.tasks.filter((entry) => entry.project_id === PROJECT.id),
    });
    if (request.method() !== "GET") return route.fallback();
    let body;
    if (path === "/roadmap/today") body = { roadmaps: [snapshot()] };
    else if (path === `/projects/${PROJECT.id}/roadmap`) body = snapshot();
    else return route.fallback();
    world.requests.push(`GET ${path}`);
    return route.fulfill({
      status: 200,
      headers: { ...CORS_HEADERS, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  });
}

async function openQuickEdit(page, entry, testInfo) {
  const main = page.locator(
    `.quiet-task-row[data-task-id="${entry.id}"] .task-row-main`,
  );
  if (isPhone(testInfo)) {
    await main.focus();
    await main.press("ArrowLeft");
    await page.getByRole("button", { name: `${entry.title} 편집`, exact: true })
      .click();
  } else {
    // A wide screen opens the first open task in the side panel on load;
    // clicking the selected row again would close it.
    await expect(page.locator('.task-row-main[aria-pressed="true"]'))
      .toHaveCount(1);
    if (await main.getAttribute("aria-pressed") !== "true") await main.click();
  }
  const form = page.locator(".quick-edit-form");
  await expect(form).toBeVisible();
  return form;
}

for (const [label, name] of [
  ["unbroken Latin", UNBROKEN_120],
  ["Korean", KOREAN_120],
]) {
  test.describe(`a 120-character ${label} name`, () => {
    test.use({
      worldOptions: {
        projects: [
          { ...PROJECT, name },
          { id: "33333333-3333-4333-8333-333333333334", name: "집안일", color: null },
        ],
      },
    });

    test("fits every place it is shown", async ({ page, world }, testInfo) => {
      test.slow();
      expect(codePoints(name)).toBe(LIMIT);
      await answerRoadmapsWithWorldProject(page, world);
      const entry = TASKS.pastWindow;
      await openView(page, "/today");

      if (!isPhone(testInfo)) {
        await expectFits(page, "sidebar", {
          target: ".sidebar-projects li:first-child button > span:last-child",
          region: ".app-sidebar",
          name,
        });
      }
      const row = `.quiet-task-row[data-task-id="${entry.id}"]`;
      await expectFits(page, "task row", {
        target: `${row} .task-subline > span:first-child`,
        region: ".quiet-task-row",
        name,
      });
      await expectFits(page, "today roadmap", {
        target: `#today-roadmap-${PROJECT.id}`,
        region: ".today-roadmap-project",
        name,
      });

      // The section buttons show only their label; the project's name is in
      // the button's title and in the select of the classification section.
      const quickEdit = await openQuickEdit(page, entry, testInfo);
      await quickEdit.getByRole("button", { name: /^분류/ }).click();
      await expectFits(page, "quick edit select", {
        target: `#quick-${entry.id}-project`,
        region: ".quick-edit-form",
        name,
      });

      await openView(page, "/today");
      await page.locator(".add-task-button").first().click();
      const taskDialog = page.getByRole("dialog", { name: /^새 할 일/ });
      await expect(taskDialog).toBeVisible();
      await expectFits(page, "new task select", {
        target: "#new-task-project",
        region: "dialog",
        name,
      });
      await taskDialog.getByRole("button", { name: "할 일 추가 창 닫기" }).click();
      await expect(taskDialog).toBeHidden();

      const composer = await openComposer(page);
      await composer.input.fill(name);
      await expectFits(page, "new project input", {
        target: "#new-project-name",
        region: ".project-composer",
        name,
      });
      await expectFits(page, "new project preview", {
        target: ".project-composer-preview strong",
        region: ".project-composer",
        name,
      });
      await composer.dialog
        .getByRole("button", { name: "프로젝트 추가 창 닫기" })
        .click();
      await expect(composer.dialog).toBeHidden();

      await openView(page, "/find");
      await expectFits(page, "find filter", {
        target: ".find-filter-row select",
        region: ".filter-form",
        name,
      });
      await expectFits(page, "find row", {
        target: `${row} .task-subline > span:first-child`,
        region: ".quiet-task-row",
        name,
      });

      await openView(page, "/focus");
      await page.locator("#focus-task-select").selectOption(entry.id);
      await expectFits(page, "focus", {
        target: ".focus-task-meta",
        region: "main",
        name,
      });

      await openView(page, `/roadmap/${PROJECT.id}`);
      await expectFits(page, "roadmap picker", {
        target: "#roadmap-project",
        region: ".roadmap-local-header",
        name,
      });

      await openView(page, "/settings");
      await expectFits(page, "settings list", {
        target: ".project-row-overview > strong",
        region: ".project-settings-list > li",
        name,
      });
      await openRename(page, { ...PROJECT, name });
      await expectFits(page, "settings rename", {
        target: `#project-${PROJECT.id}`,
        region: ".project-edit-form",
        name,
      });
      // The count added next to the buttons stays inside the row too.
      await expectFits(page, "settings rename actions", {
        target: `#project-editor-${PROJECT.id} .project-edit-actions`,
        region: ".project-settings-list > li",
      });
      expect(world.unhandled).toStrictEqual([]);
    });
  });
}
