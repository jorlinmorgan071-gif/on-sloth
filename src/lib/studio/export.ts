/**
 * Studio exporters: one-click copy, Markdown file, a fully self-contained
 * print-ready HTML document (theme palette embedded), and DOCX via the
 * lazily-imported `docx` writer. The DOCX module stays out of the main
 * bundle — it is only downloaded when a DOCX export is actually clicked.
 */
import { parseBlocks, type CalloutKind } from "./markdown";
import type { StudioTheme } from "./themes";

/** Escape text for embedding in HTML. */
function esc(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Inline markdown → inline HTML (escaped). */
function inlineHtml(text: string): string {
  return esc(text)
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*\s][^*]*)\*/g, "<em>$1</em>")
    .replace(/`([^`]+)`/g, "<code>$1</code>");
}

const CALLOUT_TITLES: Record<CalloutKind, string> = {
  KEY: "Key takeaways",
  NOTE: "Note",
  TIP: "Worth remembering",
  WARN: "Watch out",
};

/** Render the parsed block stream to an HTML string (theme-class free). */
export function markdownToHtmlBody(markdown: string): string {
  const out: string[] = [];
  for (const block of parseBlocks(markdown)) {
    switch (block.kind) {
      case "heading": {
        const level = Math.min(4, Math.max(1, block.level ?? 2));
        out.push(`<h${level}>${inlineHtml(block.text ?? "")}</h${level}>`);
        break;
      }
      case "paragraph":
        out.push(`<p>${inlineHtml(block.text ?? "")}</p>`);
        break;
      case "rule":
        out.push("<hr>");
        break;
      case "quote":
        out.push(`<blockquote>${inlineHtml(block.text ?? "")}</blockquote>`);
        break;
      case "callout": {
        const { kind, title, lines } = block.callout!;
        const bullets = lines.filter((l) => /^[-*+]\s+/.test(l)).map((l) => l.replace(/^[-*+]\s+/, ""));
        const plain = lines.filter((l) => !/^[-*+]\s+/.test(l) && l.trim());
        out.push(
          `<aside class="callout callout-${kind.toLowerCase()}"><div class="callout-title">${esc(
            title || CALLOUT_TITLES[kind],
          )}</div>${plain.map((l) => `<p>${inlineHtml(l)}</p>`).join("")}${
            bullets.length
              ? `<ul>${bullets.map((b) => `<li>${inlineHtml(b)}</li>`).join("")}</ul>`
              : ""
          }</aside>`,
        );
        break;
      }
      case "list": {
        const tag = block.ordered ? "ol" : "ul";
        const items = block
          .items!.map((item) => `<li>${inlineHtml(item)}</li>`)
          .join("");
        out.push(`<${tag}>${items}</${tag}>`);
        break;
      }
      case "table": {
        const [head, ...rows] = block.rows!;
        const thead = `<tr>${head.map((c) => `<th>${inlineHtml(c)}</th>`).join("")}</tr>`;
        const tbody = rows
          .map((row) => `<tr>${row.map((c) => `<td>${inlineHtml(c)}</td>`).join("")}</tr>`)
          .join("");
        out.push(`<table><thead>${thead}</thead><tbody>${tbody}</tbody></table>`);
        break;
      }
      case "code":
        out.push(`<pre><code>${esc(block.text ?? "")}</code></pre>`);
        break;
    }
  }
  return out.join("\n");
}

/** A complete, self-contained styled HTML document ready to print or save. */
export function buildStyledHtml(
  title: string,
  markdown: string,
  theme: StudioTheme,
): string {
  const p = theme.palette;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
  :root { color-scheme: ${p.page === "#0b0f1a" ? "dark" : "light"}; }
  body {
    margin: 0; background: ${p.page}; color: ${p.text};
    font: 16px/1.7 ui-sans-serif, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", sans-serif;
  }
  main { max-width: 46rem; margin: 0 auto; padding: 4rem 1.5rem 5rem; }
  h1, h2, h3, h4 { color: ${p.heading}; line-height: 1.25; }
  h1 { font-size: 2rem; margin: 0 0 1.25rem; }
  h2 { font-size: 1.35rem; margin: 2.2rem 0 0.8rem; }
  h3 { font-size: 1.12rem; margin: 1.8rem 0 0.6rem; }
  p { margin: 0.9rem 0; }
  a { color: ${p.accent}; }
  hr { border: none; border-top: 1px solid ${p.muted}40; margin: 2rem 0; }
  blockquote { border-left: 3px solid ${p.accent}80; margin: 1.2rem 0; padding: 0.2rem 0 0.2rem 1rem; color: ${p.muted}; font-style: italic; }
  code { font-family: ui-monospace, Menlo, Consolas, monospace; font-size: 0.88em; background: ${p.muted}1f; padding: 0.1em 0.35em; border-radius: 4px; }
  pre { background: ${p.page === "#0b0f1a" ? "#111827" : "#0f172a"}; color: #e2e8f0; padding: 1rem 1.1rem; border-radius: 10px; overflow-x: auto; }
  pre code { background: transparent; padding: 0; }
  ul, ol { margin: 0.9rem 0; padding-left: 1.5rem; }
  li { margin: 0.35rem 0; }
  table { border-collapse: collapse; width: 100%; margin: 1.2rem 0; font-size: 0.95em; }
  th, td { border-bottom: 1px solid ${p.muted}3d; padding: 0.55rem 0.75rem; text-align: left; }
  th { color: ${p.heading}; }
  .callout { border: 1px solid ${p.accent}4d; background: ${p.accent}14; border-radius: 10px; padding: 0.9rem 1.1rem; margin: 1.4rem 0; }
  .callout-title { font-weight: 600; color: ${p.accentText}; margin-bottom: 0.35rem; }
  .callout p { margin: 0.35rem 0; }
  .callout ul { margin: 0.35rem 0; }
  @media print {
    body { background: ${p.page === "#0b0f1a" ? "#fff" : p.page}; color: ${p.page === "#0b0f1a" ? "#111" : p.text}; }
    main { padding: 0.5in 0; }
    a { color: inherit; }
    .callout { border-color: #999; background: transparent; }
  }
</style>
</head>
<body>
<main>
${markdownToHtmlBody(markdown)}
</main>
</body>
</html>`;
}

