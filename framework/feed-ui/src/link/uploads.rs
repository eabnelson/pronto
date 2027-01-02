//! A post's files, then the post itself, sent after the composer has closed.
//!
//! Each step starts the next one from the reply, not from the window: a phone stops drawing as
//! soon as it leaves the screen, and a Cloud switch replaces what the window shows. Neither
//! should strand a post halfway. The window only learns how far the work got.
use super::*;
use crate::composer::{MAX_ATTACHMENT_BYTES, PendingAttachment};
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, AtomicUsize, Ordering},
};

/// Files sent at the same time. More only makes them compete for a phone's connection.
const LANES: usize = 3;

pub(crate) struct Upload {
    workspace: String,
    space: String,
    text: String,
    widgets: Vec<WidgetDefinition>,
    files: Vec<File>,
    running: bool,
    /// Set when this upload is dropped, so signing out also stops the post.
    stopped: Arc<AtomicBool>,
}

struct File {
    name: String,
    mime: String,
    bytes: Arc<[u8]>,
    preview: Option<rune::Image>,
    /// The file's id once it is in the Cloud. A retry doesn't send it again.
    artifact: Option<String>,
}

impl Drop for Upload {
    fn drop(&mut self) {
        self.stopped.store(true, Ordering::Relaxed);
    }
}

impl Upload {
    pub(crate) fn uploaded(&self) -> usize {
        self.files.iter().filter(|f| f.artifact.is_some()).count()
    }
}

/// Puts the post on the timeline and starts sending its files.
pub(crate) fn create_post(
    s: &mut State,
    text: String,
    space: String,
    widgets: Vec<WidgetDefinition>,
    attachments: Vec<PendingAttachment>,
) -> Option<String> {
    let net = s.net.as_mut()?;
    let workspace = net.client.id()?.to_owned();
    let id =
        net.client
            .enqueue_uploading(text.clone(), space.clone(), attachments.len(), &widgets)?;
    show_preview(
        s,
        &id,
        text.clone(),
        Some(&space),
        None,
        widgets.clone(),
        &attachments,
    );
    let files = attachments
        .into_iter()
        .filter_map(|file| {
            let (mime, bytes) = file.source?;
            Some(File {
                name: file.name,
                mime,
                bytes: bytes.into(),
                preview: file.preview,
                artifact: None,
            })
        })
        .collect();
    let net = s.net.as_mut()?;
    net.uploads.insert(
        id.clone(),
        Upload {
            workspace,
            space,
            text,
            widgets,
            files,
            running: false,
            stopped: Arc::default(),
        },
    );
    crate::outbox::save(net);
    start(s, &id);
    Some(id)
}

/// Sends whatever hasn't reached the Cloud yet. A no-op while the upload is running.
pub(crate) fn start(s: &mut State, id: &str) {
    let supports_thumbhash = s
        .feed
        .as_ref()
        .is_some_and(|f| f.protocol.supports(feed_model::protocol::Feature::SealedPush));
    let Some(net) = &mut s.net else { return };
    let Some(job) = net.uploads.get_mut(id).filter(|job| !job.running) else {
        return;
    };
    if net.client.id() != Some(&job.workspace) || !net.client.begin_upload(id) {
        return;
    }
    job.running = true;
    let waiting: Vec<usize> = (0..job.files.len())
        .filter(|i| job.files[*i].artifact.is_none())
        .collect();
    let batch = Arc::new(Batch {
        id: id.to_owned(),
        workspace: job.workspace.clone(),
        space: job.space.clone(),
        text: job.text.clone(),
        widgets: job.widgets.clone(),
        supports_thumbhash,
        files: job
            .files
            .iter()
            .map(|f| {
                (
                    f.name.clone(),
                    f.mime.clone(),
                    f.bytes.clone(),
                    f.preview.clone(),
                )
            })
            .collect(),
        progress: Mutex::new(Progress {
            artifacts: job.files.iter().map(|f| f.artifact.clone()).collect(),
            left: waiting.len(),
            problem: None,
        }),
        next: AtomicUsize::new(0),
        waiting,
        server: Mutex::new(net.server.clone()),
        handle: net.handle.clone(),
        stopped: job.stopped.clone(),
        _work: crate::background::Work::start(),
    });
    if batch.waiting.is_empty() {
        batch.finish();
        return;
    }
    for _ in 0..LANES {
        batch.clone().next_file();
    }
}

