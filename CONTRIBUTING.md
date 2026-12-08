# Contributing to Pronto

Thanks for your interest in Pronto!

## Prerequisites

- **Rust** — version pinned automatically via `rust-toolchain.toml`
- **Bun** 1.4+ and **Node** 22+
- **Xcode** (macOS / iOS native builds only)

## Local development

```sh
# 1. Install JS dependencies and generate a local session secret
bun install
bun run --cwd apps/web env

# 2. Run the web app with a local in-memory workspace server (no Zo account required)
ZO_FEED_LOCAL=1 bun run dev

# 3. Run the native Mac app against the sample workspace or your local dev server
cargo run -p zo-feed-mac
ZO_FEED_URL=http://127.0.0.1:3000 cargo run -p zo-feed-mac

# 4. Run the iOS app in the Simulator
scripts/ios-app apps/ios --target sim
```

## Verification before opening a PR

```sh
scripts/check-rune-pin.sh
cargo test --workspace
bun test --cwd apps/web
bun test --cwd apps/server
bun run typecheck
```

## Guidelines

- **Cross-platform parity:** Shared UI changes belong in `crates/feed-ui` so macOS, iOS, and the Web canvas stay in sync.
- **No personal data:** Fixtures, tests, screenshots, and docs must use made-up people and values (`Alex Rivera`, `@example.test`, `555-0100`–`555-0199`, `/Users/alex/...`). Never commit real names, phone numbers, tokens, or machine-specific paths.
- **Keep `unsafe` minimal:** `apps/mac` and `apps/canvas` forbid `unsafe_code`; `apps/ios` denies it outside isolated UIKit/QuartzCore FFI bridges.
- **Screenshot verification:** `target/debug/zo-feed --snap out.png --scene dark --settle` renders any built-in scene headlessly (`--list-scenes` lists all scenes).
