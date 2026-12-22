//! App-level serializable types that cross the IPC boundary to the frontend.

use ghosttype_core::providers::ProviderConfig;
use ghosttype_core::types::{InterruptReason, ProgressReport, SessionPhase};
use serde::{Deserialize, Serialize};

/// `session://status` payload.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusEvent {
    pub phase: SessionPhase,
    pub detail: Option<String>,
}

/// `session://log` payload.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogEvent {
    pub level: LogLevel,
    pub message: String,
    pub ts_ms: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LogLevel {
    Info,
    Warn,
    Error,
}

/// `session://interrupted` payload — why the bot froze and where it froze.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InterruptedEvent {
    pub reason: InterruptReason,
    pub cursor: Option<(f64, f64)>,
    pub chunk_index: usize,
    pub cell: Option<String>,
    pub remaining_ms: Option<u64>,
}

/// `session://error` payload.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ErrorEvent {
    pub message: String,
    pub recoverable: bool,
    pub tag: Option<String>,
}

/// Result of the one-click provider connection test.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionTestResult {
    pub ok: bool,
    pub latency_ms: u64,
    pub model_used: String,
    pub reply_excerpt: String,
    pub message: String,
}

/// A file the user dropped/picked, already ingested by the backend.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IngestedFile {
    pub name: String,
    /// `text` (plain/markdown), `pdf` (text extracted) or `image` (needs OCR).
    pub kind: IngestedKind,
    pub size_bytes: u64,
    pub text: Option<String>,
    pub image_base64: Option<String>,
    pub mime: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum IngestedKind {
    Text,
    Pdf,
    Image,
}

/// Non-secret app settings persisted in SQLite (API keys live in the keychain).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    /// `None` = Local mode (no AI provider; rule-based fallbacks only).
    pub provider: Option<ProviderConfig>,
    pub theme: String,
    /// Last chosen voice profile name, for the sidebar's saved profiles.
    #[serde(default)]
    pub last_voice_profile: Option<String>,
    /// Occasional human slip-ups during live typing (off by default).
    #[serde(default)]
    pub typing_slips: Option<bool>,
    /// What happens to the window when a session ends:
    /// "hud" (stay as the floating pill) or "window" (restore the full app).
    #[serde(default)]
    pub after_session_end: Option<String>,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            provider: None,
            theme: "dark".into(),
            last_voice_profile: None,
            typing_slips: Some(false),
            after_session_end: Some("hud".into()),
        }
    }
}

/// What the frontend sends when starting a session: just the raw source —
/// chunking (Word) and spreadsheet planning (Excel) are derived here.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartContentPayload {
    pub title: String,
    pub source_text: String,
}

/// What a stopped session would continue with — the frontend shows this
/// BEFORE resuming so the user always has the final say.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResumePreview {
    /// False when no checkpoint exists for that session id.
    pub exists: bool,
    pub session_id: String,
    pub title: String,
    pub target_app: ghosttype_core::types::TargetApp,
    pub words_typed: u64,
    pub cells_filled: u64,
    /// The chunk the checkpoint sits on (the next one to type).
    pub chunk_index: usize,
    pub total_chunks: usize,
    /// Words already typed inside the checkpointed chunk.
    pub offset_in_chunk: usize,
    pub pass: usize,
    pub updated_at_ms: u64,
}

/// Convenience: wrap a ProgressReport into a JSON-serializable event.
pub fn progress_event(report: &ProgressReport) -> ProgressReport {
    report.clone()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn log_event_serializes_camel_case() {
        let e = LogEvent {
            level: LogLevel::Info,
            message: "hello".into(),
            ts_ms: 42,
        };
        let json = serde_json::to_string(&e).unwrap();
        assert!(json.contains("\"tsMs\":42"));
        assert!(json.contains("\"level\":\"info\""));
    }

    #[test]
    fn interrupted_event_round_trips() {
        let e = InterruptedEvent {
            reason: InterruptReason::MouseMoved,
            cursor: Some((10.0, 20.0)),
            chunk_index: 3,
            cell: Some("B7".into()),
            remaining_ms: Some(1000),
        };
        let json = serde_json::to_string(&e).unwrap();
        let back: InterruptedEvent = serde_json::from_str(&json).unwrap();
        assert_eq!(back.chunk_index, 3);
        assert_eq!(back.cell.as_deref(), Some("B7"));
    }

    #[test]
    fn default_settings_are_local_dark() {
        let s = AppSettings::default();
        assert!(s.provider.is_none());
        assert_eq!(s.theme, "dark");
        // New fields default to flawless typing + staying as the HUD pill.
        assert_eq!(s.typing_slips, Some(false));
        assert_eq!(s.after_session_end, Some("hud".to_string()));
    }

    #[test]
    fn old_settings_json_still_deserializes() {
        // Settings written before the new fields existed must keep loading.
        let legacy = r#"{"provider":null,"theme":"light","lastVoiceProfile":null}"#;
        let parsed: AppSettings = serde_json::from_str(legacy).expect("legacy settings load");
        assert_eq!(parsed.theme, "light");
        assert_eq!(parsed.typing_slips, None);
        assert_eq!(parsed.after_session_end, None);
    }

    #[test]
    fn resume_preview_serializes_camel_case() {
        let p = ResumePreview {
            exists: true,
            session_id: "s1".into(),
            title: "Q3 memo".into(),
            target_app: ghosttype_core::types::TargetApp::Word,
            words_typed: 512,
            cells_filled: 0,
            chunk_index: 3,
            total_chunks: 12,
            offset_in_chunk: 40,
            pass: 0,
            updated_at_ms: 1234,
        };
        let json = serde_json::to_string(&p).unwrap();
        assert!(json.contains("\"wordsTyped\":512"));
        assert!(json.contains("\"chunkIndex\":3"));
        assert!(json.contains("\"targetApp\":\"word\""));
    }
}
