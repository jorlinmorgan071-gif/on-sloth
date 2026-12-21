//! Hardware-level safety interrupt: the global input hook.
//!
//! An OS-level mouse/keyboard hook (rdev) watches every physical event. The
//! millisecond the user moves the mouse, clicks, scrolls or presses any key
//! while GhostType is driving, the bot freezes mid-action, releases control
//! and switches to a paused state. The emergency hotkey (Ctrl+Shift+Space)
//! or a double-tap anywhere stops the session outright with a notification.
//!
//! Distinguishing self from user: while GhostType injects its own synthetic
//! input (`injecting` flag) events are ignored, plus a short tail grace so
//! events that surface a few milliseconds after an injection don't trigger a
//! false pause. This trade-off (documented in the README) keeps the freeze
//! instant for real user input without the bot pausing on its own keystrokes.

use ghosttype_core::types::InterruptReason;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// A deliberate mouse travel (px) before a move counts as "the user wants
/// control back" — jitter while a hand rests on the mouse must not re-pause
/// a resumed session.
pub const MOUSE_MOVE_THRESHOLD_PX: f64 = 30.0;

/// Two clicks within this window = double-tap = full stop.
pub const DOUBLE_TAP_WINDOW_MS: u128 = 400;

/// True when the two clicks are a double-tap (a full-stop gesture).
pub fn is_double_tap(previous: Instant, now: Instant) -> bool {
    now.duration_since(previous).as_millis() <= DOUBLE_TAP_WINDOW_MS
}

/// Shared interrupt state between the hook thread, the session worker and
/// the Tauri commands.
pub struct InterruptFlags {
    /// User activity was detected → the bot must freeze.
    paused: AtomicBool,
    /// The emergency hotkey fired or a double-tap happened → stop the session.
    emergency: AtomicBool,
    /// Why the session was stopped outright (double-tap / hotkey), if it was.
    stop_reason: Mutex<Option<InterruptReason>>,
    /// A session is actively driving input right now.
    pub active: AtomicBool,
    /// GhostType itself is injecting input at this moment.
    injecting: AtomicBool,
    /// Resume grace window: brief period during which user input is ignored
    /// so the click on "Resume" doesn't instantly re-pause the session.
    grace_until: Mutex<Option<Instant>>,
    /// Timestamp of the last injected action (self-input tail grace).
    last_inject: Mutex<Option<Instant>>,
    /// Last known physical cursor position (screen px).
    last_mouse: Mutex<(f64, f64)>,
    /// Why the current pause happened (for the chat/HUD transcript).
    pause_reason: Mutex<Option<InterruptReason>>,
}

impl Default for InterruptFlags {
    fn default() -> Self {
        Self::new()
    }
}

impl InterruptFlags {
    pub fn new() -> Self {
        Self {
            paused: AtomicBool::new(false),
            emergency: AtomicBool::new(false),
            stop_reason: Mutex::new(None),
            active: AtomicBool::new(false),
            injecting: AtomicBool::new(false),
            grace_until: Mutex::new(None),
            last_inject: Mutex::new(None),
            last_mouse: Mutex::new((0.0, 0.0)),
            pause_reason: Mutex::new(None),
        }
    }

    pub fn is_paused(&self) -> bool {
        self.paused.load(Ordering::Relaxed)
    }

    pub fn pause_reason(&self) -> Option<InterruptReason> {
        *self.pause_reason.lock().unwrap()
    }

    pub fn emergency(&self) -> bool {
        self.emergency.load(Ordering::Relaxed)
    }

    pub fn trigger_pause(&self, reason: InterruptReason) {
        if !self.active.load(Ordering::Relaxed) {
            return;
        }
        if self.is_injecting() || self.in_grace() {
            return;
        }
        self.paused.store(true, Ordering::Relaxed);
        *self.pause_reason.lock().unwrap() = Some(reason);
    }

    /// User asked to resume (via the HUD or chat) — clear the pause and open
    /// a short grace window so the resume click itself is not treated as a
    /// new interrupt.
    pub fn resume(&self) {
        self.paused.store(false, Ordering::Relaxed);
        *self.pause_reason.lock().unwrap() = None;
        *self.grace_until.lock().unwrap() = Some(Instant::now() + Duration::from_millis(1500));
    }

