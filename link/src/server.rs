//! Talks to Cobalt. Every connection goes out from this PC; nothing listens here.
use flate2::{Compression, write::GzEncoder};
use std::{io::Write, time::Duration};
use ureq::{
    Agent, Body,
    http::Response,
    tls::{RootCerts, TlsConfig, TlsProvider},
};

pub enum Problem {
    /// Cobalt doesn't know this PC any more. Trying again won't help.
    Unlinked,
    /// Cobalt stopped at another place in the log than we thought. Ask it where.
    OutOfStep,
    /// Offline, busy or full. Worth trying again later.
    Later(String),
}

pub struct Server {
    agent: Agent,
    url: String,
    token: String,
}

fn agent() -> Agent {
    Agent::config_builder()
        .tls_config(TlsConfig::builder().provider(TlsProvider::NativeTls).root_certs(RootCerts::PlatformVerifier).build())
        .timeout_global(Some(Duration::from_secs(60)))
        .timeout_connect(Some(Duration::from_secs(10)))
        .http_status_as_error(false)
        .max_redirects(0) // a redirect could carry the token somewhere else
        .user_agent(concat!("cobalt-link/", env!("CARGO_PKG_VERSION")))
        .build()
        .new_agent()
}

fn cursor(r: &Response<Body>) -> String {
    r.headers().get("x-cursor").and_then(|v| v.to_str().ok()).unwrap_or_default().to_owned()
}

fn query(name: &str) -> String {
    name.bytes()
        .map(|b| if b.is_ascii_alphanumeric() || b"-._".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") })
        .collect()
}

/// Plain http is fine on this PC and inside a tailnet, which encrypts it already. Nowhere else.
pub fn safe(url: &str) -> bool {
    let Some(rest) = url.strip_prefix("http://") else { return url.starts_with("https://") };
    let host = rest.split('/').next().unwrap_or("").to_ascii_lowercase();
    if let Some(v6) = host.strip_prefix('[') {
        return v6.starts_with("fd7a:115c:a1e0:");
    }
    let host = host.split(':').next().unwrap_or("");
    let parts: Vec<Option<u8>> = host.split('.').map(|p| p.parse().ok()).collect();
    let tailnet_ip = matches!(parts[..], [Some(100), Some(64..=127), Some(_), Some(_)]);
    // A name without dots is a Tailscale short name; public websites always have one.
    let short = !host.is_empty() && host.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-');
    host == "127.0.0.1" || tailnet_ip || short || host.ends_with(".ts.net")
}

/// Trade a link code for this PC's own token. Returns the token and whose Cobalt it is.
pub fn pair(url: &str, code: &str, pc: &str) -> Result<(String, String), String> {
    let mut r = agent()
        .post(format!("{url}/link/pair"))
        .send(format!("{code}\n{pc}"))
        .map_err(|e| format!("Couldn't reach {url}: {e}"))?;
    let status = r.status().as_u16();
    let text = r.body_mut().read_to_string().unwrap_or_default();
    match (status, text.split_once('\n')) {
        (200, Some((token, who))) if token.len() >= 20 => Ok((token.to_owned(), who.trim().to_owned())),
        (404 | 429, None) if !text.is_empty() && text.len() < 200 => Err(text),
        _ => Err(format!("{url} answered {status}, so it may not be a Cobalt address")),
    }
}

impl Server {
    pub fn new(url: String, token: String) -> Self {
        Server { agent: agent(), url, token }
    }

    fn post(&self, path: &str, headers: &[(&str, &str)], body: &[u8]) -> Result<Response<Body>, Problem> {
        let mut req = self.agent.post(format!("{}{path}", self.url)).header("authorization", format!("Bearer {}", self.token));
        for (k, v) in headers {
            req = req.header(*k, *v);
        }
        let mut r = req.send(body).map_err(|e| Problem::Later(format!("Can't reach Cobalt: {e}")))?;
        match r.status().as_u16() {
            200..=299 => Ok(r),
            401 => Err(Problem::Unlinked),
            409 => Err(Problem::OutOfStep),
            507 => Err(Problem::Later("Your storage on Cobalt is full".into())),
            s => {
                let _ = r.body_mut().read_to_string();
                Err(Problem::Later(format!("Cobalt answered {s}")))
            }
        }
    }

    pub fn hello(&self) -> Result<(), Problem> {
        self.post("/link/hello", &[], b"").map(|_| ())
    }

    /// Take this PC off the list in Cobalt.
    pub fn bye(&self) -> Result<(), Problem> {
        self.post("/link/bye", &[], b"").map(|_| ())
    }

    /// The last lines Cobalt has of this log, and the cursor to send with whatever follows them.
    pub fn place(&self, log: &str) -> Result<(Vec<u8>, String), Problem> {
        let mut r = self.post(&format!("/link/place?log={}", query(log)), &[], b"")?;
        let cursor = cursor(&r);
        let tail = r.body_mut().read_to_vec().map_err(|e| Problem::Later(e.to_string()))?;
        Ok((tail, cursor))
    }

    pub fn lines(&self, log: &str, at: &str, modified_ms: u128, utc_offset: i32, lines: &[u8]) -> Result<String, Problem> {
        let mut gz = GzEncoder::new(Vec::with_capacity(lines.len() / 8), Compression::new(6));
        let packed = gz.write_all(lines).and_then(|_| gz.finish()).map_err(|e| Problem::Later(e.to_string()))?;
        let headers = [("x-cursor", at), ("x-modified", &modified_ms.to_string()), ("x-utc-offset", &utc_offset.to_string())];
        let r = self.post(&format!("/link/lines?log={}", query(log)), &headers, &packed)?;
        Ok(cursor(&r))
    }
}

#[cfg(test)]
mod tests {
    use super::safe;

    #[test]
    fn plain_http_only_where_it_is_private() {
        for u in [
            "https://cobalt.example.com", "http://localhost:4747", "http://my-pc:4747", "http://pc.tail1.ts.net:4747",
            "http://100.101.102.103:4747", "http://[fd7a:115c:a1e0::1]:4747",
        ] {
            assert!(safe(u), "{u}");
        }
        for u in ["http://cobalt.example.com", "http://100.1.2.3", "http://8.8.8.8:80", "ftp://pc", "http://", "http://ts.net.evil.com", "http://[::1]"] {
            assert!(!safe(u), "{u}");
        }
    }
}
