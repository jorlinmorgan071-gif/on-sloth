/**
 * One-click AI skills over the current draft: Summarize, Proofread,
 * Outline and Tighten. Every skill runs online through the configured
 * provider and offline through a deterministic local implementation, so
 * the buttons always do something useful.
 */
import type { ProviderConfig } from "../../types";
import * as backend from "../backend";
import { localRefine } from "../humanizer/local-refine";
import { presetById } from "../humanizer/presets";

export type SkillId = "summarize" | "proofread" | "outline" | "tighten";

export interface Skill {
  id: SkillId;
  label: string;
  description: string;
  /** Online: the system prompt for the provider. */
  system: string;
  /** Offline: the deterministic implementation. */
  runLocal: (text: string) => string;
}

function sentencesOf(text: string): string[] {
  return text
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Extractive scorer: keyword frequency against the whole text. */
function topSentences(text: string, count: number): string[] {
  const sentences = sentencesOf(text);
  if (sentences.length <= count) return sentences;
  const freq = new Map<string, number>();
  for (const word of text.toLowerCase().split(/[^a-z0-9]+/)) {
    if (word.length < 5) continue;
    freq.set(word, (freq.get(word) ?? 0) + 1);
  }
  return sentences
    .map((sentence, index) => {
      const words = sentence.toLowerCase().split(/[^a-z0-9]+/);
      const score =
        words.reduce((sum, w) => sum + (freq.get(w) ?? 0), 0) / Math.sqrt(words.length || 1) +
        (index === 0 ? 3 : 0); // the opening usually frames everything
      return { sentence, index, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, count)
    .sort((a, b) => a.index - b.index)
    .map((s) => s.sentence);
}

export const SKILLS: Skill[] = [
  {
    id: "summarize",
    label: "Summarize",
    description: "The key points, in order, no padding.",
    system:
      "Summarize the user's text as 3–5 bullet points, each a complete sentence, keeping every number and name. Order by importance. No preamble, no closing remarks.",
    runLocal: (text) => {
      const bullets = topSentences(text, 5);
      if (bullets.length === 0) return "";
      return [`## Summary`, ...bullets.map((b) => `- ${b}`)].join("\n");
    },
  },
  {
    id: "proofread",
    label: "Proofread",
    description: "Humanizer rules applied, nothing else changed.",
    system:
      "Proofread the user's text with the humanizer rules: remove AI tells and chat residue, fix grammar and rhythm, keep the meaning, voice, length and all facts exactly. Return ONLY the corrected text.",
    runLocal: (text) => localRefine(text, "full").text,
  },
  {
    id: "outline",
    label: "Outline",
    description: "A navigable skeleton of the piece.",
    system:
      "Turn the user's text into a markdown outline: one top title, ## sections named after the ideas in order, and 1–3 bullet notes per section. Capture every key point; add nothing new.",
    runLocal: (text) => {
      const blocks = text.replace(/\r\n/g, "\n").trim().split(/\n{2,}/);
      const parts: string[] = ["## Outline"];
      blocks.slice(0, 6).forEach((block, index) => {
        const first = sentencesOf(block)[0] ?? "";
        const heading = first.split(/\s+/).slice(0, 5).join(" ");
        parts.push(`### ${index + 1}. ${heading}`);
        for (const note of topSentences(block, 2)) {
          if (note !== first) parts.push(`- ${note.slice(0, 110)}`);
        }
      });
      return parts.join("\n");
    },
  },
  {
    id: "tighten",
    label: "Tighten",
    description: "Same meaning, fewer words.",
    system:
      "Tighten the user's text: cut every word that doesn't earn its place, prefer short sentences, merge near-duplicates. Keep all facts, qualifiers that matter, and anything the reader must act on. Return ONLY the tightened text.",
    runLocal: (text) => {
      const { text: refined } = localRefine(text, "full");
      const tightened = refined
        .split("\n")
        .map((line) =>
          line
            .replace(/\bin order to\b/gi, "to")
            .replace(/\bdue to the fact that\b/gi, "because")
            .replace(/\bat this point in time\b/gi, "now")
            .replace(/\bin the event that\b/gi, "if")
            .replace(/\bthe majority of\b/gi, "most")
            .replace(/\bwith regard to\b/gi, "about"),
        )
        .join("\n");
      // Replacements at a sentence start can de-capitalize it.
      return tightened.charAt(0).toUpperCase() + tightened.slice(1);
    },
  },
];

export function skillById(id: string): Skill {
  return SKILLS.find((s) => s.id === id) ?? SKILLS[0];
}

export interface SkillResult {
  text: string;
  engine: "ai" | "local";
}

/** Run a skill over a text — provider first, local always as the floor. */
export async function runSkill(
  skill: Skill,
  text: string,
  provider: ProviderConfig | null,
): Promise<SkillResult> {
  if (provider) {
    try {
      const reply = await backend.completeText(
        provider,
        skill.system,
        text.trim(),
        "humanizer",
        4096,
      );
      const clean = reply
        .trim()
        .replace(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n?```$/i, "$1")
        .trim();
      if (clean) return { text: clean, engine: "ai" };
    } catch {
      /* fall through to local */
    }
  }
  return { text: skill.runLocal(text), engine: "local" };
}

/** Which presets pair naturally with each skill (for the actions editor). */
export const SKILL_PRESET_HINT: Record<SkillId, string> = {
  summarize: "concise",
  proofread: "natural",
  outline: "executive",
  tighten: "concise",
};

export const DEFAULT_SKILL_PRESET = presetById("concise").id;
