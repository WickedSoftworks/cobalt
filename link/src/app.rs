//! The tray icon, and a small window that looks like the website.
//!
//! It never opens the window, takes the focus or shows a notification by itself: the macro works
//! by looking at the screen and pressing keys, so anything that pops up could throw it off.
use crate::{
    Config, Files, State, follow,
    paint::{self, Canvas, colorref, wide},
    pair, system, unix,
};
use std::{
    cell::{Cell, RefCell},
    ffi::c_void,
    path::{Path, PathBuf},
    ptr::{null, null_mut},
    sync::{
        Mutex, MutexGuard,
        mpsc::{Sender, channel},
    },
    thread,
};
use windows_sys::{
    Win32::{
        Foundation::*,
        Graphics::{Dwm::DwmSetWindowAttribute, Gdi::*},
        System::{
            Com::{CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, CoCreateInstance, CoInitializeEx, CoTaskMemFree},
            LibraryLoader::{GetModuleHandleW, GetProcAddress, LoadLibraryW},
        },
        UI::{
            Controls::*,
            HiDpi::{AdjustWindowRectExForDpi, GetDpiForWindow},
            Input::KeyboardAndMouse::{EnableWindow, GetFocus, SetFocus},
            Shell::*,
            WindowsAndMessaging::*,
        },
    },
    core::GUID,
};

const TRAY: u32 = WM_APP + 1;
const LIVE_CHANGED: u32 = WM_APP + 2;
const DONE: u32 = WM_APP + 3;
const SHOW: u32 = WM_APP + 4;
const QUIT: u32 = WM_APP + 5;

const NIN_KEYSELECT: u32 = NIN_SELECT + 1;
const SS_NOPREFIX: u32 = 0x80;
const SS_ENDELLIPSIS: u32 = 0x4000;
const SS_PATHELLIPSIS: u32 = 0x8000;

const HOST: &str = "CobaltLinkTray";
const WINDOW: &str = "CobaltLinkWindow";

// Sizes are for a 100% display and grow with it.
const W: i32 = 404;
const H: i32 = 402;
const PAD: i32 = 24;
const INNER: i32 = W - PAD * 2;

const ID_LINK: i32 = 101;
const ID_OPEN: i32 = 102;
const ID_UNLINK: i32 = 103;
const ID_REALLY: i32 = 104;
const ID_KEEP: i32 = 105;
const ID_FOLDER: i32 = 106;
const ID_AUTO: i32 = 107;
const ID_CODE: i32 = 108;
const ID_HEAD: i32 = 201;
const ID_SUB: i32 = 202;
const ID_LABEL: i32 = 203;
const ID_NOTE: i32 = 204;
const ID_PATH: i32 = 205;
const ID_CARD_LABEL: i32 = 206;
const ID_CARD_VALUE: i32 = 207;
const MENU_SHOW: usize = 1;
const MENU_SITE: usize = 2;
const MENU_QUIT: usize = 3;

const PRIVATE: &str = "Private server links, tokens and IP addresses are removed before anything is sent.";

/// What the background part is doing, for the window and the tray to show.
struct Live {
    state: State,
    text: String,
    /// When the macro last wrote to its log.
    wrote: u64,
}
static LIVE: Mutex<Live> = Mutex::new(Live { state: State::Starting, text: String::new(), wrote: 0 });

enum Finished {
    Found(Option<PathBuf>),
    Linked(Result<(), String>),
}
static FINISHED: Mutex<Vec<Finished>> = Mutex::new(Vec::new());

fn get<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

#[derive(Clone, Copy, PartialEq)]
enum View {
    Link,
    Linked,
    /// "Unlink" was pressed once.
    Sure,
}

struct Ui {
    files: Files,
    wake: Sender<()>,
    host: HWND,
    win: Cell<HWND>,
    view: Cell<View>,
    dpi: Cell<i32>,
    fonts: Cell<[HFONT; 5]>,
    logos: Cell<[HICON; 2]>,
    brushes: [HBRUSH; 2],
    /// For the form: the folder, whether to start with Windows, and what went wrong.
    logs: RefCell<Option<PathBuf>>,
    looked: Cell<bool>,
    auto: Cell<bool>,
    problem: RefCell<String>,
    busy: Cell<bool>,
    ticks: Cell<u32>,
    taskbar_created: u32,
}

const HEAD: usize = 0;
const TEXT: usize = 1;
const SMALL: usize = 2;
const STRONG: usize = 3;
const MONO: usize = 4;

thread_local! { static UI: Cell<Option<&'static Ui>> = const { Cell::new(None) }; }

fn ui() -> Option<&'static Ui> {
    UI.with(Cell::get)
}

/// Each home folder has a copy of its own, so a test can't disturb the real one.
fn find(files: &Files) -> Option<HWND> {
    let (class, title) = (wide(HOST), wide(&files.dir.to_string_lossy()));
    let h = unsafe { FindWindowW(class.as_ptr(), title.as_ptr()) };
    (!h.is_null()).then_some(h)
}

/// Ask the copy that is already running to open its window.
pub fn show_running(files: &Files) -> bool {
    let Some(h) = find(files) else { return false };
    unsafe {
        let mut pid = 0;
        GetWindowThreadProcessId(h, &mut pid);
        AllowSetForegroundWindow(pid);
        PostMessageW(h, SHOW, 0, 0) != 0
    }
}

