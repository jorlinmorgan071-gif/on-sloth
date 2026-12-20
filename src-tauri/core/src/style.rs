//! Voice styles, style fingerprints and the local humanizer fallback.
//!
//! Two things live here:
//!
//! 1. The **style machinery** used by the AI humanizer: per-voice prompt
//!    descriptions, a [`StyleFingerprint`] extracted from a user writing
//!    sample (for Style Clone), and the [`StyleSheet`] — the living
//!    terminology/tone sheet that keeps chapter 40 in the same voice as
//!    chapter 1 across a 100k-word document.
//! 2. A **rule-based local humanizer** so the app still works (visibly,
//!    deterministically, offline) when no AI provider is connected. It is
//!    intentionally simple; the real rewriting quality comes from providers.

use crate::rng::Rng;
use crate::types::{TextStats, VoiceStyle};
use serde::{Deserialize, Serialize};

/// Statistical fingerprint of a writing sample.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StyleFingerprint {
    pub avg_sentence_len: f64,
    pub stdev_sentence_len: f64,
    pub avg_word_len: f64,
    pub contraction_rate: f64,
    pub exclam_ratio: f64,
    pub question_ratio: f64,
    pub avg_paragraph_sentences: f64,
}

/// The living style/terminology sheet carried across every chunk of a
/// long document so the final chapter matches the first.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StyleSheet {
    /// Domain terms, names and numbers that must survive rewriting verbatim.
    pub key_terms: Vec<String>,
    /// Explicit tone rules learned so far.
    pub tone_rules: Vec<String>,
    /// One-line voice description (used in prompts).
    pub voice_profile: String,
    /// Fingerprint of the target voice, when a sample was provided.
    pub fingerprint: Option<StyleFingerprint>,
}

/// Basic descriptive statistics for a piece of text.
pub fn text_stats(text: &str) -> TextStats {
    let words: Vec<&str> = text.split_whitespace().collect();
    let sentences = count_sentences(text);
    let paragraphs = text
        .split("\n\n")
        .map(str::trim)
        .filter(|p| !p.is_empty())
        .count();
    let word_count = words.len();
    let sentence_count = sentences.max(1);
    let avg_sentence_len = word_count as f64 / sentence_count as f64;
    TextStats {
        word_count,
        char_count: text.chars().count(),
        sentence_count,
        paragraph_count: paragraphs.max(1),
        avg_sentence_len,
        reading_time_secs: (word_count as f64 / 220.0).ceil() as u64,
    }
}

fn count_sentences(text: &str) -> usize {
    text.chars()
        .filter(|c| matches!(c, '.' | '!' | '?'))
        .count()
        .max(1)
}

const CONTRACTIONS: &[(&str, &str)] = &[
    ("do not", "don't"),
    ("does not", "doesn't"),
    ("cannot", "can't"),
    ("can not", "can't"),
    ("will not", "won't"),
    ("should not", "shouldn't"),
    ("could not", "couldn't"),
    ("would not", "wouldn't"),
    ("is not", "isn't"),
    ("are not", "aren't"),
    ("was not", "wasn't"),
    ("were not", "weren't"),
    ("it is", "it's"),
    ("that is", "that's"),
    ("there is", "there's"),
    ("I am", "I'm"),
    ("you are", "you're"),
    ("we are", "we're"),
    ("they are", "they're"),
    ("let us", "let's"),
];

const EXPANSIONS: &[(&str, &str)] = &[
    ("don't", "do not"),
    ("doesn't", "does not"),
    ("can't", "cannot"),
    ("won't", "will not"),
    ("shouldn't", "should not"),
    ("couldn't", "could not"),
    ("wouldn't", "would not"),
    ("isn't", "is not"),
    ("aren't", "are not"),
    ("wasn't", "was not"),
    ("weren't", "were not"),
    ("it's", "it is"),
    ("that's", "that is"),
    ("I'm", "I am"),
    ("you're", "you are"),
    ("we're", "we are"),
    ("they're", "they are"),
];

/// Extract the statistical fingerprint of a writing sample.
pub fn fingerprint(sample: &str) -> StyleFingerprint {
    let sentences: Vec<usize> = sample
        .split(['.', '!', '?'])
        .map(|s| s.split_whitespace().count())
        .filter(|&n| n > 0)
        .collect();
    let words: Vec<&str> = sample.split_whitespace().collect();
    let n = sentences.len().max(1) as f64;
    let mean = sentences.iter().sum::<usize>() as f64 / n;
    let variance = if sentences.len() > 1 {
        sentences
            .iter()
            .map(|&s| {
                let d = s as f64 - mean;
                d * d
            })
            .sum::<f64>()
            / (sentences.len() - 1) as f64
    } else {
        0.0
    };
    let word_chars: f64 = words
        .iter()
        .map(|w| w.chars().filter(|c| c.is_alphanumeric()).count() as f64)
        .sum();
    let total = words.len().max(1) as f64;
    let contracted = words.iter().filter(|w| w.contains('\'')).count() as f64;
    StyleFingerprint {
        avg_sentence_len: mean,
        stdev_sentence_len: variance.sqrt(),
        avg_word_len: word_chars / total,
        contraction_rate: contracted / total,
        exclam_ratio: sample.matches('!').count() as f64 / n,
        question_ratio: sample.matches('?').count() as f64 / n,
        avg_paragraph_sentences: {
            let paragraphs = sample
                .split("\n\n")
                .map(str::trim)
                .filter(|p| !p.is_empty())
                .count()
                .max(1);
            n / paragraphs as f64
        },
    }
}

