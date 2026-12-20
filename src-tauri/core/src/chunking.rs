//! The large-document engine.
//!
//! Documents of 100,000+ words cannot be humanized in one shot. This module
//! splits them into **overlapping semantic chunks**: boundaries fall on
//! sentence and paragraph edges (never mid-sentence), consecutive chunks share
//! a controlled word-overlap so the humanizer always has local context, and
//! headings are detected and carried along so chapter structure survives.
//! Heading boundaries never inherit an overlap — a new chapter starts clean.

use serde::{Deserialize, Serialize};

/// Default target chunk size in words (comfortably fits a provider context).
pub const DEFAULT_CHUNK_WORDS: usize = 1200;

/// Default overlap between consecutive chunks in words.
pub const DEFAULT_OVERLAP_WORDS: usize = 120;

/// One semantic chunk of the source document.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Chunk {
    /// Zero-based chunk index.
    pub index: usize,
    /// The chunk text (overlap included at the start, when present).
    pub text: String,
    /// Heading that governs this chunk, if one was detected.
    pub heading: Option<String>,
    pub word_count: usize,
    /// How many leading words of this chunk overlap the previous chunk.
    pub overlaps_prev: usize,
}

/// Split `text` into sentence units (keeping punctuation, dropping empties).
pub fn split_sentences(text: &str) -> Vec<String> {
    let mut sentences = Vec::new();
    let mut current = String::new();
    for ch in text.chars() {
        current.push(ch);
        if matches!(ch, '.' | '!' | '?' | '\n') {
            let trimmed = current.trim();
            if !trimmed.is_empty() {
                sentences.push(trimmed.to_string());
            }
            current.clear();
        }
    }
    let tail = current.trim();
    if !tail.is_empty() {
        sentences.push(tail.to_string());
    }
    sentences
}

/// Heuristically decide whether a paragraph line is a heading.
pub fn is_heading(line: &str) -> bool {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return false;
    }
    // Markdown ATX headings: "# Chapter One"
    if trimmed.starts_with('#') && trimmed.len() < 120 {
        return true;
    }
    // Numbered chapter/section openers: "Chapter 4 — Sloths", "Part One".
    let lower = trimmed.to_lowercase();
    if (lower.starts_with("chapter") || lower.starts_with("section") || lower.starts_with("part "))
        && trimmed.len() < 100
    {
        return true;
    }
    if trimmed.chars().any(|c| c == '.' || c == ',' || c == ';') {
        return false;
    }
    // Short, punctuation-free lines in ALL CAPS are headings.
    let letters: Vec<char> = trimmed.chars().filter(|c| c.is_alphabetic()).collect();
    letters.len() >= 2 && trimmed.len() < 80 && letters.iter().all(|c| c.is_uppercase())
}

/// Strip a leading Markdown heading marker, e.g. `## Results` → `Results`.
pub fn heading_title(line: &str) -> String {
    line.trim()
        .trim_start_matches('#')
        .trim()
        .trim_end_matches(['-', '—', ':'])
        .trim()
        .to_string()
}

fn word_count(text: &str) -> usize {
    text.split_whitespace().count()
}

/// Split into paragraphs on blank lines.
pub fn split_paragraphs(text: &str) -> Vec<String> {
    let normalized = text.replace("\r\n", "\n");
    normalized
        .split("\n\n")
        .map(|p| p.trim().to_string())
        .filter(|p| !p.is_empty())
        .collect()
}