pub fn quit_running(files: &Files) {
    if let Some(h) = find(files) {
        unsafe { PostMessageW(h, QUIT, 0, 0) };
    }
}

pub fn alert(text: &str) {
    let (text, title) = (wide(text), wide("Cobalt Link"));
    unsafe { MessageBoxW(null_mut(), text.as_ptr(), title.as_ptr(), MB_ICONWARNING | MB_SETFOREGROUND) };
}

/// Runs until somebody quits it. Only one copy may run, which is the caller's job to check.
pub fn run(files: Files, open: bool) {
    unsafe {
        CoInitializeEx(null(), COINIT_APARTMENTTHREADED as u32);
        dark_menus();
        let module = GetModuleHandleW(null());
        let (host_class, win_class) = (wide(HOST), wide(WINDOW));
        let mut class = WNDCLASSW { lpfnWndProc: Some(host_proc), hInstance: module, lpszClassName: host_class.as_ptr(), ..Default::default() };
        RegisterClassW(&class);
        class = WNDCLASSW { lpfnWndProc: Some(window_proc), hInstance: module, lpszClassName: win_class.as_ptr(), hCursor: LoadCursorW(null_mut(), IDC_ARROW), ..Default::default() };
        RegisterClassW(&class);
        let title = wide(&files.dir.to_string_lossy());
        // Hidden, but not "message only": those aren't told when Explorer restarts and loses our icon.
        let host = CreateWindowExW(0, host_class.as_ptr(), title.as_ptr(), WS_POPUP, 0, 0, 0, 0, null_mut(), null_mut(), module, null());
        if host.is_null() {
            return;
        }

        let (wake, woken) = channel();
        let (at, worker_files) = (host as isize, files.clone());
        let _ = thread::Builder::new().name("follow".into()).spawn(move || {
            loop {
                crate::follow_logs(&worker_files, &woken, &mut |state, text, wrote| {
                    let mut l = get(&LIVE);
                    let changed = l.state != state || l.text != text;
                    *l = Live { state, text: text.to_owned(), wrote };
                    drop(l);
                    if changed {
                        PostMessageW(at as HWND, LIVE_CHANGED, 0, 0);
                    }
                });
                // Not linked. Wait until the window says that changed.
                if woken.recv().is_err() {
                    return;
                }
            }
        });

        let created = wide("TaskbarCreated");
        let ui: &'static Ui = Box::leak(Box::new(Ui {
            files,
            wake,
            host,
            win: Cell::new(null_mut()),
            view: Cell::new(View::Link),
            dpi: Cell::new(96),
            fonts: Cell::new([null_mut(); 5]),
            logos: Cell::new([null_mut(); 2]),
            brushes: [CreateSolidBrush(colorref(paint::BG)), CreateSolidBrush(colorref(paint::SURFACE))],
            logs: RefCell::new(None),
            looked: Cell::new(false),
            auto: Cell::new(true),
            problem: RefCell::new(String::new()),
            busy: Cell::new(false),
            ticks: Cell::new(0),
            taskbar_created: RegisterWindowMessageW(created.as_ptr()),
        }));
        UI.with(|u| u.set(Some(ui)));
        ui.tray(NIM_ADD);
        if open {
            ui.show(false);
        }

        let mut m = MSG::default();
        while GetMessageW(&mut m, null_mut(), 0, 0) > 0 {
            let win = ui.win.get();
            if win.is_null() || IsDialogMessageW(win, &m) == 0 {
                TranslateMessage(&m);
                DispatchMessageW(&m);
            }
        }
    }
}

/// Dark right-click menus, like Explorer's own. Windows has no public way to ask, so this does
/// nothing where that function isn't there.
unsafe fn dark_menus() {
    unsafe {
        let lib = LoadLibraryW(wide("uxtheme.dll").as_ptr());
        if system::windows_build() >= 18362
            && !lib.is_null()
            && let Some(f) = GetProcAddress(lib, 135 as *const u8)
        {
            let set_mode: unsafe extern "system" fn(i32) -> i32 = std::mem::transmute(f);
            set_mode(2);
        }
    }
}

fn icon(which: usize, px: i32) -> HICON {
    let mut h = null_mut();
    unsafe { LoadIconWithScaleDown(GetModuleHandleW(null()), which as *const u16, px, px, &mut h) };
    h
}

fn ago(t: u64) -> String {
    let s = unix().saturating_sub(t);
    let some = |n: u64, what: &str| format!("{n} {what}{} ago", if n == 1 { "" } else { "s" });
    match s {
        0..=4 => "just now".into(),
        5..=59 => some(s, "second"),
        60..=3599 => some(s / 60, "minute"),
        3600..=172_799 => some(s / 3600, "hour"),
        _ => some(s / 86400, "day"),
    }
}

/// The address without http:// or https://, the way a browser shows it.
fn short(url: &str) -> &str {
    url.split_once("://").map_or(url, |u| u.1)
}

impl Ui {
    fn px(&self, n: i32) -> i32 {
        (n * self.dpi.get() + 48) / 96
    }

    fn item(&self, id: i32) -> HWND {
        unsafe { GetDlgItem(self.win.get(), id) }
    }

