import { test, expect } from "@playwright/test";
import { humanClick, humanType } from "./human";
import { attachCleanliness, assertClean } from "./clean";

const SCREEN_DIR = "/home/z/my-project/download/e2e-screens";

const DRAFT = [
  "great question! This launch plan could potentially be a huge milestone.",
  "Revenue grew 18% in Q3. We must send the announcement email by Friday.",
].join("\n");

test.describe("custom user actions & background tasks", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
  });

  async function openActions(page: import("@playwright/test").Page) {
    await humanClick(
      page,
      page.getByRole("button", { name: /open actions and activity/i }),
    );
    await expect(
      page.getByRole("heading", { name: /actions & activity/i }),
    ).toBeVisible();
  }

  test("runs the built-in polish action end to end", async (
    { page },
    testInfo,
  ) => {
    const report = attachCleanliness(page);

    // Seed a draft in the Studio first.
    await humanClick(page, page.getByRole("tab", { name: "Studio" }));
    await page.getByPlaceholder(/Paste rough notes/i).fill(DRAFT);

    await openActions(page);
    await humanClick(
      page,
      page.getByRole("button", { name: /run action polish my draft/i }),
    );

    // The task card completes with progress and logs.
    await expect(page.getByText("Completed").first()).toBeVisible({
      timeout: 20_000,
    });

    // The toast notification appeared (notifications default on) — assert
    // it right away, it only lives a few seconds.
    await expect(
      page.getByText(/polish my draft. finished/i),
    ).toBeVisible();
    await page.screenshot({ path: `${SCREEN_DIR}/06-action-toast.png` });

    await humanClick(page, page.getByRole("button", { name: "Log" }).first());
    await expect(
      page.getByText(/all steps completed/i).first(),
    ).toBeVisible({ timeout: 15_000 });

    // The polish step really created a document and navigated to the Studio.
    await humanClick(page, page.getByRole("button", { name: /close/i }));
    await expect(
      page.getByRole("region", { name: "Document preview" }),
    ).toBeVisible();
    await expect(page.getByText("Local rules")).toBeVisible();
    await expect(page.getByRole("button", { name: "v1" })).toBeVisible();
    assertClean(report, testInfo);
  });

  test("creates a custom action and triggers it", async (
    { page },
    testInfo,
  ) => {
    const report = attachCleanliness(page);

    await openActions(page);
    await humanClick(page, page.getByRole("button", { name: /new action/i }));

    await humanType(
      page,
      page.getByLabel("Action name"),
      "Hop to chat",
    );
    // Add one navigate step that targets the chat workspace.
    await humanClick(
      page,
      page.getByRole("button", { name: /navigate/i, exact: true }),
    );
    await humanClick(page, page.getByText("chat", { exact: true }));

    await humanClick(page, page.getByRole("button", { name: /save action/i }));
    const card = page.locator("div", { hasText: "Hop to chat" }).filter({
      has: page.getByRole("button", { name: /run action hop to chat/i }),
    });
    await expect(card.first()).toBeVisible();

    await humanClick(
      page,
      page.getByRole("button", { name: /run action hop to chat/i }),
    );
    await expect(page.getByText("Completed").first()).toBeVisible({
      timeout: 20_000,
    });
    await page.screenshot({ path: `${SCREEN_DIR}/07-custom-action.png` });
    assertClean(report, testInfo);
  });

  test("fails honestly on prompt steps without a provider, and can retry", async (
    { page },
    testInfo,
  ) => {
    const report = attachCleanliness(page);

    await openActions(page);
    await humanClick(page, page.getByRole("button", { name: /new action/i }));
    await humanType(page, page.getByLabel("Action name"), "Ask the model");
    await humanClick(
      page,
      page.getByRole("button", { name: /run a prompt/i }),
    );
    await humanClick(page, page.getByRole("button", { name: /save action/i }));

    await humanClick(
      page,
      page.getByRole("button", { name: /run action ask the model/i }),
    );
    await expect(page.getByText("Failed").first()).toBeVisible({
      timeout: 20_000,
    });
    await expect(
      page.getByText(/no ai provider configured/i).first(),
    ).toBeVisible();

    // Retry control re-queues the task.
    await humanClick(
      page,
      page.getByRole("button", { name: /retry ask the model/i }),
    );
    await expect(page.getByText(/failed|queued|running/i).first()).toBeVisible();
    assertClean(report, testInfo);
  });
});
