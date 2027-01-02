use feed_core::{Reply, Scope, Session, Workspace, model::SAMPLE_FEED};
use serde_json::{Value, json};

fn page() -> Reply {
    let mut data: Value = serde_json::from_str(SAMPLE_FEED).unwrap();
    data["studioId"] = json!("ready");
    Reply {
        status: 200,
        token: None,
        server_timing: None,
        body: json!({"ok":true,"digest":"one","value":{"data":data}}).to_string(),
    }
}

#[test]
fn scoped_reads_preserve_the_filter_and_reject_late_results() {
    let mut client = Workspace::default();
    let session: Session = serde_json::from_value(json!({"signedIn":true,"workspaces":[
        {"id":"waiting","name":"Waiting"},{"id":"ready","name":"Ready","ready":true}
    ]}))
    .unwrap();
    assert_eq!(client.connect(&session, Some("waiting")), Some("ready"));
    let (initial, _) = client.read(Scope::Latest, None, 0).unwrap();
    let data = page();
    let mut feed = client.apply(initial, Ok(&data), 0, false).unwrap().unwrap();
    let (refresh, _) = client.read(Scope::Latest, Some(&feed), 1).unwrap();
    let (scoped, request) = client
        .read(Scope::Space("space_a".into()), Some(&feed), 2)
        .unwrap();
    let body: Value = serde_json::from_str(request.body.as_deref().unwrap()).unwrap();
    assert!(body.get("knownDigest").is_none());
    assert_eq!(body["input"]["postFilter"], "posts");
    assert_eq!(body["input"]["scopeId"], "space_a");
    assert!(
        client
            .apply(refresh, Ok(&data), 3, false)
            .unwrap()
            .is_none()
    );
    let (older, request) = client.older("cursor").unwrap();
    let body: Value = serde_json::from_str(request.body.as_deref().unwrap()).unwrap();
    assert_eq!(body["input"]["before"], "cursor");
    assert_eq!(body["input"]["scopeId"], "space_a");
    let mut next = feed.clone();
    next.posts[0].id = "new".into();
    let count = feed.posts.len();
    client.append(older, &mut feed, next.clone());
    assert_eq!(feed.posts.len(), count + 1);
    client.reset(Some("other".into()));
    assert!(!client.is_current(scoped));
    let (new_ticket, _) = client.read(Scope::Latest, None, 4).unwrap();
    assert!(client.apply(new_ticket, Ok(&data), 4, false).is_err());
    next.posts[0].id = "stale".into();
    client.append(older, &mut feed, next);
    assert_eq!(feed.posts.len(), count + 1);
}

#[test]
fn interrupted_writes_recover_only_in_the_original_client_account_and_cloud() {
    use feed_core::{Outbox, Server};
    let session = |person: &str| -> Session {
        serde_json::from_value(json!({
        "signedIn":true,"person":{"id":person,"name":"Member"},
        "workspaces":[{"id":"one","name":"One","ready":true},{"id":"two","name":"Two","ready":true}]
    })).unwrap()
    };
    let server = Server {
        origin: "https://app.example.test".into(),
        token: Some("example-credential".into()),
    };
    let alex = session("alex");
    let store = Outbox::new("chat", &server, &alex, "one").unwrap();
    let mut state = Workspace::default();
    state.connect(&alex, Some("one"));
    let id = state
        .enqueue(
            "Note".into(),
            Some("home".into()),
            None,
            &["file".into()],
            &[],
        )
        .unwrap();
    let original = state.retry(&id).unwrap();
    let reply = state.reply("root", "Following up").unwrap();
    let bytes = store.snapshot(&state).unwrap();
    assert!(!String::from_utf8_lossy(&bytes).contains("example-credential"));
    state.connect(&session("sam"), Some("one"));
    assert_eq!(store.restore(&mut state, &bytes), 0);
    state.connect(&alex, Some("two"));
    assert_eq!(store.restore(&mut state, &bytes), 0);
    state.connect(&alex, Some("one"));
    let board = Outbox::new("board", &server, &alex, "one").unwrap();
    assert_eq!(board.restore(&mut state, &bytes), 0);
    assert_eq!(store.restore(&mut state, b"incomplete"), 0);
    assert_eq!(store.restore(&mut state, &bytes), 2);
    assert_eq!(store.restore(&mut state, &bytes), 0);
    assert!(state.queued_ids().is_empty());
    assert_eq!(state.retry(&id).unwrap().body, original.body);
    let ack = Reply {
        status: 200,
        token: None,
        server_timing: None,
        body: json!({"ok":true,"value":{}}).to_string(),
    };
    state.complete(&id, Ok(&ack)).unwrap().unwrap();
    assert_eq!(state.submissions()[1].parent.as_deref(), Some("root"));
    state.dismiss_failed(&reply);
    assert!(store.snapshot(&state).is_none());
}

