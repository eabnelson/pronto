# One Zo Cloud, many clients

Your **Zo Cloud** runs the shared adapter and holds the data. You can use **Pronto**, our social feed client, while another member uses a custom client, such as a chat app. A post in Pronto appears as a message in chat. A threaded reply in chat appears as a comment on the original post.

![Pronto, a social feed client, and a custom chat client connect through the same gateway to one Zo Cloud.](docs/assets/zo-cloud.svg)

## What gets installed

1. **First client.** A Cloud owner can complete setup while signing in to Pronto. Setup creates a Zo Function, a Website route to reach it, a Zo Database, a folder for uploads and the permissions they need. These belong to the Cloud.
2. **Next client.** A member signs in and selects the same Cloud. The gateway discovers the existing installation. A remix using that gateway needs no new installation. An app with a separate Zo OAuth client ID currently needs an owner to authorize that ID on the existing adapter.
3. **Shared conversation.** Someone posts a checklist in Pronto. Another member checks an item in their own client. The Function checks their Space access, updates the shared widget and signals a change. Each client refreshes what its member can see.

The diagram shows the gateway path. A tool with its own Zo sign-in and permission to invoke the Function can also call it directly. The gateway separately provides live subscriptions and previews of Zo resources.

## Who owns what

| Layer | Responsibility | Where it runs |
| --- | --- | --- |
| Zo Cloud | Identities, access policies, agents, files, tags, tasks and hosting | Zo operates the Cloud |
| [Adapter Function](adapter/server/src/function.ts) | Enforces Space access and stores posts, replies and widget state in the Cloud's database | Installed once in each Zo Cloud |
| [Web gateway](adapter/web/src/server-app.ts) | Sign-in, setup, discovery, live updates and resource previews | Hosted separately at pronto.ooo |
| [Client framework](framework/README.md) | Optional Rust libraries for sync, queued writes and shared Rune components | Inside each client that uses them |
| [Pronto](clients/pronto/README.md) | Social feed, navigation and platform integration | One client on Mac, iPhone, iPad and web |
| [Personal clients](docs/building-clients.md) | Choose a layout and interactions for the same records | Each member's own app |

[Contracts](contracts/README.md) define the boundary between the adapter and clients. This repository contains both parts of the adapter, the framework and Pronto. Zo provides the infrastructure. In APIs and code, `workspaceId`, `workspace_id` and `Workspace` still refer to a Zo Cloud.

## Build your own client

Pronto ships a single social feed on every platform. Its [production view](clients/pronto/src/view.rs) is also the source for `bun run remix my-feed`. The [view host](clients/views/src/lib.rs) builds a personal `ClientView` only when selected with `ZO_FEED_STANDALONE`. A different host can use the same headless Rust client. The [standalone example](clients/pronto/mac/examples/inbox.rs) runs with one view.

The [client protocol](docs/workspace-protocol.md) defines the portable records, capabilities and live updates. The [async SDK and starter guide](docs/rust-clients.md) shows how to build a new client. See [Maintaining clients and the adapter](docs/maintaining-clients.md) for request flow, independent releases, compatibility checks and Cloud upgrades.

## Repository layout

### Rust workspace (`Cargo.toml`)

| Path | Role |
| --- | --- |
| `framework/zo-model` | Cloud identities, tags, resource references and timestamps |
| `framework/zo-client` | Web host transport, native PKCE sign-in, sessions and action envelopes |
| `framework/zo-sync` | Live event streams, burst coalescing and fallback refresh scheduling |
| `framework/feed-widgets` | Widget definitions, participant state and closing rules |
| `framework/feed-model` | Spaces, posts, threads, capabilities, channels and sample fixtures |
| `framework/feed-client` | Feed-specific requests and response parsing, incremental page assembly and scoped snapshot storage |
| `framework/feed-core` | Rune-independent Cloud selection, read scopes, pagination, thread refreshes and pending writes |
| `framework/ui-kit` | Reusable Rune theme, icons and resource cards |
| `framework/feed-ui` | Rune lifecycle, shared screens, composer, timeline, threads, widgets, appearance and optional [client services](framework/feed-ui/src/services.rs) |
| `clients/pronto` | The [feed view](clients/pronto/src/view.rs) chooses the timeline, prompt and navigation. The [launcher](clients/pronto/src/lib.rs) installs Pronto artwork, settings, updates, demo events and native integrations. |
| `clients/views` | Registry that selects Pronto by default and supports opt-in templates for standalone builds |
| `clients/pronto/mac` | Thin macOS host (`#![forbid(unsafe_code)]`) bundled with `scripts/mac-app`, native menu bar, Keychain credentials, and bundled `pronto-channel` helper |
| `clients/pronto/ios` | Thin iOS and iPadOS host with Retina scale sync, `UIScene` bridge and `pronto://` sign-in. The Share Extension uses the signed-in session and writable Spaces from the shared Keychain group to post through the gateway. |
| `clients/pronto/canvas` | `wasm32` / WebGPU build of `framework/feed-ui` (`#![forbid(unsafe_code)]`, built into `adapter/web/public/app` via `scripts/build-canvas.sh`) |

