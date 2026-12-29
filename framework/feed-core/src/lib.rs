//! Headless client state. Hosts send requests on their transport and return
//! results to the originating workspace. This crate has no Rune dependency.
#![forbid(unsafe_code)]

mod client;
mod outbox;
pub use client::Client;
pub use feed_client as api;
use feed_client::snapshot::{Cache, Page};
pub use feed_client::{Problem, ProfilePosts, Reply, Request, Scope, Server, Session};
pub use feed_model as model;
use feed_model::{FeedState, ThreadData, WidgetDefinition};
pub use outbox::{Outbox, Shelf, Unsaved, Unstored, retry_delay};
use std::collections::HashSet;
pub use zo_sync as live;

/// Select the initial query without coupling the host to any particular screen.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum HomePage {
    #[default]
    Latest,
    Roots,
    BySpace,
}

impl HomePage {
    /// BySpace first reads the directory, then narrows to the chosen Space.
    pub fn scope(self, space: Option<&str>, topic: Option<&str>) -> Scope {
        if let Some(topic) = topic {
            return Scope::Topic(topic.to_owned());
        }
        match self {
            Self::Latest => Scope::Latest,
            Self::Roots => Scope::Roots,
            Self::BySpace => space.map_or(Scope::Latest, |id| Scope::Space(id.to_owned())),
        }
    }
}

/// One local write. Retrying uses the original server idempotency key.
pub struct Submission {
    pub id: String,
    pub text: String,
    pub destination: Option<String>,
    pub parent: Option<String>,
    pub error: Option<String>,
    pub accepted: bool,
    // A read already in flight at acknowledgment can predate the write.
    accepted_during: Option<Ticket>,
    pub queued: bool,
    attempts: u8,
    sending: bool,
    content: outbox::Content,
}

impl Submission {
    /// How many files must reach the Cloud before this can be sent.
    pub fn waiting_files(&self) -> usize {
        self.content.waiting
    }

    /// The text as written, without the list of attachments shown in `text`.
    pub fn draft(&self) -> &str {
        &self.content.text
    }
}

/// Each read has an opaque ticket. A workspace switch or a newer request
/// invalidates old callbacks, even when the user switches away and back.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Ticket(u64);

#[derive(Default)]
pub struct Workspace {
    id: Option<String>,
    reader: Option<String>,
    scope: Scope,
    page: Page,
    digest: Option<String>,
    fresh_at: i64,
    window: usize,
    pub updates: live::Updates,
    seq: u64,
    thread_seq: u64,
    thread: Option<String>,
    thread_dirty: bool,
    thread_digest: Option<(String, String)>,
    thread_page: Page,
    submissions: Vec<Submission>,
}

impl Workspace {
    pub fn id(&self) -> Option<&str> {
        self.id.as_deref()
    }
    pub fn scope(&self) -> &Scope {
        &self.scope
    }

    /// Choose the requested ready workspace, falling back to the first on login.
    pub fn connect(&mut self, session: &Session, preferred: Option<&str>) -> Option<&str> {
        let mut ready = session
            .workspaces
            .iter()
            .filter(|w| session.signed_in && w.ready);
        let selected = ready
            .clone()
            .find(|w| Some(w.id.as_str()) == preferred)
            .or_else(|| ready.next());
        self.reset(selected.map(|w| w.id.clone()));
        self.reader = session.person.as_ref().map(|p| p.id.clone());
        self.id()
    }

    pub fn reset(&mut self, id: Option<String>) {
        *self = Self {
            id,
            seq: self.seq + 1,
            thread_seq: self.thread_seq + 1,
            ..Self::default()
        };
    }

    pub fn subscribe(&mut self, server: &Server, notify: impl Fn(live::Event) + Send + 'static) {
        self.updates.stream = self.id().and_then(|id| live::subscribe(server, id, notify));
    }

    pub fn invalidate(&mut self) {
        self.digest = None;
    }

    /// Recheck the same amount of history after returning to a cached view.
    /// Keep the new reader's empty digest, so every row is authorized again.
    pub fn resume_view(&mut self, scope: Scope, feed: &FeedState) {
        if self.id() != Some(feed.studio_id.as_str()) || self.reader.as_ref() != Some(&feed.me.id) {
            return;
        }
        self.forget_page();
        self.scope = scope;
        self.window = if feed.posts.len() > 30
            && feed
                .protocol
                .supports(model::protocol::Feature::HistoryWindow)
        {
            feed.posts.len().min(model::protocol::HISTORY_LIMIT)
        } else {
            0
        };
    }

