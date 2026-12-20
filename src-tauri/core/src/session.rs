//! Session choreography: loop modes and the session timer.
//!
//! The driver consults [`decide`] every time a pass finishes (or the timer
//! ticks): should it keep going, start the next pass (repeat the work, or
//! refine the active draft), or wrap up? [`TimerState`] tracks wall-clock time
//! with pause-aware arithmetic so checkpoints can resume mid-session.

use crate::types::LoopMode;

/// Milliseconds since the Unix epoch.
pub fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// What the driver should do next.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Decision {
    /// Keep working on the current pass.
    Continue,
    /// The pass is done — start another one according to the loop mode.
    StartNextPass,
    /// The session is finished.
    CompleteSession,
}

/// What kind of pass comes next.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PassKind {
    /// A fresh pass over the original source content (Repeat mode).
    Fresh,
    /// A refinement pass over the current draft (Endless Refine mode).
    Refinement,
}

/// Decide the next action for a session.
///
/// * `pass_complete` — the driver finished the current pass of work.
/// * `timer_expired` — the session duration elapsed (`None` duration never expires).
/// * `work_remaining` — chunks/cells still pending in the current pass.
pub fn decide(
    mode: LoopMode,
    pass_complete: bool,
    timer_expired: bool,
    work_remaining: bool,
) -> Decision {
    if timer_expired {
        return Decision::CompleteSession;
    }
    match mode {
        LoopMode::StopWhenComplete => {
            if pass_complete {
                Decision::CompleteSession
            } else {
                Decision::Continue
            }
        }
        LoopMode::RepeatUntilTimer | LoopMode::EndlessRefine => {
            if pass_complete {
                Decision::StartNextPass
            } else if work_remaining {
                Decision::Continue
            } else {
                Decision::CompleteSession
            }
        }
    }
}

/// The kind of pass `number` is (0-based).
pub fn pass_kind(mode: LoopMode, pass: usize) -> PassKind {
    match mode {
        LoopMode::EndlessRefine => {
            if pass == 0 {
                PassKind::Fresh
            } else {
                PassKind::Refinement
            }
        }
        _ => PassKind::Fresh,
    }
}

/// Pause-aware wall-clock timer for one session.
#[derive(Debug, Clone)]
pub struct TimerState {
    /// Total session duration; `None` runs until the work is finished.
    pub duration_ms: Option<u64>,
    started_at_ms: u64,
    paused_at_ms: Option<u64>,
    accumulated_pause_ms: u64,
}

impl TimerState {
    pub fn new(duration_ms: Option<u64>) -> Self {
        Self {
            duration_ms,
            started_at_ms: now_ms(),
            paused_at_ms: None,
            accumulated_pause_ms: 0,
        }
    }

    /// A timer for tests with a controlled clock.
    pub fn with_start(duration_ms: Option<u64>, started_at_ms: u64) -> Self {
        Self {
            duration_ms,
            started_at_ms,
            paused_at_ms: None,
            accumulated_pause_ms: 0,
        }
    }

    pub fn pause(&mut self, now: u64) {
        if self.paused_at_ms.is_none() {
            self.paused_at_ms = Some(now);
        }
    }

    pub fn resume(&mut self, now: u64) {
        if let Some(paused_at) = self.paused_at_ms.take() {
            self.accumulated_pause_ms += now.saturating_sub(paused_at);
        }
    }

    /// Active working time so far.
    pub fn elapsed_ms(&self, now: u64) -> u64 {
        let end = self.paused_at_ms.unwrap_or(now);
        end.saturating_sub(self.started_at_ms)
            .saturating_sub(self.accumulated_pause_ms)
    }

    /// Remaining time; `None` when running until finished, or the full
    /// remaining duration clamped at zero.
    pub fn remaining_ms(&self, now: u64) -> Option<u64> {
        self.duration_ms
            .map(|d| d.saturating_sub(self.elapsed_ms(now)))
    }

    pub fn is_expired(&self, now: u64) -> bool {
        self.remaining_ms(now).is_some_and(|r| r == 0)
    }

    pub fn is_paused(&self) -> bool {
        self.paused_at_ms.is_some()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stop_when_complete_finishes_after_one_pass() {
        let d = decide(LoopMode::StopWhenComplete, true, false, false);
        assert_eq!(d, Decision::CompleteSession);
        let d = decide(LoopMode::StopWhenComplete, false, false, true);
        assert_eq!(d, Decision::Continue);
    }

    #[test]
    fn repeat_restarts_until_timer_expires() {
        // Pass done, plenty of time left → go again.
        let d = decide(LoopMode::RepeatUntilTimer, true, false, false);
        assert_eq!(d, Decision::StartNextPass);
        // Timer gone → stop no matter what.
        let d = decide(LoopMode::RepeatUntilTimer, true, true, false);
        assert_eq!(d, Decision::CompleteSession);
        let d = decide(LoopMode::RepeatUntilTimer, false, true, true);
        assert_eq!(d, Decision::CompleteSession);
        // Work still pending in the current pass → continue it.
        let d = decide(LoopMode::RepeatUntilTimer, false, false, true);
        assert_eq!(d, Decision::Continue);
    }

    #[test]
    fn endless_refine_keeps_going() {
        let d = decide(LoopMode::EndlessRefine, true, false, false);
        assert_eq!(d, Decision::StartNextPass);
        let d = decide(LoopMode::EndlessRefine, false, false, true);
        assert_eq!(d, Decision::Continue);
    }

    #[test]
    fn pass_knows_fresh_vs_refinement() {
        assert_eq!(pass_kind(LoopMode::EndlessRefine, 0), PassKind::Fresh);
        assert_eq!(pass_kind(LoopMode::EndlessRefine, 1), PassKind::Refinement);
        assert_eq!(pass_kind(LoopMode::EndlessRefine, 7), PassKind::Refinement);
        assert_eq!(pass_kind(LoopMode::RepeatUntilTimer, 4), PassKind::Fresh);
    }

    #[test]
    fn timer_counts_elapsed_and_remaining() {
        let t = TimerState::with_start(Some(60_000), 1_000);
        assert_eq!(t.elapsed_ms(11_000), 10_000);
        assert_eq!(t.remaining_ms(11_000), Some(50_000));
        assert!(!t.is_expired(11_000));
        assert!(t.is_expired(61_000));
    }

    #[test]
    fn pauses_do_not_consume_the_timer() {
        let mut t = TimerState::with_start(Some(60_000), 1_000);
        t.pause(11_000);
        assert!(t.is_paused());
        // 30 minutes of being paused must not eat the session budget.
        assert_eq!(t.elapsed_ms(191_000), 10_000);
        assert_eq!(t.remaining_ms(191_000), Some(50_000));
        t.resume(191_000);
        assert_eq!(t.elapsed_ms(191_001), 10_001);
        assert_eq!(t.remaining_ms(191_001), Some(49_999));
    }

    #[test]
    fn until_finished_timer_never_expires() {
        let t = TimerState::with_start(None, 1_000);
        assert_eq!(t.remaining_ms(1_000_000_000), None);
        assert!(!t.is_expired(1_000_000_000));
    }

    #[test]
    fn remaining_clamps_at_zero() {
        let t = TimerState::with_start(Some(1_000), 0);
        assert_eq!(t.remaining_ms(999_999), Some(0));
    }
}
