# Maintaining Pronto and the Zo workspace adapter

Pronto is the first client. A Space is the shared unit of organization. One root post can appear as a feed entry, a chat message or a board card. Replies, widget state and access follow that same thread. A second view can use the same workspace installation and IDs.

## Choose the smallest change

Run `bun install --frozen-lockfile` first. Use the pinned Rust toolchain on a Mac with Xcode for the native checks.

| Change | Start here | Run from the repository root |
| --- | --- | --- |
| Layout, interactions, rendering or a new Rune view | [Client guide](rust-clients.md) and [registry](../crates/client-views/src/lib.rs) | `bun run check:client` |
| Zo API, resource lookup, grants, workspace logic or schema | [Zo requests](../packages/contracts/src/zo.ts), [web host](../apps/web/src/server/workspace.ts) and [Function](../apps/server/src/function.ts) | `bun run check:adapter` |
| A new action, response field, sync change or updated workspace behavior | [Contracts](../packages/contracts/src/studio.ts), [Rust requests](../crates/feed-client/src/lib.rs) and [client state](../crates/feed-core/src/lib.rs) | Both checks above, then `bun run check:integration` |
| A Zo release or daily compatibility alert | [Zo release checklist](zo-compatibility.md) | `bun run zo:check` |

The [integration test](../crates/feed-core/tests/local.rs) starts a temporary loopback server with an in-memory workspace. It exercises the actual Rust requests, web host, server, live stream, retry deduplication, shared checklist and replies. It uses three independent clients for the same sample identity. It cannot verify deployed OAuth, policy grants or multi-user access.

Run `bun run check:previous` before shipping an adapter or client protocol change. The [compatibility script](../scripts/check-previous.sh) extracts the reviewed pre-protocol host and Function from Git into a temporary directory, installs their pinned dependencies and runs today's Rust integration test against them. It requires the archived commit in local Git history. Desktop CI runs both adapter generations. Keep the legacy pin while those installations remain supported.

Use **Settings → Workspace health** to check the connected adapter. The browser management page shows the installed version, protocol and upgrade status. Owners can update there. [Workspace conventions](workspace-protocol.md) describe feature negotiation and what each client can rely on.

Run `bun run bench:feed` to compare full, post-only and directory-aware response sizes after one new post in a 30-post local fixture. The timing covers in-process requests, including the in-memory database and response parsing. It excludes production network and rendering costs.

Run `bun run bench:refresh` for repeated unchanged reads of 30 posts, 240 posts and a 500-message thread, plus a 30-post feed with one new post. This measures the adapter and in-memory Postgres, excluding the gateway, network and client. Compare the same fixture and runtime across revisions.

On a quiet refresh the Function checks fresh Space grants, pending agent turns and the committed feed revision together. It can reuse a matching digest for up to 90 seconds on the same instance. Keep feed mutations on the revision-tracked database. When adding fields that change independently of a write, include their current state in the check or skip digest reuse for those pages. Typing, timed widgets and agent notices already use the full read path.

Live agents and relays report online status in the feed. Routine heartbeats do not change post or directory versions. Use the management actions for precise timestamps. An idle relay poll reads its outbox and checks any owner details in the same transaction. Only changed contacts should wake readers.

Each Function instance keeps up to 2 MiB of inline Space images. Postgres omits a cached image only when its content hash matches for that Space. Keep access checks independent of this cache. When profiling production, measure repeated reads with `knownDigest`, `knownPosts` and `knownDirectory` while relays and agents are connected. Record first load separately.

## Follow a request

1. A Rune view renders a `FeedState` and calls methods on `State`. [The shared host](../crates/feed-ui/src/link.rs) drives timers, transport and redraws. [Workspace](../crates/feed-core/src/lib.rs) owns read scopes, stale response handling and queued submissions. Retry the original client ID.
2. `feed-client` encodes a client action such as `studio.post.create`. `zo-client` carries it to [the web host](../apps/web/src/server-app.ts) at `POST /api/studio/actions`. The Rust client speaks the app protocol. Keep Zo Cloud action versions and credentials out of views.
3. The host checks the session and workspace. It resolves [Zo resources](../apps/web/src/server/resources.ts) with the viewer's access and forwards workspace operations to the installed Function. [The server](../apps/server/src/core.ts) maps studio action names to workspace handlers, checks access and writes feed-specific data to a Zo Database.
4. A change on `/api/live/events` tells a client to refresh its current scope and open thread. The next authenticated read determines what that viewer can see. A live notification can arrive before the write response.

