//! Hides anything in a log line that would let someone else in. Cobalt's server applies the
//! same rules (src/parser/redact.ts), and test/redact.json checks that both agree.
use regex_lite::Regex;

pub struct Redactor {
    /// A rule only runs when the lowercased line contains one of its words, which most never do.
    rules: Vec<(&'static [&'static str], Regex, &'static str)>,
    ip: Regex,
}

impl Redactor {
    pub fn new() -> Self {
        let rule = |words: &'static [&'static str], pattern: &str, with: &'static str| (words, Regex::new(pattern).expect("valid pattern"), with);
        Redactor {
            rules: vec![
                rule(&["/webhooks/"], r"(?i)https?://\S*/webhooks/\S+", "[webhook hidden]"),
                rule(&["code="], r"(?i)(linkCode=|privateServerLinkCode=|code=)[\w-]+", "${1}[hidden]"),
                rule(&["roblox.com/share?"], r"(?i)roblox\.com/share\?\S+", "roblox.com/share?[hidden]"),
                rule(&["eyj"], r"\beyJ[\w-]+\.[\w.-]+", "[token hidden]"),
                rule(
                    &["token", "secret", "authorization", "password", "cookie", "api"],
                    r#"(?i)\b(token|secret|authorization|password|cookie|api[_-]?key)(["']?\s*[:=]\s*["']?)(?:Bearer\s+|Bot\s+)?[^\s"',}]+"#,
                    "${1}${2}[hidden]",
                ),
                rule(&["/channels/"], r"(?i)discord\.com/api/v\d+/channels/\S+", "discord.com/[channel hidden]"),
                rule(&["c:\\"], r#"(?i)C:\\+Users\\+[^\\\s"]+"#, "%USERPROFILE%"),
            ],
            ip: Regex::new(r"\b\d{1,3}(?:\.\d{1,3}){3}(:\d+)?\b").expect("valid pattern"),
        }
    }

    pub fn line(&self, line: &str) -> String {
        let low = line.to_ascii_lowercase();
        let mut s = line.to_owned();
        for (words, re, with) in &self.rules {
            if words.iter().any(|w| low.contains(w)) {
                s = re.replace_all(&s, *with).into_owned();
            }
        }
        // An address needs three dots.
        if s.bytes().filter(|b| *b == b'.').count() >= 3 {
            s = self.ip.replace_all(&s, "[ip]").into_owned();
        }
        s
    }

    /// Whole lines in, whole lines out.
    pub fn lines(&self, raw: &[u8]) -> Vec<u8> {
        let mut out = Vec::with_capacity(raw.len());
        for line in raw.split_inclusive(|b| *b == b'\n') {
            out.extend_from_slice(self.line(&String::from_utf8_lossy(line)).as_bytes());
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Reads the shared cases without a JSON library: a list of pairs of strings.
    fn cases() -> Vec<String> {
        let text = include_str!("../../test/redact.json");
        let (mut out, mut chars) = (Vec::new(), text.chars());
        while let Some(c) = chars.next() {
            if c != '"' { continue }
            let mut s = String::new();
            loop {
                match chars.next().unwrap() {
                    '"' => break,
                    '\\' => s.push(chars.next().unwrap()),
                    c => s.push(c),
                }
            }
            out.push(s);
        }
        out
    }

    #[test]
    fn agrees_with_the_server() {
        let (r, all) = (Redactor::new(), cases());
        assert!(all.len() >= 20 && all.len() % 2 == 0);
        for pair in all.chunks(2) { assert_eq!(r.line(&pair[0]), pair[1]); }
    }
}
