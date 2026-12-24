//! Follows the macro's logs and sends what is new.
use crate::{
    redact::Redactor,
    server::{Problem, Server},
};
use std::{
    collections::HashMap,
    fs::{self, File},
    io::{self, BufRead, BufReader, Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

const PIECE: usize = 1 << 20;
const TAIL: usize = 1024;

/// One log: its name, size, and when it last changed, in milliseconds.
pub type Log = (String, u64, u128);

/// The macro names its logs like 2026-12-22-21-0424-14136.log.
pub fn is_log(name: &str) -> bool {
    let b = name.as_bytes();
    b.len() > 15
        && b.is_ascii()
        && name.to_ascii_lowercase().ends_with(".log")
        && b[..11].iter().enumerate().all(|(i, c)| if [4, 7, 10].contains(&i) { *c == b'-' } else { c.is_ascii_digit() })
}

/// The logs in a folder, oldest first.
pub fn logs(dir: &Path) -> io::Result<Vec<Log>> {
    let mut out = Vec::new();
    for e in fs::read_dir(dir)? {
        let e = e?;
        let Ok(name) = e.file_name().into_string() else { continue };
        if !is_log(&name) {
            continue;
        }
        // Ask for the file itself: Windows only refreshes a folder's listing when a log is closed.
        let Ok(m) = fs::metadata(e.path()) else { continue };
        if m.is_file() {
            let t = m.modified().unwrap_or(UNIX_EPOCH).duration_since(SystemTime::UNIX_EPOCH).map_or(0, |d| d.as_millis());
            out.push((name, m.len(), t));
        }
    }
    out.sort();
    Ok(out)
}

struct Place {
    pos: u64,
    /// The last bytes read, as they are in the file.
    tail: Vec<u8>,
    cursor: String,
}

pub struct Follower {
    pub dir: PathBuf,
    hide: Redactor,
    places: HashMap<String, Place>,
    seen: HashMap<String, (u64, u128)>,
}

impl Follower {
    /// `done` holds old logs that were sent in full before, so a restart doesn't read them again.
    pub fn new(dir: PathBuf, done: HashMap<String, (u64, u128)>) -> Self {
        Follower { dir, hide: Redactor::new(), places: HashMap::new(), seen: done }
    }

    /// Finished logs: everything was sent, and a newer log exists.
    pub fn done<'a>(&'a self, all: &'a [Log]) -> impl Iterator<Item = &'a Log> {
        all.iter().take(all.len().saturating_sub(1)).filter(|(n, s, t)| self.seen.get(n) == Some(&(*s, *t)))
    }

    /// Send what is new in every log. Returns how many bytes of log that was.
    pub fn sync(&mut self, server: &Server, all: &[Log], utc_offset: i32) -> Result<u64, Problem> {
        let mut sent = 0;
        for (i, (name, size, time)) in all.iter().enumerate() {
            if self.seen.get(name) == Some(&(*size, *time)) {
                continue;
            }
            let mut tries = 0;
            // A failure drops the place we had: the lines may or may not have arrived, so ask again.
            sent += loop {
                match self.one(server, name, *time, utc_offset) {
                    Err(Problem::OutOfStep) if tries < 3 => tries += 1,
                    Err(Problem::OutOfStep) => return Err(Problem::Later("Cobalt keeps losing its place in the log".into())),
                    other => break other?,
                }
            };
            self.seen.insert(name.clone(), (*size, *time));
            if i + 1 < all.len() {
                self.places.remove(name);
            }
        }
        Ok(sent)
    }

    fn one(&mut self, server: &Server, name: &str, time: u128, utc_offset: i32) -> Result<u64, Problem> {
        let unreadable = |e: io::Error| Problem::Later(format!("Can't read {name}: {e}"));
        let mut f = File::open(self.dir.join(name)).map_err(unreadable)?;
        let mut at = None;
        if let Some(p) = self.places.remove(name) {
            at = resume(&mut f, p.pos, &p.tail).map_err(unreadable)?.map(|pos| Place { pos, ..p });
        }
        let mut at = match at {
            Some(p) => p,
            None => {
                let (tail, cursor) = server.place(name)?;
                let pos = if tail.is_empty() { 0 } else { find(&self.hide, &mut f, &tail).map_err(unreadable)? };
                Place { pos, tail: Vec::new(), cursor }
            }
        };
        let (mut sent, mut buf) = (0, Vec::new());
        loop {
            f.seek(SeekFrom::Start(at.pos)).map_err(unreadable)?;
            buf.clear();
            (&mut f).take(PIECE as u64).read_to_end(&mut buf).map_err(unreadable)?;
            // The unfinished last line waits for next time.
            let end = buf.iter().rposition(|b| *b == b'\n').map_or(0, |i| i + 1);
            if end == 0 {
                break;
            }
            at.cursor = server.lines(name, &at.cursor, time, utc_offset, &self.hide.lines(&buf[..end]))?;
            at.pos += end as u64;
            sent += end as u64;
            at.tail.extend_from_slice(&buf[end.saturating_sub(TAIL)..end]);
            let extra = at.tail.len().saturating_sub(TAIL);
            at.tail.drain(..extra);
            if buf.len() < PIECE {
                break;
            }
        }
        self.places.insert(name.to_owned(), at);
        Ok(sent)
    }
}

/// Where Cobalt's last lines end in this file, or 0 when they aren't in it. Cobalt has them with
/// the private parts hidden, so hide those here too before comparing.
fn find(hide: &Redactor, f: &mut (impl Read + Seek), tail: &[u8]) -> io::Result<u64> {
    f.seek(SeekFrom::Start(0))?;
    let mut r = BufReader::with_capacity(1 << 16, f);
    let (mut line, mut recent, mut pos, mut found) = (Vec::new(), Vec::<u8>::new(), 0, 0);
    loop {
        line.clear();
        let n = r.read_until(b'\n', &mut line)?;
        if line.last() != Some(&b'\n') {
            return Ok(found);
        }
        pos += n as u64;
        recent.extend_from_slice(hide.line(&String::from_utf8_lossy(&line)).as_bytes());
        if recent.ends_with(tail) {
            found = pos;
        }
        if recent.len() > tail.len() + (1 << 16) {
            recent.drain(..recent.len() - tail.len());
        }
    }
}

/// The macro keeps its log under 20 MB by dropping the oldest lines, so everything in it moves.
/// Look for the last bytes we read where they were, then near the end, then anywhere.
fn resume(f: &mut (impl Read + Seek), pos: u64, tail: &[u8]) -> io::Result<Option<u64>> {
    if tail.is_empty() {
        return Ok(None);
    }
    let size = f.seek(SeekFrom::End(0))?;
    let n = tail.len() as u64;
    if pos >= n && pos <= size {
        let mut was = vec![0; tail.len()];
        f.seek(SeekFrom::Start(pos - n))?;
        f.read_exact(&mut was)?;
        if was == tail {
            return Ok(Some(pos));
        }
    }
    let mut buf = Vec::new();
    for start in [size.saturating_sub(PIECE as u64), 0] {
        buf.clear();
        f.seek(SeekFrom::Start(start))?;
        f.read_to_end(&mut buf)?;
        if let Some(i) = buf.windows(tail.len()).rposition(|w| w == tail) {
            return Ok(Some(start + i as u64 + n));
        }
    }
    Ok(None)
}

/// Does this look like Revolution's log, and not another program's with a similar name?
fn is_macro_log(path: &Path) -> bool {
    const END: u64 = 1 << 18;
    let Ok(mut f) = File::open(path) else { return false };
    let size = f.metadata().map_or(0, |m| m.len());
    let mut buf = Vec::new();
    if f.seek(SeekFrom::Start(size.saturating_sub(END))).is_err() || f.take(END).read_to_end(&mut buf).is_err() {
        return false;
    }
    let s = String::from_utf8_lossy(&buf);
    ["Detected Honey", "[Ability] INFO", "[Buff] DEBUG", "Starting Macro", "Travelling To: "].iter().any(|w| s.contains(w))
}

/// The folder with the newest macro log among the places it is likely to be.
pub fn discover(roots: &[PathBuf]) -> Option<PathBuf> {
    fn walk(dir: &Path, depth: u32, best: &mut Option<(u128, PathBuf)>) {
        if let Some((name, _, t)) = logs(dir).unwrap_or_default().into_iter().max_by_key(|l| l.2)
            && best.as_ref().is_none_or(|b| t > b.0)
            && is_macro_log(&dir.join(name))
        {
            *best = Some((t, dir.to_owned()));
        }
        if depth == 0 {
            return;
        }
        for e in fs::read_dir(dir).into_iter().flatten().flatten() {
            let skip = matches!(e.file_name().to_str(), Some("WebView2" | "EBWebView" | "node_modules" | ".git"));
            if !skip && e.file_type().is_ok_and(|t| t.is_dir()) {
                walk(&e.path(), depth - 1, best);
            }
        }
    }
    // The macro's own folders win over a copy somebody saved in Downloads.
    let (own, other): (Vec<_>, Vec<_>) = roots.iter().partition(|r| r.ends_with("RevolutionMacro"));
    [(own, 5), (other, 2)].into_iter().find_map(|(set, depth)| {
        let mut best = None;
        for r in set {
            walk(r, depth, &mut best);
        }
        best.map(|b| b.1)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    fn log(from: usize, to: usize) -> Vec<u8> {
        (from..to).flat_map(|i| format!("[01:02:03] INFO: line {i} from 10.0.0.{} linkCode=abc{i}\r\n", i % 200).into_bytes()).collect()
    }

    #[test]
    fn names() {
        assert!(is_log("2026-12-22-21-0424-14136.log"));
        for n in ["notes.log", "2026-12-22-21-0424-14136.txt", "2026-1-222-21-0424.log"] {
            assert!(!is_log(n), "{n}");
        }
    }

    #[test]
    fn finds_what_the_server_has_in_the_raw_file() {
        let (hide, raw) = (Redactor::new(), log(0, 5000));
        let sent = hide.lines(&log(0, 3000));
        let pos = find(&hide, &mut Cursor::new(&raw), &sent[sent.len() - 900..]).unwrap();
        assert!(raw[pos as usize..] == log(3000, 5000));
        assert_eq!(find(&hide, &mut Cursor::new(&raw), b"not in there\n").unwrap(), 0);
    }

    #[test]
    fn keeps_its_place_when_old_lines_are_dropped() {
        let old = log(0, 3000);
        let tail = &old[old.len() - TAIL..];
        for from in [0, 1, 2500] {
            let now = log(from, 3100);
            let pos = resume(&mut Cursor::new(&now), old.len() as u64, tail).unwrap().unwrap();
            assert!(now[pos as usize..] == log(3000, 3100));
        }
        assert_eq!(resume(&mut Cursor::new(log(4000, 4100)), old.len() as u64, tail).unwrap(), None);
    }
}