// ------------------------------------------------------------- Downloads --

export function downloadFile(filename: string, mime: string, content: string | Blob): void {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = "noopener";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function safeFileName(title: string): string {
  return (
    title
      .trim()
      .replace(/[^\p{L}\p{N}\s._-]/gu, "")
      .replace(/\s+/g, "-")
      .slice(0, 60) || "document"
  );
}

export function exportMarkdownFile(title: string, markdown: string): void {
  downloadFile(`${safeFileName(title)}.md`, "text/markdown;charset=utf-8", markdown);
}

export function exportHtmlFile(title: string, markdown: string, theme: StudioTheme): void {
  downloadFile(
    `${safeFileName(title)}.html`,
    "text/html;charset=utf-8",
    buildStyledHtml(title, markdown, theme),
  );
}

/**
 * Flatten markdown into the plain prose the live typer writes into Word,
 * Excel or PowerPoint: headings lose their hashes but keep their line,
 * callouts become "Label:" lists, and formatting marks are stripped.
 */
export function markdownToPlainText(markdown: string): string {
  const lines: string[] = [];
  let inCode = false;
  for (const raw of markdown.replace(/\r\n/g, "\n").split("\n")) {
    if (raw.trim().startsWith("```")) {
      inCode = !inCode;
      lines.push("");
      continue;
    }
    if (inCode) {
      lines.push(raw);
      continue;
    }
    const line = raw
      .replace(/^#{1,6}\s+/, "")
      .replace(/^>\s*\[!(KEY|NOTE|TIP|WARN)\]\s*(.*)$/, "($2)")
      .replace(/^>\s?/, "")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/\*([^*]+)\*/g, "$1")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/^\|(.+)\|$/, (_m, row: string) =>
        row.split("|").map((c) => c.trim()).filter(Boolean).join(" — "))
      .replace(/^[-*+]\s+/, "• ")
      .replace(/^\s*\|\s*[\s:|-]+\|\s*$/, "");
    lines.push(line.trimEnd());
  }
  return lines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------ DOCX --

type DocxRun = { text: string; bold?: boolean; italics?: boolean; code?: boolean };

/** Split inline markdown into styled runs. */
function inlineRuns(text: string): DocxRun[] {
  const runs: DocxRun[] = [];
  const regex = /(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|`[^`]+`)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      runs.push({ text: text.slice(lastIndex, match.index) });
    }
    const token = match[0];
    if (token.startsWith("**")) runs.push({ text: token.slice(2, -2), bold: true });
    else if (token.startsWith("*")) runs.push({ text: token.slice(1, -1), italics: true });
    else runs.push({ text: token.slice(1, -1), code: true });
    lastIndex = match.index + token.length;
  }
  if (lastIndex < text.length) runs.push({ text: text.slice(lastIndex) });
  return runs.length > 0 ? runs : [{ text: "" }];
}

/**
 * Export the markdown document as DOCX. The `docx` writer is imported
 * lazily so it stays out of the first-paint bundle.
 */
export async function exportDocxFile(
  title: string,
  markdown: string,
  theme: StudioTheme,
): Promise<void> {
  const docx = await import("docx");
  const p = theme.palette;
  const hex = (color: string) => color.replace("#", "").toUpperCase();

  const paragraphs = [
    new docx.Paragraph({
      heading: docx.HeadingLevel.TITLE,
      children: [new docx.TextRun({ text: title, bold: true, color: hex(p.heading) })],
    }),
  ];

  for (const block of parseBlocks(markdown)) {
    const toRuns = (text: string) =>
      inlineRuns(text).map(
        (run) =>
          new docx.TextRun({
            text: run.text,
            bold: run.bold,
            italics: run.italics,
            font: run.code ? "Consolas" : undefined,
          }),
      );
    switch (block.kind) {
      case "heading": {
        const level =
          block.level === 1
            ? docx.HeadingLevel.HEADING_1
            : block.level === 2
              ? docx.HeadingLevel.HEADING_2
              : docx.HeadingLevel.HEADING_3;
        paragraphs.push(
          new docx.Paragraph({
            heading: level,
            children: [new docx.TextRun({ text: block.text ?? "", bold: true, color: hex(p.heading) })],
          }),
        );
        break;
      }
      case "paragraph":
        paragraphs.push(new docx.Paragraph({ children: toRuns(block.text ?? "") }));
        break;
      case "quote":
        paragraphs.push(
          new docx.Paragraph({
            indent: { left: 360 },
            children: inlineRuns(block.text ?? "").map(
              (run) =>
                new docx.TextRun({
                  text: run.text,
                  bold: run.bold,
                  italics: true,
                  font: run.code ? "Consolas" : undefined,
                }),
            ),
          }),
        );
        break;
      case "callout": {
        const { kind, title: calloutTitle, lines } = block.callout!;
        paragraphs.push(
          new docx.Paragraph({
            spacing: { before: 200 },
            children: [
              new docx.TextRun({ text: calloutTitle || CALLOUT_TITLES[kind], bold: true, color: hex(p.accentText) }),
            ],
          }),
        );
        for (const line of lines) {
          const bare = line.replace(/^[-*+]\s+/, "");
          if (!bare.trim()) continue;
          paragraphs.push(
            new docx.Paragraph({ bullet: { level: 0 }, children: toRuns(bare) }),
          );
        }
        break;
      }
      case "list":
        for (const [index, item] of (block.items ?? []).entries()) {
          const text = block.ordered ? `${index + 1}. ${item}` : item;
          paragraphs.push(new docx.Paragraph({ bullet: { level: 0 }, children: toRuns(text) }));
        }
        break;
      case "rule":
        paragraphs.push(new docx.Paragraph({ children: [new docx.TextRun({ text: "—" })] }));
        break;
      case "code":
        for (const line of (block.text ?? "").split("\n")) {
          paragraphs.push(
            new docx.Paragraph({
              children: [new docx.TextRun({ text: line, font: "Consolas", size: 20 })],
            }),
          );
        }
        break;
      case "table": {
        const rows = block.rows ?? [];
        if (rows.length === 0) break;
        const table = new docx.Table({
          width: { size: 100, type: docx.WidthType.PERCENTAGE },
          rows: rows.map(
            (row, rowIndex) =>
              new docx.TableRow({
                children: row.map(
                  (cell) =>
                    new docx.TableCell({
                      children: [
                        new docx.Paragraph({
                          children: [
                            new docx.TextRun({ text: cell, bold: rowIndex === 0 }),
                          ],
                        }),
                      ],
                    }),
                ),
              }),
          ),
        });
        // A table must be separated from paragraphs inside the children list.
        type DocxBlock = InstanceType<typeof docx.Paragraph> | InstanceType<typeof docx.Table>;
        (paragraphs as DocxBlock[]).push(table);
        break;
      }
    }
  }

  const document = new docx.Document({
    styles: {
      default: {
        document: {
          run: { color: hex(p.text), font: "Calibri", size: 22 },
        },
      },
    },
    sections: [{ children: paragraphs }],
  });

  const blob = await docx.Packer.toBlob(document);
  downloadFile(`${safeFileName(title)}.docx`, "application/vnd.openxmlformats-officedocument.wordprocessingml.document", blob);
}
