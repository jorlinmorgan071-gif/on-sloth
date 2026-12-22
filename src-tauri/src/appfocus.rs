//! Launching/focusing the target desktop app.
//!
//! Microsoft Word/Excel/PowerPoint are the primary targets on Windows and
//! macOS. On Linux (and as a fallback when Office is missing) LibreOffice
//! Writer/Calc/Impress take over — the returned target tells the drivers
//! which native shortcut map to use.
//!
//! Two rules came from real-machine feedback rounds:
//!
//! 1. **Never spawn a second instance when one is already running.** On
//!    Windows, focusing goes through the real window (Win32 class), so a
//!    resume continues in the SAME document — `start winword.exe` would
//!    have opened a brand-new blank document every time.
//! 2. **A launch is only real once its window exists.** `cmd /C start`
//!    reports success even when the exe is missing or is a Store stub; the
//!    window check catches the lie and produces an honest error *before*
//!    any keystrokes are sent into the void.

use crate::winfocus;
use ghosttype_core::word_plan::WordTarget;
use std::process::Command;

/// Which spreadsheet app is actually running.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ExcelTarget {
    MicrosoftExcel,
    LibreOfficeCalc,
}

impl ExcelTarget {
    pub fn label(self) -> &'static str {
        match self {
            ExcelTarget::MicrosoftExcel => "Microsoft Excel",
            ExcelTarget::LibreOfficeCalc => "LibreOffice Calc",
        }
    }
}

enum OfficeApp {
    Word,
    Excel,
    PowerPoint,
}

impl OfficeApp {
    fn exe(self) -> &'static str {
        match self {
            OfficeApp::Word => "winword.exe",
            OfficeApp::Excel => "excel.exe",
            OfficeApp::PowerPoint => "powerpnt.exe",
        }
    }

    fn label(self) -> &'static str {
        match self {
            OfficeApp::Word => "Microsoft Word",
            OfficeApp::Excel => "Microsoft Excel",
            OfficeApp::PowerPoint => "Microsoft PowerPoint",
        }
    }

    fn window_class(self) -> &'static str {
        match self {
            OfficeApp::Word => winfocus::CLASS_WORD,
            OfficeApp::Excel => winfocus::CLASS_EXCEL,
            OfficeApp::PowerPoint => winfocus::CLASS_POWERPOINT,
        }
    }

    fn soffice_flag(self) -> &'static str {
        match self {
            OfficeApp::Word => "--writer",
            OfficeApp::Excel => "--calc",
            OfficeApp::PowerPoint => "--impress",
        }
    }
}

/// Focus an already-running Office window (Windows), or launch it if none
/// exists. Verifies the window appeared before reporting success.
#[cfg(target_os = "windows")]
fn focus_or_launch(app: OfficeApp) -> Result<(), String> {
    // Rule 1: an existing window is focused, never duplicated.
    if winfocus::focus_class(app.window_class()) {
        return Ok(());
    }

    // Preferred launch: the real exe path from the App Paths registry. This
    // skips WindowsApps store stubs that pretend to be Office.
    if let Some(path) = winfocus::app_paths_exe(app.exe()) {
        if Command::new(&path).spawn().is_ok() {
            if winfocus::wait_for_class(app.window_class(), 12_000) {
                return Ok(());
            }
            // The exe ran but no window of the expected class appeared —
            // maybe an odd Office build; fall through to the other paths.
        } else {
            return Err(format!(
                "{} is installed ({}) but could not be started. Try opening it manually once, \
                 then run the session again.",
                app.label(),
                path
            ));
        }
    }

    // Fallback: the shell's `start` (App Paths lookup included). Its exit
    // status is checked — `start` failing prints an error and exits non-zero.
    let out = Command::new("cmd")
        .args(["/C", "start", "", app.exe()])
        .output()
        .map_err(|e| format!("could not run the Windows shell: {e}"))?;
    if out.status.success() && winfocus::wait_for_class(app.window_class(), 12_000) {
        return Ok(());
    }

    // Office genuinely unavailable → LibreOffice fallback, then an honest error.
    let _ = Command::new("soffice").arg(app.soffice_flag()).spawn();
    Err(format!(
        "{} doesn't seem to be installed — its window never appeared. Install \
         Microsoft Office (or LibreOffice) and try again. Nothing was typed anywhere.",
        app.label()
    ))
}

