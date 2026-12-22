//! The live session controller: the conductor that runs Word/Excel passes.
//!
//! One worker thread owns the whole choreography:
//!
//! 1. open/focus the target app and let it settle,
//! 2. per pass — humanize each chunk (AI provider or the local fallback),
//!    plan the human cadence, execute it action by action while checking the
//!    interrupt flags, checkpointing continuously,
//! 3. react to loop modes (repeat / endless refine) and the session timer,
//! 4. freeze instantly on user input, then resume from the exact action that
//!    was interrupted (actions are atomic: a retried action never sent a
//!    keystroke, so nothing is ever typed twice),
//! 5. stop dead on the emergency hotkey (Ctrl+Shift+Space), a double-tap,
//!    or the Stop button.
//!
//! Resume rules (from real-PC feedback rounds):
//! * A resume NEVER opens a new document — it re-attaches to the existing
//!   window and continues from the checkpointed chunk (Ctrl+End first).
//! * Fresh sessions always start on a brand-new blank document.
//! * Mid-chunk progress is stored as "words completed in this chunk"; the
//!   remainder is recomputed from the source chunk and typed raw, so the
//!   seam matches what is already in the document.

use crate::appfocus::{open_excel, open_powerpoint, open_word, ExcelTarget};
use crate::input::{DriveError, InputBot};
use crate::interrupt::InterruptFlags;
use crate::types::{ErrorEvent, InterruptedEvent, LogEvent, LogLevel, StatusEvent};
use ghosttype_core::cadence::{plan_typing_opts, TapAction, TypingPlan};
use ghosttype_core::checkpoints::{Checkpoint, SessionContentSnapshot};
use ghosttype_core::format::{
    document_segments, plan_slides, remaining_after_words, split_leading_heading, Segment,
    SegmentStyle,
};
use ghosttype_core::providers::client::Client as ProviderClient;
use ghosttype_core::providers::{ProviderConfig, Role};
use ghosttype_core::session::{decide, now_ms, pass_kind, Decision, PassKind, TimerState};
use ghosttype_core::store::{Database, SessionSummary};
use ghosttype_core::style::{local_humanize, StyleSheet};
use ghosttype_core::types::{
    InterruptReason, ProgressReport, SessionConfig, SessionPhase, SpeedGear, TargetApp,
};
use ghosttype_core::word_plan::{shortcut_map, Shortcut, WordTarget};
use std::collections::HashMap;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::Emitter;

/// Checkpoint cadence: mid-chunk snapshots every N words.
const CHECKPOINT_EVERY_WORDS: usize = 40;

/// Commands the UI can send to a running session.
#[derive(Default)]
pub struct SessionControl {
    pub stop: AtomicBool,
    /// Mid-session instruction from the chat (applied at the next chunk).
    pub instructions: Mutex<Option<String>>,
}

/// A handle to a running session worker.
pub struct SessionHandle {
    pub session_id: String,
    pub control: Arc<SessionControl>,
}

/// Content the session runs on.
#[derive(Debug, Clone)]
pub struct SessionContent {
    pub title: String,
    pub chunks: Vec<String>,
    pub sheet_plan: Option<ghosttype_core::excel::SheetPlan>,
}

/// Frontend event channel.
struct SessionEvents {
    app: tauri::AppHandle,
}

impl SessionEvents {
    fn status(&self, phase: SessionPhase, detail: Option<String>) {
        let _ = self
            .app
            .emit("session://status", StatusEvent { phase, detail });
    }

    fn log(&self, level: LogLevel, message: impl Into<String>) {
        let _ = self.app.emit(
            "session://log",
            LogEvent {
                level,
                message: message.into(),
                ts_ms: now_ms(),
            },
        );
    }

    fn info(&self, message: impl Into<String>) {
        self.log(LogLevel::Info, message);
    }

    fn warn(&self, message: impl Into<String>) {
        self.log(LogLevel::Warn, message);
    }

    fn interrupted(&self, event: &InterruptedEvent) {
        let _ = self.app.emit("session://interrupted", event);
    }

    fn error(&self, message: String, recoverable: bool, tag: Option<String>) {
        let _ = self.app.emit(
            "session://error",
            ErrorEvent {
                message,
                recoverable,
                tag,
            },
        );
    }
}

enum SessionFailure {
    Stopped,
    Failed(String),
}

type SessionResult = Result<(), SessionFailure>;

/// Run one complete session on its own thread. This is the thread entrypoint.
#[allow(clippy::too_many_arguments)]
pub fn run_session(
    app: tauri::AppHandle,
    flags: Arc<InterruptFlags>,
    control: Arc<SessionControl>,
    session_id: String,
    config: SessionConfig,
    content: SessionContent,
    db_path: PathBuf,
    provider: Option<ProviderConfig>,
    api_key: Option<String>,
    resume_from: Option<Checkpoint>,
) {
    let emit = SessionEvents { app };
    // Panic isolation: a crashing worker must never leave the app in the
    // "a session is already running" state that blocks every future start.
    let result = catch_unwind(AssertUnwindSafe(|| {
        Worker::run(
            &emit,
            flags.clone(),
            control,
            session_id,
            config,
            content,
            db_path,
            provider,
            api_key,
            resume_from,
        )
    }));
    // Read why we stopped (double-tap / hotkey) before the latch resets.
    let stop_reason = flags.take_stop_reason();
    flags.active.store(false, Ordering::Relaxed);
    // A finished session must never leave the emergency latch on — the
    // next session would die instantly on its very first action.
    flags.reset_emergency();
    match result {
        Ok(Ok(_stats)) => {
            emit.status(SessionPhase::Complete, None);
            emit.info("Session complete.");
        }
        Ok(Err(SessionFailure::Stopped)) => {
            let detail = match stop_reason {
                Some(InterruptReason::DoubleTap) => Some(
                    "Stopped by double-tap — resume from the HUD whenever you're ready.".into(),
                ),
                Some(InterruptReason::EmergencyHotkey) => {
                    Some("Stopped by the emergency hotkey — resume whenever you're ready.".into())
                }
                _ => None,
            };
            emit.status(SessionPhase::Stopped, detail);
            emit.info("Session stopped. Progress is checkpointed — you can resume.");
        }
        Ok(Err(SessionFailure::Failed(msg))) => {
            emit.status(SessionPhase::Failed, Some(msg.clone()));
            emit.error(msg, false, None);
        }
        Err(_panic) => {
            let msg = "The session hit an unexpected error and was recovered — you can start again right away."
                .to_string();
            emit.status(SessionPhase::Failed, Some(msg.clone()));
            emit.error(msg, false, None);
        }
    }
}

