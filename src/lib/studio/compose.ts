/**
 * The AI Composer: brand-new documents from a brief — not a rewrite.
 *
 * Online, the provider drafts the piece under the humanizer rulebook (so
 * the first draft already reads like a person wrote it) plus the chosen
 * template's structure and the theme's layout. Offline — Local mode,
 * browser preview, provider failure, or the daily AI budget spent — a
 * deterministic scaffold builder assembles the same shape from the brief:
 * every section placed, the brief's own facts filled in, and clearly
 * marked lines showing exactly what the writer should add next.
 */
import type { ProviderConfig } from "../../types";
import * as backend from "../backend";
import { presetById } from "../humanizer/presets";
import { buildHumanizerRules } from "../humanizer/rules";
import { themeById, type StudioTheme } from "./themes";

export type ComposeTypeId =
  | "memo"
  | "announcement"
  | "meeting-agenda"
  | "project-update"
  | "email"
  | "presentation-outline";

export type ComposeLength = "short" | "standard" | "thorough";

export interface ComposeTemplate {
  id: ComposeTypeId;
  label: string;
  description: string;
  /** The section skeleton every composed piece of this type follows. */
  sections: string[];
  /** Extra directive for the AI path. */
  aiDirective: string;
  /**
   * Deterministic offline scaffold: the brief's own sentences placed into
   * the structure, with guidance lines for what a writer adds next.
   */
  scaffold: (brief: string) => string;
}

export type ComposeEngine = "ai" | "local";

export interface ComposeResult {
  markdown: string;
  engine: ComposeEngine;
}

const LENGTH_WORDS: Record<ComposeLength, [number, number]> = {
  short: [120, 180],
  standard: [280, 420],
  thorough: [500, 700],
};

