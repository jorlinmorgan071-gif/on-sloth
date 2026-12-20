/**
 * The Document Studio refinement pipeline.
 *
 * Every enhancement runs through the humanizer rulebook (preset-selected
 * strength) plus the chosen theme's formatting directives. When a provider
 * is configured the rewrite goes through the model; otherwise — Local
 * mode, browser preview, or a provider failure — a deterministic local
 * structurer produces the same document shape so the feature always
 * returns something useful.
 */
import type { ProviderConfig } from "../../types";
import * as backend from "../backend";
import { presetById, type RefinementPreset } from "../humanizer/presets";
import { buildHumanizerRules } from "../humanizer/rules";
import { localRefine } from "../humanizer/local-refine";
import { themeById, type StudioTheme } from "./themes";

export type EnhanceEngine = "ai" | "local";

export interface EnhanceResult {
  markdown: string;
  engine: EnhanceEngine;
  /** Local rules that fired (local engine only). */
  appliedRules: string[];
}

/** Build the system + user prompts for the AI refinement. */
export function buildEnhanceMessages(
  text: string,
  preset: RefinementPreset,
  theme: StudioTheme,
): { system: string; user: string } {
  const rules = buildHumanizerRules(preset.ruleStrength);
  const system = [
    "You are GhostType's document editor. You transform rough notes and drafts into polished, well-structured markdown documents that read like a thoughtful person wrote them.",
    rules,
    `Tone: ${preset.toneDirective}`,
    `Theme: ${theme.label} — ${theme.directives}`,
    "Return ONLY the finished markdown document. No commentary, no markdown fences around the whole reply. Never mention that this is a rewrite or that rules were applied.",
  ]
    .filter(Boolean)
    .join("\n\n");
  const user = `Enhance this draft into the ${theme.label} format:\n\n---\n${text.trim()}\n---`;
  return { system, user };
}

/** Strip any whole-document fences a model may have added. */
function normalizeModelReply(reply: string): string {
  const trimmed = reply.trim();
  const fenced = /^```(?:markdown|md)?\s*\n([\s\S]*?)\n?```$/i.exec(trimmed);
  return (fenced ? fenced[1] : trimmed).trim();
}

// ------------------------------------------------------------ Local mode --