    fn forget_page(&mut self) {
        self.invalidate();
        self.page = Page::default();
        self.thread_digest = None;
        self.thread_page = Page::default();
    }

    pub fn read(
        &mut self,
        scope: Scope,
        visible: Option<&FeedState>,
        now: i64,
    ) -> Option<(Ticket, Request)> {
        self.id()?;
        // Zo permissions or resource status can change without touching a feed row.
        if self.scope != scope {
            self.window = 0;
        }
        if self.scope != scope
            || (now - self.fresh_at >= live::RECONCILE_MS
                && visible.is_some_and(|feed| {
                    feed.posts
                        .iter()
                        .chain(&feed.post_parents)
                        .any(|p| p.references.iter().any(|r| r.kind == "resource"))
                        || feed.actors.iter().any(|a| !a.resources.is_empty())
                }))
        {
            self.forget_page();
        }
        self.scope = scope;
        self.seq += 1;
        self.updates.begin();
        let request = api::window_request(
            self.id()?,
            &self.scope,
            None,
            self.digest.as_deref(),
            Some(self.page.versions()),
            self.page.directory_version(),
            (self.window > 30).then_some(self.window),
        );
        Some((Ticket(self.seq), request))
    }

    pub fn is_current(&self, ticket: Ticket) -> bool {
        ticket.0 == self.seq
    }

    pub fn apply(
        &mut self,
        ticket: Ticket,
        reply: Result<&Reply, String>,
        now: i64,
        thread_open: bool,
    ) -> Result<Option<FeedState>, Problem> {
        if !self.is_current(ticket) {
            return Ok(None);
        }
        self.updates.finish();
        let reply = reply.map_err(Problem::Unreachable)?;
        if reply.status == 400 && self.window > 0 {
            // An installation may have rolled back while a client was open.
            self.window = 0;
            self.forget_page();
            self.updates.invalidate();
        }
        if matches!(reply.status, 401 | 403 | 404) {
            self.forget_page();
        }
        let full = self.page.versions().is_empty();
        let (state, digest) = self.page.apply(reply).inspect_err(|_| {
            if !full && reply.status == 200 {
                self.forget_page();
                self.updates.invalidate();
            }
        })?;
        if state
            .as_ref()
            .is_some_and(|feed| self.reader.as_ref().is_some_and(|id| id != &feed.me.id))
        {
            self.forget_page();
            return Err(Problem::SignedOut);
        }
        if state
            .as_ref()
            .is_some_and(|f| Some(f.studio_id.as_str()) != self.id())
        {
            self.forget_page();
            return Err(Problem::Refused(
                "Unexpected Zo Cloud in the response.".into(),
            ));
        }
        if let Some(page) = &state
            && !page
                .protocol
                .supports(model::protocol::Feature::HistoryWindow)
        {
            self.window = 0;
        }
        if full {
            self.fresh_at = now;
        }
        self.digest = digest;
        if state.as_ref().is_some_and(|page| page.previews_pending) {
            // A delta could otherwise reuse redacted rows or omit the agent directory.
            self.forget_page();
            self.updates.invalidate();
        }
        self.submissions.retain(|item| {
            if item.parent.is_some() && thread_open && self.thread.is_some() {
                return true;
            }
            (!item.accepted || item.accepted_during == Some(ticket))
                && !state.as_ref().is_some_and(|f| {
                    f.posts
                        .iter()
                        .any(|p| p.client_id.as_deref() == Some(&item.id))
                })
        });
        Ok(state)
    }

    /// Never save a filtered page as the signed-in reader's home screen.
    pub fn save(&self, server: &Server, session: &Session, now: i64) {
        if self.scope == Scope::Latest
            && self.window == 0
            && let Some(id) = self.id()
            && let Some(cache) = Cache::new(server, session, id)
        {
            cache.save(&self.page, now);
        }
    }

    pub fn older(&self, cursor: &str) -> Option<(Ticket, Request)> {
        Some((
            Ticket(self.seq),
            api::scoped_page_request(self.id()?, &self.scope, Some(cursor), None, None),
        ))
    }

