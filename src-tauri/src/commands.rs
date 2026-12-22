//! The Tauri IPC surface — every command the frontend can invoke.
//!
//! Heavy/blocking work (network calls, keychain access, file reads) runs on
//! the async pool via `spawn_blocking` so the window never freezes.

use crate::keychain;
use crate::session::{run_session, SessionContent, SessionControl, SessionHandle};
use crate::state::AppState;
use crate::types::{
    AppSettings, ConnectionTestResult, IngestedFile, IngestedKind, ResumePreview,
    StartContentPayload,
};
use crate::wocr;
use ghosttype_core::chunking::{split_document, DEFAULT_CHUNK_WORDS, DEFAULT_OVERLAP_WORDS};
use ghosttype_core::providers::client::Client as ProviderClient;
use ghosttype_core::providers::payload::ChatRequest;
use ghosttype_core::providers::{presets, ProviderConfig, ProviderPreset, Role};
use ghosttype_core::session::now_ms;
use ghosttype_core::store::{Database, SessionSummary, VoiceProfile};
use ghosttype_core::style::{fingerprint, text_stats};
use ghosttype_core::types::{AnalysisOutcome, SessionConfig, TargetApp};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Instant;
use tauri::{AppHandle, Manager, State};

const SETTINGS_KEY: &str = "app_settings";

// --------------------------------------------------------------- Settings --

#[tauri::command]
pub fn get_app_settings(state: State<AppState>) -> Result<AppSettings, String> {
    let db = state.db.lock().unwrap();
    Ok(load_settings(&db))
}

#[tauri::command]
pub fn save_app_settings(state: State<AppState>, settings: AppSettings) -> Result<(), String> {
    let db = state.db.lock().unwrap();
    let json = serde_json::to_string(&settings).map_err(|e| e.to_string())?;
    db.save_setting(SETTINGS_KEY, &json)
        .map_err(|e| format!("could not save settings: {e}"))
}

pub fn load_settings(db: &Database) -> AppSettings {
    db.get_setting(SETTINGS_KEY)
        .ok()
        .flatten()
        .and_then(|json| serde_json::from_str(&json).ok())
        .unwrap_or_default()
}

#[tauri::command]
pub fn get_provider_presets() -> Vec<ProviderPreset> {
    presets()
}

// --------------------------------------------------------------- Keychain --

#[tauri::command]
pub async fn set_api_key(provider: String, key: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || keychain::set_api_key(&provider, &key))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn has_api_key(provider: String) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || keychain::has_api_key(&provider))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn clear_api_key(provider: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || keychain::clear_api_key(&provider))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn test_provider_connection(
    provider: ProviderConfig,
) -> Result<ConnectionTestResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(key) = keychain::get_api_key(provider.id.as_str()).ok().flatten() else {
            return ConnectionTestResult {
                ok: false,
                latency_ms: 0,
                model_used: provider.model_for(Role::Analysis).to_string(),
                reply_excerpt: String::new(),
                message: "No API key stored for this provider — save one first.".into(),
            };
        };
        let client = ProviderClient::new();
        let mut request = ChatRequest::text(
            "You are a connection test. Reply with exactly: pong",
            "ping",
        );
        request.max_tokens = 16;
        let started = Instant::now();
        match client.send(&provider, &key, Role::Analysis, &request) {
            Ok(reply) => ConnectionTestResult {
                ok: true,
                latency_ms: started.elapsed().as_millis() as u64,
                model_used: provider.model_for(Role::Analysis).to_string(),
                reply_excerpt: reply.chars().take(80).collect(),
                message: "Connected.".into(),
            },
            Err(e) => ConnectionTestResult {
                ok: false,
                latency_ms: started.elapsed().as_millis() as u64,
                model_used: provider.model_for(Role::Analysis).to_string(),
                reply_excerpt: String::new(),
                message: e.to_string(),
            },
        }
    })
    .await
    .map_err(|e| e.to_string())
}

// -------------------------------------------------------------- Ingestion --

#[tauri::command]
pub async fn read_file(path: String) -> Result<IngestedFile, String> {
    tauri::async_runtime::spawn_blocking(move || ingest_file(&path))
        .await
        .map_err(|e| e.to_string())?
}

