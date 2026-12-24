//! Cobalt Link: runs on the PC with the macro and sends its log to Cobalt.
#![windows_subsystem = "windows"]
mod follow;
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
    thread::sleep,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

/// How often to look at the log, and how often to say hello when there is nothing to send.
const LOOK: Duration = Duration::from_secs(2);
const HELLO: Duration = Duration::from_secs(300);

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

/// The background part. It keeps going until this PC is unlinked.
fn run(files: &Files) {
    let Ok(_lock) = system::lock(&files.lock()) else { return }; // already running
    system::step_aside();
    let mut said = (String::new(), 0);
    let mut say = |text: &str| {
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
                Ok(empty) => {
                    say(if empty { "Connected. No macro logs in the folder yet." } else { "Connected and up to date." });
                    wait = LOOK;
                }
                Err(Problem::Unlinked) => {
                    say("This PC was unlinked in Cobalt.");
                    let _ = fs::remove_file(files.config());
                    let _ = system::start_with_system(None);
                    return;
                }
                Err(Problem::OutOfStep) => {}
                Err(Problem::Later(why)) => {
                    say(&why);
                    wait = (wait * 2).min(Duration::from_secs(60));
                }
            }
            sleep(wait);
        }
    }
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
fn install(files: &Files) -> io::Result<PathBuf> {
    let (here, home) = (std::env::current_exe()?, files.dir.join(system::EXE));
    if here != home {
        fs::copy(&here, &home)?;
    }
    Ok(home)
}

/// Stop the background copy by taking its settings away, which it checks after every wait.
fn stop(files: &Files) {
    let _ = fs::remove_file(files.config());
    for _ in 0..140 {
        if !running(files) {
            return;
        }
        sleep(Duration::from_millis(500));
    }
}

fn link(files: &Files, given: Option<String>) -> Result<(), String> {
    println!("Cobalt Link sends this PC's macro log to Cobalt.");
    println!("Private server links, tokens and IP addresses are removed first.\n");
    let code = given.unwrap_or_else(|| {
        println!("In Cobalt, choose Connect macro, then Get a link code.");
        ask("Paste the code here: ")
    });
    let (url, code) = code.split_once('#').ok_or("That isn't a link code. It looks like https://cobalt.example/#ABCD-EFGH")?;
    let url = url.trim_end_matches('/');
    if !server::safe(url) {
        return Err(format!("{url} isn't a secure address. It has to start with https://"));
    }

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

    let (token, who) = server::pair(url, code, &system::pc_name())?;
    let unsaved = |e: io::Error| format!("Linked, but couldn't save it on this PC: {e}");
    fs::create_dir_all(&files.dir).map_err(unsaved)?;
    if running(files) {
        println!("Restarting the copy that is already running...");
        stop(files);
    }
    let _ = fs::remove_file(files.done());
    let _ = fs::remove_file(files.status());
    let exe = install(files).map_err(unsaved)?;
    Config { url: url.to_owned(), token, who: who.clone(), logs }.write(files).map_err(unsaved)?;
    system::start_with_system(auto.then_some(exe.as_path())).map_err(|e| format!("Linked, but it can't start with Windows: {e}"))?;
    system::in_background(&exe).map_err(|e| format!("Linked, but it didn't start: {e}"))?;
    println!("\nLinked to {who}. It's running in the background now, so you can close this window.");
    Ok(())
}

const HELP: &str = "cobalt-link            Link this PC, or show how it's doing
cobalt-link link CODE  Link this PC to a Cobalt
cobalt-link status     Show how it's doing
cobalt-link unlink     Stop, and don't start with Windows
cobalt-link run        Run in this process, without a window";

fn main() {
    let files = Files::new();
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().is_some_and(|a| a == "run") {
        return run(&files);
    }
    let own_window = system::console();
    let failed = match args.first().map(String::as_str) {
        Some("link") => link(&files, args.get(1).cloned()).err(),
        Some("status") => {
            status(&files);
            None
        }
        Some("unlink") => {
            stop(&files);
            println!("Stopped. You can also remove this PC from the list in Cobalt.");
            system::start_with_system(None).err().map(|e| format!("It may still start with Windows: {e}"))
        }
        Some(_) => {
            println!("{HELP}");
            None
        }
        None if Config::read(&files).is_none() => link(&files, None).err(),
        None => {
            let started = if running(&files) { Ok(()) } else { install(&files).and_then(|exe| system::in_background(&exe)) };
            sleep(Duration::from_secs(1));
            status(&files);
            println!("\nTo link it to a different Cobalt, run: cobalt-link link CODE");
            started.err().map(|e| format!("Couldn't start: {e}"))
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
