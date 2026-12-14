# Working in this repository

Zo Feed is a feed-style client for a Zo workspace. Read [README.md](README.md) and [the maintenance guide](docs/maintaining-clients.md) for the current architecture. [The original plan](docs/plan/spec.md) records earlier decisions.

## Commands

```sh
bun install
bun run dev        # the web app on http://localhost:3000
bun run build
bun run typecheck
```

Run `bun run typecheck` and `bun run build` before saying a change is done.

## Where things are

- `clients/pronto` owns the social home and platform builds. `clients/views` registers the Rune views for Mac, iOS and WebGPU. `framework/feed-ui` provides the shared host and timeline components.
- `framework/feed-core` owns client state and `framework/feed-client` encodes app requests. Reuse them for additional clients.
- `adapter/web` hosts sign-in, setup and the workspace gateway. `apps/web` only configures the existing Vercel project. `adapter/server` runs inside Zo. Use `ZO_FEED_LOCAL=1` for an in-memory server.
- Change wire shapes in `contracts/api` first. Keep Zo API versions in `contracts/api/src/zo.ts`. See [Zo compatibility](docs/zo-compatibility.md).
- Run `bun run check:client` for Rust, `bun run check:adapter` for the TypeScript stack and `bun run check:integration` for changes crossing the boundary.

## Copied from Pronto

The screens began as a copy of the Pronto web app. File names, identifiers and CSS variables still say `pronto` in many places, and some screens cover things Zo Feed does not have (Channels, devices, the Mac app, agent setup, Repost and Send). Remove a screen when its feature is cut, and rename as you touch a file; do not add new `pronto` names.

## No personal data

This repository is meant to be opened later. Sample data, tests, docs and tickets use made-up people and values: names like Alex Rivera, `@example.test` addresses, 555-0100 to 555-0199 phone numbers. Never commit real names, email addresses, phone numbers, tokens, or the names and ids of anyone's Zo workspace, machines or accounts. Write "the maintainer" and "the test workspace".

## Testing against Zo

Use only the test workspace. Never print, log or commit a token or key. Keep a list of everything a test creates in the workspace and remove it afterwards.
