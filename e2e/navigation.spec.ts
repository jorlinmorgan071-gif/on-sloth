import { test, expect, type Page } from "@playwright/test";
import { humanClick, humanHover, humanScroll } from "./human";
import { attachCleanliness, assertClean } from "./clean";

const SCREEN_DIR = "/home/z/my-project/download/e2e-screens";

/** The app must never scroll horizontally at any supported viewport. */
async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

test.describe("navigation, drawers & responsiveness", () => {
  test("boots clean into the chat welcome with the showcase slideshow", async (
    { page },
    testInfo,
  ) => {
    const report = attachCleanliness(page);
    await page.goto("/");

    await expect(
      page.getByRole("region", { name: /feature showcase/i }),
    ).toBeVisible();
    await expect(page.getByText("Hi, I'm")).toBeVisible();

    // The slideshow advances on its relaxed pace; the pills are present.
    await expect(
      page.getByRole("button", { name: /Show Live typing/ }),
    ).toBeVisible();
    await page.screenshot({ path: `${SCREEN_DIR}/01-welcome.png` });
    assertClean(report, testInfo);
  });

  test("opens, explores and closes the settings drawer", async (
    { page },
    testInfo,
  ) => {
    const report = attachCleanliness(page);
    await page.goto("/");
    await humanClick(page, page.getByRole("button", { name: /open settings/i }));

    await expect(
      page.getByRole("heading", { name: "Settings" }),
    ).toBeVisible();
    await expect(
      page.getByRole("tab", { name: "AI Provider" }),
    ).toBeVisible();

    // Switch to the Workspace tab and back — SmoothTab spring morphs.
    await humanClick(page, page.getByRole("tab", { name: "Workspace" }));
    await expect(page.getByText("Default refinement preset")).toBeVisible();
    await expect(
      page.getByRole("switch", { name: "Toggle task notifications" }),
    ).toBeVisible();

    // Toggle notifications off and on with the Switch.
    await humanClick(
      page,
      page.getByRole("switch", { name: "Toggle task notifications" }),
    );

    // Voice profiles tab renders the empty state.
    await humanClick(page, page.getByRole("tab", { name: "Voice profiles" }));
    await expect(page.getByText(/Saved writing samples/)).toBeVisible();

    // Close via the dialog's close affordance.
    await humanClick(page, page.getByRole("button", { name: /close/i }));
    await expect(
      page.getByRole("heading", { name: "Settings" }),
    ).toBeHidden();
    assertClean(report, testInfo);
  });

  test("opens and closes the actions drawer with empty activity state", async (
    { page },
    testInfo,
  ) => {
    const report = attachCleanliness(page);
    await page.goto("/");
    await humanClick(
      page,
      page.getByRole("button", { name: /open actions and activity/i }),
    );
    await expect(
      page.getByRole("heading", { name: /actions & activity/i }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /run action polish my draft/i }),
    ).toBeVisible();
    await expect(
      page.getByText(/no tasks yet/i),
    ).toBeVisible();
    await page.screenshot({ path: `${SCREEN_DIR}/02-actions-drawer.png` });
    await humanClick(page, page.getByRole("button", { name: /close/i }));
    assertClean(report, testInfo);
  });

  test("stays responsive with zero horizontal overflow across viewports", async (
    { page },
    testInfo,
  ) => {
    const report = attachCleanliness(page);
    await page.goto("/");
    await expect(page.getByRole("tab", { name: "Chat" })).toBeVisible();

    const viewports = [
      { width: 375, height: 667 },
      { width: 768, height: 1024 },
      { width: 1280, height: 800 },
    ];
    let index = 0;
    for (const viewport of viewports) {
      await page.setViewportSize(viewport);
      await page.waitForTimeout(450);
      await expectNoHorizontalOverflow(page);
      // The workspace switcher stays reachable at every size.
      await expect(page.getByRole("tab", { name: "Studio" })).toBeVisible();
      if (index === 0) {
        await page.screenshot({ path: `${SCREEN_DIR}/03-mobile-375.png` });
      }
      index += 1;
    }

    // A gentle scroll on mobile shouldn't reveal horizontal drift either.
    await page.setViewportSize({ width: 375, height: 667 });
    await humanScroll(page, 300);
    await expectNoHorizontalOverflow(page);
    assertClean(report, testInfo);
  });

  test("hover states feel alive on the workspace switcher", async (
    { page },
    testInfo,
  ) => {
    const report = attachCleanliness(page);
    await page.goto("/");
    await humanHover(page, page.getByRole("tab", { name: "Studio" }));
    await humanClick(page, page.getByRole("tab", { name: "Studio" }), {
      hoverFirst: false,
    });
    await expect(
      page.getByRole("region", { name: "Document preview" }),
    ).toBeVisible();
    assertClean(report, testInfo);
  });
});