struct WorkerStats {
    words_typed: u64,
    cells_filled: u64,
    title: String,
}

/// Everything the pass loops need, in one place (avoids 15-argument functions).
struct Worker<'a> {
    emit: &'a SessionEvents,
    flags: Arc<InterruptFlags>,
    control: Arc<SessionControl>,
    input: InputBot,
    db: Database,
    session_id: String,
    created_at_ms: u64,
    config: SessionConfig,
    content: SessionContent,
    provider: Option<ProviderConfig>,
    api_key: Option<String>,
    timer: TimerState,
    sheet: StyleSheet,
    words_typed: u64,
    cells_filled: u64,
    total_words: u64,
    pass: usize,
    /// True while this worker is a resume of a checkpointed session.
    resuming: bool,
    /// Words already completed in the first (partial) chunk at resume time.
    resume_offset_words: usize,
    /// Excel resume: the sheet cell recorded by the checkpoint.
    resume_cell: Option<String>,
    /// Mid-chunk resume: the exact text still to type (from the checkpoint).
    resume_partial_text: Option<String>,
    /// The word-family app actually focused (Word vs Writer vs PowerPoint).
    word_target: WordTarget,
    /// The composed text currently being typed (for mid-chunk checkpoints).
    current_compose: String,
}

impl<'a> Worker<'a> {
    #[allow(clippy::too_many_arguments)]
    fn run(
        emit: &'a SessionEvents,
        flags: Arc<InterruptFlags>,
        control: Arc<SessionControl>,
        session_id: String,
        config: SessionConfig,
        content: SessionContent,
        db_path: PathBuf,
        provider: Option<ProviderConfig>,
        api_key: Option<String>,
        resume_from: Option<Checkpoint>,
    ) -> Result<WorkerStats, SessionFailure> {
        let db = Database::open(&db_path).map_err(|e| {
            SessionFailure::Failed(format!("could not open the local database: {e}"))
        })?;
        let input = InputBot::new(flags.clone()).map_err(SessionFailure::Failed)?;

        // Reconstruct timer + style state from the checkpoint when resuming.
        let started = now_ms();
        let timer = match (&resume_from, config.duration_secs) {
            (Some(cp), Some(dur_secs)) => {
                let remaining = cp
                    .remaining_ms
                    .unwrap_or(dur_secs * 1000)
                    .min(dur_secs * 1000);
                TimerState::with_start(
                    Some(dur_secs * 1000),
                    started.saturating_sub(dur_secs * 1000 - remaining),
                )
            }
            _ => TimerState::new(config.duration_secs.map(|s| s * 1000)),
        };
        let sheet = match &resume_from {
            Some(cp)
                if !cp.style_sheet.key_terms.is_empty() || cp.style_sheet.fingerprint.is_some() =>
            {
                cp.style_sheet.clone()
            }
            _ => StyleSheet::new(config.voice_style, config.style_sample.as_deref()),
        };
        let pass = resume_from.as_ref().map(|c| c.pass).unwrap_or(0);
        let mut start_chunk = resume_from.as_ref().map(|c| c.chunk_index).unwrap_or(0);
        let words_typed = resume_from.as_ref().map(|c| c.words_typed).unwrap_or(0);
        let cells_filled = resume_from.as_ref().map(|c| c.cells_filled).unwrap_or(0);
        let word_target = match config.target_app {
            TargetApp::PowerPoint => WordTarget::MicrosoftPowerPoint,
            _ => WordTarget::MicrosoftWord,
        };

        // Resume bookkeeping. Checkpoints written by older builds stored a
        // nonsense chunk index (the raw words_typed counter) mid-chunk; those
        // are clamped here so a stale checkpoint degrades to a fresh start
        // instead of skipping the whole document.
        let (resuming, resume_offset_words, resume_cell, resume_partial_text) = match &resume_from {
            Some(cp) => {
                let (mut partial, mut offset) = (cp.partial_text.clone(), cp.offset_in_chunk);
                if start_chunk > content.chunks.len() {
                    emit.warn(
                        "That checkpoint points past the end of the content — starting the \
                         document fresh."
                            .into(),
                    );
                    start_chunk = 0;
                    partial = None;
                    offset = 0;
                }
                (true, offset, cp.cell.clone(), partial)
            }
            None => (false, 0, None, None),
        };

        let total_words: u64 = content
            .chunks
            .iter()
            .map(|c| c.split_whitespace().count())
            .sum::<usize>() as u64;

        let mut worker = Worker {
            emit,
            flags,
            control,
            input,
            db,
            session_id,
            created_at_ms: started,
            config,
            content,
            provider,
            api_key,
            timer,
            sheet,
            words_typed,
            cells_filled,
            total_words,
            pass,
            resuming,
            resume_offset_words,
            resume_cell,
            resume_partial_text,
            word_target,
            current_compose: String::new(),
        };

        let result = worker.run_all_passes(&mut start_chunk);
        let stats = WorkerStats {
            words_typed: worker.words_typed,
            cells_filled: worker.cells_filled,
            title: worker.content.title.clone(),
        };
        let phase = match &result {
            Ok(()) => SessionPhase::Complete,
            Err(SessionFailure::Stopped) => SessionPhase::Stopped,
            Err(SessionFailure::Failed(_)) => SessionPhase::Failed,
        };
        let _ = worker.db.save_session_summary(&SessionSummary {
            id: worker.session_id.clone(),
            created_at_ms: worker.created_at_ms,
            target_app: worker.config.target_app,
            status: phase,
            words_typed: stats.words_typed,
            cells_filled: stats.cells_filled,
            title: stats.title.clone(),
        });
        result.map(|()| stats)
    }