/// Split a document into overlapping semantic chunks.
///
/// * `target_words` — ideal chunk length; chunks close at sentence boundaries.
/// * `overlap_words` — number of trailing words of chunk *n* repeated at the
///   start of chunk *n+1*, so the humanizer keeps context continuity.
pub fn split_document(text: &str, target_words: usize, overlap_words: usize) -> Vec<Chunk> {
    let target = target_words.max(60);
    let overlap = overlap_words.min(target / 2);

    let mut chunks: Vec<Chunk> = Vec::new();
    let mut buf: Vec<String> = Vec::new();
    let mut buf_words = 0usize;
    let mut active_heading: Option<String> = None;
    // Overlap tail of the last flushed chunk, to prepend to the next one.
    let mut pending_seed: Option<String> = None;
    let mut pending_seed_words = 0usize;
    // How many words at the start of the current buffer came from the seed.
    let mut active_seed_words = 0usize;

    let flush = |buf: &mut Vec<String>,
                 buf_words: &mut usize,
                 active_seed_words: &mut usize,
                 heading: &Option<String>,
                 chunks: &mut Vec<Chunk>| {
        if buf.is_empty() {
            return;
        }
        chunks.push(Chunk {
            index: chunks.len(),
            text: buf.join(" "),
            heading: heading.clone(),
            word_count: *buf_words,
            overlaps_prev: *active_seed_words,
        });
        buf.clear();
        *buf_words = 0;
        *active_seed_words = 0;
    };

    for para in split_paragraphs(text) {
        let para = para.trim();
        if para.is_empty() {
            continue;
        }
        if is_heading(para) {
            // Headings close the current chunk; a new chapter starts clean,
            // so any pending overlap seed is discarded.
            flush(
                &mut buf,
                &mut buf_words,
                &mut active_seed_words,
                &active_heading,
                &mut chunks,
            );
            active_heading = Some(heading_title(para));
            pending_seed = None;
            pending_seed_words = 0;
            continue;
        }
        for sentence in split_sentences(para) {
            if buf.is_empty() {
                if let Some(seed) = pending_seed.take() {
                    buf.push(seed);
                    buf_words += pending_seed_words;
                    active_seed_words = pending_seed_words;
                    pending_seed_words = 0;
                }
            }
            let sw = word_count(&sentence).max(1);
            buf.push(sentence);
            buf_words += sw;
            if buf_words >= target {
                flush(
                    &mut buf,
                    &mut buf_words,
                    &mut active_seed_words,
                    &active_heading,
                    &mut chunks,
                );
                if overlap > 0 {
                    if let Some(tail) = tail_words(chunks.last().expect("just flushed"), overlap) {
                        let words = word_count(&tail);
                        pending_seed = Some(tail);
                        pending_seed_words = words;
                    }
                }
            }
        }
    }
    flush(
        &mut buf,
        &mut buf_words,
        &mut active_seed_words,
        &active_heading,
        &mut chunks,
    );

    // A blank document yields no chunks.
    if chunks.len() == 1 && chunks[0].word_count == 0 {
        return Vec::new();
    }
    chunks
}

