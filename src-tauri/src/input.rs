//! The input executor: a thin, interrupt-aware wrapper around enigo.
//!
//! Every physical action (typing, key combos, mouse motion) goes through
//! [`InputBot`], which checks the interrupt flags *before* acting, marks its
//! own injections so the global hook can tell self from user, and sleeps in
//! short interruptible slices so a freeze lands mid-typing, not after a
//! paragraph.

use crate::interrupt::{inject_guarded, InterruptFlags};
use enigo::{Keyboard, Mouse};
use ghosttype_core::mousepath::MouseStep;
use std::sync::Arc;
use std::time::Duration;

/// Why a driver action stopped.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DriveError {
    /// The user grabbed control — freeze and checkpoint.
    Paused,
    /// Emergency stop requested.
    Stopped,
    /// The input backend failed (permissions, headless session…).
    Failed(String),
}

impl DriveError {
    pub fn describe(&self) -> String {
        match self {
            DriveError::Paused => "paused by user input".into(),
            DriveError::Stopped => "stopped by emergency hotkey".into(),
            DriveError::Failed(m) => format!("input backend error: {m}"),
        }
    }
}

pub type DriveResult<T> = Result<T, DriveError>;

/// Parse a key name from the shortcut map into an enigo key.
pub fn parse_key(name: &str) -> Option<enigo::Key> {
    Some(match name {
        "a" => enigo::Key::Unicode('a'),
        "b" => enigo::Key::Unicode('b'),
        "c" => enigo::Key::Unicode('c'),
        "d" => enigo::Key::Unicode('d'),
        "e" => enigo::Key::Unicode('e'),
        "f" => enigo::Key::Unicode('f'),
        "g" => enigo::Key::Unicode('g'),
        "h" => enigo::Key::Unicode('h'),
        "i" => enigo::Key::Unicode('i'),
        "j" => enigo::Key::Unicode('j'),
        "k" => enigo::Key::Unicode('k'),
        "l" => enigo::Key::Unicode('l'),
        "m" => enigo::Key::Unicode('m'),
        "n" => enigo::Key::Unicode('n'),
        "o" => enigo::Key::Unicode('o'),
        "p" => enigo::Key::Unicode('p'),
        "q" => enigo::Key::Unicode('q'),
        "r" => enigo::Key::Unicode('r'),
        "s" => enigo::Key::Unicode('s'),
        "t" => enigo::Key::Unicode('t'),
        "u" => enigo::Key::Unicode('u'),
        "v" => enigo::Key::Unicode('v'),
        "w" => enigo::Key::Unicode('w'),
        "x" => enigo::Key::Unicode('x'),
        "y" => enigo::Key::Unicode('y'),
        "z" => enigo::Key::Unicode('z'),
        "0" => enigo::Key::Unicode('0'),
        "1" => enigo::Key::Unicode('1'),
        "2" => enigo::Key::Unicode('2'),
        "3" => enigo::Key::Unicode('3'),
        "4" => enigo::Key::Unicode('4'),
        "5" => enigo::Key::Unicode('5'),
        "6" => enigo::Key::Unicode('6'),
        "7" => enigo::Key::Unicode('7'),
        "8" => enigo::Key::Unicode('8'),
        "9" => enigo::Key::Unicode('9'),
        "Home" => enigo::Key::Home,
        "End" => enigo::Key::End,
        "PageDown" => enigo::Key::PageDown,
        "PageUp" => enigo::Key::PageUp,
        "UpArrow" => enigo::Key::UpArrow,
        "DownArrow" => enigo::Key::DownArrow,
        "LeftArrow" => enigo::Key::LeftArrow,
        "RightArrow" => enigo::Key::RightArrow,
        "Return" => enigo::Key::Return,
        "Space" => enigo::Key::Space,
        "Tab" => enigo::Key::Tab,
        "Delete" => enigo::Key::Delete,
        "Backspace" => enigo::Key::Backspace,
        "Escape" => enigo::Key::Escape,
        "F12" => enigo::Key::F12,
        _ => return None,
    })
}

/// Interrupt-aware input executor around enigo.
pub struct InputBot {
    enigo: enigo::Enigo,
    flags: Arc<InterruptFlags>,
}

impl InputBot {
    pub fn new(flags: Arc<InterruptFlags>) -> Result<Self, String> {
        let enigo = enigo::Enigo::new(&enigo::Settings::default())
            .map_err(|e| format!("input backend unavailable: {e}"))?;
        Ok(Self { enigo, flags })
    }

