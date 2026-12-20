/**
 * Custom user actions: reusable, multi-step workflows the user can define,
 * save and trigger. A step is one of four kinds — a free-form prompt run
 * through the provider, a document-polish pass (the Studio pipeline), a
 * preset switch, or a navigation hop.
 */
import type { RefinementPresetId } from "../humanizer/presets";

export type ActionStepKind = "prompt" | "polish_document" | "apply_preset" | "navigate";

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
  }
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