    pub fn append(&mut self, ticket: Ticket, feed: &mut FeedState, older: FeedState) {
        if !self.is_current(ticket)
            || Some(feed.studio_id.as_str()) != self.id()
            || feed.studio_id != older.studio_id
            || feed.me.id != older.me.id
        {
            return;
        }
        let mut ids: HashSet<_> = feed.posts.iter().map(|p| p.id.clone()).collect();
        feed.posts
            .extend(older.posts.into_iter().filter(|p| ids.insert(p.id.clone())));
        feed.post_parents.retain(|p| ids.insert(p.id.clone()));
        feed.post_parents.extend(
            older
                .post_parents
                .into_iter()
                .filter(|p| ids.insert(p.id.clone())),
        );
        feed.next_cursor = older.next_cursor;
        // Re-read the expanded window through the normal access checks. A previously
        // visible item may have been deleted, moved or revoked on another device.
        if feed
            .protocol
            .supports(model::protocol::Feature::HistoryWindow)
        {
            self.window = (feed.posts.len() + 5).min(model::protocol::HISTORY_LIMIT);
        } else {
            self.window = 0;
        }
        self.invalidate();
    }

    pub fn read_thread(&mut self, post: &str, visible: bool) -> Option<(Ticket, Request)> {
        self.id()?;
        if self.thread.as_deref() == Some(post) {
            self.thread_dirty = true;
            return None;
        }
        self.thread = Some(post.to_owned());
        self.thread_dirty = false;
        self.thread_seq += 1;
        Some((Ticket(self.thread_seq), self.thread_request(post, visible)?))
    }

    fn thread_request(&self, post: &str, visible: bool) -> Option<Request> {
        let digest = self
            .thread_digest
            .as_ref()
            .filter(|(id, _)| visible && id == post)
            .map(|(_, d)| d.as_str());
        let versions = if digest.is_some() {
            self.thread_page.versions()
        } else {
            &[]
        };
        Some(api::thread_request_with_versions(
            self.id()?,
            post,
            digest,
            Some(versions),
        ))
    }

    /// Returns the original post id and whether a second read was requested in flight.
    pub fn finish_thread(&mut self, ticket: Ticket) -> Option<(String, bool)> {
        if ticket.0 != self.thread_seq {
            return None;
        }
        Some((self.thread.take()?, std::mem::take(&mut self.thread_dirty)))
    }

    pub fn apply_thread(
        &mut self,
        post_id: String,
        reply: &Reply,
        again: bool,
    ) -> Result<Option<ThreadData>, Problem> {
        let (thread, digest) = self.thread_page.apply_thread(reply).inspect_err(|_| {
            self.thread_page = Page::default();
            self.thread_digest = None;
        })?;
        if thread.is_none()
            && !self.thread_digest.as_ref().is_some_and(|(id, known)| {
                id == &post_id && digest.as_ref() == Some(known)
            })
        {
            self.thread_digest = None;
            self.thread_page = Page::default();
            return Err(Problem::Unreachable("Unconfirmed thread version".into()));
        }
        self.thread_digest = digest.map(|d| (post_id, d));
        if let Some(thread) = &thread {
            self.submissions.retain(|item| {
                let Some(parent) = &item.parent else {
                    return true;
                };
                if item.accepted
                    && !again
                    && (*parent == thread.root.id || thread.replies.iter().any(|p| &p.id == parent))
                {
                    return false;
                }
                !thread
                    .replies
                    .iter()
                    .any(|p| p.client_id.as_deref() == Some(&item.id))
            });
        }
        Ok(thread)
    }

    pub fn post(&mut self, space: &str, text: impl Into<String>) -> Option<String> {
        self.enqueue(text.into(), Some(space.into()), None, &[], &[])
    }

    pub fn reply(&mut self, parent: &str, text: impl Into<String>) -> Option<String> {
        self.enqueue(text.into(), None, Some(parent.into()), &[], &[])
    }

    pub fn enqueue(
        &mut self,
        text: String,
        destination: Option<String>,
        parent: Option<String>,
        files: &[String],
        widgets: &[WidgetDefinition],
    ) -> Option<String> {
        let content = outbox::Content {
            text,
            files: files.to_vec(),
            widgets: widgets.to_vec(),
            waiting: 0,
        };
        self.push(destination, parent, content)
    }

    /// Queues a post whose files are still uploading. It can't be sent until
    /// [`Self::finish_upload`] names them.
    pub fn enqueue_uploading(
        &mut self,
        text: String,
        destination: String,
        files: usize,
        widgets: &[WidgetDefinition],
    ) -> Option<String> {
        let content = outbox::Content {
            text,
            files: Vec::new(),
            widgets: widgets.to_vec(),
            waiting: files,
        };
        self.push(Some(destination), None, content)
    }