    fn run_all_passes(&mut self, start_chunk: &mut usize) -> SessionResult {
        // 1. Attach to the target app. A resume re-attaches to the EXISTING
        //    document (never a new one); a fresh session opens the app and
        //    starts on a brand-new blank document.
        if self.resuming {
            self.attach_to_existing_document()?;
        } else {
            let (word_target, excel_target) = match self.config.target_app {
                TargetApp::Word => {
                    let t = self.open_target_word()?;
                    self.word_target = t;
                    (Some(t), None)
                }
                TargetApp::Excel => (None, Some(self.open_target_excel()?)),
                TargetApp::PowerPoint => {
                    let t = self.open_target_powerpoint()?;
                    self.word_target = t;
                    (Some(t), None)
                }
            };
            let microsoft = matches!(
                word_target,
                Some(WordTarget::MicrosoftWord | WordTarget::MicrosoftPowerPoint)
            ) || matches!(excel_target, Some(ExcelTarget::MicrosoftExcel));
            self.begin_fresh_document(microsoft)?;
        }

        // 2. Gentle opening choreography: glide the mouse to a neutral spot
        //    (never clicking), so the session visibly "wakes up".
        if let Some((w, h)) = self.input.display_size() {
            let (fx, fy) = self.flags.mouse_position();
            let (tx, ty) = (f64::from(w) * 0.46, f64::from(h) * 0.58);
            let path = ghosttype_core::mousepath::plan_path((fx, fy), (tx, ty), 1234);
            // Cosmetic — failures here must not kill the session.
            let _ = self.drive(|input| input.move_mouse_smooth(&path));
        }

        // 3. The pass loop.
        loop {
            // From pass two on, the target app comes back to the front —
            // exactly where a person would put their eyes again. This now
            // focuses the existing window instead of launching a new one.
            if self.pass > 0 {
                self.refocus_target()?;
            }
            let result = match self.config.target_app {
                TargetApp::Word => {
                    // Endless Refine works on an improved draft after pass one.
                    let chunks =
                        if pass_kind(self.config.loop_mode, self.pass) == PassKind::Refinement {
                            vec![self.refined_draft()]
                        } else {
                            self.content.chunks.clone()
                        };
                    let target = self.stored_word_target();
                    self.word_pass(&chunks, *start_chunk, target)
                }
                TargetApp::Excel => self.excel_pass(),
                // Presentations build one slide plan per chunk, with the
                // title typed into the title placeholder, body bullets into
                // the content placeholder, and Ctrl+M between slides.
                TargetApp::PowerPoint => {
                    let chunks =
                        if pass_kind(self.config.loop_mode, self.pass) == PassKind::Refinement {
                            vec![self.refined_draft()]
                        } else {
                            self.content.chunks.clone()
                        };
                    let target = self.stored_word_target();
                    self.powerpoint_pass(&chunks, *start_chunk, target)
                }
            };
            result?;
            // Once the interrupted chunk resumed, its partial offset is
            // consumed — later chunks always start at word zero.
            self.resume_offset_words = 0;
            *start_chunk = 0;
            self.resuming = false;

            let expired = self.timer.is_expired(now_ms());
            match decide(self.config.loop_mode, true, expired, false) {
                Decision::CompleteSession => return Ok(()),
                Decision::Continue => return Ok(()),
                Decision::StartNextPass => {
                    self.info(format!(
                        "Pass {} complete — {}",
                        self.pass + 1,
                        match pass_kind(self.config.loop_mode, self.pass + 1) {
                            PassKind::Fresh => "starting the work again from the top.",
                            PassKind::Refinement => "refining the active draft.",
                        }
                    ));
                    let target = self.config.target_app;
                    self.drive(move |input| clear_active_document(input, &target))?;
                    self.pass += 1;
                }
            }
        }
    }

    /// Re-attach to the existing document/sheet at resume time. The window
    /// is focused in place (open_word and friends never spawn duplicates);
    /// for Word the caret jumps to the document end before typing continues.
    fn attach_to_existing_document(&mut self) -> SessionResult {
        match self.config.target_app {
            TargetApp::Word => {
                self.word_target = self.open_target_word()?;
                self.info(
                    "Continuing in your open Word document — jumping to where the text ends…",
                );
                self.drive(|input| input.combo(true, false, false, "End"))?;
                self.drive(|input| input.sleep_interruptible(350))?;
            }
            TargetApp::PowerPoint => {
                self.word_target = self.open_target_powerpoint()?;
                self.info(
                    "Continuing the presentation — the remaining sections land on new slides.",
                );
            }
            TargetApp::Excel => {
                self.open_target_excel()?;
                self.info("Continuing in the open workbook from the checkpointed row…");
            }
        }
        Ok(())
    }

    /// The word/presentation target actually in focus.
    fn stored_word_target(&self) -> WordTarget {
        self.word_target
    }

    /// A real person starts from a clean page: a new blank document in the
    /// target app (Ctrl+N — Office always opens one; LibreOffice already
    /// opens fresh when launched), then a maximized window so the work is
    /// the first thing on screen. RESUMES NEVER RUN THIS.
    fn begin_fresh_document(&mut self, microsoft: bool) -> SessionResult {
        if microsoft {
            self.info("Opening a new blank document…");
            self.drive(|input| input.combo(true, false, false, "n"))?;
            self.drive(|input| input.sleep_interruptible(900))?;
        } else {
            self.info("Starting on a fresh document…");
        }
        self.info("Maximizing the window…");
        self.drive(|input| input.maximize_window())?;
        self.drive(|input| input.sleep_interruptible(500))?;
        Ok(())
    }

    /// Bring the target app back to the front. On Windows this focuses the
    /// existing window by class — it can never spawn a duplicate instance
    /// again (the old `start winword.exe` re-focus opened a second Word with
    /// a blank document, which is exactly what users saw on resume).
    fn refocus_target(&mut self) -> SessionResult {
        let opened = match self.config.target_app {
            TargetApp::Word => open_word().map(|_| ()),
            TargetApp::Excel => open_excel().map(|_| ()),
            TargetApp::PowerPoint => open_powerpoint().map(|_| ()),
        };
        if let Err(e) = opened {
            self.emit
                .warn(format!("Could not re-focus the target app: {e}"));
        }
        self.drive(|input| input.sleep_interruptible(500))?;
        Ok(())
    }