#[test]
fn a_post_waits_for_its_files_before_it_can_be_sent() {
    let mut client = Workspace::default();
    client.reset(Some("ready".into()));
    let id = client
        .enqueue_uploading("Photos".into(), "home".into(), 2, &[])
        .unwrap();
    assert!(client.retry(&id).is_none());
    for attempt in 1..=4 {
        assert!(client.begin_upload(&id));
        client.fail_upload(&id, "Offline".into(), true);
        assert_eq!(client.submissions()[0].queued, attempt < 4);
    }
    // A refusal is never retried without the person asking.
    client.fail_upload(&id, "Too large".into(), false);
    assert!(client.queued_ids().is_empty());
    assert!(client.finish_upload(&id, vec!["a".into(), "b".into()]));
    assert!(!client.begin_upload(&id));
    let body: Value =
        serde_json::from_str(client.retry(&id).unwrap().body.as_deref().unwrap()).unwrap();
    assert_eq!(body["input"]["clientId"], id);
    assert_eq!(body["input"]["artifactIds"], json!(["a", "b"]));
}

#[test]
fn an_older_read_cannot_erase_a_newly_accepted_post() {
    let mut client = Workspace::default();
    client.reset(Some("ready".into()));
    let (old, _) = client.read(Scope::Latest, None, 0).unwrap();
    let id = client.post("home", "Hello").unwrap();
    client.retry(&id).unwrap();
    let ack = Reply {
        status: 200,
        token: None,
        server_timing: None,
        body: json!({"ok":true,"value":{}}).to_string(),
    };
    client.complete(&id, Ok(&ack)).unwrap().unwrap();
    let feed = client.apply(old, Ok(&page()), 1, false).unwrap().unwrap();
    assert_eq!(client.submissions()[0].id, id);
    let (new, _) = client.read(Scope::Latest, Some(&feed), 2).unwrap();
    client.apply(new, Ok(&page()), 3, false).unwrap();
    assert!(client.submissions().is_empty());
}

#[test]
fn thread_hints_coalesce_and_writes_retry_with_the_same_id() {
    let mut client = Workspace::default();
    client.reset(Some("test".into()));
    let (ticket, _) = client.read_thread("root", false).unwrap();
    assert!(client.read_thread("root", false).is_none());
    assert_eq!(client.finish_thread(ticket), Some(("root".into(), true)));
    let id = client.reply("root", "Update").unwrap();
    let first = client.retry(&id).unwrap();
    assert!(
        client
            .complete(&id, Err("Offline".into()))
            .unwrap()
            .is_err()
    );
    assert!(client.submissions()[0].error.is_some());
    assert_eq!(first.body, client.retry(&id).unwrap().body);
    client.dismiss_failed(&id);
    assert_eq!(client.submissions().len(), 1);
    let _ = client.complete(&id, Err("Offline".into()));
    client.dismiss_failed(&id);
    assert!(client.submissions().is_empty());
    let body: Value = serde_json::from_str(first.body.as_deref().unwrap()).unwrap();
    assert_eq!(body["input"]["clientId"], id);
    assert_eq!(body["input"]["parentId"], "root");
    let (ticket, _) = client.read_thread("root", false).unwrap();
    let id = client.reply("root", "Another reply").unwrap();
    client.reset(None);
    assert!(client.finish_thread(ticket).is_none());
    assert!(client.retry(&id).is_none());
    assert!(client.post("home", "draft").is_none());
}

