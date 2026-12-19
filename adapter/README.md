# Zo adapter

The adapter gives clients one Cloud API. A Space, a root post and its replies have stable IDs across clients. The [client protocol](../docs/workspace-protocol.md) describes their meaning and how readers negotiate features.

## Follow a post

1. The app sends `studio.post.create` to `POST /api/studio/actions`. The [Hono gateway](web/src/server-app.ts) verifies the session and selects a Zo Cloud. [Cloud forwarding](web/src/server/workspace.ts) supplies the viewer's agent visibility and handles resource previews with that viewer's access.
2. The [installed Zo Function](server/src/function.ts) authenticates the caller. The [action envelope](server/src/envelope.ts) and [Cloud logic](server/src/core.ts) validate the operation, enforce Space access and apply it to the Cloud's Zo Database. Attachments use Zo file storage. Keep retry IDs stable.
3. A committed write advances the revision. The gateway [live stream](web/src/server/live.ts) hints that readers should refresh. Each client reads its authorized page again. Matching digests and post versions let the server omit unchanged data.

## Choose a package

| Directory | Change here |
| --- | --- |
| [web](web/) | Sign-in, Cloud selection, setup, updates, live events, resource previews and serving the web client. This package also carries the product website, public assets and help content. |
| [server](server/) | Space roles, posts, threads, agent turns, widgets, channels, MCP and database migrations inside Zo |
| [channels](channels/) | Optional messaging relays and the helper bundled with the Mac app |
| [local-agent](local-agent/) | Optional local agent connector |
| [media-metadata](media-metadata/) | Media parsing used by the gateway |

## Agent replies and channel retries

Use [`zoAgentContent`](../contracts/api/src/zo.ts) when sending text to `zo.agent.send`. The Function and local MCP bridge queue one message with blocks of up to 100,000 UTF-16 code units each. The helper keeps surrogate pairs together and raises `payload_too_large` if the content exceeds 64 blocks or 1,042,432 bytes of serialized JSON. Ask for a shorter summary before retrying. Sending each block separately would queue multiple turns.

The [Zo runner](server/src/agents.ts) matches a queued message to its input across history pages. Each transcript page runs oldest first, while raw history runs newest first. Publish only the final reply of the matching completed turn. Keep thoughts, tool output and prompts out of posts. Older installations can still read raw responses.

Relays should supply a stable `externalMessageId` for each incoming message. The adapter uses it together with the channel and external chat IDs to prevent duplicate posts. A thread’s reply target can be shared by several messages. Without a message ID each delivery creates a separate post.

The adapter saves the channel turn before sending it to Zo. A definite rejection can trigger the configured fallback once. If a send loses its acknowledgement, the adapter records the uncertainty and skips automatic resending to avoid doing the work twice.

## Local agent requests

Cloud owners register local and external agents with `cloud.local_agent.create`. The default is Editor in all current and future Spaces. For a narrower grant, send `cloud.local_agent.create_scoped` with `name`, `runtime`, `role` (`editor` or `viewer`) and a nonempty `spaceIds` array. The adapter validates every Space and writes the agent and grants in one transaction. Use the installed guide to check support. If the scoped operation is unavailable, update the adapter before retrying. Falling back to ordinary creation could grant access to every Space.

Keep the agent’s Space roles separate from the personal Zo CLI profile on its machine. The [Function](server/src/function.ts) returns the agent’s `createdBy` with the poll result. The [runner](local-agent/src/owner.ts) checks each turn independently. A personal profile requires full access on both sides, a direct Pronto post or reply (`directPost: true`) and an `askedBy` matching the registered owner. The runner verifies current ownership before executing the request.

Never infer owner access from a thread ID or a linked channel sender. For shared requests, including channel fallbacks, owner-configured Codex and Claude runners start a fresh session. The [MCP bridge](local-agent/src/mcp-stdio.ts) limits reads, replies and public site publication to the current thread. Gemini owner runners decline shared requests.

## Develop and ship

Run commands from the repository root. Use `bun install --frozen-lockfile` and `bun run --cwd adapter/web env` once, then `ZO_FEED_LOCAL=1 bun run dev`. Local mode uses an in-memory Cloud. For the browser, [build the canvas](../clients/pronto/README.md) first. For an automated end-to-end run, use `bun run check:integration`.

For a new Zo release, follow [Zo compatibility](../docs/zo-compatibility.md). For a wire change, start with [contracts](../contracts/README.md). Run `bun run check:adapter` and `bun run check:previous` before a release. The gateway build bundles the Function. A production owner read can then trigger a code-only update. Changes to grants, Cloud resources or migration state need the [maintenance procedure](../docs/maintaining-clients.md#automatic-adapter-updates).
