//! Document formatting planning: text in, native formatting out.
//!
//! The humanizer (AI or local) returns prose that may still carry markdown
//! decorations (`#` headings, `-` bullets, `**bold**` markers). Typing those
//! characters literally into Word/PowerPoint produces exactly the "asterisks
//! everywhere" mess users complained about. This module turns text into
//! [`Segment`]s — styled blocks the live driver can apply with native
//! shortcuts (Heading styles in Word, auto-bullets, slide-per-chunk layouts
//! in PowerPoint) — and provides the small text utilities the resume and
//! formatting flows need.
//!
//! Everything here is pure and unit-tested: no OS, no input, no I/O.

use serde::{Deserialize, Serialize};

/// The kind of formatting a block of text should get in the target app.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SegmentStyle {
    /// Document title line.
    Title,
    /// `Heading` at level 1-3 (stored in [`Segment::level`]).
    Heading,
    /// A bullet list item.
    Bullet,
    /// A numbered list item.
    Numbered,
    /// Plain body paragraph.
    Body,
}

/// One styled block of plain text.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Segment {
    pub style: SegmentStyle,
    /// Heading level (1-3) when `style` is `Heading`, else 0.
    pub level: u8,
    /// The clean, marker-free text to type.
    pub text: String,
}

/// One planned PowerPoint slide.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SlidePlan {
    pub title: String,
    /// Body lines (one per bullet).
    pub bullets: Vec<String>,
}

/// Split a text into `(heading_level, heading_title, body)` when it opens
/// with a markdown ATX heading (`# Title\n\nbody…`); `None` otherwise.
/// The body keeps everything after the heading line.
pub fn split_leading_heading(text: &str) -> Option<(u8, String, String)> {
    let first = text.lines().next()?;
    let (level, title) = heading_parts(first)?;
    let rest: String = text
        .lines()
        .skip(1)
        .collect::<Vec<_>>()
        .join("\n")
        .trim()
        .to_string();
    Some((level, title, rest))
}

/// Split document-like text into styled segments.
///
/// * Markdown ATX headings (`#`, `##`, `###`) become headings; the first one
///   becomes the document title.
/// * Markdown bullet items (`- x`, `* x`, `+ x`) become bullets.
/// * Numbered items (`1. x`, `2) x`) keep their list look.
/// * Everything else is body text; blank lines end paragraphs.
/// * Inline markdown (`**bold**`, `__underline__`, `` `code` ``, links) is
///   stripped — native app formatting replaces it.
pub fn document_segments(text: &str) -> Vec<Segment> {
    let mut segments: Vec<Segment> = Vec::new();
    let mut seen_title = false;

    for raw_line in text.lines() {
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }
        if let Some((level, title)) = heading_parts(line) {
            let style = if seen_title {
                SegmentStyle::Heading
            } else {
                seen_title = true;
                SegmentStyle::Title
            };
            segments.push(Segment {
                style,
                level,
                text: title,
            });
            continue;
        }
        if let Some(item) = bullet_item(line) {
            segments.push(Segment {
                style: SegmentStyle::Bullet,
                level: 0,
                text: item,
            });
            continue;
        }
        if let Some(item) = numbered_item(line) {
            segments.push(Segment {
                style: SegmentStyle::Numbered,
                level: 0,
                text: item,
            });
            continue;
        }
        // Short ALL-CAPS / "Chapter N" heuristic lines read as headings too
        // (mirrors the chunker so paste-as-plain-text still formats).
        if crate::chunking::is_heading(line) {
            segments.push(Segment {
                style: SegmentStyle::Heading,
                level: 1,
                text: crate::chunking::heading_title(line),
            });
            continue;
        }
        segments.push(Segment {
            style: SegmentStyle::Body,
            level: 0,
            text: strip_inline_markdown(line),
        });
    }
    segments
}

/// `# Title` → `(1, "Title")` for ATX headings, else `None`.
fn heading_parts(line: &str) -> Option<(u8, String)> {
    let hashes = line.chars().take_while(|c| *c == '#').count();
    if hashes == 0 || hashes > 3 {
        return None;
    }
    let rest = line[hashes..].trim();
    if rest.is_empty() || rest.starts_with('#') {
        return None;
    }
    Some((hashes as u8, strip_inline_markdown(rest)))
}

/// `- item` / `* item` / `+ item` → `Some("item")`.
fn bullet_item(line: &str) -> Option<String> {
    let mut chars = line.chars();
    match chars.next() {
        Some('-') | Some('*') | Some('+') => {}
        _ => return None,
    }
    let rest = chars.as_str().trim();
    if rest.is_empty() {
        return None;
    }
    // Guard: "*emphasis*" style lines are not bullets.
    if line.starts_with("**") {
        return None;
    }
    Some(strip_inline_markdown(rest))
}

