# Remix Pronto with Rust and Rune

Start with the [same home screen Pronto ships](../clients/pronto/src/view.rs). Your copy shares the host that handles sign-in, Cloud selection, live updates, threads, widgets and uploads. You choose how to present the feed.

## Generate an editable client

Clone the [Pronto repository](../README.md) and run these commands from its root. The Mac preview uses Bun 1.4+, Node 22+, the repository's pinned Rust toolchain and Xcode. It opens with sample data.

```sh
bun install --frozen-lockfile
bun run remix my-feed
bun run preview:client my-feed
```

Open `clients/my-feed/view.rs`. Replace “What’s new?” with “What are you working on?” and rerun just the last command. Change `NAME` to customize the displayed title. Keep using the directory name `my-feed` to select it. Omit `ZO_FEED_STANDALONE` to see the original Pronto feed again. Only the selected personal directory compiles.

For a bigger change, try `HomePage::Roots` in place of `HomePage::Latest` to request only top-level posts when connected. Or replace the timeline with your own Rune rows and call `state.open_thread` from a press handler. Keep the stable post ID so replies appear on the original thread in Pronto.

## Use your existing Zo Cloud

To use the same gateway as Pronto on macOS, quit the preview and run the following command with sample mode unset.

```sh
env -u ZO_FEED_SAMPLE ZO_FEED_URL=https://pronto.ooo ZO_FEED_STANDALONE=my-feed cargo run --locked -p zo-feed-mac
```

