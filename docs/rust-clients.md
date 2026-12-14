# Build a Rust and Rune client

Start with a view when the main difference is how people read or organize a conversation. Use the headless Rust client when the app needs its own navigation, lifecycle or rendering engine.

## Generate an editable client

From the repository root, install the pinned dependencies and choose a new name.

```sh
bun install --frozen-lockfile
bun run create-client my-chat
ZO_FEED_SAMPLE=1 ZO_FEED_STANDALONE=my-chat cargo run -p zo-feed-mac
```

The generator creates `clients/my-chat/view.rs` and registers it as a Rust module in [the registry](../clients/views/src/lib.rs). Edit the generated `View` and its Rune tree. The default template is Chat. For other layouts use `bun run create-client team-board board` or `bun run create-client team-inbox inbox`. Names must be unique, at most 32 characters, start with a lowercase letter and contain only lowercase letters, digits and single hyphens between words. An existing client directory is never replaced.

The new module compiles as part of `client-views` and inherits that crate's dependencies. Check it with `cargo check -p client-views --locked`. To remove a starter, delete its module declaration (including the path attribute) and its entry in `VIEWS` before removing its directory. The [shipping social client](../clients/pronto/src/lib.rs) demonstrates a dedicated crate for a larger implementation.

Pronto always opens the social feed. To build only your own view, set `ZO_FEED_STANDALONE` **at compile time**. Runtime environment variables, URL parameters and Settings cannot switch views. All targets still share platform identifiers, signing, deep links, sign-in configuration and icons until you supply your own distribution configuration.

```sh
ZO_FEED_STANDALONE=my-chat ZO_FEED_SAMPLE=1 cargo run -p zo-feed-mac
ZO_FEED_STANDALONE=my-chat scripts/ios-app clients/pronto/ios --target sim --no-sign
ZO_FEED_STANDALONE=my-chat scripts/build-canvas.sh
bun run build
```

For a connected local run use `ZO_FEED_LOCAL=1 bun run dev` and start the Mac app with `ZO_FEED_URL=http://127.0.0.1:3000 ZO_FEED_STANDALONE=my-chat cargo run -p zo-feed-mac`. Omit the sample variable. See [workspace conventions](workspace-protocol.md) before adding a new action.

## Add a Rune view

Mac, iOS and WebGPU builds use the same template registry in `clients/views/src/lib.rs`. Each entry supplies a name, a home query and a Rune tree. The shared host already handles sign-in, live updates, workspace switching, settings, search, composers, previews and thread navigation.

| View | Home query | Meaning |
| --- | --- | --- |
| Feed | `HomePage::Latest` | Social timeline with posts and replies |
| Chat | `HomePage::BySpace` | Select a Space, fetch its root posts and open replies in a thread |
| Board | `HomePage::Roots` | Group the loaded root posts by Space, with one shared pagination cursor |

Use `FeedState::spaces()` for activity order. The adapter includes `spaceActivity` on every state page, even when the current query only returns one Space's root posts. Each value is the latest visible message or reply time in Unix milliseconds. With older adapters the shared host combines activity from pages, notifications and threads it has seen.

Run the standalone [Inbox example](../clients/pronto/mac/examples/inbox.rs) with `cargo run -p zo-feed-mac --example inbox`. It opens the sample workspace, displays summaries, links to settings and threads, and shows how to page through discussions. It stays out of the shipping registry.

For an independent host, select one view at launch. Rust checks this example during `cargo test -p client-views --doc`.

```rust,no_run
use client_views::chat::Chat;
use feed_ui::{Config, run_client};

fn launch(config: Config) {
    run_client::<Chat>(config);
}
```

To register Inbox for all three hosts, run `bun run create-client inbox inbox`. Run `ZO_FEED_SAMPLE=1 ZO_FEED_STANDALONE=inbox cargo run -p zo-feed-mac`. For web, run `ZO_FEED_STANDALONE=inbox scripts/build-canvas.sh` and open `/app?sample=1` on the running gateway. Set the same build variable for iOS. Pass `--sample` when launching a debug simulator build to use sample data. An unknown standalone name stops startup.

A single-view app can call `feed_ui::run_client::<Inbox>(config)` from its host. Use `State::sample_for::<Inbox>()` in a Rune runtime test. The registry is compiled into the binary. Adding a view requires rebuilding each target.

