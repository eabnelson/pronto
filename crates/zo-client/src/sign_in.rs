//! Signing the Mac app in through the browser (RFC 8252, loopback redirect with PKCE).
//!
//! [`SignIn::start`] listens on a free port on 127.0.0.1 and gives the address to open in the
//! browser: the web app's `/api/auth/native`, which runs the usual Zo approval. Zo sends the
//! browser back to the web app, which sends it on to this listener with a short-lived code.
//! [`SignIn::finish`] waits for that, then trades the code and the PKCE verifier (which never
//! left this process) for the app's token.

use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;
use std::time::{Duration, Instant};

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use sha2::{Digest, Sha256};

use crate::{Reply, Request, Server};

pub struct SignIn {
    listener: TcpListener,
    state: String,
    verifier: String,
    /// What to open in the browser.
    pub url: String,
}

/// Cross-device or iOS URL-scheme sign-in (PKCE, no localhost port needed).
#[derive(Clone)]
pub struct RemoteSignIn {
    state: String,
    verifier: String,
    /// What to open in Safari or on another laptop/phone.
    pub url: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum AuthCallback {
    Code { state: String, code: String },
    Error { state: String, error: String },
}

impl RemoteSignIn {
    pub fn start(origin: &str) -> Result<RemoteSignIn, String> {
        let (state, verifier) = (random()?, random()?);
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
        let url = format!("{origin}/api/auth/native?mode=copy&state={state}&challenge={challenge}");
        Ok(RemoteSignIn {
            state,
            verifier,
            url,
        })
    }

    pub fn start_ios(origin: &str) -> Result<RemoteSignIn, String> {
        let (state, verifier) = (random()?, random()?);
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
        let url = format!("{origin}/api/auth/native?mode=ios&state={state}&challenge={challenge}");
        Ok(RemoteSignIn {
            state,
            verifier,
            url,
        })
    }

    pub fn state(&self) -> &str {
        &self.state
    }

    /// Trades a pasted or callback approval code and this session's PKCE verifier for the app's token.
    pub fn redeem(&self, origin: &str, code: &str) -> Result<String, String> {
        let trimmed = code.trim();
        if trimmed.is_empty() {
            return Err("Paste the approval code from your browser.".into());
        }
        redeem_code(origin, trimmed, &self.verifier)
    }
}

/// Parses `pronto://auth/callback?code=...&state=...` (or `error=...`) returned by iOS Safari.
pub fn parse_auth_callback(raw_url: &str) -> Option<AuthCallback> {
    let trimmed = raw_url.trim();
    let rest = trimmed
        .strip_prefix("pronto://auth/callback?")
        .or_else(|| trimmed.strip_prefix("zofeed://auth/callback?"))?;
    let params = parse_query(rest);
    let get = |k: &str| params.iter().find(|(n, _)| n == k).map(|(_, v)| v.clone());
    let state = get("state").unwrap_or_default();
    if let Some(error) = get("error").filter(|s| !s.is_empty()) {
        return Some(AuthCallback::Error { state, error });
    }
    let code = get("code").filter(|s| !s.is_empty())?;
    Some(AuthCallback::Code { state, code })
}

fn redeem_code(origin: &str, code: &str, verifier: &str) -> Result<String, String> {
    let body = serde_json::json!({ "code": code, "verifier": verifier }).to_string();
    let (tx, rx) = std::sync::mpsc::channel();
    crate::send(
        &Server {
            origin: origin.to_owned(),
            token: None,
        },
        Request {
            method: "POST",
            path: "/api/auth/native/token".into(),
            body: Some(body),
        },
        move |reply| {
            tx.send(reply).ok();
        },
    );
    let reply: Reply = rx.recv().map_err(|e| e.to_string())??;
    let answer: serde_json::Value =
        serde_json::from_str(&reply.body).map_err(|_| format!("HTTP {}", reply.status))?;
    answer["token"].as_str().map(str::to_owned).ok_or_else(|| {
        answer["message"]
            .as_str()
            .map(str::to_owned)
            .unwrap_or_else(|| "That approval code didn’t work or expired. Try again.".into())
    })
}

/// How long the browser has to come back before the app stops waiting.
pub const WAIT: Duration = Duration::from_secs(10 * 60);

fn random() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

impl SignIn {
    pub fn start(origin: &str) -> Result<SignIn, String> {
        let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();
        let (state, verifier) = (random()?, random()?);
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
        let url =
            format!("{origin}/api/auth/native?port={port}&state={state}&challenge={challenge}");
        Ok(SignIn {
            listener,
            state,
            verifier,
            url,
        })
    }

    /// Blocks until the browser comes back (or [`WAIT`] passes), then returns the app's token.
    pub fn finish(self, origin: &str) -> Result<String, String> {
        let code = self.wait()?;
        redeem_code(origin, &code, &self.verifier)
    }