Sign in with Zo if prompted and choose a configured Cloud. **Posts, replies and edits are live.** The existing adapter and your Space permissions apply. A personal view needs no new installation. If an owner just connected the Cloud, choose **Check again**. An owner handles first-time setup and must currently authorize a separately hosted app using its own Zo OAuth client ID. See [connection options](building-clients.md#connect-to-a-zo-cloud).

To try shared writes locally, start `ZO_FEED_LOCAL=1 bun run dev` in a separate terminal and use `ZO_FEED_URL=http://127.0.0.1:3000` in the command above. Point another build at the same local server to see the same records. Restarting the server clears that Cloud.

## Build and maintain your copy

The generator creates one directory and leaves the [built-in views](../clients/views/src/lib.rs) alone. `ZO_FEED_STANDALONE` selects the directory **when compiling**. The [build script](../clients/views/build.rs) includes its `view.rs` with the dependencies of `client-views`. Use lowercase names up to 32 characters, starting with a letter and using letters, digits and single hyphens between words. Existing directories are never replaced.

```sh
ZO_FEED_STANDALONE=my-feed cargo check --locked -p client-views
ZO_FEED_STANDALONE=my-feed scripts/ios-app clients/pronto/ios --target sim --no-sign
ZO_FEED_STANDALONE=my-feed scripts/build-canvas.sh
bun run build
```

For web build prerequisites and the local server, see [Pronto's platform guide](../clients/pronto/README.md#run-locally). Visit `/app?sample=1` for a preview. Rebuild the canvas without the selector to restore Pronto's web assets.

## Choose what runs in your client

A remix copies the view, including `COMPOSER_PROMPT`, which appears on the home screen, in Spaces and in the composer. The shared host provides sign-in, live updates, agent contacts, channel setup and appearance controls. A plain view starts with a neutral loading screen. The web build saves the selected directory name alongside the canvas so the gateway can render the correct title and startup screen.

[Pronto's launcher](../clients/pronto/src/lib.rs) adds its own artwork, downloads, documentation links, updater, menu bar, embedded Mac relays, iOS share destinations and simulated demo activity. To add your own behavior, register [ClientServices](../framework/feed-ui/src/services.rs) in a dedicated launcher. For example, this changes the sign-in description while retaining the default behavior everywhere else.

```rust
use feed_ui::{ClientServices, ClientView, Config, Layout, run_layout};

#[derive(Default)]
struct MyServices;

impl ClientServices for MyServices {
    fn tagline(&self) -> &'static str { "Your team inbox" }
}

fn launch<V: ClientView>(config: Config) {
    run_layout(config, Layout::of::<V>().with_services::<MyServices>());
}
```

Each window gets its own services instance. Use `State::services_mut::<MyServices>()` from event handlers. Keep network work out of `sync`, which runs during UI polling. Use `ready` for one-time startup work.

Personal builds using the bundled Apple hosts still share the host's signing configuration, bundle identity, packaged icons, deep links and gateway sign-in. Use trusted code with your account. Supply your own distribution configuration and signing before publishing an independent app.

Your home screen stays yours when you update the checkout. Rebuild to pick up framework changes. Compare your copy with the shipping view for changes you want to bring over. To retire a remix, remove its own directory. Older generated views that added a module and a `VIEWS` entry in the registry can remove those two entries and keep their existing `view.rs`.

## Add a Rune view

For another layout use `bun run create-client my-chat`, `bun run create-client team-board board` or `bun run create-client team-inbox inbox`. The default for `create-client` is Chat. `bun run create-client my-feed pronto` is equivalent to `bun run remix my-feed`. Each view supplies a name, a home query and a Rune tree.

| View | Home query | Meaning |
| --- | --- | --- |
| Feed | `HomePage::Latest` | Social timeline with posts and replies |
| Chat | `HomePage::BySpace` | Select a Space, fetch its root posts and open replies in a thread |
| Board | `HomePage::Roots` | Group the loaded root posts by Space, with one shared pagination cursor |

Use `FeedState::spaces()` for activity order. The adapter includes `spaceActivity` on every state page, even when the current query only returns one Space's root posts. Each value is the latest visible message or reply time in Unix milliseconds. With older adapters the shared host combines activity from pages, notifications and threads it has seen.

Run the standalone [Inbox example](../clients/pronto/mac/examples/inbox.rs) with `cargo run -p zo-feed-mac --example inbox`. It opens the sample Cloud, displays summaries, links to settings and threads, and shows how to page through discussions. It stays out of the shipping registry.

For an independent host, select one view at launch. Rust checks this example during `cargo test -p client-views --doc`.

```rust,no_run
use client_views::chat::Chat;
use feed_ui::{Config, run_client};

fn launch(config: Config) {
    run_client::<Chat>(config);
}
```

Pass `--sample` when launching a debug simulator build to use sample data. An unknown standalone directory stops the build.

A single-view app can call `feed_ui::run_client::<Inbox>(config)` from its host. Use `State::sample_for::<Inbox>()` in a Rune runtime test. The registry is compiled into the binary. Adding a view requires rebuilding each target.

The default `Navigation::Stack` gives a view its own home screen with shared back navigation. Feed uses `Navigation::Deck` for its responsive sidebar, columns and phone tabs. `HomePage::scope` selects the read. BySpace loads the directory with the latest page before choosing a Space. A topic filter temporarily takes precedence unless a multi-column deck filters the loaded posts locally.

Call `State::pending_in` for unsent root posts in a Space, `State::load_more` for pagination and `State::open_thread` for replies. Keep transport and retry handling in the shared host. Use `feed_ui::components` for avatars, rich post bodies, plain-text `post_summary` labels, pending submissions, widgets and mention suggestions. Use `ui-kit` directly for a theme, icons and resource cards outside the feed shell. The @ picker lists contacts (including agents) and Spaces. Cloud tags use #. Existing Zo resources render from the post's references.

For long lists, pass a keyed column, the current state, ordered post references, an estimated row height and a render function to `feed_ui::components::post_rows`. Put that column inside a scroll viewport. The [chat starter](../clients/views/src/chat.rs) reverses the order, pins the viewport to the latest message and keeps pending messages outside the virtual rows. The host displays failed writes with Retry and Dismiss.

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

Use a real visible Space ID or unique handle in place of `general`. A requested Cloud that is unavailable fails closed. Keep the returned client ID for optimistic UI, and use the server post ID when replying. `older()` extends the current page. `next_update()` waits for a hint and refreshes. Re-subscribe after stream closure, schedule occasional refreshes and persist a renewed `client.server().token` through the host's secure credential store. Sign-in, scheduling and drawing remain host responsibilities.

A failed send can remain in `submissions()`. A successful `refresh()` retries queued transport failures with the original ID. Inspect or dismiss failed items before submitting new messages. The async client keeps this queue in memory and reuses the most recent thread's reply versions on subsequent `thread()` calls. Use the lower-level API for recovery across launches, nonblocking UI callbacks, custom widget requests or independent read and write scheduling.

### Driving the Cloud directly

`feed-core` depends on the Rust model, action protocol and sync code. It speaks to the web host for an installed Cloud server. It requires no Rune runtime. The executable example in `framework/feed-core/tests/local.rs` runs three independent clients against a temporary local Cloud.

1. Fetch the session with `api::session_request` and `api::parse_session`. Call `Workspace::connect` with the preferred Cloud ID. Handle signed-out and unconfigured sessions before reading.
2. Call `read` with the desired `Scope`, current page and time in milliseconds. Send the returned request with `api::send` and pass the matching ticket and result to `apply`. Keep the displayed page when the result is `Ok(None)`. Use `older` and `append` to page within that scope.
3. Call `subscribe` once for the active Cloud. A change event signals a fresh authenticated read. Use `updates` to coalesce hints. The host drives timers, reconnects and secure token renewal. See `framework/feed-ui/src/link.rs` for the Rune implementation.
4. Queue a `post` or `reply`. Draw pending items from `submissions()`, send the request from `retry(id)` and pass its result to `complete`. Reuse the same ID after a failed send, or call `dismiss_failed` if the user discards it. Refresh the page and any open thread after success. A live read may confirm the write before the HTTP response arrives.
5. Use `read_thread`, `finish_thread` and `apply_thread` to load a conversation. If another change arrived while reading, fetch it again. Reset the client and clear displayed content, drafts and media when changing accounts or Clouds.

Use the absolute deadline returned by `updates.schedule(now, BURST_MS)`. An idle client can refresh immediately. During traffic, start at most one scheduled live refresh per 40 ms and keep one follow-up for changes received mid-read. Treat the first stream opening and every reconnect as reasons to catch up.

For interrupted sends, construct `feed_core::Outbox::new(client_name, server, session, workspace_id)` after connecting. Store `snapshot(&workspace)` under `key()` in private storage as pending writes change. Remove the entry when empty and on sign-out. Call `restore(&mut workspace, bytes)` after reconnecting with the same identity. Private storage can fail, so write through `feed_core::Shelf`. It keeps the newest snapshot for each key until the store confirms it and says when to retry. Each recovered item waits for Retry or Dismiss. A retry uses the original client ID and goes through the normal authorization checks.

The [Rune host](../framework/feed-ui/src/outbox.rs) does this automatically using the system credential store on Apple devices and session storage in the current browser tab. Recovery includes text, widget definitions and uploaded file IDs. Drafts and raw upload bytes stay in memory. Local storage can fail, so only a confirmed Cloud response establishes delivery.

Zo holds the authoritative content. The social client can cache a short-lived, account-scoped first page locally. The server checks permissions for every action. Use the returned capabilities when showing controls. A board move changes who can access the thread when the destination Space has different membership.

## Verify locally

```sh
bun install --frozen-lockfile
bun run check:client
bun run check:integration
```

The integration check starts a loopback-only Bun process with an in-memory Cloud and stops it on exit. It exercises retries, live delivery, checklist state and the same thread across all three queries. See [Maintaining the client and adapter](maintaining-clients.md) for release steps.
