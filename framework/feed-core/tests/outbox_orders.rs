//! Every order of writing, sending, losing replies, failing storage, switching
//! Clouds and restarting, up to a bounded length, through the real client core.
//! The server and the store are small stand-ins that can fail at any point.
use feed_core::{
    Outbox, Reply, Request, Scope, Server, Session, Shelf, Unstored, Workspace, model,
};
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashMap, VecDeque};

const STEPS: [&str; 12] = [
    "write",
    "send",
    "answer",
    "lose the request",
    "lose the answer",
    "store",
    "fail to store",
    "wait to store",
    "refresh",
    "dismiss",
    "switch Cloud",
    "restart",
];

enum Job {
    Read(u64),
    Save(String, Option<Vec<u8>>),
}

struct World {
    session: Session,
    server: Server,
    state: Workspace,
    /// The IDs handed to the store, or None until it has been read.
    saved: Option<Vec<String>>,
    cloud: usize,
    /// Storage works through its jobs in order, as the host's worker does.
    disk: HashMap<String, Vec<u8>>,
    shelf: Shelf,
    jobs: VecDeque<Job>,
    generation: u64,
    read_again: bool,
    save_again: bool,
    sending: Option<(String, Request, u64)>,
    /// Posts by Cloud, as (client ID, text).
    posts: [Vec<(String, String)>; 2],
    written: Vec<(usize, String)>,
    /// Dismissed, or closed before any store could have held them.
    gone: Vec<String>,
}

const CLOUDS: [&str; 2] = ["one", "two"];

