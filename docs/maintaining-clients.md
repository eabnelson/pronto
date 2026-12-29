# Maintaining Pronto and the Zo Cloud adapter

Pronto is the first client. A Space is the shared unit of organization. One root post can appear as a feed entry, a chat message or a board card. Replies, widget state and access follow that same thread. A second view can use the same Zo Cloud installation and IDs.

## Upgrade an existing checkout

Run commands from the repository root. Keep local secrets out of Git. If you previously created `apps/web/.env.local`, move it to `adapter/web/.env.local` without overwriting an existing file. Run `bun install --frozen-lockfile` to refresh workspace links. Rebuild generated browser assets with `scripts/build-canvas.sh`, then run `bun run build`.

| Previous source | Current source |
| --- | --- |
| `apps/web`, `apps/server` | `adapter/web`, `adapter/server` |
| `packages/channels`, `packages/local-agent`, `packages/media-metadata` | Same package names under `adapter/` |
| `packages/contracts`, `packages/live`, `packages/coordination` | `contracts/api`, `contracts/live`, `contracts/coordination` |
| `crates/client-views` | `clients/views` |
| Other `crates/*` | Same crate names under `framework/` |
| `apps/mac`, `apps/ios`, `apps/canvas` | Same platform names under `clients/pronto/` |

Existing Cargo and Bun package names are unchanged. Update scripts and IDE paths that refer to source directories. The [social home](../clients/pronto/src/view.rs) uses the same view interface as the [developer templates](rust-clients.md). The move requires no database migration, new grants or Cloud reset.

## Choose the smallest change

Run `bun install --frozen-lockfile` first. Use the pinned Rust toolchain on a Mac with Xcode for the native checks.

| Change | Start here | Run from the repository root |
| --- | --- | --- |
| Layout, interactions, rendering or a new Rune view | [Client guide](rust-clients.md) and [registry](../clients/views/src/lib.rs) | `bun run check:client` |
| Zo API, resource lookup, grants, Cloud logic or schema | [Zo requests](../contracts/api/src/zo.ts), [web host](../adapter/web/src/server/workspace.ts) and [Function](../adapter/server/src/function.ts) | `bun run check:adapter` |
| A new action, response field, sync change or updated Cloud behavior | [Contracts](../contracts/api/src/studio.ts), [Rust requests](../framework/feed-client/src/lib.rs) and [client state](../framework/feed-core/src/lib.rs) | Both checks above, then `bun run check:integration` |
| A Zo release or a review of new Zo capabilities | [Zo release checklist](zo-compatibility.md) | `bun run zo:check` |

`bun run check:integration` runs two local checks. The [TypeScript demo](../adapter/web/scripts/demo-client.ts) uses three simulated people to check that a chat reply appears on the original feed post and a Viewer can read the thread but cannot reply. The [Rust integration test](../framework/feed-core/tests/local.rs) starts a temporary loopback server and connects three clients as the same sample person. It exercises live delivery, retry deduplication, shared checklists and replies. Both use in-memory Clouds. Deployed OAuth and Zo policy grants need separate verification.

Run `bun run check:previous` before shipping an adapter or client protocol change. The [compatibility script](../scripts/check-previous.sh) extracts the reviewed pre-protocol host and Function from Git into a temporary directory, installs their pinned dependencies and runs today's Rust integration test against them. It requires the archived commit in local Git history. Desktop CI runs both adapter generations. Keep the legacy pin while those installations remain supported.

Use **Settings → Cloud health** to check the connected adapter. The browser management page shows the installed version, protocol and upgrade status. Owners can update there. [Client conventions](workspace-protocol.md) describe feature negotiation and what each client can rely on.

