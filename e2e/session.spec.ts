import { test, expect } from "@playwright/test";
import { humanClick } from "./human";
import { attachCleanliness, assertClean } from "./clean";

const SCREEN_DIR = "/home/z/my-project/download/e2e-screens";

test.describe("live session choreography (simulated backend)", () => {
  test("loads a sample, starts a session, shows the HUD and completes", async (
    { page },
    testInfo,
  ) => {
    const report = attachCleanliness(page);
    await page.goto("/");

    // Load the built-in sample essay through the welcome CTA.
    await humanClick(
      page,
      page.getByRole("button", { name: /load a sample essay/i }),
    );

    // The analysis + setup chips appear (the browser-preview analyzer is
    // instant, so there is no spinner to catch).
    await expect(
      page.getByRole("button", { name: /start typing session/i }),
    ).toBeVisible({ timeout: 15_000 });
    // Let the chips' entrance springs settle so their positions are stable.
    await page.waitForTimeout(1600);

    // Fast-forward keeps the HUD alive for ~10s so the flow can be watched.
    await humanClick(page, page.getByRole("button", { name: "Fast-forward" }), {
      hoverFirst: false,
    });

    await humanClick(
      page,
      page.getByRole("button", { name: /start typing session/i }),
      { hoverFirst: false },
    );

    // The window morphs into the floating HUD with live progress.
    await expect(page.getByRole("button", { name: "Stop session" })).toBeVisible({
      timeout: 15_000,
    });
    await page.screenshot({ path: `${SCREEN_DIR}/08-hud-live.png` });

    // Stop the session from the HUD like a real user would.
    await humanClick(page, page.getByRole("button", { name: "Stop session" }));
    await expect(page.getByRole("tab", { name: "Chat" })).toBeVisible({
      timeout: 15_000,
    });
    await expect(
      page.getByRole("button", { name: /start typing session/i }),
    ).toBeVisible();

    // The past session now appears in the sidebar history.
    await expect(
      page.getByTitle(/resume this session/i).first(),
    ).toBeVisible();
    assertClean(report, testInfo);
  });

  test("stops mid-session, restarts immediately and stops again — no reload, no stuck state", async (
    { page },
    testInfo,
  ) => {
    const report = attachCleanliness(page);
    await page.goto("/");

    await humanClick(
      page,
      page.getByRole("button", { name: /load a sample essay/i }),
    );
    await expect(
      page.getByRole("button", { name: /start typing session/i }),
    ).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(1600);
    await humanClick(page, page.getByRole("button", { name: "Fast-forward" }), {
      hoverFirst: false,
    });
    await humanClick(
      page,
      page.getByRole("button", { name: /start typing session/i }),
      { hoverFirst: false },
    );
    await expect(page.getByRole("button", { name: "Stop session" })).toBeVisible({
      timeout: 15_000,
    });

    // Stop mid-session.
    await humanClick(page, page.getByRole("button", { name: "Stop session" }));
    await expect(page.getByRole("tab", { name: "Chat" })).toBeVisible({
      timeout: 15_000,
    });
    // The stop surfaces as a notification.
    await expect(page.getByText(/session stopped/i).first()).toBeVisible({
      timeout: 10_000,
    });

    // "Redo it" — a brand-new session starts right away, no reload.
    await humanClick(
      page,
      page.getByRole("button", { name: /start typing session/i }),
      { hoverFirst: false },
    );
    await expect(page.getByRole("button", { name: "Stop session" })).toBeVisible({
      timeout: 15_000,
    });
    await page.screenshot({ path: `${SCREEN_DIR}/13-restarted-after-stop.png` });

    // And it stops cleanly once more.
    await humanClick(page, page.getByRole("button", { name: "Stop session" }));
    await expect(page.getByRole("tab", { name: "Chat" })).toBeVisible({
      timeout: 15_000,
    });
    await expect(
      page.getByRole("button", { name: /start typing session/i }),
    ).toBeVisible();
    assertClean(report, testInfo);
  });

  test("an empty chat shows honest empty states, not dead clicks", async (
    { page },
    testInfo,
  ) => {
    const report = attachCleanliness(page);
    await page.goto("/");

    // The actions drawer has no tasks yet — a friendly empty state.
    await humanClick(
      page,
      page.getByRole("button", { name: /open actions and activity/i }),
    );
    await expect(page.getByText(/no tasks yet/i)).toBeVisible();
    await humanClick(page, page.getByRole("button", { name: /close/i }));

    // The sidebar shows the empty session history.
    await expect(
      page.getByText(/no sessions yet/i),
    ).toBeVisible();
    assertClean(report, testInfo);
  });
});
