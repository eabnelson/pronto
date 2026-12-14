# Pronto

Pronto is the shipping social feed client. [The home screen](src/lib.rs) selects the latest feed, uses deck navigation and offers a composer when the viewer can post. The [view registry](../views/src/lib.rs) launches it by default. Developer templates are selected at compile time.

## Run locally

From the repository root, install the pinned Rust toolchain and Bun dependencies. On macOS with Xcode, quit Pronto Next and run the following to try the latest checkout.

```sh
bun install --frozen-lockfile
bun run dev:mac
```

This installs and opens `/Applications/Pronto Next.app` with its own bundle ID and blue icon. The regular Pronto app can stay open. Next skips stable update checks by default and uses the same gateway and saved sign-in as Pronto. Choose the workspace in the sidebar. Posts, replies and edits affect that live workspace.

To explore with sample data and no Zo account, run this instead.

```sh
ZO_FEED_SAMPLE=1 cargo run -p zo-feed-mac
```

To use the local adapter, build the browser client and start the gateway. The canvas build needs Python 3.11+ with `tomllib` and the `wasm-bindgen-cli` version matching `wasm-bindgen` in [Cargo.lock](../../Cargo.lock). The build script prints the exact install command if needed. The optional `--opt` flag uses Binaryen's `wasm-opt`.

```sh
bun run --cwd adapter/web env
scripts/build-canvas.sh --dev
ZO_FEED_LOCAL=1 bun run dev
```

Open `http://localhost:3000`. To use the same local workspace from the Mac app, run `ZO_FEED_URL=http://127.0.0.1:3000 cargo run -p zo-feed-mac` in another terminal. Local state resets when the server restarts.

## Build the three targets

| Target | Entry | Command from the root |
| --- | --- | --- |
| Mac | [mac](mac/src/main.rs) | `scripts/mac-app --release` |
| iPhone and iPad | [ios](ios/src/main.rs) | `scripts/ios-app clients/pronto/ios --target sim --no-sign` |
| Browser | [canvas](canvas/src/lib.rs) | `scripts/build-canvas.sh && bun run build` |

The Mac bundle includes the compiled channel helper when Bun is available. The iOS command makes a simulator bundle. Device signing and TestFlight distribution are separate release steps. The browser build writes WebAssembly and assets into `adapter/web/public/app`. The gateway build stamps those files and bundles the Function.

For shared UI or sync behavior, see the [framework](../../framework/README.md). For a new client, use the [starter guide](../../docs/rust-clients.md). For compatibility and deployment, see [maintenance](../../docs/maintaining-clients.md).