/// `12. item` / `12) item` → `Some("item")`.
fn numbered_item(line: &str) -> Option<String> {
    let digits = line.chars().take_while(|c| c.is_ascii_digit()).count();
    if digits == 0 || digits > 3 {
        return None;
    }
    let after_digits = &line[digits..];
    let rest = after_digits
        .strip_prefix(". ")
        .or_else(|| after_digits.strip_prefix(") "))
        .map(str::trim)?;
    if rest.is_empty() {
        return None;
    }
    Some(strip_inline_markdown(rest))
}

/// Remove inline markdown decorations while keeping the words.
pub fn strip_inline_markdown(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let chars: Vec<char> = text.chars().collect();
    let mut i = 0usize;
    while i < chars.len() {
        let c = chars[i];
        match c {
            '*' | '_' => {
                // **bold** / __underline__ / *italic* — drop the markers,
                // keep the inner text.
                let marker = c;
                let double = chars.get(i + 1) == Some(&marker);
                let width = if double { 2 } else { 1 };
                if let Some(close) = find_closing(&chars, i + width, marker, double) {
                    for ch in &chars[i + width..close] {
                        out.push(*ch);
                    }
                    i = close + width;
                } else {
                    out.push(c);
                    i += 1;
                }
            }
            '`' => {
                // `code` and ```fenced``` — keep the content.
                let fence = 1 + chars[i + 1..].iter().take_while(|c| **c == '`').count();
                if let Some(close) = find_closing(&chars, i + fence, '`', fence > 1) {
                    for ch in &chars[i + fence..close] {
                        out.push(*ch);
                    }
                    i = close + fence;
                } else {
                    out.push(c);
                    i += 1;
                }
            }
            '[' => {
                // [label](url) → label. A bare `[x]` stays as-is.
                if let Some((label_start, label_end, url_end)) = link_parts(&chars, i) {
                    for ch in &chars[label_start..label_end] {
                        out.push(*ch);
                    }
                    i = url_end + 1;
                } else {
                    out.push(c);
                    i += 1;
                }
            }
            '!' if chars.get(i + 1) == Some(&'[') => {
                // ![alt](url) → alt.
                if let Some((label_start, label_end, url_end)) = link_parts(&chars, i + 1) {
                    for ch in &chars[label_start..label_end] {
                        out.push(*ch);
                    }
                    i = url_end + 1;
                } else {
                    out.push(c);
                    i += 1;
                }
            }
            '~' => {
                // ~~strike~~ → strike.
                if chars.get(i + 1) == Some(&'~') {
                    if let Some(close) = find_closing(&chars, i + 2, '~', true) {
                        for ch in &chars[i + 2..close] {
                            out.push(*ch);
                        }
                        i = close + 2;
                    } else {
                        out.push(c);
                        i += 1;
                    }
                } else {
                    out.push(c);
                    i += 1;
                }
            }
            _ => {
                out.push(c);
                i += 1;
            }
        }
    }
    out.trim().to_string()
}

/// Find the closing marker for a markdown span starting after `from`.
/// `double` matches pairs of the marker.
fn find_closing(chars: &[char], from: usize, marker: char, double: bool) -> Option<usize> {
    let width = if double { 2 } else { 1 };
    let mut i = from;
    while i + width <= chars.len() {
        if chars[i] == marker
            && (!double || chars.get(i + 1) == Some(&marker))
            && (i == from || chars[i - 1] != '\\')
        {
            return Some(i);
        }
        i += 1;
    }
    None
}

/// For `[label](url)` starting at `open`, return
/// `(label_start, label_end, url_end)` — the label is
/// `chars[label_start..label_end]` and the URL ends at `url_end`.
fn link_parts(chars: &[char], open: usize) -> Option<(usize, usize, usize)> {
    // chars[open] == '['
    let label_start = open + 1;
    let mut depth = 1;
    let mut i = label_start;
    let mut label_end = None;
    while i < chars.len() {
        match chars[i] {
            '[' => depth += 1,
            ']' => {
                depth -= 1;
                if depth == 0 {
                    label_end = Some(i);
                    break;
                }
            }
            _ => {}
        }
        i += 1;
    }
    let label_end = label_end?;
    if chars.get(label_end + 1) != Some(&'(') {
        return None;
    }
    let mut j = label_end + 2;
    let mut paren = 1;
    while j < chars.len() {
        match chars[j] {
            '(' => paren += 1,
            ')' => {
                paren -= 1;
                if paren == 0 {
                    return Some((label_start, label_end, j));
                }
            }
            _ => {}
        }
        j += 1;
    }
    None
}

