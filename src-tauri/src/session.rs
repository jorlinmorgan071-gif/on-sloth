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
//!    was interrupted (the failed action is simply retried after resume),
//! 5. stop dead on the emergency hotkey (Ctrl+Shift+Space) or the Stop button.

use crate::appfocus::open_powerpoint;
use crate::appfocus::{open_excel, open_word, ExcelTarget};
use crate::input::{DriveError, InputBot};
use crate::interrupt::InterruptFlags;
use crate::types::{ErrorEvent, InterruptedEvent, LogEvent, LogLevel, StatusEvent};
use ghosttype_core::cadence::{plan_typing, TapAction, TypingPlan};
use ghosttype_core::checkpoints::{Checkpoint, SessionContentSnapshot};
use ghosttype_core::providers::client::Client as ProviderClient;
use ghosttype_core::providers::{ProviderConfig, Role};
use ghosttype_core::session::{decide, now_ms, pass_kind, Decision, PassKind, TimerState};
use ghosttype_core::store::{Database, SessionSummary};
use ghosttype_core::style::{local_humanize, StyleSheet};
use ghosttype_core::types::{
    InterruptReason, ProgressReport, SessionConfig, SessionPhase, SpeedGear, TargetApp,
};
use ghosttype_core::word_plan::{shortcut_map, Shortcut, WordTarget};
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::Emitter;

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
        // 1. Open (or focus) the target app and let it settle.
        let (word_target, excel_target) = match self.config.target_app {
            TargetApp::Word => (Some(self.open_target_word()?), None),
            TargetApp::Excel => (None, Some(self.open_target_excel()?)),
            TargetApp::PowerPoint => (Some(self.open_target_powerpoint()?), None),
        };

        // A person starts from a clean page: a brand-new blank document,
        // maximized — never the last draft that happened to be open.
        let microsoft = matches!(
            word_target,
            Some(WordTarget::MicrosoftWord | WordTarget::MicrosoftPowerPoint)
        ) || matches!(excel_target, Some(ExcelTarget::MicrosoftExcel));
        self.begin_fresh_document(microsoft)?;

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
            // exactly where a person would put their eyes again.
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
                    let target = word_target.unwrap_or(WordTarget::MicrosoftWord);
                    self.word_pass(&chunks, *start_chunk, target)
                }
                TargetApp::Excel => self.excel_pass(),
                // Presentations type their prose into the active text box,
                // chunk for chunk, exactly like a person building slides.
                TargetApp::PowerPoint => {
                    let chunks =
                        if pass_kind(self.config.loop_mode, self.pass) == PassKind::Refinement {
                            vec![self.refined_draft()]
                        } else {
                            self.content.chunks.clone()
                        };
                    let target = word_target.unwrap_or(WordTarget::MicrosoftPowerPoint);
                    self.word_pass(&chunks, *start_chunk, target)
                }
            };
            result?;
            *start_chunk = 0;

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

    /// A real person starts from a clean page: a new blank document in the
    /// target app (Ctrl+N — Office always opens one; LibreOffice already
    /// opens fresh when launched), then a maximized window so the work is
    /// the first thing on screen.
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

    /// Bring the target app back to the front. Windows `start` and macOS
    /// `open -a` re-activate a running app; on Linux the same command would
    /// spawn a brand-new window, so focus is left untouched there.
    fn refocus_target(&mut self) -> SessionResult {
        if cfg!(target_os = "linux") {
            return Ok(());
        }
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
    /// spot for hours. Runs between chunks and rows, and after every resume.
    fn stretch_cursor(&mut self) -> SessionResult {
        if self.config.speed_gear == SpeedGear::InstantFinish {
            return Ok(());
        }
        if let Some((w, h)) = self.input.display_size() {
            let (fx, fy) = self.flags.mouse_position();
            let seed = 900u64 + (self.pass as u64) * 37;
            let drift = ((self.pass as f64 * 0.37).fract() - 0.5) * 0.16;
            let (tx, ty) = (
                f64::from(w) * (0.82 + drift),
                f64::from(h) * (0.32 + drift.abs()),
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

    /// Pause-aware action executor: on a user-input freeze it waits for the
    /// resume and then retries the exact interrupted action.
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

    /// A full checkpoint at the current position.
    fn save_checkpoint(
        &self,
        chunk_index: usize,
        total_chunks: usize,
        offset: usize,
        cell: Option<String>,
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
            offset_in_chunk: offset,
            cell,
            cursor: Some(self.flags.mouse_position()),
            words_typed: self.words_typed,
            cells_filled: self.cells_filled,
            remaining_ms: self.timer.remaining_ms(now_ms()),
            style_sheet: self.sheet.clone(),
            updated_at_ms: now_ms(),
            content: Some(snapshot),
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

    // ---------------------------------------------------------------- Word --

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
            let humanized = self.humanize(&chunk, extra.as_deref());

            // Heading formatting for chunks that open a section (the
            // Instant-Finish gear skips per-section formatting).
            if let Some(heading) =
                heading_of(&chunk).filter(|_| self.config.speed_gear != SpeedGear::InstantFinish)
            {
                let kind = if heading_level(&chunk) >= 2 {
                    Shortcut::Heading2
                } else {
                    Shortcut::Heading1
                };
                if let Some((ctrl, alt, shift, key)) = shortcuts.get(&kind).cloned() {
                    self.drive(|input| input.combo(ctrl, alt, shift, &key))?;
                    self.drive(|input| input.sleep_interruptible(150))?;
                }
                let text = format!("{heading}\n");
                self.type_text(&text)?;
            }

            self.emit.status(SessionPhase::Working, None);
            self.type_text(&humanized)?;

            // Learn from the finished chunk so the next one matches its voice.
            self.sheet.learn(&humanized);

            self.save_checkpoint(chunk_index + 1, total_chunks, 0, None);
            self.save_summary(SessionPhase::Working);
            self.report(chunk_index, total_chunks);

            if self.timer.is_expired(now_ms()) {
                return Ok(());
            }
        }
        Ok(())
    }

    /// Type text with the planned human cadence (or instantly), pausing and
    /// resuming mid-stream on user interrupts, checkpointing every 40 words.
    /// Owns the live `words_typed` counter.
    fn type_text(&mut self, text: &str) -> Result<(), SessionFailure> {
        if self.config.speed_gear == SpeedGear::InstantFinish {
            for paragraph in text.split("\n\n") {
                if paragraph.trim().is_empty() {
                    continue;
                }
                let p = paragraph.trim().to_string();
                self.drive(|input| input.type_fast(&p, 25))?;
                self.drive(|input| input.combo(false, false, false, "Return"))?;
            }
            self.words_typed += text.split_whitespace().count() as u64;
            return Ok(());
        }

        let seed = now_ms() ^ ((self.pass as u64) << 24) ^ (text.len() as u64);
        let plan: TypingPlan = plan_typing(text, self.config.speed_gear, seed);
        let mut words_since_checkpoint = 0usize;
        let mut action_index = 0usize;
        let chunk_index = self.words_typed; // approximate position for checkpoints

        for action in &plan.actions {
            match *action {
                TapAction::Key { ch, delay_ms } => {
                    self.drive(|input| input.type_char(ch, delay_ms))?;
                    if ch == ' ' {
                        words_since_checkpoint += 1;
                        self.words_typed += 1;
                    }
                }
                TapAction::Backspace { count, delay_ms } => {
                    for _ in 0..count {
                        self.drive(|input| input.backspace(delay_ms))?;
                    }
                }
                TapAction::Pause { ms } => {
                    self.drive(|input| input.sleep_interruptible(ms))?;
                }
            }
            action_index += 1;
            if words_since_checkpoint >= 40 {
                words_since_checkpoint = 0;
                self.save_checkpoint(chunk_index as usize, plan.actions.len(), action_index, None);
                self.report(chunk_index as usize, plan.actions.len());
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
        let mut current_cell = String::from("A1");

        // Header row: type with Tab between cells, then bold the whole row.
        self.emit
            .status(SessionPhase::Working, Some("Typing headers…".into()));
        self.navigate_to(0, 0, step_delay)?;
        for (c, col) in plan.columns.iter().enumerate() {
            let header = col.header.clone();
            if c > 0 {
                self.drive(|input| input.combo(false, false, false, "Tab"))?;
            }
            self.type_cell(&header, step_delay)?;
            current_cell = ghosttype_core::excel::a1(0, c);
        }
        // Commit the row and bold it (Shift+Space selects the row in Excel).
        self.drive(|input| input.combo(true, false, false, "Home"))?;
        self.drive(|input| input.combo(false, false, true, "Space"))?;
        self.drive(|input| input.combo(true, false, false, "b"))?;
        self.drive(|input| input.combo(true, false, false, "Home"))?;

        // Data rows.
        self.emit
            .status(SessionPhase::Working, Some("Typing data rows…".into()));
        for (r, row) in plan.rows.iter().enumerate() {
            if r % 4 == 3 {
                self.stretch_cursor()?;
            }
            self.navigate_to(r + 1, 0, step_delay)?;
            for (c, cell) in row.iter().enumerate() {
                if c > 0 {
                    self.drive(|input| input.combo(false, false, false, "Tab"))?;
                }
                let value = cell.clone();
                self.type_cell(&value, step_delay)?;
                self.cells_filled += 1;
                current_cell = ghosttype_core::excel::a1(r + 1, c);
            }
            self.save_checkpoint(r, total_chunks, 0, Some(current_cell.clone()));
            self.save_summary(SessionPhase::Working);
            self.report(r, total_chunks);
            if self.timer.is_expired(now_ms()) {
                return Ok(());
            }
        }

        // Dynamic formulas at their planned cells.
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
            self.type_cell(&expr, step_delay)?;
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

    fn type_cell(&mut self, text: &str, delay_ms: u32) -> SessionResult {
        if self.config.speed_gear == SpeedGear::InstantFinish {
            self.drive(|input| input.type_fast(text, delay_ms))
                .map(|_| ())
        } else {
            for ch in text.chars() {
                self.drive(|input| input.type_char(ch, delay_ms))?;
            }
            Ok(())
        }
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

/// Detect the heading for a chunk (first line when it looks like one).
fn heading_of(chunk: &str) -> Option<String> {
    let first = chunk.lines().next()?.trim();
    if ghosttype_core::chunking::is_heading(first) {
        Some(ghosttype_core::chunking::heading_title(first))
    } else {
        None
    }
}

fn heading_level(chunk: &str) -> u8 {
    let first = chunk.lines().next().unwrap_or("");
    if first.starts_with("##") {
        2
    } else {
        1
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn headings_are_detected_in_chunks() {
        assert_eq!(
            heading_of("# Chapter One\n\nBody text here."),
            Some("Chapter One".into())
        );
        assert_eq!(heading_of("Just a plain chunk of body text."), None);
        assert_eq!(heading_level("### Deep Subsection\n"), 2);
        assert_eq!(heading_level("# Chapter\n"), 1);
        assert_eq!(heading_level("no heading at all"), 1);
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
}