impl World {
    fn new() -> Self {
        let session: Session = serde_json::from_value(json!({
            "signedIn":true,"person":{"id":"alex","name":"Alex"},
            "workspaces":[{"id":"one","name":"One","ready":true},{"id":"two","name":"Two","ready":true}]
        }))
        .unwrap();
        let mut world = Self {
            session,
            server: Server {
                origin: "https://app.example.test".into(),
                token: None,
            },
            state: Workspace::default(),
            saved: None,
            cloud: 0,
            disk: HashMap::new(),
            shelf: Shelf::default(),
            jobs: VecDeque::new(),
            generation: 0,
            read_again: false,
            save_again: false,
            sending: None,
            posts: [vec![], vec![]],
            written: vec![],
            gone: vec![],
        };
        world.open();
        world.store(true);
        world
    }
    fn outbox(&self, cloud: usize) -> Outbox {
        Outbox::new("chat", &self.server, &self.session, CLOUDS[cloud]).unwrap()
    }
    fn unsent(state: &Workspace) -> Vec<(String, String)> {
        let unsent = state.submissions().iter().filter(|p| !p.accepted);
        unsent.map(|p| (p.id.clone(), p.text.clone())).collect()
    }
    fn open(&mut self) {
        if self.saved.is_none() {
            // An unread store can't be replaced, so nothing here was saved.
            let unsent = Self::unsent(&self.state);
            self.gone.extend(unsent.into_iter().map(|(_, text)| text));
        }
        self.generation += 1;
        self.read_again = false;
        self.saved = None;
        self.state.connect(&self.session, Some(CLOUDS[self.cloud]));
        self.jobs.push_back(Job::Read(self.generation));
    }
    fn save(&mut self) {
        let Some(saved) = &mut self.saved else { return };
        let ids: Vec<_> = Self::unsent(&self.state)
            .into_iter()
            .map(|(id, _)| id)
            .collect();
        if ids != *saved {
            *saved = ids;
            let store = self.outbox(self.cloud);
            let bytes = store.snapshot(&self.state);
            self.jobs.push_back(Job::Save(store.key().into(), bytes));
        }
    }
    fn write(
        disk: &mut HashMap<String, Vec<u8>>,
        key: &str,
        bytes: Option<&[u8]>,
    ) -> Result<(), Unstored> {
        match bytes {
            Some(bytes) => disk.insert(key.into(), bytes.into()),
            None => disk.remove(key),
        };
        Ok(())
    }
    fn store(&mut self, works: bool) -> bool {
        let Some(job) = self.jobs.pop_front() else {
            return false;
        };
        match job {
            Job::Save(key, bytes) => {
                let disk = &mut self.disk;
                let unsaved = self.shelf.save(&key, bytes, |key, bytes| {
                    if works {
                        Self::write(disk, key, bytes)
                    } else {
                        Err(Unstored::Failed)
                    }
                });
                self.save_again |= unsaved.is_some_and(|u| u.retry.is_some());
            }
            Job::Read(generation) if generation == self.generation => {
                let store = self.outbox(self.cloud);
                let bytes = match self.shelf.unsaved(store.key()) {
                    Some(bytes) => bytes.map(<[u8]>::to_vec),
                    None if works => self.disk.get(store.key()).cloned(),
                    None => {
                        self.read_again = true;
                        return true;
                    }
                };
                if let Some(bytes) = bytes {
                    store.restore(&mut self.state, &bytes);
                }
                self.saved = Some(vec![]);
                self.save();
            }
            Job::Read(_) => {}
        }
        true
    }
    /// The adapter makes one post per client ID and answers a repeat with it.
    fn receive(&mut self, request: &Request) {
        let body: Value = serde_json::from_str(request.body.as_deref().unwrap()).unwrap();
        let text = body.to_string();
        let cloud = CLOUDS
            .iter()
            .position(|id| text.contains(&format!("\"{id}\"")))
            .expect("the request names its Cloud");
        let field = |name: &str| body["input"][name].as_str().unwrap().to_owned();
        let (id, text) = (field("clientId"), field("text"));
        if !self.posts[cloud].iter().any(|(known, _)| *known == id) {
            self.posts[cloud].push((id, text));
        }
    }
    fn complete(&mut self, answered: bool) {
        let (id, _, generation) = self.sending.take().unwrap();
        if generation != self.generation {
            return;
        }
        let ok = Reply {
            status: 200,
            token: None,
            server_timing: None,
            body: json!({"ok":true,"value":{}}).to_string(),
        };
        let result = if answered {
            Ok(&ok)
        } else {
            Err("Offline".into())
        };
        self.state.complete(&id, result);
        if answered {
            self.save();
        }
    }
    /// False when the step has nothing to do here.
    fn step(&mut self, step: &str) -> bool {
        match step {
            "write" if self.written.len() < 2 => {
                let text = format!("message {}", self.written.len());
                self.state.post("home", text.clone()).unwrap();
                self.written.push((self.cloud, text));
                self.save();
            }
            "send" if self.sending.is_none() => {
                let ids: Vec<_> = self
                    .state
                    .submissions()
                    .iter()
                    .filter(|p| !p.accepted)
                    .map(|p| p.id.clone())
                    .collect();
                let Some((id, request)) = ids
                    .into_iter()
                    .find_map(|id| self.state.retry(&id).map(|request| (id, request)))
                else {
                    return false;
                };
                self.sending = Some((id, request, self.generation));
            }
            "answer" | "lose the request" | "lose the answer" => {
                let Some((_, request, _)) = self.sending.clone() else {
                    return false;
                };
                if step != "lose the request" {
                    self.receive(&request);
                }
                self.complete(step == "answer");
            }
            "store" => return self.store(true),
            "fail to store" => return self.store(false),
            "wait to store" if self.save_again || self.read_again => {
                if std::mem::take(&mut self.read_again) {
                    self.jobs.push_back(Job::Read(self.generation));
                }
                if std::mem::take(&mut self.save_again) {
                    let disk = &mut self.disk;
                    let unsaved = self.shelf.retry(|key, bytes| Self::write(disk, key, bytes));
                    self.save_again = unsaved.is_some_and(|u| u.retry.is_some());
                }
            }
            "refresh" => {
                if self.state.submissions().is_empty() {
                    return false;
                }
                let mut data: Value = serde_json::from_str(model::SAMPLE_FEED).unwrap();
                data["studioId"] = json!(CLOUDS[self.cloud]);
                data["me"]["id"] = json!("alex");
                let sample = data["posts"][0].clone();
                data["posts"] = self.posts[self.cloud]
                    .iter()
                    .map(|(id, _)| {
                        let mut post = sample.clone();
                        post["id"] = json!(id);
                        post["clientId"] = json!(id);
                        post
                    })
                    .collect();
                self.state.invalidate();
                let (ticket, _) = self.state.read(Scope::Latest, None, 0).unwrap();
                let reply = Reply {
                    status: 200,
                    token: None,
                    server_timing: None,
                    body: json!({"ok":true,"digest":"one","value":{"data":data}}).to_string(),
                };
                self.state.apply(ticket, Ok(&reply), 0, false).unwrap();
                self.save();
            }
            "dismiss" => {
                let Some(item) = self.state.submissions().iter().find(|p| p.error.is_some()) else {
                    return false;
                };
                let (id, text) = (item.id.clone(), item.text.clone());
                self.gone.push(text);
                self.state.dismiss_failed(&id);
                self.save();
            }
            "switch Cloud" => {
                self.cloud = 1 - self.cloud;
                self.open();
            }
            "restart" => {
                // Whatever the store hadn't confirmed can't survive this.
                for cloud in 0..2 {
                    let kept = self.on_disk(cloud);
                    let lost = self.written.iter().filter(|(c, text)| {
                        *c == cloud && !kept.iter().any(|(_, saved)| saved == text)
                    });
                    self.gone.extend(lost.map(|(_, text)| text.clone()));
                }
                self.jobs.clear();
                self.shelf = Shelf::default();
                self.save_again = false;
                self.sending = None;
                self.state = Workspace::default();
                self.open();
            }
            _ => return false,
        }
        true
    }
    fn problem(mut self) -> Option<String> {
        for (cloud, posts) in self.posts.iter().enumerate() {
            for (i, (_, text)) in posts.iter().enumerate() {
                if posts[..i].iter().any(|(_, other)| other == text) {
                    return Some("a message was posted twice".into());
                }
                if !self.written.contains(&(cloud, text.clone())) {
                    return Some("a message reached the wrong Cloud".into());
                }
            }
        }
        // Once storage works again it holds exactly what is still unsent here.
        while self.step("store") || self.step("wait to store") {}
        let (here, saved) = (Self::unsent(&self.state), self.on_disk(self.cloud));
        if here.iter().any(|item| !saved.contains(item)) {
            return Some("an unsent message would be lost on restart".into());
        }
        if saved.iter().any(|item| !here.contains(item)) {
            return Some("a finished message would come back as unsent".into());
        }
        for (cloud, text) in &self.written {
            let same = |(_, other): &(String, String)| other == text;
            if !self.gone.contains(text)
                && !self.posts[*cloud].iter().any(same)
                && !self.on_disk(*cloud).iter().any(same)
            {
                return Some("a message disappeared after switching Clouds".into());
            }
        }
        None
    }
    fn on_disk(&self, cloud: usize) -> Vec<(String, String)> {
        let store = self.outbox(cloud);
        let mut state = Workspace::default();
        state.connect(&self.session, Some(CLOUDS[cloud]));
        if let Some(bytes) = self.disk.get(store.key()) {
            store.restore(&mut state, bytes);
        }
        Self::unsent(&state)
    }
}

