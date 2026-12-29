//! Only post content is recoverable. Hosts choose storage and never restore
//! arbitrary HTTP requests, bearer tokens or automatic send instructions.
use super::{Server, Session, Submission, WidgetDefinition, Workspace};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

#[derive(Serialize, Deserialize)]
pub(super) struct Content {
    pub text: String,
    pub files: Vec<String>,
    pub widgets: Vec<WidgetDefinition>,
    /// Files still to upload. Their bytes are not saved here, so a restored
    /// post that is waiting for them can't be sent.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub waiting: usize,
}

fn is_zero(n: &usize) -> bool {
    *n == 0
}

impl Submission {
    pub(super) fn new(
        id: String,
        destination: Option<String>,
        parent: Option<String>,
        content: Content,
    ) -> Self {
        let mut text = content.text.clone();
        for widget in &content.widgets {
            if !text.is_empty() {
                text.push('\n');
            }
            text.push_str(widget.default_title());
        }
        let files = content.files.len() + content.waiting;
        if files > 0 {
            if !text.is_empty() {
                text.push('\n');
            }
            text.push_str(&format!("Attached files · {files}"));
        }
        Self {
            id,
            destination,
            parent,
            text,
            content,
            error: None,
            accepted: false,
            accepted_during: None,
            queued: false,
            attempts: 0,
            sending: false,
        }
    }
}

/// Create afresh after sign-in or switching Clouds. Store snapshots privately.
pub struct Outbox {
    key: String,
    workspace: String,
    reader: String,
}

/// The newest snapshot for each key until the store confirms it. A write can
/// fail when the store is full or locked, and the workspace that made it may be
/// closed by then, so this holds the only copy and tries again.
#[derive(Default)]
pub struct Shelf {
    unsaved: BTreeMap<String, Option<Vec<u8>>>,
    failures: u32,
    waiting: bool,
}

/// Why a write didn't reach the store.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Unstored {
    /// Worth trying again soon.
    Failed,
    /// Asking again could show the person another prompt, so wait for a save.
    Refused,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Unsaved {
    /// Call `Shelf::retry` after this many milliseconds, if set.
    pub retry: Option<u64>,
    /// The first failure in a row, to mention it once.
    pub first: bool,
}

impl Shelf {
    /// Store a snapshot, or delete the entry with None.
    pub fn save(
        &mut self,
        key: &str,
        bytes: Option<Vec<u8>>,
        write: impl FnMut(&str, Option<&[u8]>) -> Result<(), Unstored>,
    ) -> Option<Unsaved> {
        self.unsaved.insert(key.to_owned(), bytes);
        self.flush(write)
    }

    pub fn retry(
        &mut self,
        write: impl FnMut(&str, Option<&[u8]>) -> Result<(), Unstored>,
    ) -> Option<Unsaved> {
        self.waiting = false;
        self.flush(write)
    }

    /// A snapshot the store doesn't have yet. Read this before the store.
    pub fn unsaved(&self, key: &str) -> Option<Option<&[u8]>> {
        self.unsaved.get(key).map(Option::as_deref)
    }

    fn flush(
        &mut self,
        mut write: impl FnMut(&str, Option<&[u8]>) -> Result<(), Unstored>,
    ) -> Option<Unsaved> {
        let mut again = false;
        self.unsaved.retain(|key, bytes| {
            let result = write(key, bytes.as_deref());
            again |= result == Err(Unstored::Failed);
            result.is_err()
        });
        if self.unsaved.is_empty() {
            self.failures = 0;
            return None;
        }
        self.failures += 1;
        // One retry at a time, however many saves fail meanwhile.
        let retry = (again && !self.waiting).then(|| retry_delay(self.failures));
        self.waiting |= retry.is_some();
        Some(Unsaved {
            retry,
            first: self.failures == 1,
        })
    }
}

/// Two seconds, doubling to about a minute.
pub fn retry_delay(failures: u32) -> u64 {
    2_000 << failures.saturating_sub(1).min(5)
}

type Saved = (String, Option<String>, Option<String>, Content);

impl Outbox {
    pub fn new(client: &str, server: &Server, session: &Session, workspace: &str) -> Option<Self> {
        let person = &session.person.as_ref()?.id;
        if !session.signed_in
            || person.is_empty()
            || !session
                .workspaces
                .iter()
                .any(|w| w.ready && w.id == workspace)
        {
            return None;
        }
        let scope = serde_json::to_vec(&(client, &server.origin, person, workspace)).ok()?;
        Some(Self {
            key: format!("outbox-v1-{:x}", Sha256::digest(scope)),
            workspace: workspace.to_owned(),
            reader: person.clone(),
        })
    }

    pub fn key(&self) -> &str {
        &self.key
    }

    /// None means that the store can delete the previous snapshot.
    pub fn snapshot(&self, state: &Workspace) -> Option<Vec<u8>> {
        if state.id()? != self.workspace || state.reader.as_ref() != Some(&self.reader) {
            return None;
        }
        let writes: Vec<_> = state
            .submissions
            .iter()
            .filter(|p| !p.accepted)
            .map(|p| (&p.id, &p.destination, &p.parent, &p.content))
            .collect();
        if writes.is_empty() {
            return None;
        }
        serde_json::to_vec(&(&self.key, writes)).ok()
    }

    /// Offer Retry and Dismiss. Approval to send before shutdown isn't a
    /// reason to silently send an old message on the next launch.
    pub fn restore(&self, state: &mut Workspace, bytes: &[u8]) -> usize {
        let Ok((key, writes)) = serde_json::from_slice::<(String, Vec<Saved>)>(bytes) else {
            return 0;
        };
        if key != self.key
            || state.id() != Some(&self.workspace)
            || state.reader.as_ref() != Some(&self.reader)
        {
            return 0;
        }
        let start = state.submissions.len();
        for (id, destination, parent, content) in writes {
            if id.is_empty() || state.submissions.iter().any(|p| p.id == id) {
                continue;
            }
            let mut item = Submission::new(id, destination, parent, content);
            item.error = Some(
                if item.content.waiting > 0 {
                    "The files didn’t finish uploading. Add them again to post this."
                } else {
                    "Delivery unconfirmed. Retry to check or send."
                }
                .into(),
            );
            state.submissions.push(item);
        }
        state.submissions.len() - start
    }
}
