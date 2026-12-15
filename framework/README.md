# Zo client framework

These Rust crates run on the device or in WebAssembly. A view can use the Rune host, a custom renderer can use the headless client, and a non-Rust client can implement the [client protocol](../docs/workspace-protocol.md).

| Start with | What you get |
| --- | --- |
| [feed-ui](feed-ui/src/lib.rs) and [ui-kit](ui-kit/src/lib.rs) | Rune lifecycle, shared navigation, composer, threads, timeline, settings, widgets, themes and resource cards |
| [feed-core](feed-core/src/lib.rs) | Cloud selection, read scopes, stale response handling, pagination, pending writes and retries |
| [feed-client](feed-client/src/lib.rs), [feed-model](feed-model/src/lib.rs) and [feed-widgets](feed-widgets/src/lib.rs) | Request encoding, incremental responses, snapshots, records and widget behavior |
| [zo-client](zo-client/src/lib.rs), [zo-model](zo-model/src/lib.rs) and [zo-sync](zo-sync/src/lib.rs) | Sessions, transport, identities, resource references, live events and refresh scheduling |

## Add a client

Run `bun run remix my-feed` to start from the [Pronto home screen](../clients/pronto/src/view.rs), or `bun run create-client my-chat` for a channel layout. Set `ZO_FEED_STANDALONE` to the new directory name when building. The [Rust client guide](../docs/rust-clients.md) also covers the headless SDK and standalone hosts.

## Maintain the boundary

Keep product decisions in the client. The shared host provides account settings, appearance, agent and channel setup, and reusable screens. A plain `ClientView` gets neutral startup UI. A launcher can register [ClientServices](feed-ui/src/services.rs) to supply its own artwork, settings, and background work. See [Pronto's launcher](../clients/pronto/src/lib.rs) for an example. Cloud access decisions belong to the [adapter](../adapter/README.md).

Run `bun run check:client` for the Rune pin, workspace tests and documentation examples. Use `bun run check:integration` after changing requests, sync or retries. Changes to negotiated features start in [contracts](../contracts/README.md). Keep the Rune revision and all Cargo patches aligned.
