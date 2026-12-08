import {
  BUILD_LEGAL_VERSION as BUNDLE,
  owingConsentTo,
  shiftDate,
} from "./support/backend.mjs";
import { expect, openView, test } from "./support/fixtures.mjs";

// REL-2 of #35: when the legal version the server requires is not the one
// this build shows, no consent is posted with the build's version. A newer
// server reloads the tab once and then only explains; a server behind the
// build explains without a reload. The build under test carries the real
// currentLegalVersion, so each case comes from what the fake server requires.

const SERVER_NEWER = shiftDate(BUNDLE, 169);
const BUNDLE_NEWER = shiftDate(BUNDLE, -30);

const GATE_TITLE = "서비스 이용 확인";
const RELOAD_NOTICE = "새 버전의 화면을 불러와야 합니다";
const UPDATE_NOTICE = "서비스를 업데이트하고 있습니다";
const RELOAD_KEY = "molip:legal-version-reload";
const INTENT_KEY = "molip.google-oauth-consent.v1";

/** The documents this tab requests: the first visit plus reloads. */
function countDocuments(page, baseURL) {
  const documents = { count: 0 };
  page.on("request", (request) => {
    if (
      request.isNavigationRequest()
      && request.frame() === page.mainFrame()
      && request.url().startsWith(baseURL)
    ) {
      documents.count += 1;
    }
  });
  return documents;
}

function consentPosts(world) {
  return world.writes
    .filter((write) => write.method === "POST" && write.path === "/auth/me/consent")
    .map((write) => write.body.document_version);
}

function reloadRecord(page) {
  return page.evaluate((key) => sessionStorage.getItem(key), RELOAD_KEY);
}

function fitsWidth(page) {
  return page.evaluate(() =>
    document.documentElement.scrollWidth <= document.documentElement.clientWidth
  );
}

/** A reload or a request still in flight would show within this time. */
function quietPeriod(page) {
  return page.waitForTimeout(1_000);
}

async function acceptConsent(page) {
  for (const name of [/만 14세 이상/, /서비스 이용약관/, /개인정보 처리방침/]) {
    await page.getByRole("checkbox", { name }).check();
  }
  await page.getByRole("button", { name: "동의하고 계속" }).click();
}

function notice(page, title) {
  return page.getByRole("alert").filter({
    has: page.getByRole("heading", { name: title }),
  });
}

async function expectLeavingStaysPossible(page) {
  await expect(page.getByRole("button", { name: "로그아웃" })).toBeEnabled();
  await page.getByRole("button", { name: "동의하지 않고 계정 삭제" }).click();
  await expect(page.getByRole("heading", { name: "계정을 삭제할까요?" }))
    .toBeVisible();
  await page.getByRole("button", { name: "취소" }).click();
}

test.describe("the consent gate on the build's own version", () => {
  test.use({ worldOptions: owingConsentTo(BUNDLE) });

  test("shows the form and accepting opens the workspace, as before", async ({ page, world, baseURL }) => {
    const documents = countDocuments(page, baseURL);
    await page.goto("/today");
    await expect(page.getByRole("heading", { name: GATE_TITLE })).toBeVisible();
    await expect(page.locator(".consent-version-notice")).toHaveCount(0);
    await acceptConsent(page);

    await expect(page.locator("#main-content")).toBeVisible();
    expect(consentPosts(world)).toEqual([BUNDLE]);
    expect(documents.count).toBe(1);
    expect(await reloadRecord(page)).toBeNull();
  });
});

test.describe("the consent gate when the server requires newer documents", () => {
  test.use({ worldOptions: owingConsentTo(SERVER_NEWER) });

  test("reloads once, then explains with a manual reload and never loops", async ({ page, world, baseURL }) => {
    const documents = countDocuments(page, baseURL);
    // The reload can interrupt the first load, so do not wait for it.
    await page.goto("/today", { waitUntil: "commit" });

    await expect(notice(page, RELOAD_NOTICE)).toBeVisible();
    expect(documents.count).toBe(2);
    expect(await reloadRecord(page)).toBe(`${BUNDLE}>${SERVER_NEWER}`);
    await expect(page.getByRole("checkbox")).toHaveCount(0);
    expect(await fitsWidth(page)).toBe(true);
    await quietPeriod(page);
    expect(documents.count).toBe(2);

    // A manual reload brings the same build: the notice, no reload of its own.
    await page.getByRole("button", { name: "새로고침", exact: true }).click();
    await expect.poll(() => documents.count).toBe(3);
    await expect(notice(page, RELOAD_NOTICE)).toBeVisible();
    await quietPeriod(page);
    expect(documents.count).toBe(3);

    await expectLeavingStaysPossible(page);
    expect(consentPosts(world)).toEqual([]);
    await expect(page.getByText("입력한 내용을 확인해 주세요.")).toHaveCount(0);
  });
});

test.describe("the consent gate when the build is ahead of the server", () => {
  test.use({ worldOptions: owingConsentTo(BUNDLE_NEWER) });

  test("explains without a reload or a post, and a retry reads the server again", async ({ page, world, baseURL }) => {
    const documents = countDocuments(page, baseURL);
    await page.goto("/today");

    await expect(notice(page, UPDATE_NOTICE)).toBeVisible();
    await expect(page.getByRole("checkbox")).toHaveCount(0);
    expect(await fitsWidth(page)).toBe(true);
    await expectLeavingStaysPossible(page);
    await quietPeriod(page);
    expect(documents.count).toBe(1);
    expect(await reloadRecord(page)).toBeNull();
    expect(consentPosts(world)).toEqual([]);

    // The database caught up with the build.
    world.profile = { ...world.profile, required_consent_version: BUNDLE };
    await page.getByRole("button", { name: "다시 시도", exact: true }).click();
    await acceptConsent(page);
    await expect(page.locator("#main-content")).toBeVisible();
    expect(consentPosts(world)).toEqual([BUNDLE]);
    expect(documents.count).toBe(1);
  });
});

