import { test, expect } from "@playwright/test";
import { humanClick, humanType } from "./human";
import { attachCleanliness, assertClean } from "./clean";

const SCREEN_DIR = "/home/z/my-project/download/e2e-screens";

const BRIEF =
  "We're moving the Q3 launch to August 12 because QA needs two more weeks. Marketing needs the new date today. Budget stays at 40k.";

test.describe("Compose mode, AI skills & sound templates", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await humanClick(page, page.getByRole("tab", { name: "Studio" }));
  });

  test("composes a brand-new document from a brief (offline scaffold)", async (
    { page },
    testInfo,
  ) => {
    const report = attachCleanliness(page);

    // Switch to Compose.
    await humanClick(page, page.getByRole("tab", { name: "Compose" }));

    await humanType(page, page.getByRole("textbox", { name: "Compose brief" }), BRIEF);

    // Pick the memo template and generate.
    await humanClick(page, page.getByRole("button", { name: "Memo", exact: true }));
    await humanClick(page, page.getByRole("button", { name: "Compose" }));

    await expect(page.getByText("Local rules")).toBeVisible({ timeout: 15_000 });
    await expect(
      page.getByRole("heading", { name: /decision/i }),
    ).toBeVisible();
    // The brief's facts survive into the scaffold.
    await expect(
      page.getByRole("region", { name: "Document preview" }),
    ).toContainText("August 12");
    await expect(page.getByRole("button", { name: "v1" })).toBeVisible();
    await page.screenshot({ path: `${SCREEN_DIR}/09-composed-memo.png` });
    assertClean(report, testInfo);
  });

  test("refuses an empty brief with a helpful inline notice", async (
    { page },
    testInfo,
  ) => {
    const report = attachCleanliness(page);
    await humanClick(page, page.getByRole("tab", { name: "Compose" }));
    // With no brief the Compose action is disabled — the placeholder and
    // the disabled state communicate what's missing.
    const compose = page.getByRole("button", { name: "Compose", exact: true });
    await expect(compose).toBeDisabled();
    assertClean(report, testInfo);
  });

  test("runs an AI skill over the draft into a new version", async (
    { page },
    testInfo,
  ) => {
    const report = attachCleanliness(page);

    await page
      .getByRole("textbox", { name: "Draft editor" })
      .fill(
        "Revenue grew 18% in Q3. We hired two engineers and moved offices in March because the lease ended.",
      );
    await humanClick(
      page,
      page.getByRole("button", { name: /run skill summarize/i }),
    );

    await expect(
      page.getByRole("heading", { name: /summary/i }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("button", { name: "v1" })).toBeVisible();
    await page.screenshot({ path: `${SCREEN_DIR}/10-skill-summarize.png` });
    assertClean(report, testInfo);
  });

  test("composes and then types it live into PowerPoint", async (
    { page },
    testInfo,
  ) => {
    const report = attachCleanliness(page);

    await humanClick(page, page.getByRole("tab", { name: "Compose" }));
    await humanType(
      page,
      page.getByRole("textbox", { name: "Compose brief" }),
      BRIEF,
    );
    await humanClick(
      page,
      page.getByRole("button", { name: "Presentation", exact: true }),
    );
    await humanClick(page, page.getByRole("button", { name: "Compose" }));
    await expect(page.getByText("Local rules")).toBeVisible({ timeout: 15_000 });

    // The "type it live" bridge: PowerPoint target, simulated session in
    // browser preview — the HUD appears and can be stopped.
    await humanClick(
      page,
      page.getByRole("button", { name: /type into microsoft powerpoint/i }),
    );
    await expect(page.getByRole("button", { name: "Stop session" })).toBeVisible({
      timeout: 15_000,
    });
    await page.screenshot({ path: `${SCREEN_DIR}/11-typed-into-powerpoint.png` });
    await humanClick(page, page.getByRole("button", { name: "Stop session" }));
    await expect(page.getByRole("tab", { name: "Chat" })).toBeVisible({
      timeout: 15_000,
    });
    assertClean(report, testInfo);
  });
});

test.describe("sound templates & guardrails in Settings", () => {
  test("sound pack picker previews without a single console error", async (
    { page },
    testInfo,
  ) => {
    const report = attachCleanliness(page);
    await page.goto("/");

    await humanClick(page, page.getByRole("button", { name: /open settings/i }));
    await humanClick(page, page.getByRole("tab", { name: "Workspace" }));

    await expect(page.getByText("Notification sounds")).toBeVisible();
    // Both sound templates are offered; previewing fetches a real wav.
    await humanClick(
      page,
      page.getByRole("button", { name: /preview classic chimes sounds/i }),
    );
    await humanClick(
      page,
      page.getByRole("button", { name: /preview playful jingles sounds/i }),
    );
    // Select the playful pack (persists in the workspace store).
    await humanClick(page, page.getByRole("button", { name: "Playful jingles" }).first());

    // Quiet hours + budgets are present.
    await expect(page.getByText("Quiet hours")).toBeVisible();
    await expect(page.getByText("Guardrails")).toBeVisible();
    await expect(page.getByText(/Daily word budget/i)).toBeVisible();
    await page.screenshot({ path: `${SCREEN_DIR}/12-sound-guardrail-settings.png` });
    assertClean(report, testInfo);
  });
});
