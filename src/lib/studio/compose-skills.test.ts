import { beforeEach, describe, expect, it } from "vitest";
import {
  COMPOSE_TEMPLATES,
  composeDocument,
  buildComposeMessages,
  templateById,
} from "./compose";
import { SKILLS, runSkill, skillById } from "../skills/skills";
import { isQuietHours, SOUND_PACKS } from "../sounds";
import {
  bumpAiCall,
  bumpWords,
  GUARDRAILS,
  remainingAiCallsToday,
  todayUsage,
} from "../usage";
import { markdownToPlainText } from "./export";
import { themeById } from "./themes";

const BRIEF =
  "We're moving the Q3 launch to August 12 because QA needs two more weeks. Marketing needs the new date today. Budget stays at 40k.";

describe("compose templates", () => {
  it("exposes six document types with sections and scaffolds", () => {
    expect(COMPOSE_TEMPLATES.map((t) => t.id)).toEqual([
      "memo",
      "announcement",
      "meeting-agenda",
      "project-update",
      "email",
      "presentation-outline",
    ]);
    for (const template of COMPOSE_TEMPLATES) {
      expect(template.sections.length).toBeGreaterThanOrEqual(3);
      expect(template.scaffold(BRIEF).length).toBeGreaterThan(40);
    }
  });

  it("falls back to the memo template for unknown ids", () => {
    expect(templateById("nope").id).toBe("memo");
  });

  it("local scaffold keeps the brief's facts and marks what to add", () => {
    const markdown = templateById("memo").scaffold(BRIEF);
    expect(markdown).toContain("## Decision");
    expect(markdown).toContain("August 12");
    expect(markdown).toContain("Add ");
  });

  it("presentation scaffold is slide-structured", () => {
    const markdown = templateById("presentation-outline").scaffold(BRIEF);
    expect(markdown).toContain("## Slide 1 — Title");
    expect(markdown).toContain("## Slide 5 — One thing to remember");
  });
});

describe("composeDocument", () => {
  it("builds a local scaffold without a provider", async () => {
    const result = await composeDocument(BRIEF, "memo", "standard", "minimal-clean", null);
    expect(result.engine).toBe("local");
    expect(result.markdown).toContain("# ");
    expect(result.markdown).toContain("## Decision");
  });

  it("falls back to local when the provider call fails", async () => {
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
    const result = await composeDocument(BRIEF, "email", "short", "academic", provider);
    expect(result.engine).toBe("local");
    expect(result.markdown).toContain("**Subject:**");
  });

  it("prompts carry the humanizer rules and theme", () => {
    const { system } = buildComposeMessages(
      BRIEF,
      templateById("announcement"),
      "short",
      themeById("minimal-clean"),
    );
    expect(system).toContain("protect the text");
    expect(system).toContain("Announcement layout");
    expect(system).toContain("Minimal Clean layout");
  });
});

describe("AI skills", () => {
  it("exposes the four skills", () => {
    expect(SKILLS.map((s) => s.id)).toEqual(["summarize", "proofread", "outline", "tighten"]);
    expect(skillById("nope").id).toBe("summarize");
  });

  it("summarize picks key sentences and keeps numbers", async () => {
    const text =
      "Revenue grew 18% in Q3. The team hired two engineers. We moved offices in March because the lease ended. Nothing else happened.";
    const result = await runSkill(skillById("summarize"), text, null);
    expect(result.engine).toBe("local");
    expect(result.text).toContain("## Summary");
    expect(result.text).toContain("18%");
  });

  it("proofread applies the humanizer's local rules", async () => {
    const text = "This could potentially delve into the crucial details. That's the real win.";
    const result = await runSkill(skillById("proofread"), text, null);
    expect(result.text).not.toContain("could potentially");
    expect(result.text).not.toContain("That's the real win");
  });

  it("outline structures the piece", async () => {
    const text =
      "Launch planning. We ship in August.\n\nRisks and budget. QA needs two weeks and 40k stays.\n\nTeam. Two hires joined.";
    const result = await runSkill(skillById("outline"), text, null);
    expect(result.text).toContain("## Outline");
    expect(result.text).toMatch(/### \d/);
  });

  it("tighten removes wordy connectors", async () => {
    const text = "In order to proceed, the majority of checks are done at this point in time.";
    const result = await runSkill(skillById("tighten"), text, null);
    expect(result.text).toContain("To proceed");
    expect(result.text).toContain("most checks");
    expect(result.text).toContain("now");
  });
});

describe("quiet hours", () => {
  it("handles normal and overnight windows", () => {
    const at = (h: number, m = 0) => new Date(2026, 5, 10, h, m);
    expect(isQuietHours("22:00", "07:00", at(23))).toBe(true);
    expect(isQuietHours("22:00", "07:00", at(3))).toBe(true);
    expect(isQuietHours("22:00", "07:00", at(12))).toBe(false);
    expect(isQuietHours("12:00", "13:00", at(12, 30))).toBe(true);
    expect(isQuietHours("12:00", "13:00", at(13, 30))).toBe(false);
    expect(isQuietHours("09:00", "09:00", at(9))).toBe(false); // empty window
  });

  it("exposes the three sound templates", () => {
    expect(SOUND_PACKS.map((p) => p.id)).toEqual(["off", "classic", "playful"]);
  });
});

describe("usage guardrails", () => {
  beforeEach(() => {
    window.localStorage.setItem("gt.usage", JSON.stringify({ date: new Date().toISOString().slice(0, 10), aiCalls: 0, wordsTyped: 0 }));
  });

  it("counts AI calls and stops at the budget", () => {
    window.localStorage.setItem(
      "gt.usage",
      JSON.stringify({
        date: new Date().toISOString().slice(0, 10),
        aiCalls: GUARDRAILS.maxAiCallsPerDay,
        wordsTyped: 0,
      }),
    );
    expect(bumpAiCall()).toBe(false);
    expect(remainingAiCallsToday()).toBe(0);
  });

  it("caps words at the remaining budget", () => {
    expect(bumpWords(150)).toBe(150);
    expect(bumpWords(GUARDRAILS.maxWordsPerDay)).toBe(
      GUARDRAILS.maxWordsPerDay - 150,
    );
    expect(bumpWords(10)).toBe(0);
    expect(todayUsage().wordsTyped).toBe(GUARDRAILS.maxWordsPerDay);
  });

  it("resets when the stored record is from another day", () => {
    window.localStorage.setItem(
      "gt.usage",
      JSON.stringify({ date: "2000-01-01", aiCalls: 99, wordsTyped: 99 }),
    );
    expect(todayUsage().aiCalls).toBe(0);
  });
});

describe("markdownToPlainText", () => {
  it("flattens markdown for the live typer", () => {
    const md = [
      "# Title",
      "",
      "Some **bold** and *italic* and `code`.",
      "",
      "> [!KEY] Key takeaways",
      "> - first point",
      "",
      "- bullet one",
      "",
      "| A | B |",
      "| --- | --- |",
      "| 1 | 2 |",
    ].join("\n");
    const text = markdownToPlainText(md);
    expect(text).toContain("Title");
    expect(text).toContain("Some bold and italic and code.");
    expect(text).toContain("(Key takeaways)");
    expect(text).toContain("• first point");
    expect(text).toContain("• bullet one");
    expect(text).toContain("A — B");
    expect(text).not.toContain("#");
    expect(text).not.toContain("**");
  });
});
