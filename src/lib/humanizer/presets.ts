/**
 * Refinement presets — how strongly the humanizer rulebook applies and what
 * tone the result carries. Used by the Document Studio, custom user actions
 * and the workspace defaults.
 */
import type { RuleStrength } from "./rules";

export type RefinementPresetId =
  | "natural"
  | "humanized"
  | "executive"
  | "concise"
  | "warm";

export interface RefinementPreset {
  id: RefinementPresetId;
  label: string;
  /** One-line hint shown under the preset in the UI. */
  description: string;
  /** How much of the humanizer rulebook applies. */
  ruleStrength: RuleStrength;
  /** Extra tone directive appended to the refinement prompt. */
  toneDirective: string;
}

export const REFINEMENT_PRESETS: RefinementPreset[] = [
  {
    id: "natural",
    label: "Natural",
    description: "Light touch — only the obvious AI tells get fixed.",
    ruleStrength: "light",
    toneDirective:
      "Keep the writer's natural voice. Only fix clear AI tells; do not impose a new register.",
  },
  {
    id: "humanized",
    label: "Humanized",
    description: "The full humanizer rulebook — reads like a person wrote it.",
    ruleStrength: "full",
    toneDirective:
      "Make it read like a person wrote it thoughtfully. Keep the writer's rhythm, humor and uncertainty.",
  },
  {
    id: "executive",
    label: "Executive",
    description: "Boardroom brief — lead with the decision, keep every number.",
    ruleStrength: "full",
    toneDirective:
      "Boardroom register. Lead with the decision or the number. Crisp declaratives, no throat-clearing, keep all figures, dates and owners exact.",
  },
  {
    id: "concise",
    label: "Concise",
    description: "Every word earns its place.",
    ruleStrength: "full",
    toneDirective:
      "Cut every word that does not earn its place. Prefer short sentences. Keep facts, qualifiers that matter, and anything the reader must act on.",
  },
  {
    id: "warm",
    label: "Warm",
    description: "Personal and friendly, still free of AI tells.",
    ruleStrength: "light",
    toneDirective:
      "Warm, personal register. Use I and you where the relationship calls for it. Keep feelings and reactions; still remove AI tells and chat residue.",
  },
];

export const DEFAULT_PRESET_ID: RefinementPresetId = "humanized";

export function presetById(id: string): RefinementPreset {
  return REFINEMENT_PRESETS.find((p) => p.id === id) ?? REFINEMENT_PRESETS[1];
}