function sentencesOf(text: string): string[] {
  return text
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function titleCaseSentence(sentence: string): string {
  const first = sentence.charAt(0).toUpperCase();
  return first + sentence.slice(1);
}

function deriveTitle(cleaned: string): string {
  const heading = /^#{1,3}\s+(.+)$/m.exec(cleaned);
  if (heading) return heading[1].trim().replace(/[#*_`]/g, "");
  const first = sentencesOf(cleaned)[0] ?? "Untitled draft";
  if (first.length <= 72) return titleCaseSentence(first.replace(/[.]$/, ""));
  return titleCaseSentence(first.split(/\s+/).slice(0, 9).join(" "));
}

const ACTION_HINT =
  /^(?:must|should|need to|will|let'?s|we'?ll|prepare|review|send|check|schedule|confirm|book|order|write|call|email|follow up|decide|choose|plan)\b/i;

function isActionItem(line: string): boolean {
  const bare = line.replace(/^[-*+\d.)\s]+/, "").trim();
  return ACTION_HINT.test(bare);
}

/**
 * Deterministic structuring for local mode: title, lead, a [!KEY] takeaways
 * callout, body sections (original headings are preserved), and an action
 * list — with the humanizer's local rules applied to the prose.
 */
export function localEnhance(
  text: string,
  preset: RefinementPreset,
  theme: StudioTheme,
): { markdown: string; appliedRules: string[] } {
  const cleaned = text.replace(/\r\n/g, "\n").trim();
  if (!cleaned) return { markdown: "", appliedRules: [] };

  const applied = new Set<string>();
  // Refine the whole text once so the title and takeaways come from the
  // cleaned prose, not the raw residue.
  const refinedWhole = localRefine(cleaned, preset.ruleStrength);
  refinedWhole.applied.forEach((a) => applied.add(a));
  const title = deriveTitle(refinedWhole.text);

  // Split into blocks, keeping original headings and list lines intact.
  const blocks = cleaned.split(/\n{2,}/);
  const introParagraphs: string[] = [];
  const bodyBlocks: string[] = [];
  const actionItems: string[] = [];
  const calloutKind = theme.id === "academic" ? "NOTE" : theme.id === "modern-brief" ? "TIP" : "KEY";

  let sawHeading = false;
  blocks.forEach((rawBlock, index) => {
    const block = rawBlock.trim();
    if (!block) return;
    if (/^#{1,3}\s+/.test(block)) {
      sawHeading = true;
      const refined = localRefine(block, preset.ruleStrength);
      refined.applied.forEach((a) => applied.add(a));
      bodyBlocks.push(refined.text);
      return;
    }
    if (/^(?:[-*+]|\d+[.)])\s+/.test(block)) {
      const kept: string[] = [];
      for (const line of block.split("\n")) {
        const content = line.replace(/^(?:[-*+]|\d+[.)])\s+/, "").trim();
        if (!content) continue;
        const refined = localRefine(content, preset.ruleStrength);
        refined.applied.forEach((a) => applied.add(a));
        if (isActionItem(content)) {
          actionItems.push(refined.text);
        } else {
          kept.push(`- ${refined.text}`);
        }
      }
      if (kept.length > 0) bodyBlocks.push(kept.join("\n"));
      return;
    }
    const refined = localRefine(block, preset.ruleStrength);
    refined.applied.forEach((a) => applied.add(a));
    if (index <= 1 && !sawHeading && introParagraphs.length < 1) {
      introParagraphs.push(refined.text);
    } else {
      bodyBlocks.push(refined.text);
    }
  });

  // Takeaways: quantified or decisive sentences, capped at three.
  const takeaways = sentencesOf(refinedWhole.text)
    .filter((s) => /\d/.test(s) || /\b(?:must|should|decisive|key|deadline|launch|goal|result)\b/i.test(s))
    .slice(0, 3)
    .map((s) => (s.length > 130 ? `${s.slice(0, 127).trim()}…` : s));

  const parts: string[] = [`# ${title}`];
  if (introParagraphs.length > 0) parts.push(introParagraphs.join("\n\n"));
  if (takeaways.length > 0) {
    parts.push(
      [`> [!${calloutKind}] ${calloutKind === "KEY" ? "Key takeaways" : "Worth noting"}`,
        ...takeaways.map((t) => `> - ${t}`)].join("\n"),
    );
  }
  if (bodyBlocks.length > 0) {
    if (!sawHeading && !bodyBlocks[0].startsWith("#")) {
      parts.push("## The details");
    }
    parts.push(bodyBlocks.join("\n\n"));
  }
  if (actionItems.length > 0) {
    parts.push("## Action items");
    parts.push(actionItems.map((item) => `- ${item}`).join("\n"));
  }
  return { markdown: parts.join("\n\n"), appliedRules: [...applied] };
}

// ------------------------------------------------------------- The pipeline --

/**
 * Enhance a draft. Uses the configured provider when one is available and
 * its call succeeds; otherwise falls back to the deterministic local
 * structurer. Never throws — a local result always comes back.
 */
export async function enhanceDocument(
  text: string,
  presetId: string,
  themeId: string,
  provider: ProviderConfig | null,
): Promise<EnhanceResult> {
  const preset = presetById(presetId);
  const theme = themeById(themeId);
  if (provider) {
    const { system, user } = buildEnhanceMessages(text, preset, theme);
    try {
      const reply = await backend.completeText(provider, system, user, "humanizer", 4096);
      const markdown = normalizeModelReply(reply);
      if (markdown) return { markdown, engine: "ai", appliedRules: [] };
    } catch {
      /* provider unavailable — fall through to local */
    }
  }
  const local = localEnhance(text, preset, theme);
  return { ...local, engine: "local" };
}
