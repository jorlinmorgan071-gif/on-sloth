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
    pub last_voice_profile: Option<String>,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            provider: None,
            theme: "dark".into(),
            last_voice_profile: None,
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
    }
}
