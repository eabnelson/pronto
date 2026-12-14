# One workspace, several clients

Use these conventions when creating a view or connecting an independent client. The workspace owns the records and grants. The client controls ordering, interaction and visual design.

| Workspace record | Feed | Chat | Board | Identity rule |
| --- | --- | --- | --- | --- |
| Space | Project or group | Channel | Column | Keep the Space ID through renames |
| Root post | Post | Message | Card | Keep the server post ID |
| Reply | Comment | Thread message | Discussion | Set `parentId` to the post being answered and retain the returned `rootId` |
| Native widget | Poll or checklist | Interactive message | Card control | Mutate the same widget ID and respect shared or personal mode |
| Zo resource | Reference card | Shared resource | Linked item | Preserve the resource reference and resolve as the viewer |
| Person or agent | Author | Sender | Contributor | Use the actor ID and kind |
| Zo tag | Topic | Filter | Label | Reuse workspace tag IDs |

Move a thread by changing its Space through the adapter. Recheck destination access and preserve the root and replies. Keep Space IDs stable if Zo introduces a native grouping resource. The adapter can map both IDs. The mention picker uses people, agents and Spaces. Tags and embedded resources use their own representations.

## Read and write rules

- The session lists ready installations. Scope all client state and credentials to the current account and workspace. The [Rust SDK](rust-clients.md) implements the common read and write flow.
- `studio.state.read` returns a viewer-specific page. Use latest for a feed, root posts for a board, or roots and a Space ID for chat. A page normally contains 30 entries. Pass its opaque cursor to load older entries. `studio.post.thread.read` retrieves the conversation.
- `studio.post.create` accepts a fresh client ID per logical submission. Reuse that ID after a lost response. Only the author receives the retry ID. A live read can confirm a write before its direct response.
- Keep typing, queued drafts and widget answers separate. A typing pulse carries only the Space ID. The adapter checks write access, stores one short-lived presence row per person in the workspace, and shows names only in authorized Space reads. A pulse lasts six seconds. Sending clears it and later pulses prune expired rows. No message text travels with a pulse.
- `/api/live/events` carries change hints. Re-read through the authenticated endpoint. Content changes refresh the active page and open thread. Typing hints carry no identity and clients outside chat can skip them. A reconnect needs a catch-up read.

## Capabilities and compatibility

The [contract](../packages/contracts/src/workspace.ts) declares the adapter protocol version, optional features and the maximum live history window. The Function advertises the protocol in health and feed responses. In Rust, check `feed.protocol.supports(Feature::Typing)` before sending a typing action. Feature availability and a particular person's permission are separate checks.

| Feature | Client behavior |
| --- | --- |
| `spaces`, `threads` | The common conversation model |
| `nativeWidgets`, `sharedWidgets` | Render and update widget state in the workspace |
| `agentTurns`, `resourceReferences` | Show agent work and viewer-specific Zo resources |
| `typing` | Throttled typing pulses in writable chat Spaces |
| `directoryDelta` | Reuse the authorized actors, agents and topics when the directory version matches |
| `threadDelta` | Request only changed reply bodies using held post versions |
| `historyWindow` | Revalidate loaded history in the same query, up to 240 entries |

Missing or unfamiliar protocol versions disable version-specific features. Legacy installations still handle ordinary reads, posts and replies. A legacy adapter may return a full page and reset older history on refresh. A rejected history request drops the expanded window for the next read.

The adapter computes digests after access checks. An unchanged digest keeps the current page. When a response contains null post or reply slots, fill each slot only from the version the response names. Replace page membership and order with the server's answer. Remove moved, deleted or revoked items even from the buffered posts awaiting display. Discard incomplete deltas and fetch again without held versions.

## Evolving the protocol

1. Add a feature name in `packages/contracts/src/workspace.ts` and its action or wire shape in `packages/contracts/src/studio.ts`. Retain the protocol version for additive changes. Introduce a new version only with an explicit migration plan.
2. Run `bun run generate:contract`. Review and commit the generated Rust feature enum, version and limit with the contract. Complex post, widget and permission models stay hand-written.
3. Exercise missing, unknown and supported feature responses in `crates/feed-core/tests/workspace.rs`. Test new authorization rules against multiple callers in `apps/server/test/server.test.ts`. Run the client, adapter, integration and previous-version checks from the [maintenance guide](maintaining-clients.md).
4. Deploy compatible adapter behavior before requiring it in clients. Zo Cloud action versions, this protocol version and the installed Function's build mark are independent.