    /// Changes a control's text, and leaves it alone when it is already right, so it can't flicker.
    fn say(&self, id: i32, text: &str) {
        let h = self.item(id);
        if !h.is_null() && read(h) != text {
            unsafe { SetWindowTextW(h, wide(text).as_ptr()) };
        }
    }

    /// The headline, what it means, and whether something is wrong.
    fn words(&self) -> (String, String, bool) {
        let Some(c) = Config::read(&self.files) else {
            let was = get(&LIVE).state == State::Unlinked;
            let head = if was { "This PC was unlinked" } else { "Link this PC" };
            return (head.into(), "In Cobalt, choose Connect macro, then Get a link code.".into(), was);
        };
        let l = get(&LIVE);
        match l.state {
            State::Starting | State::Unlinked => ("Connecting".into(), "Sending what Cobalt doesn't have yet.".into(), false),
            State::NoLogs => ("Connected".into(), "Waiting for the macro. Its log folder is still empty.".into(), false),
            State::Good => ("Connected".into(), format!("Everything is sent. The macro last wrote to its log {}.", ago(l.wrote)), false),
            State::Trouble => {
                let (head, why) = l.text.split_once(": ").unwrap_or((&l.text, ""));
                let sub = if head == "Can't reach Cobalt" {
                    format!("Trying {} again on its own. Nothing is lost.", short(&c.url))
                } else if why.is_empty() {
                    "Trying again on its own.".into()
                } else {
                    why.to_owned()
                };
                (head.to_owned(), sub, true)
            }
        }
    }

    fn tray(&self, what: NOTIFY_ICON_MESSAGE) {
        let (head, _, wrong) = self.words();
        let px = unsafe { GetSystemMetrics(SM_CXSMICON) };
        let mut n = NOTIFYICONDATAW {
            cbSize: size_of::<NOTIFYICONDATAW>() as u32,
            hWnd: self.host,
            uID: 1,
            uFlags: NIF_MESSAGE | NIF_ICON | NIF_TIP | NIF_SHOWTIP,
            uCallbackMessage: TRAY,
            hIcon: icon(if wrong { 2 } else { 1 }, px),
            ..Default::default()
        };
        let tip: Vec<u16> = format!("Cobalt Link: {head}").encode_utf16().take(127).collect();
        n.szTip[..tip.len()].copy_from_slice(&tip);
        unsafe {
            let mut done = Shell_NotifyIconW(what, &n);
            // At sign-in the taskbar may not be there yet, and a new taskbar has never heard of us.
            if done == 0 && what == NIM_MODIFY {
                done = Shell_NotifyIconW(NIM_ADD, &n);
            }
            if done == 0 {
                SetTimer(self.host, 1, 3000, None);
            } else {
                KillTimer(self.host, 1);
                n.Anonymous.uVersion = NOTIFYICON_VERSION_4;
                Shell_NotifyIconW(NIM_SETVERSION, &n);
            }
            DestroyIcon(n.hIcon);
        }
    }

    fn quit(&self) {
        let n = NOTIFYICONDATAW { cbSize: size_of::<NOTIFYICONDATAW>() as u32, hWnd: self.host, uID: 1, ..Default::default() };
        unsafe {
            Shell_NotifyIconW(NIM_DELETE, &n);
            PostQuitMessage(0);
        }
    }

    fn menu(&self, x: i32, y: i32) {
        unsafe {
            let m = CreatePopupMenu();
            AppendMenuW(m, MF_STRING, MENU_SHOW, wide("Open Cobalt Link").as_ptr());
            if Config::read(&self.files).is_some() {
                AppendMenuW(m, MF_STRING, MENU_SITE, wide("Open Cobalt in the browser").as_ptr());
            }
            AppendMenuW(m, MF_SEPARATOR, 0, null());
            AppendMenuW(m, MF_STRING, MENU_QUIT, wide("Quit").as_ptr());
            SetMenuDefaultItem(m, MENU_SHOW as u32, 0);
            // Without this the menu stays open when you click somewhere else.
            SetForegroundWindow(self.host);
            let picked = TrackPopupMenuEx(m, TPM_RETURNCMD | TPM_RIGHTBUTTON, x, y, self.host, null());
            PostMessageW(self.host, WM_NULL, 0, 0);
            DestroyMenu(m);
            match picked as usize {
                MENU_SHOW => self.show(true),
                MENU_SITE => self.site(),
                MENU_QUIT => self.quit(),
                _ => {}
            }
        }
    }

    fn site(&self) {
        if let Some(c) = Config::read(&self.files) {
            unsafe { ShellExecuteW(null_mut(), wide("open").as_ptr(), wide(&c.url).as_ptr(), null(), null(), SW_SHOWNORMAL) };
        }
    }