    /// A short, natural cursor glide — a person's hand never parks in one
    /// spot for hours, but it also never teleports across the whole screen.
    /// Runs between chunks and rows, and after every resume.
    fn stretch_cursor(&mut self) -> SessionResult {
        if self.config.speed_gear == SpeedGear::InstantFinish {
            return Ok(());
        }
        if let Some((w, h)) = self.input.display_size() {
            let (fx, fy) = self.flags.mouse_position();
            let seed = 900u64 + (self.pass as u64) * 37 + (self.words_typed % 97);
            let drift = ((seed as f64 * 0.37).fract() - 0.5) * 90.0;
            let (tx, ty) = (
                (fx + drift).clamp(f64::from(w) * 0.08, f64::from(w) * 0.92),
                (fy - drift.abs()).clamp(f64::from(h) * 0.08, f64::from(h) * 0.92),
            );
            let path = ghosttype_core::mousepath::plan_path((fx, fy), (tx, ty), seed);
            // Cosmetic — a blocked glide must never stop the session.
            let _ = self.drive(|input| input.move_mouse_smooth(&path));
        }
        Ok(())
    }

    fn open_target_word(&mut self) -> Result<WordTarget, SessionFailure> {
        self.info(format!("Opening {}…", self.config.target_app.label()));
        match open_word() {
            Ok(target) => {
                self.info(format!("Focused {}.", word_target_label(target)));
                self.drive(|input| input.sleep_interruptible(1200))?;
                Ok(target)
            }
            Err(e) => {
                self.emit
                    .error(e.clone(), false, Some("target_app_missing".into()));
                Err(SessionFailure::Failed(e))
            }
        }
    }

    fn open_target_powerpoint(&mut self) -> Result<WordTarget, SessionFailure> {
        self.info(format!("Opening {}…", self.config.target_app.label()));
        match open_powerpoint() {
            Ok(target) => {
                self.info(format!("Focused {}.", word_target_label(target)));
                self.drive(|input| input.sleep_interruptible(1200))?;
                Ok(target)
            }
            Err(e) => {
                self.emit
                    .error(e.clone(), false, Some("target_app_missing".into()));
                Err(SessionFailure::Failed(e))
            }
        }
    }

    fn open_target_excel(&mut self) -> Result<ExcelTarget, SessionFailure> {
        self.info(format!("Opening {}…", self.config.target_app.label()));
        match open_excel() {
            Ok(target) => {
                self.info(format!("Focused {}.", target.label()));
                self.drive(|input| input.sleep_interruptible(1200))?;
                Ok(target)
            }
            Err(e) => {
                self.emit
                    .error(e.clone(), false, Some("target_app_missing".into()));
                Err(SessionFailure::Failed(e))
            }
        }
    }

    /// Pause-aware action executor. Actions are atomic (see [`InputBot::tap`]):
    /// a retried action never sent a keystroke, so retries are always safe.
    fn drive<T>(
        &mut self,
        mut action: impl FnMut(&mut InputBot) -> Result<T, DriveError>,
    ) -> Result<T, SessionFailure> {
        loop {
            if self.control.stop.load(Ordering::Relaxed) || self.flags.emergency() {
                return Err(SessionFailure::Stopped);
            }
            match action(&mut self.input) {
                Ok(value) => return Ok(value),
                Err(DriveError::Paused) => {
                    self.on_paused()?;
                }
                Err(DriveError::Stopped) => return Err(SessionFailure::Stopped),
                Err(DriveError::Failed(m)) => return Err(SessionFailure::Failed(m)),
            }
        }
    }

    /// The bot froze mid-action: emit the interrupt event, pause the timer and
    /// wait (indefinitely) until the user resumes or stops.
    fn on_paused(&mut self) -> SessionResult {
        self.emit.interrupted(&InterruptedEvent {
            reason: self
                .flags
                .pause_reason()
                .unwrap_or(InterruptReason::KeyPressed),
            cursor: Some(self.flags.mouse_position()),
            chunk_index: self.pass,
            cell: None,
            remaining_ms: self.timer.remaining_ms(now_ms()),
        });
        self.emit.status(
            SessionPhase::PausedByUser,
            Some("Froze on user input — press Resume to continue, or double-tap to stop.".into()),
        );
        self.timer.pause(now_ms());
        loop {
            if self.control.stop.load(Ordering::Relaxed) || self.flags.emergency() {
                return Err(SessionFailure::Stopped);
            }
            if !self.flags.is_paused() {
                break;
            }
            std::thread::sleep(Duration::from_millis(80));
        }
        self.timer.resume(now_ms());
        self.emit
            .status(SessionPhase::Working, Some("Resumed.".into()));
        // Wake up like a person would: the hand drifts, the eyes go back
        // to the document, and the cursor keeps moving from here on.
        self.stretch_cursor()?;
        self.refocus_target()?;
        Ok(())
    }

    fn info(&self, message: impl Into<String>) {
        self.emit.info(message);
    }

    fn take_instruction(&mut self) -> Option<String> {
        self.control.instructions.lock().unwrap().take()
    }

    /// A full checkpoint at the current position. `offset_in_chunk` counts
    /// the words of [`Worker::current_compose`] already typed; `partial_text`
    /// (mid-chunk snapshots) is the exact text still to type, so a resume
    /// continues with a perfect seam.
    #[allow(clippy::too_many_arguments)]
    fn save_checkpoint(
        &self,
        chunk_index: usize,
        total_chunks: usize,
        offset_in_chunk: usize,
        cell: Option<String>,
        partial_text: Option<String>,
    ) {
        let snapshot = SessionContentSnapshot {
            title: self.content.title.clone(),
            chunks: self.content.chunks.clone(),
            sheet_plan: self.content.sheet_plan.clone(),
        };
        let cp = Checkpoint {
            session_id: self.session_id.clone(),
            config: self.config.clone(),
            phase: SessionPhase::Working,
            pass: self.pass,
            chunk_index,
            total_chunks,
            offset_in_chunk,
            cell,
            cursor: Some(self.flags.mouse_position()),
            words_typed: self.words_typed,
            cells_filled: self.cells_filled,
            remaining_ms: self.timer.remaining_ms(now_ms()),
            style_sheet: self.sheet.clone(),
            updated_at_ms: now_ms(),
            content: Some(snapshot),
            partial_text,
        };
        if let Err(e) = self.db.save_checkpoint(&cp) {
            self.emit.warn(format!("Checkpoint save failed: {e}"));
        }
    }