test.describe("an account that owes nothing to a server behind the build", () => {
  test.use({
    worldOptions: {
      profile: {
        consent_version: BUNDLE_NEWER,
        required_consent_version: BUNDLE_NEWER,
      },
    },
  });

  test("works as before, with no notice and no reload", async ({ page, world, baseURL }) => {
    const documents = countDocuments(page, baseURL);
    await openView(page, "/today");
    await expect(page.locator(".quiet-task-row").first()).toBeVisible();
    await quietPeriod(page);
    await expect(page.locator(".consent-version-notice")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: GATE_TITLE })).toHaveCount(0);
    expect(documents.count).toBe(1);
    expect(await reloadRecord(page)).toBeNull();
    expect(consentPosts(world)).toEqual([]);
  });
});

test.describe("a tab left open when the server starts to require newer documents", () => {
  for (const [outcome, reloadedServer] of [
    ["the reloaded page agrees with the server and accepting works", BUNDLE],
    ["the reloaded page still differs and only explains", SERVER_NEWER],
  ]) {
    test(`reaches the gate through a refused request: ${outcome}`, async ({ page, world, baseURL }) => {
      const documents = countDocuments(page, baseURL);
      // The reloaded document stands for the build the reload brings.
      page.on("request", (request) => {
        if (
          request.isNavigationRequest()
          && documents.count === 2
          && world.profile.required_consent_version !== reloadedServer
        ) {
          world.profile = { ...world.profile, required_consent_version: reloadedServer };
        }
      });
      await openView(page, "/today");
      expect(documents.count).toBe(1);

      // The release: the database requires newer documents, so every data
      // request is refused with 403 consent_required.
      world.profile = {
        ...world.profile,
        consent_required: true,
        consent_version: null,
        consent_accepted_at: null,
        required_consent_version: SERVER_NEWER,
      };
      await page.evaluate(() => {
        history.pushState(null, "", "/calendar");
        dispatchEvent(new PopStateEvent("popstate"));
      });

      if (reloadedServer === BUNDLE) {
        await expect(page.getByRole("heading", { name: GATE_TITLE })).toBeVisible();
        await expect.poll(() => documents.count).toBe(2);
        await expect(page.getByRole("checkbox", { name: /만 14세 이상/ })).toBeVisible();
        await acceptConsent(page);
        await expect(page.locator("#main-content")).toBeVisible();
        expect(consentPosts(world)).toEqual([BUNDLE]);
      } else {
        await expect(notice(page, RELOAD_NOTICE)).toBeVisible();
        expect(documents.count).toBe(2);
        await quietPeriod(page);
        expect(documents.count).toBe(2);
        expect(consentPosts(world)).toEqual([]);
        await expect(page.getByText("입력한 내용을 확인해 주세요.")).toHaveCount(0);
      }
      // The profile in the stale tab was read again before the judgement.
      expect(world.requests.filter((line) => line === "GET /auth/me").length)
        .toBeGreaterThanOrEqual(2);
    });
  }
});

test.describe("a consent refused because the server changed its version meanwhile", () => {
  test.use({ worldOptions: owingConsentTo(BUNDLE) });

  test("judges again with a fresh profile instead of the generic message", async ({ page, world, baseURL }) => {
    const documents = countDocuments(page, baseURL);
    await page.goto("/today");
    await expect(page.getByRole("checkbox", { name: /만 14세 이상/ })).toBeVisible();

    // The release lands between the gate's read and the person's click.
    world.profile = { ...world.profile, required_consent_version: SERVER_NEWER };
    await acceptConsent(page);

    await expect(notice(page, RELOAD_NOTICE)).toBeVisible();
    expect(documents.count).toBe(2);
    await quietPeriod(page);
    expect(documents.count).toBe(2);
    expect(consentPosts(world)).toEqual([BUNDLE]);
    await expect(page.getByText("입력한 내용을 확인해 주세요.")).toHaveCount(0);
    await expect(page.getByText("document_version is not current")).toHaveCount(0);
  });
});

test.describe("the consent given at sign-in", () => {
  for (const [server, posted, shows] of [
    [BUNDLE, [BUNDLE], "the workspace"],
    [SERVER_NEWER, [], "the reload notice"],
    [BUNDLE_NEWER, [], "the update notice"],
  ]) {
    test.describe(`for a server on ${server}`, () => {
      test.use({ worldOptions: owingConsentTo(server) });

      test(`is posted only for the build's version, then ${shows} shows`, async ({ page, world }) => {
        // What api.loginWithGoogle leaves for the page Google returns to.
        await page.addInitScript(([key, version]) => {
          if (sessionStorage.getItem("test:intent-seeded")) return;
          sessionStorage.setItem("test:intent-seeded", "1");
          sessionStorage.setItem(key, JSON.stringify({
            createdAt: Date.now(),
            locale: "ko",
            version,
          }));
        }, [INTENT_KEY, BUNDLE]);
        await page.goto("/today", { waitUntil: "commit" });

        if (server === BUNDLE) {
          await expect(page.locator("#main-content")).toBeVisible();
        } else {
          await expect(
            notice(page, server === SERVER_NEWER ? RELOAD_NOTICE : UPDATE_NOTICE),
          ).toBeVisible();
          await quietPeriod(page);
        }
        expect(consentPosts(world)).toEqual(posted);
        expect(await page.evaluate((key) => sessionStorage.getItem(key), INTENT_KEY))
          .toBeNull();
      });
    });
  }
});
