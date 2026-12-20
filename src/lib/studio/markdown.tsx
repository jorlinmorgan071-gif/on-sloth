/**
 * A small, safe markdown renderer for the Studio preview.
 *
 * Renders exactly the subset the enhancer emits — headings, paragraphs,
 * bold/italic/inline code, bullet and numbered lists, blockquote callouts
 * ([!KEY], [!NOTE], [!TIP], [!WARN]), tables, rules and code fences — as
 * React nodes styled by the active theme. No raw HTML is ever passed
 * through, so the preview can't inject markup.
 */
import type { ReactNode } from "react";
import {
  AlertTriangle,
  Info,
  Lightbulb,
  Sparkles,
} from "lucide-react";
import type { StudioTheme } from "./themes";
import { cn } from "../utils";

export type CalloutKind = "KEY" | "NOTE" | "TIP" | "WARN";

const CALLOUT_ICONS: Record<CalloutKind, ReactNode> = {
  KEY: <Lightbulb className="h-4 w-4 shrink-0" />,
  NOTE: <Info className="h-4 w-4 shrink-0" />,
  TIP: <Sparkles className="h-4 w-4 shrink-0" />,
  WARN: <AlertTriangle className="h-4 w-4 shrink-0" />,
};

const CALLOUT_LABELS: Record<CalloutKind, string> = {
  KEY: "Key takeaways",
  NOTE: "Note",
  TIP: "Worth remembering",
  WARN: "Watch out",
};

/** Parse inline **bold**, *italic* and `code` into React nodes. */
export function inlineNodes(text: string, keyPrefix: string): ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|`[^`]+`)/g);
  return parts.filter(Boolean).map((part, i) => {
    const key = `${keyPrefix}-${i}`;
    if (/^\*\*[^*]+\*\*$/.test(part)) return <strong key={key}>{part.slice(2, -2)}</strong>;
    if (/^\*[^*]+\*$/.test(part)) return <em key={key}>{part.slice(1, -1)}</em>;
    if (/^`[^`]+`$/.test(part)) {
      return (
        <code key={key} className="rounded bg-black/10 px-1.5 py-0.5 font-mono text-[0.85em] dark:bg-white/10">
          {part.slice(1, -1)}
        </code>
      );
    }
    return part;
  });
}

interface Block {
  kind: "heading" | "paragraph" | "callout" | "quote" | "list" | "table" | "code" | "rule";
  level?: number;
  text?: string;
  items?: string[];
  ordered?: boolean;
  callout?: { kind: CalloutKind; title: string; lines: string[] };
  rows?: string[][];
}

export function parseBlocks(markdown: string): Block[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Fenced code
    if (line.trim().startsWith("```")) {
      const code: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        code.push(lines[i]);
        i += 1;
      }
      i += 1; // closing fence
      blocks.push({ kind: "code", text: code.join("\n") });
      continue;
    }

    // Rule
    if (/^\s*(?:-{3,}|\*{3,})\s*$/.test(line)) {
      blocks.push({ kind: "rule" });
      i += 1;
      continue;
    }

    // Heading
    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      blocks.push({
        kind: "heading",
        level: heading[1].length,
        text: heading[2].trim(),
      });
      i += 1;
      continue;
    }

    // Callout (> [!KIND] …) — collects following `>` lines
    const calloutHeader = /^>\s*\[!(KEY|NOTE|TIP|WARN)\]\s*(.*)$/.exec(line);
    if (calloutHeader) {
      const kind = calloutHeader[1] as CalloutKind;
      const title = calloutHeader[2].trim() || CALLOUT_LABELS[kind];
      const calloutLines: string[] = [];
      i += 1;
      while (i < lines.length && /^>/.test(lines[i])) {
        calloutLines.push(lines[i].replace(/^>\s?/, ""));
        i += 1;
      }
      blocks.push({ kind: "callout", callout: { kind, title, lines: calloutLines } });
      continue;
    }

    // Plain blockquote
    if (/^>\s?/.test(line)) {
      const quote: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        quote.push(lines[i].replace(/^>\s?/, ""));
        i += 1;
      }
      blocks.push({ kind: "quote", text: quote.join(" ") });
      continue;
    }

    // Table
    if (/^\s*\|/.test(line) && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1] ?? "")) {
      const rows: string[][] = [];
      const splitRow = (row: string) =>
        row.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
      rows.push(splitRow(line));
      i += 2; // header + separator
      while (i < lines.length && /^\s*\|/.test(lines[i])) {
        rows.push(splitRow(lines[i]));
        i += 1;
      }
      blocks.push({ kind: "table", rows });
      continue;
    }

    // Lists
    if (/^(?:[-*+]|\d+[.)])\s+/.test(line)) {
      const ordered = /^\d+[.)]\s+/.test(line);
      const items: string[] = [];
      while (i < lines.length && /^(?:[-*+]|\d+[.)])\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^(?:[-*+]|\d+[.)])\s+/, ""));
        i += 1;
      }
      blocks.push({ kind: "list", items, ordered });
      continue;
    }

    // Paragraph — consecutive non-special lines
    const para: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(?:#{1,4}\s|>|\s*\||```|(?:[-*+]|\d+[.)])\s)/.test(lines[i])
    ) {
      para.push(lines[i].trim());
      i += 1;
    }
    blocks.push({ kind: "paragraph", text: para.join(" ") });
  }

  return blocks;
}

