//! Human typing cadence planning.
//!
//! A real person does not type at a fixed interval. They type in bursts, pause
//! at punctuation, take micro-breaks at paragraph ends, occasionally hit a
//! wrong key and fix it with backspaces. [`plan_typing`] turns a text into a
//! replayable list of [`TapAction`]s with per-key delays that reproduce that
//! rhythm at a given [`SpeedGear`], deterministically from a seed.

use crate::rng::Rng;
use crate::types::SpeedGear;
use serde::{Deserialize, Serialize};

/// One atomic, replayable input action for the live-typing driver.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case", tag = "type")]
pub enum TapAction {
    /// Type a single character, then sleep `delay_ms`.
    Key { ch: char, delay_ms: u32 },
    /// Press Backspace `count` times, sleeping `delay_ms` between presses.
    Backspace { count: u32, delay_ms: u32 },
    /// A bare pause (breathing room, paragraph break, thinking moment).
    Pause { ms: u32 },
}

/// A fully planned stream of typing actions for one text.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TypingPlan {
    pub actions: Vec<TapAction>,
    pub estimated_ms: u64,
    pub word_count: usize,
    pub effective_wpm: f64,
}

/// Words per minute actually used for a gear (cinematic picks a human 50–80,
/// fast-forward picks an accelerated ~240–320 which streams visibly but fast).
pub fn wpm_for_gear(gear: SpeedGear, rng: &mut Rng) -> u32 {
    match gear {
        SpeedGear::Cinematic => rng.int_range(50, 80) as u32,
        SpeedGear::FastForward => rng.int_range(240, 320) as u32,
        SpeedGear::InstantFinish => 5000,
    }
}

/// Base inter-key delay in ms for a WPM (5 chars per word convention).
fn base_delay_ms(wpm: u32) -> f64 {
    60_000.0 / (wpm as f64 * 5.0)
}

/// Small typing mistakes a human makes: a dropped or a swapped character.
/// Returns the wrong-looking prefix and how many backspaces erase it again,
/// so the driver can retype the whole word from a clean slate.
fn typo_variant(word: &str, rng: &mut Rng) -> Option<(String, u32)> {
    let chars: Vec<char> = word.chars().collect();
    if chars.len() < 4 {
        return None;
    }
    let i = rng.int_range(1, chars.len() - 2);
    match rng.int_range(0, 1) {
        0 => {
            // Hesitation: typed a clean prefix, then second-guessed it.
            let partial: String = chars[..i].iter().collect();
            let count = partial.chars().count();
            Some((partial, count as u32))
        }
        _ => {
            // Swapped adjacent characters somewhere near the middle.
            let mut swapped = chars.clone();
            swapped.swap(i, i + 1);
            let head: String = swapped[..i + 2].iter().collect();
            let count = head.chars().count();
            Some((head, count as u32))
        }
    }
}

fn key_action(ch: char, mult: f64, base: f64, rng: &mut Rng) -> TapAction {
    let jitter = rng.gaussian(1.0, 0.18).clamp(0.45, 2.2);
    let delay = (base * mult * jitter).clamp(4.0, 1400.0) as u32;
    TapAction::Key {
        ch,
        delay_ms: delay,
    }
}

fn pause_action(lo: f64, hi: f64, rng: &mut Rng) -> TapAction {
    let ms = rng.range(lo, hi).clamp(2.0, 2000.0) as u32;
    TapAction::Pause { ms }
}

/// Plan a fully human-looking typing stream for `text` at the given gear.
///
/// The plan is deterministic for a given `(text, gear, seed)` triple so that a
/// session can be checkpointed and resumed into the exact same rhythm.
/// Occasional slip-ups are enabled — see [`plan_typing_opts`] to disable them.
pub fn plan_typing(text: &str, gear: SpeedGear, seed: u64) -> TypingPlan {
    plan_typing_opts(text, gear, seed, true)
}