impl StyleSheet {
    /// Create an empty sheet, optionally seeded with a sample fingerprint.
    pub fn new(voice: VoiceStyle, sample: Option<&str>) -> Self {
        Self {
            key_terms: Vec::new(),
            tone_rules: Vec::new(),
            voice_profile: voice_prompt(voice, None)
                .lines()
                .next()
                .unwrap_or_default()
                .to_string(),
            fingerprint: sample.map(fingerprint),
        }
    }

    /// Learn terms and tone from a finished chunk so the next chunk stays
    /// consistent (capitalized names, repeated domain terms, key numbers).
    pub fn learn(&mut self, text: &str) {
        let mut counts: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
        for word in text.split(|c: char| !c.is_alphanumeric()) {
            let w = word.trim();
            if w.len() < 4 {
                continue;
            }
            *counts.entry(w.to_lowercase()).or_insert(0) += 1;
        }
        let mut frequent: Vec<(String, usize)> =
            counts.into_iter().filter(|(_, c)| *c >= 3).collect();
        frequent.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
        for (term, _) in frequent.into_iter().take(12) {
            if !self.key_terms.iter().any(|t| t.eq_ignore_ascii_case(&term)) {
                self.key_terms.push(term);
            }
        }
        self.key_terms.truncate(24);

        let stats = text_stats(text);
        let rule = if stats.avg_sentence_len > 26.0 {
            "keep sentences shorter and punchier"
        } else if stats.avg_sentence_len < 10.0 {
            "allow slightly longer, flowing sentences"
        } else {
            "sentence length feels right — keep it"
        };
        let rule = rule.to_string();
        if !self.tone_rules.contains(&rule) {
            self.tone_rules.push(rule);
            if self.tone_rules.len() > 6 {
                self.tone_rules.remove(0);
            }
        }
    }
}

/// The system-prompt fragment describing how the humanizer should sound.
pub fn voice_prompt(voice: VoiceStyle, fp: Option<&StyleFingerprint>) -> String {
    match voice {
        VoiceStyle::Casual => "Write like a relaxed, friendly human talking to a smart \
friend. Contractions welcome. Keep sentences loose and warm."
            .into(),
        VoiceStyle::Academic => "Write like a careful scholar: precise, measured, \
formal. No contractions. Claims are qualified and evidence is respected."
            .into(),
        VoiceStyle::Punchy => "Write like a sharp columnist. Short sentences. Strong \
verbs. Zero filler. Every sentence earns its place."
            .into(),
        VoiceStyle::Storyteller => "Write like a warm narrator: concrete scenes, gentle \
suspense, a rhythm that carries the reader forward."
            .into(),
        VoiceStyle::StyleClone => {
            if let Some(fp) = fp {
                format!(
                    "Clone this exact writing fingerprint: average sentence length \
{:.1} words (±{:.1}), average word length {:.1} chars, {:.0}% contracted words, \
exclamation ratio {:.2}, question ratio {:.2}. Match the rhythm, not just the words.",
                    fp.avg_sentence_len,
                    fp.stdev_sentence_len,
                    fp.avg_word_len,
                    fp.contraction_rate * 100.0,
                    fp.exclam_ratio,
                    fp.question_ratio
                )
            } else {
                "Clone the user's writing sample fingerprint (none provided — use a \
neutral, human register)."
                    .into()
            }
        }
    }
}

/// Deterministic, offline, rule-based humanizer fallback.
///
/// This is NOT a substitute for a real model — it applies safe mechanical
/// transforms so sessions still visibly run without an API key. AI providers
/// do the actual rewriting when configured.
pub fn local_humanize(text: &str, voice: VoiceStyle, seed: u64) -> String {
    let normalized = normalize_whitespace(text);
    match voice {
        VoiceStyle::Casual => apply_contractions(&normalized),
        VoiceStyle::Academic => expand_contractions(&normalized),
        VoiceStyle::Punchy => split_long_sentences(&normalized),
        VoiceStyle::Storyteller => add_narrative_connectors(&normalized, seed),
        VoiceStyle::StyleClone => {
            // Without a fingerprint just apply a gentle casual pass; with one,
            // nudge long sentences shorter toward the sample rhythm.
            split_long_sentences(&normalized)
        }
    }
}