const HEADING_SIZES = [
  "text-[22px] font-bold mt-6 mb-3",
  "text-[17px] font-semibold mt-5 mb-2",
  "text-[15px] font-semibold mt-4 mb-2",
  "text-[14px] font-semibold mt-3 mb-1.5",
];

/** Theme-styled markdown preview. */
export function MarkdownPreview({
  markdown,
  theme,
  className,
}: {
  markdown: string;
  theme: StudioTheme;
  className?: string;
}) {
  const blocks = parseBlocks(markdown);
  return (
    <div className={cn("space-y-3", theme.preview.body, className)}>
      {blocks.map((block, index) => {
        const key = `block-${index}`;
        switch (block.kind) {
          case "heading": {
            const level = Math.min(4, Math.max(1, block.level ?? 2));
            const classes = cn(
              theme.preview.heading,
              level === 1 ? "text-[24px] font-bold mb-4" : HEADING_SIZES[level - 1],
              "first:mt-0",
            );
            // Real heading elements: readers (and screen readers) navigate by them.
            const content = inlineNodes(block.text ?? "", key);
            if (level === 1) return <h1 key={key} className={classes}>{content}</h1>;
            if (level === 2) return <h2 key={key} className={classes}>{content}</h2>;
            if (level === 3) return <h3 key={key} className={classes}>{content}</h3>;
            return <h4 key={key} className={classes}>{content}</h4>;
          }
          case "paragraph":
            return (
              <p key={key} className="leading-relaxed">
                {inlineNodes(block.text ?? "", key)}
              </p>
            );
          case "rule":
            return <hr key={key} className="border-current/15" />;
          case "quote":
            return (
              <blockquote key={key} className={theme.preview.quote}>
                {inlineNodes(block.text ?? "", key)}
              </blockquote>
            );
          case "callout": {
            const { kind, title, lines } = block.callout!;
            const bullets = lines.filter((l) => /^[-*+]\s+/.test(l)).map((l) => l.replace(/^[-*+]\s+/, ""));
            const plain = lines.filter((l) => !/^[-*+]\s+/.test(l) && l.trim());
            return (
              <div key={key} className={cn("space-y-2", theme.preview.callout)}>
                <div className="flex items-center gap-2 text-sm font-semibold">
                  {CALLOUT_ICONS[kind]}
                  {title}
                </div>
                {plain.map((line, li) => (
                  <p key={`${key}-p-${li}`} className="text-sm leading-relaxed">
                    {inlineNodes(line, `${key}-p-${li}`)}
                  </p>
                ))}
                {bullets.length > 0 && (
                  <ul className={cn("ml-4 list-disc space-y-1 text-sm", theme.preview.list)}>
                    {bullets.map((b, bi) => (
                      <li key={`${key}-li-${bi}`}>{inlineNodes(b, `${key}-li-${bi}`)}</li>
                    ))}
                  </ul>
                )}
              </div>
            );
          }
          case "list":
            return block.ordered ? (
              <ol key={key} className={cn("ml-5 list-decimal space-y-1.5")}>
                {block.items!.map((item, ii) => (
                  <li key={`${key}-${ii}`}>{inlineNodes(item, `${key}-${ii}`)}</li>
                ))}
              </ol>
            ) : (
              <ul key={key} className={cn("ml-5 list-disc space-y-1.5", theme.preview.list)}>
                {block.items!.map((item, ii) => (
                  <li key={`${key}-${ii}`}>{inlineNodes(item, `${key}-${ii}`)}</li>
                ))}
              </ul>
            );
          case "table":
            return (
              <div key={key} className="overflow-x-auto">
                <table className={cn("w-full border-collapse text-sm", theme.preview.table)}>
                  <thead>
                    <tr>
                      {block.rows![0].map((cell, ci) => (
                        <th key={`${key}-h-${ci}`} className="border-b px-3 py-2 text-left font-semibold">
                          {inlineNodes(cell, `${key}-h-${ci}`)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows!.slice(1).map((row, ri) => (
                      <tr key={`${key}-r-${ri}`}>
                        {row.map((cell, ci) => (
                          <td key={`${key}-r-${ri}-${ci}`} className="border-b px-3 py-2">
                            {inlineNodes(cell, `${key}-r-${ri}-${ci}`)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          case "code":
            return (
              <pre
                key={key}
                className="overflow-x-auto rounded-lg bg-black/80 p-3.5 font-mono text-xs leading-relaxed text-slate-200"
              >
                {block.text}
              </pre>
            );
          default:
            return null;
        }
      })}
    </div>
  );
}