    fn save_summary(&self, status: SessionPhase) {
        let _ = self.db.save_session_summary(&SessionSummary {
            id: self.session_id.clone(),
            created_at_ms: self.created_at_ms,
            target_app: self.config.target_app,
            status,
            words_typed: self.words_typed,
            cells_filled: self.cells_filled,
            title: self.content.title.clone(),
        });
    }

    fn report(&self, chunk_index: usize, total_chunks: usize) {
        let elapsed = self.timer.elapsed_ms(now_ms());
        let wpm = if elapsed > 3000 {
            self.words_typed as f64 / (elapsed as f64 / 60_000.0)
        } else {
            0.0
        };
        let _ = self.emit.app.emit(
            "session://progress",
            ProgressReport {
                phase: SessionPhase::Working,
                wpm,
                words_typed: self.words_typed,
                total_words: self.total_words,
                cells_filled: self.cells_filled,
                elapsed_ms: elapsed,
                remaining_ms: self.timer.remaining_ms(now_ms()),
                chunk_index,
                total_chunks,
                pass: self.pass,
            },
        );
    }

    /// Humanize one chunk: AI provider when configured, local fallback else.
    fn humanize(&self, chunk: &str, extra: Option<&str>) -> String {
        if let (Some(cfg), Some(key)) = (self.provider.as_ref(), self.api_key.as_deref()) {
            let client = ProviderClient::new();
            let request = ghosttype_core::prompts::humanize_request(
                chunk,
                self.config.voice_style,
                &self.sheet,
                extra,
            );
            match client.send(cfg, key, Role::Humanizer, &request) {
                Ok(reply) if !reply.trim().is_empty() => {
                    return reply.trim().to_string();
                }
                Ok(_) => {}
                Err(e) => {
                    self.emit.warn(format!(
                        "AI humanization failed ({e}); using the local humanizer."
                    ));
                }
            }
        }
        local_humanize(chunk, self.config.voice_style, now_ms())
    }

    /// Produce a refined full draft (Endless Refine mode).
    fn refined_draft(&mut self) -> String {
        let draft: String = self.content.chunks.join("\n\n");
        // Take the mutable bits first, then clone the shared config so the
        // borrow checker sees no overlap.
        let extra = self.take_instruction();
        let provider = self.provider.clone();
        let api_key = self.api_key.clone();
        let sheet = self.sheet.clone();
        if let (Some(cfg), Some(key)) = (provider.as_ref(), api_key.as_deref()) {
            let client = ProviderClient::new();
            let request = ghosttype_core::prompts::refine_request(
                &draft,
                self.config.voice_style,
                &sheet,
                self.pass,
                extra.as_deref(),
            );
            match client.send(cfg, key, Role::Humanizer, &request) {
                Ok(reply) if !reply.trim().is_empty() => {
                    return reply.trim().to_string();
                }
                Ok(_) => {}
                Err(e) => {
                    self.emit
                        .warn(format!("AI refinement failed ({e}); refining locally."));
                }
            }
        }
        local_humanize(&draft, self.config.voice_style, now_ms())
    }

    /// The text a chunk will actually produce: its leading heading kept
    /// verbatim (fidelity) + the humanized body.
    fn compose_chunk(&mut self, chunk: &str, extra: Option<String>) -> String {
        match split_leading_heading(chunk) {
            Some((level, title, body)) => {
                let humanized = if body.trim().is_empty() {
                    String::new()
                } else {
                    self.humanize(&body, extra.as_deref())
                };
                let mut composed = format!("{}{}\n\n", "#".repeat(level as usize), title);
                composed.push_str(&humanized);
                composed
            }
            None => self.humanize(chunk, extra.as_deref()),
        }
    }

    // ---------------------------------------------------------------- Word --

    /// One pass over the Word chunks: humanize → markdown-clean segments →
    /// native formatting (heading styles, bullet lists) → live typing.
    fn word_pass(
        &mut self,
        chunks: &[String],
        start_chunk: usize,
        word_target: WordTarget,
    ) -> SessionResult {
        let shortcuts = shortcut_map(word_target);
        let total_chunks = chunks.len();
        for (chunk_index, chunk_text) in chunks.iter().enumerate().skip(start_chunk) {
            // Every few chunks the hand drifts a little, like a real person's.
            if chunk_index % 3 == 2 {
                self.stretch_cursor()?;
            }
            // The "thinking" beat before typing.
            self.emit.status(
                SessionPhase::Thinking,
                Some(format!("Chunk {}/{}", chunk_index + 1, total_chunks)),
            );
            let extra = self.take_instruction();
            let chunk = chunk_text.clone();

            // Resuming mid-chunk: type the EXACT remaining text the
            // checkpoint stored (perfect seam), or — for checkpoints written
            // by older builds — the un-typed remainder of the raw chunk.
            // No re-humanization either way: the seam has to match the words
            // already sitting in the document.
            let (compose, mut words_done) = if self.resuming && chunk_index == start_chunk {
                if let Some(partial) = self.resume_partial_text.clone() {
                    if partial.trim().is_empty() {
                        self.info("That chunk was already finished — moving to the next one.");
                    } else {
                        self.info("Continuing mid-chunk — exactly where the text stopped.");
                    }
                    (partial, 0)
                } else if self.resume_offset_words > 0 {
                    let rem = remaining_after_words(&chunk, self.resume_offset_words);
                    self.info(format!(
                        "Continuing mid-chunk from word {} of this section.",
                        self.resume_offset_words
                    ));
                    (rem, 0)
                } else {
                    (self.compose_chunk(&chunk, extra), 0)
                }
            } else {
                (self.compose_chunk(&chunk, extra), 0)
            };

            self.current_compose = compose.clone();
            if compose.trim().is_empty() {
                self.save_checkpoint(chunk_index + 1, total_chunks, 0, None, None);
                self.save_summary(SessionPhase::Working);
                self.report(chunk_index, total_chunks);
                continue;
            }
            let segments = document_segments(&compose);
            self.emit.status(SessionPhase::Working, None);
            self.type_segments(
                &segments,
                &shortcuts,
                chunk_index,
                total_chunks,
                &mut words_done,
            )?;

            // Learn from the finished chunk so the next one matches its voice.
            self.sheet.learn(&compose);

            self.save_checkpoint(chunk_index + 1, total_chunks, 0, None, None);
            self.save_summary(SessionPhase::Working);
            self.report(chunk_index, total_chunks);

            if self.timer.is_expired(now_ms()) {
                return Ok(());
            }
        }
        Ok(())
    }