    /// Open the window: by the tray when that's where it was asked for, else in the middle.
    fn show(&self, by_tray: bool) {
        unsafe {
            if self.win.get().is_null() {
                thread_local! { static FONTS: () = paint::load_fonts(); }
                FONTS.with(|_| ());
                let (class, title) = (wide(WINDOW), wide("Cobalt Link"));
                let win = CreateWindowExW(0, class.as_ptr(), title.as_ptr(), STYLE, CW_USEDEFAULT, CW_USEDEFAULT, W, H, null_mut(), null_mut(), GetModuleHandleW(null()), null());
                if win.is_null() {
                    return;
                }
                self.win.set(win);
                for (what, value) in [(20u32, 1u32), (34, colorref(paint::LINE)), (35, colorref(paint::BG)), (36, colorref(paint::INK))] {
                    DwmSetWindowAttribute(win, what, (&value as *const u32).cast(), 4); // older Windows ignores what it doesn't know
                }
                self.rescale(GetDpiForWindow(win) as i32);
                self.auto.set(Config::read(&self.files).is_none() || system::starts_with_system());
                self.go(if Config::read(&self.files).is_some() { View::Linked } else { View::Link });

                let mut r = RECT { left: 0, top: 0, right: self.px(W), bottom: self.px(H) };
                AdjustWindowRectExForDpi(&mut r, STYLE, 0, 0, self.dpi.get() as u32);
                let (w, h) = (r.right - r.left, r.bottom - r.top);
                let mut mi = MONITORINFO { cbSize: size_of::<MONITORINFO>() as u32, ..Default::default() };
                GetMonitorInfoW(MonitorFromWindow(win, MONITOR_DEFAULTTOPRIMARY), &mut mi);
                let a = mi.rcWork;
                let (x, y) = if by_tray { (a.right - w - self.px(12), a.bottom - h - self.px(12)) } else { ((a.left + a.right - w) / 2, (a.top + a.bottom - h) / 2) };
                SetWindowPos(win, null_mut(), x.max(a.left), y.max(a.top), w, h, SWP_NOZORDER | SWP_NOACTIVATE);
                SetTimer(win, 1, 1000, None);
            }
            let win = self.win.get();
            ShowWindow(win, if IsIconic(win) != 0 { SW_RESTORE } else { SW_SHOW });
            SetForegroundWindow(win);
        }
        let _ = self.wake.send(()); // look now, so the window doesn't open on old news
    }