/// Best-effort LibreOffice launch; success means LibreOffice is the target.
fn launch_soffice(app: OfficeApp) -> bool {
    Command::new("soffice")
        .arg(app.soffice_flag())
        .spawn()
        .is_ok()
}

/// Open or focus a word processor. Prefers Microsoft Word, falls back to
/// LibreOffice Writer where Office is unavailable.
pub fn open_word() -> Result<WordTarget, String> {
    #[cfg(target_os = "windows")]
    {
        focus_or_launch(OfficeApp::Word).map(|_| WordTarget::MicrosoftWord)
    }
    #[cfg(target_os = "macos")]
    {
        let out = Command::new("open")
            .arg("-a")
            .arg("Microsoft Word")
            .output();
        match out {
            Ok(o) if o.status.success() => Ok(WordTarget::MicrosoftWord),
            _ => {
                if launch_soffice(OfficeApp::Word) {
                    Ok(WordTarget::LibreOfficeWriter)
                } else {
                    Err(
                        "Neither Microsoft Word nor LibreOffice (soffice) could be started. \
                         Install one of them and try again."
                            .into(),
                    )
                }
            }
        }
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        if launch_soffice(OfficeApp::Word) {
            Ok(WordTarget::LibreOfficeWriter)
        } else {
            Err(
                "LibreOffice (soffice) could not be started. Install LibreOffice and \
                 try again."
                    .into(),
            )
        }
    }
}

/// Open or focus a presentation app. Prefers Microsoft PowerPoint, falls
/// back to LibreOffice Impress where Office is unavailable.
pub fn open_powerpoint() -> Result<WordTarget, String> {
    #[cfg(target_os = "windows")]
    {
        focus_or_launch(OfficeApp::PowerPoint).map(|_| WordTarget::MicrosoftPowerPoint)
    }
    #[cfg(target_os = "macos")]
    {
        let out = Command::new("open")
            .arg("-a")
            .arg("Microsoft PowerPoint")
            .output();
        match out {
            Ok(o) if o.status.success() => Ok(WordTarget::MicrosoftPowerPoint),
            _ => {
                if launch_soffice(OfficeApp::PowerPoint) {
                    Ok(WordTarget::LibreOfficeImpress)
                } else {
                    Err(
                        "Neither Microsoft PowerPoint nor LibreOffice (soffice) could be \
                         started. Install one of them and try again."
                            .into(),
                    )
                }
            }
        }
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        if launch_soffice(OfficeApp::PowerPoint) {
            Ok(WordTarget::LibreOfficeImpress)
        } else {
            Err(
                "LibreOffice (soffice) could not be started. Install LibreOffice and \
                 try again."
                    .into(),
            )
        }
    }
}

/// Open or focus a spreadsheet app. Prefers Microsoft Excel, falls back to
/// LibreOffice Calc where Office is unavailable.
pub fn open_excel() -> Result<ExcelTarget, String> {
    #[cfg(target_os = "windows")]
    {
        focus_or_launch(OfficeApp::Excel).map(|_| ExcelTarget::MicrosoftExcel)
    }
    #[cfg(target_os = "macos")]
    {
        let out = Command::new("open")
            .arg("-a")
            .arg("Microsoft Excel")
            .output();
        match out {
            Ok(o) if o.status.success() => Ok(ExcelTarget::MicrosoftExcel),
            _ => {
                if launch_soffice(OfficeApp::Excel) {
                    Ok(ExcelTarget::LibreOfficeCalc)
                } else {
                    Err(
                        "Neither Microsoft Excel nor LibreOffice (soffice) could be started. \
                         Install one of them and try again."
                            .into(),
                    )
                }
            }
        }
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        if launch_soffice(OfficeApp::Excel) {
            Ok(ExcelTarget::LibreOfficeCalc)
        } else {
            Err(
                "LibreOffice (soffice) could not be started. Install LibreOffice and \
                 try again."
                    .into(),
            )
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn excel_labels() {
        assert_eq!(ExcelTarget::MicrosoftExcel.label(), "Microsoft Excel");
        assert_eq!(ExcelTarget::LibreOfficeCalc.label(), "LibreOffice Calc");
    }

    #[test]
    fn office_apps_know_their_names() {
        assert_eq!(OfficeApp::Word.exe(), "winword.exe");
        assert_eq!(OfficeApp::PowerPoint.exe(), "powerpnt.exe");
        assert_eq!(OfficeApp::Word.label(), "Microsoft Word");
        assert_eq!(OfficeApp::Word.window_class(), winfocus::CLASS_WORD);
    }
}
