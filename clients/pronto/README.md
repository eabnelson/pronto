# Pronto

Pronto is the shipping social feed client. [The home screen](src/view.rs) selects the latest feed, uses deck navigation and offers a composer when the viewer can post. The [platform entry points](../views/src/lib.rs) select Pronto by default.

The [launcher](src/lib.rs) adds Pronto and Pronto Next branding, [settings and downloads](src/settings.rs), [desktop updates](src/app_update.rs), [menu bar status](src/mac_tray.rs), local channel hosting, [iOS share destinations](src/share.rs) and [live demo events](src/demo_live.rs). The [native loading screen](src/loader.rs) and [web splash](canvas/splash.ts) use the same mark.

## Start from this feed

Run `bun run remix my-feed` at the repository root. It copies the same [View](src/view.rs) that Pronto compiles into `clients/my-feed/view.rs`, with your own name. Try replacing the composer prompt or rendering a summary above the timeline. Follow the [quickstart](../../docs/rust-clients.md) to preview your version, reuse a Cloud and build all three targets.

## Run locally

From the repository root, install the pinned Rust toolchain and Bun dependencies. On macOS with Xcode, quit Pronto Next and run the following to try the latest checkout.

```sh
bun install --frozen-lockfile
bun run dev:mac
```

This installs and opens `/Applications/Pronto Next.app` with its own bundle ID and blue icon. The regular Pronto app can stay open. Next skips stable update checks by default and uses the same gateway and saved sign-in as Pronto. Choose the Cloud in the sidebar. Posts, replies and edits affect that live Cloud.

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

Open `http://localhost:3000`. To use the same local Cloud from the Mac app, run `ZO_FEED_URL=http://127.0.0.1:3000 cargo run -p zo-feed-mac` in another terminal. Local state resets when the server restarts.

## Try the guided demo

Visit `http://localhost:3000/demo` after building the canvas and starting the gateway. The landing page embeds the interactive feed. Changing its theme keeps your work. The guided activities are available at `/demo`. Reset or reload to start fresh. Sample posts, replies and widget answers stay in memory. Simulated participants follow a script and never invoke a model.

Try **Ask Muse**, send the grocery list and reply “add coffee”. Use **Explore the demo** for a poll, a Space recap, approvals, scheduling, forms, events, files, websites and linked conversations. The channel examples show fictional conversations. They do not connect devices.

The [activity list](canvas/demo.json) supplies labels and hints for the web page. [Tour actions](src/tour.rs) open the same screens people use in a signed-in session. [Simulated replies](src/demo_live/assistant.rs) run only in sample mode. Run `bun run check:demo` after changing any of them.

## Build the three targets

| Target | Entry | Command from the root |
| --- | --- | --- |
| Mac | [mac](mac/src/main.rs) | `scripts/mac-app --release` |
| iPhone and iPad | [ios](ios/src/main.rs) | `scripts/ios-app clients/pronto/ios --target sim --no-sign` |
| Browser | [canvas](canvas/src/lib.rs) | `scripts/build-canvas.sh && bun run build` |

The Mac bundle includes the compiled channel helper when Bun is available. The iOS command makes a simulator bundle. Device signing and TestFlight distribution are separate release steps. The browser build writes WebAssembly and assets into `adapter/web/public/app`. The gateway build stamps those files and bundles the Function.

For shared UI or sync behavior, see the [framework](../../framework/README.md). For a new client, use the [starter guide](../../docs/rust-clients.md). For compatibility and deployment, see [maintenance](../../docs/maintaining-clients.md).