The default `Navigation::Stack` gives a view its own home screen with shared back navigation. Feed uses `Navigation::Deck` for its responsive sidebar, columns and phone tabs. `HomePage::scope` selects the read. BySpace loads the directory with the latest page before choosing a Space. A topic filter temporarily takes precedence unless a multi-column deck filters the loaded posts locally.

Call `State::pending_in` for unsent root posts in a Space, `State::load_more` for pagination and `State::open_thread` for replies. Keep transport and retry handling in the shared host. Use `feed_ui::components` for avatars, rich post bodies, plain-text `post_summary` labels, pending submissions, widgets and mention suggestions. Use `ui-kit` directly for a theme, icons and resource cards outside the feed shell. The @ picker lists contacts (including agents) and Spaces. Workspace tags use #. Existing Zo resources render from the post's references.

## Use the headless client

### Async SDK

Use `feed-core` without Rune. Supply the web host origin and the platform's existing credential. Browser clients use a same-origin cookie. This example compiles as part of the workspace tests.

```rust,no_run
use feed_core::{Client, Problem, Scope, Server};

async fn chat(server: Server, workspace_id: &str) -> Result<(), Problem> {
    let mut client = Client::connect(server, Some(workspace_id)).await?;
    let space = client.space("general")?;
    client.read(Scope::Space(space.clone())).await?;
    client.subscribe()?;
    client.next_update().await?; // Stream opened and caught up.
    let key = client.send(&space, "Hello everyone!").await?;
    let page = client.refresh().await?;
    if let Some(post) = page.posts.iter().find(|p| p.client_id.as_ref() == Some(&key)) {
        let root = post.id.clone();
        client.reply(&root, "One more detail").await?;
        let thread = client.thread(&root).await?;
        assert_eq!(thread.root.id, root);
    }
    Ok(())
}
```

Use a real visible Space ID or unique handle in place of `general`. A requested workspace that is unavailable fails closed. Keep the returned client ID for optimistic UI, and use the server post ID when replying. `older()` extends the current page. `next_update()` waits for a hint and refreshes. Re-subscribe after stream closure, schedule occasional refreshes and persist a renewed `client.server().token` through the host's secure credential store. Sign-in, scheduling and drawing remain host responsibilities.

A failed send can remain in `submissions()`. A successful `refresh()` retries queued transport failures with the original ID. Inspect or dismiss failed items before submitting new messages. Queue and draft state is in memory and is cleared when the client is dropped. The shared Rune host also schedules retries automatically. Use the lower-level API for nonblocking UI callbacks, custom widget requests or independent read and write scheduling.

### Driving the workspace directly

`feed-core` depends on the Rust model, action protocol and sync code. It speaks to the web host for an installed workspace server. It requires no Rune runtime. The executable example in `framework/feed-core/tests/local.rs` runs three independent clients against a temporary local workspace.

1. Fetch the session with `api::session_request` and `api::parse_session`. Call `Workspace::connect` with the preferred workspace ID. Handle signed-out and unconfigured sessions before reading.
2. Call `read` with the desired `Scope`, current page and time in milliseconds. Send the returned request with `api::send` and pass the matching ticket and result to `apply`. Keep the displayed page when the result is `Ok(None)`. Use `older` and `append` to page within that scope.
3. Call `subscribe` once for the active workspace. A change event signals a fresh authenticated read. Use `updates` to coalesce hints. The host drives timers, reconnects and secure token renewal. See `framework/feed-ui/src/link.rs` for the Rune implementation.
4. Queue a `post` or `reply`. Draw pending items from `submissions()`, send the request from `retry(id)` and pass its result to `complete`. Reuse the same ID after a failed send, or call `dismiss_failed` if the user discards it. Refresh the page and any open thread after success. A live read may confirm the write before the HTTP response arrives.
5. Use `read_thread`, `finish_thread` and `apply_thread` to load a conversation. If another change arrived while reading, fetch it again. Reset the client and clear displayed content, drafts and media when changing accounts or workspaces.

Zo holds the authoritative content. The social client can cache a short-lived, account-scoped first page locally. Filtered pages and unsent chat drafts stay in memory. The server checks permissions for every action. Use the returned capabilities when showing controls. A board move changes who can access the thread when the destination Space has different membership.

## Verify locally

```sh
bun install --frozen-lockfile
bun run check:client
bun run check:integration
```

The integration check starts a loopback-only Bun process with an in-memory workspace and stops it on exit. It exercises retries, live delivery, checklist state and the same thread across all three queries. See [Maintaining the client and adapter](maintaining-clients.md) for release steps.
