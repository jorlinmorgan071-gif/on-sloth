import { test, expect } from "@playwright/test";
import { humanClick, humanType } from "./human";
import { attachCleanliness, assertClean } from "./clean";

const SCREEN_DIR = "/home/z/my-project/download/e2e-screens";

const ROUGH_DRAFT = [
  "great question! Our launch plan could potentially be a huge milestone.",
  "We cut cold starts in half. That's the real win.",
  "Revenue grew 18% in Q3, underscoring strong execution.",
  "",
  "- must send the announcement email",
  "- review the metrics dashboard",
].join("\n");

test.describe("Document Studio", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await humanClick(page, page.getByRole("tab", { name: "Studio" }));
    await expect(
      page.getByPlaceholder(/Paste rough notes/i),
    ).toBeVisible();
  });

  test("enhances a draft with the humanizer pipeline and shows a live preview", async (
    { page },
    testInfo,
  ) => {
    const report = attachCleanliness(page);

    await humanType(
      page,
      page.getByPlaceholder(/Paste rough notes/i),
      ROUGH_DRAFT,
    );

    // The AI-signal meter reacts to the pasted draft.
    await expect(page.getByText(/\d+ AI tells?/)).toBeVisible();

    // Enhance with the defaults (Humanized preset, Obsidian Executive theme).
    await humanClick(page, page.getByRole("button", { name: "Enhance" }));

    await expect(page.getByText("Local rules")).toBeVisible();
    const heading = page.getByRole("heading", { level: 1 }).first();
    await expect(heading).toBeVisible();
    // The humanizer rules really applied to the prose.
    await expect(page.getByRole("region", { name: "Document preview" })).not.toContainText(
      "could potentially",
    );
    await expect(page.getByRole("region", { name: "Document preview" })).toContainText(
      "send the announcement email",
    );
    // Takeaways callout + action list are present.
    await expect(page.getByText("Key takeaways")).toBeVisible();
    await expect(
      page.getByRole("heading", { name: /action items/i }),
    ).toBeVisible();
    await page.screenshot({ path: `${SCREEN_DIR}/04-studio-enhanced.png` });
    assertClean(report, testInfo);
  });

  test("switches themes, re-runs into a new version, and compares before/after", async (
    { page },
    testInfo,
  ) => {
    const report = attachCleanliness(page);

    await page
      .getByPlaceholder(/Paste rough notes/i)
      .fill(ROUGH_DRAFT);
    await humanClick(page, page.getByRole("button", { name: "Enhance" }));
    await expect(page.getByText("Local rules")).toBeVisible();
    await expect(page.getByRole("button", { name: "v1" })).toBeVisible();

    // Pick a different theme + preset and re-run.
    await humanClick(page, page.getByRole("button", { name: "Minimal Clean" }));
    await humanClick(
      page,
      page.getByRole("button", { name: "Executive", exact: true }),
    );
    await humanClick(page, page.getByRole("button", { name: "Re-run" }));
    await expect(page.getByRole("button", { name: "v2" })).toBeVisible();

    // Version chips switch the active render.
    await humanClick(page, page.getByRole("button", { name: "v1" }));
    await humanClick(page, page.getByRole("button", { name: "v2" }));

    // Before / After compare shows both panes.
    await humanClick(
      page,
      page.getByRole("button", { name: /before \/ after/i }),
    );
    await expect(page.getByText("Before — the original")).toBeVisible();
    await expect(
      page.getByText(/After — Minimal Clean/),
    ).toBeVisible();
    await page.screenshot({ path: `${SCREEN_DIR}/05-studio-compare.png` });
    assertClean(report, testInfo);
  });

  test("exports markdown, html and docx downloads", async (
    { page },
    testInfo,
  ) => {
    const report = attachCleanliness(page);

    await page
      .getByPlaceholder(/Paste rough notes/i)
      .fill(ROUGH_DRAFT);
    await humanClick(page, page.getByRole("button", { name: "Enhance" }));
    await expect(page.getByText("Local rules")).toBeVisible();

    const downloads: Array<[string, string]> = [];
    const grab = async (name: RegExp) => {
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        humanClick(page, page.getByRole("button", { name })),
      ]);
      downloads.push([await download.suggestedFilename(), name.source]);
    };

    await grab(/download as markdown/i);
    await grab(/download print-ready html/i);
    await grab(/download as docx/i);

    expect(downloads[0][0]).toMatch(/\.md$/);
    expect(downloads[1][0]).toMatch(/\.html$/);
    expect(downloads[2][0]).toMatch(/\.docx$/);
    assertClean(report, testInfo);
  });

  test("reads dropped drafts from the editor surface (docx fallback error is honest)", async (
    { page },
    testInfo,
  ) => {
    const report = attachCleanliness(page);

    // The upload control opens a file chooser; unsupported types surface a
    // readable inline notice instead of a silent failure.
    const chooser = page.waitForEvent("filechooser");
    await humanClick(page, page.getByRole("button", { name: "Upload" }));
    const chooserPage = await chooser;
    // Simulate choosing an unsupported file type through the chooser's input.
    await chooserPage.setFiles({
      name: "photo.png",
      mimeType: "image/png",
      buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
    });
    await expect(
      page.getByText(/drop a \.txt, \.md or \.docx file/i),
    ).toBeVisible();
    assertClean(report, testInfo);
  });
});