    pub fn flags(&self) -> &Arc<InterruptFlags> {
        &self.flags
    }

    /// Fail fast if control was taken from us.
    fn check(&self) -> DriveResult<()> {
        if self.flags.emergency() {
            return Err(DriveError::Stopped);
        }
        if self.flags.is_paused() {
            return Err(DriveError::Paused);
        }
        Ok(())
    }

    /// Sleep that can be interrupted: checks flags every 12 ms.
    pub fn sleep_interruptible(&self, ms: u32) -> DriveResult<()> {
        let mut remaining = ms;
        loop {
            self.check()?;
            if remaining == 0 {
                return Ok(());
            }
            let slice = remaining.min(12);
            std::thread::sleep(Duration::from_millis(slice as u64));
            remaining -= slice;
        }
    }

    /// Type a single character **atomically**.
    ///
    /// The cadence delay is NOT inside this call: the session drives the
    /// delay separately via [`Self::sleep_interruptible`]. That split is the
    /// fix for the doubled-character bug: when a user-input freeze landed in
    /// the post-key sleep, the old combined "type + sleep" action was
    /// retried whole — sending the character a second time into the
    /// document. Now a retry can only re-run an action that never sent a
    /// key: either the interrupt check fires *before* the send (nothing was
    /// typed yet) or the send completed and the sleep runs as its own,
    /// safely-repeatable action.
    pub fn tap(&mut self, ch: char) -> DriveResult<()> {
        self.check()?;
        let key = if ch == '\n' {
            enigo::Key::Return
        } else {
            enigo::Key::Unicode(ch)
        };
        inject_guarded(&self.flags, || {
            self.enigo
                .key(key, enigo::Direction::Click)
                .map_err(|e| DriveError::Failed(e.to_string()))
        })
    }

    /// Press Backspace once, **atomically** (see [`Self::tap`]).
    pub fn tap_backspace(&mut self) -> DriveResult<()> {
        self.check()?;
        inject_guarded(&self.flags, || {
            self.enigo
                .key(enigo::Key::Backspace, enigo::Direction::Click)
                .map_err(|e| DriveError::Failed(e.to_string()))
        })
    }

    /// Send a whole run of text instantly and **atomically** (Instant-Finish
    /// gear / formula entry). Pause the cadence after it, not inside it.
    pub fn text_blob(&mut self, text: &str) -> DriveResult<()> {
        self.check()?;
        inject_guarded(&self.flags, || {
            self.enigo
                .text(text)
                .map_err(|e| DriveError::Failed(e.to_string()))
        })
    }

    /// Press a key combo from the shortcut map, e.g. ctrl+`Home`. The maps
    /// speak Windows/Linux Ctrl; on macOS that role belongs to the Cmd key.
    pub fn combo(&mut self, ctrl: bool, alt: bool, shift: bool, key_name: &str) -> DriveResult<()> {
        self.check()?;
        // The shortcut maps' "ctrl" means the platform's primary modifier.
        #[cfg(target_os = "macos")]
        let (ctrl, cmd) = (false, ctrl);
        #[cfg(not(target_os = "macos"))]
        let cmd = false;
        let key = parse_key(key_name).ok_or_else(|| {
            DriveError::Failed(format!("unknown key in shortcut map: {key_name}"))
        })?;
        inject_guarded(&self.flags, || {
            if ctrl {
                self.enigo
                    .key(enigo::Key::Control, enigo::Direction::Press)
                    .map_err(|e| DriveError::Failed(e.to_string()))?;
            }
            if cmd {
                self.enigo
                    .key(enigo::Key::Meta, enigo::Direction::Press)
                    .map_err(|e| DriveError::Failed(e.to_string()))?;
            }
            if alt {
                self.enigo
                    .key(enigo::Key::Alt, enigo::Direction::Press)
                    .map_err(|e| DriveError::Failed(e.to_string()))?;
            }
            if shift {
                self.enigo
                    .key(enigo::Key::Shift, enigo::Direction::Press)
                    .map_err(|e| DriveError::Failed(e.to_string()))?;
            }
            let r = self.enigo.key(key, enigo::Direction::Click);
            if shift {
                let _ = self.enigo.key(enigo::Key::Shift, enigo::Direction::Release);
            }
            if alt {
                let _ = self.enigo.key(enigo::Key::Alt, enigo::Direction::Release);
            }
            if ctrl {
                let _ = self
                    .enigo
                    .key(enigo::Key::Control, enigo::Direction::Release);
            }
            if cmd {
                let _ = self.enigo.key(enigo::Key::Meta, enigo::Direction::Release);
            }
            r.map_err(|e| DriveError::Failed(e.to_string()))
        })
    }