/// After opening a Cloud: pick up the uploads that were started there earlier.
pub(crate) fn rejoin(s: &mut State) {
    let Some(net) = &mut s.net else { return };
    let Some(workspace) = net.client.id().map(str::to_owned) else {
        return;
    };
    let client = &mut net.client;
    net.uploads.retain(|id, job| {
        if job.workspace != workspace {
            return true;
        }
        if !client.submissions().iter().any(|item| item.id == *id) {
            return false;
        }
        if job.running {
            client.begin_upload(id);
        } else {
            client.fail_upload(id, "The files didn’t finish uploading.".into(), false);
        }
        true
    });
}

/// Nothing panics while holding these locks, so what they guard is always whole.
fn locked<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

struct Progress {
    artifacts: Vec<Option<String>>,
    left: usize,
    problem: Option<Problem>,
}

struct Batch {
    id: String,
    workspace: String,
    space: String,
    text: String,
    widgets: Vec<WidgetDefinition>,
    /// Older Zo Clouds reject `th:` ThumbHash placeholders with HTTP 400; gate on protocol capability.
    supports_thumbhash: bool,
    files: Vec<(String, String, Arc<[u8]>, Option<rune::Image>)>,
    waiting: Vec<usize>,
    next: AtomicUsize,
    progress: Mutex<Progress>,
    /// Shared so that a token renewed by one file is used by the next.
    server: Mutex<Server>,
    handle: AppHandle<State>,
    stopped: Arc<AtomicBool>,
    _work: crate::background::Work,
}

impl Batch {
    fn next_file(self: Arc<Self>) {
        if self.stopped.load(Ordering::Relaxed) {
            return;
        }
        let Some(&index) = self.waiting.get(self.next.fetch_add(1, Ordering::Relaxed)) else {
            return;
        };
        let (_, mime, bytes, _) = &self.files[index];
        if bytes.is_empty() {
            return self.landed(index, Err(Problem::Refused("That file is empty.".into())));
        }
        if bytes.len() > MAX_ATTACHMENT_BYTES {
            let why = "Choose files smaller than 50 MB.";
            return self.landed(index, Err(Problem::Refused(why.into())));
        }
        let request =
            feed_client::upload_prepare_request(&self.workspace, &self.space, bytes.len(), mime);
        self.clone().send(request, move |reply| {
            match reply.and_then(|reply| feed_client::parse_upload_prepare(&reply)) {
                Ok(prepared) => self.put(index, prepared.upload_url, prepared.upload_intent_id),
                Err(problem) => self.landed(index, Err(problem)),
            }
        });
    }

    fn put(self: Arc<Self>, index: usize, url: String, intent: String) {
        let server = self.server();
        let bytes = self.files[index].2.clone();
        feed_client::put_bytes(&server, &url, bytes, move |result| {
            match result {
                Ok(token) => self.renew(token),
                Err(why) => return self.landed(index, Err(put_problem(why))),
            }
            // Compute image dimensions and (when supported by this Cloud) ThumbHash off the UI
            // thread inside the background upload callback so submit never blocks main-thread rendering.
            let media = self.files[index]
                .3
                .as_ref()
                .filter(|p| p.is_ready())
                .and_then(|p| p.to_rgba())
                .map(|(width, height, rgba)| feed_client::UploadMediaMeta {
                    width,
                    height,
                    placeholder: self
                        .supports_thumbhash
                        .then(|| crate::thumbhash::encode_rgba(width, height, &rgba))
                        .flatten(),
                });
            let request = feed_client::upload_complete_request_with_media(
                &self.workspace,
                &self.space,
                &intent,
                &self.files[index].0,
                media.as_ref(),
            );
            self.clone().send(request, move |reply| {
                self.landed(
                    index,
                    reply.and_then(|reply| feed_client::parse_upload_complete(&reply)),
                );
            });
        });
    }

    fn landed(self: Arc<Self>, index: usize, result: Result<String, Problem>) {
        let left = {
            let mut progress = locked(&self.progress);
            match result {
                Ok(artifact) => {
                    progress.artifacts[index] = Some(artifact.clone());
                    self.update(move |s, id| {
                        if let Some(job) = s.net.as_mut().and_then(|n| n.uploads.get_mut(id)) {
                            job.files[index].artifact = Some(artifact);
                        }
                    });
                }
                // The first reason is the useful one; the rest usually repeat it.
                Err(problem) => {
                    progress.problem.get_or_insert(problem);
                }
            }
            progress.left -= 1;
            progress.left
        };
        if left == 0 {
            self.finish();
        } else {
            self.next_file();
        }
    }

