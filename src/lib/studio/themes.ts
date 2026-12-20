/**
 * The four luxury document themes. Each theme drives three things: the
 * markdown directives the enhancer follows, the preview styling inside the
 * glass panel, and the accent palette used by the HTML/DOCX exporters.
 */

export type StudioThemeId =
  | "obsidian-executive"
  | "minimal-clean"
  | "academic"
  | "modern-brief";

export interface StudioTheme {
  id: StudioThemeId;
  label: string;
  description: string;
  /** Formatting directives appended to the enhancer prompt. */
  directives: string;
  /** Tailwind classes for the preview surface and its blocks. */
  preview: {
    surface: string;
    heading: string;
    body: string;
    callout: string;
    list: string;
    table: string;
    quote: string;
  };
  /** Export accents (hex) for the styled-HTML and DOCX writers. */
  palette: {
    page: string;
    text: string;
    accent: string;
    accentText: string;
    heading: string;
    muted: string;
  };
}

export const STUDIO_THEMES: StudioTheme[] = [
  {
    id: "obsidian-executive",
    label: "Obsidian Executive",
    description: "Dark boardroom brief — smoked paper, copper accents.",
    directives:
      "Obsidian Executive layout: a decisive title; a two-sentence opening that states the point; a [!KEY] callout with 3–4 takeaways (each a full sentence with its number); body sections with informative sentence-case headings; any comparison belongs in a table; close with a short action list.",
    preview: {
      surface:
        "bg-[#0b0f1a]/80 text-slate-200 border border-white/10 rounded-xl shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_20px_44px_-28px_rgba(0,0,0,0.8)]",
      heading: "text-amber-200/90 font-semibold tracking-tight",
      body: "text-slate-300/90 leading-relaxed",
      callout:
        "border border-amber-200/25 bg-amber-200/[0.06] rounded-lg px-4 py-3 text-amber-100/90",
      list: "text-slate-300/90 marker:text-amber-200/70",
      table: "text-slate-200 border-amber-200/20 divide-amber-200/10",
      quote: "border-l-2 border-amber-200/40 pl-4 italic text-slate-400",
    },
    palette: {
      page: "#0b0f1a",
      text: "#dbe3ee",
      accent: "#e3c188",
      accentText: "#f4e3c2",
      heading: "#eccfa1",
      muted: "#8d99ad",
    },
  },
  {
    id: "minimal-clean",
    label: "Minimal Clean",
    description: "Paper-white, one ink accent, generous whitespace.",
    directives:
      "Minimal Clean layout: a clear title; one short lead paragraph; the body in short sections under sentence-case headings; use lists only where items are genuinely parallel; no callouts or tables unless the content demands one; whitespace over decoration.",
    preview: {
      surface:
        "bg-white text-slate-700 border border-slate-200 rounded-xl shadow-[0_20px_44px_-30px_rgba(15,23,42,0.35)]",
      heading: "text-slate-900 font-semibold tracking-tight",
      body: "text-slate-600 leading-relaxed",
      callout:
        "border border-sky-200 bg-sky-50 rounded-lg px-4 py-3 text-sky-900",
      list: "text-slate-700 marker:text-sky-500",
      table: "text-slate-700 border-slate-200 divide-slate-100",
      quote: "border-l-2 border-slate-300 pl-4 italic text-slate-500",
    },
    palette: {
      page: "#ffffff",
      text: "#334155",
      accent: "#0284c7",
      accentText: "#075985",
      heading: "#0f172a",
      muted: "#64748b",
    },
  },
  {
    id: "academic",
    label: "Academic Presentation",
    description: "Serif formality with restrained navy accents.",
    directives:
      "Academic Presentation layout: a precise title; an abstract-style opening paragraph; numbered section headings (## 1. …); findings or arguments in measured prose; definitions or comparisons in a table where helpful; a [!NOTE] callout for caveats; a closing summary of conclusions.",
    preview: {
      surface:
        "bg-[#f8f7f2] text-stone-700 border border-stone-300/70 rounded-xl shadow-[0_20px_44px_-30px_rgba(41,37,36,0.4)]",
      heading: "text-stone-900 font-serif font-semibold",
      body: "text-stone-600 leading-relaxed",
      callout:
        "border border-indigo-200 bg-indigo-50 rounded-lg px-4 py-3 text-indigo-900",
      list: "text-stone-700 marker:text-indigo-400",
      table: "text-stone-700 border-stone-300 divide-stone-200",
      quote: "border-l-2 border-indigo-300 pl-4 italic text-stone-500",
    },
    palette: {
      page: "#f8f7f2",
      text: "#44403c",
      accent: "#4338ca",
      accentText: "#3730a3",
      heading: "#1c1917",
      muted: "#78716c",
    },
  },
  {
    id: "modern-brief",
    label: "Modern Brief",
    description: "Compact product-memo style, teal highlights.",
    directives:
      "Modern Brief layout: a working title; a one-paragraph summary up top; body under bold short headings (2–3 words each); bullets with concrete details, no filler words; a [!TIP] callout with the one thing to remember; finish with next steps as a checklist.",
    preview: {
      surface:
        "bg-slate-50 text-slate-700 border border-slate-200/80 rounded-xl shadow-[0_20px_44px_-30px_rgba(15,23,42,0.3)]",
      heading: "text-teal-700 font-semibold tracking-tight",
      body: "text-slate-600 leading-relaxed",
      callout:
        "border border-teal-200 bg-teal-50 rounded-lg px-4 py-3 text-teal-900",
      list: "text-slate-700 marker:text-teal-500",
      table: "text-slate-700 border-slate-200 divide-slate-100",
      quote: "border-l-2 border-teal-300 pl-4 italic text-slate-500",
    },
    palette: {
      page: "#f8fafc",
      text: "#334155",
      accent: "#0d9488",
      accentText: "#0f766e",
      heading: "#0f766e",
      muted: "#64748b",
    },
  },
];

export const DEFAULT_THEME_ID: StudioThemeId = "obsidian-executive";

export function themeById(id: string): StudioTheme {
  return STUDIO_THEMES.find((t) => t.id === id) ?? STUDIO_THEMES[0];
}
