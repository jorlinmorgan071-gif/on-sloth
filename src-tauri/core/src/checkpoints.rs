//! Interrupt-safe checkpoint snapshots.
//!
//! While GhostType drives Word or Excel it continuously snapshots its exact
//! position — cursor coordinates, chunk index, character offset, active cell,
//! remaining timer and the living style sheet — so a pause (user grabbed the
//! mouse), a crash, or a full app restart can resume seamlessly from the same
//! beat of the same sentence.

use crate::excel::SheetPlan;
use crate::style::StyleSheet;
use crate::types::{SessionConfig, SessionPhase};
use serde::{Deserialize, Serialize};

/// A full, resumable snapshot of one running session.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Checkpoint {
    pub session_id: String,
    pub config: SessionConfig,
    pub phase: SessionPhase,
    /// Zero-based index of the current pass of work.
    pub pass: usize,
    /// Zero-based index of the current content chunk.
    pub chunk_index: usize,
    pub total_chunks: usize,
    /// Character offset within the current chunk's typing plan.
    pub offset_in_chunk: usize,
    /// Active spreadsheet cell, e.g. `Some("B7")` in Excel mode.
    pub cell: Option<String>,
    /// Last known physical cursor position (screen pixels).
    pub cursor: Option<(f64, f64)>,
    pub words_typed: u64,
    pub cells_filled: u64,
    /// Remaining session budget; `None` when running until finished.
    pub remaining_ms: Option<u64>,
    pub style_sheet: StyleSheet,
    pub updated_at_ms: u64,
    /// The source content the session runs on, so a full app restart can
    /// resume the work exactly where it stopped.
    pub content: Option<SessionContentSnapshot>,
    /// Mid-chunk snapshots only: the exact text still to type in the
    /// current chunk, so a resume continues with a perfect seam (the
    /// checkpoint's content stores the raw source, not the humanized text).
    #[serde(default)]
    pub partial_text: Option<String>,
}

/// The resumable content payload.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionContentSnapshot {
    pub title: String,
    /// Source chunks for Word mode.
    pub chunks: Vec<String>,
    /// Planned sheet for Excel mode.
    pub sheet_plan: Option<SheetPlan>,
}

impl Checkpoint {
    #[cfg(test)]
    pub(crate) fn snapshot_for_test(title: &str) -> SessionContentSnapshot {
        SessionContentSnapshot {
            title: title.into(),
            chunks: vec!["alpha".into(), "beta".into()],
            sheet_plan: None,
        }
    }

    pub fn initial(
        session_id: String,
        config: SessionConfig,
        total_chunks: usize,
        content: SessionContentSnapshot,
    ) -> Self {
        let now = crate::session::now_ms();
        let remaining = config.duration_secs.map(|s| s * 1000);
        Self {
            session_id,
            config,
            phase: SessionPhase::Working,
            pass: 0,
            chunk_index: 0,
            total_chunks,
            offset_in_chunk: 0,
            cell: None,
            cursor: None,
            words_typed: 0,
            cells_filled: 0,
            remaining_ms: remaining,
            style_sheet: StyleSheet::default(),
            updated_at_ms: now,
            content: Some(content),
            partial_text: None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::{LoopMode, SpeedGear, TargetApp, VoiceStyle};

    fn demo_config() -> SessionConfig {
        SessionConfig {
            target_app: TargetApp::Word,
            loop_mode: LoopMode::EndlessRefine,
            speed_gear: SpeedGear::Cinematic,
            voice_style: VoiceStyle::Casual,
            duration_secs: Some(900),
            style_sample: None,
            human_slips: false,
        }
    }

    fn demo_snapshot() -> SessionContentSnapshot {
        SessionContentSnapshot {
            title: "Sloth essay".into(),
            chunks: vec!["chunk one".into(), "chunk two".into()],
            sheet_plan: None,
        }
    }

    #[test]
    fn checkpoint_round_trips_through_json() {
        let mut cp = Checkpoint::initial("sess-1".into(), demo_config(), 7, demo_snapshot());
        cp.chunk_index = 3;
        cp.offset_in_chunk = 512;
        cp.cell = Some("B7".into());
        cp.cursor = Some((1042.5, 388.0));
        cp.words_typed = 8412;
        cp.remaining_ms = Some(123_456);
        cp.style_sheet.key_terms = vec!["mycelium".into(), "canopy".into()];
        cp.partial_text = Some("the rest of the paragraph".into());

        let json = serde_json::to_string(&cp).unwrap();
        let back: Checkpoint = serde_json::from_str(&json).unwrap();
        assert_eq!(back.session_id, "sess-1");
        assert_eq!(back.chunk_index, 3);
        assert_eq!(back.offset_in_chunk, 512);
        assert_eq!(back.cell.as_deref(), Some("B7"));
        assert_eq!(back.cursor, Some((1042.5, 388.0)));
        assert_eq!(back.words_typed, 8412);
        assert_eq!(back.remaining_ms, Some(123_456));
        assert_eq!(back.style_sheet.key_terms, vec!["mycelium", "canopy"]);
        assert_eq!(back.config, demo_config());
        assert_eq!(
            back.partial_text.as_deref(),
            Some("the rest of the paragraph")
        );
    }

    #[test]
    fn legacy_checkpoints_without_partial_text_still_load() {
        // JSON written before `partialText` existed must keep loading.
        let cp = Checkpoint::initial("s".into(), demo_config(), 1, demo_snapshot());
        let mut json = serde_json::to_value(&cp).unwrap();
        json.as_object_mut().unwrap().remove("partialText");
        let back: Checkpoint = serde_json::from_value(json).expect("legacy checkpoint loads");
        assert!(back.partial_text.is_none());
    }

    #[test]
    fn initial_checkpoint_defaults() {
        let cp = Checkpoint::initial("s".into(), demo_config(), 5, demo_snapshot());
        assert_eq!(cp.phase, SessionPhase::Working);
        assert_eq!(cp.total_chunks, 5);
        assert_eq!(cp.chunk_index, 0);
        assert_eq!(cp.remaining_ms, Some(900_000));
        assert!(cp.cell.is_none());
        assert!(cp.cursor.is_none());
    }
}