    fn rescale(&self, dpi: i32) {
        self.dpi.set(dpi);
        for f in self.fonts.get() {
            unsafe { DeleteObject(f) };
        }
        self.fonts.set([
            paint::font("Cobalt Link Sans Semibold", self.px(21)),
            paint::font("Cobalt Link Sans", self.px(15)),
            paint::font("Cobalt Link Sans", self.px(13)),
            paint::font("Cobalt Link Sans Semibold", self.px(15)),
            paint::font("Cobalt Link Mono", self.px(13)),
        ]);
        for i in self.logos.get() {
            unsafe { DestroyIcon(i) };
        }
        self.logos.set([icon(1, self.px(40)), icon(2, self.px(40))]);
        let win = self.win.get();
        for (which, metric) in [(ICON_SMALL, SM_CXSMICON), (ICON_BIG, SM_CXICON)] {
            unsafe {
                let old = SendMessageW(win, WM_SETICON, which as usize, icon(1, GetSystemMetrics(metric)) as isize);
                DestroyIcon(old as HICON);
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn control(&self, class: &str, id: i32, text: &str, font: usize, style: u32, x: i32, y: i32, w: i32, h: i32) -> HWND {
        unsafe {
            let hwnd = CreateWindowExW(
                0, wide(class).as_ptr(), wide(text).as_ptr(), WS_CHILD | WS_VISIBLE | style,
                self.px(x), self.px(y), self.px(w), self.px(h), self.win.get(), id as usize as HMENU, GetModuleHandleW(null()), null(),
            );
            SendMessageW(hwnd, WM_SETFONT, self.fonts.get()[font] as usize, 0);
            hwnd
        }
    }

    fn label(&self, id: i32, text: &str, font: usize, style: u32, x: i32, y: i32, w: i32, h: i32) {
        self.control("STATIC", id, text, font, SS_NOPREFIX | style, x, y, w, h);
    }

    /// Buttons are 3 bigger on each side than they look, which leaves room for the focus ring.
    fn button(&self, id: i32, text: &str, x: i32, y: i32, w: i32, h: i32) {
        self.control("BUTTON", id, text, STRONG, WS_TABSTOP | BS_PUSHBUTTON as u32, x - 3, y - 3, w + 6, h + 6);
    }

    /// Lay out a view. The order here is also the order for Tab and for screen readers.
    fn go(&self, view: View) {
        self.view.set(view);
        let typed = read(self.item(ID_CODE));
        unsafe {
            loop {
                let child = GetWindow(self.win.get(), GW_CHILD);
                if child.is_null() || DestroyWindow(child) == 0 {
                    break;
                }
            }
        }
        let (head, sub, _) = self.words();
        self.label(ID_HEAD, &head, HEAD, SS_ENDELLIPSIS, 78, 18, W - 78 - PAD, 28);
        self.label(ID_SUB, &sub, TEXT, 0, 78, 47, W - 78 - PAD, 40);
        let folder_x = PAD + INNER - 88;
        if view == View::Link {
            self.label(ID_LABEL, "Link code", STRONG, 0, PAD, 106, INNER, 20);
            let edit = self.control("EDIT", ID_CODE, &typed, MONO, WS_TABSTOP | ES_AUTOHSCROLL as u32, PAD + 12, 140, INNER - 24, 18);
            unsafe {
                SendMessageW(edit, EM_SETCUEBANNER, 1, wide("Paste the code from Cobalt").as_ptr() as isize);
                SendMessageW(edit, EM_SETLIMITTEXT, 300, 0);
            }
            self.label(ID_LABEL, "Macro's log folder", STRONG, 0, PAD, 182, 200, 20);
            self.label(ID_PATH, "", TEXT, SS_PATHELLIPSIS, PAD, 205, INNER - 104, 20);
            self.button(ID_FOLDER, "Choose", folder_x, 188, 88, 34);
            if !self.looked.replace(true) {
                self.in_thread(|| Finished::Found(follow::discover(&system::likely())));
            }
        } else if let Some(c) = Config::read(&self.files) {
            self.label(ID_CARD_LABEL, "Sends to", SMALL, 0, PAD + 14, 113, INNER - 28, 17);
            self.label(ID_CARD_VALUE, &format!("{} at {}", c.who, short(&c.url)), TEXT, SS_ENDELLIPSIS, PAD + 14, 131, INNER - 28, 20);
            self.label(ID_CARD_LABEL, "Macro's log folder", SMALL, 0, PAD + 14, 174, 200, 17);
            self.label(ID_CARD_VALUE, &c.logs.display().to_string(), TEXT, SS_PATHELLIPSIS, PAD + 14, 192, INNER - 28 - 102, 20);
            self.button(ID_FOLDER, "Change", folder_x - 12, 176, 88, 34);
        }
        let auto = self.control("BUTTON", ID_AUTO, "Start with Windows", TEXT, WS_TABSTOP | BS_AUTOCHECKBOX as u32, PAD - 3, 235, INNER + 6, 36);
        unsafe { SendMessageW(auto, BM_SETCHECK, self.auto.get() as usize, 0) };
        match view {
            View::Link => self.button(ID_LINK, if self.busy.get() { "Linking" } else { "Link this PC" }, PAD, 285, 124, 38),
            View::Linked => {
                self.button(ID_OPEN, "Open Cobalt", PAD, 285, 124, 38);
                self.button(ID_UNLINK, "Unlink", PAD + INNER - 88, 285, 88, 38);
            }
            View::Sure => {
                self.button(ID_KEEP, "Keep it linked", PAD, 285, 136, 38);
                self.button(ID_REALLY, "Unlink this PC", PAD + INNER - 136, 285, 136, 38);
            }
        }
        self.label(ID_NOTE, "", SMALL, 0, PAD, 341, INNER, 48);
        self.refresh();
        unsafe {
            SetFocus(self.item(match view {
                View::Link => ID_CODE,
                View::Linked => ID_OPEN,
                View::Sure => ID_KEEP,
            }));
            InvalidateRect(self.win.get(), null(), 0);
        }
    }

    /// Bring the words up to date without rebuilding anything.
    fn refresh(&self) {
        if self.win.get().is_null() {
            return;
        }
        let (head, sub, wrong) = self.words();
        self.say(ID_HEAD, &head);
        self.say(ID_SUB, &sub);
        let problem = self.problem.borrow().clone();
        if self.view.get() == View::Link {
            let path = self.logs.borrow().as_ref().map(|p| p.display().to_string());
            self.say(ID_PATH, &path.unwrap_or_else(|| if self.looked.get() && self.busy_looking() { "Looking for it" } else { "Choose where the macro saves its logs" }.into()));
        }
        let note = match self.view.get() {
            _ if !problem.is_empty() => problem,
            View::Link => PRIVATE.into(),
            View::Linked => format!("Closing this window keeps it running in the tray. {PRIVATE}"),
            View::Sure => "This PC stops sending its log. Stats that are already in Cobalt stay there.".into(),
        };
        self.say(ID_NOTE, &note);
        thread_local! { static WRONG: Cell<bool> = const { Cell::new(false) }; }
        if WRONG.replace(wrong) != wrong {
            unsafe { InvalidateRect(self.win.get(), null(), 0) };
        }
    }

    fn busy_looking(&self) -> bool {
        LOOKING.with(Cell::get)
    }

    /// Anything slow happens off to the side, so the window never freezes.
    fn in_thread(&self, work: impl FnOnce() -> Finished + Send + 'static) {
        LOOKING.with(|l| l.set(true));
        let host = self.host as isize;
        thread::spawn(move || {
            let r = work();
            get(&FINISHED).push(r);
            unsafe { PostMessageW(host as HWND, DONE, 0, 0) };
        });
    }

    fn finished(&self) {
        for f in std::mem::take(&mut *get(&FINISHED)) {
            LOOKING.with(|l| l.set(false));
            match f {
                Finished::Found(p) => {
                    let mut logs = self.logs.borrow_mut();
                    if logs.is_none() {
                        *logs = p;
                    }
                }
                Finished::Linked(r) => {
                    self.busy.set(false);
                    *self.problem.borrow_mut() = r.as_ref().err().cloned().unwrap_or_default();
                    if r.is_ok() {
                        *get(&LIVE) = Live { state: State::Starting, text: String::new(), wrote: 0 };
                        let _ = self.wake.send(());
                    }
                    self.tray(NIM_MODIFY);
                    if self.win.get().is_null() {
                        continue;
                    }
                    if r.is_ok() {
                        self.go(View::Linked);
                    } else {
                        self.say(ID_LINK, "Link this PC");
                        unsafe {
                            EnableWindow(self.item(ID_LINK), 1);
                            SetFocus(self.item(ID_CODE));
                            InvalidateRect(self.item(ID_NOTE), null(), 1);
                        }
                    }
                }
            }
        }
        self.refresh();
    }

    fn fail(&self, why: &str) {
        *self.problem.borrow_mut() = why.into();
        self.refresh();
        unsafe { InvalidateRect(self.item(ID_NOTE), null(), 1) };
    }

    fn link(&self) {
        if self.busy.get() {
            return;
        }
        let code = read(self.item(ID_CODE)).trim().to_owned();
        if code.is_empty() {
            self.fail("Paste a link code first.");
            unsafe { SetFocus(self.item(ID_CODE)) };
            return;
        }
        let Some(logs) = self.logs.borrow().clone() else { return self.fail("Choose the folder where the macro saves its logs first.") };
        self.busy.set(true);
        self.problem.borrow_mut().clear();
        self.say(ID_LINK, "Linking");
        self.refresh();
        unsafe { EnableWindow(self.item(ID_LINK), 0) };
        let (files, auto) = (self.files.clone(), self.auto.get());
        self.in_thread(move || Finished::Linked(pair(&files, &code, logs, auto).map(|_| ())));
    }

    fn unlink(&self) {
        crate::unlink(&self.files);
        get(&LIVE).state = State::Starting;
        let _ = self.wake.send(());
        self.tray(NIM_MODIFY);
        self.auto.set(true);
        self.go(View::Link);
    }

    fn folder(&self) {
        let c = Config::read(&self.files);
        let start = c.as_ref().map(|c| c.logs.clone()).or_else(|| self.logs.borrow().clone());
        let Some(p) = pick_folder(self.win.get(), start.as_deref()) else { return };
        let empty = follow::logs(&p).is_ok_and(|l| l.is_empty());
        *self.problem.borrow_mut() = if empty { "There are no macro logs in that folder yet. Cobalt Link will wait for one.".into() } else { String::new() };
        *self.logs.borrow_mut() = Some(p.clone());
        if let Some(mut c) = c {
            c.logs = p;
            if let Err(e) = c.write(&self.files) {
                return self.fail(&format!("Couldn't save that: {e}"));
            }
            let _ = self.wake.send(());
            self.go(View::Linked);
        } else {
            self.refresh();
        }
        unsafe { InvalidateRect(self.item(ID_NOTE), null(), 1) };
    }

    fn command(&self, id: i32) {
        match id {
            ID_LINK => self.link(),
            ID_OPEN => self.site(),
            ID_UNLINK => {
                self.problem.borrow_mut().clear();
                self.go(View::Sure);
            }
            ID_KEEP => self.go(View::Linked),
            ID_REALLY => self.unlink(),
            ID_FOLDER => self.folder(),
            ID_AUTO => {
                let on = unsafe { SendMessageW(self.item(ID_AUTO), BM_GETCHECK, 0, 0) } == 1;
                self.auto.set(on);
                if self.view.get() != View::Link {
                    let exe = self.files.dir.join(system::EXE);
                    if let Err(e) = system::start_with_system(on.then_some(exe.as_path())) {
                        self.fail(&format!("Couldn't change that: {e}"));
                    }
                }
            }
            IDCANCEL => unsafe { SendMessageW(self.win.get(), WM_CLOSE, 0, 0); },
            _ => {}
        }
    }

    fn paint(&self) {
        let win = self.win.get();
        unsafe {
            let mut ps = PAINTSTRUCT::default();
            let dc = BeginPaint(win, &mut ps);
            let mut area = RECT::default();
            GetClientRect(win, &mut area);
            if let Some(mut c) = Canvas::new(area.right, area.bottom, paint::BG) {
                let (p, line) = (|n: i32| self.px(n) as f32, self.px(1).max(1) as f32);
                let wrong = self.words().2;
                c.icon(self.logos.get()[wrong as usize], self.px(PAD), self.px(22), self.px(40));
                if self.view.get() == View::Link {
                    let focus = GetFocus() == self.item(ID_CODE);
                    let (border, line) = if focus { (paint::HONEY, p(2)) } else { (paint::EDGE, line) };
                    c.bordered(p(PAD), p(130), p(INNER), p(38), p(4), line, border, paint::BG);
                } else {
                    c.bordered(p(PAD), p(102), p(INNER), p(122), p(6), line, paint::LINE, paint::SURFACE);
                    c.rect(self.px(PAD), self.px(163), self.px(INNER), self.px(1).max(1), paint::LINE);
                }
                c.show(dc, 0, 0);
            }
            EndPaint(win, &ps);
        }
    }

    /// Draws a button or the switch. They are still real Windows controls, so the keyboard and
    /// screen readers work as anywhere else.
    fn draw(&self, n: &NMCUSTOMDRAW) {
        let id = n.hdr.idFrom as i32;
        let is = |flag: u32| n.uItemState & flag != 0;
        let (w, h) = (n.rc.right - n.rc.left, n.rc.bottom - n.rc.top);
        let under = if id == ID_FOLDER && self.view.get() != View::Link { paint::SURFACE } else { paint::BG };
        let Some(mut c) = Canvas::new(w, h, under) else { return };
        let (ring, line, radius) = (self.px(3) as f32, self.px(1).max(1) as f32, self.px(4) as f32);
        let (fw, fh) = (w as f32, h as f32);
        if is(CDIS_FOCUS) && is(CDIS_SHOWKEYBOARDCUES) {
            c.bordered(0.0, 0.0, fw, fh, radius + self.px(2) as f32, self.px(2) as f32, paint::HONEY, under);
        }
        let text = read(n.hdr.hwndFrom);
        let mut r = RECT { left: 0, top: 0, right: w, bottom: h };
        if id == ID_AUTO {
            let on = unsafe { SendMessageW(n.hdr.hwndFrom, BM_GETCHECK, 0, 0) } == 1;
            r.left = ring as i32;
            c.text(&text, self.fonts.get()[TEXT], paint::INK, r, DT_LEFT);
            let (sw, sh) = (self.px(38) as f32, self.px(22) as f32);
            let (x, y) = (fw - ring - sw, ((fh - sh) / 2.0).round());
            if on {
                c.round(x, y, sw, sh, sh / 2.0, if is(CDIS_HOT) { HOVER } else { paint::BLUE });
            } else {
                c.bordered(x, y, sw, sh, sh / 2.0, line, paint::EDGE, if is(CDIS_HOT) { paint::RAISED } else { under });
            }
            let (gap, dot) = (self.px(4) as f32, self.px(14) as f32);
            c.round(if on { x + sw - gap - dot } else { x + gap }, y + gap, dot, dot, dot / 2.0, if on { paint::WHITE } else { paint::DIM });
        } else {
            let main = matches!(id, ID_LINK | ID_OPEN | ID_KEEP);
            let (x, y, bw, bh) = (ring, ring, fw - ring * 2.0, fh - ring * 2.0);
            let ink = if main {
                let fill = if is(CDIS_DISABLED) { BUSY } else if is(CDIS_SELECTED) { PRESSED } else if is(CDIS_HOT) { HOVER } else { paint::BLUE };
                c.round(x, y, bw, bh, radius, fill);
                paint::WHITE
            } else {
                c.bordered(x, y, bw, bh, radius, line, paint::EDGE, if is(CDIS_HOT) || is(CDIS_SELECTED) { paint::RAISED } else { under });
                paint::INK
            };
            c.text(&text, self.fonts.get()[if main { STRONG } else { TEXT }], ink, r, DT_CENTER);
        }
        c.show(n.hdc, n.rc.left, n.rc.top);
    }

    fn colours(&self, dc: HDC, id: i32) -> HBRUSH {
        let card = matches!(id, ID_CARD_LABEL | ID_CARD_VALUE);
        let wrong = id == ID_NOTE && !self.problem.borrow().is_empty();
        let ink = match id {
            _ if wrong => paint::DOWN,
            ID_SUB | ID_PATH => paint::DIM,
            ID_NOTE | ID_CARD_LABEL => paint::FAINT,
            _ => paint::INK,
        };
        unsafe {
            SetTextColor(dc, colorref(ink));
            SetBkColor(dc, colorref(if card { paint::SURFACE } else { paint::BG }));
        }
        self.brushes[card as usize]
    }
}

thread_local! { static LOOKING: Cell<bool> = const { Cell::new(false) }; }

const HOVER: u32 = 0x3262e2;
const PRESSED: u32 = 0x2a55c9;
const BUSY: u32 = 0x2a4488;
const STYLE: u32 = WS_CAPTION | WS_SYSMENU | WS_MINIMIZEBOX | WS_CLIPCHILDREN;

fn read(h: HWND) -> String {
    if h.is_null() {
        return String::new();
    }
    unsafe {
        let mut b = vec![0u16; GetWindowTextLengthW(h) as usize + 1];
        let n = GetWindowTextW(h, b.as_mut_ptr(), b.len() as i32);
        String::from_utf16_lossy(&b[..n as usize])
    }
}

unsafe extern "system" fn host_proc(h: HWND, m: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    let Some(ui) = ui() else { return unsafe { DefWindowProcW(h, m, w, l) } };
    match m {
        TRAY => match l as u32 & 0xffff {
            NIN_SELECT | NIN_KEYSELECT => ui.show(true),
            WM_CONTEXTMENU => ui.menu(w as i16 as i32, (w >> 16) as i16 as i32),
            _ => {}
        },
        LIVE_CHANGED => {
            ui.tray(NIM_MODIFY);
            // Cobalt unlinked this PC while the window was open.
            if !ui.win.get().is_null() && ui.view.get() != View::Link && Config::read(&ui.files).is_none() {
                ui.go(View::Link);
            }
            ui.refresh();
        }
        DONE => ui.finished(),
        SHOW => ui.show(false),
        QUIT => ui.quit(),
        WM_TIMER => ui.tray(NIM_MODIFY),
        _ if m == ui.taskbar_created => ui.tray(NIM_ADD),
        _ => return unsafe { DefWindowProcW(h, m, w, l) },
    }
    0
}

unsafe extern "system" fn window_proc(h: HWND, m: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    let Some(ui) = ui().filter(|u| u.win.get() == h) else { return unsafe { DefWindowProcW(h, m, w, l) } };
    match m {
        WM_PAINT => ui.paint(),
        WM_ERASEBKGND => return 1,
        WM_CTLCOLORSTATIC | WM_CTLCOLOREDIT => return ui.colours(w as HDC, unsafe { GetDlgCtrlID(l as HWND) }) as LRESULT,
        WM_NOTIFY => {
            let n = unsafe { &*(l as *const NMHDR) };
            if n.code == NM_CUSTOMDRAW && n.idFrom as i32 >= ID_LINK {
                let d = unsafe { &*(l as *const NMCUSTOMDRAW) };
                if d.dwDrawStage == CDDS_PREPAINT {
                    ui.draw(d);
                    return CDRF_SKIPDEFAULT as LRESULT;
                }
            }
        }
        WM_COMMAND => match ((w & 0xffff) as i32, (w >> 16) as u32) {
            (ID_CODE, EN_SETFOCUS | EN_KILLFOCUS) => unsafe { InvalidateRect(h, null(), 0); },
            (ID_CODE, EN_CHANGE) if !ui.problem.borrow().is_empty() => ui.fail(""),
            (ID_CODE, _) => {}
            (id, BN_CLICKED) => ui.command(id),
            _ => {}
        },
        // What Enter presses: the button that has the focus, or else the main one.
        DM_GETDEFID => {
            let focused = unsafe { GetDlgCtrlID(GetFocus()) };
            let id = match (focused, ui.view.get()) {
                (ID_LINK..=ID_FOLDER, _) => focused,
                (_, View::Link) => ID_LINK,
                (_, View::Linked) => ID_OPEN,
                (_, View::Sure) => ID_KEEP,
            };
            return (id as u32 | DC_HASDEFID << 16) as LRESULT;
        }
        WM_TIMER => {
            ui.refresh();
            let n = ui.ticks.get() + 1;
            ui.ticks.set(n);
            if n.is_multiple_of(30) {
                let _ = ui.wake.send(());
            }
        }
        WM_DPICHANGED => {
            let r = unsafe { &*(l as *const RECT) };
            ui.rescale((w & 0xffff) as i32);
            unsafe { SetWindowPos(h, null_mut(), r.left, r.top, r.right - r.left, r.bottom - r.top, SWP_NOZORDER | SWP_NOACTIVATE) };
            ui.go(ui.view.get());
        }
        WM_CLOSE => {
            unsafe { DestroyWindow(h) };
            ui.win.set(null_mut());
            ui.problem.borrow_mut().clear();
            // With nothing to send there is no reason to stay.
            if Config::read(&ui.files).is_none() && !ui.busy.get() {
                ui.quit();
            }
        }
        _ => return unsafe { DefWindowProcW(h, m, w, l) },
    }
    0
}

/// Windows' own folder picker. It only exists as a COM object, called here by position in its table.
fn pick_folder(owner: HWND, start: Option<&Path>) -> Option<PathBuf> {
    const DIALOG: GUID = GUID::from_u128(0xdc1c5a9c_e88a_4dde_a5a1_60f82a20aef7);
    const OPEN_DIALOG: GUID = GUID::from_u128(0xd57c7288_d4ad_4768_be02_9d969532d960);
    const SHELL_ITEM: GUID = GUID::from_u128(0x43826d1e_e718_42ee_bc55_a1e261c37bfe);
    type Obj = *mut c_void;
    macro_rules! call {
        ($o:expr, $slot:expr, ($($t:ty),*) $(, $a:expr)*) => {{
            let table = *($o as *const *const usize);
            let f: unsafe extern "system" fn(Obj $(, $t)*) -> i32 = std::mem::transmute(*table.add($slot));
            f($o $(, $a)*)
        }};
    }
    unsafe {
        let mut d: Obj = null_mut();
        if CoCreateInstance(&DIALOG, null_mut(), CLSCTX_INPROC_SERVER, &OPEN_DIALOG, &mut d) < 0 || d.is_null() {
            return None;
        }
        let title = wide("Choose where the macro saves its logs");
        call!(d, 9, (u32), 0x20 | 0x40); // SetOptions: folders only, on this PC's file system
        call!(d, 17, (*const u16), title.as_ptr()); // SetTitle
        if let Some(p) = start {
            let mut item: Obj = null_mut();
            if SHCreateItemFromParsingName(wide(&p.to_string_lossy()).as_ptr(), null_mut(), &SHELL_ITEM, &mut item) >= 0 && !item.is_null() {
                call!(d, 12, (Obj), item); // SetFolder
                call!(item, 2, ()); // Release
            }
        }
        let mut out = None;
        // Show, then GetResult and GetDisplayName(SIGDN_FILESYSPATH)
        if call!(d, 3, (HWND), owner) >= 0 {
            let mut item: Obj = null_mut();
            if call!(d, 20, (*mut Obj), &mut item) >= 0 && !item.is_null() {
                let mut name: *mut u16 = null_mut();
                if call!(item, 5, (u32, *mut *mut u16), 0x8005_8000, &mut name) >= 0 && !name.is_null() {
                    let n = (0..).take_while(|i| *name.add(*i) != 0).count();
                    out = Some(PathBuf::from(String::from_utf16_lossy(std::slice::from_raw_parts(name, n))));
                    CoTaskMemFree(name.cast());
                }
                call!(item, 2, ());
            }
        }
        call!(d, 2, ());
        out
    }
}
