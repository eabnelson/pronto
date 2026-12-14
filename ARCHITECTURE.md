# Architecture

Pronto builds native macOS, iOS/iPadOS, and WebGPU browser apps from a single Rust UI codebase powered by [Rune](https://github.com/anomalyco/rune), backed by a workspace-owned server (`apps/server`) inside your Zo workspace.

<p align="center">
  <picture>
    <source srcset="docs/assets/architecture-dark.svg" media="(prefers-color-scheme: dark)">
    <source srcset="docs/assets/architecture-light.svg" media="(prefers-color-scheme: light)">
    <img src="docs/assets/architecture-light.svg" alt="Pronto architecture diagram" width="100%">
  </picture>
</p>

## Client and workspace boundary

Pronto ships a single social feed on every platform. The [template registry](crates/client-views/src/lib.rs) lets developers build a separate app with its own `ClientView` and home query. A different host can use the same headless Rust client. The [standalone example](apps/mac/examples/inbox.rs) runs with one view.

The adapter spans the authenticated web host and an installed Zo Function. Zo supplies workspace identity, grants, resources, tags, agents and storage. The Function adds the feed model, including Spaces, thread relationships, widget responses and retry deduplication. Those records live in the workspace's Zo Database. The web host resolves viewer-specific resources and forwards actions using the selected workspace.

The [workspace protocol](docs/workspace-protocol.md) defines the portable records, capability handshake and live updates. The [async SDK and starter guide](docs/rust-clients.md) shows how to build a new client. See [Maintaining clients and the adapter](docs/maintaining-clients.md) for request flow, independent releases, compatibility checks and workspace upgrades.

## Repository layout

### Rust workspace (`Cargo.toml`)

| Path | Role |
| --- | --- |
| `crates/zo-model` | Workspace identities, tags, resource references and timestamps |
| `crates/zo-client` | Web host transport, native PKCE sign-in, sessions and action envelopes |
| `crates/zo-sync` | Live event streams, burst coalescing and fallback refresh scheduling |
| `crates/feed-widgets` | Widget definitions, participant state and closing rules |
| `crates/feed-model` | Spaces, posts, threads, capabilities, channels and sample fixtures |
| `crates/feed-client` | Feed-specific requests and response parsing, incremental page assembly and scoped snapshot storage |
| `crates/feed-core` | Rune-independent workspace selection, read scopes, pagination, thread refreshes and pending writes |
| `crates/ui-kit` | Reusable Rune theme, icons and resource cards |
| `crates/feed-ui` | Social feed, platform lifecycle, client view interface, composer, thread screens, interactive widgets and settings |
| `crates/client-views` | Social feed launch and opt-in templates for standalone builds |
| `apps/mac` | Thin macOS host (`#![forbid(unsafe_code)]`) bundled with `scripts/mac-app`, native menu bar, Keychain credentials, and bundled `pronto-channel` helper |
| `apps/ios` | Thin iOS & iPadOS host (`scripts/ios-app`, `scripts/ios-testflight`) with iOS Share Extension (`ShareExtension/`), Retina scale sync, `UIScene` bridge, and `pronto://` deep-link sign-in |
| `apps/canvas` | `wasm32` / WebGPU build of `crates/feed-ui` (`#![forbid(unsafe_code)]`, built into `apps/web/public/app` via `scripts/build-canvas.sh`) |

### TypeScript workspace (`package.json`)

| Path | Role |
| --- | --- |
| `apps/web` | Lightweight Hono host at `https://pronto.ooo`: OAuth 2.0 bridge, workspace installer/updater, link previews, media proxy, root WebGPU canvas host, and `/docs` |
| `apps/server` | Workspace-owned backend deployed as a Zo Function + Zo Database (`POST /mcp` Streamable HTTP MCP server, feeds, Spaces, widgets, channels) |
| `packages/channels` | `pronto-channel` CLI & Mac helper bridging iMessage, WhatsApp, and Slack Socket Mode into Pronto Spaces |
| `packages/local-agent` | `pronto-agent` connector daemon bridging local Claude Code, Codex, and Gemini harnesses over MCP |
| `packages/contracts` | Client action shapes, shared signing and Zo action version policy |

## Key invariants

- **Client reuse** — Pronto always opens the social feed. All hosts use the same [view registry and Rust client](docs/rust-clients.md). Platform crates supply the launch configuration.
- **Pinned Rune revision:** `rune`, `rune-kit`, and every `[patch.crates-io]` entry in `Cargo.toml` must stay pinned to the exact same commit. Run `scripts/check-rune-pin.sh` to verify.
- **No central feed database:** `apps/web` stores only an encrypted session cookie (`ZO_FEED_SESSION_SECRET`). All workspace content lives in the user's Zo workspace via `apps/server`.
- **Safe sample data:** All tests, fixtures, and demos use made-up people (`Alex Rivera`, `@example.test`, `555-01xx` phone numbers, `/Users/alex/...` paths).

## Workspace access and live updates

Zo supplies workspace membership, owners and agent identities. The Zo database stores direct Viewer and Editor roles in `space_access`. The scope `*` covers current and future Spaces. External agent roles retain their foreign key in `external_agent_access`. Owners edit every Space, and the creator edits their own Space except for Home. The server reads roles on each action so a second Function instance sees a completed revocation on its next read.

On upgrade, pause sharing changes until setup finishes. Each legacy scope is read twice and imported only when both lists agree. Its snapshot in `space_access_import` and effective roles commit together. A retry skips completed scopes, including scopes emptied after import. Old Zo groups are retained for comparison. Before reverting to a group-based server, reconcile later grants and revocations against those groups and restore its required permissions. Rolling back the binary alone could restore revoked access.

One authenticated watch per active workspace per web process feeds the existing event streams. A write advances `feed_revision` in its database transaction. After commit, the Function wakes its local listeners. A watch renews after four seconds to catch commits on another instance. Older servers and instances with four outstanding watches fall back to adaptive polling. The stream carries only a refresh hint. Clients reconcile the authorized page using the existing digest and per-post versions.