    /// Maximize the focused window: Win+Up on Windows/Linux,
    /// Ctrl+Cmd+F (fullscreen) on macOS — so the target app is the first
    /// thing on screen while GhostType types, like a person presenting.
    pub fn maximize_window(&mut self) -> DriveResult<()> {
        self.check()?;
        inject_guarded(&self.flags, || {
            let (m, r) = if cfg!(target_os = "macos") {
                // Ctrl+Cmd+F toggles macOS fullscreen.
                (
                    self.enigo.key(enigo::Key::Control, enigo::Direction::Press),
                    self.enigo.key(enigo::Key::Meta, enigo::Direction::Press),
                )
            } else {
                // Win/Super + Up maximizes.
                (
                    self.enigo.key(enigo::Key::Meta, enigo::Direction::Press),
                    Ok(()),
                )
            };
            m.map_err(|e| DriveError::Failed(e.to_string()))?;
            r.map_err(|e| DriveError::Failed(e.to_string()))?;
            let up = self.enigo.key(enigo::Key::UpArrow, enigo::Direction::Click);
            if cfg!(target_os = "macos") {
                let _ = self.enigo.key(enigo::Key::Meta, enigo::Direction::Release);
                let _ = self
                    .enigo
                    .key(enigo::Key::Control, enigo::Direction::Release);
            } else {
                let _ = self.enigo.key(enigo::Key::Meta, enigo::Direction::Release);
            }
            up.map_err(|e| DriveError::Failed(e.to_string()))
        })
    }

    /// Type a run of text instantly — deprecated in favor of the atomic
    /// [`Self::text_blob`] + a separate [`Self::sleep_interruptible`].
    pub fn type_fast(&mut self, text: &str, pause_ms: u32) -> DriveResult<()> {
        self.text_blob(text)?;
        self.sleep_interruptible(pause_ms)
    }

    /// Execute a planned natural mouse path.
    pub fn move_mouse_smooth(&mut self, steps: &[MouseStep]) -> DriveResult<()> {
        for step in steps {
            self.check()?;
            let (x, y) = (step.x, step.y);
            inject_guarded(&self.flags, || {
                self.enigo
                    .move_mouse(x, y, enigo::Coordinate::Abs)
                    .map_err(|e| DriveError::Failed(e.to_string()))
            })?;
            self.sleep_interruptible(step.delay_ms)?;
        }
        Ok(())
    }

    /// Click the left mouse button once.
    pub fn click(&mut self) -> DriveResult<()> {
        self.check()?;
        inject_guarded(&self.flags, || {
            self.enigo
                .button(enigo::Button::Left, enigo::Direction::Click)
                .map_err(|e| DriveError::Failed(e.to_string()))
        })
    }

    /// Scroll vertically (positive scrolls down).
    pub fn scroll(&mut self, amount: i32) -> DriveResult<()> {
        self.check()?;
        inject_guarded(&self.flags, || {
            self.enigo
                .scroll(amount, enigo::Axis::Vertical)
                .map_err(|e| DriveError::Failed(e.to_string()))
        })
    }

    /// The main display size in pixels (for choreography targets).
    pub fn display_size(&self) -> Option<(i32, i32)> {
        self.enigo.main_display().ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_all_shortcut_map_keys() {
        for name in [
            "a",
            "s",
            "1",
            "2",
            "b",
            "i",
            "Home",
            "End",
            "PageDown",
            "PageUp",
            "Return",
            "Space",
            "Tab",
            "Delete",
            "Backspace",
            "UpArrow",
            "DownArrow",
            "LeftArrow",
            "RightArrow",
            "F12",
        ] {
            assert!(parse_key(name).is_some(), "missing key: {name}");
        }
        assert!(parse_key("NotAKey").is_none());
    }

    #[test]
    fn drive_errors_describe_themselves() {
        assert_eq!(DriveError::Paused.describe(), "paused by user input");
        assert_eq!(
            DriveError::Stopped.describe(),
            "stopped by emergency hotkey"
        );
        assert!(DriveError::Failed("x".into())
            .describe()
            .contains("input backend error"));
    }
}
