/**
 * Local, deterministic refinement — a safe subset of the humanizer rulebook
 * (github.com/blader/humanizer, MIT) that runs without any provider: Local
 * mode, browser preview, and as a visible preview of what the rules do.
 *
 * Every rewrite is conservative: direct quotations and fenced code blocks
 * are never touched, and each applied rule is reported so callers can show
 * what changed.
 */
import type { RuleStrength } from "./rules";

export interface LocalRefineResult {
  text: string;
  /** Names of the rules that changed the text, in application order. */
  applied: string[];
}

interface Rule {
  name: string;
  /** Rules in the "light" set only fix chat residue + the loudest tells. */
  light?: boolean;
  apply: (text: string) => string;
}

const RULES: Rule[] = [
  {
    // §22 Chatbot residue
    name: "chat-residue",
    light: true,
    apply: (t) =>
      t
        .replace(
          /^(?:[>\-\s]*)(?:Great question!|Thanks for the question!|You'?re absolutely right!?[.]?)\s*/gim,
          "",
        )
        .replace(/\s*I hope this helps\.?\s*/gi, " ")
        .replace(
          /\s*(?:Want me to (?:go|dive) deeper\?|Let me know if you'?d like.*?|Happy to elaborate!?)\s*$/gim,
          "",
        ),
  },
  {
    // §23 Knowledge-limit disclaimers
    name: "knowledge-limits",
    apply: (t) =>
      t.replace(
        /Information about ([^.]+?) is not publicly available,? suggesting[^.]*\./gi,
        "The sources say nothing about $1.",
      ),
  },
  {
    // §4 Staged run-ups
    name: "staged-runups",
    apply: (t) =>
      t
        .replace(
          /^(?:I'?m|We'?re|I am|We are) thrilled to announce (?:that )?([a-z])/gim,
          (_m, first: string) => first.toUpperCase(),
        )
        .replace(
          /^(?:Let'?s dive in!?|Here'?s the thing:?|Here'?s what you need to know:?)\s*/gim,
          "",
        ),
  },
  {
    // §5 Arguing with no one
    name: "arguing-alone",
    apply: (t) =>
      t
        .replace(/^(?:I'?m|I am) not saying[^.]*\.\s*/gim, "")
        .replace(/^Don'?t get me wrong[.;]\s*/gim, ""),
  },
  {
    // §9 Stacked qualifiers
    name: "stacked-qualifiers",
    apply: (t) =>
      t
        .replace(/\bcould potentially\b/gi, "could")
        .replace(/\bcould possibly\b/gi, "could")
        .replace(/\bmay potentially\b/gi, "may")
        .replace(/\bmight arguably\b/gi, "might"),
  },
  {
    // §12 Overused AI words & filler openers
    name: "stock-words",
    apply: (t) =>
      t
        .replace(/\bdelve into\b/gi, "examine")
        .replace(/\bdelved into\b/gi, "examined")
        .replace(/\bdelve\b/gi, "examine")
        .replace(/\bIt'?s important to note that\b,?\s*/gi, "")
        .replace(/\bNeedless to say,?\s*/gi, "")
        .replace(/^Additionally,?\s*/gm, "")
        .replace(/^Moreover,?\s*/gm, "")
        .replace(/^Furthermore,?\s*/gm, ""),
  },
  {
    // §15 Shallow -ing tails
    name: "shallow-ing",
    apply: (t) =>
      t.replace(
        /\s*,?\s+(?:underscoring|highlighting|reflecting|showcasing|symbolizing)[^.]*(\.)/gi,
        "$1",
      ),
  },
  {
    // §18 Avoiding is/are/has
    name: "serves-as",
    apply: (t) =>
      t
        .replace(/\bserves as the\b/gi, "is the")
        .replace(/\bserves as an?\b/gi, "is a")
        .replace(/\bstands as an?\b/gi, "is a")
        .replace(/\bboasts\b/gi, "has")
        .replace(/\bfeatures an?\b/gi, "has a"),
  },
  {
    // §1 "not just X, but Y" (single-sentence form)
    name: "not-just-but",
    apply: (t) =>
      t.replace(
        /\b(?:is|are|was|were|it'?s|that'?s) not just [^,.;]{1,60}, but ([^.]+)/gi,
        (_m, rest: string) => `${_m.match(/^(?:is|are|was|were|it'?s|that'?s)/i)?.[0] ?? "It's"} ${rest}`,
      ),
  },
  {
    // §2 One-line closers
    name: "one-line-closers",
    apply: (t) =>
      t
        .replace(
          /\s*(?:That'?s the (?:real win|power of [^.]+)|Let that sink in)\.\s*$/gim,
          "",
        )
        .replace(
          /^\s*(?:Overall|Ultimately|In conclusion),?\s+/gim,
          "",
        ),
  },
  {
    // §3 Sayings that sound deep
    name: "deep-sayings",
    apply: (t) =>
      t
        .replace(/,?\s*at its core,?\s*/gi, " ")
        .replace(/\bthe currency of\b/gi, "the foundation of"),
  },
  {
    // §8 Dashes as the universal connector
    name: "dash-storms",
    apply: (t) =>
      t
        .split("\n")
        .map((line) =>
          (line.match(/ — /g) ?? []).length >= 2
            ? line.replaceAll(" — ", ", ")
            : line,
        )
        .join("\n"),
  },
  {
    // §19 Bold labels that repeat their item
    name: "bold-labels",
    apply: (t) =>
      t.replace(
        /^[-*] \*\*([^*]+):\*\*\s*(.+)$/gm,
        (match, label: string, rest: string) => {
          const labelCore = label.trim().toLowerCase().replace(/s$/, "");
          const restLower = rest.trim().toLowerCase();
          return restLower.startsWith(labelCore) ? `- ${rest}` : match;
        },
      ),
  },
  {
    // §20 Decorative headings (leading emoji + SHOUTING case)
    name: "decorative-headings",
    apply: (t) =>
      t
        .replace(/^(#{1,6})\s*[^\p{L}\p{N}\s]+\s*/gmu, "$1 ")
        .replace(
          /^(#{1,6}\s+)([A-Z][A-Z\s\d',:&-]{6,})$/gm,
          (_m, hash: string, title: string) =>
            `${hash}${title.charAt(0)}${title.slice(1).toLowerCase()}`,
        ),
  },
];

/** Rules that run even under the "light" strength. */
const LIGHT_RULE_NAMES = new Set(
  RULES.filter((r) => r.light).map((r) => r.name),
);

function applyOutsideQuotesAndCode(
  text: string,
  rule: (t: string) => string,
): string {
  // Never touch fenced code blocks.
  const parts = text.split(/(```[\s\S]*?```)/g);
  return parts
    .map((part) => {
      if (part.startsWith("```")) return part;
      // Apply the rule only outside double-quoted spans (direct quotations).
      const segments = part.split(/("(?:[^"\\]|\\.)*")/g);
      return segments
        .map((seg) => (seg.startsWith('"') ? seg : rule(seg)))
        .join("");
    })
    .join("");
}

/**
 * Run the local humanizer pass. `strength` mirrors the prompt-side setting:
 * "off" returns the text untouched, "light" runs only the residue rules.
 */
export function localRefine(
  text: string,
  strength: RuleStrength = "full",
): LocalRefineResult {
  const applied: string[] = [];
  let current = text;
  for (const rule of RULES) {
    if (strength === "off") break;
    if (strength === "light" && !LIGHT_RULE_NAMES.has(rule.name)) continue;
    const next = applyOutsideQuotesAndCode(current, rule.apply);
    if (next !== current) {
      applied.push(rule.name);
      current = next;
    }
  }
  return { text: current.trim(), applied };
}

/**
 * Count AI-tell signals in a text (how many rule matches are present).
 * Powers the Studio's "AI-signal meter" before/after badges.
 */
export function countHumanizerSignals(text: string): number {
  if (!text.trim()) return 0;
  let signals = 0;
  for (const rule of RULES) {
    const untouched = applyOutsideQuotesAndCode(text, rule.apply);
    if (untouched !== text) signals += 1;
  }
  return signals;
}
