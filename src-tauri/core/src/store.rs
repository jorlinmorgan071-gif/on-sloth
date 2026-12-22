//! Local SQLite persistence: session history, checkpoints, settings and
//! voice profiles. Everything stays on the user's machine — GhostType is a
//! local-first app; the only network traffic is direct calls to the AI
//! provider the user configures.

use crate::checkpoints::Checkpoint;
use crate::types::{SessionPhase, TargetApp};
use rusqlite::{params, Connection, OptionalExtension};
use std::path::Path;

/// Handle to the local GhostType database.
pub struct Database {
    conn: Connection,
}

/// Summary row for the "past sessions" sidebar.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionSummary {
    pub id: String,
    pub created_at_ms: u64,
    pub target_app: TargetApp,
    pub status: SessionPhase,
    pub words_typed: u64,
    pub cells_filled: u64,
    pub title: String,
}

/// A saved voice profile (name + writing sample for Style Clone).
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceProfile {
    pub name: String,
    pub sample: String,
}

impl Database {
    /// Open (and migrate) the database at `path`, creating it if needed.
    pub fn open(path: &Path) -> rusqlite::Result<Self> {
        let conn = Connection::open(path)?;
        Self::init(conn)
    }

    /// Open an in-memory database (used by tests).
    pub fn in_memory() -> rusqlite::Result<Self> {
        let conn = Connection::open_in_memory()?;
        Self::init(conn)
    }

    fn init(conn: Connection) -> rusqlite::Result<Self> {
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS sessions (
                id TEXT PRIMARY KEY,
                created_at_ms INTEGER NOT NULL,
                target_app TEXT NOT NULL,
                status TEXT NOT NULL,
                words_typed INTEGER NOT NULL DEFAULT 0,
                cells_filled INTEGER NOT NULL DEFAULT 0,
                title TEXT NOT NULL DEFAULT ''
            );
            CREATE TABLE IF NOT EXISTS checkpoints (
                session_id TEXT PRIMARY KEY,
                payload TEXT NOT NULL,
                updated_at_ms INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS voice_profiles (
                name TEXT PRIMARY KEY,
                sample TEXT NOT NULL
            );",
        )?;
        Ok(Self { conn })
    }

    pub fn save_session_summary(&self, summary: &SessionSummary) -> rusqlite::Result<()> {
        self.conn.execute(
            "INSERT INTO sessions (id, created_at_ms, target_app, status, words_typed, cells_filled, title)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT(id) DO UPDATE SET
                status = excluded.status,
                words_typed = excluded.words_typed,
                cells_filled = excluded.cells_filled,
                title = excluded.title",
            params![
                summary.id,
                summary.created_at_ms as i64,
                target_app_to_str(summary.target_app),
                phase_to_str(summary.status),
                summary.words_typed as i64,
                summary.cells_filled as i64,
                summary.title
            ],
        )?;
        Ok(())
    }

    pub fn list_sessions(&self) -> rusqlite::Result<Vec<SessionSummary>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, created_at_ms, target_app, status, words_typed, cells_filled, title
             FROM sessions ORDER BY created_at_ms DESC LIMIT 50",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(SessionSummary {
                id: row.get(0)?,
                created_at_ms: row.get::<_, i64>(1)? as u64,
                target_app: parse_target_app(&row.get::<_, String>(2)?),
                status: parse_status(&row.get::<_, String>(3)?),
                words_typed: row.get::<_, i64>(4)? as u64,
                cells_filled: row.get::<_, i64>(5)? as u64,
                title: row.get(6)?,
            })
        })?;
        rows.collect()
    }

    pub fn save_checkpoint(&self, cp: &Checkpoint) -> rusqlite::Result<()> {
        let payload = serde_json::to_string(cp)
            .map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?;
        self.conn.execute(
            "INSERT INTO checkpoints (session_id, payload, updated_at_ms)
             VALUES (?1, ?2, ?3)
             ON CONFLICT(session_id) DO UPDATE SET
                payload = excluded.payload,
                updated_at_ms = excluded.updated_at_ms",
            params![cp.session_id, payload, cp.updated_at_ms as i64],
        )?;
        Ok(())
    }

    pub fn load_checkpoint(&self, session_id: &str) -> rusqlite::Result<Option<Checkpoint>> {
        let payload: Option<String> = self
            .conn
            .query_row(
                "SELECT payload FROM checkpoints WHERE session_id = ?1",
                params![session_id],
                |row| row.get(0),
            )
            .optional()?;
        match payload {
            Some(json) => serde_json::from_str(&json).map(Some).map_err(|e| {
                rusqlite::Error::FromSqlConversionFailure(
                    0,
                    rusqlite::types::Type::Text,
                    Box::new(e),
                )
            }),
            None => Ok(None),
        }
    }

    pub fn delete_checkpoint(&self, session_id: &str) -> rusqlite::Result<()> {
        self.conn.execute(
            "DELETE FROM checkpoints WHERE session_id = ?1",
            params![session_id],
        )?;
        Ok(())
    }

    pub fn save_setting(&self, key: &str, value: &str) -> rusqlite::Result<()> {
        self.conn.execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, value],
        )?;
        Ok(())
    }

    pub fn get_setting(&self, key: &str) -> rusqlite::Result<Option<String>> {
        self.conn
            .query_row(
                "SELECT value FROM settings WHERE key = ?1",
                params![key],
                |row| row.get(0),
            )
            .optional()
    }

    pub fn save_voice_profile(&self, profile: &VoiceProfile) -> rusqlite::Result<()> {
        self.conn.execute(
            "INSERT INTO voice_profiles (name, sample) VALUES (?1, ?2)
             ON CONFLICT(name) DO UPDATE SET sample = excluded.sample",
            params![profile.name, profile.sample],
        )?;
        Ok(())
    }

    pub fn list_voice_profiles(&self) -> rusqlite::Result<Vec<VoiceProfile>> {
        let mut stmt = self
            .conn
            .prepare("SELECT name, sample FROM voice_profiles ORDER BY name")?;
        let rows = stmt.query_map([], |row| {
            Ok(VoiceProfile {
                name: row.get(0)?,
                sample: row.get(1)?,
            })
        })?;
        rows.collect()
    }

    pub fn delete_voice_profile(&self, name: &str) -> rusqlite::Result<()> {
        self.conn
            .execute("DELETE FROM voice_profiles WHERE name = ?1", params![name])?;
        Ok(())
    }
}