    /// Type styled segments with native formatting: heading styles before
    /// headings, the bullet-list toggle per bullet run, plain body after.
    fn type_segments(
        &mut self,
        segments: &[Segment],
        shortcuts: &HashMap<Shortcut, (bool, bool, bool, String)>,
        chunk_index: usize,
        total_chunks: usize,
        words_done: &mut usize,
    ) -> SessionResult {
        let instant = self.config.speed_gear == SpeedGear::InstantFinish;
        let mut numbered = 0u32;
        let mut prev_was_heading = false;
        let mut in_bullets = false;

        for seg in segments {
            if seg.text.trim().is_empty() {
                continue;
            }
            let style = seg.style;

            // --- style transitions -------------------------------------------
            if !instant {
                // Leave a bullet run before anything else.
                if in_bullets && style != SegmentStyle::Bullet {
                    self.apply_shortcut(shortcuts, &Shortcut::BodyText)?;
                    in_bullets = false;
                }
                match style {
                    SegmentStyle::Title | SegmentStyle::Heading => {
                        let kind = match seg.level {
                            2 => Shortcut::Heading2,
                            3 => Shortcut::Heading3,
                            _ => Shortcut::Heading1,
                        };
                        self.apply_shortcut(shortcuts, &kind)?;
                        in_bullets = false;
                        numbered = 0;
                        prev_was_heading = true;
                    }
                    SegmentStyle::Bullet => {
                        if !in_bullets {
                            self.apply_shortcut(shortcuts, &Shortcut::BulletList)?;
                            in_bullets = true;
                        }
                        prev_was_heading = false;
                    }
                    SegmentStyle::Numbered => {
                        numbered += 1;
                        prev_was_heading = false;
                    }
                    SegmentStyle::Body => {
                        // Word continues heading/bullet style after Return;
                        // switch back to normal text first.
                        if prev_was_heading {
                            self.apply_shortcut(shortcuts, &Shortcut::BodyText)?;
                        }
                        prev_was_heading = false;
                    }
                }
            }

            // --- the text ------------------------------------------------------
            let text = if style == SegmentStyle::Numbered && !instant {
                format!("{numbered}. {}", seg.text)
            } else {
                seg.text.clone()
            };
            self.type_segment(&text, chunk_index, total_chunks, words_done)?;
            // Paragraph break after every block.
            self.drive(|input| input.tap('\n'))?;
            self.drive(|input| input.sleep_interruptible(140))?;
        }

        // Close any trailing bullet run.
        if in_bullets {
            self.apply_shortcut(shortcuts, &Shortcut::BodyText)?;
        }
        Ok(())
    }

    fn apply_shortcut(
        &mut self,
        shortcuts: &HashMap<Shortcut, (bool, bool, bool, String)>,
        kind: &Shortcut,
    ) -> SessionResult {
        if let Some((c, a, s, k)) = shortcuts.get(kind).cloned() {
            self.drive(move |input| input.combo(c, a, s, &k))?;
            self.drive(|input| input.sleep_interruptible(160))?;
        }
        Ok(())
    }

    /// Type one paragraph of plain text with the planned human cadence (or
    /// instantly). Keystrokes are atomic; the cadence sleeps run as their own
    /// retryable actions. Progress is checkpointed every 40 words.
    fn type_segment(
        &mut self,
        text: &str,
        chunk_index: usize,
        total_chunks: usize,
        words_done: &mut usize,
    ) -> SessionResult {
        let seg_words = text.split_whitespace().count();
        if text.trim().is_empty() {
            return Ok(());
        }
        if self.config.speed_gear == SpeedGear::InstantFinish {
            self.drive(|input| input.text_blob(text))?;
            self.drive(|input| input.sleep_interruptible(30))?;
            *words_done += seg_words;
            self.words_typed += seg_words as u64;
            return Ok(());
        }

        let seed =
            now_ms() ^ ((self.pass as u64) << 24) ^ (*words_done as u64) ^ (text.len() as u64);
        let plan: TypingPlan =
            plan_typing_opts(text, self.config.speed_gear, seed, self.config.human_slips);
        let mut since_ckpt = 0usize;
        for action in &plan.actions {
            match *action {
                TapAction::Key { ch, delay_ms } => {
                    self.drive(|input| input.tap(ch))?;
                    self.drive(|input| input.sleep_interruptible(delay_ms))?;
                    if ch == ' ' {
                        *words_done += 1;
                        self.words_typed += 1;
                        since_ckpt += 1;
                    }
                }
                TapAction::Backspace { count, delay_ms } => {
                    for _ in 0..count {
                        self.drive(|input| input.tap_backspace())?;
                        self.drive(|input| input.sleep_interruptible(delay_ms))?;
                    }
                }
                TapAction::Pause { ms } => {
                    self.drive(|input| input.sleep_interruptible(ms))?;
                }
            }
            if since_ckpt >= CHECKPOINT_EVERY_WORDS {
                since_ckpt = 0;
                // Snapshot the exact words still to type so a resume has a
                // perfect seam (the raw chunk alone cannot reproduce it).
                let remaining = remaining_after_words(&self.current_compose, *words_done);
                self.save_checkpoint(
                    chunk_index,
                    total_chunks,
                    *words_done,
                    None,
                    Some(remaining),
                );
                self.report(chunk_index, total_chunks);
            }
        }
        // The final word of a segment has no trailing space tap.
        if seg_words > 0 {
            *words_done += 1;
            self.words_typed += 1;
        }
        Ok(())
    }

    // ----------------------------------------------------------- PowerPoint --