    fn finish(self: Arc<Self>) {
        let (artifacts, problem) = {
            let mut progress = locked(&self.progress);
            let artifacts: Vec<String> = progress.artifacts.iter().flatten().cloned().collect();
            (artifacts, progress.problem.take())
        };
        if let Some(problem) = problem {
            return self.update(move |s, id| failed(s, id, problem));
        }
        if self.stopped.load(Ordering::Relaxed) {
            return;
        }
        let request = feed_client::create_post_request(
            &self.workspace,
            &self.id,
            &self.text,
            Some(&self.space),
            None,
            &artifacts,
            &self.widgets,
        );
        let server = self.server();
        feed_client::send(&server, request, move |reply| {
            self.update(move |s, id| posted(s, id, artifacts, reply));
        });
    }

    fn server(&self) -> Server {
        locked(&self.server).clone()
    }

    fn send(
        self: Arc<Self>,
        request: feed_client::Request,
        done: impl FnOnce(Result<Reply, Problem>) + Send + 'static,
    ) {
        feed_client::send(&self.server(), request, move |reply| {
            if let Ok(reply) = &reply {
                self.renew(reply.token.clone());
            }
            done(reply.map_err(Problem::Unreachable));
        });
    }

    fn renew(&self, token: Option<String>) {
        let Some(token) = token else { return };
        locked(&self.server).token = Some(token.clone());
        self.update(move |s, _| {
            if let Some(net) = &mut s.net {
                net.server.token = Some(token);
                save_token(net);
            }
        });
    }

    /// Nothing may touch the window's state once the upload is gone: whoever is signed in now
    /// may not be the person who posted.
    fn update(&self, apply: impl FnOnce(&mut State, &str) + Send + 'static) {
        let id = self.id.clone();
        let stopped = self.stopped.clone();
        self.handle.update_if(move |s, _| {
            if stopped.load(Ordering::Relaxed) {
                return false;
            }
            apply(s, &id);
            true
        });
    }
}

/// A refusal needs a person; anything else is worth another try.
fn put_problem(why: String) -> Problem {
    if why.starts_with("Upload failed (HTTP 4") {
        Problem::Refused(why)
    } else {
        Problem::Unreachable(why)
    }
}

const ELSEWHERE: &str = "A post in another Cloud didn’t finish. Switch back to retry it.";

fn failed(s: &mut State, id: &str, problem: Problem) {
    let Some(net) = &mut s.net else { return };
    let Some(job) = net.uploads.get_mut(id) else {
        return;
    };
    job.running = false;
    if problem == Problem::SignedOut {
        signed_out(s, Some("Your Zo sign-in ended. Sign in again.".into()));
        return;
    }
    if net.client.id() != Some(&job.workspace) {
        s.show_notice(ELSEWHERE);
        return;
    }
    let lost = matches!(problem, Problem::Unreachable(_));
    net.client.fail_upload(id, problem.to_string(), lost);
    if net.client.queued_ids().iter().any(|queued| queued == id) {
        schedule_refresh(s, 2_000);
    } else {
        s.show_notice("Couldn't post. Select Retry to send again.");
    }
}

fn posted(s: &mut State, id: &str, artifacts: Vec<String>, reply: Result<Reply, String>) {
    let Some(net) = &mut s.net else { return };
    let Some(job) = net.uploads.get_mut(id) else {
        return;
    };
    if net.client.id() != Some(&job.workspace) {
        job.running = false;
        let result = reply
            .map_err(Problem::Unreachable)
            .and_then(|reply| feed_client::parse_answer(&reply));
        if result.is_ok() {
            net.uploads.remove(id);
        } else {
            s.show_notice(ELSEWHERE);
        }
        return;
    }
    net.uploads.remove(id);
    // From here it is an ordinary post: a retry sends the same message with the same files.
    if net.client.finish_upload(id, artifacts) && net.client.retry(id).is_some() {
        crate::outbox::save(net);
        on_submission(s, id, reply);
    }
}

