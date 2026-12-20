import { describe, expect, it } from "vitest";
import {
  buildEnhanceMessages,
  enhanceDocument,
  localEnhance,
} from "./enhance";
import { STUDIO_THEMES, themeById, DEFAULT_THEME_ID } from "./themes";
import { parseBlocks, inlineNodes } from "./markdown";
import { markdownToHtmlBody, buildStyledHtml, safeFileName } from "./export";
import { presetById } from "../humanizer/presets";
import { render, screen } from "@testing-library/react";
import { MarkdownPreview } from "./markdown";

const ROUGH_DRAFT = `great question! Our launch plan could potentially be a huge milestone.
We cut cold starts in half. That's the real win.

- must send the announcement email
- review the metrics dashboard

Revenue grew 18% in Q3, underscoring strong execution.`;

describe("studio themes", () => {
  it("exposes the four luxury themes with palettes and directives", () => {
    expect(STUDIO_THEMES.map((t) => t.id)).toEqual([
      "obsidian-executive",
      "minimal-clean",
      "academic",
      "modern-brief",
    ]);
    for (const theme of STUDIO_THEMES) {
      expect(theme.directives.length).toBeGreaterThan(20);
      expect(theme.palette.accent).toMatch(/^#/);
      expect(theme.preview.surface).toContain("rounded-xl");
    }
  });

  it("falls back to the default theme for unknown ids", () => {
    expect(themeById("nope").id).toBe(DEFAULT_THEME_ID);
  });
});

describe("localEnhance", () => {
  const preset = presetById("humanized");
  const theme = themeById("obsidian-executive");

  it("builds a structured document with title, callout and actions", () => {
    const { markdown, appliedRules } = localEnhance(ROUGH_DRAFT, preset, theme);
    expect(markdown.startsWith("# ")).toBe(true);
    expect(markdown).toContain("> [!KEY]");
    expect(markdown).toContain("## Action items");
    expect(appliedRules.length).toBeGreaterThan(0);
  });

  it("runs the humanizer's local rules over the prose", () => {
    const { markdown } = localEnhance(ROUGH_DRAFT, preset, theme);
    expect(markdown).not.toContain("could potentially");
    expect(markdown).not.toContain("Great question");
    expect(markdown).not.toContain("That's the real win");
    expect(markdown).not.toContain("underscoring");
  });

  it("keeps the facts", () => {
    const { markdown } = localEnhance(ROUGH_DRAFT, preset, theme);
    expect(markdown).toContain("18%");
    expect(markdown).toContain("cold starts");
    expect(markdown).toContain("send the announcement email");
  });

  it("returns empty for empty input", () => {
    expect(localEnhance("   \n  ", preset, theme)).toEqual({
      markdown: "",
      appliedRules: [],
    });
  });

  it("uses the academic callout kind for the academic theme", () => {
    const { markdown } = localEnhance(
      "Revenue grew 18% in Q3.",
      presetById("executive"),
      themeById("academic"),
    );
    expect(markdown).toContain("> [!NOTE]");
  });
});

describe("buildEnhanceMessages", () => {
  it("embeds the humanizer rules, tone and theme directives", () => {
    const preset = presetById("executive");
    const theme = themeById("minimal-clean");
    const { system, user } = buildEnhanceMessages("draft text", preset, theme);
    expect(system).toContain("protect the text");
    expect(system).toContain("Boardroom register");
    expect(system).toContain("Minimal Clean layout");
    expect(user).toContain("draft text");
  });
});

describe("enhanceDocument", () => {
  it("falls back to the local engine without a provider", async () => {
    const result = await enhanceDocument(ROUGH_DRAFT, "humanized", "modern-brief", null);
    expect(result.engine).toBe("local");
    expect(result.markdown).toContain("# ");
  });

  it("falls back to local when the provider call fails (browser preview)", async () => {
    // No API key in tests: the completeText call rejects, the local pipeline answers.
    const provider = {
      id: "openai" as const,
      baseUrl: null,
      models: {
        analysis: "gpt-4o-mini",
        humanizer: "gpt-4o-mini",
        ocr: "gpt-4o-mini",
        spreadsheet: "gpt-4o-mini",
        fallback: null,
      },
      temperature: 0.7,
    };
    const result = await enhanceDocument(ROUGH_DRAFT, "concise", "academic", provider);
    expect(result.engine).toBe("local");
    expect(result.markdown).toContain("> [!NOTE]");
  });
});

describe("parseBlocks + MarkdownPreview", () => {
  it("parses headings, callouts, lists, tables and rules", () => {
    const md = [
      "# Title",
      "",
      "Intro paragraph with **bold** bits.",
      "",
      "> [!TIP] Worth remembering",
      "> - first",
      "> - second",
      "",
      "## Section",
      "",
      "- alpha",
      "- beta",
      "",
      "| A | B |",
      "| --- | --- |",
      "| 1 | 2 |",
      "",
      "---",
    ].join("\n");
    const blocks = parseBlocks(md);
    expect(blocks.map((b) => b.kind)).toEqual([
      "heading",
      "paragraph",
      "callout",
      "heading",
      "list",
      "table",
      "rule",
    ]);
    expect(blocks[2].callout?.kind).toBe("TIP");
    expect(blocks[2].callout?.lines).toEqual(["- first", "- second"]);
    expect(blocks[5].rows).toEqual([
      ["A", "B"],
      ["1", "2"],
    ]);
  });

  it("renders a themed preview without raw HTML passthrough", () => {
    const md = "# Hello <script>alert(1)</script>\n\nSome **bold** text.";
    render(<MarkdownPreview markdown={md} theme={themeById("minimal-clean")} />);
    expect(screen.getByText("Hello <script>alert(1)</script>")).toBeInTheDocument();
    expect(document.querySelector("script")).toBeNull();
    expect(screen.getByText("bold")).toBeInTheDocument();
  });
});

describe("inlineNodes", () => {
  it("tokenizes bold, italic and code", () => {
    const nodes = inlineNodes("a **b** *c* `d`", "k");
    expect(nodes).toHaveLength(6);
  });
});

describe("exporters", () => {
  it("renders the markdown body to HTML with escaping", () => {
    const html = markdownToHtmlBody("# Title\n\n<script>alert(1)</script> and **bold**");
    expect(html).toContain("<h1>Title</h1>");
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("<strong>bold</strong>");
  });

  it("renders callouts, lists and tables", () => {
    const html = markdownToHtmlBody(
      "> [!KEY] Key takeaways\n> - one\n\n- bullet\n\n| A | B |\n| --- | --- |\n| 1 | 2 |",
    );
    expect(html).toContain('class="callout');
    expect(html).toContain("<ul><li>one</li></ul>");
    expect(html).toContain("<th>A</th>");
    expect(html).toContain("<td>2</td>");
  });

  it("builds a self-contained themed HTML document", () => {
    const theme = themeById("obsidian-executive");
    const doc = buildStyledHtml("Board brief", "# Board brief\n\nContent.", theme);
    expect(doc).toContain("<!doctype html>");
    expect(doc).toContain(theme.palette.page);
    expect(doc).toContain("Board brief");
    expect(doc).toContain("@media print");
  });

  it("derives safe file names", () => {
    expect(safeFileName("Q3: the \"big\" review?")).not.toMatch(/["?:]/);
    expect(safeFileName("   ")).toBe("document");
  });
});
