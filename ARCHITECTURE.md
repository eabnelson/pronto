# Architecture

Pronto builds native macOS, iOS/iPadOS, and WebGPU browser apps from a single Rust UI codebase powered by [Rune](https://github.com/anomalyco/rune), backed by a workspace-owned server (`apps/server`) inside your Zo workspace.

<p align="center">
  <picture>
    <source srcset="docs/assets/architecture-dark.svg" media="(prefers-color-scheme: dark)">
    <source srcset="docs/assets/architecture-light.svg" media="(prefers-color-scheme: light)">
    <img src="docs/assets/architecture-light.svg" alt="Pronto architecture diagram" width="100%">
  </picture>
</p>

## Repository layout

### Rust workspace (`Cargo.toml`)

| Path | Role |
| --- | --- |
| `crates/feed-model` | Shared feed schema, actors, Spaces, posts, widgets, channels, timestamps, and sample workspace fixtures |
| `crates/feed-client` | Shared HTTP transport, OAuth/PKCE sign-in, token handling, and workspace API client (native + `wasm32`) |
| `crates/feed-ui` | The complete Pronto UI rendered with Rune: responsive desktop/tablet/phone shells, multi-column deck, composer, threads, widgets, channels, and modals |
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
| `packages/contracts` | Shared signing & contract definitions |

## Key invariants

- **One UI across platforms:** Screens, themes, modals, keyboard handling, and interactions live in `crates/feed-ui`. Platform crates stay thin.
- **Pinned Rune revision:** `rune`, `rune-kit`, and every `[patch.crates-io]` entry in `Cargo.toml` must stay pinned to the exact same commit. Run `scripts/check-rune-pin.sh` to verify.
- **No central feed database:** `apps/web` stores only an encrypted session cookie (`ZO_FEED_SESSION_SECRET`). All workspace content lives in the user's Zo workspace via `apps/server`.
- **Safe sample data:** All tests, fixtures, and demos use made-up people (`Alex Rivera`, `@example.test`, `555-01xx` phone numbers, `/Users/alex/...` paths).