    fn wait(&self) -> Result<String, String> {
        let until = Instant::now() + WAIT;
        self.listener
            .set_nonblocking(true)
            .map_err(|e| e.to_string())?;
        loop {
            if Instant::now() > until {
                return Err("The sign-in took too long. Try again.".into());
            }
            let mut stream = match self.listener.accept() {
                Ok((stream, _)) => stream,
                Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    std::thread::sleep(Duration::from_millis(100));
                    continue;
                }
                Err(e) => return Err(e.to_string()),
            };
            stream.set_nonblocking(false).ok();
            stream.set_read_timeout(Some(Duration::from_secs(5))).ok();
            let mut line = String::new();
            BufReader::new(&stream).read_line(&mut line).ok();
            // "GET /callback?code=…&state=… HTTP/1.1"
            let target = line.split_whitespace().nth(1).unwrap_or_default();
            let Some(query) = target.strip_prefix("/callback?") else {
                respond(&mut stream, 404, "Not found.");
                continue;
            };
            let params = parse_query(query);
            let get = |k: &str| params.iter().find(|(n, _)| n == k).map(|(_, v)| v.as_str());
            if get("state") != Some(self.state.as_str()) {
                respond(&mut stream, 400, "This sign-in wasn't started by this app.");
                continue;
            }
            if let Some(problem) = get("error") {
                respond(
                    &mut stream,
                    200,
                    "The sign-in didn't finish. You can close this tab.",
                );
                return Err(match problem {
                    "cancelled" => "The sign-in was cancelled.".into(),
                    "no_workspace" => "That sign-in has no workspace Pronto can use.".into(),
                    _ => "The sign-in didn't finish. Try again.".into(),
                });
            }
            let Some(code) = get("code") else {
                respond(&mut stream, 400, "The sign-in came back without a code.");
                continue;
            };
            respond(
                &mut stream,
                200,
                "You're signed in to Pronto. You can close this tab.",
            );
            return Ok(code.to_owned());
        }
    }
}

fn respond(stream: &mut std::net::TcpStream, status: u16, message: &str) {
    let page = format!(
        "<!doctype html><meta charset=utf-8><title>Pronto</title>\
         <body style=\"font:17px system-ui;display:grid;place-items:center;height:90vh\"><p>{message}</p>"
    );
    let reason = if status == 200 { "OK" } else { "Error" };
    let _ = write!(
        stream,
        "HTTP/1.1 {status} {reason}\r\ncontent-type: text/html; charset=utf-8\r\ncontent-length: {}\r\n\
         cache-control: no-store\r\nconnection: close\r\n\r\n{page}",
        page.len()
    );
}

fn parse_query(query: &str) -> Vec<(String, String)> {
    query
        .split('&')
        .filter_map(|pair| {
            let (k, v) = pair.split_once('=')?;
            Some((decode(k), decode(v)))
        })
        .collect()
}

/// Percent-decoding for the few characters a code or state can hold.
fn decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'%' if i + 2 < bytes.len() => match u8::from_str_radix(&s[i + 1..i + 3], 16) {
                Ok(b) => {
                    out.push(b);
                    i += 3;
                }
                Err(_) => {
                    out.push(b'%');
                    i += 1;
                }
            },
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            b => {
                out.push(b);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_callback_query() {
        let q = parse_query("code=abc.d-e_f&state=xyz%3D&error=");
        assert_eq!(q[0], ("code".into(), "abc.d-e_f".into()));
        assert_eq!(q[1], ("state".into(), "xyz=".into()));
        assert_eq!(decode("100%"), "100%");
    }

    #[test]
    fn parses_ios_auth_callback_urls() {
        assert_eq!(
            parse_auth_callback("pronto://auth/callback?code=abc.123&state=st_1"),
            Some(AuthCallback::Code {
                state: "st_1".into(),
                code: "abc.123".into(),
            })
        );
        assert_eq!(
            parse_auth_callback("pronto://auth/callback?error=cancelled&state=st_2"),
            Some(AuthCallback::Error {
                state: "st_2".into(),
                error: "cancelled".into(),
            })
        );
        assert_eq!(parse_auth_callback("pronto://post/123"), None);
    }

    #[test]
    fn hands_the_listener_a_code() {
        let sign_in = SignIn::start("https://feed.example.test").unwrap();
        assert!(
            sign_in
                .url
                .starts_with("https://feed.example.test/api/auth/native?port=")
        );
        let port = sign_in.listener.local_addr().unwrap().port();
        let state = sign_in.state.clone();
        let browser = std::thread::spawn(move || {
            let mut s = std::net::TcpStream::connect(("127.0.0.1", port)).unwrap();
            write!(
                s,
                "GET /callback?code=made-up-code&state={state} HTTP/1.1\r\n\r\n"
            )
            .unwrap();
            let mut answer = String::new();
            std::io::Read::read_to_string(&mut s, &mut answer).unwrap();
            answer
        });
        assert_eq!(sign_in.wait().unwrap(), "made-up-code");
        assert!(browser.join().unwrap().contains("You're signed in"));
    }
}
