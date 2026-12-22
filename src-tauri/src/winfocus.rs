//! Native window management: focus what already exists, never duplicate.
//!
//! The #1 resume bug users hit was this: re-focusing ran
//! `cmd /C start winword.exe`, Windows happily launched a *second* Word
//! with a brand-new blank document, and the "resume" kept typing into the
//! new window. These helpers do it properly on Windows: find the real
//! window by its Win32 class, restore it, put it in the foreground, and
//! *verify* it is the foreground window — no second instance, ever.
//!
//! On other platforms the helpers are inert stubs so callers fall back to
//! their existing behavior (macOS `open -a` re-activates without
//! duplicating; Linux keeps the LibreOffice behavior).

/// Win32 window class for Microsoft Word.
pub const CLASS_WORD: &str = "OpusApp";
/// Win32 window class for Microsoft Excel.
pub const CLASS_EXCEL: &str = "XLMAIN";
/// Win32 window class for Microsoft PowerPoint.
pub const CLASS_POWERPOINT: &str = "PPTFrameClass";

/// True when a top-level window of `class` exists.
pub fn window_exists(class: &str) -> bool {
    #[cfg(target_os = "windows")]
    {
        windows_impl::find_window(class).is_some()
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = class;
        false
    }
}

/// Wait until a window of `class` shows up (launch verification).
pub fn wait_for_class(class: &str, timeout_ms: u64) -> bool {
    #[cfg(target_os = "windows")]
    {
        let poll_ms = 200u64;
        let mut waited = 0u64;
        loop {
            if windows_impl::find_window(class).is_some() {
                return true;
            }
            if waited >= timeout_ms {
                return false;
            }
            std::thread::sleep(std::time::Duration::from_millis(poll_ms));
            waited += poll_ms;
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (class, timeout_ms);
        true // nothing to verify off-Windows
    }
}

/// Bring an existing window of `class` to the foreground. Returns true only
/// when it ended up (verified) in the foreground — keystrokes are then safe.
pub fn focus_class(class: &str) -> bool {
    #[cfg(target_os = "windows")]
    {
        windows_impl::focus_foreground(class)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = class;
        false
    }
}

/// Resolve the installed exe path for `winword.exe` / `excel.exe` /
/// `powerpnt.exe` from the App Paths registry. Returns `None` off-Windows,
/// when the key is missing, or when the alias is a WindowsApps store stub.
pub fn app_paths_exe(exe: &str) -> Option<String> {
    #[cfg(target_os = "windows")]
    {
        for root in ["HKLM", "HKCU"] {
            let key = format!(r"{root}\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\{exe}");
            let Ok(out) = std::process::Command::new("reg")
                .args(["query", &key, "/ve"])
                .output()
            else {
                continue;
            };
            if !out.status.success() {
                continue;
            }
            let text = String::from_utf8_lossy(&out.stdout);
            for line in text.lines() {
                if !line.contains("REG_SZ") {
                    continue;
                }
                let path = line
                    .rsplit_once("REG_SZ")
                    .map(|(_, tail)| tail.trim().trim_matches('"').to_string())
                    .unwrap_or_default();
                let lower = path.to_lowercase();
                if path.is_empty() || lower.contains("windowsapps") {
                    continue; // Store stub — not a real desktop Office.
                }
                return Some(path);
            }
        }
        None
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = exe;
        None
    }
}

#[cfg(target_os = "windows")]
mod windows_impl {
    use windows::core::{HSTRING, PCWSTR};
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        keybd_event, KEYBD_EVENT_FLAGS, KEYEVENTF_KEYUP, VK_MENU,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        FindWindowW, GetClassNameW, GetForegroundWindow, IsIconic, SetForegroundWindow, ShowWindow,
        SW_RESTORE, SW_SHOW,
    };

    pub fn find_window(class: &str) -> Option<HWND> {
        let class_w = HSTRING::from(class);
        let hwnd = unsafe { FindWindowW(&class_w, PCWSTR::null()) }.ok()?;
        if hwnd.0.is_null() {
            None
        } else {
            Some(hwnd)
        }
    }

    fn class_of(hwnd: HWND) -> String {
        let mut buf = [0u16; 64];
        let len = unsafe { GetClassNameW(hwnd, &mut buf) };
        let len = len.max(0) as usize;
        String::from_utf16_lossy(&buf[..len.min(buf.len())])
    }

    /// Focus `class`, verified via the actual foreground window. Windows'
    /// foreground lock can refuse a plain SetForegroundWindow, so the classic
    /// ALT-tap trick releases it first; we retry a few times before giving up.
    pub fn focus_foreground(class: &str) -> bool {
        let Some(hwnd) = find_window(class) else {
            return false;
        };
        unsafe {
            if IsIconic(hwnd).0 != 0 {
                let _ = ShowWindow(hwnd, SW_RESTORE);
            }
            let _ = ShowWindow(hwnd, SW_SHOW);
            for attempt in 0..5u32 {
                if attempt > 0 {
                    // Release the foreground lock: a synthetic ALT tap makes
                    // Windows believe the user is interacting with us.
                    keybd_event(VK_MENU.0 as u8, 0, KEYBD_EVENT_FLAGS(0), 0);
                    let _ = SetForegroundWindow(hwnd);
                    keybd_event(VK_MENU.0 as u8, 0, KEYEVENTF_KEYUP, 0);
                } else {
                    let _ = SetForegroundWindow(hwnd);
                }
                let fg = GetForegroundWindow();
                if fg == hwnd || class_of(fg) == class {
                    return true;
                }
                std::thread::sleep(std::time::Duration::from_millis(120));
            }
        }
        false
    }
}
