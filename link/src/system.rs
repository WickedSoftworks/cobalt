//! The few things that differ between Windows and everything else.
use std::{
    fs::File,
    io,
    path::{Path, PathBuf},
};

#[cfg(windows)]
mod os {
    use super::*;
    use std::{
        ffi::{OsStr, OsString, c_void},
        os::windows::{ffi::OsStrExt, fs::OpenOptionsExt, process::CommandExt},
        process::{Command, Stdio},
        ptr::null_mut,
    };

    #[repr(C)]
    struct ZoneInfo {
        bias: i32,
        standard_name: [u16; 32],
        standard_date: [u16; 8],
        standard_bias: i32,
        daylight_name: [u16; 32],
        daylight_date: [u16; 8],
        daylight_bias: i32,
    }

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetStdHandle(which: u32) -> *mut c_void;
        fn GetFileType(h: *mut c_void) -> u32;
        fn SetHandleInformation(h: *mut c_void, mask: u32, flags: u32) -> i32;
        fn AttachConsole(pid: u32) -> i32;
        fn AllocConsole() -> i32;
        fn SetConsoleOutputCP(cp: u32) -> i32;
        fn GetCurrentProcess() -> *mut c_void;
        fn SetPriorityClass(p: *mut c_void, class: u32) -> i32;
        fn GetTimeZoneInformation(z: *mut ZoneInfo) -> u32;
    }
    #[link(name = "advapi32")]
    unsafe extern "system" {
        fn RegSetKeyValueW(key: isize, sub: *const u16, name: *const u16, kind: u32, data: *const c_void, len: u32) -> i32;
        fn RegDeleteKeyValueW(key: isize, sub: *const u16, name: *const u16) -> i32;
        fn RegGetValueW(key: isize, sub: *const u16, name: *const u16, flags: u32, kind: *mut u32, data: *mut c_void, len: *mut u32) -> i32;
    }

    const HKCU: isize = 0x8000_0001_u32 as i32 as isize;
    const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
    const NAME: &str = "Cobalt Link";
    pub const EXE: &str = "cobalt-link.exe";

    fn wide(s: impl AsRef<OsStr>) -> Vec<u16> {
        s.as_ref().encode_wide().chain([0]).collect()
    }

    /// This is built as a windowless program, so that starting with Windows shows nothing.
    /// Returns true when it opened a window of its own, which closes with the program.
    pub fn console() -> bool {
        unsafe {
            let out = GetStdHandle(-11_i32 as u32);
            let redirected = !out.is_null() && out as isize != -1 && GetFileType(out) != 0;
            let own = !redirected && AttachConsole(u32::MAX) == 0 && AllocConsole() != 0;
            SetConsoleOutputCP(65001);
            own
        }
    }

    /// Below normal priority: the game and the macro come first.
    pub fn step_aside() {
        unsafe { SetPriorityClass(GetCurrentProcess(), 0x4000) };
    }

    /// Minutes ahead of UTC.
    pub fn utc_offset() -> i32 {
        let mut z: ZoneInfo = unsafe { std::mem::zeroed() };
        let summer = unsafe { GetTimeZoneInformation(&mut z) } == 2;
        -(z.bias + if summer { z.daylight_bias } else { z.standard_bias })
    }

    /// Only one copy may hold this. Windows lets go of it however the program ends.
    pub fn lock(path: &Path) -> io::Result<File> {
        File::options().create(true).truncate(true).write(true).share_mode(0).open(path)
    }

    pub fn in_background(exe: &Path) -> io::Result<()> {
        const DETACHED: u32 = 0x8 | 0x200;
        // Otherwise it keeps our output open, and whoever started us waits for it forever.
        for which in [-10_i32, -11, -12] {
            unsafe { SetHandleInformation(GetStdHandle(which as u32), 1, 0) };
        }
        let none = Stdio::null;
        Command::new(exe).arg("run").stdin(none()).stdout(none()).stderr(none()).creation_flags(DETACHED).current_dir(exe.parent().unwrap_or(exe)).spawn().map(|_| ())
    }

    /// Add this user's own startup entry, or take it away.
    pub fn start_with_system(exe: Option<&Path>) -> io::Result<()> {
        let (key, name) = (wide(RUN), wide(NAME));
        let code = match exe {
            Some(exe) => {
                let mut cmd = OsString::from("\"");
                cmd.push(exe);
                cmd.push("\" run");
                let v = wide(cmd);
                unsafe { RegSetKeyValueW(HKCU, key.as_ptr(), name.as_ptr(), 1, v.as_ptr().cast(), (v.len() * 2) as u32) }
            }
            None => match unsafe { RegDeleteKeyValueW(HKCU, key.as_ptr(), name.as_ptr()) } {
                2 => 0, // it wasn't there
                c => c,
            },
        };
        if code == 0 { Ok(()) } else { Err(io::Error::from_raw_os_error(code)) }
    }

    pub fn starts_with_system() -> bool {
        let (key, name) = (wide(RUN), wide(NAME));
        unsafe { RegGetValueW(HKCU, key.as_ptr(), name.as_ptr(), 2, null_mut(), null_mut(), null_mut()) == 0 }
    }

    pub fn pc_name() -> String {
        std::env::var("COMPUTERNAME").unwrap_or_else(|_| "Macro PC".into())
    }

    fn folder(var: &str) -> Option<PathBuf> {
        std::env::var_os(var).map(PathBuf::from)
    }

    pub fn home() -> PathBuf {
        folder("LOCALAPPDATA").unwrap_or_else(std::env::temp_dir).join("CobaltLink")
    }

    /// Where the macro's logs may be.
    pub fn likely() -> Vec<PathBuf> {
        let mut v: Vec<PathBuf> = ["APPDATA", "LOCALAPPDATA", "TEMP", "PROGRAMDATA", "USERPROFILE"]
            .iter()
            .filter_map(|var| Some(folder(var)?.join("RevolutionMacro")))
            .collect();
        for d in folder("USERPROFILE").iter().flat_map(|h| ["Documents", "Downloads", "Desktop"].map(|d| h.join(d))) {
            v.push(d.join("RevolutionMacro"));
            v.push(d);
        }
        v
    }
}