#[cfg(all(test, not(target_arch = "wasm32")))]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use crate::composer::UploadStatus;
    use serde_json::{Value, json};
    use std::io::{BufRead, BufReader, Read, Write};
    use std::sync::mpsc::{Receiver, channel};
    use std::time::Duration;

    /// A web host that accepts files and posts, and reports each request it gets.
    fn host(refuse_put: Option<usize>) -> (String, Receiver<(String, Value)>) {
        gated_host(refuse_put, Arc::default())
    }

    /// Files are answered only while the test isn't holding `gate`.
    fn gated_host(
        refuse_put: Option<usize>,
        gate: Arc<Mutex<()>>,
    ) -> (String, Receiver<(String, Value)>) {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let (tx, rx) = channel();
        let count = Arc::new(AtomicUsize::new(0));
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let (mut stream, tx, count) = (stream.unwrap(), tx.clone(), count.clone());
                let gate = gate.clone();
                std::thread::spawn(move || {
                    let mut input = BufReader::new(stream.try_clone().unwrap());
                    let mut line = String::new();
                    input.read_line(&mut line).unwrap();
                    let (mut length, mut chunked, mut range) = (0, false, Value::Null);
                    loop {
                        let mut header = String::new();
                        input.read_line(&mut header).unwrap();
                        let header = header.trim().to_lowercase();
                        if header.is_empty() {
                            break;
                        }
                        if let Some(n) = header.strip_prefix("content-length: ") {
                            length = n.parse().unwrap();
                        }
                        if let Some(r) = header.strip_prefix("x-upload-range: ") {
                            range = json!(r);
                        }
                        chunked |= header == "transfer-encoding: chunked";
                    }
                    assert!(!chunked);
                    let mut body = vec![0; length];
                    input.read_exact(&mut body).unwrap();
                    let put = line.starts_with("PUT");
                    let n = count.fetch_add(usize::from(put), Ordering::SeqCst);
                    let (name, seen) = if put {
                        ("put".to_owned(), json!({ "size": length, "range": range }))
                    } else {
                        let body: Value = serde_json::from_slice(&body).unwrap();
                        let name = body["actionId"].as_str().unwrap().to_owned();
                        (name, body["input"].clone())
                    };
                    let refused = put && refuse_put == Some(n);
                    let data = json!({
                        "uploadIntentId": "intent", "uploadUrl": "/api/studio/uploads/one",
                        "artifactId": format!("file-{}", seen["payload"]["name"].as_str().unwrap_or("")),
                    });
                    let body = json!({ "ok": true, "value": { "data": data } }).to_string();
                    tx.send((name, seen)).ok();
                    drop(put.then(|| gate.lock().unwrap()));
                    write!(
                        stream,
                        "HTTP/1.1 {}\r\nconnection: close\r\ncontent-length: {}\r\n\r\n{body}",
                        if refused { "413 Too Large" } else { "200 OK" },
                        body.len()
                    )
                    .unwrap();
                });
            }
        });
        (origin, rx)
    }

    fn state(origin: String) -> State {
        let app = rune::App::new(crate::spec("Feed"));
        let mut net = Net::new(app.handle(), origin);
        net.reset_workspace(Some("sample".into()));
        let mut s = State::sample();
        s.net = Some(net);
        s
    }

    fn file(id: u64, name: &str, size: usize) -> PendingAttachment {
        PendingAttachment {
            id,
            name: name.into(),
            mime: "text/plain".into(),
            size,
            status: UploadStatus::Staged,
            preview: None,
            video_preview_url: None,
            temp_file: None,
            source: Some(("text/plain".into(), vec![65; size])),
        }
    }

    fn until_quiet(rx: &Receiver<(String, Value)>) -> Vec<(String, Value)> {
        std::iter::from_fn(|| rx.recv_timeout(Duration::from_millis(700)).ok()).collect()
    }

    #[test]
    fn posting_closes_the_composer_and_sends_the_post_after_its_files() {
        let (origin, rx) = host(None);
        let mut s = state(origin);
        s.open_share_composer(crate::share::IncomingShare {
            text: Some("Two files".into()),
            ..Default::default()
        });
        let large = 3 * 1024 * 1024 + 5;
        s.composer.as_mut().unwrap().attachments =
            vec![file(1, "small.txt", 10), file(2, "large.txt", large)];
        s.submit_composer();
        assert!(s.composer.is_none());
        let id = s.submissions()[0].id.clone();
        assert_eq!(s.sending_label(&id), "Finishing uploads… 0 of 2");
        assert_eq!(s.net.as_ref().unwrap().previews[&id].artifacts.len(), 2);

        // Nothing here runs the window's updates, as when a phone leaves the screen.
        let seen = until_quiet(&rx);
        let (last, input) = seen.last().unwrap();
        assert_eq!(last, "studio.post.create");
        assert_eq!(input["clientId"], json!(id));
        assert_eq!(
            input["artifactIds"],
            json!(["file-small.txt", "file-large.txt"])
        );
        let mut puts: Vec<_> = seen.iter().filter(|(name, _)| name == "put").collect();
        puts.sort_by_key(|(_, put)| put["size"].as_u64());
        assert_eq!(puts.len(), 3);
        assert_eq!(puts[2].1["range"], json!(format!("0-3145727/{large}")));
        assert_eq!(
            puts[0].1["range"],
            json!(format!("3145728-{}/{large}", large - 1))
        );

        let reply = Reply {
            status: 200,
            token: None,
            server_timing: None,
            body: json!({"ok":true,"value":{}}).to_string(),
        };
        posted(&mut s, &id, vec!["a".into(), "b".into()], Ok(reply));
        assert!(s.net.as_ref().unwrap().uploads.is_empty());
        assert!(s.submissions()[0].accepted);
        assert_eq!(s.sending_label(&id), "Posting…");
    }

    #[test]
    fn a_failed_file_keeps_the_others_and_never_sends_half_a_post() {
        let (origin, rx) = host(Some(0));
        let mut s = state(origin);
        let files = vec![file(1, "a.txt", 10)];
        let id = create_post(&mut s, "Notes".into(), "home".into(), vec![], files).unwrap();
        assert!(
            until_quiet(&rx)
                .iter()
                .all(|(name, _)| name != "studio.post.create")
        );
        failed(&mut s, &id, put_problem("Upload failed (HTTP 413).".into()));
        assert!(s.submissions()[0].error.is_some());
        assert!(!s.submissions()[0].queued);
        // Another file had landed before the failure; only the missing one goes again.
        let job = s.net.as_mut().unwrap().uploads.get_mut(&id).unwrap();
        job.files.push(File {
            name: "b.txt".into(),
            mime: "text/plain".into(),
            bytes: vec![66].into(),
            preview: None,
            artifact: Some("file-b.txt".into()),
        });
        send_submission(&mut s, &id);
        let seen = until_quiet(&rx);
        assert_eq!(seen.iter().filter(|(name, _)| name == "put").count(), 1);
        let (last, input) = seen.last().unwrap();
        assert_eq!(last, "studio.post.create");
        assert_eq!(input["artifactIds"], json!(["file-a.txt", "file-b.txt"]));
        assert_eq!(input["clientId"], json!(id));
    }

    #[test]
    fn dropped_connections_retry_and_dismissing_frees_the_files() {
        let mut s = state("http://127.0.0.1:9".into());
        let files = vec![file(1, "a.txt", 10)];
        let id = create_post(&mut s, "Notes".into(), "home".into(), vec![], files).unwrap();
        failed(&mut s, &id, put_problem("connection reset".into()));
        assert!(s.submissions()[0].queued);
        s.dismiss_failed(&id);
        assert!(s.submissions().is_empty());
        assert!(s.net.as_ref().unwrap().uploads.is_empty());
    }

    #[test]
    fn uploads_survive_a_cloud_switch_but_not_signing_out() {
        let (origin, rx) = host(None);
        let mut s = state(origin);
        let files = vec![file(1, "a.txt", 10)];
        let id = create_post(&mut s, "Notes".into(), "home".into(), vec![], files).unwrap();
        s.net
            .as_mut()
            .unwrap()
            .reset_workspace(Some("other".into()));
        rejoin(&mut s);
        assert_eq!(s.net.as_ref().unwrap().uploads.len(), 1);
        assert_eq!(until_quiet(&rx).last().unwrap().0, "studio.post.create");
        posted(
            &mut s,
            &id,
            vec!["file-a.txt".into()],
            Err("Offline".into()),
        );
        // The result belongs to the first Cloud, which can still finish it later.
        assert!(s.submissions().is_empty());
        assert!(!s.net.as_ref().unwrap().uploads[&id].running);

        let gate = Arc::new(Mutex::new(()));
        let sending = gate.lock().unwrap();
        let (origin, rx) = gated_host(None, gate.clone());
        let mut s = state(origin);
        let files = vec![file(1, "a.txt", 10)];
        create_post(&mut s, "Notes".into(), "home".into(), vec![], files).unwrap();
        // What `signed_out` does. Calling it here would clear this computer's own cache.
        s.net.as_mut().unwrap().uploads.clear();
        drop(sending);
        assert!(
            until_quiet(&rx)
                .iter()
                .all(|(name, _)| name != "studio.post.create")
        );
    }
}