The [Pronto demo](../clients/pronto/README.md#try-the-guided-demo) exercises the UI with a fictional Cloud. Run `bun run check:demo` for the guided activities, simulated replies, resource previews, session isolation, setup and remix generator. The regular client and adapter CI suites include these tests. Add activities in `clients/pronto/canvas/demo.json` and their handlers in `clients/pronto/src/tour.rs`. Keep scripted content inside the Pronto launcher. After changing Rust, run `scripts/build-canvas.sh` and `bun run build` before testing `/demo`. Verify that **Ask Muse** creates one shared checklist on `/demo`. On `/`, check that the feed loads without the guide and keeps sample edits when you change the theme.

Run `bun run bench:live` for 100 messages between two simulated members over loopback HTTP. After 35 warmups, each sample waits for both the send response and the recipient's incremental read triggered by a live hint. The check verifies the ID, text and absence of the sender's private retry ID. The Rust integration test also replaces the stream after 20 concurrent sends and checks that each message appears once.

For a release latency check, use two signed-in devices in the test Cloud. Time from Send on one device to the first frame showing the message on the other. Record the median and 95th percentile, then repeat while sending a burst, switching Spaces and reconnecting after network loss. Check IDs for gaps and duplicates, verify that a Viewer cannot post and remove the test content. The local benchmark excludes production Zo calls, device scheduling and rendering.

Run `bun run bench:feed` to compare full, post-only and directory-aware response sizes after one new post in a 30-post local fixture. The timing covers in-process requests, including the in-memory database and response parsing. It excludes production network and rendering costs.

Run `bun run bench:refresh` for repeated unchanged reads of 30 posts, 240 posts and a 500-message thread, plus a 30-post feed with one new post. This measures the adapter and in-memory Postgres, excluding the gateway, network and client. Compare the same fixture and runtime across revisions.

On a quiet refresh the Function checks fresh Space grants, pending agent turns and the committed feed revision together. It can reuse a matching digest for up to 90 seconds on the same instance. Space reads include unexpired typing activity for that Space in the check. Other readers keep their cached digests. Keep feed mutations on the revision-tracked database. When adding fields that change independently of a write, include their current state in the check or skip digest reuse for those pages. Timed widgets and agent notices use the full read path.

For an initial `studio.state.read`, the web gateway accepts `feedFirst: true` beside `input`. It can return posts before the agent directory and resource checks finish. While `value.data.previewsPending` is true, display only the returned labels and posts. Follow up with a normal full read, omitting the digest, row versions and directory version so Zo can fill in authorized details. Only save the completed response as a startup snapshot. Older gateways ignore the flag and return a complete page.

The live feed holds the newest 30 items across every Space, replies included. Never treat it as the full contents of a Space or profile. Those tabs, and profile columns in a deck, each read `Scope::Profile` with their own cursor and merge the result with the live feed. See [`pages.rs`](../framework/feed-ui/src/link/pages.rs). Visible pages are read again after each live feed read, and two recently closed ones stay in memory.

A post with files leaves the composer at once. [`uploads.rs`](../framework/feed-ui/src/link/uploads.rs) sends its files and then the post, each step starting the next from the reply rather than from a window update, so the work continues when a phone stops drawing or the person switches Clouds. Until the files are in the Cloud, `Submission::waiting_files` keeps `retry` from sending an incomplete post. The iPhone share sheet has no access to the app’s memory, so it leaves a note of each post in the shared Keychain. [`shares.rs`](../framework/feed-ui/src/shares.rs) turns that note into a timeline card, and into a retry if the sheet was cut off. Change its fields together with `PendingShare` in [`ShareGateway.swift`](../clients/pronto/ios/ShareExtension/ShareGateway.swift).

The shared UI keeps up to four inactive Cloud views in memory for five minutes, including navigation, the primary scroll offset and a bounded set of decoded images. A return starts a fresh read even when the view is already on screen. Only reuse a view for the same origin, signed-in person and ready Cloud. After the active feed settles, the Latest view can preload two other ready Clouds one at a time. These requests also set `preload: true` to skip automatic adapter upgrades. They open no live subscription.

Mac notifications run independently of view caching. The selected Cloud supplies notifications through its normal feed while the window is visible and focused. On blur or hide, Pronto drops the stream and checks on the hour. Returning to the window reconnects and requests a fresh read. For every other ready Cloud, the Mac client seeds the inbox and checks Activity on the hour with an authenticated `studio.state.read` using `postFilter: "activity"`, `feedFirst: true` and `preload: true`. It keeps a separate unread count and recent notification IDs per Cloud. The first read seeds the count silently. A banner click must match the gateway, signed-in reader and a ready Cloud before the client can switch views, open the destination and mark that notification read. Signing out drops the subscriptions and counts.

Live gateway connections share one change watch per Cloud and gateway instance. Local Function commits wake waiting readers immediately. When the Function detects another instance writing, its waiting readers share one extra cursor check every 250 ms, slowing to once a second after a second of quiet. Checks stop when the last listener leaves or after four seconds of quiet. The first remote write after idle can still wait for the normal four-second renewal. Older or saturated installations use the gateway’s polling fallback.

Local runners and channel relays negotiate hourly idle checks with the adapter by sending `hourly: true` on their normal authenticated polls. Only a matching response enables the delay. Older installations retain fast checks. Busy runners continue to poll, and activity keeps checks fast for a minute. A local trigger or completed channel turn touches an empty file under `~/.config/pronto-wake` keyed by a hash of the endpoint so peers on the same Mac can check their own queues. Messages, credentials and routing decisions stay out of the file. The iMessage relay keeps scanning locally and rechecks settings before forwarding a cached match.

While a Zo agent is answering a channel message, and for a minute after, the adapter keeps that relay on fast checks. Each check collects a finished answer and returns it in the same response, so delivery does not depend on someone opening the feed.

Other remote mentions, outbox deliveries and background notifications can wait until the next hour. If a turn and its relay are on different machines, each stage can incur that delay. The adapter allows 90 minutes from turn creation for hourly local agents, compared with 30 minutes for other local agents. It considers an hourly runner or relay heartbeat current for 62 minutes. Muse keeps its separate 24-hour windows for both turn expiry and online status.

Deploy the adapter before updating the clients. Rebuild installed CLI bundles and the Mac app, including its bundled channel helper. Older running clients can still keep the database and Function awake.

Live agents and relays report online status in the feed. Routine heartbeats do not change post or directory versions. Use the management actions for precise timestamps. An idle relay poll reads its outbox and checks any owner details in the same transaction. Only changed contacts should wake readers.

Each Function instance keeps up to 2 MiB of inline Space images. Postgres omits a cached image only when its content hash matches for that Space. Keep access checks independent of this cache. When profiling production, measure repeated reads with `knownDigest`, `knownPosts` and `knownDirectory` while relays and agents are connected. Record first load separately.

## Follow a request

1. A Rune view renders a `FeedState` and calls methods on `State`. [The shared host](../framework/feed-ui/src/link.rs) drives timers, transport and redraws. [Cloud](../framework/feed-core/src/lib.rs) owns read scopes, stale response handling and queued submissions. Retry the original client ID.
2. `feed-client` encodes a client action such as `studio.post.create`. `zo-client` carries it to [the web host](../adapter/web/src/server-app.ts) at `POST /api/studio/actions`. The Rust client speaks the app protocol. Keep Zo Cloud action versions and credentials out of views.
3. The host checks the session and Cloud. It resolves [Zo resources](../adapter/web/src/server/resources.ts) with the viewer's access and forwards Cloud operations to the installed Function. [The server](../adapter/server/src/core.ts) maps studio action names to Cloud handlers, checks access and writes feed-specific data to a Zo Database.
4. A change on `/api/live/events` tells a client to refresh its current scope and open thread. The next authenticated read determines what that viewer can see. A live notification can arrive before the write response.

## Keep the client current

- Start with `bun run remix my-feed` for a personal copy of the production view. After pulling updates, compare `clients/my-feed/view.rs` with `clients/pronto/src/view.rs` and incorporate the home screen changes you want. Shared framework updates apply on rebuild. Check the selected view with `ZO_FEED_STANDALONE=my-feed cargo check --locked -p client-views`. CI builds a fresh copy of Pronto for WebAssembly on each change. For a separate UI toolkit, reuse `feed-core` directly.
- Put reusable controls, agent connections and resource rendering in the shared crates. Keep product defaults in the [view](../clients/pronto/src/view.rs) and register product integrations in the [launcher](../clients/pronto/src/lib.rs). Test the same view with and without its services. For web changes, build a standalone canvas and then the default canvas, running `bun run build` after each. Check the title and splash on both.
- If upgrading Rune, change the Rune dependencies and patches together in [Cargo.toml](../Cargo.toml), refresh the lockfile and review the diff.
- Run `bun run check:client` for the Rune pin, Rust tests and examples. Exercise the changed interaction at phone and desktop widths. Check the sample Cloud and the local adapter path separately.
- Rebuild each affected target. Use `scripts/mac-app --release` for macOS, `scripts/ios-app clients/pronto/ios --target sim --no-sign` for the simulator build and `scripts/build-canvas.sh` followed by `bun run build` for web. Web host builds alone do not compile the Rust canvas. Use the existing signed release process for distribution. A presentation change needs no Cloud migration.

## Build and release the web client

1. From a clean shell with `ZO_FEED_STANDALONE` unset, run `scripts/build-canvas.sh` and `bun run build`. Check that `adapter/web/public/app/app_bg.wasm` and `apps/web/api/index.mjs` exist. Both files are generated and ignored by Git. Include both in the CLI upload. Vercel discovers the API entry before running the remote build.
2. Deploy from the repository root with the existing linked Vercel project. The configured project root is still `apps/web`. Its [deployment configuration](../apps/web/vercel.json) installs from the repository root and [stages the API and static assets](../scripts/stage-web.sh). Keep parent-directory access enabled. The [upload exclusions](../.vercelignore) omit native sources and local credentials. The build fails if the upload lacks the prebuilt canvas. Use `bash scripts/stage-web.sh` to check this locally before deploying.
3. Check the production home page, sample page, sign-in and an authorized feed read on the test Cloud. Confirm Cloud health and an existing thread before distributing dependent native builds. A web rollback changes the gateway and browser app. A Function already installed in Zo has a separate deployment lifecycle.

## Release the native apps

Start from the tested commit on `main`. Check the web release and Cloud compatibility first. Keep signing identities, provisioning profiles and release credentials outside the repository.

- **Mac.** Push a new `v0.1.<number>` tag on the release commit. Dispatch the [Mac release workflow](../.github/workflows/mac-release.yml) on that tag and complete the `release` environment review. Check the signed and notarized disk image through [the public download](https://pronto.ooo/download). Compare its SHA-256 with the release checksum and run `xcrun stapler validate` on the disk image. After the five-minute cache refresh, run `curl -fsSL -A 'ureq/3.6.0' https://pronto.ooo/download/appcast.xml` and check that [the stable feed](https://pronto.ooo/download/mac.xml) reports the same version, build and tag-specific DMG. Released Rust clients use the default ureq user agent. Keep the original URL routed to the separate signed feed for Sparkle and unknown clients. If the workflow changes the tag, build numbering, publisher or checksum format, update the feed validation and tests together.
- **iPhone and iPad.** On a Mac configured for distribution, use [scripts/ios-testflight](../scripts/ios-testflight) with `--no-upload` for validation only. Run the script without that flag to sign, validate and upload the next build. The app and `.share` extension need separate App Store profiles signed by the same identity. The script searches Xcode’s profile directories or accepts `PROVISIONING_PROFILE` and `SHARE_PROVISIONING_PROFILE`. Both targets use the host’s Keychain access group. Run [scripts/check-ios-share](../scripts/check-ios-share) on macOS after `bun run check:adapter` to exercise the Swift gateway against the in-memory Cloud. Test sharing a link and a photo to a writable Space on a signed-in device. Confirm that signing out disables posting. In App Store Connect, verify processing, beta approval and availability to the external group before announcing the [TestFlight build](https://testflight.apple.com/join/MqxUvxr3).
- **Public docs.** Edit `adapter/web/content/docs`. Run `bun run check:adapter`. The [documentation workflow](../.github/workflows/documentation.yml) publishes verified changes on main. Compare each `/docs` page and its Markdown version with the generated output. Documentation-only changes can ship independently of the native binaries and the installed Zo Function.

### Test a Mac update

Stable Mac builds from 0.1.2013 read the [stable feed](https://pronto.ooo/download/mac.xml) directly. The updater checks the published checksum, Developer ID team, notarization, bundle identity and version before staging. It checks the staged app again on launch, then exchanges the bundles and starts the new executable. Pronto Next, sample sessions and headless renders skip automatic updates.

To test two published releases, set `MAC_PREVIOUS_APP` to the path of an older signed app and `MAC_UPDATE_VERSION` to the newer version without a leading `v`. Run `cargo test --locked -p social-feed signed_restart -- --ignored`. This downloads the public installer, exercises rollback and renders a sample with the updated app using disposable copies. For an offline run, also set `MAC_UPDATE_DMG` to the downloaded disk image with its `.sha256` file alongside.

## Keep the adapter current

1. Check whether Zo already supplies the data, permission or event. Reuse Zo identities, resources, tags and grants. Keep the mapping from local Spaces to a future Zo organizing resource behind the adapter so existing thread IDs and visibility survive.
2. For a Zo API change, follow the [release checklist](zo-compatibility.md). The web host, installed Function and local agent share [version pins](../contracts/api/src/zo.ts) but run with different credentials. Review each affected caller. If the client response can stay stable, ship just the affected components.
3. For a client-facing change, define the wire shape in `contracts/api` first. Update validation and handlers, Rust models and request parsing, then the view. Make new fields optional or defaultable and gate controls on available capabilities. Test old responses and older client requests. Keep existing clients usable while owners upgrade.
4. Put additive, rerunnable database changes in [schema.ts](../adapter/server/src/schema.ts). Check grants and setup in [setup-core.ts](../adapter/web/src/server/setup-core.ts). Run `bun run check:adapter` for the offline catalog, typechecks, tests and host build. Run `bun run check:integration` for behavior that crosses the boundary.
5. The web build [bundles the Function](../adapter/server/scripts/template.ts) and computes `SERVER_DIGEST`. Setup derives an install mark from that digest and `SETUP_REVISION`. Bump the revision for installer-only changes that existing Clouds need, such as revised grants. A new Function bundle already changes the digest. Never edit generated templates.
6. Ship the backward-compatible host and installer first. Open the test Cloud feed as its owner. Check **Settings → Cloud health** for the new adapter version. For a manual upgrade choose **Update** or **Resume**. Verify **Ready**, existing threads, permitted and denied reads, a write and live delivery. Track and remove all test data. Distribute dependent clients once the older installation path is safe. Rebuild the local agent separately if its calls changed.

### Space pictures

Zo refuses a Function reply over about 1 MB, so feed responses never carry an uploaded picture's bytes. `avatarUrl` holds an address such as `/api/studio/avatars/<space>?studio=<workspace>&v=<hash>`, relative to the web host and read with the same sign-in as the feed. The [web host](../adapter/web/src/server/files.ts) asks the Function for that one picture through `cloud.space.avatar.read`, which checks that the reader can see the Space. A new picture has a new address, so clients can keep a copy for good. Set a picture by sending its bytes as before. Sending the address back in an edit leaves the picture as it is.

### Automatic adapter updates

The production gateway checks for routine updates after a signed-in owner reads the feed on web, Mac or iOS, including when the installed Function fails to answer. A fault that breaks the feed therefore cannot block the release that fixes it. The Function must still answer `/health`. Otherwise use **Update** or **Resume**. The [updater](../adapter/web/src/server/auto-update.ts) runs in the background using that session. One successful upgrade serves every member of the Cloud. Clouds without an active owner keep their existing Function until an owner returns.

The gateway checks Zo ownership and the installed configuration, stages the new Function and verifies an owner feed read before switching the website route. It checks the published version and attempts to restore the prior deployment if verification fails. Concurrent releases use Zo revision checks. Each gateway instance throttles repeat checks for the same person and Cloud for 15 minutes. Short-lived sessions defer until a later read.

When [Zo returns a background run](https://www.zo.computer/docs/references/api/actions/zo.function.invoke/v1.md), keep the original `run_id` for every `zo.function.get_run` request. The poll response uses `id` and `state`. For update verification, wait for `succeeded` and `result_available` before checking the feed response. A migration only needs to know that the copy succeeded. Keep its run ID in the setup cursor across pending polls so resuming setup continues the same copy.

Automatic updates preserve the client list, database, grants and attachments. On a verified owner read, Pronto also checks the Knowledge guide, even if the Function is current. Only a known default guide or a managed section with an intact checksum can be refreshed. Keep personal notes outside the markers. Unknown text, edited sections and deleted files are left alone. New permissions, changed resources and unfinished migrations still use manual setup. Keep database changes additive because switching back to an older Function cannot undo data changes. For a release that requires manual intervention, set `ZO_FEED_AUTO_UPDATE=0` on the production host before deploying. Remove the override and redeploy to resume. Local and preview builds never run background upgrades.

## Publishing the two documentation sites

- **Client help** lives in `adapter/web/content/docs`. [Pronto docs](https://pronto.ooo/docs) explain the shipped app. The generator fills the tool table from the server’s MCP definitions and checks interactive reply examples against the contract.
- **Developer guides** come from the layer READMEs, architecture and the guides in `docs/`. The [page list](../adapter/web/src/pages/developers.ts) sets their order on [Building clients on Zo](https://zo.pronto.ooo). Update the behavior table in the client protocol when adding a feature.
- **Generated reference** comes from the [generator](../adapter/web/scripts/generate-docs.ts). Use `bun run docs:build` to inspect both JSON bundles in `dist/docs`. Each contains HTML, Markdown, a capability manifest, an agent index and the combined guide. Rust examples in the quickstart compile as documentation tests for `client-views`.
- **Publication** runs on pushes to main. A read-only job validates the sites, then a separate publisher commits only the two JSON files to the `published-docs` branch. A stale run cannot replace a later main build. No hosting token is required. The gateway caches each site separately and keeps the last verified copy or its bundled fallback during outages. Allow several minutes for upstream caches. Compare the `revision` in each site's `/capabilities.json` with the main SHA. Rerun the workflow to repair a missed deployment. Revert the source change on main to roll back.
- **Agent guidance** uses the installed server’s guide and current client links. An agent instruction change refreshes the reference version during an owner session. The generated Cloud guide is available at [the client’s Cloud guide URL](https://pronto.ooo/docs/workspace.md). Changes to the installer or routing still require a gateway release. Publishing documentation never ships new app binaries or grants.