## Keep the client current

- Start with a view when you only need a different presentation. Run the [standalone Inbox](../apps/mac/examples/inbox.rs) with `cargo run -p zo-feed-mac --example inbox`. It uses sample data. For a separate UI toolkit, reuse `feed-core` directly.
- Put reusable widgets and resource rendering in the shared crates. Keep launch configuration and platform services in the hosts. If upgrading Rune, change the Rune dependencies and patches together in [Cargo.toml](../Cargo.toml), refresh the lockfile and review the diff.
- Run `bun run check:client` for the Rune pin, Rust tests and examples. Exercise the changed interaction at phone and desktop widths. Check the sample workspace and the local adapter path separately.
- Rebuild each affected target. Use `scripts/mac-app --release` for macOS, `scripts/ios-app apps/ios --target sim --no-sign` for the simulator build and `scripts/build-canvas.sh` followed by `bun run build` for web. Web host builds alone do not compile the Rust canvas. Use the existing signed release process for distribution. A presentation change needs no workspace migration.

## Keep the adapter current

1. Check whether Zo already supplies the data, permission or event. Reuse Zo identities, resources, tags and grants. Keep the mapping from local Spaces to a future Zo organizing resource behind the adapter so existing thread IDs and visibility survive.
2. For a Zo API change, follow the [release checklist](zo-compatibility.md). The web host, installed Function and local agent share [version pins](../packages/contracts/src/zo.ts) but run with different credentials. Review each affected caller. If the client response can stay stable, ship just the affected components.
3. For a client-facing change, define the wire shape in `packages/contracts` first. Update validation and handlers, Rust models and request parsing, then the view. Make new fields optional or defaultable and gate controls on available capabilities. Test old responses and older client requests. Keep existing clients usable while owners upgrade.
4. Put additive, rerunnable database changes in [schema.ts](../apps/server/src/schema.ts). Check grants and setup in [setup-core.ts](../apps/web/src/server/setup-core.ts). Run `bun run check:adapter` for the offline catalog, typechecks, tests and host build. Run `bun run check:integration` for behavior that crosses the boundary.
5. The web build [bundles the Function](../apps/server/scripts/template.ts) and computes `SERVER_DIGEST`. Setup derives an install mark from that digest and `SETUP_REVISION`. Bump the revision for installer-only changes that existing workspaces need, such as revised grants. A new Function bundle already changes the digest. Never edit generated templates.
6. Ship the backward-compatible host and installer first. Open the test workspace feed as its owner. Check **Settings → Workspace health** for the new adapter version. For a manual upgrade choose **Update** or **Resume**. Verify **Ready**, existing threads, permitted and denied reads, a write and live delivery. Track and remove all test data. Distribute dependent clients once the older installation path is safe. Rebuild the local agent separately if its calls changed.

### Automatic adapter updates

The production gateway checks for routine updates after a signed-in owner reads the feed on web, Mac or iOS. The [updater](../apps/web/src/server/auto-update.ts) runs in the background using that session. One successful upgrade serves every member of the workspace. Workspaces without an active owner keep their existing Function until an owner returns.

The gateway checks Zo ownership and the installed configuration, stages the new Function and verifies an owner feed read before switching the website route. It checks the published version and attempts to restore the prior deployment if verification fails. Concurrent releases use Zo revision checks. Each gateway instance throttles repeat checks for the same person and workspace for 15 minutes. Short-lived sessions defer until a later read.

Automatic updates preserve the client list, database, grants, files and agent guide. New permissions, changed workspace resources, unfinished migrations and changes to the guide still use manual setup. Keep database changes additive because switching back to an older Function cannot undo data changes. For a release that requires manual intervention, set `ZO_FEED_AUTO_UPDATE=0` on the production host before deploying. Remove the override and redeploy to resume. Local and preview builds never run background upgrades.