fn normalize_whitespace(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut last_space = true;
    for ch in text.trim().chars() {
        if ch.is_whitespace() {
            if !last_space {
                out.push(if ch == '\n' { '\n' } else { ' ' });
                last_space = true;
            }
        } else {
            out.push(ch);
            last_space = false;
        }
    }
    out.trim().to_string()
}

fn apply_contractions(text: &str) -> String {
    let mut out = text.to_string();
    for (long, short) in CONTRACTIONS {
        out = replace_case_aware(&out, long, short);
    }
    out
}

fn expand_contractions(text: &str) -> String {
    let mut out = text.to_string();
    for (short, long) in EXPANSIONS {
        out = replace_case_aware(&out, short, long);
    }
    out
}

/// Replace `needle` preserving the capitalization style of the match.
fn replace_case_aware(haystack: &str, needle: &str, replacement: &str) -> String {
    let lower = haystack.to_lowercase();
    let needle_lower = needle.to_lowercase();
    let mut out = String::with_capacity(haystack.len());
    let chars: Vec<char> = haystack.chars().collect();
    let lower_chars: Vec<char> = lower.chars().collect();
    let needle_chars: Vec<char> = needle_lower.chars().collect();
    let mut i = 0;
    'outer: while i < chars.len() {
        if i + needle_chars.len() <= chars.len()
            && lower_chars[i..i + needle_chars.len()] == needle_chars[..]
        {
            // Word boundaries on both sides.
            let before_ok = i == 0 || !chars[i - 1].is_alphanumeric();
            let after = i + needle_chars.len();
            let after_ok = after >= chars.len() || !chars[after].is_alphanumeric();
            if before_ok && after_ok {
                let first_src = chars[i];
                let repl: Vec<char> = replacement.chars().collect();
                if first_src.is_uppercase() {
                    out.extend(repl[0].to_uppercase().chain(repl[1..].iter().copied()));
                } else {
                    out.extend(repl.iter().copied());
                }
                i += needle_chars.len();
                continue 'outer;
            }
        }
        out.push(chars[i]);
        i += 1;
    }
    out
}

fn split_long_sentences(text: &str) -> String {
    let mut out = String::new();
    for paragraph in text.split("\n\n") {
        let mut first = true;
        for sentence in split_on_enders(paragraph) {
            let trimmed = sentence.trim();
            if trimmed.is_empty() {
                continue;
            }
            if !first {
                out.push(' ');
            }
            first = false;
            let words = trimmed.split_whitespace().collect::<Vec<_>>();
            if words.len() > 18 {
                // Find a soft split point: ", and ", ", but ", ", so " past 45% of the sentence.
                let start = (words.len() as f64 * 0.45) as usize;
                let split_at = (start..words.len().saturating_sub(1))
                    .find(|&i| {
                        let w = words[i].trim_end_matches(',');
                        matches!(w, "and" | "but" | "so" | "which" | "while")
                    })
                    .unwrap_or(usize::MAX);
                if split_at != usize::MAX {
                    let mut head = words[..split_at]
                        .join(" ")
                        .trim_end_matches(',')
                        .to_string();
                    head.push('.');
                    let tail_words = &words[split_at + 1..];
                    let mut tail = tail_words.join(" ");
                    if let Some(first) = tail.get_mut(0..1) {
                        // Uppercase the first letter of the tail.
                        let up: String = first.to_uppercase();
                        tail.replace_range(0..1, &up);
                    }
                    out.push_str(&head);
                    out.push(' ');
                    out.push_str(&tail);
                    continue;
                }
            }
            out.push_str(trimmed);
        }
        out.push_str("\n\n");
    }
    out.trim().to_string()
}

fn split_on_enders(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut current = String::new();
    for ch in text.chars() {
        current.push(ch);
        if matches!(ch, '.' | '!' | '?') {
            out.push(current.clone());
            current.clear();
        }
    }
    if !current.trim().is_empty() {
        out.push(current);
    }
    out
}

