# One Zo Cloud, several clients

Use these conventions when creating a view or connecting an independent client. The Cloud owns the records and grants. The client controls ordering, interaction and visual design.

| Cloud record | Feed | Chat | Board | Identity rule |
| --- | --- | --- | --- | --- |
| Space | Project or group | Channel | Column | Keep the Space ID through renames |
| Root post | Post | Message | Card | Keep the server post ID |
| Reply | Comment | Thread message | Discussion | Set `parentId` to the post being answered and retain the returned `rootId` |
| Native widget | Poll or checklist | Interactive message | Card control | Mutate the same widget ID and respect shared or personal mode |
| Zo resource | Reference card | Shared resource | Linked item | Preserve the resource reference and resolve as the viewer |
| Person or agent | Author | Sender | Contributor | Use the actor ID and kind |
| Zo tag | Topic | Filter | Label | Reuse Cloud tag IDs |

Move a thread by changing its Space through the adapter. Recheck destination access and preserve the root and replies. Keep Space IDs stable if Zo introduces a native grouping resource. The adapter can map both IDs. The mention picker uses people, agents and Spaces. Tags and embedded resources use their own representations.

## Read and write rules

An imported activity can carry `via.kind = "zo_activity"` and `via.activity = { sourceId, revision }`. Resolve the source from the viewer's directory or the post's visible Function references. Show its name with an activity label only on the matching unedited root revision. Keep `author` as the authenticated publisher for permissions and notifications. A mention alone never establishes attribution. The ordinary post creation API does not accept client-supplied attribution.

- The session lists ready installations. Scope all client state and credentials to the current account and Cloud. The [Rust SDK](rust-clients.md) implements the common read and write flow.
- `studio.state.read` returns a viewer-specific page. Use latest for a feed, root posts for a board, or roots and a Space ID for chat. A page normally contains 30 entries. Pass its opaque cursor to load older entries.
- For a faster first page, the web gateway accepts `feedFirst: true` beside `input` on a full `studio.state.read`. If `value.data.previewsPending` is true, show the returned posts and labels while you repeat the read without `feedFirst`, `knownDigest`, `knownPosts` or `knownDirectory`. Wait for that complete response before saving a startup snapshot. Older gateways can return a complete page on the first read.
- For a complete thread, send `studio.post.thread.read` with `postId` and `"conversation": true`, as the Rust client does. Without the flag the adapter reads the first 500 posts including the root. The response lists replies oldest first, at every depth. Use `parentId` to reconstruct nesting. The root’s `replies` count includes all descendants. On other posts it counts only direct replies.
- `studio.post.create` accepts a fresh client ID per logical submission. Reuse that ID after a lost response. Only the author receives the retry ID. A live read can confirm a write before its direct response.
- A saved post can have a failed agent request. Show each `agentReplies` entry with `state: "failed"` on that post, using the agent’s `name` and optional `reason`. Successful answers arrive as ordinary replies. If Zo rejects an oversized message, keep the original post and let the author tag the agent in a new, shorter root post with a fresh client ID.
- An unedited agent reply with `via.kind = "agent"` can include `via.repliedAt` (the transcript reply time) and `via.sessionModel` (the model Zo reported for the session). Both are optional. Keep `createdAt` for feed ordering and as the display fallback. The session model can change between turns. Keep the post author as the identity that answered.
- Keep typing, queued drafts and widget answers separate. A typing pulse carries only the Space ID. The adapter checks write access, stores one short-lived presence row per person in the Cloud, and shows names only in authorized Space reads. A pulse lasts six seconds. Sending clears it and later pulses prune expired rows. No message text travels with a pulse.
- `/api/live/events` carries change hints. Re-read through the authenticated endpoint on opening and reconnecting. A single hint can cover many writes. Content changes refresh the active page and open thread. Typing hints carry no identity and clients outside chat can skip them. Keep one follow-up read if a change arrives during a request.

## Space activity and notifications

Use `spaceActivity` to order Spaces even on a filtered page. It maps readable Space IDs to the latest post or reply time in Unix milliseconds. An empty map means there is no recorded activity. If an older adapter omits the field, the [Rust client](rust-clients.md) infers activity from what it has seen for the current account and Cloud.

An Activity notification can include `bodyMentions` for names in its plain-text `body`. Each pair gives a start byte offset and an exclusive end byte offset in UTF-8. Validate the ranges against the original body before highlighting. An empty array means no names were tagged in the excerpt. When the field is absent, displaying plain text is safe.

## Capabilities and compatibility

The [contract](../contracts/api/src/workspace.ts) declares the adapter protocol version, optional features and the maximum live history window. The Function advertises the protocol in health and feed responses. In Rust, check `feed.protocol.supports(Feature::Typing)` before sending a typing action. Feature availability and a particular person's permission are separate checks.

| Feature | Client behavior |
| --- | --- |
| `spaces`, `threads` | The common conversation model |
| `nativeWidgets`, `sharedWidgets` | Render and update widget state in the Cloud |
| `agentTurns`, `resourceReferences` | Show agent work and viewer-specific Zo resources |
| `typing` | Throttled typing pulses in writable chat Spaces |
| `directoryDelta` | Reuse the authorized actors, agents and topics when the directory version matches |
| `threadDelta` | Request only changed reply bodies using held post versions |
| `historyWindow` | Revalidate loaded history in the same query, up to 240 entries |
| `sealedPush` | Register a per-device sealed push handle and AES-256-GCM key (`cloud.push.*`) and sync read watermarks (`cloud.seen.update`) |

Missing or unfamiliar protocol versions disable version-specific features. Legacy installations still handle ordinary reads, posts and replies. A legacy adapter may return a full page and reset older history on refresh. A rejected history request drops the expanded window for the next read.

The adapter computes digests after access checks. An unchanged digest keeps the current page. When a response contains null post or reply slots, fill each slot only from the version the response names. Replace page membership and order with the server's answer. Remove moved, deleted or revoked items even from the buffered posts awaiting display. Discard incomplete deltas and fetch again without held versions.

## Evolving the protocol

1. Add a feature name in `contracts/api/src/workspace.ts` and its action or wire shape in `contracts/api/src/studio.ts`. Retain the protocol version for additive changes. Introduce a new version only with an explicit migration plan.
2. Run `bun run generate:contract`. Review and commit the generated Rust feature enum, version and limit with the contract. Complex post, widget and permission models stay hand-written.
3. Exercise missing, unknown and supported feature responses in `framework/feed-core/tests/workspace.rs`. Test new authorization rules against multiple callers in `adapter/server/test/server.test.ts`. Run the client, adapter, integration and previous-version checks from the [maintenance guide](maintaining-clients.md).
4. Deploy compatible adapter behavior before requiring it in clients. Zo Cloud action versions, this protocol version and the installed Function's build mark are independent.
