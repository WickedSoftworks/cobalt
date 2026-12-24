//! Cobalt Link: runs on the PC with the macro and sends its log to Cobalt.
#![windows_subsystem = "windows"]
#[cfg(windows)]
mod app;
mod follow;
#[cfg(windows)]
mod paint;
mod redact;
mod server;
mod system;

use follow::Follower;
use server::{Problem, Server};
use std::{
    collections::HashMap,
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
    sync::mpsc::{Receiver, RecvTimeoutError},
    thread::sleep,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

/// How often to look at the log, and how often to say hello when there is nothing to send.
const LOOK: Duration = Duration::from_secs(2);
const HELLO: Duration = Duration::from_secs(300);

#[derive(Clone)]
struct Files {
    dir: PathBuf,
}

impl Files {
    fn new() -> Self {
        Files { dir: std::env::var_os("COBALT_LINK_HOME").map_or_else(system::home, PathBuf::from) }
    }
    fn config(&self) -> PathBuf {
        self.dir.join("link.txt")
    }
    fn status(&self) -> PathBuf {
        self.dir.join("status.txt")
    }
    fn done(&self) -> PathBuf {
        self.dir.join("sent.txt")
    }
    fn version(&self) -> PathBuf {
        self.dir.join("version.txt")
    }
    fn lock(&self) -> PathBuf {
        self.dir.join("running.lock")
    }
    /// Write beside it, then swap, so a crash can't leave half a file.
    fn write(&self, path: &Path, text: &str) -> io::Result<()> {
        let tmp = path.with_extension("tmp");
        fs::write(&tmp, text)?;
        fs::rename(tmp, path)
    }
}

#[derive(PartialEq, Clone)]
struct Config {
    url: String,
    token: String,
    who: String,
    logs: PathBuf,
}

impl Config {
    fn read(files: &Files) -> Option<Config> {
        let text = fs::read_to_string(files.config()).ok()?;
        let get = |k: &str| text.lines().find_map(|l| l.strip_prefix(k)?.strip_prefix('=')).map(str::to_owned);
        Some(Config { url: get("url")?, token: get("token")?, who: get("who")?, logs: get("logs")?.into() })
    }
    fn write(&self, files: &Files) -> io::Result<()> {
        files.write(&files.config(), &format!("url={}\ntoken={}\nwho={}\nlogs={}\n", self.url, self.token, self.who, self.logs.display()))
    }
}

fn unix() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

#[derive(Clone, Copy, PartialEq)]
enum State {
    Starting,
    Good,
    NoLogs,
    /// Something is wrong, and it keeps trying.
    Trouble,
    /// Cobalt took this PC off its list.
    Unlinked,
}

/// The background part. It keeps going while this PC is linked. `wake` makes it look again now, and
/// `tell` hears how it's going and when the macro last wrote to its log.
fn follow_logs(files: &Files, wake: &Receiver<()>, tell: &mut dyn FnMut(State, &str, u64)) {
    let mut said = (String::new(), 0);
    let mut wrote = 0;
    let mut say = |state: State, text: &str, wrote: u64| {
        tell(state, text, wrote);
        let now = unix();
        if said.0 != text || now - said.1 >= 60 {
            said = (text.to_owned(), now);
            let _ = files.write(&files.status(), &format!("{now}\n{text}\n"));
        }
    };
    while let Some(c) = Config::read(files) {
        let server = Server::new(c.url.clone(), c.token.clone());
        let mut done = fs::read_to_string(files.done()).unwrap_or_default();
        let known: HashMap<_, _> = done
            .lines()
            .filter_map(|l| {
                let mut p = l.split('\t');
                Some((p.next()?.to_owned(), (p.next()?.parse().ok()?, p.next()?.parse().ok()?)))
            })
            .collect();
        let mut follower = Follower::new(c.logs.clone(), known);
        let (mut heard, mut wait) = (None::<Instant>, LOOK);
        // Start over when the settings change, and stop when they are gone.
        while Config::read(files).as_ref() == Some(&c) {
            let mut turn = || {
                let all = follow::logs(&follower.dir).map_err(|e| Problem::Later(format!("Can't open the log folder: {e}")))?;
                wrote = all.iter().map(|l| l.2 / 1000).max().unwrap_or(0) as u64;
                if follower.sync(&server, &all, system::utc_offset())? > 0 {
                    heard = Some(Instant::now());
                } else if heard.is_none_or(|h| h.elapsed() > HELLO) {
                    server.hello()?;
                    heard = Some(Instant::now());
                }
                let text: String = follower.done(&all).map(|(n, s, t)| format!("{n}\t{s}\t{t}\n")).collect();
                if text != done && files.write(&files.done(), &text).is_ok() {
                    done = text;
                }
                Ok(all.is_empty())
            };
            match turn() {
                Ok(true) => {
                    say(State::NoLogs, "Connected. No macro logs in the folder yet.", wrote);
                    wait = LOOK;
                }
                Ok(false) => {
                    say(State::Good, "Connected and up to date.", wrote);
                    wait = LOOK;
                }
                Err(Problem::Unlinked) => {
                    // Unless somebody linked it again in the meantime.
                    if Config::read(files).as_ref() == Some(&c) {
                        let _ = fs::remove_file(files.config());
                        let _ = system::start_with_system(None);
                        say(State::Unlinked, "This PC was unlinked in Cobalt.", wrote);
                    }
                    break;
                }
                Err(Problem::OutOfStep) => {}
                Err(Problem::Later(why)) => {
                    say(State::Trouble, &why, wrote);
                    wait = (wait * 2).min(Duration::from_secs(60));
                }
            }
            match wake.recv_timeout(wait) {
                Ok(()) => (heard, wait) = (None, LOOK),
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => sleep(wait),
            }
        }
    }
}

/// Run in this process, until this PC is unlinked or somebody quits it.
fn run(files: Files, _open: bool) {
    let Ok(_lock) = system::lock(&files.lock()) else {
        #[cfg(windows)]
        if _open {
            app::show_running(&files);
        }
        return; // already running
    };
    system::step_aside();
    #[cfg(windows)]
    app::run(files, _open);
    #[cfg(not(windows))]
    follow_logs(&files, &std::sync::mpsc::channel().1, &mut |_, _, _| {});
}

fn running(files: &Files) -> bool {
    files.dir.exists() && system::lock(&files.lock()).is_err()
}

fn ask(question: &str) -> String {
    print!("{question}");
    let _ = io::stdout().flush();
    let mut s = String::new();
    let _ = io::stdin().read_line(&mut s);
    s.trim().trim_matches('"').trim().to_owned()
}

fn status(files: &Files) {
    let last = fs::read_to_string(files.status()).unwrap_or_default();
    let (when, what) = last.split_once('\n').unwrap_or(("0", ""));
    let Some(c) = Config::read(files) else {
        println!("This PC isn't linked to Cobalt.");
        return;
    };
    println!("Linked to {} ({})", c.who, c.url);
    println!("Log folder: {}", c.logs.display());
    println!("Starts with Windows: {}", if system::starts_with_system() { "yes" } else { "no" });
    if !running(files) {
        println!("Not running.");
        return;
    }
    let age = unix().saturating_sub(when.parse().unwrap_or(0));
    println!("Running. {}{}", what.trim(), if age > 150 { format!(" ({} min ago)", age / 60) } else { String::new() });
}

/// Copy this program somewhere it can stay, so deleting the download doesn't break it.
/// A copy that is running must be stopped first.
fn install(files: &Files) -> io::Result<PathBuf> {
    let (here, home) = (std::env::current_exe()?, files.dir.join(system::EXE));
    if !same_file(&here, &home) {
        fs::copy(&here, &home)?;
        let _ = fs::write(files.version(), env!("CARGO_PKG_VERSION"));
    }
    Ok(home)
}

fn same_file(a: &Path, b: &Path) -> bool {
    matches!((a.canonicalize(), b.canonicalize()), (Ok(a), Ok(b)) if a == b)
}

/// Stop the copy that is running: ask first, then insist.
fn stop(files: &Files) {
    if running(files) {
        #[cfg(windows)]
        app::quit_running(files);
        for _ in 0..20 {
            sleep(Duration::from_millis(100));
            if !running(files) {
                break;
            }
        }
    }
    system::end_copies(&files.dir.join(system::EXE));
}

/// Is the installed copy newer than this one? Then somebody opened an old download.
#[cfg(windows)]
fn outdated(files: &Files) -> bool {
    let parts = |v: &str| v.trim().split('.').map(|p| p.parse().unwrap_or(0)).collect::<Vec<u32>>();
    files.dir.join(system::EXE).exists() && fs::read_to_string(files.version()).is_ok_and(|v| parts(&v) > parts(env!("CARGO_PKG_VERSION")))
}

/// Opening the program: put it in its place, or bring an older copy up to date, then show the window.
#[cfg(windows)]
fn open(files: Files) -> io::Result<()> {
    let (here, home) = (std::env::current_exe()?, files.dir.join(system::EXE));
    fs::create_dir_all(&files.dir)?;
    if same_file(&here, &home) {
        run(files, true);
        return Ok(());
    }
    let same = || fs::read(&here).ok().is_some_and(|a| fs::read(&home).is_ok_and(|b| a == b));
    if !outdated(&files) && !same() {
        stop(&files);
        install(&files)?;
    }
    if !(running(&files) && app::show_running(&files)) {
        system::in_background(&home, "show")?;
    }
    Ok(())
}

/// Trade a link code for a token, and save what's needed to run.
fn pair(files: &Files, code: &str, logs: PathBuf, auto: bool) -> Result<String, String> {
    let (url, code) = code.trim().split_once('#').ok_or("That isn't a link code. It looks like https://cobalt.example/#ABCD-EFGH")?;
    let url = url.trim_end_matches('/');
    if !server::safe(url) {
        return Err(format!("{url} isn't a secure address. It has to start with https://"));
    }
    let (token, who) = server::pair(url, code, &system::pc_name())?;
    let unsaved = |e: io::Error| format!("Linked, but couldn't save it on this PC: {e}");
    fs::create_dir_all(&files.dir).map_err(unsaved)?;
    let _ = fs::remove_file(files.done());
    let _ = fs::remove_file(files.status());
    Config { url: url.to_owned(), token, who: who.clone(), logs }.write(files).map_err(unsaved)?;
    let exe = files.dir.join(system::EXE);
    system::start_with_system(auto.then_some(exe.as_path())).map_err(|e| format!("Linked, but it can't start with Windows: {e}"))?;
    Ok(who)
}

/// Forget the link here, and tell Cobalt if it can be reached.
fn unlink(files: &Files) -> Option<std::thread::JoinHandle<()>> {
    let c = Config::read(files)?;
    let _ = fs::remove_file(files.config());
    let _ = system::start_with_system(None);
    Some(std::thread::spawn(move || {
        let _ = Server::new(c.url, c.token).bye();
    }))
}

fn link(files: &Files, code: &str) -> Result<(), String> {
    println!("Cobalt Link sends this PC's macro log to Cobalt.");
    println!("Private server links, tokens and IP addresses are removed first.");
    let found = follow::discover(&system::likely());
    if let Some(f) = &found {
        println!("\nFound the macro's logs in {}", f.display());
    }
    let logs = loop {
        let typed = ask(match found {
            Some(_) => "Press Enter to use that folder, or paste another one: ",
            None => "\nPaste the folder the macro saves its logs in: ",
        });
        if typed.is_empty() {
            break found.clone().ok_or("Cobalt Link needs to know where the logs are")?;
        }
        let mut p = PathBuf::from(typed);
        if p.is_file() {
            p.pop();
        }
        match follow::logs(&p) {
            Err(e) => println!("Can't open that folder: {e}"),
            Ok(l) if l.is_empty() && !ask("There are no macro logs in there yet. Use it anyway? [y/N] ").eq_ignore_ascii_case("y") => {}
            Ok(_) => break p,
        }
    };
    let auto = cfg!(windows) && !ask("Start it with Windows? [Y/n] ").eq_ignore_ascii_case("n");
    let who = pair(files, code, logs, auto)?;
    stop(files);
    let exe = install(files).map_err(|e| format!("Linked, but couldn't copy itself to {}: {e}", files.dir.display()))?;
    system::in_background(&exe, "run").map_err(|e| format!("Linked, but it didn't start: {e}"))?;
    println!("\nLinked to {who}. It's running in the background now, so you can close this window.");
    Ok(())
}

const HELP: &str = "cobalt-link            Open the window
cobalt-link link CODE  Link this PC to a Cobalt
cobalt-link status     Show how it's doing
cobalt-link unlink     Stop, and don't start with Windows
cobalt-link run        Run in the tray, without opening the window";

fn main() {
    let files = Files::new();
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.first().map(String::as_str) {
        Some("run") if Config::read(&files).is_none() => return,
        Some(how @ ("run" | "show")) => return run(files, how == "show"),
        #[cfg(windows)]
        None => {
            if let Err(e) = open(files) {
                app::alert(&format!("Cobalt Link couldn't set itself up: {e}"));
            }
            return;
        }
        _ => {}
    }
    let own_window = system::console();
    let failed = match (args.first().map(String::as_str), args.get(1)) {
        (Some("link"), Some(code)) => link(&files, code).err(),
        (Some("status"), _) => {
            status(&files);
            None
        }
        (Some("unlink"), _) => {
            if let Some(told) = unlink(&files) {
                let _ = told.join();
            }
            stop(&files);
            println!("Stopped and unlinked.");
            None
        }
        _ => {
            println!("{HELP}");
            None
        }
    };
    if let Some(e) = &failed {
        println!("\n{e}");
    }
    if own_window {
        ask("\nPress Enter to close this window.");
    }
    if failed.is_some() {
        std::process::exit(1);
    }
}
