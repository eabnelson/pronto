# Working in this repository

Zo Feed is a feed-style client for a Zo workspace. Read [README.md](README.md) for what it is and [docs/plan/spec.md](docs/plan/spec.md) for the plan and the decisions behind it.

## Commands

```sh
bun install
bun run dev        # the web app on http://localhost:3000
bun run build
bun run typecheck
```

Run `bun run typecheck` and `bun run build` before saying a change is done.

## Where things are

- `apps/web/src/components/studio` holds the screens. `studio-client.tsx` is the one place the screens reach a server: every call goes through it.
- `apps/web/src/components/studio/demo` is the sample workspace: an in-memory stand-in for a server, used until the workspace server exists and kept afterwards for working on screens offline.
- `packages/contracts` defines every action and data shape. Change a shape there first.

## Copied from Pronto

The screens began as a copy of the Pronto web app. File names, identifiers and CSS variables still say `pronto` in many places, and some screens cover things Zo Feed does not have (Channels, devices, the Mac app, agent setup, Repost and Send). Remove a screen when its feature is cut, and rename as you touch a file; do not add new `pronto` names.

## No personal data

This repository is meant to be opened later. Sample data, tests, docs and tickets use made-up people and values: names like Alex Rivera, `@example.test` addresses, 555-0100 to 555-0199 phone numbers. Never commit real names, email addresses, phone numbers, tokens, or the names and ids of anyone's Zo workspace, machines or accounts. Write "the maintainer" and "the test workspace".

## Testing against Zo

Use only the test workspace. Never print, log or commit a token or key. Keep a list of everything a test creates in the workspace and remove it afterwards.
