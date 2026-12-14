# Architecture

Pronto builds native macOS, iOS/iPadOS, and WebGPU browser apps from a single Rust UI codebase powered by [Rune](https://github.com/anomalyco/rune), backed by a workspace-owned server (`adapter/server`) inside your Zo workspace.

<p align="center">
  <picture>
    <source srcset="docs/assets/architecture-dark.svg" media="(prefers-color-scheme: dark)">
    <source srcset="docs/assets/architecture-light.svg" media="(prefers-color-scheme: light)">
    <img src="docs/assets/architecture-light.svg" alt="Pronto architecture diagram" width="100%">
  </picture>
</p>

## Who owns what

| Layer | Responsibility | Where it runs |
| --- | --- | --- |
| Zo | Workspace identity, APIs, permissions, tags, resources, agents, Functions, databases and file storage | Zo Cloud, outside this repository |
| [Zo adapter](adapter/README.md) | Sign-in, workspace setup, API translation, Space access, thread and widget behavior | Web gateway and an installed Function per workspace |
| [Zo client framework](framework/README.md) | Transport, synchronization, queued writes, view state, shared Rune components and host | Each native app and browser |
| [Pronto](clients/pronto/README.md) | Social home, launch configuration and platform integration | The shipped app on all three targets |

[Contracts](contracts/README.md) define the boundary between the adapter and framework. They are build inputs shared across layers. Zo owns the infrastructure. The workspace holds the records. We maintain the application code in this repository.

## Client and workspace boundary

Pronto ships a single social feed on every platform. The [template registry](clients/views/src/lib.rs) lets developers build a separate app with its own `ClientView` and home query. A different host can use the same headless Rust client. The [standalone example](clients/pronto/mac/examples/inbox.rs) runs with one view.

The adapter spans the authenticated web host and an installed Zo Function. Zo supplies workspace identity, grants, resources, tags, agents and storage. The Function adds the feed model, including Spaces, thread relationships, widget responses and retry deduplication. Those records live in the workspace's Zo Database. The web host resolves viewer-specific resources and forwards actions using the selected workspace.

The [workspace protocol](docs/workspace-protocol.md) defines the portable records, capability handshake and live updates. The [async SDK and starter guide](docs/rust-clients.md) shows how to build a new client. See [Maintaining clients and the adapter](docs/maintaining-clients.md) for request flow, independent releases, compatibility checks and workspace upgrades.

## Repository layout

### Rust workspace (`Cargo.toml`)

| Path | Role |
| --- | --- |
| `framework/zo-model` | Workspace identities, tags, resource references and timestamps |
| `framework/zo-client` | Web host transport, native PKCE sign-in, sessions and action envelopes |
| `framework/zo-sync` | Live event streams, burst coalescing and fallback refresh scheduling |
| `framework/feed-widgets` | Widget definitions, participant state and closing rules |
| `framework/feed-model` | Spaces, posts, threads, capabilities, channels and sample fixtures |
| `framework/feed-client` | Feed-specific requests and response parsing, incremental page assembly and scoped snapshot storage |
| `framework/feed-core` | Rune-independent workspace selection, read scopes, pagination, thread refreshes and pending writes |
| `framework/ui-kit` | Reusable Rune theme, icons and resource cards |
| `framework/feed-ui` | Social feed, platform lifecycle, client view interface, composer, thread screens, interactive widgets and settings |
| `clients/pronto` | The `social-feed` crate composes the latest feed and chooses the product title and deck navigation |
| `clients/views` | Registry that selects Pronto by default and supports opt-in templates for standalone builds |
| `clients/pronto/mac` | Thin macOS host (`#![forbid(unsafe_code)]`) bundled with `scripts/mac-app`, native menu bar, Keychain credentials, and bundled `pronto-channel` helper |
| `clients/pronto/ios` | Thin iOS and iPadOS host with Retina scale sync, `UIScene` bridge and `pronto://` sign-in. The Share Extension uses the signed-in session and writable Spaces from the shared Keychain group to post through the gateway. |
| `clients/pronto/canvas` | `wasm32` / WebGPU build of `framework/feed-ui` (`#![forbid(unsafe_code)]`, built into `adapter/web/public/app` via `scripts/build-canvas.sh`) |

### TypeScript workspace (`package.json`)

| Path | Role |
| --- | --- |
| `adapter/web` | Lightweight Hono host at `https://pronto.ooo`: OAuth 2.0 bridge, workspace installer/updater, link previews, media proxy, root WebGPU canvas host, and `/docs` |
| `adapter/server` | Workspace-owned backend deployed as a Zo Function + Zo Database (`POST /mcp` Streamable HTTP MCP server, feeds, Spaces, widgets, channels) |
| `adapter/channels` | `pronto-channel` CLI & Mac helper bridging iMessage, WhatsApp, and Slack Socket Mode into Pronto Spaces |
| `adapter/local-agent` | `pronto-agent` connector daemon bridging local Claude Code, Codex, and Gemini harnesses over MCP |
| `contracts/api` | Client action shapes, shared signing and Zo action version policy |
| `contracts/coordination`, `contracts/live` | Supporting types and helpers used by the contract package |
| `adapter/media-metadata` | Media metadata inspection used by the web host |

The production Vercel project still points at [`apps/web/vercel.json`](apps/web/vercel.json). That directory holds deployment configuration only. The build stages the gateway bundle and public files there. Run local commands from the repository root.

## Key invariants

- **Client reuse** — Pronto always opens the social feed. All hosts use the same [view registry and Rust client](docs/rust-clients.md). Platform crates supply the launch configuration.
- **Pinned Rune revision:** `rune`, `rune-kit`, and every `[patch.crates-io]` entry in `Cargo.toml` must stay pinned to the exact same commit. Run `scripts/check-rune-pin.sh` to verify.
- **No central feed database:** `adapter/web` stores only an encrypted session cookie (`ZO_FEED_SESSION_SECRET`). All workspace content lives in the user's Zo workspace via `adapter/server`.
- **Safe sample data:** All tests, fixtures, and demos use made-up people (`Alex Rivera`, `@example.test`, `555-01xx` phone numbers, `/Users/alex/...` paths).

## Workspace access and live updates

Zo supplies workspace membership, owners and agent identities. The Zo database stores direct Viewer and Editor roles in `space_access`. The scope `*` covers current and future Spaces. External agent roles retain their foreign key in `external_agent_access`. Owners edit every Space, and the creator edits their own Space except for Home. The server reads roles on each action so a second Function instance sees a completed revocation on its next read.

On upgrade, pause sharing changes until setup finishes. Each legacy scope is read twice and imported only when both lists agree. Its snapshot in `space_access_import` and effective roles commit together. A retry skips completed scopes, including scopes emptied after import. Old Zo groups are retained for comparison. Before reverting to a group-based server, reconcile later grants and revocations against those groups and restore its required permissions. Rolling back the binary alone could restore revoked access.

One authenticated watch per active workspace per web process feeds the existing event streams. A write advances `feed_revision` in its database transaction. After commit, the Function wakes its local listeners. A watch renews after four seconds to catch commits on another instance. Older servers and instances with four outstanding watches fall back to adaptive polling. The stream carries only a refresh hint. Clients reconcile the authorized page using the existing digest and per-post versions.
