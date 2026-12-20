/**
 * Custom user actions: reusable, multi-step workflows the user can define,
 * save and trigger. A step is one of four kinds — a free-form prompt run
 * through the provider, a document-polish pass (the Studio pipeline), a
 * preset switch, or a navigation hop.
 */
import type { RefinementPresetId } from "../humanizer/presets";
import type { ComposeLength, ComposeTypeId } from "../studio/compose";
import type { SkillId } from "../skills/skills";

export type ActionStepKind =
  | "prompt"
  | "polish_document"
  | "apply_preset"
  | "navigate"
  | "compose"
  | "skill";

export interface ActionStep {
  id: string;
  kind: ActionStepKind;
  /** prompt: the prompt template; `{input}` is replaced with the studio draft. */
  prompt?: string;
  /** polish_document / apply_preset: the humanizer preset to use. */
  presetId?: RefinementPresetId;
  /** polish_document: optional theme. */
  themeId?: string;
  /** navigate: where to go. */
  view?: "chat" | "studio";
  /** compose: the brief (defaults to the studio draft) and template. */
  brief?: string;
  composeType?: ComposeTypeId;
  composeLength?: ComposeLength;
  /** skill: which one-click skill to run. */
  skillId?: SkillId;
}

export interface UserAction {
  id: string;
  name: string;
  steps: ActionStep[];
  createdAtMs: number;
  runsCount: number;
  lastRunMs: number | null;
  /** Built-in starter actions can't be deleted. */
  builtIn?: boolean;
}

export const STEP_META: Record<
  ActionStepKind,
  { label: string; description: string }
> = {
  prompt: {
    label: "Run a prompt",
    description: "Send a custom prompt (with the current draft as {input}) through your provider.",
  },
  polish_document: {
    label: "Polish the draft",
    description: "Run the Studio enhancement pipeline over the current draft.",
  },
  apply_preset: {
    label: "Switch preset",
    description: "Select the humanizer preset for the next enhancement.",
  },
  navigate: {
    label: "Navigate",
    description: "Open the Chat workspace or the Document Studio.",
  },
  compose: {
    label: "Compose a document",
    description: "Draft a brand-new document from a brief — AI online, scaffold offline.",
  },
  skill: {
    label: "Run an AI skill",
    description: "Summarize, proofread, outline or tighten the current draft.",
  },
};

export function stepSummary(step: ActionStep): string {
  switch (step.kind) {
    case "prompt":
      return (step.prompt ?? "").slice(0, 48) || "Custom prompt";
    case "polish_document":
      return `Polish (${step.presetId ?? "humanized"})`;
    case "apply_preset":
      return `Preset → ${step.presetId ?? "humanized"}`;
    case "navigate":
      return `Go to ${step.view === "studio" ? "Studio" : "Chat"}`;
    case "compose":
      return `Compose ${(step.brief ?? "").slice(0, 32) || "from the draft"}`;
    case "skill":
      return `Skill → ${step.skillId ?? "summarize"}`;
  }
}

/** Sensible defaults for a newly added step of each kind. */
export function defaultStep(kind: ActionStepKind): ActionStep {
  const base: ActionStep = { id: uid("step"), kind };
  if (kind === "prompt") base.prompt = "Summarize {input} in three bullets.";
  if (kind === "polish_document") base.presetId = "humanized";
  if (kind === "apply_preset") base.presetId = "humanized";
  if (kind === "navigate") base.view = "studio";
  if (kind === "compose") {
    base.composeType = "memo";
    base.composeLength = "standard";
    base.brief = "";
  }
  if (kind === "skill") base.skillId = "summarize";
  return base;
}

export const uid = (prefix: string) =>
  `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** The actions shipped with the app — working examples, always available. */
export const BUILT_IN_ACTIONS: UserAction[] = [
  {
    id: "builtin-polish",
    name: "Polish my draft",
    steps: [
      { id: uid("step"), kind: "apply_preset", presetId: "humanized" },
      { id: uid("step"), kind: "polish_document", presetId: "humanized" },
      { id: uid("step"), kind: "navigate", view: "studio" },
    ],
    createdAtMs: 0,
    runsCount: 0,
    lastRunMs: null,
    builtIn: true,
  },
  {
    id: "builtin-executive",
    name: "Executive pass",
    steps: [
      { id: uid("step"), kind: "apply_preset", presetId: "executive" },
      { id: uid("step"), kind: "polish_document", presetId: "executive" },
      { id: uid("step"), kind: "navigate", view: "studio" },
    ],
    createdAtMs: 0,
    runsCount: 0,
    lastRunMs: null,
    builtIn: true,
  },
];