#[test]
fn only_negotiated_adapters_receive_extended_history_and_every_refresh_is_authoritative() {
    use feed_core::model::protocol::Feature;
    for version in [None, Some(1), Some(99)] {
        let mut client = Workspace::default();
        client.reset(Some("ready".into()));
        let mut reply = page();
        let mut body: Value = serde_json::from_str(&reply.body).unwrap();
        let data = &mut body["value"]["data"];
        if let Some(version) = version {
            data["protocol"] = json!({"version":version,"features":["historyWindow","futureName"]});
        }
        data["posts"].as_array_mut().unwrap().truncate(1);
        data["directoryVersion"] = json!("dir");
        reply.body = body.to_string();
        let (ticket, _) = client.read(Scope::Latest, None, 0).unwrap();
        let mut feed = client.apply(ticket, Ok(&reply), 0, false).unwrap().unwrap();
        assert_eq!(
            feed.protocol.supports(Feature::HistoryWindow),
            version == Some(1)
        );
        let mut older = feed.clone();
        older.posts = (0..30)
            .map(|i| {
                let mut post = feed.posts[0].clone();
                post.id = format!("history-{i}");
                post
            })
            .collect();
        let (older_ticket, _) = client.older("cursor").unwrap();
        client.append(older_ticket, &mut feed, older);
        let (ticket, request) = client.read(Scope::Latest, Some(&feed), 1).unwrap();
        let request: Value = serde_json::from_str(request.body.as_ref().unwrap()).unwrap();
        assert_eq!(
            request["input"]["historyWindow"].as_u64(),
            (version == Some(1)).then_some(36)
        );
        assert_eq!(request["knownDirectory"], "dir");
        let data = &mut body["value"]["data"];
        data.as_object_mut().unwrap().remove("actors");
        reply.body = body.to_string();
        let refreshed = client.apply(ticket, Ok(&reply), 1, false).unwrap().unwrap();
        assert_eq!(refreshed.posts.len(), 1);
        assert_eq!(refreshed.actors.len(), feed.actors.len());
    }
}

#[test]
fn first_paint_always_refetches_the_full_authorized_page() {
    let mut client = Workspace::default();
    client.reset(Some("ready".into()));
    let (initial, request) = client.read(Scope::Latest, None, 0).unwrap();
    let first = feed_core::api::feed_first(request, true);
    let body: Value = serde_json::from_str(first.body.as_deref().unwrap()).unwrap();
    assert_eq!(body["feedFirst"], true);
    assert_eq!(body["preload"], true);
    let mut partial = page();
    let mut body: Value = serde_json::from_str(&partial.body).unwrap();
    let data = &mut body["value"]["data"];
    data["previewsPending"] = json!(true);
    data["directoryVersion"] = json!("original");
    data["postVersions"] = json!(vec!["original"; data["posts"].as_array().unwrap().len()]);
    partial.body = body.to_string();
    let feed = client
        .apply(initial, Ok(&partial), 0, false)
        .unwrap()
        .unwrap();
    assert!(feed.previews_pending);
    assert_eq!(client.updates.delay(true, false), feed_core::live::BURST_MS);
    let (next, request) = client.read(Scope::Latest, Some(&feed), 1).unwrap();
    let body: Value = serde_json::from_str(request.body.as_deref().unwrap()).unwrap();
    for key in ["knownDigest", "knownDirectory", "feedFirst", "preload"] {
        assert!(body.get(key).is_none());
    }
    assert_eq!(body["knownPosts"], json!([]));
    assert!(
        !client
            .apply(next, Ok(&page()), 2, false)
            .unwrap()
            .unwrap()
            .previews_pending
    );
}

#[test]
fn a_changed_reader_cannot_populate_the_active_cloud() {
    let mut client = Workspace::default();
    let session: Session = serde_json::from_value(json!({"signedIn":true,
        "person":{"name":"Sam","id":"usr_sam"},"workspaces":[{"id":"ready","name":"Ready","ready":true}]
    })).unwrap();
    client.connect(&session, None);
    let (ticket, _) = client.read(Scope::Latest, None, 0).unwrap();
    assert!(matches!(
        client.apply(ticket, Ok(&page()), 0, false),
        Err(feed_core::Problem::SignedOut)
    ));
}