/// Enough to run it by hand on a Mac. Not tested there.
#[cfg(not(windows))]
mod os {
    use super::*;
    use std::process::Command;

    pub const EXE: &str = "cobalt-link";

    pub fn console() -> bool {
        false
    }
    pub fn step_aside() {}
    pub fn utc_offset() -> i32 {
        let out = Command::new("date").arg("+%z").output().map(|o| String::from_utf8_lossy(&o.stdout).trim().to_owned()).unwrap_or_default();
        let n: i32 = out.trim_start_matches(['+', '-']).parse().unwrap_or(0);
        (n / 100 * 60 + n % 100) * if out.starts_with('-') { -1 } else { 1 }
    }
    pub fn lock(path: &Path) -> io::Result<File> {
        let f = File::options().create(true).truncate(true).write(true).open(path)?;
        f.try_lock().map_err(io::Error::from)?;
        Ok(f)
    }
    pub fn in_background(exe: &Path) -> io::Result<()> {
        Command::new(exe).arg("run").spawn().map(|_| ())
    }
    pub fn start_with_system(exe: Option<&Path>) -> io::Result<()> {
        if exe.is_some() { Err(io::Error::other("only available on Windows")) } else { Ok(()) }
    }
    pub fn starts_with_system() -> bool {
        false
    }
    pub fn pc_name() -> String {
        "Macro PC".into()
    }
    fn user() -> PathBuf {
        PathBuf::from(std::env::var_os("HOME").unwrap_or_default())
    }
    pub fn home() -> PathBuf {
        user().join(".cobalt-link")
    }
    pub fn likely() -> Vec<PathBuf> {
        ["Library/Application Support/RevolutionMacro", "Documents", "Downloads"].map(|d| user().join(d)).into()
    }
}

pub use os::*;