/// Plan a typing stream with explicit control over human slip-ups.
///
/// With `slips = false` the stream is flawless: every character lands exactly
/// once, nothing is backspaced. With `slips = true` a small share of words is
/// typed wrong and corrected, like a real person. Either way the net text
/// always reproduces the source (see the tests).
pub fn plan_typing_opts(text: &str, gear: SpeedGear, seed: u64, slips: bool) -> TypingPlan {
    let mut rng = Rng::new(seed);
    let wpm = wpm_for_gear(gear, &mut rng);
    let base = base_delay_ms(wpm);

    // Instant-finish never plans per-character typing; the driver writes
    // remaining text directly into the file. We still estimate the time.
    if gear == SpeedGear::InstantFinish {
        let word_count = text.split_whitespace().count();
        let estimated_ms = (word_count as f64 / wpm as f64 * 60_000.0 / 6.0) as u64;
        return TypingPlan {
            actions: Vec::new(),
            estimated_ms,
            word_count,
            effective_wpm: wpm as f64,
        };
    }

    let mut actions: Vec<TapAction> = Vec::new();

    for paragraph in text.split("\n\n") {
        if paragraph.trim().is_empty() {
            continue;
        }
        let words: Vec<&str> = paragraph.split_whitespace().collect();
        for (wi, word) in words.iter().copied().enumerate() {
            // Occasional realistic self-correction on the current word: type a
            // mistaken prefix, erase it, take a beat, then type the real word.
            let typo_chance = if !slips {
                0.0
            } else if gear == SpeedGear::Cinematic {
                0.02
            } else {
                0.004
            };
            if rng.chance(typo_chance) {
                if let Some((partial, backspaces)) = typo_variant(word, &mut rng) {
                    for ch in partial.chars() {
                        actions.push(key_action(ch, 1.0, base, &mut rng));
                    }
                    let bs_delay = (base * 1.1).clamp(4.0, 1200.0) as u32;
                    actions.push(TapAction::Backspace {
                        count: backspaces,
                        delay_ms: bs_delay,
                    });
                    actions.push(pause_action(120.0, 260.0, &mut rng));
                }
            }
            for ch in word.chars() {
                actions.push(key_action(ch, 1.0, base, &mut rng));
            }
            // Space between words (never after the last word of a
            // paragraph — no trailing space lands in the document).
            if wi + 1 < words.len() {
                actions.push(key_action(' ', 1.25, base, &mut rng));
            }
            // Rare mid-sentence fumble pause.
            let fumble_chance = if gear == SpeedGear::Cinematic {
                0.008
            } else {
                0.001
            };
            if rng.chance(fumble_chance) {
                actions.push(pause_action(180.0, 450.0, &mut rng));
            }
            // Sentence ends get a visible thinking beat.
            if word.ends_with(['.', '!', '?']) {
                actions.push(pause_action(120.0, 350.0, &mut rng));
            } else if word.ends_with([',', ';', ':']) {
                actions.push(pause_action(60.0, 160.0, &mut rng));
            }
        }
        // Paragraph break: a real micro-break before the next one.
        actions.push(TapAction::Key {
            ch: '\n',
            delay_ms: 40,
        });
        actions.push(pause_action(380.0, 850.0, &mut rng));
    }

    let mut total_ms: u64 = 0;
    for a in &actions {
        match a {
            TapAction::Key { delay_ms, .. } | TapAction::Backspace { delay_ms, .. } => {
                total_ms += *delay_ms as u64;
            }
            TapAction::Pause { ms } => total_ms += *ms as u64,
        }
    }
    // Each backspace after the first one adds another delay round.
    let backspace_extra: u64 = actions
        .iter()
        .map(|a| match a {
            TapAction::Backspace { count, delay_ms } => {
                (*count as u64).saturating_sub(1) * *delay_ms as u64
            }
            _ => 0,
        })
        .sum();
    let total_ms = total_ms + backspace_extra;

    let word_count = text.split_whitespace().count();
    let effective_wpm = if total_ms > 0 {
        word_count as f64 / (total_ms as f64 / 60_000.0)
    } else {
        0.0
    };

    TypingPlan {
        actions,
        estimated_ms: total_ms,
        word_count,
        effective_wpm,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_text() -> String {
        (0..40)
            .map(|i| {
                format!("Sentence number {i} talks about sloths and their slow forest life, which is nice.")
            })
            .collect::<Vec<_>>()
            .join(" ")
            + "\n\nSecond paragraph wraps it up. The end."
    }

    /// Apply backspaces to the key stream to get the text a viewer would see.
    fn net_text(plan: &TypingPlan) -> String {
        let mut out = String::new();
        for a in &plan.actions {
            match a {
                TapAction::Key { ch, .. } => out.push(*ch),
                TapAction::Backspace { count, .. } => {
                    for _ in 0..*count {
                        out.pop();
                    }
                }
                TapAction::Pause { .. } => {}
            }
        }
        out
    }

    fn normalize(s: &str) -> String {
        s.split_whitespace().collect::<Vec<_>>().join(" ")
    }

    #[test]
    fn net_typed_stream_reproduces_the_text() {
        let text = "The quick brown fox jumps over the lazy dog. It then rests.";
        // Try many seeds: even when self-corrections fire, the visible stream
        // must always settle back to exactly the source words.
        for seed in 0..20u64 {
            let plan = plan_typing(text, SpeedGear::Cinematic, seed);
            assert_eq!(
                normalize(&net_text(&plan)),
                normalize(text),
                "seed {seed} diverged"
            );
        }
    }

    #[test]
    fn deterministic_for_same_seed() {
        let a = plan_typing(&sample_text(), SpeedGear::Cinematic, 123);
        let b = plan_typing(&sample_text(), SpeedGear::Cinematic, 123);
        assert_eq!(a.actions, b.actions);
        let c = plan_typing(&sample_text(), SpeedGear::Cinematic, 124);
        assert_ne!(a.actions, c.actions);
    }

    #[test]
    fn long_text_produces_at_least_one_self_correction() {
        // With 2% per word over a long text, a backspace is statistically certain.
        let mut found = false;
        for seed in 0..12u64 {
            let plan = plan_typing(&sample_text(), SpeedGear::Cinematic, seed);
            if plan
                .actions
                .iter()
                .any(|a| matches!(a, TapAction::Backspace { .. }))
            {
                found = true;
                break;
            }
        }
        assert!(found, "expected at least one backspace across seeds");
    }

    #[test]
    fn paragraph_breaks_produce_pauses() {
        let plan = plan_typing(
            "One paragraph here.\n\nAnother paragraph there.",
            SpeedGear::Cinematic,
            7,
        );
        assert!(plan
            .actions
            .iter()
            .any(|a| matches!(a, TapAction::Pause { ms } if *ms >= 100)));
        // A newline key is used between paragraphs.
        assert!(plan
            .actions
            .iter()
            .any(|a| matches!(a, TapAction::Key { ch: '\n', .. })));
    }

    #[test]
    fn cinematic_speed_is_human() {
        let text = (0..300)
            .map(|i| format!("Word{i} here with more text to type {i}."))
            .collect::<Vec<_>>()
            .join(" ");
        let plan = plan_typing(&text, SpeedGear::Cinematic, 99);
        // Jitter and pauses mean the effective WPM sits below the raw rate;
        // it must stay inside a believable human band.
        assert!(
            (38.0..=98.0).contains(&plan.effective_wpm),
            "effective wpm {} out of band",
            plan.effective_wpm
        );
    }

    #[test]
    fn fast_forward_is_roughly_five_times_faster() {
        let text = (0..300)
            .map(|i| format!("Fast sentence {i} about quick typing sessions."))
            .collect::<Vec<_>>()
            .join(" ");
        let slow = plan_typing(&text, SpeedGear::Cinematic, 5);
        let fast = plan_typing(&text, SpeedGear::FastForward, 5);
        let ratio = slow.estimated_ms as f64 / fast.estimated_ms as f64;
        assert!(
            (2.5..=8.0).contains(&ratio),
            "fast-forward ratio {ratio} out of expected band"
        );
    }

    #[test]
    fn flawless_mode_never_mistypes() {
        let text = (0..120)
            .map(|i| format!("Word number {i} with some letters to type here."))
            .collect::<Vec<_>>()
            .join(" ");
        for seed in 0..12u64 {
            let plan = plan_typing_opts(&text, SpeedGear::Cinematic, seed, false);
            assert!(
                !plan
                    .actions
                    .iter()
                    .any(|a| matches!(a, TapAction::Backspace { .. })),
                "seed {seed} produced corrections in flawless mode"
            );
            assert_eq!(normalize(&net_text(&plan)), normalize(&text));
        }
        // Slip mode still corrects (statistically certain over 120 words).
        let any = (0..12u64).any(|seed| {
            let plan = plan_typing_opts(&text, SpeedGear::Cinematic, seed, true);
            plan.actions
                .iter()
                .any(|a| matches!(a, TapAction::Backspace { .. }))
        });
        assert!(any, "slip mode lost its self-corrections");
    }

    #[test]
    fn instant_finish_has_no_per_character_actions() {
        let plan = plan_typing(
            "Some rather long text that would normally take a while.",
            SpeedGear::InstantFinish,
            3,
        );
        assert!(plan.actions.is_empty());
        assert!(plan.estimated_ms < 2000);
    }

    #[test]
    fn no_trailing_space_after_the_last_word() {
        let plan = plan_typing_opts("Hello world.", SpeedGear::Cinematic, 3, false);
        // The stream must end with '.', not a space: spaces only sit BETWEEN
        // words so nothing invisible lands at a paragraph's end.
        let mut last_key = None;
        for a in &plan.actions {
            if let TapAction::Key { ch, .. } = a {
                if *ch != '\n' {
                    last_key = Some(*ch);
                }
            }
        }
        assert_eq!(last_key, Some('.'));
        let net = net_text(&plan);
        assert!(net.trim_end().ends_with('.'));
    }

    #[test]
    fn delays_stay_bounded() {
        let plan = plan_typing(&sample_text(), SpeedGear::Cinematic, 17);
        for a in &plan.actions {
            match a {
                TapAction::Key { delay_ms, .. } => assert!(*delay_ms <= 1400 && *delay_ms >= 4),
                TapAction::Backspace { delay_ms, .. } => assert!(*delay_ms <= 1200),
                TapAction::Pause { ms } => assert!(*ms <= 2000),
            }
        }
    }
}