function sentencesOf(text: string): string[] {
  return text
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function titleOfBrief(brief: string): string {
  const first = sentencesOf(brief)[0] ?? "New document";
  const words = first.replace(/[.]$/, "").split(/\s+/);
  return words.slice(0, 8).join(" ");
}

/** Pull the brief's factual sentences (numbers, dates, names) to reuse. */
function factsOf(brief: string): string[] {
  return sentencesOf(brief).filter(
    (s) => /\d|by|must|should|will|deadline|friday|monday|q[1-4]/i.test(s),
  );
}

export const COMPOSE_TEMPLATES: ComposeTemplate[] = [
  {
    id: "memo",
    label: "Memo",
    description: "A one-page internal memo: decision, context, next steps.",
    sections: ["Decision", "Context", "What changes", "Next steps"],
    aiDirective:
      "Memo layout: the decision in the first line; context in plain prose; a short 'What changes' list; dated next steps with owners.",
    scaffold: (brief) => {
      const facts = factsOf(brief);
      return [
        `## Decision`,
        sentencesOf(brief)[0] ?? "State the decision in one sentence.",
        ``,
        `## Context`,
        facts[1] ?? "Add one or two sentences of background the reader needs.",
        ``,
        `## What changes`,
        `- ${facts[2] ?? "Add the first thing that changes for the reader."}`,
        `- Add the second change here.`,
        ``,
        `## Next steps`,
        `- We confirm the timeline by Friday.`,
        `- Add the owner for the follow-up.`,
      ].join("\n");
    },
  },
  {
    id: "announcement",
    label: "Announcement",
    description: "News people actually want to read: the fact first.",
    sections: ["The news", "Why it matters", "What you get", "When"],
    aiDirective:
      "Announcement layout: the news in the first sentence; why it matters to this audience; a [!TIP] callout with the one thing to remember; timing at the end.",
    scaffold: (brief) => {
      const facts = factsOf(brief);
      return [
        sentencesOf(brief)[0] ?? "The announcement opens with the news itself.",
        ``,
        `## Why it matters`,
        facts[1] ?? "Add why this audience should care, in their terms.",
        ``,
        `> [!TIP] Worth remembering`,
        `> ${facts[2] ?? "Add the one sentence people should keep."}`,
        ``,
        `## When`,
        `- ${facts.find((f) => /\d/.test(f)) ?? "Add the date."}`,
        `- Add what happens next and when.`,
      ].join("\n");
    },
  },
  {
    id: "meeting-agenda",
    label: "Meeting agenda",
    description: "Time-boxed agenda with owners and outcomes.",
    sections: ["Purpose", "Agenda", "Preparation", "Outcomes"],
    aiDirective:
      "Agenda layout: the meeting's purpose in one sentence; a time-boxed agenda table (time, topic, owner); what to prepare; the outcomes wanted.",
    scaffold: (brief) => {
      const facts = factsOf(brief);
      return [
        `## Purpose`,
        sentencesOf(brief)[0] ?? "State the one outcome this meeting is for.",
        ``,
        `## Agenda`,
        `| Time | Topic | Owner |`,
        `| --- | --- | --- |`,
        `| 5 min | Welcome & purpose | Add owner |`,
        `| 20 min | ${facts[1]?.slice(0, 40) ?? "Main topic"} | Add owner |`,
        `| 15 min | Decisions & next steps | Add owner |`,
        ``,
        `## Preparation`,
        `- ${facts[2] ?? "Add the one thing to read or bring."}`,
        ``,
        `## Outcomes`,
        `- Add the decision this meeting must produce.`,
      ].join("\n");
    },
  },
  {
    id: "project-update",
    label: "Project update",
    description: "Status, risks and asks — the honest kind.",
    sections: ["Status", "Shipped", "Risks", "Asks"],
    aiDirective:
      "Project update layout: a two-sentence status; 'Shipped' as a bullet list of concrete things; risks stated plainly with their impact; specific asks with owners.",
    scaffold: (brief) => {
      const facts = factsOf(brief);
      return [
        `## Status`,
        sentencesOf(brief)[0] ?? "Summarize where the project stands in two sentences.",
        ``,
        `## Shipped`,
        `- ${facts[1] ?? "Add what moved since the last update."}`,
        `- Add the second shipped item.`,
        ``,
        `## Risks`,
        `- ${facts[2] ?? "Add the risk and what it blocks, in one line."}`,
        ``,
        `## Asks`,
        `- Add what you need from the reader, and by when.`,
      ].join("\n");
    },
  },
  {
    id: "email",
    label: "Email",
    description: "Short, human, gets to the point.",
    sections: ["Subject", "Body", "Ask", "Sign-off"],
    aiDirective:
      "Email layout: a 4–7 word subject line; a two-paragraph body that gets to the ask early; a single clear ask; a plain sign-off. No 'I hope this email finds you well'.",
    scaffold: (brief) => {
      const facts = factsOf(brief);
      return [
        `**Subject:** ${titleOfBrief(brief)}`,
        ``,
        sentencesOf(brief)[0] ?? "Open with the reason you're writing.",
        ``,
        facts[1] ?? "Add the one or two details the reader needs.",
        ``,
        `## Ask`,
        `${facts[2] ?? "State exactly what you need and by when."}`,
        ``,
        `Thanks,`,
        `Add your name`,
      ].join("\n");
    },
  },
  {
    id: "presentation-outline",
    label: "Presentation",
    description: "Slide-by-slide outline ready for PowerPoint.",
    sections: ["Deck", "Slides", "Talk track notes"],
    aiDirective:
      "Presentation outline layout: a deck title; one '## Slide N — Title' section per slide (6–10 slides) with 2–4 bullets each, each bullet a full thought; a closing slide with the single message to remember.",
    scaffold: (brief) => {
      const facts = factsOf(brief);
      return [
        `## Deck — ${titleOfBrief(brief)}`,
        ``,
        `## Slide 1 — Title`,
        `- ${titleOfBrief(brief)}`,
        `- Add the date and your name`,
        ``,
        `## Slide 2 — Why this matters`,
        `- ${facts[1] ?? "Add the problem or opportunity in one line."}`,
        ``,
        `## Slide 3 — The plan`,
        `- ${facts[2] ?? "Add the approach in one line."}`,
        `- Add the second pillar`,
        ``,
        `## Slide 4 — What we need`,
        `- Add the ask`,
        ``,
        `## Slide 5 — One thing to remember`,
        `- ${facts[0] ?? "Add the single takeaway."}`,
      ].join("\n");
    },
  },
];

export function templateById(id: string): ComposeTemplate {
  return COMPOSE_TEMPLATES.find((t) => t.id === id) ?? COMPOSE_TEMPLATES[0];
}

export function buildComposeMessages(
  brief: string,
  template: ComposeTemplate,
  length: ComposeLength,
  theme: StudioTheme,
): { system: string; user: string } {
  const preset = presetById("humanized");
  const [minWords, maxWords] = LENGTH_WORDS[length];
  const system = [
    "You are GhostType's composer. You write brand-new first drafts from a short brief — not rewrites. The reader should get a document they can send after one edit pass.",
    buildHumanizerRules(preset.ruleStrength),
    `Tone: ${preset.toneDirective}`,
    `Document type: ${template.label} — ${template.aiDirective}`,
    `Sections to follow: ${template.sections.join(", ")}.`,
    `Theme: ${theme.label} — ${theme.directives}`,
    `Length: ${minWords}–${maxWords} words. Use only facts from the brief; where the brief is silent, write the most reasonable neutral line the writer would immediately edit — never invent numbers, names or dates.`,
    "Return ONLY the markdown document. No commentary, no fences around the whole reply.",
  ]
    .filter(Boolean)
    .join("\n\n");
  const user = `Compose a ${template.label} from this brief:\n\n---\n${brief.trim()}\n---`;
  return { system, user };
}

/** Compose a document: AI when a provider answers, local scaffold otherwise. */
export async function composeDocument(
  brief: string,
  typeId: ComposeTypeId,
  length: ComposeLength,
  themeId: string,
  provider: ProviderConfig | null,
): Promise<ComposeResult> {
  const template = templateById(typeId);
  const theme = themeById(themeId);
  if (provider) {
    const { system, user } = buildComposeMessages(brief, template, length, theme);
    try {
      const reply = await backend.completeText(provider, system, user, "humanizer", 4096);
      const markdown = reply
        .trim()
        .replace(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n?```$/i, "$1")
        .trim();
      if (markdown) return { markdown, engine: "ai" };
    } catch {
      /* offline, budget spent, or provider failed — the scaffold answers */
    }
  }
  return {
    markdown: [`# ${titleOfBrief(brief)}`, "", template.scaffold(brief)].join("\n"),
    engine: "local",
  };
}
