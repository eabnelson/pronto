//! Cross-client check against the in-memory workspace. Run after bun install.
#![cfg(not(target_arch = "wasm32"))]
#![allow(clippy::unwrap_used)]

use feed_core::{
    ProfilePosts, Reply, Request, Scope, Server, Workspace, api,
    live::Event,
    model::{ChecklistItem, FeedState, WidgetDefinition},
};
use std::{
    io::{BufRead, BufReader},
    process::{Child, Command, Stdio},
    sync::mpsc,
    time::Duration,
};

struct LocalApp(Child);
impl Drop for LocalApp {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn send(server: &Server, request: Request) -> Reply {
    let (tx, rx) = mpsc::channel();
    api::send(server, request, move |result| {
        let _ = tx.send(result);
    });
    rx.recv_timeout(Duration::from_secs(20)).unwrap().unwrap()
}

fn read(client: &mut Workspace, server: &Server, scope: Scope) -> FeedState {
    let (ticket, request) = client.read(scope, None, 0).unwrap();
    client
        .apply(ticket, Ok(&send(server, request)), 0, false)
        .unwrap()
        .unwrap()
}

#[test]
#[ignore = "requires Bun and the generated web host"]
fn one_thread_across_chat_board_and_feed() {
    let previous = std::env::var_os("ZO_FEED_PREVIOUS_HOST");
    let legacy = previous.is_some();
    let mut app = LocalApp(Command::new("bun")
        .current_dir(previous.unwrap_or_else(|| "../../adapter/web".into()))
        .args(["--no-env-file", "-e", r#"
            import app from "./src/server-app";
            const http = Bun.serve({hostname: "127.0.0.1", port: 0, fetch: app.fetch, idleTimeout: 60});
            console.log(http.port);
        "#])
        .env("ZO_FEED_LOCAL", "1")
        .stdout(Stdio::piped())
        .spawn().unwrap());
    let mut stdout = BufReader::new(app.0.stdout.take().unwrap());
    let mut line = String::new();
    stdout.read_line(&mut line).unwrap();
    let port = line.trim().parse::<u16>().unwrap();
    let server = Server {
        origin: format!("http://127.0.0.1:{port}"),
        token: None,
    };
    let session = api::parse_session(&send(&server, api::session_request())).unwrap();
    let mut chat = Workspace::default();
    let mut board = Workspace::default();
    chat.connect(&session, None).unwrap();
    board.connect(&session, None).unwrap();
    let initial = read(&mut board, &server, Scope::Roots);
    let activity = api::parse_notifications(&send(
        &server,
        api::notification_page_request(board.id().unwrap()),
    ))
    .unwrap();
    assert_eq!(activity.studio_id, initial.studio_id);
    assert_eq!(activity.me.id, initial.me.id);
    assert_eq!(activity.notifications.len(), initial.notifications.len());
    let mut inbox =
        pollster::block_on(feed_core::Client::connect(server.clone(), board.id())).unwrap();
    assert!(
        pollster::block_on(feed_core::Client::connect(server.clone(), Some("missing"))).is_err()
    );
    inbox.subscribe().unwrap();
    pollster::block_on(inbox.next_update()).unwrap();
    let space = initial
        .spaces()
        .into_iter()
        .find(|s| s.can_post)
        .unwrap()
        .id
        .clone();
    let (tx, rx) = mpsc::channel();
    board.subscribe(&server, move |event| {
        let _ = tx.send(event);
    });
    let event = || rx.recv_timeout(Duration::from_secs(10)).unwrap();
    assert!(matches!(event(), Event::Opened(_)));
    let checklist = WidgetDefinition::Checklist {
        title: "Agenda".into(),
        mode: "shared".into(),
        adding: "anyone".into(),
        items: vec![ChecklistItem {
            id: "item".into(),
            label: "Check notes".into(),
            archived: false,
            added_by: None,
        }],
    };
    let id = chat
        .enqueue(
            "Shared agenda".into(),
            Some(space.clone()),
            None,
            &[],
            &[checklist],
        )
        .unwrap();
    // The server accepted the write, but the sender never received the response.
    let _lost = send(&server, chat.retry(&id).unwrap());
    assert!(chat.retry(&id).is_none());
    assert!(
        chat.complete(&id, Err("Disconnected".into()))
            .unwrap()
            .is_err()
    );
    assert_eq!(chat.queued_ids(), vec![id.clone()]);
    // Restart the sender before retrying. Recreate the original checklist
    // write from private storage and verify that the adapter deduplicates it.
    let outbox = feed_core::Outbox::new("chat", &server, &session, chat.id().unwrap()).unwrap();
    let pending = outbox.snapshot(&chat).unwrap();
    chat = Workspace::default();
    chat.connect(&session, None).unwrap();
    assert_eq!(outbox.restore(&mut chat, &pending), 1);
    assert!(chat.queued_ids().is_empty());
    let answer = send(&server, chat.retry(&id).unwrap());
    chat.complete(&id, Ok(&answer)).unwrap().unwrap();
    assert!(outbox.snapshot(&chat).is_none());
    assert!(matches!(event(), Event::Changed));
    assert!(
        pollster::block_on(inbox.next_update())
            .unwrap()
            .posts
            .iter()
            .any(|p| p.text == "Shared agenda")
    );
    let cards = read(&mut board, &server, Scope::Roots);
    assert!(cards.posts.iter().all(|p| !p.is_reply()));
    assert_eq!(
        cards
            .posts
            .iter()
            .filter(|p| p.text == "Shared agenda")
            .count(),
        1
    );
    let root = &cards
        .posts
        .iter()
        .find(|p| p.text == "Shared agenda")
        .unwrap()
        .id;
    let widget = cards.post(root).unwrap().artifacts[0]
        .native_widget
        .as_ref()
        .unwrap();
    let request = api::widget_respond_request(
        board.id().unwrap(),
        &widget.artifact_id,
        serde_json::json!({"operation":"check","itemId":"item","completed":true}),
    );
    api::parse_answer(&send(&server, request)).unwrap();
    let response = board.reply(root, "Added a topic").unwrap();
    let answer = send(&server, board.retry(&response).unwrap());
    board.complete(&response, Ok(&answer)).unwrap().unwrap();
    let messages = read(&mut chat, &server, Scope::Space(space.clone()));
    assert!(chat.submissions().is_empty());
    assert!(
        messages
            .posts
            .iter()
            .all(|p| p.destination.id == space && !p.is_reply())
    );
    assert_eq!(messages.post(root).unwrap().replies, 1);
    let updated = messages.post(root).unwrap().artifacts[0]
        .native_widget
        .as_ref()
        .unwrap();
    assert_eq!(updated.completed.get("item"), Some(&true));
    let (ticket, request) = chat.read_thread(root, false).unwrap();
    let answer = send(&server, request);
    let (post, again) = chat.finish_thread(ticket).unwrap();
    let thread = chat.apply_thread(post, &answer, again).unwrap().unwrap();
    assert_eq!(thread.replies[0].text, "Added a topic");
    let feed = read(&mut board, &server, Scope::Latest);
    assert!(
        feed.posts
            .iter()
            .any(|p| p.id == thread.replies[0].id && p.root_id == *root)
    );
    pollster::block_on(async {
        assert_eq!(inbox.space(&space).unwrap(), space);
        assert_eq!(inbox.thread(root).await.unwrap().replies.len(), 1);
        assert_eq!(inbox.thread(root).await.unwrap().replies.len(), 1);
        inbox.reply(root, "Notes attached").await.unwrap();
        assert_eq!(inbox.thread(root).await.unwrap().replies.len(), 2);
        let (ticket, request) = chat.read_thread(root, true).unwrap();
        let answer = send(&server, request);
        let body: serde_json::Value = serde_json::from_str(&answer.body).unwrap();
        let slots = body["value"]["data"]["replies"].as_array().unwrap();
        assert_eq!(
            slots.iter().filter(|slot| slot.is_null()).count(),
            usize::from(!legacy)
        );
        let (requested, again) = chat.finish_thread(ticket).unwrap();
        let hydrated = chat
            .apply_thread(requested, &answer, again)
            .unwrap()
            .unwrap();
        assert_eq!(hydrated.replies.len(), 2);
        assert!(hydrated.replies.iter().any(|p| p.text == "Added a topic"));
        let key = inbox.send(&space, "Second discussion").await.unwrap();
        let page = inbox.read(Scope::Space(space.clone())).await.unwrap();
        assert!(
            page.posts
                .iter()
                .any(|p| p.client_id.as_ref() == Some(&key))
        );
        assert_eq!(
            page.protocol
                .supports(feed_core::model::protocol::Feature::Typing),
            !legacy
        );
        for i in 0..31 {
            inbox.send(&space, format!("Note {i}")).await.unwrap();
        }
        assert_eq!(inbox.refresh().await.unwrap().posts.len(), 30);
        assert!(inbox.older().await.unwrap());
        assert!(inbox.feed().unwrap().post(root).is_some());
        inbox.send(&space, "Newest").await.unwrap();
        let updated = inbox.refresh().await.unwrap();
        if !legacy {
            assert!(updated.post(root).is_some());
        }
        assert_eq!(updated.posts[0].text, "Newest");

        // Newer activity pushed the first conversation out of the live feed. The
        // Space and its author still reach it by paging their own Posts.
        assert!(read(&mut board, &server, Scope::Latest).post(root).is_none());
        let me = initial.me.id.clone();
        for id in [&space, &me] {
            inbox
                .read(Scope::Profile(id.clone(), ProfilePosts::Roots))
                .await
                .unwrap();
            while inbox.older().await.unwrap() {}
            let page = inbox.feed().unwrap();
            assert!(page.posts.iter().any(|p| p.id == *root));
            assert!(page.posts.iter().all(|p| {
                !p.is_reply() && (p.destination.id == *id || p.contributor(Some(page)).id == *id)
            }));
        }
        let replies = Scope::Profile(me.clone(), ProfilePosts::Replies);
        let replies = inbox.read(replies).await.unwrap();
        assert!(replies.posts.iter().any(|p| p.text == "Notes attached"));
        assert!(
            replies
                .posts
                .iter()
                .all(|p| p.is_reply() && p.author.id == me)
        );
        inbox.read(Scope::Space(space.clone())).await.unwrap();

        // Replacing a stream discards any buffered hints. The opening
        // catch-up must include every committed write in the gap.
        let mut keys = Vec::new();
        let (tx, rx) = mpsc::channel();
        for index in 0..20 {
            let id = chat.post(&space, format!("Burst {index}")).unwrap();
            let tx = tx.clone();
            api::send(&server, chat.retry(&id).unwrap(), move |reply| {
                tx.send(reply).unwrap();
            });
            keys.push(id);
        }
        for _ in &keys {
            let reply = rx.recv_timeout(Duration::from_secs(10)).unwrap().unwrap();
            api::parse_answer(&reply).unwrap();
        }
        inbox.subscribe().unwrap();
        let caught_up = inbox.next_update().await.unwrap();
        for id in keys {
            assert_eq!(
                caught_up
                    .posts
                    .iter()
                    .filter(|p| p.client_id.as_ref() == Some(&id))
                    .count(),
                1
            );
        }
    });
}