fn tail_words(chunk: &Chunk, words: usize) -> Option<String> {
    let all: Vec<&str> = chunk.text.split_whitespace().collect();
    if all.len() <= words {
        return None; // chunk already fully covered by the next chunk's seed
    }
    Some(all[all.len() - words..].join(" "))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn words(n: usize) -> String {
        (0..n)
            .map(|i| format!("word{i}"))
            .collect::<Vec<_>>()
            .join(" ")
    }

    #[test]
    fn splits_sentences_at_enders() {
        let s = split_sentences("One. Two? Three! Tail");
        assert_eq!(s.len(), 4);
        assert_eq!(s[0], "One.");
        assert_eq!(s[3], "Tail");
    }

    #[test]
    fn detects_common_headings() {
        assert!(is_heading("# Introduction"));
        assert!(is_heading("## Chapter 2 — The Lab"));
        assert!(is_heading("RESULTS"));
        assert!(is_heading("Part One"));
        assert!(!is_heading("This is a normal sentence."));
        assert!(!is_heading(""));
        assert!(!is_heading(
            "A long line that clearly is a paragraph body, not a heading at all."
        ));
    }

    #[test]
    fn heading_titles_are_stripped() {
        assert_eq!(
            heading_title("## Chapter 2 — The Lab"),
            "Chapter 2 — The Lab"
        );
        assert_eq!(heading_title("RESULTS"), "RESULTS");
    }

    #[test]
    fn empty_document_yields_no_chunks() {
        assert!(split_document("   \n\n  ", 100, 10).is_empty());
    }

    #[test]
    fn single_sentence_single_chunk() {
        let chunks = split_document("Just one sentence here.", 1200, 120);
        assert_eq!(chunks.len(), 1);
        assert_eq!(chunks[0].word_count, 4);
        assert_eq!(chunks[0].overlaps_prev, 0);
    }

    #[test]
    fn chunks_never_split_mid_sentence_and_overlap() {
        let doc = format!("{}. {}. {}.", words(700), words(700), words(700));
        let chunks = split_document(&doc, 800, 80);
        assert!(
            chunks.len() >= 2,
            "expected multiple chunks, got {}",
            chunks.len()
        );
        for pair in chunks.windows(2) {
            let (a, b) = (&pair[0], &pair[1]);
            assert_eq!(b.overlaps_prev, 80);
            // The overlap seed must equal the previous chunk's tail words.
            let a_tail: Vec<&str> = a.text.split_whitespace().collect();
            let tail = a_tail[a_tail.len() - 80..].join(" ");
            let b_head: Vec<&str> = b.text.split_whitespace().collect();
            let head = b_head[..80].join(" ");
            assert_eq!(head, tail);
        }
        // Every chunk except the last reaches the target.
        for chunk in &chunks[..chunks.len() - 1] {
            assert!(
                chunk.word_count >= 800,
                "chunk too small: {}",
                chunk.word_count
            );
        }
    }

    #[test]
    fn headings_start_new_chunks_and_are_carried() {
        let mut doc = format!("{}\n\n", words(900));
        doc.push_str("# Chapter One\n\n");
        doc.push_str(&words(100));
        let chunks = split_document(&doc, 800, 50);
        assert!(chunks.len() >= 2);
        let chapter = chunks
            .iter()
            .find(|c| c.heading.as_deref() == Some("Chapter One"));
        assert!(chapter.is_some(), "heading must be carried into the chunk");
        // A new chapter never inherits an overlap from the previous chunk.
        let chapter = chapter.unwrap();
        assert_eq!(chapter.overlaps_prev, 0);
        // words(900) tail (e.g. word870) must not leak into the chapter chunk.
        assert!(!chapter.text.contains("word870"));
        assert!(chapter.text.starts_with("word0"));
    }

    #[test]
    fn hundred_thousand_word_document_is_fully_covered() {
        let paragraphs: Vec<String> = (0..1800)
            .map(|p| {
                format!(
                    "Paragraph {p} about sloths. {} They move slowly and live in trees. {} Indeed they do, and the forest is quiet. {}",
                    words(15),
                    words(15),
                    words(15)
                )
            })
            .collect();
        let doc = paragraphs.join("\n\n");
        assert!(doc.split_whitespace().count() > 100_000);

        let chunks = split_document(&doc, DEFAULT_CHUNK_WORDS, DEFAULT_OVERLAP_WORDS);
        assert!(
            chunks.len() >= 80,
            "expected ~90 chunks, got {}",
            chunks.len()
        );

        // Every chunk (except the last) is reasonably close to the target.
        for chunk in &chunks[..chunks.len() - 1] {
            assert!(chunk.word_count >= DEFAULT_CHUNK_WORDS);
            assert!(chunk.word_count < DEFAULT_CHUNK_WORDS * 2);
        }
        // No empty chunks, indices are sequential.
        for (i, chunk) in chunks.iter().enumerate() {
            assert_eq!(chunk.index, i);
            assert!(!chunk.text.trim().is_empty());
            assert!(chunk.word_count > 0);
        }
        // The first chunk starts with the document's first words.
        assert!(chunks[0].text.starts_with("Paragraph 0"));
        // The last chunk ends with the document's last word.
        let last_words: Vec<&str> = doc.split_whitespace().collect();
        assert!(chunks
            .last()
            .unwrap()
            .text
            .ends_with(last_words.last().unwrap()));
    }
}