    /// One pass over the PowerPoint chunks: each chunk becomes one or more
    /// slides — title into the title placeholder, body bullets into the
    /// content placeholder, Ctrl+M between slides.
    fn powerpoint_pass(
        &mut self,
        chunks: &[String],
        start_chunk: usize,
        _word_target: WordTarget,
    ) -> SessionResult {
        let _ = _word_target;
        let total_chunks = chunks.len();
        // A fresh session types into the blank slide PowerPoint opened with
        // Ctrl+N; everything after needs a new slide (Ctrl+M).
        let mut need_new_slide = self.resuming;
        for (chunk_index, chunk_text) in chunks.iter().enumerate().skip(start_chunk) {
            if chunk_index % 3 == 2 {
                self.stretch_cursor()?;
            }
            self.emit.status(
                SessionPhase::Thinking,
                Some(format!("Slides {}/{}", chunk_index + 1, total_chunks)),
            );
            let extra = self.take_instruction();
            let chunk = chunk_text.clone();
            let (compose, mut words_done) = if self.resuming && chunk_index == start_chunk {
                if let Some(partial) = self.resume_partial_text.clone() {
                    (partial, 0)
                } else if self.resume_offset_words > 0 {
                    (remaining_after_words(&chunk, self.resume_offset_words), 0)
                } else {
                    (self.compose_chunk(&chunk, extra), 0)
                }
            } else {
                (self.compose_chunk(&chunk, extra), 0)
            };

            self.current_compose = compose.clone();
            if compose.trim().is_empty() {
                self.save_checkpoint(chunk_index + 1, total_chunks, 0, None, None);
                self.save_summary(SessionPhase::Working);
                self.report(chunk_index, total_chunks);
                continue;
            }
            self.emit.status(SessionPhase::Working, None);
            let slides = plan_slides(&compose);
            for slide in &slides {
                if need_new_slide {
                    self.drive(|input| input.combo(true, false, false, "m"))?;
                    self.drive(|input| input.sleep_interruptible(350))?;
                }
                need_new_slide = true;

                if !slide.title.is_empty() {
                    self.type_segment(&slide.title, chunk_index, total_chunks, &mut words_done)?;
                }
                // Jump from the title to the content placeholder.
                if !slide.bullets.is_empty() {
                    self.drive(|input| input.combo(true, false, false, "Return"))?;
                    self.drive(|input| input.sleep_interruptible(250))?;
                }
                for (j, bullet) in slide.bullets.iter().enumerate() {
                    if j > 0 {
                        self.drive(|input| input.tap('\n'))?;
                        self.drive(|input| input.sleep_interruptible(130))?;
                    }
                    self.type_segment(bullet, chunk_index, total_chunks, &mut words_done)?;
                }
            }

            self.save_checkpoint(chunk_index + 1, total_chunks, 0, None, None);
            self.save_summary(SessionPhase::Working);
            self.report(chunk_index, total_chunks);

            if self.timer.is_expired(now_ms()) {
                return Ok(());
            }
        }
        Ok(())
    }

    // --------------------------------------------------------------- Excel --

    fn excel_pass(&mut self) -> SessionResult {
        let Some(plan) = self.content.sheet_plan.clone() else {
            return Err(SessionFailure::Failed(
                "No spreadsheet plan was provided for this session.".into(),
            ));
        };
        let step_delay = match self.config.speed_gear {
            SpeedGear::Cinematic => 85,
            SpeedGear::FastForward => 25,
            SpeedGear::InstantFinish => 8,
        };
        let total_chunks = plan.rows.len();

        // Resume position: the checkpointed cell (sheet 0-based row just
        // below the last completed data row). 0 = start from the headers.
        // Data row r lives at sheet 0-based row r+1, so a parsed sheet row
        // of `k` means data rows 0..k-1 are done → continue at index k.
        let (typed_row, headers_done) = if self.resuming {
            let parsed = self
                .resume_cell
                .as_deref()
                .and_then(ghosttype_core::excel::parse_a1)
                .map(|(r, _)| r)
                .unwrap_or(0);
            (parsed, parsed >= 1)
        } else {
            (0, false)
        };
        let next_data_row = typed_row;

        if headers_done {
            self.info(format!(
                "Resuming after sheet row {typed_row} — skipping the headers and finished rows."
            ));
        } else {
            // Header row: type with Tab between cells, then bold the whole row.
            self.emit
                .status(SessionPhase::Working, Some("Typing headers…".into()));
            self.navigate_to(0, 0, step_delay)?;
            for (c, col) in plan.columns.iter().enumerate() {
                let header = col.header.clone();
                if c > 0 {
                    self.drive(|input| input.combo(false, false, false, "Tab"))?;
                }
                self.type_cell_text(&header, step_delay)?;
            }
            // Commit the row and bold it (Shift+Space selects the row in Excel).
            self.drive(|input| input.combo(true, false, false, "Home"))?;
            self.drive(|input| input.combo(false, false, true, "Space"))?;
            self.drive(|input| input.combo(true, false, false, "b"))?;
            self.drive(|input| input.combo(true, false, false, "Home"))?;
        }

        // Data rows (skip the ones already typed at resume).
        self.emit
            .status(SessionPhase::Working, Some("Typing data rows…".into()));
        let mut current_cell = String::from("A1");
        for (r, row) in plan.rows.iter().enumerate().skip(next_data_row) {
            if r % 4 == 3 {
                self.stretch_cursor()?;
            }
            self.navigate_to(r + 1, 0, step_delay)?;
            for (c, cell) in row.iter().enumerate() {
                if c > 0 {
                    self.drive(|input| input.combo(false, false, false, "Tab"))?;
                }
                let value = cell.clone();
                self.type_cell_text(&value, step_delay)?;
                self.cells_filled += 1;
                current_cell = ghosttype_core::excel::a1(r + 1, c);
            }
            self.save_checkpoint(r, total_chunks, 0, Some(current_cell.clone()), None);
            self.save_summary(SessionPhase::Working);
            self.report(r, total_chunks);
            if self.timer.is_expired(now_ms()) {
                return Ok(());
            }
        }

        // Dynamic formulas at their planned cells (re-entering a formula in
        // the same cell is idempotent, so a resume simply redoes them).
        if !plan.formulas.is_empty() {
            self.emit
                .status(SessionPhase::Working, Some("Entering formulas…".into()));
        }
        for formula in &plan.formulas {
            let Some((row, col)) = ghosttype_core::excel::parse_a1(&formula.cell) else {
                self.emit.warn(format!(
                    "Skipping formula with bad cell ref: {}",
                    formula.cell
                ));
                continue;
            };
            self.navigate_to(row, col, step_delay)?;
            let expr = formula.expr.clone();
            self.type_cell_text(&expr, step_delay)?;
            self.cells_filled += 1;
        }

        // Column auto-fit via the Excel ribbon sequence (Alt+H, O, I).
        // LibreOffice Calc doesn't share the sequence; skip there.
        self.emit
            .status(SessionPhase::Working, Some("Auto-fitting columns…".into()));
        if self.excel_target_hint() == Some(ExcelTarget::MicrosoftExcel) {
            for col in 0..plan.columns.len() {
                self.navigate_to(0, col, step_delay)?;
                if self
                    .drive(|input| input.combo(false, true, false, "h"))
                    .is_err()
                {
                    break;
                }
                self.drive(|input| input.sleep_interruptible(60))?;
                if self
                    .drive(|input| input.combo(false, false, false, "o"))
                    .is_err()
                {
                    break;
                }
                self.drive(|input| input.sleep_interruptible(60))?;
                if self
                    .drive(|input| input.combo(false, false, false, "i"))
                    .is_err()
                {
                    break;
                }
                self.drive(|input| input.sleep_interruptible(90))?;
            }
        }

        self.drive(|input| input.combo(true, false, false, "Home"))?;
        self.save_summary(SessionPhase::Working);
        Ok(())
    }

