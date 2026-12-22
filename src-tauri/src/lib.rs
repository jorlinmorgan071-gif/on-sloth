//! GhostType Studio — the Tauri shell.
//!
//! Layers (see the README for the full map):
//! * `interrupt` — the OS-level global input hook (hardware safety interrupt)
//! * `input` — interrupt-aware enigo executor (typing, combos, mouse paths)
//! * `appfocus` — platform-aware launch/focus of Word/Excel (or LibreOffice)
//! * `session` — the live session conductor (passes, checkpoints, resume)
//! * `commands` — the IPC surface invoked by the React frontend
//! * `state` — shared app state (SQLite, interrupt flags, session handle)
//! * `keychain` — OS keychain storage for provider API keys
//! * `ghosttype-core` — the pure engine (chunking, cadence, providers, …)

pub mod appfocus;
pub mod commands;
pub mod input;
pub mod interrupt;
pub mod keychain;
pub mod session;
pub mod state;
pub mod types;
pub mod winfocus;
pub mod wocr;

use state::AppState;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let state = AppState::init(app)?;
            app.manage(state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            // Settings & providers
            commands::get_app_settings,
            commands::save_app_settings,
            commands::get_provider_presets,
            commands::set_api_key,
            commands::has_api_key,
            commands::clear_api_key,
            commands::test_provider_connection,
            commands::complete_text,
            // Ingestion & analysis
            commands::read_file,
            commands::ingest_bytes,
            commands::ocr_image,
            commands::analyze_content,
            // Session control
            commands::start_session,
            commands::resume_session,
            commands::get_resume_preview,
            commands::pause_session,
            commands::resume_session_input,
            commands::stop_session,
            commands::update_session_instruction,
            commands::get_session_history,
            // Voice profiles
            commands::save_voice_profile,
            commands::list_voice_profiles,
            commands::delete_voice_profile,
            // Window choreography (full window ⇄ floating HUD)
            commands::enter_hud_mode,
            commands::exit_hud_mode,
        ])
        .run(tauri::generate_context!())
        .expect("error while running GhostType Studio");
}