fn add_narrative_connectors(text: &str, seed: u64) -> String {
    let mut rng = Rng::new(seed);
    let mut out = String::new();
    let mut first = true;
    for sentence in split_on_enders(text) {
        let s = sentence.trim();
        if s.is_empty() {
            continue;
        }
        if !first {
            out.push(' ');
        }
        let was_first = first;
        first = false;
        // Never touch the opening sentence; afterwards sprinkle connectors.
        let connect = ["Then,", "Slowly,", "Moments later,", "Little by little,"];
        if !was_first && rng.chance(0.18) {
            let c = connect[rng.int_range(0, connect.len() - 1)];
            let mut chars = s.chars();
            let lower_head: String = chars
                .next()
                .map(|c| c.to_lowercase().collect::<String>())
                .unwrap_or_default();
            out.push_str(&format!("{c} {lower_head}{}", chars.as_str()));
        } else {
            out.push_str(s);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stats_count_reasonably() {
        let stats =
            text_stats("One two three. Four five. Six seven eight nine ten!\n\nNew para here.");
        assert_eq!(stats.word_count, 13);
        assert_eq!(stats.sentence_count, 4);
        assert!(stats.avg_sentence_len > 3.0 && stats.avg_sentence_len < 3.5);
        assert_eq!(stats.paragraph_count, 2);
    }

    #[test]
    fn casual_humanizer_contracts() {
        let out = local_humanize(
            "You do not need to worry, it is fine. We are not late.",
            VoiceStyle::Casual,
            1,
        );
        assert!(out.contains("don't"), "got: {out}");
        assert!(out.contains("it's"));
        assert!(out.contains("we're") || out.contains("aren't"));
    }

    #[test]
    fn academic_humanizer_expands() {
        let out = local_humanize(
            "It's clear that they're late and we can't stay.",
            VoiceStyle::Academic,
            1,
        );
        assert!(out.contains("It is"), "got: {out}");
        assert!(out.contains("they are"));
        assert!(out.contains("cannot"));
    }

    #[test]
    fn punchy_humanizer_splits_long_sentences() {
        let long = "The research team spent three years tracking the sloths through the canopy, and they eventually discovered that the animals navigate by smell.";
        let out = local_humanize(long, VoiceStyle::Punchy, 1);
        assert!(
            out.split(['.', '!', '?']).count() >= 2,
            "expected a split, got: {out}"
        );
        // Both halves keep their terminal punctuation.
        assert!(out.contains("canopy."));
    }

    #[test]
    fn whitespace_is_normalized_first() {
        let out = local_humanize("Way  too   many    spaces   here.", VoiceStyle::Casual, 1);
        assert_eq!(out, "Way too many spaces here.");
    }

    #[test]
    fn contraction_replacement_respects_case() {
        assert_eq!(
            replace_case_aware("You do not know. Do not shout!", "do not", "don't"),
            "You don't know. Don't shout!"
        );
    }

    #[test]
    fn fingerprint_measures_a_sample() {
        let fp = fingerprint(
            "I can't go. You shouldn't worry. It's fine! Really? Yes. One more sentence for good measure here my friend.",
        );
        assert!(fp.contraction_rate > 0.0);
        assert!(fp.avg_sentence_len > 2.0 && fp.avg_sentence_len < 8.0);
        assert!(fp.exclam_ratio > 0.0);
        assert!(fp.question_ratio > 0.0);
    }

    #[test]
    fn style_sheet_learns_key_terms() {
        let mut sheet = StyleSheet::new(VoiceStyle::Casual, None);
        let text = "The mycelium network spreads quietly. The mycelium network feeds the forest. \
Every mycelium thread matters, and the sloth relies on the sloth's rhythm while another sloth watches.";
        sheet.learn(text);
        assert!(
            sheet.key_terms.iter().any(|t| t == "mycelium"),
            "terms: {:?}",
            sheet.key_terms
        );
        assert!(sheet.key_terms.iter().any(|t| t == "sloth"));
        assert!(!sheet.tone_rules.is_empty());
    }

    #[test]
    fn style_sheet_fingerprint_from_sample() {
        let sheet = StyleSheet::new(VoiceStyle::StyleClone, Some("Don't stop. Keep going? Yes!"));
        assert!(sheet.fingerprint.is_some());
        assert!(sheet.fingerprint.unwrap().contraction_rate > 0.0);
    }

    #[test]
    fn style_clone_prompt_mentions_fingerprint_numbers() {
        let fp = fingerprint("Don't stop believing. Hold on to that feeling!");
        let prompt = voice_prompt(VoiceStyle::StyleClone, Some(&fp));
        assert!(prompt.contains("average sentence length"));
        assert!(prompt.contains("words"));
    }

    #[test]
    fn storyteller_adds_connectors_deterministically() {
        let text = "The forest woke slowly. Light crept through the canopy. Sloths barely stirred at all. The day began.";
        let a = local_humanize(text, VoiceStyle::Storyteller, 5);
        let b = local_humanize(text, VoiceStyle::Storyteller, 5);
        assert_eq!(a, b);
        // Over several seeds at least one narrative connector appears.
        let any = (0..12u64).any(|seed| {
            local_humanize(text, VoiceStyle::Storyteller, seed).contains("Then, ")
                || local_humanize(text, VoiceStyle::Storyteller, seed).contains("Slowly, ")
        });
        assert!(any, "expected a narrative connector across seeds");
    }
}