/// Ingest a file the frontend already read into memory (dropzone-safe).
///
/// Browser drop events don't always expose on-disk paths (Tauri v2 changed
/// this), which used to make attached photos silently fail. The frontend now
/// reads the bytes itself and hands them over; this command ingests from a
/// base64 blob — text, PDF (staged through a temp file) and images all work.
#[tauri::command]
pub async fn ingest_bytes(name: String, base64_data: String) -> Result<IngestedFile, String> {
    tauri::async_runtime::spawn_blocking(move || ingest_bytes_sync(&name, &base64_data))
        .await
        .map_err(|e| e.to_string())?
}

fn ingest_bytes_sync(name: &str, base64_data: &str) -> Result<IngestedFile, String> {
    use base64::Engine as _;
    let decoded = base64::engine::general_purpose::STANDARD
        .decode(base64_data.trim())
        .map_err(|e| format!("{name} could not be decoded: {e}"))?;
    if decoded.len() > 25 * 1024 * 1024 {
        return Err(format!("{name} is too large (max 25 MB)."));
    }
    let ext = std::path::Path::new(name)
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    let size_bytes = decoded.len() as u64;
    match ext.as_str() {
        "txt" | "md" | "markdown" | "log" | "csv" | "tsv" | "json" => Ok(IngestedFile {
            name: name.to_string(),
            kind: IngestedKind::Text,
            size_bytes,
            text: Some(String::from_utf8_lossy(&decoded).to_string()),
            image_base64: None,
            mime: Some("text/plain".into()),
        }),
        "pdf" => {
            let temp = std::env::temp_dir().join(format!(
                "ghosttype-pdf-{}-{now}.pdf",
                std::process::id(),
                now = now_ms()
            ));
            std::fs::write(&temp, &decoded).map_err(|e| format!("could not stage {name}: {e}"))?;
            let extracted = pdf_extract::extract_text(&temp);
            let _ = std::fs::remove_file(&temp);
            let text = extracted.map_err(|e| format!("could not extract text from {name}: {e}"))?;
            Ok(IngestedFile {
                name: name.to_string(),
                kind: IngestedKind::Pdf,
                size_bytes,
                text: Some(text),
                image_base64: None,
                mime: Some("application/pdf".into()),
            })
        }
        "png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp" => {
            let mime = match ext.as_str() {
                "png" => "image/png",
                "jpg" | "jpeg" => "image/jpeg",
                "webp" => "image/webp",
                "gif" => "image/gif",
                _ => "image/bmp",
            };
            Ok(IngestedFile {
                name: name.to_string(),
                kind: IngestedKind::Image,
                size_bytes,
                text: None,
                image_base64: Some(base64_data.trim().to_string()),
                mime: Some(mime.into()),
            })
        }
        other => Err(format!(
            "Unsupported file type .{other}. Use text, markdown, PDF or an image."
        )),
    }
}

fn ingest_file(path: &str) -> Result<IngestedFile, String> {
    let p = std::path::Path::new(path);
    let name = p
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| path.to_string());
    let meta = std::fs::metadata(p).map_err(|e| format!("cannot read {name}: {e}"))?;
    let size = meta.len();
    if size > 25 * 1024 * 1024 {
        return Err(format!("{name} is too large (max 25 MB)."));
    }
    let ext = p
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    match ext.as_str() {
        "txt" | "md" | "markdown" | "log" | "csv" | "tsv" | "json" => {
            let text =
                std::fs::read_to_string(p).map_err(|e| format!("could not read {name}: {e}"))?;
            Ok(IngestedFile {
                name,
                kind: IngestedKind::Text,
                size_bytes: size,
                text: Some(text),
                image_base64: None,
                mime: Some("text/plain".into()),
            })
        }
        "pdf" => {
            let text = pdf_extract::extract_text(p)
                .map_err(|e| format!("could not extract text from {name}: {e}"))?;
            Ok(IngestedFile {
                name,
                kind: IngestedKind::Pdf,
                size_bytes: size,
                text: Some(text),
                image_base64: None,
                mime: Some("application/pdf".into()),
            })
        }
        "png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp" => {
            let bytes = std::fs::read(p).map_err(|e| format!("could not read {name}: {e}"))?;
            use base64::Engine as _;
            let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
            let mime = match ext.as_str() {
                "png" => "image/png",
                "jpg" | "jpeg" => "image/jpeg",
                "webp" => "image/webp",
                "gif" => "image/gif",
                _ => "image/bmp",
            };
            Ok(IngestedFile {
                name,
                kind: IngestedKind::Image,
                size_bytes: size,
                text: None,
                image_base64: Some(encoded),
                mime: Some(mime.into()),
            })
        }
        other => Err(format!(
            "Unsupported file type .{other}. Use text, markdown, PDF or an image."
        )),
    }
}

