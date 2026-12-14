# Zo client framework

These Rust crates run on the device or in WebAssembly. A view can use the Rune host, a custom renderer can use the headless client, and a non-Rust client can implement the [workspace protocol](../docs/workspace-protocol.md).

| Start with | What you get |
| --- | --- |
| [feed-ui](feed-ui/src/lib.rs) and [ui-kit](ui-kit/src/lib.rs) | Rune lifecycle, shared navigation, composer, threads, timeline, settings, widgets, themes and resource cards |
| [feed-core](feed-core/src/lib.rs) | Workspace selection, read scopes, stale response handling, pagination, pending writes and retries |
| [feed-client](feed-client/src/lib.rs), [feed-model](feed-model/src/lib.rs) and [feed-widgets](feed-widgets/src/lib.rs) | Request encoding, incremental responses, snapshots, records and widget behavior |
| [zo-client](zo-client/src/lib.rs), [zo-model](zo-model/src/lib.rs) and [zo-sync](zo-sync/src/lib.rs) | Sessions, transport, identities, resource references, live events and refresh scheduling |

## Add a client

Run `bun run create-client my-chat` at the repository root. It creates a module in `clients/my-chat/` and registers it for dedicated builds. The [Rust client guide](../docs/rust-clients.md) also covers the headless SDK and standalone hosts. See the [Pronto home screen](../clients/pronto/src/lib.rs) for the production example.

## Maintain the boundary

Keep product decisions in the client. Put reusable controls and behavior here. The bundled Rune host still includes feed-oriented defaults, platform services and artwork. For an independent app, review the host defaults, signing and platform identifiers before distribution. All workspace access decisions belong to the [adapter](../adapter/README.md).

Run `bun run check:client` for the Rune pin, workspace tests and documentation examples. Use `bun run check:integration` after changing requests, sync or retries. Changes to negotiated features start in [contracts](../contracts/README.md). Keep the Rune revision and all Cargo patches aligned.