fn target_app_to_str(app: TargetApp) -> String {
    match app {
        TargetApp::Word => "word".into(),
        TargetApp::Excel => "excel".into(),
        TargetApp::PowerPoint => "powerpoint".into(),
    }
}

fn phase_to_str(phase: SessionPhase) -> String {
    serde_json::to_value(phase)
        .ok()
        .and_then(|v| v.as_str().map(str::to_string))
        .unwrap_or_else(|| "stopped".into())
}

fn parse_target_app(raw: &str) -> TargetApp {
    match raw {
        "excel" => TargetApp::Excel,
        "powerpoint" => TargetApp::PowerPoint,
        _ => TargetApp::Word,
    }
}

fn parse_status(raw: &str) -> SessionPhase {
    serde_json::from_str(&format!("\"{raw}\""))
        .unwrap_or(SessionPhase::Stopped)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::{LoopMode, SessionConfig, SpeedGear, VoiceStyle};

    fn demo_checkpoint(session: &str) -> Checkpoint {
        let mut cp = Checkpoint::initial(
            session.into(),
            SessionConfig {
                target_app: TargetApp::Excel,
                loop_mode: LoopMode::EndlessRefine,
                speed_gear: SpeedGear::FastForward,
                voice_style: VoiceStyle::Punchy,
                duration_secs: Some(600),
                style_sample: None,
                human_slips: false,
            },
            4,
            Checkpoint::snapshot_for_test("demo"),
        );
        cp.chunk_index = 2;
        cp.cell = Some("C4".into());
        cp.words_typed = 100;
        cp.cells_filled = 12;
        cp
    }

    #[test]
    fn sessions_roundtrip() {
        let db = Database::in_memory().unwrap();
        let summary = SessionSummary {
            id: "s1".into(),
            created_at_ms: 1_000,
            target_app: TargetApp::Word,
            status: SessionPhase::Complete,
            words_typed: 512,
            cells_filled: 0,
            title: "Sloth essay".into(),
        };
        db.save_session_summary(&summary).unwrap();
        // Upsert same id.
        let mut updated = summary.clone();
        updated.words_typed = 900;
        updated.status = SessionPhase::Stopped;
        db.save_session_summary(&updated).unwrap();

        let all = db.list_sessions().unwrap();
        assert_eq!(all.len(), 1);
        assert_eq!(all[0].words_typed, 900);
        assert_eq!(all[0].status, SessionPhase::Stopped);
        assert_eq!(all[0].target_app, TargetApp::Word);
        assert_eq!(all[0].title, "Sloth essay");
    }

    #[test]
    fn checkpoints_roundtrip_and_delete() {
        let db = Database::in_memory().unwrap();
        let cp = demo_checkpoint("sess-42");
        db.save_checkpoint(&cp).unwrap();
        let loaded = db.load_checkpoint("sess-42").unwrap().unwrap();
        assert_eq!(loaded.session_id, "sess-42");
        assert_eq!(loaded.chunk_index, 2);
        assert_eq!(loaded.cell.as_deref(), Some("C4"));
        assert_eq!(loaded.cells_filled, 12);
        assert_eq!(loaded.config.target_app, TargetApp::Excel);

        db.delete_checkpoint("sess-42").unwrap();
        assert!(db.load_checkpoint("sess-42").unwrap().is_none());
    }

    #[test]
    fn missing_checkpoint_is_none() {
        let db = Database::in_memory().unwrap();
        assert!(db.load_checkpoint("nope").unwrap().is_none());
    }

    #[test]
    fn settings_upsert() {
        let db = Database::in_memory().unwrap();
        assert!(db.get_setting("theme").unwrap().is_none());
        db.save_setting("theme", "dark").unwrap();
        assert_eq!(db.get_setting("theme").unwrap().as_deref(), Some("dark"));
        db.save_setting("theme", "light").unwrap();
        assert_eq!(db.get_setting("theme").unwrap().as_deref(), Some("light"));
    }

    #[test]
    fn voice_profiles_upsert_and_delete() {
        let db = Database::in_memory().unwrap();
        db.save_voice_profile(&VoiceProfile {
            name: "warm".into(),
            sample: "I write like this.".into(),
        })
        .unwrap();
        db.save_voice_profile(&VoiceProfile {
            name: "warm".into(),
            sample: "Updated sample.".into(),
        })
        .unwrap();
        db.save_voice_profile(&VoiceProfile {
            name: "formal".into(),
            sample: "I write formally.".into(),
        })
        .unwrap();
        let mut all = db.list_voice_profiles().unwrap();
        all.sort_by(|a, b| a.name.cmp(&b.name));
        assert_eq!(all.len(), 2);
        assert_eq!(all[0].name, "formal");
        assert_eq!(all[1].sample, "Updated sample.");
        db.delete_voice_profile("formal").unwrap();
        assert_eq!(db.list_voice_profiles().unwrap().len(), 1);
    }
}