#[tauri::command]
pub async fn ocr_image(
    base64_data: String,
    mime: String,
    state: State<'_, AppState>,
) -> Result<String, String> {
    // 1. Local OCR first: Windows 10 ships a full OCR engine, so image
    //    reading works offline, without any API key. Photos and screenshots
    //    are read the moment they are attached.
    use base64::Engine as _;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(base64_data.trim())
        .map_err(|e| format!("the image data is invalid: {e}"))?;
    let local_attempt = tauri::async_runtime::spawn_blocking(move || wocr::ocr_bytes(&bytes)).await;
    match local_attempt {
        Ok(Ok(text)) if !text.trim().is_empty() => return Ok(text),
        Ok(Err(local_err)) => {
            // 2. Fall back to the configured vision provider.
            match ocr_via_provider(base64_data, mime, &state).await {
                Ok(text) => Ok(text),
                Err(None) => Err(local_err),
                Err(Some(provider_err)) => Err(format!(
                    "{local_err} (Provider OCR also failed: {provider_err}.)"
                )),
            }
        }
        Ok(Ok(_)) => Err("No text was found in that image.".into()),
        Err(join_err) => Err(format!("the OCR task failed: {join_err}")),
    }
}

async fn ocr_via_provider(
    base64_data: String,
    mime: String,
    state: &State<'_, AppState>,
) -> Result<String, Option<String>> {
    let Ok((provider, key)) = provider_with_key(state) else {
        // No provider configured — pass the local error through untouched.
        return Err(None);
    };
    tauri::async_runtime::spawn_blocking(move || {
        let client = ProviderClient::new();
        let mut request = ghosttype_core::prompts::ocr_request();
        request.image_base64 = Some(base64_data);
        request.image_mime = Some(mime);
        client
            .send(&provider, &key, Role::Ocr, &request)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| Some(e.to_string()))?
    .map_err(|e| Some(e))
}

fn provider_with_key(state: &State<AppState>) -> Result<(ProviderConfig, String), String> {
    let db = state.db.lock().unwrap();
    let settings = load_settings(&db);
    drop(db);
    let Some(provider) = settings.provider else {
        return Err(
            "Connect an AI provider with vision support in Settings to read images with a model. \
(Local OCR runs first on Windows.)"
                .into(),
        );
    };
    let key = keychain::get_api_key(provider.id.as_str()).ok().flatten();
    match key {
        Some(key) => Ok((provider, key)),
        None => Err(format!(
            "No API key stored for {} — add one in Settings.",
            provider.id.label()
        )),
    }
}

// ------------------------------------------------------------ Completions --

/// Generic provider completion for the Document Studio and custom user
/// actions: the frontend owns the prompt text, the backend owns the keys
/// and the HTTP call. Fails with a plain message when no key is stored so
/// the frontend can fall back to its local refinement pipeline.
#[tauri::command]
pub async fn complete_text(
    provider: ProviderConfig,
    system_prompt: String,
    user_prompt: String,
    role: Role,
    max_tokens: Option<u32>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(key) = keychain::get_api_key(provider.id.as_str()).ok().flatten() else {
            return Err("No API key stored for this provider — save one in Settings first.".into());
        };
        let client = ProviderClient::new();
        let mut request = ChatRequest::text(&system_prompt, &user_prompt);
        request.max_tokens = max_tokens.unwrap_or(4096).clamp(64, 8192);
        client
            .send(&provider, &key, role, &request)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

// -------------------------------------------------------------- Analysis --

#[tauri::command]
pub async fn analyze_content(
    text: String,
    state: State<'_, AppState>,
) -> Result<AnalysisOutcome, String> {
    let provider_and_key = {
        let db = state.db.lock().unwrap();
        let settings = load_settings(&db);
        settings.provider.map(|p| {
            let key = keychain::get_api_key(p.id.as_str()).ok().flatten();
            (p, key)
        })
    };
    let Some((provider, key)) = provider_and_key else {
        return Ok(local_analysis(&text));
    };
    // Provider configured but key missing → local analysis with a note.
    let Some(key) = key else {
        let mut outcome = local_analysis(&text);
        outcome.used_local_analyzer = true;
        return Ok(outcome);
    };
    tauri::async_runtime::spawn_blocking(move || {
        let client = ProviderClient::new();
        let request = ghosttype_core::prompts::analyze_request(&text);
        let outcome: Result<AnalysisOutcome, ghosttype_core::providers::client::ProviderError> =
            match client.send(&provider, &key, Role::Analysis, &request) {
                Ok(reply) => {
                    if let Some(parsed) = ghosttype_core::prompts::parse_analysis_reply(&reply) {
                        let stats = text_stats(&text);
                        Ok(AnalysisOutcome {
                            summary: parsed.summary,
                            tone: parsed.tone,
                            structure: parsed.structure,
                            topic: parsed.topic,
                            word_count: stats.word_count,
                            reading_time_secs: stats.reading_time_secs,
                            proposed_chunks: split_document(
                                &text,
                                DEFAULT_CHUNK_WORDS,
                                DEFAULT_OVERLAP_WORDS,
                            )
                            .len(),
                            plan_steps: parsed.plan_steps,
                            used_local_analyzer: false,
                        })
                    } else {
                        Ok(local_analysis(&text))
                    }
                }
                Err(e) => {
                    // A provider failure must not block the workflow — fall back.
                    let mut fallback = local_analysis(&text);
                    fallback.summary = format!(
                        "{} (Provider analysis failed: {} — using the local analyzer.)",
                        fallback.summary, e
                    );
                    Ok(fallback)
                }
            };
        outcome.map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The offline heuristic analyzer: real statistics, honest tone guess.
pub fn local_analysis(text: &str) -> AnalysisOutcome {
    let stats = text_stats(text);
    let fp = fingerprint(text);
    let chunks = split_document(text, DEFAULT_CHUNK_WORDS, DEFAULT_OVERLAP_WORDS);
    let headings = text
        .lines()
        .filter(|l| ghosttype_core::chunking::is_heading(l))
        .count();
    let tone = if fp.contraction_rate > 0.02 {
        "casual, conversational"
    } else if stats.avg_sentence_len > 22.0 {
        "formal, measured"
    } else if fp.exclam_ratio > 0.05 {
        "energetic"
    } else {
        "neutral, informative"
    };
    let structure = if headings > 0 {
        format!(
            "{headings} heading(s), {} paragraphs",
            stats.paragraph_count
        )
    } else {
        format!("{} paragraphs, no headings", stats.paragraph_count)
    };
    let topic = top_topic(text);
    let plan_steps = vec![
        "Split the content into overlapping semantic chunks".to_string(),
        "Build a style and terminology sheet from the opening".to_string(),
        "Humanize each chunk in the chosen voice".to_string(),
        "Type it live into the target document with human cadence".to_string(),
        "Learn from each finished chunk to keep the voice consistent".to_string(),
    ];
    AnalysisOutcome {
        summary: format!(
            "A {}-word document about {} that reads {} across {}.",
            stats.word_count, topic, tone, structure
        ),
        tone: tone.into(),
        structure,
        topic: topic.clone(),
        word_count: stats.word_count,
        reading_time_secs: stats.reading_time_secs,
        proposed_chunks: chunks.len(),
        plan_steps,
        used_local_analyzer: true,
    }
}

fn top_topic(text: &str) -> String {
    let mut counts: std::collections::HashMap<&str, usize> = std::collections::HashMap::new();
    for word in text.split_whitespace() {
        let w = word.trim_matches(|c: char| !c.is_alphanumeric());
        if w.len() < 5 || STOPWORDS.contains(&w.to_lowercase().as_str()) {
            continue;
        }
        *counts.entry(w).or_insert(0) += 1;
    }
    counts
        .into_iter()
        .max_by_key(|(word, count)| (*count, word.len()))
        .map(|(word, _)| word.to_lowercase())
        .unwrap_or_else(|| "the source material".into())
}

const STOPWORDS: &[&str] = &[
    "about", "after", "again", "their", "there", "these", "those", "through", "under", "until",
    "where", "which", "while", "would", "could", "should", "because", "before", "between",
    "during", "other", "should", "these", "those", "your", "yours", "have", "hence", "however",
    "itself", "just", "more", "most", "some", "such", "than", "then", "them", "they", "were",
    "what", "when", "will", "with", "this", "that", "from", "they", "been", "many", "each", "also",
    "into", "over", "said", "upon", "within", "without",
];

// --------------------------------------------------------------- Sessions --

#[tauri::command]
pub async fn start_session(
    config: SessionConfig,
    content: StartContentPayload,
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<String, String> {
    let content = build_session_content_with_ai(&config, &content, &state).await?;
    spawn_session(config, content, state, app, None).await
}

/// Build the session content, letting the configured AI *design* the
/// spreadsheet for Excel targets (the right columns, the right rows, the
/// unnecessary parts removed). Falls back to the deterministic planner
/// offline, on provider failure, or when the design doesn't validate.
pub async fn build_session_content_with_ai(
    config: &SessionConfig,
    payload: &StartContentPayload,
    state: &State<'_, AppState>,
) -> Result<SessionContent, String> {
    if config.target_app == TargetApp::Excel {
        let provider_and_key = {
            let db = state.db.lock().unwrap();
            let settings = load_settings(&db);
            settings.provider.map(|p| {
                let key = keychain::get_api_key(p.id.as_str()).ok().flatten();
                (p, key)
            })
        };
        if let Some((provider, Some(key))) = provider_and_key {
            let source = payload.source_text.clone();
            let designed = tauri::async_runtime::spawn_blocking(move || {
                let client = ProviderClient::new();
                let request = ghosttype_core::prompts::spreadsheet_request(&source);
                client
                    .send(&provider, &key, Role::Spreadsheet, &request)
                    .and_then(|reply| {
                        ghosttype_core::prompts::parse_spreadsheet_reply(&reply)
                            .ok_or_else(|| "unparseable spreadsheet design".to_string())
                    })
            })
            .await
            .map_err(|e| e.to_string())?;
            if let Ok(reply) = designed {
                if let Some(plan) = ghosttype_core::excel::sheet_from_reply(&reply) {
                    let title = derive_title(payload);
                    return Ok(SessionContent {
                        title,
                        chunks: Vec::new(),
                        sheet_plan: Some(plan),
                    });
                }
            }
        }
    }
    Ok(build_session_content(config, payload)?)
}

fn derive_title(payload: &StartContentPayload) -> String {
    let source = payload.source_text.trim();
    if payload.title.trim().is_empty() {
        source
            .split_whitespace()
            .take(6)
            .collect::<Vec<_>>()
            .join(" ")
    } else {
        payload.title.trim().to_string()
    }
}

/// Derive the real session content from raw source text: overlapping chunks
/// for Word, a typed sheet plan (values + dynamic formulas) for Excel.
pub fn build_session_content(
    config: &SessionConfig,
    payload: &StartContentPayload,
) -> Result<SessionContent, String> {
    let source = payload.source_text.trim();
    if source.is_empty() {
        return Err("The source content is empty — paste, drop or upload something first.".into());
    }
    let title = if payload.title.trim().is_empty() {
        source
            .split_whitespace()
            .take(6)
            .collect::<Vec<_>>()
            .join(" ")
    } else {
        payload.title.trim().to_string()
    };
    match config.target_app {
        TargetApp::Word | TargetApp::PowerPoint => Ok(SessionContent {
            title,
            chunks: split_document(source, DEFAULT_CHUNK_WORDS, DEFAULT_OVERLAP_WORDS)
                .into_iter()
                .map(|c| c.text)
                .collect(),
            sheet_plan: None,
        }),
        TargetApp::Excel => Ok(SessionContent {
            title,
            chunks: Vec::new(),
            sheet_plan: Some(ghosttype_core::excel::plan_sheet(source)),
        }),
    }
}

/// What a stopped session would continue with — shown to the user BEFORE
/// anything resumes, so the human always has the final say.
#[tauri::command]
pub fn get_resume_preview(
    session_id: String,
    state: State<AppState>,
) -> Result<ResumePreview, String> {
    let db = state.db.lock().unwrap();
    let Some(cp) = db
        .load_checkpoint(&session_id)
        .map_err(|e| format!("could not load the checkpoint: {e}"))?
    else {
        return Ok(ResumePreview {
            exists: false,
            session_id,
            title: String::new(),
            target_app: ghosttype_core::types::TargetApp::Word,
            words_typed: 0,
            cells_filled: 0,
            chunk_index: 0,
            total_chunks: 0,
            offset_in_chunk: 0,
            pass: 0,
            updated_at_ms: 0,
        });
    };
    Ok(ResumePreview {
        exists: true,
        session_id: cp.session_id.clone(),
        title: cp
            .content
            .as_ref()
            .map(|c| c.title.clone())
            .unwrap_or_default(),
        target_app: cp.config.target_app,
        words_typed: cp.words_typed,
        cells_filled: cp.cells_filled,
        chunk_index: cp.chunk_index,
        total_chunks: cp.total_chunks,
        offset_in_chunk: cp.offset_in_chunk,
        pass: cp.pass,
        updated_at_ms: cp.updated_at_ms,
    })
}

#[tauri::command]
pub async fn resume_session(
    session_id: String,
    mode: Option<String>,
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<String, String> {
    // Load the checkpoint with its embedded content snapshot.
    let (config, content, checkpoint) = {
        let db = state.db.lock().unwrap();
        let Some(cp) = db
            .load_checkpoint(&session_id)
            .map_err(|e| format!("could not load the checkpoint: {e}"))?
        else {
            return Err(format!("No checkpoint found for session {session_id}."));
        };
        let Some(snapshot) = cp.content.clone() else {
            return Err("The checkpoint has no content snapshot — start a new session.".into());
        };
        let content = SessionContent {
            title: snapshot.title,
            chunks: snapshot.chunks,
            sheet_plan: snapshot.sheet_plan,
        };
        (cp.config.clone(), content, cp)
    };
    // "fresh" = start the same content over on a brand-new blank document;
    // anything else (the default) continues from the checkpoint.
    let fresh_copy = mode.as_deref() == Some("fresh");
    let resume_from = if fresh_copy { None } else { Some(checkpoint) };
    spawn_session(config, content, state, app, resume_from).await
}

async fn spawn_session(
    config: SessionConfig,
    content: SessionContent,
    state: State<'_, AppState>,
    app: AppHandle,
    resume_from: Option<ghosttype_core::checkpoints::Checkpoint>,
) -> Result<String, String> {
    // A new session always supersedes a live one: "redo it" must simply
    // work. Stop the current session, wait briefly for its final
    // checkpoint, and force-clear the latch if its thread already died
    // (a crashed worker must never block the next start).
    if state.flags.active.load(Ordering::Relaxed) {
        if let Some(handle) = state.session.lock().unwrap().as_ref() {
            handle.control.stop.store(true, Ordering::Relaxed);
        }
        state.flags.trigger_emergency();
        let flags = state.flags.clone();
        let settled = tauri::async_runtime::spawn_blocking(move || {
            for _ in 0..40 {
                if !flags.active.load(Ordering::Relaxed) {
                    return true;
                }
                std::thread::sleep(std::time::Duration::from_millis(50));
            }
            !flags.active.load(Ordering::Relaxed)
        })
        .await
        .unwrap_or(false);
        if !settled {
            state.flags.active.store(false, Ordering::Relaxed);
        }
    }
    // A brand-new session starts from a clean slate, always.
    state.flags.reset_emergency();

    // Gather the provider config + key off the UI thread.
    let provider = {
        let db = state.db.lock().unwrap();
        load_settings(&db).provider
    };
    let provider_and_key = tauri::async_runtime::spawn_blocking(move || {
        let key = provider
            .as_ref()
            .and_then(|p| keychain::get_api_key(p.id.as_str()).ok().flatten());
        (provider, key)
    })
    .await
    .map_err(|e| e.to_string())?;
    let (provider, api_key) = provider_and_key;

    let session_id = format!("sess-{}", now_ms());
    let control = Arc::new(SessionControl::default());
    let flags = state.flags.clone();
    flags.active.store(true, Ordering::Relaxed);
    flags.resume();
    let handle = SessionHandle {
        session_id: session_id.clone(),
        control: control.clone(),
    };
    *state.session.lock().unwrap() = Some(handle);

    let db_path = state.db_path.clone();
    let worker_session_id = session_id.clone();
    std::thread::spawn(move || {
        run_session(
            app,
            flags,
            control,
            worker_session_id,
            config,
            content,
            db_path,
            provider,
            api_key,
            resume_from,
        )
    });
    Ok(session_id)
}

#[tauri::command]
pub fn pause_session(state: State<AppState>) -> Result<(), String> {
    if !state.flags.active.load(Ordering::Relaxed) {
        return Err("No session is running.".into());
    }
    state.flags.pause_from_ui();
    Ok(())
}

#[tauri::command]
pub fn resume_session_input(state: State<AppState>) -> Result<(), String> {
    if !state.flags.active.load(Ordering::Relaxed) {
        return Err("No session is running.".into());
    }
    state.flags.resume();
    Ok(())
}

#[tauri::command]
pub fn stop_session(state: State<AppState>) -> Result<(), String> {
    if !state.flags.active.load(Ordering::Relaxed) {
        *state.session.lock().unwrap() = None;
        return Ok(());
    }
    {
        let mut slot = state.session.lock().unwrap();
        if let Some(handle) = slot.as_ref() {
            handle.control.stop.store(true, Ordering::Relaxed);
        }
        // The worker thread ends on its own; release the slot so no command
        // can talk to a dead session again.
        *slot = None;
    }
    // Wake the worker immediately if it is mid-sleep.
    state.flags.trigger_emergency();
    Ok(())
}

#[tauri::command]
pub fn update_session_instruction(
    instruction: String,
    state: State<AppState>,
) -> Result<(), String> {
    let session_slot = state.session.lock().unwrap();
    let Some(handle) = session_slot.as_ref() else {
        return Err("No active session to instruct.".into());
    };
    *handle.control.instructions.lock().unwrap() = Some(instruction);
    Ok(())
}

#[tauri::command]
pub fn get_session_history(state: State<AppState>) -> Result<Vec<SessionSummary>, String> {
    let db = state.db.lock().unwrap();
    db.list_sessions()
        .map_err(|e| format!("could not list sessions: {e}"))
}

// ---------------------------------------------------------- Voice profiles --

#[tauri::command]
pub fn save_voice_profile(
    name: String,
    sample: String,
    state: State<AppState>,
) -> Result<(), String> {
    if name.trim().is_empty() || sample.trim().len() < 40 {
        return Err(
            "Give the profile a name and paste at least a few sentences of sample text.".into(),
        );
    }
    let db = state.db.lock().unwrap();
    db.save_voice_profile(&VoiceProfile {
        name: name.trim().to_string(),
        sample: sample.trim().to_string(),
    })
    .map_err(|e| format!("could not save the profile: {e}"))
}

#[tauri::command]
pub fn list_voice_profiles(state: State<AppState>) -> Result<Vec<VoiceProfile>, String> {
    let db = state.db.lock().unwrap();
    db.list_voice_profiles()
        .map_err(|e| format!("could not list profiles: {e}"))
}

#[tauri::command]
pub fn delete_voice_profile(name: String, state: State<AppState>) -> Result<(), String> {
    let db = state.db.lock().unwrap();
    db.delete_voice_profile(&name)
        .map_err(|e| format!("could not delete the profile: {e}"))
}

// --------------------------------------------------------------- Windowing --

#[tauri::command]
pub fn enter_hud_mode(app: AppHandle) -> Result<(), String> {
    let Some(win) = app.get_webview_window("main") else {
        return Err("main window not found".into());
    };
    let (hud_w, hud_h) = (480.0_f64, 92.0_f64);
    win.set_size(tauri::LogicalSize::new(hud_w, hud_h))
        .map_err(|e| e.to_string())?;
    win.set_decorations(false).map_err(|e| e.to_string())?;
    win.set_resizable(false).map_err(|e| e.to_string())?;
    win.set_always_on_top(true).map_err(|e| e.to_string())?;
    // Park the pill in the bottom-right corner of the primary monitor.
    if let Ok(Some(monitor)) = win.primary_monitor() {
        let m_size = monitor.size();
        let m_pos = monitor.position();
        let scale = win.scale_factor().unwrap_or(1.0);
        let x = m_pos.x as f64 + m_size.width as f64 / scale - hud_w - 28.0;
        let y = m_pos.y as f64 + m_size.height as f64 / scale - hud_h - 36.0;
        win.set_position(tauri::LogicalPosition::new(x, y))
            .map_err(|e| e.to_string())?;
    }
    win.set_title("GhostType HUD").map_err(|e| e.to_string())?;
    win.show().map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn exit_hud_mode(app: AppHandle) -> Result<(), String> {
    let Some(win) = app.get_webview_window("main") else {
        return Err("main window not found".into());
    };
    win.set_always_on_top(false).map_err(|e| e.to_string())?;
    win.set_decorations(true).map_err(|e| e.to_string())?;
    win.set_resizable(true).map_err(|e| e.to_string())?;
    win.set_size(tauri::LogicalSize::new(1080.0, 720.0))
        .map_err(|e| e.to_string())?;
    win.set_title("GhostType Studio")
        .map_err(|e| e.to_string())?;
    win.center().map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn local_analysis_is_informative() {
        let text = "Sloths and Mycelium\n\nSloths navigate the canopy by smell. \
The mycelium network feeds the forest quietly. Sloths move slowly; the canopy is calm. \
Sloths, mycelium, canopy — a quiet partnership. The mycelium spreads below while \
sloths hang above, and the canopy hums with slow sloth life and deep mycelium roots.";
        let analysis = local_analysis(text);
        assert!(analysis.used_local_analyzer);
        assert!(analysis.word_count > 30);
        assert!(analysis.proposed_chunks >= 1);
        assert_eq!(analysis.plan_steps.len(), 5);
        assert!(!analysis.tone.is_empty());
        // Topic detection finds the dominant subject word.
        let topic = analysis.topic.to_lowercase();
        assert!(
            topic == "mycelium" || topic == "sloths" || topic == "canopy",
            "topic was {topic}"
        );
    }

    #[test]
    fn top_topic_avoids_stopwords() {
        let topic =
            top_topic("Between the mountains there were many rivers through about would could");
        assert!(!topic.contains("would"), "topic: {topic}");
        assert!(!topic.contains("could"));
    }

    #[test]
    fn session_content_is_derived_from_raw_source() {
        let config = SessionConfig {
            target_app: TargetApp::Word,
            ..SessionConfig::default()
        };
        let payload = StartContentPayload {
            title: "   ".into(),
            source_text: "word ".repeat(300),
        };
        let content = build_session_content(&config, &payload).unwrap();
        assert_eq!(content.chunks.len(), 1);
        assert!(content.sheet_plan.is_none());
        // A blank title falls back to the first words of the source.
        assert_eq!(content.title, "word word word word word word");

        let excel_config = SessionConfig {
            target_app: TargetApp::Excel,
            ..SessionConfig::default()
        };
        let payload = StartContentPayload {
            title: "Sheet".into(),
            source_text: "Item,Price\nDesk,100\nLamp,40".into(),
        };
        let content = build_session_content(&excel_config, &payload).unwrap();
        let plan = content.sheet_plan.expect("excel plan");
        assert_eq!(plan.rows.len(), 2);
        assert!(plan.formulas.iter().any(|f| f.expr.starts_with("=SUM(")));
        assert!(content.chunks.is_empty());
        assert_eq!(content.title, "Sheet");
    }

    #[test]
    fn empty_source_is_rejected_with_clear_error() {
        let config = SessionConfig::default();
        let payload = StartContentPayload {
            title: "t".into(),
            source_text: "   \n\n ".into(),
        };
        let err = build_session_content(&config, &payload).unwrap_err();
        assert!(err.contains("empty"));
    }

    #[test]
    fn unsupported_files_are_rejected() {
        // The file must exist — the existence check runs before the
        // extension check.
        let path = std::env::temp_dir().join("ghosttype-test-notes.exe");
        std::fs::write(&path, b"binary").expect("write temp file");
        let err = ingest_file(path.to_str().unwrap()).unwrap_err();
        assert!(
            err.contains("Unsupported file type"),
            "unexpected error: {err}"
        );
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn missing_files_report_clearly() {
        let err = ingest_file("/nonexistent/file.txt").unwrap_err();
        assert!(err.contains("cannot read"));
    }
}