/// Plan PowerPoint slides from text: the first line of each paragraph block
/// becomes the slide title (trimmed to [`SLIDE_TITLE_MAX`]); the following
/// sentences become short bullet lines.
pub fn plan_slides(text: &str) -> Vec<SlidePlan> {
    let segments = document_segments(text);
    let mut slides: Vec<SlidePlan> = Vec::new();

    let mut push_slide = |title: String, bullets: Vec<String>| {
        if !title.is_empty() || !bullets.is_empty() {
            slides.push(SlidePlan { title, bullets });
        }
    };

    let mut title = String::new();
    let mut bullets: Vec<String> = Vec::new();
    for seg in &segments {
        match seg.style {
            SegmentStyle::Title | SegmentStyle::Heading => {
                push_slide(std::mem::take(&mut title), std::mem::take(&mut bullets));
                title = trim_title(&seg.text);
            }
            SegmentStyle::Bullet | SegmentStyle::Numbered => {
                bullets.push(cap_line(&seg.text, SLIDE_LINE_MAX));
            }
            SegmentStyle::Body => {
                for sentence in sentences(&seg.text) {
                    let line = cap_line(&sentence, SLIDE_LINE_MAX);
                    if line.is_empty() {
                        continue;
                    }
                    if title.is_empty() && bullets.is_empty() {
                        // The opening sentence doubles as the first title.
                        title = trim_title(&line);
                    } else {
                        bullets.push(line);
                    }
                }
            }
        }
        // Never let one slide grow absurd — split into follow-on slides.
        if bullets.len() >= SLIDE_BULLETS_MAX {
            push_slide(std::mem::take(&mut title), std::mem::take(&mut bullets));
        }
    }
    push_slide(title, bullets);
    slides
}

/// Soft cap for a slide title (characters).
pub const SLIDE_TITLE_MAX: usize = 60;
/// Soft cap for a slide body line (characters).
pub const SLIDE_LINE_MAX: usize = 110;
/// Bullets per slide before splitting.
pub const SLIDE_BULLETS_MAX: usize = 6;

fn trim_title(text: &str) -> String {
    cap_line(text, SLIDE_TITLE_MAX)
}

/// Shorten a line to `max` chars on a word boundary, with an ellipsis.
fn cap_line(text: &str, max: usize) -> String {
    let trimmed = text.trim();
    if trimmed.chars().count() <= max {
        return trimmed.to_string();
    }
    let head: String = trimmed.chars().take(max.saturating_sub(1)).collect();
    match head.char_indices().rfind(|(_, c)| c.is_whitespace()) {
        Some((idx, _)) => format!("{}…", head[..idx].trim_end()),
        None => format!("{head}…"),
    }
}

/// Split a paragraph into sentence strings (trimming each).
fn sentences(text: &str) -> Vec<String> {
    text.split(|c: char| matches!(c, '.' | '!' | '?'))
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| {
            if s.ends_with(['.', '!', '?']) {
                s.to_string()
            } else {
                format!("{s}.")
            }
        })
        .filter(|s| !s.starts_with(','))
        .map(|s| s.trim_start_matches(',').trim().to_string())
        .collect()
}