    /// Shows a post that something else is sending, under its own id. It can't be sent or
    /// dismissed here until it has an `error`. Returns whether it wasn't shown before.
    pub fn adopt(
        &mut self,
        id: &str,
        destination: &str,
        text: String,
        files: Vec<String>,
        waiting: usize,
        error: Option<String>,
    ) -> bool {
        let known = self.submissions.iter().position(|p| p.id == id);
        if known.is_some_and(|i| self.submissions[i].accepted) {
            return false;
        }
        let content = outbox::Content {
            text,
            files,
            widgets: Vec::new(),
            waiting,
        };
        let mut item = Submission::new(id.to_owned(), Some(destination.to_owned()), None, content);
        item.sending = error.is_none();
        item.error = error;
        match known {
            Some(i) => self.submissions[i] = item,
            None => self.submissions.push(item),
        }
        known.is_none()
    }

    fn push(
        &mut self,
        destination: Option<String>,
        parent: Option<String>,
        content: outbox::Content,
    ) -> Option<String> {
        self.id()?;
        let id = api::new_client_id();
        self.submissions
            .push(Submission::new(id.clone(), destination, parent, content));
        Some(id)
    }

    /// Marks an upload as running again, for a retry or after coming back to its Cloud.
    pub fn begin_upload(&mut self, id: &str) -> bool {
        let Some(item) = self.uploading(id) else {
            return false;
        };
        item.error = None;
        item.queued = false;
        item.attempts = item.attempts.saturating_add(1);
        true
    }

    /// The files are in the Cloud; the post can now be sent.
    pub fn finish_upload(&mut self, id: &str, files: Vec<String>) -> bool {
        let Some(item) = self.uploading(id) else {
            return false;
        };
        item.content.files = files;
        item.content.waiting = 0;
        item.error = None;
        item.queued = false;
        item.attempts = 0;
        true
    }

    /// `lost` means the connection dropped, so trying again is safe and likely to help.
    pub fn fail_upload(&mut self, id: &str, error: String, lost: bool) {
        if let Some(item) = self.uploading(id) {
            item.queued = lost && item.attempts < 4;
            item.error = Some(error);
        }
    }

    fn uploading(&mut self, id: &str) -> Option<&mut Submission> {
        self.submissions
            .iter_mut()
            .find(|p| p.id == id && p.content.waiting > 0)
    }

    pub fn submissions(&self) -> &[Submission] {
        &self.submissions
    }

    /// A stale dismiss action must never discard a write already being retried.
    pub fn dismiss_failed(&mut self, id: &str) {
        self.submissions
            .retain(|item| item.id != id || item.error.is_none());
    }

    /// Only lost transport responses are safe to retry automatically, with the same ID.
    pub fn queued_ids(&self) -> Vec<String> {
        self.submissions
            .iter()
            .filter(|p| p.queued)
            .map(|p| p.id.clone())
            .collect()
    }

    pub fn retry(&mut self, id: &str) -> Option<Request> {
        let workspace = self.id.as_deref()?;
        let item = self
            .submissions
            .iter_mut()
            .find(|p| p.id == id && !p.accepted && !p.sending && p.content.waiting == 0)?;
        item.sending = true;
        item.queued = false;
        item.attempts = item.attempts.saturating_add(1);
        item.error = None;
        Some(api::create_post_request(
            workspace,
            &item.id,
            &item.content.text,
            item.destination.as_deref(),
            item.parent.as_deref(),
            &item.content.files,
            &item.content.widgets,
        ))
    }

    /// A live read may already have confirmed and removed this write.
    pub fn complete(
        &mut self,
        id: &str,
        result: Result<&Reply, String>,
    ) -> Option<Result<(), Problem>> {
        let item = self.submissions.iter_mut().find(|p| p.id == id)?;
        item.sending = false;
        item.queued = item.attempts < 4
            && (result.is_err()
                || result
                    .as_ref()
                    .is_ok_and(|reply| matches!(reply.status, 502..=504)));
        let result = result
            .map_err(Problem::Unreachable)
            .and_then(api::parse_answer)
            .map(|_| ());
        match &result {
            Ok(()) => {
                item.accepted = true;
                item.accepted_during = Some(Ticket(self.seq));
                if item.parent.is_some() && self.thread.is_some() {
                    self.thread_dirty = true;
                }
            }
            Err(problem) => item.error = Some(problem.to_string()),
        }
        Some(result)
    }
}