    /// The user pressed Pause in the UI (not a hardware input).
    pub fn pause_from_ui(&self) {
        self.paused.store(true, Ordering::Relaxed);
        *self.pause_reason.lock().unwrap() = Some(InterruptReason::UserPause);
    }

    pub fn trigger_emergency(&self) {
        self.emergency.store(true, Ordering::Relaxed);
    }

    /// Stop the session outright and remember why (for the notification).
    pub fn trigger_stop(&self, reason: InterruptReason) {
        *self.stop_reason.lock().unwrap() = Some(reason);
        self.emergency.store(true, Ordering::Relaxed);
    }

    /// Consume the recorded stop reason, if any.
    pub fn take_stop_reason(&self) -> Option<InterruptReason> {
        self.stop_reason.lock().unwrap().take()
    }

    pub fn reset_emergency(&self) {
        self.emergency.store(false, Ordering::Relaxed);
        *self.stop_reason.lock().unwrap() = None;
    }

    /// True while we should ignore physical input events (self-injection).
    pub fn is_injecting(&self) -> bool {
        self.injecting.load(Ordering::Relaxed)
    }

    fn mark_injecting(&self) {
        self.injecting.store(true, Ordering::Relaxed);
    }

    fn clear_injecting(&self) {
        self.injecting.store(false, Ordering::Relaxed);
        *self.last_inject.lock().unwrap() = Some(Instant::now());
    }

    /// Short window after our own injection during which we ignore events
    /// (synthetic events can surface a few ms late).
    fn in_tail_grace(&self) -> bool {
        self.last_inject
            .lock()
            .unwrap()
            .is_some_and(|t| t.elapsed() < Duration::from_millis(45))
    }

    fn in_grace(&self) -> bool {
        if self.in_tail_grace() {
            return true;
        }
        self.grace_until
            .lock()
            .unwrap()
            .is_some_and(|until| Instant::now() < until)
    }

    pub fn mouse_position(&self) -> (f64, f64) {
        *self.last_mouse.lock().unwrap()
    }

    pub fn set_mouse_position(&self, x: f64, y: f64) {
        *self.last_mouse.lock().unwrap() = (x, y);
    }
}

/// Run one action as "our own input": while `f` runs, hook events are ignored.
pub fn inject_guarded<T>(flags: &InterruptFlags, f: impl FnOnce() -> T) -> T {
    flags.mark_injecting();
    let out = f();
    flags.clear_injecting();
    out
}

/// Spawn the OS-level global input listener.
///
/// This thread runs for the whole app lifetime and never blocks the UI. On
/// platforms without an input system available (e.g. headless Linux) it logs
/// a warning and exits — the app still works, automation simply cannot be
/// interrupted by hardware input there.
pub fn spawn_listener(
    flags: Arc<InterruptFlags>,
    on_warning: impl FnOnce(String) + Send + 'static,
) {
    std::thread::spawn(move || {
        let mut ctrl = false;
        let mut shift = false;
        let mut last_click: Option<Instant> = None;
        let result = rdev::listen(move |event| {
            match event.event_type {
                rdev::EventType::MouseMove { x, y } => {
                    let (lx, ly) = flags.mouse_position();
                    flags.set_mouse_position(x, y);
                    let moved = (x - lx).abs() + (y - ly).abs();
                    if moved > MOUSE_MOVE_THRESHOLD_PX {
                        flags.trigger_pause(InterruptReason::MouseMoved);
                    }
                }
                rdev::EventType::ButtonPress(button) => {
                    // Double-tap anywhere = full stop (with a notification).
                    if button == rdev::Button::Left {
                        let now = Instant::now();
                        if last_click.is_some_and(|prev| is_double_tap(prev, now)) {
                            flags.trigger_stop(InterruptReason::DoubleTap);
                            last_click = None;
                        } else {
                            last_click = Some(now);
                        }
                    }
                    flags.trigger_pause(InterruptReason::MouseClicked)
                }
                rdev::EventType::Wheel { .. } => flags.trigger_pause(InterruptReason::Scrolled),
                rdev::EventType::KeyPress(key) => {
                    match key {
                        rdev::Key::ControlLeft | rdev::Key::ControlRight => ctrl = true,
                        rdev::Key::ShiftLeft | rdev::Key::ShiftRight => shift = true,
                        rdev::Key::Space => {
                            // Emergency stop: Ctrl+Shift+Space from anywhere.
                            if ctrl && shift {
                                flags.trigger_emergency();
                            }
                        }
                        _ => {}
                    }
                    // Any physical key press (including Esc) freezes the bot.
                    flags.trigger_pause(InterruptReason::KeyPressed);
                }
                rdev::EventType::KeyRelease(key) => match key {
                    rdev::Key::ControlLeft | rdev::Key::ControlRight => ctrl = false,
                    rdev::Key::ShiftLeft | rdev::Key::ShiftRight => shift = false,
                    _ => {}
                },
                _ => {}
            }
        });
        if let Err(e) = result {
            on_warning(format!(
                "Global input hook unavailable (automation interrupts disabled): {e:?}"
            ));
        }
    });
}

