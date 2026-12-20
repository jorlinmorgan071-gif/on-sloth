import { describe, expect, it } from "vitest";
import {
  localRefine,
  countHumanizerSignals,
} from "./local-refine";
import { buildHumanizerRules, HUMANIZER_PROTECTIONS, HUMANIZER_PATTERNS } from "./rules";
import { presetById, REFINEMENT_PRESETS, DEFAULT_PRESET_ID } from "./presets";

describe("buildHumanizerRules", () => {
  it("returns nothing when off", () => {
    expect(buildHumanizerRules("off")).toBe("");
  });

  it("light strength carries the protections but not the patterns", () => {
    const light = buildHumanizerRules("light");
    expect(light).toContain("protect the text");
    expect(light).not.toContain("Not X but Y");
  });

  it("full strength carries protections and patterns", () => {
    const full = buildHumanizerRules("full");
    expect(full).toContain(HUMANIZER_PROTECTIONS.slice(0, 40));
    expect(full).toContain("Not X but Y");
    expect(full.length).toBeGreaterThan(HUMANIZER_PATTERNS.length);
  });
});

describe("refinement presets", () => {
  it("exposes the five presets with distinct tones", () => {
    expect(REFINEMENT_PRESETS.map((p) => p.id)).toEqual([
      "natural",
      "humanized",
      "executive",
      "concise",
      "warm",
    ]);
    const tones = new Set(REFINEMENT_PRESETS.map((p) => p.toneDirective));
    expect(tones.size).toBe(REFINEMENT_PRESETS.length);
  });

  it("falls back to the default preset for unknown ids", () => {
    expect(presetById("nope").id).toBe(DEFAULT_PRESET_ID);
    expect(presetById("executive").label).toBe("Executive");
  });
});

describe("localRefine", () => {
  it("removes chatbot residue even under light strength", () => {
    const { text, applied } = localRefine(
      'Great question! They moved the deadline to Thursday. I hope this helps.',
      "light",
    );
    expect(text.trim()).toBe("They moved the deadline to Thursday.");
    expect(applied).toContain("chat-residue");
  });

  it("never touches direct quotations", () => {
    const source = 'She said, "I could potentially not just dive in, but stay."';
    const { text } = localRefine(source, "full");
    expect(text).toContain('"I could potentially not just dive in, but stay."');
  });

  it("never touches fenced code blocks", () => {
    const source = "```\ncould potentially delve into\n```";
    const { text } = localRefine(source, "full");
    expect(text).toContain("could potentially delve into");
  });

  it("collapses stacked qualifiers", () => {
    const { text, applied } = localRefine(
      "This could potentially change the rollout.",
      "full",
    );
    expect(text).toBe("This could change the rollout.");
    expect(applied).toContain("stacked-qualifiers");
  });

  it("removes staged run-ups", () => {
    const { text } = localRefine(
      "I'm thrilled to announce that the export now works.",
      "full",
    );
    expect(text).toBe("The export now works.");
  });

  it("unwraps not-just-but-Y constructions", () => {
    const { text } = localRefine(
      "It's not just a faster build tool, but a workflow upgrade that saves hours.",
      "full",
    );
    expect(text).toBe("It's a workflow upgrade that saves hours.");
  });

  it("cuts one-line closers", () => {
    const { text } = localRefine(
      "We cut cold starts in half. That's the real win.",
      "full",
    );
    expect(text).toBe("We cut cold starts in half.");
  });

  it("replaces serves-as / boasts / features with plain verbs", () => {
    const { text } = localRefine(
      "The CLI serves as the main interface and features a retry queue.",
      "full",
    );
    expect(text).toBe("The CLI is the main interface and has a retry queue.");
  });

  it("replaces knowledge-limit disclaimers with the plain gap", () => {
    const { text } = localRefine(
      "Information about her early life is not publicly available, suggesting she prefers to maintain a low profile.",
      "full",
    );
    expect(text).toBe("The sources say nothing about her early life.");
  });

  it("breaks up dash storms", () => {
    const { text } = localRefine(
      "The rollout — delayed twice — starts Monday — assuming QA signs off.",
      "full",
    );
    expect(text).not.toContain(" — ");
    expect(text).toContain("starts Monday");
  });

  it("strips bold labels that repeat their item", () => {
    const { text } = localRefine(
      "- **Search:** Search now checks invoice numbers.\n- **Exports:** Exports include refunds.",
      "full",
    );
    expect(text).toContain("- Search now checks invoice numbers.");
    expect(text).toContain("- Exports include refunds.");
    expect(text).not.toContain("**Search:**");
  });

  it("keeps bold labels that carry information", () => {
    const source = "- **Risk:** Payment fails if the card expires mid-cycle.";
    const { text } = localRefine(source, "full");
    expect(text).toBe(source);
  });

  it("returns the text untouched when the strength is off", () => {
    const source = "Great question! This could potentially delve deeper.";
    expect(localRefine(source, "off")).toEqual({
      text: source,
      applied: [],
    });
  });
});

describe("countHumanizerSignals", () => {
  it("counts how many rules would fire", () => {
    const signals = countHumanizerSignals(
      "Great question! This could potentially be crucial. That's the real win.",
    );
    expect(signals).toBeGreaterThanOrEqual(3);
  });

  it("returns zero for already-clean text", () => {
    expect(countHumanizerSignals("They moved the deadline to Thursday.")).toBe(0);
  });
});
