//! Shared types used by both the engine and the Tauri shell.
//!
//! Everything here is serializable so it can cross the IPC boundary to the
//! frontend and be persisted inside checkpoints.

use serde::{Deserialize, Serialize};

/// Which desktop app the session drives.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TargetApp {
    Word,
    Excel,
    PowerPoint,
}

impl TargetApp {
    pub fn label(self) -> &'static str {
        match self {
            TargetApp::Word => "Microsoft Word",
            TargetApp::Excel => "Microsoft Excel",
            TargetApp::PowerPoint => "Microsoft PowerPoint",
        }
    }
}

/// What happens when one full pass of the work finishes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LoopMode {
    /// Stop as soon as the draft/cells are complete.
    StopWhenComplete,
    /// Delete the work and repeat it from the start until the timer runs out.
    RepeatUntilTimer,
    /// Keep rewriting, deleting and improving the active draft until the timer ends.
    EndlessRefine,
}

/// How fast the bot visibly executes the work.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SpeedGear {
    /// Real-time human pace, roughly 50–80 WPM with natural imperfections.
    Cinematic,
    /// Accelerated live streaming (≈5× cinematic speed, still visibly typed).
    FastForward,
    /// Write the remaining text directly into the file with no per-character pacing.
    InstantFinish,
}

/// The voice used when humanizing the source content.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum VoiceStyle {
    Casual,
    Academic,
    Punchy,
    Storyteller,
    /// Clone the style of a writing sample the user drops in.
    StyleClone,
}

impl VoiceStyle {
    pub fn label(self) -> &'static str {
        match self {
            VoiceStyle::Casual => "Casual",
            VoiceStyle::Academic => "Academic",
            VoiceStyle::Punchy => "Punchy",
            VoiceStyle::Storyteller => "Storyteller",
            VoiceStyle::StyleClone => "Style Clone",
        }
    }
}

/// High-level phase of a live session, mirrored by the HUD status orb.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SessionPhase {
    Idle,
    Analyzing,
    AwaitingConfirmation,
    Working,
    Thinking,
    PausedByUser,
    Complete,
    Stopped,
    Failed,
}

/// Full user-confirmed setup for one automation session.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionConfig {
    pub target_app: TargetApp,
    pub loop_mode: LoopMode,
    pub speed_gear: SpeedGear,
    pub voice_style: VoiceStyle,
    /// `None` means "until the work is finished".
    pub duration_secs: Option<u64>,
    /// Optional writing sample used when `voice_style` is `StyleClone`.
    pub style_sample: Option<String>,
    /// Occasional human slip-ups (typed wrong, fixed with backspaces).
    /// Off by default — most users want flawless text.
    #[serde(default)]
    pub human_slips: bool,
}

impl Default for SessionConfig {
    fn default() -> Self {
        Self {
            target_app: TargetApp::Word,
            loop_mode: LoopMode::StopWhenComplete,
            speed_gear: SpeedGear::Cinematic,
            voice_style: VoiceStyle::Casual,
            duration_secs: Some(60 * 60),
            style_sample: None,
            human_slips: false,
        }
    }
}

/// Text analysis produced during the chat setup phase.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnalysisOutcome {
    pub summary: String,
    pub tone: String,
    pub structure: String,
    pub topic: String,
    pub word_count: usize,
    pub reading_time_secs: u64,
    pub proposed_chunks: usize,
    pub plan_steps: Vec<String>,
    /// True when the local heuristic analyzer was used (no AI provider connected).
    pub used_local_analyzer: bool,
}

/// Live progress telemetry pushed to the HUD.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProgressReport {
    pub phase: SessionPhase,
    pub wpm: f64,
    pub words_typed: u64,
    pub total_words: u64,
    pub cells_filled: u64,
    pub elapsed_ms: u64,
    /// `None` when the session runs "until finished".
    pub remaining_ms: Option<u64>,
    pub chunk_index: usize,
    pub total_chunks: usize,
    pub pass: usize,
}

impl ProgressReport {
    /// A compact single-line description suitable for logs.
    pub fn describe(&self) -> String {
        format!(
            "phase={:?} wpm={:.0} words={}/{} cells={} chunk={}/{} pass={}",
            self.phase,
            self.wpm,
            self.words_typed,
            self.total_words,
            self.cells_filled,
            self.chunk_index + 1,
            self.total_chunks,
            self.pass
        )
    }
}

/// Why a session was interrupted by real user input.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum InterruptReason {
    MouseMoved,
    MouseClicked,
    KeyPressed,
    Scrolled,
    /// The emergency hotkey (Esc / Ctrl+Shift+Space).
    EmergencyHotkey,
    /// The user double-tapped anywhere — instant full stop.
    DoubleTap,
    /// The user pressed Pause in the HUD/chat.
    UserPause,
}

/// Basic descriptive statistics for a piece of text.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextStats {
    pub word_count: usize,
    pub char_count: usize,
    pub sentence_count: usize,
    pub paragraph_count: usize,
    pub avg_sentence_len: f64,
    pub reading_time_secs: u64,
}

/// Human-friendly duration like "1h 30m" / "45m" / "until finished".
pub fn describe_duration(secs: Option<u64>) -> String {
    match secs {
        None => "until finished".to_string(),
        Some(0) => "0m".to_string(),
        Some(s) => {
            let h = s / 3600;
            let m = (s % 3600) / 60;
            match (h, m) {
                (0, m) => format!("{m}m"),
                (h, 0) => format!("{h}h"),
                (h, m) => format!("{h}h {m}m"),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn session_config_round_trips_through_json() {
        let cfg = SessionConfig {
            target_app: TargetApp::Excel,
            loop_mode: LoopMode::EndlessRefine,
            speed_gear: SpeedGear::FastForward,
            voice_style: VoiceStyle::StyleClone,
            duration_secs: None,
            style_sample: Some("sample".into()),
            human_slips: true,
        };
        let json = serde_json::to_string(&cfg).unwrap();
        assert!(json.contains("\"targetApp\":\"excel\""));
        assert!(json.contains("\"speedGear\":\"fast_forward\""));
        let back: SessionConfig = serde_json::from_str(&json).unwrap();
        assert_eq!(back, cfg);
    }

    #[test]
    fn duration_strings() {
        assert_eq!(describe_duration(None), "until finished");
        assert_eq!(describe_duration(Some(15 * 60)), "15m");
        assert_eq!(describe_duration(Some(3 * 3600)), "3h");
        assert_eq!(describe_duration(Some(3600 + 1800)), "1h 30m");
    }

    #[test]
    fn progress_report_describes_itself() {
        let report = ProgressReport {
            phase: SessionPhase::Working,
            wpm: 62.5,
            words_typed: 120,
            total_words: 480,
            cells_filled: 0,
            elapsed_ms: 90_000,
            remaining_ms: Some(45_000),
            chunk_index: 0,
            total_chunks: 3,
            pass: 1,
        };
        let text = report.describe();
        assert!(text.contains("wpm=62"));
        assert!(text.contains("chunk=1/3"));
    }
}