#[cfg(test)]
mod tests {
    #[test]
    fn double_tap_window_logic() {
        use super::*;
        let now = Instant::now();
        assert!(is_double_tap(now - Duration::from_millis(120), now));
        assert!(is_double_tap(now - Duration::from_millis(399), now));
        assert!(!is_double_tap(now - Duration::from_millis(401), now));
        assert!(!is_double_tap(now - Duration::from_millis(2000), now));
    }

    #[test]
    fn stop_reason_round_trips() {
        let flags = InterruptFlags::new();
        assert_eq!(flags.take_stop_reason(), None);
        flags.trigger_stop(InterruptReason::DoubleTap);
        assert_eq!(flags.take_stop_reason(), Some(InterruptReason::DoubleTap));
        assert_eq!(flags.take_stop_reason(), None);
        flags.trigger_stop(InterruptReason::EmergencyHotkey);
        flags.reset_emergency();
        assert!(!flags.emergency());
        assert_eq!(flags.take_stop_reason(), None);
    }

    use super::*;

    #[test]
    fn inactivity_never_pauses_when_not_active() {
        let flags = InterruptFlags::new();
        flags.trigger_pause(InterruptReason::KeyPressed);
        assert!(!flags.is_paused());
    }

    #[test]
    fn user_input_pauses_an_active_session() {
        let flags = InterruptFlags::new();
        flags.active.store(true, Ordering::Relaxed);
        flags.trigger_pause(InterruptReason::MouseMoved);
        assert!(flags.is_paused());
        assert_eq!(flags.pause_reason(), Some(InterruptReason::MouseMoved));
    }

    #[test]
    fn self_injection_is_ignored() {
        let flags = InterruptFlags::new();
        flags.active.store(true, Ordering::Relaxed);
        let result = inject_guarded(&flags, || {
            // User input arriving while we inject must not pause us.
            flags.trigger_pause(InterruptReason::KeyPressed);
            "typed"
        });
        assert_eq!(result, "typed");
        assert!(!flags.is_paused());
    }

    #[test]
    fn emergency_hotkey_always_fires() {
        let flags = InterruptFlags::new();
        // Emergency works even mid-injection (fail-safe direction).
        inject_guarded(&flags, || {
            flags.trigger_emergency();
        });
        assert!(flags.emergency());
        flags.reset_emergency();
        assert!(!flags.emergency());
    }

    #[test]
    fn resume_opens_grace_window() {
        let flags = InterruptFlags::new();
        flags.active.store(true, Ordering::Relaxed);
        flags.trigger_pause(InterruptReason::MouseMoved);
        assert!(flags.is_paused());
        flags.resume();
        assert!(!flags.is_paused());
        // Input right after resume falls inside the grace window.
        assert!(flags.in_grace());
        flags.trigger_pause(InterruptReason::KeyPressed);
        assert!(!flags.is_paused(), "grace must absorb the resume click");
    }

    #[test]
    fn tail_grace_after_injection_is_short() {
        let flags = InterruptFlags::new();
        inject_guarded(&flags, || ());
        assert!(flags.in_tail_grace());
    }

    #[test]
    fn mouse_position_is_tracked() {
        let flags = InterruptFlags::new();
        flags.set_mouse_position(120.0, 240.0);
        assert_eq!(flags.mouse_position(), (120.0, 240.0));
    }
}
