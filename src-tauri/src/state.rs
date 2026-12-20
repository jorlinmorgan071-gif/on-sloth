//! Shared application state managed by Tauri.

use crate::interrupt::InterruptFlags;
use crate::session::SessionHandle;
use crate::types::LogEvent;
use ghosttype_core::store::Database;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::Emitter;

pub struct AppState {
    /// Local SQLite database (sessions, checkpoints, settings, profiles).
    pub db: Mutex<Database>,
    /// Global interrupt flags shared with the input hook and the worker.
    pub flags: Arc<InterruptFlags>,
    /// The running session, if any.
    pub session: Mutex<Option<SessionHandle>>,
    /// Database path — the worker thread opens its own connection.
    pub db_path: PathBuf,
}

impl AppState {
    /// Initialize state at app startup: open (or create) the local database
    /// in the OS app-data directory and start the global input hook.
    pub fn init(app: &tauri::App) -> Result<Self, String> {
        use tauri::Manager;
        let dir = app
            .path()
            .app_data_dir()
            .map_err(|e| format!("could not resolve the app data directory: {e}"))?;
        std::fs::create_dir_all(&dir)
            .map_err(|e| format!("could not create {}: {e}", dir.display()))?;
        let db_path = dir.join("ghosttype.db");
        let db = Database::open(&db_path)
            .map_err(|e| format!("could not open the local database: {e}"))?;

        let flags = Arc::new(InterruptFlags::new());
        let hook_app = app.handle().clone();
        crate::interrupt::spawn_listener(flags.clone(), move |warning| {
            let _ = hook_app.emit(
                "session://log",
                LogEvent {
                    level: crate::types::LogLevel::Warn,
                    message: warning,
                    ts_ms: ghosttype_core::session::now_ms(),
                },
            );
        });

        Ok(Self {
            db: Mutex::new(db),
            flags,
            session: Mutex::new(None),
            db_path,
        })
    }
}
