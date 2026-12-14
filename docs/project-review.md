# Project review · December 2026

The largest measured improvement is in the server tests. The most important remaining release issue is how to move installations that already have active relays.

## Local measurements

| Check | Before | After |
| --- | ---: | ---: |
| Server test suite | 27.29 s for 69 tests | 2.62 s for 70 tests |
| Server test peak resident memory | 7.68 GB | 1.77 GB |
| Web host bundle | 2.10 MB | 1.53 MB |
| Embedded Zo Function source | about 892 KB | 466 KB |

These are individual runs on the same development machine. Use `/usr/bin/time -l bun test --cwd adapter/server` on macOS and `bun run build` at the repository root to repeat them. The host bundle includes the Function source. The two size reductions overlap. Browser download size, frame rate and live Zo latency were outside these measurements.

## What changed

- [Server tests](../adapter/server/test/workspace.ts) share one in-memory Postgres instance. Each workspace runs its own migrations in a separate schema. The migration tests still open two workspaces at once.
- [Feed reads](../adapter/server/src/core.ts) fetch independent inputs concurrently, index external grants by Space, and request the page and notifications in one database transaction. Runner polling records the heartbeat and claims the oldest eligible work in the same transaction.
- [Resource previews](../adapter/web/src/server/resources.ts) share one six-second deadline across the whole reply. A simulated stall with 120 uncached resources started 12 requests, aborted all 12 at the deadline and skipped the remaining 108. A subsequent successful lookup recovered. Repeated failures no longer extend the ten-minute cache lifetime.
- [The Rust model](../framework/feed-model/src/lib.rs) indexes visible roots once per filtered list. [Native transport](../framework/zo-client/src/transport.rs) reuses connections with per-request credentials. Image handling uses the existing Base64 library.
- [The Function template](../adapter/server/scripts/template.ts) builds in memory and uses a [smaller contracts entry point](../contracts/api/src/feed.ts). The public contracts entry point still works.
- Removed a test for the retired Base64 decoder, a call that silently swallowed an unsupported action, and assertions tied to landing copy, CSS names and JavaScript symbols. Retained checks for escaped session data, permissions, file handling and setup. Added the existing channel tests to CI.

## Zo compatibility

- [Website listing](https://www.zo.computer/docs/references/api/actions/zo.website.list/v1) returns a structured custom hostname and paginated results. Discovery follows cursors. Visitor links use active domains. Authenticated workspace calls use the generated hostname.
- [Agent session history](https://www.zo.computer/docs/references/api/actions/zo.agent_session.history/v1) returns the newest items first and can split a turn across pages. The server matches a queued message to the input's message ID before publishing its reply.
- Concurrent Function runs now keep their Zo clients separate. Guest Space selection is checked against the server's active guest turns. The bundled server was exercised with simulated requests. No workspace was accessed or upgraded.

## Live updates

The [shared UI](../framework/feed-ui/src/link.rs) now subscribes to the [event stream](../framework/zo-sync/src/lib.rs) for the selected workspace. A hint triggers authenticated reads of the feed and the open thread. Changes arriving within 120 ms share a refresh, and hints during a read trigger a follow-up. Each read can use its own digest to avoid transferring unchanged content.

The [web host](../adapter/web/src/server/live.ts) sends hints immediately for writes through the same process. For other writes, listeners in one process share a workspace change check every two to eight seconds. The interval grows during idle periods. Separate web processes each run their own check. This costs a stream per open app and extra lightweight change checks. A connected, idle app checks the full feed every minute. If the stream drops, it retries the connection and falls back to 15-second reads. A visible post waiting for an agent triggers checks every three seconds because reads collect completed Zo replies.

In a local, in-memory workspace, one post took 6 ms from the start of the write to receipt of the stream hint. This excludes the client delay, subsequent read, rendering and production network latency. The next useful measurement is time from submitting a post to its first visible frame on a second device, with each client connected to a different web process.

## Posting, startup and scrolling

- [Posts and replies](../framework/feed-ui/src/link.rs) appear locally while the write is in flight. Attachments finish uploading first. Retry uses the same client ID, and a live update can confirm a post before the original request returns. Pending cards live in memory until the workspace changes or the app closes.
- A [startup snapshot](../framework/feed-client/src/snapshot.rs) can show the latest page for up to five minutes after a successful read. It requires a matching signed-in person, server and ready workspace. The browser uses session storage. Native apps encrypt the snapshot using a key derived from the saved sign-in. Contact lists, channel settings and notification history come from the fresh read. The app skips snapshots over 2 MiB.
- [Long feeds and threads](../framework/feed-ui/src/screens.rs) render nearby rows with a small buffer. [Photo loading](../framework/feed-ui/src/photos.rs) starts as cards mount and only outstanding decodes are polled. A headless test scrolled a 150-post photo feed to row 125, verified that image requests followed the scroll, and checked that a new post at the top preserved the visible row's position.
- [Incremental reads](../adapter/server/src/envelope.ts) reuse unchanged post bodies in the order the server authorizes. In a local 30-post feed, a single reaction produced a 5,510-byte JSON response compared with 36,022 bytes for the full page. This excludes request sizes and compression. The server still reads the page and returns its metadata. A missing version triggers a full read. Older clients and servers can still exchange full pages.

## Remaining work, in priority order

1. **Protect live integrations during an upgrade.** [The legacy copy](../adapter/server/src/move.ts) transfers core feed records. Cleanup now retains the source if it contains external agents, channels, contacts, published Space sites, MCP events or subscriptions. Those records will still be absent in the destination. Before upgrading an affected installation, add a handoff that pauses delivery, reconciles pending work and verifies that restarting does not send a message twice. Test an interruption at each step.
2. **Verify resource visibility changes.** The client periodically forces a fresh read for feed pages with Zo references because [resource lookup](../adapter/web/src/server/workspace.ts) happens after the server computes the digest. Verify revocation and restoration in an open thread and on a Space page when no post changes.
3. **Profile long feeds on devices.** Compare frame time, memory and image requests on long text and photo feeds. Decoded images can accumulate during extended scrolling. Measure memory before deciding how many to retain.
4. **Separate channel delivery from feed logic.** [The core server](../adapter/server/src/core.ts) contains over 6,000 lines. Start with channel snapshot queries and delivery state transitions. Keep membership decisions and the transaction boundary explicit. Preserve the existing end-to-end relay tests while moving code.

## Verification

All 116 Bun tests and 58 Rust tests passed. All TypeScript packages typechecked. The web and release canvas builds, Rune pin check, Rust workspace tests, WebAssembly and iOS target checks passed. The local database serializes transactions, so the polling tests do not measure contention between independent Zo database connections. No device performance run or live relay delivery was performed.