    fn excel_target_hint(&self) -> Option<ExcelTarget> {
        self.content.sheet_plan.as_ref()?;
        // The actual target opened at session start; on Linux it's Calc.
        #[cfg(target_os = "linux")]
        {
            Some(ExcelTarget::LibreOfficeCalc)
        }
        #[cfg(not(target_os = "linux"))]
        {
            Some(ExcelTarget::MicrosoftExcel)
        }
    }

    /// Type one cell's text: per-character at the live cadence, or instantly.
    fn type_cell_text(&mut self, text: &str, delay_ms: u32) -> SessionResult {
        if self.config.speed_gear == SpeedGear::InstantFinish {
            self.drive(|input| input.text_blob(text))?;
            self.drive(|input| input.sleep_interruptible(delay_ms))?;
            return Ok(());
        }
        for ch in text.chars() {
            self.drive(|input| input.tap(ch))?;
            self.drive(|input| input.sleep_interruptible(delay_ms))?;
        }
        Ok(())
    }

    /// Navigate to a 0-based (row, col) with native shortcuts.
    fn navigate_to(&mut self, row: usize, col: usize, delay: u32) -> SessionResult {
        self.drive(|input| input.combo(true, false, false, "Home"))?;
        self.drive(|input| input.sleep_interruptible(delay / 2))?;
        for _ in 0..row {
            self.drive(|input| input.combo(false, false, false, "DownArrow"))?;
        }
        for _ in 0..col {
            self.drive(|input| input.combo(false, false, false, "RightArrow"))?;
        }
        Ok(())
    }
}

/// Word target label for logs.
fn word_target_label(target: WordTarget) -> &'static str {
    // The presentation targets share the Word label arms below.

    match target {
        WordTarget::MicrosoftWord => "Microsoft Word",
        WordTarget::LibreOfficeWriter => "LibreOffice Writer",
        WordTarget::MicrosoftPowerPoint => "Microsoft PowerPoint",
        WordTarget::LibreOfficeImpress => "LibreOffice Impress",
    }
}

/// Clear the active document/cells (repeat/refine passes).
fn clear_active_document(input: &mut InputBot, _target: &TargetApp) -> Result<(), DriveError> {
    input.combo(true, false, false, "a")?; // select all
    input.sleep_interruptible(140)?;
    input.combo(false, false, false, "Delete")?;
    input.sleep_interruptible(220)?;
    input.combo(true, false, false, "Home")?; // back to the top
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn headings_are_detected_in_chunks() {
        assert_eq!(
            ghosttype_core::format::split_leading_heading("# Chapter One\n\nBody text here.")
                .map(|(l, t, b)| (l, t, b)),
            Some((1, "Chapter One".into(), "Body text here.".into()))
        );
        assert!(split_leading_heading_test_helper("Just a plain chunk of body text.").is_none());
        assert!(split_leading_heading_test_helper("no heading at all").is_none());
    }

    fn split_leading_heading_test_helper(chunk: &str) -> Option<(u8, String, String)> {
        ghosttype_core::format::split_leading_heading(chunk)
    }

    #[test]
    fn resume_remainder_matches_source_words() {
        let chunk = "alpha beta gamma delta\n\nepsilon zeta eta";
        assert_eq!(remaining_after_words(chunk, 0), chunk);
        assert_eq!(
            remaining_after_words(chunk, 2),
            "gamma delta\n\nepsilon zeta eta"
        );
        assert_eq!(remaining_after_words(chunk, 4), "epsilon zeta eta");
        assert_eq!(remaining_after_words(chunk, 7), "");
    }

    #[test]
    fn word_target_labels() {
        assert_eq!(
            word_target_label(WordTarget::MicrosoftWord),
            "Microsoft Word"
        );
        assert_eq!(
            word_target_label(WordTarget::LibreOfficeWriter),
            "LibreOffice Writer"
        );
        assert_eq!(
            word_target_label(WordTarget::MicrosoftPowerPoint),
            "Microsoft PowerPoint"
        );
        assert_eq!(
            word_target_label(WordTarget::LibreOfficeImpress),
            "LibreOffice Impress"
        );
    }

    #[test]
    fn segments_drive_word_styles_in_order() {
        // Sanity: markdown in → styled segments out, no raw markers survive.
        let segs = document_segments("# Title\n\n## Part\n\n- one\n- two\n\n1. first\n\nBody.");
        let styles: Vec<SegmentStyle> = segs.iter().map(|s| s.style).collect();
        assert_eq!(
            styles,
            vec![
                SegmentStyle::Title,
                SegmentStyle::Heading,
                SegmentStyle::Bullet,
                SegmentStyle::Bullet,
                SegmentStyle::Numbered,
                SegmentStyle::Body,
            ]
        );
        assert_eq!(segs[2].text, "one");
        assert_eq!(segs[5].text, "Body.");
    }
}
