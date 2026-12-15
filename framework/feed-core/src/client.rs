//! Async entry point for a client without the Rune host.
use crate::{
    Problem, Reply, Request, Scope, Server, Submission, Workspace, api, live,
    model::{FeedState, ThreadData},
};
use async_channel::Receiver;

/// One signed-in workspace. The host owns credential storage and sign-in UI.
/// Drop this object when switching accounts.
pub struct Client {
    server: Server,
    state: Workspace,
    feed: Option<FeedState>,
    events: Option<Receiver<live::Event>>,
}

async fn request(server: &mut Server, request: Request) -> Result<Reply, String> {
    let (tx, rx) = async_channel::bounded(1);
    api::send(server, request, move |reply| {
        let _ = tx.try_send(reply);
    });
    let mut reply = rx
        .recv()
        .await
        .map_err(|_| "Request stopped".to_string())??;
    if let Some(token) = reply.token.take() {
        server.token = Some(token);
    }
    Ok(reply)
}

fn now() -> i64 {
    #[cfg(not(target_arch = "wasm32"))]
    {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as i64
    }
    #[cfg(target_arch = "wasm32")]
    {
        js_sys::Date::now() as i64
    }
}

impl Client {
    /// A specific workspace ID must match a ready installation. Never silently
    /// send to a different workspace when a saved ID is no longer available.
    pub async fn connect(mut server: Server, workspace: Option<&str>) -> Result<Self, Problem> {
        let session = api::parse_session(
            &request(&mut server, api::session_request())
                .await
                .map_err(Problem::Unreachable)?,
        )?;
        if !session.signed_in {
            return Err(Problem::SignedOut);
        }
        let mut state = Workspace::default();
        if state.connect(&session, workspace).is_none()
            || workspace.is_some() && state.id() != workspace
        {
            return Err(Problem::Refused(
                "Cloud unavailable or setup required.".into(),
            ));
        }
        let mut client = Self {
            server,
            state,
            feed: None,
            events: None,
        };
        client.read(Scope::Latest).await?;
        Ok(client)
    }

    /// Use the renewed token for the host's secure credential store.
    pub fn server(&self) -> &Server {
        &self.server
    }

    pub fn submissions(&self) -> &[Submission] {
        self.state.submissions()
    }

    pub fn dismiss_failed(&mut self, id: &str) {
        self.state.dismiss_failed(id);
    }

    pub fn feed(&self) -> Option<&FeedState> {
        self.feed.as_ref()
    }

    /// Resolve an exact ID or a unique handle in the authorized directory.
    pub fn space(&self, key: &str) -> Result<String, Problem> {
        let spaces = self.feed.as_ref().ok_or(Problem::SignedOut)?.spaces();
        if let Some(space) = spaces.iter().find(|a| a.id == key) {
            return Ok(space.id.clone());
        }
        let handle = key.trim_start_matches('#');
        let mut matching = spaces
            .iter()
            .filter(|a| !handle.is_empty() && a.handle.eq_ignore_ascii_case(handle));
        match (matching.next(), matching.next()) {
            (Some(a), None) => Ok(a.id.clone()),
            _ => Err(Problem::Refused(
                "Choose a visible Space by ID or unique handle.".into(),
            )),
        }
    }

    pub async fn read(&mut self, scope: Scope) -> Result<&FeedState, Problem> {
        let at = now();
        let (ticket, read) = self
            .state
            .read(scope, self.feed.as_ref(), at)
            .ok_or(Problem::SignedOut)?;
        let reply = request(&mut self.server, read).await;
        if reply
            .as_ref()
            .is_ok_and(|r| matches!(r.status, 401 | 403 | 404))
        {
            self.feed = None;
        }
        if let Some(feed) =
            self.state
                .apply(ticket, reply.as_ref().map_err(Clone::clone), at, false)?
        {
            self.feed = Some(feed);
        }
        self.feed
            .as_ref()
            .ok_or_else(|| Problem::Unreachable("Missing page".into()))
    }

    pub async fn refresh(&mut self) -> Result<&FeedState, Problem> {
        self.read(self.state.scope().clone()).await?;
        for id in self.state.queued_ids() {
            self.retry(&id).await?;
        }
        self.feed.as_ref().ok_or(Problem::SignedOut)
    }