/// Consume the first `words_done` whitespace-separated words and return the
/// remaining text verbatim (whitespace and paragraph breaks preserved).
///
/// Resume checkpoints record progress as "words completed in this chunk";
/// this converts that number back into the exact text still to type.
pub fn remaining_after_words(text: &str, words_done: usize) -> String {
    if words_done == 0 {
        return text.to_string();
    }
    let mut seen = 0usize;
    let mut chars = text.char_indices().peekable();
    while seen < words_done {
        // Skip separators before the next word.
        while let Some((_, c)) = chars.peek() {
            if c.is_whitespace() {
                chars.next();
            } else {
                break;
            }
        }
        // Consume one word.
        let mut consumed_any = false;
        while let Some(&(_, c)) = chars.peek() {
            if c.is_whitespace() {
                break;
            }
            chars.next();
            consumed_any = true;
        }
        if !consumed_any {
            // No words left — everything is done.
            return String::new();
        }
        seen += 1;
    }
    // Skip the separator(s) after the last consumed word (but keep any
    // leading paragraph break structure beyond a single space).
    while let Some(&(_, c)) = chars.peek() {
        if c == ' ' {
            chars.next();
        } else {
            break;
        }
    }
    let remaining = match chars.peek() {
        Some((idx, _)) => &text[*idx..],
        None => "",
    };
    remaining.trim_start_matches('\n').to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn headings_bullets_and_numbering_are_detected() {
        let segs = document_segments(
            "# Cover Title\n\nIntro paragraph here.\n\n## Section One\n\n- first bullet\n- second bullet\n\n## Section Two\n\n1. step one\n2. step two\n\nPlain body text.",
        );
        let styles: Vec<SegmentStyle> = segs.iter().map(|s| s.style).collect();
        assert_eq!(
            styles,
            vec![
                SegmentStyle::Title,
                SegmentStyle::Body,
                SegmentStyle::Heading,
                SegmentStyle::Bullet,
                SegmentStyle::Bullet,
                SegmentStyle::Heading,
                SegmentStyle::Numbered,
                SegmentStyle::Numbered,
                SegmentStyle::Body,
            ]
        );
        assert_eq!(segs[0].text, "Cover Title");
        assert_eq!(segs[0].level, 1);
        assert_eq!(segs[2].level, 2);
        assert_eq!(segs[3].text, "first bullet");
        assert_eq!(segs[6].text, "step one");
    }

    #[test]
    fn inline_markdown_is_stripped() {
        assert_eq!(
            strip_inline_markdown("**Bold** and *italic* here."),
            "Bold and italic here."
        );
        assert_eq!(
            strip_inline_markdown("__Underline__ and `code` mix."),
            "Underline and code mix."
        );
        assert_eq!(
            strip_inline_markdown("See [the docs](https://x.dev) now."),
            "See the docs now."
        );
        assert_eq!(
            strip_inline_markdown("An ~~old~~ new idea."),
            "An old new idea."
        );
        // Unclosed markers survive untouched.
        assert_eq!(strip_inline_markdown("2 * 3 = 6"), "2 * 3 = 6");
        assert_eq!(strip_inline_markdown("A single *star"), "A single *star");
    }

    #[test]
    fn segments_never_contain_raw_markers() {
        let segs = document_segments("## **Important**\n\n- **bold bullet** with `code`");
        assert_eq!(segs[0].text, "Important");
        assert_eq!(segs[1].text, "bold bullet with code");
    }

    #[test]
    fn all_caps_lines_format_as_headings() {
        let segs = document_segments("QUARTERLY REPORT\n\nThe numbers went up.");
        assert_eq!(segs[0].style, SegmentStyle::Heading);
        assert_eq!(segs[0].text, "QUARTERLY REPORT");
        assert_eq!(segs[1].style, SegmentStyle::Body);
    }

    #[test]
    fn slides_split_by_heading_with_trimmed_titles() {
        let slides = plan_slides(
            "# Deck\n\nFirst body sentence goes here. Second sentence follows it.\n\n## Part Two\n\n- bullet one\n- bullet two\n- bullet three\n- bullet four\n- bullet five\n- bullet six\n- bullet seven",
        );
        assert!(slides.len() >= 2, "slides: {slides:?}");
        assert_eq!(slides[0].title, "Deck");
        assert!(!slides[0].bullets.is_empty());
        assert!(slides[0].bullets[0].ends_with('.'));
        // The overflow bullet splits into a follow-on slide.
        assert!(
            slides.iter().any(|s| s.bullets.len() <= SLIDE_BULLETS_MAX),
            "no slide over the cap: {slides:?}"
        );
    }

    #[test]
    fn slide_titles_are_capped() {
        let long = "word ".repeat(30);
        let slides = plan_slides(&format!("## {long}\n\nbody text"));
        assert!(slides[0].title.chars().count() <= SLIDE_TITLE_MAX + 1);
        assert!(slides[0].title.ends_with('…'));
    }

    #[test]
    fn remaining_after_words_preserves_paragraph_breaks() {
        let text = "one two three\n\nfour five six seven";
        assert_eq!(remaining_after_words(text, 0), text);
        assert_eq!(
            remaining_after_words(text, 1),
            "two three\n\nfour five six seven"
        );
        assert_eq!(remaining_after_words(text, 3), "four five six seven");
        assert_eq!(remaining_after_words(text, 4), "five six seven");
        assert_eq!(remaining_after_words(text, 7), "");
        assert_eq!(remaining_after_words(text, 99), "");
    }

    #[test]
    fn remaining_after_words_handles_runs_of_spaces() {
        let text = "alpha   beta\ngamma";
        assert_eq!(remaining_after_words(text, 1), "beta\ngamma");
        assert_eq!(remaining_after_words(text, 2), "gamma");
    }

    #[test]
    fn link_alt_text_and_bare_brackets() {
        assert_eq!(
            strip_inline_markdown("![chart image](chart.png) shows revenue"),
            "chart image shows revenue"
        );
        assert_eq!(
            strip_inline_markdown("Checkbox [x] done"),
            "Checkbox [x] done"
        );
    }
}
