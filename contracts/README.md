# Shared contracts

The contracts describe how a client and workspace adapter communicate. Zo's public API versions and this repository's workspace protocol have independent release cycles.

| Change | Source of truth |
| --- | --- |
| Client action inputs, responses and shared types | [api/src/studio.ts](api/src/studio.ts) and [feed exports](api/src/feed.ts) |
| Protocol version, optional capabilities and history limit | [api/src/workspace.ts](api/src/workspace.ts) |
| Versions used to invoke Zo actions | [api/src/zo.ts](api/src/zo.ts) |
| Supporting coordination and live data types | [coordination](coordination/) and [live](live/) |

## Ship a compatible change

1. Define the smallest additive change. Give new fields a safe fallback and keep older readers working. Document new semantics in the [workspace protocol](../docs/workspace-protocol.md).
2. For protocol constants, run `bun run generate:contract` from the repository root. Review [the generated Rust constants](../framework/feed-model/src/protocol.rs). Action schemas and Rust model fields still need to be kept in sync by hand.
3. Implement and test the [adapter](../adapter/README.md) and [Rust model and client](../framework/README.md). Gate optional behavior on advertised features. Handle older servers that omit the feature.
4. Run `bun run check:adapter`, `bun run check:client`, `bun run check:integration` and `bun run check:previous`. The adapter check verifies generated constants and the reviewed Zo catalog.
5. [Release the compatible adapter first](../docs/maintaining-clients.md#keep-the-adapter-current). Clients can encounter older workspace installations even after the gateway has shipped.

Run `bun run zo:check` for upstream changes. Review the report before accepting a new snapshot. See [Zo compatibility](../docs/zo-compatibility.md).