    pub async fn older(&mut self) -> Result<bool, Problem> {
        let Some(feed) = &mut self.feed else {
            return Ok(false);
        };
        let Some(cursor) = &feed.next_cursor else {
            return Ok(false);
        };
        let (ticket, req) = self.state.older(cursor).ok_or(Problem::SignedOut)?;
        let reply = request(&mut self.server, req)
            .await
            .map_err(Problem::Unreachable)?;
        let (Some(page), _) = api::parse_feed(&reply)? else {
            return Ok(false);
        };
        self.state.append(ticket, feed, page);
        Ok(true)
    }

    /// Returns the local idempotency key. The next authenticated read supplies the post ID.
    pub async fn send(&mut self, space: &str, text: impl Into<String>) -> Result<String, Problem> {
        let destination = self.space(space)?;
        let id = self
            .state
            .post(&destination, text)
            .ok_or(Problem::SignedOut)?;
        self.retry(&id).await?;
        Ok(id)
    }

    pub async fn reply(
        &mut self,
        parent: &str,
        text: impl Into<String>,
    ) -> Result<String, Problem> {
        let id = self.state.reply(parent, text).ok_or(Problem::SignedOut)?;
        self.retry(&id).await?;
        Ok(id)
    }

    pub async fn retry(&mut self, id: &str) -> Result<(), Problem> {
        let write = self
            .state
            .retry(id)
            .ok_or_else(|| Problem::Refused("No pending message.".into()))?;
        let reply = request(&mut self.server, write).await;
        self.state
            .complete(id, reply.as_ref().map_err(Clone::clone))
            .unwrap_or(Ok(()))
    }

    pub async fn thread(&mut self, root: &str) -> Result<ThreadData, Problem> {
        let req = self
            .state
            .thread_request(root, true)
            .ok_or(Problem::SignedOut)?;
        let reply = request(&mut self.server, req)
            .await
            .map_err(Problem::Unreachable)?;
        match self.state.apply_thread(root.to_owned(), &reply, false)? {
            Some(thread) => Ok(thread),
            None => self.state.thread_page.confirmed_thread(),
        }
    }

    /// Open a workspace stream. Re-subscribing replaces the old stream.
    pub fn subscribe(&mut self) -> Result<(), Problem> {
        self.events = None;
        let (tx, rx) = async_channel::bounded(2);
        self.state.subscribe(&self.server, move |event| {
            // Multiple hints only need one read. When the stream drops the
            // sender closes as well, even if a burst filled the channel.
            if matches!(event, live::Event::Closed) {
                tx.close();
            } else if !matches!(event, live::Event::Typing) || tx.is_empty() {
                // Reserve room for a content update even during a typing burst.
                let _ = tx.try_send(event);
            }
        });
        if self.state.updates.stream.is_none() {
            return Err(Problem::Unreachable("Live stream unavailable".into()));
        }
        self.events = Some(rx);
        Ok(())
    }

    /// Includes an initial catch-up read. Re-subscribe after connection errors.
    pub async fn next_update(&mut self) -> Result<&FeedState, Problem> {
        loop {
            let events = self
                .events
                .as_ref()
                .ok_or_else(|| Problem::Refused("Subscribe first.".into()))?;
            let first = events
                .recv()
                .await
                .map_err(|_| Problem::Unreachable("Stream closed".into()))?;
            // Drain only what was queued before the read. Hints arriving
            // during the request must still wake the next call.
            let mut refresh = false;
            for event in std::iter::once(first).chain(events.try_recv().ok()) {
                match event {
                    live::Event::Opened(token) => {
                        if let Some(token) = token {
                            self.server.token = Some(token);
                        }
                        refresh = true;
                    }
                    live::Event::Typing => refresh |= matches!(self.state.scope(), Scope::Space(_)),
                    live::Event::Closed => {
                        return Err(Problem::Unreachable("Stream closed".into()));
                    }
                    live::Event::Changed => refresh = true,
                }
            }
            if refresh {
                return self.refresh().await;
            }
        }
    }
}
