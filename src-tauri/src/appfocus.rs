//! Launching/focusing the target desktop app.
//!
//! Microsoft Word/Excel are the primary targets on Windows and macOS. On
//! Linux (and as a fallback when Office is missing) LibreOffice
//! Writer/Calc take over — the returned target tells the drivers which
//! native shortcut map to use.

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

/// Platform-specific command for a word processor.
fn launch_command(app: WordApp) -> Command {
    let mut cmd;
    #[cfg(target_os = "windows")]
    {
        let exe = match app {
            WordApp::Word => "winword.exe",
            WordApp::Excel => "excel.exe",
            WordApp::PowerPoint => "powerpnt.exe",
        };
        cmd = Command::new("cmd");
        cmd.args(["/C", "start", "", exe]);
    }
    #[cfg(target_os = "macos")]
    {
        let app_name = match app {
            WordApp::Word => "Microsoft Word",
            WordApp::Excel => "Microsoft Excel",
            WordApp::PowerPoint => "Microsoft PowerPoint",
        };
        cmd = Command::new("open");
        cmd.arg("-a").arg(app_name);
    }
    #[cfg(target_os = "linux")]
    {
        let flag = match app {
            WordApp::Word => "--writer",
            WordApp::Excel => "--calc",
            WordApp::PowerPoint => "--impress",
        };
        cmd = Command::new("soffice");
        cmd.arg(flag);
    }
    cmd
}

enum WordApp {
    Word,
    Excel,
    PowerPoint,
}

fn try_launch(app: WordApp, fallback_label: &str) -> Result<bool, String> {
    let mut cmd = launch_command(app);
    match cmd.spawn() {
        Ok(_) => Ok(true),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(format!("failed to start {fallback_label}: {e}")),
    }
}

/// Open or focus a word processor. Prefers Microsoft Word, falls back to
/// LibreOffice Writer where Office is unavailable (Linux).
pub fn open_word() -> Result<WordTarget, String> {
    #[cfg(target_os = "linux")]
    {
        if try_launch(WordApp::Word, "LibreOffice Writer")? {
            return Ok(WordTarget::LibreOfficeWriter);
        }
        Err(
            "Neither Microsoft Word nor LibreOffice (soffice) could be started. \
Install LibreOffice (`soffice`) and try again."
                .into(),
        )
    }
    #[cfg(not(target_os = "linux"))]
    {
        if try_launch(WordApp::Word, "Microsoft Word")? {
            return Ok(WordTarget::MicrosoftWord);
        }
        // Office missing → try LibreOffice as a graceful fallback.
        if which_soffice() {
            let mut cmd = Command::new("soffice");
            cmd.arg("--writer");
            if cmd.spawn().is_ok() {
                return Ok(WordTarget::LibreOfficeWriter);
            }
        }
        Err(
            "Microsoft Word doesn't seem to be installed. Install Office \
(or LibreOffice) and try again."
                .into(),
        )
    }
}

/// Open or focus a presentation app. Prefers Microsoft PowerPoint, falls
/// back to LibreOffice Impress where Office is unavailable.
pub fn open_powerpoint() -> Result<WordTarget, String> {
    #[cfg(target_os = "linux")]
    {
        if try_launch(WordApp::PowerPoint, "LibreOffice Impress")? {
            return Ok(WordTarget::LibreOfficeImpress);
        }
        Err(
            "Neither Microsoft PowerPoint nor LibreOffice (soffice) could be started. \
Install LibreOffice (`soffice`) and try again."
                .into(),
        )
    }
    #[cfg(not(target_os = "linux"))]
    {
        if try_launch(WordApp::PowerPoint, "Microsoft PowerPoint")? {
            return Ok(WordTarget::MicrosoftPowerPoint);
        }
        if which_soffice() {
            let mut cmd = Command::new("soffice");
            cmd.arg("--impress");
            if cmd.spawn().is_ok() {
                return Ok(WordTarget::LibreOfficeImpress);
            }
        }
        Err(
            "Microsoft PowerPoint doesn't seem to be installed. Install Office \
(or LibreOffice) and try again."
                .into(),
        )
    }
}

/// Open or focus a spreadsheet app. Prefers Microsoft Excel, falls back to
/// LibreOffice Calc where Office is unavailable (Linux).
pub fn open_excel() -> Result<ExcelTarget, String> {
    #[cfg(target_os = "linux")]
    {
        if try_launch(WordApp::Excel, "LibreOffice Calc")? {
            return Ok(ExcelTarget::LibreOfficeCalc);
        }
        Err(
            "Neither Microsoft Excel nor LibreOffice (soffice) could be started. \
Install LibreOffice (`soffice`) and try again."
                .into(),
        )
    }
    #[cfg(not(target_os = "linux"))]
    {
        if try_launch(WordApp::Excel, "Microsoft Excel")? {
            return Ok(ExcelTarget::MicrosoftExcel);
        }
        if which_soffice() {
            let mut cmd = Command::new("soffice");
            cmd.arg("--calc");
            if cmd.spawn().is_ok() {
                return Ok(ExcelTarget::LibreOfficeCalc);
            }
        }
        Err(
            "Microsoft Excel doesn't seem to be installed. Install Office \
(or LibreOffice) and try again."
                .into(),
        )
    }
}

#[cfg(not(target_os = "linux"))]
fn which_soffice() -> bool {
    Command::new("soffice").arg("--version").output().is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn excel_labels() {
        assert_eq!(ExcelTarget::MicrosoftExcel.label(), "Microsoft Excel");
        assert_eq!(ExcelTarget::LibreOfficeCalc.label(), "LibreOffice Calc");
    }
}