#[test]
fn no_order_of_failures_loses_repeats_or_misdelivers_a_message() {
    let depth = std::env::var("OUTBOX_ORDERS").map_or(5, |v| v.parse().unwrap());
    let mut level = vec![Vec::<&str>::new()];
    let mut orders = 0;
    let mut found = BTreeMap::new();
    for _ in 0..depth {
        let threads = std::thread::available_parallelism().map_or(2, |n| n.get().min(8));
        let size = level.len().div_ceil(threads);
        let grown: Vec<Vec<(Vec<&str>, Option<String>)>> = std::thread::scope(|scope| {
            let parts: Vec<_> = level
                .chunks(size)
                .map(|paths| {
                    scope.spawn(move || {
                        let mut next = vec![];
                        for path in paths {
                            for step in STEPS {
                                let mut world = World::new();
                                if path.iter().all(|step| world.step(step)) && world.step(step) {
                                    let mut path = path.clone();
                                    path.push(step);
                                    next.push((path, world.problem()));
                                }
                            }
                        }
                        next
                    })
                })
                .collect();
            parts.into_iter().map(|p| p.join().unwrap()).collect()
        });
        level.clear();
        for (path, problem) in grown.into_iter().flatten() {
            orders += 1;
            if let Some(problem) = problem {
                let entry = found.entry(problem).or_insert((0, path.join(" → ")));
                entry.0 += 1;
            }
            level.push(path);
        }
    }
    println!("{orders} orders of up to {depth} steps");
    assert!(found.is_empty(), "of {orders} orders: {found:#?}");
}

#[test]
fn a_refused_write_waits_for_the_next_save_and_later_failures_back_off() {
    let mut shelf = Shelf::default();
    let refused = shelf
        .save("key", None, |_, _| Err(Unstored::Refused))
        .unwrap();
    assert!(refused.first && refused.retry.is_none());
    let failed = shelf
        .save("key", Some(vec![1]), |_, _| Err(Unstored::Failed))
        .unwrap();
    assert!(!failed.first);
    assert_eq!(failed.retry, Some(4_000));
    // A retry is already waiting, so another failed save doesn't add one.
    let again = shelf.save("other", None, |_, _| Err(Unstored::Failed));
    assert_eq!(again.unwrap().retry, None);
    assert_eq!(shelf.unsaved("key"), Some(Some(&[1][..])));
    let mut written = vec![];
    let done = shelf.retry(|key, _| {
        written.push(key.to_owned());
        Ok(())
    });
    assert_eq!((done, written.len()), (None, 2));
    assert_eq!(shelf.unsaved("key"), None);
}
