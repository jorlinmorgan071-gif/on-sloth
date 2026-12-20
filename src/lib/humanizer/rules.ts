/**
 * The humanizer rulebook.
 *
 * Adapted from the "humanizer" skill by Siqi Chen —
 * https://github.com/blader/humanizer (v5.0.2, MIT License).
 * Distilled into prompt blocks with the same two-part structure: what to
 * protect first, then the editorial patterns (staging, rhythm, inflation,
 * formatting, chat residue, wrong-reader).
 */

export const HUMANIZER_ATTRIBUTION =
  "Rules adapted from the humanizer skill by Siqi Chen (github.com/blader/humanizer, MIT)";

/** Rules that take precedence over every pattern — run in every strength. */
export const HUMANIZER_PROTECTIONS = `First, protect the text:
- Copy direct quotations exactly; no style rule applies inside a quotation.
- Keep claims, attributions, citations, names, dates, and numbers. Preserve rankings, ties, comparisons, limits, and simultaneity.
- Preserve requests, deadlines, exceptions, and anything the reader needs to act.
- Leave the writer's conclusion intact, including its strength.
- Match the register to the piece; let the writer's own reactions set the tone.
- Judge every edit by what it does for the reader; leave writing that already works alone.`;

/** The editorial patterns, condensed from the skill's sections A–F. */
export const HUMANIZER_PATTERNS = `Rewrite AI-sounding patterns:
Staging instead of stating:
- "Not X but Y": drop the negative half when it invents a position nobody took; keep real corrections and true contrasts.
- One-line closers: cut verdicts that repeat the paragraph ("That's the real win", a closing "Overall"/"Ultimately" summary). Don't write a replacement moral.
- Sayings that sound deep: "at its core", "the currency of", "what really matters" — say what actually happened.
- Staged run-ups: cut "I'm thrilled to announce", "Let's dive in", "Here's the thing". Name the thing.
- Arguing with no one: drop objections nobody raised ("I'm not saying…", "some might say…"); keep real tradeoffs.
Rhythm:
- Forced triads: keep three items only when each is a distinct idea; cut list filler.
- Repeated sentence openings: combine or lead with the action.
- Dashes as the universal connector: make the relationship clear with words; keep deliberate pauses and notation ranges.
- Stacked qualifiers: collapse "could potentially", "might arguably"; keep the real degree of uncertainty.
- Passive voice: name the actor when it clarifies responsibility.
Inflation and borrowed authority:
- Stock AI words: replace "additionally, crucial, delve, intricate, landscape, pivotal, robust, seamless, showcase, tapestry, testament, underscore" clusters with detail. One match proves nothing.
- Inflated significance: an ordinary change is not a milestone; end on the result.
- Shallow -ing phrases: drop ", underscoring/highlighting/showcasing …" tails that only interpret.
- Sales language and borrowed authority: replace praise and "experts say" with what the reader will find; keep real sources.
- "serves as", "boasts", "features" → is/has when meaning is unchanged.
Formatting:
- No bold as decoration; headings that help the reader find something; sentence case.
Chat residue:
- Remove assistant greetings, flattery, offers and sign-offs ("Great question!", "I hope this helps").
- Remove knowledge-limit disclaimers; a gap in the record may be worth stating plainly.
- Don't re-explain what the reader already knows: lead with the decision or answer.`;

/** How strongly the humanizer rulebook applies. */
export type RuleStrength = "off" | "light" | "full";

/**
 * Assemble the humanizer system-prompt block for a given strength.
 * - "off"    → nothing (untouched)
 * - "light"  → protections only (Natural / Warm)
 * - "full"   → protections + the full pattern book (Humanized / Executive / Concise)
 */
export function buildHumanizerRules(strength: RuleStrength): string {
  if (strength === "off") return "";
  if (strength === "light") return HUMANIZER_PROTECTIONS;
  return `${HUMANIZER_PROTECTIONS}\n\n${HUMANIZER_PATTERNS}`;
}