### TypeScript workspace (`package.json`)

| Path | Role |
| --- | --- |
| `adapter/web` | Lightweight Hono host at `https://pronto.ooo`: OAuth 2.0 bridge, Cloud installer/updater, link previews, media proxy, root WebGPU canvas host, and `/docs` |
| `adapter/server` | Cloud-owned backend deployed as a Zo Function + Zo Database (`POST /mcp` Streamable HTTP MCP server, feeds, Spaces, widgets, channels) |
| `adapter/channels` | `pronto-channel` CLI & Mac helper bridging iMessage, WhatsApp, and Slack Socket Mode into Pronto Spaces |
| `adapter/local-agent` | `pronto-agent` connector daemon bridging local Claude Code, Codex, and Gemini harnesses over MCP |
| `contracts/api` | Client action shapes, shared signing and Zo action version policy |
| `contracts/coordination`, `contracts/live` | Supporting types and helpers used by the contract package |
| `adapter/media-metadata` | Media metadata inspection used by the web host |

The production Vercel project still points at [`apps/web/vercel.json`](apps/web/vercel.json). That directory holds deployment configuration only. The build stages the gateway bundle and public files there. Run local commands from the repository root.

## Key invariants

- **Client reuse** — Pronto always opens the social feed. All hosts use the same [view registry and Rust client](docs/rust-clients.md). Platform crates supply the launch configuration.
- **Pinned Rune revision:** `rune`, `rune-kit`, and every `[patch.crates-io]` entry in `Cargo.toml` must stay pinned to the exact same commit. Run `scripts/check-rune-pin.sh` to verify.
- **No central feed database:** `adapter/web` stores only an encrypted session cookie (`ZO_FEED_SESSION_SECRET`). All Cloud content lives in the user's Zo Cloud via `adapter/server`.
- **Safe sample data:** All tests, fixtures, and demos use made-up people (`Alex Rivera`, `@example.test`, `555-01xx` phone numbers, `/Users/alex/...` paths).

## Cloud access and live updates

Zo supplies Cloud membership, owners and agent identities. The Zo database stores direct Viewer and Editor roles in `space_access`. The scope `*` covers current and future Spaces. External agent roles retain their foreign key in `external_agent_access`. Owners edit every Space, and the creator edits their own Space except for Home. The server reads roles on each action so a second Function instance sees a completed revocation on its next read.

On upgrade, pause sharing changes until setup finishes. Each legacy scope is read twice and imported only when both lists agree. Its snapshot in `space_access_import` and effective roles commit together. A retry skips completed scopes, including scopes emptied after import. Old Zo groups are retained for comparison. Before reverting to a group-based server, reconcile later grants and revocations against those groups and restore its required permissions. Rolling back the binary alone could restore revoked access.

One authenticated watch per active Cloud per web process feeds the existing event streams. A write advances `feed_revision` in its database transaction. After commit, the Function wakes its local listeners. When it detects a write on another instance, waiting readers share a cursor check every 250 ms. After a second of quiet, the interval increases to one second. Checks stop after four seconds of quiet or when the last reader leaves. The first remote write after idle can wait for the four-second watch renewal.

Older servers and instances with four outstanding watches fall back to adaptive polling. The stream carries only a refresh hint. Clients reconcile the authorized page using the existing digest and per-post versions.
