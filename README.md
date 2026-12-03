# Zo Feed

A feed-style client for a Zo workspace. The workspace is the backend: its people and agents are your contacts, and Posts are something the workspace itself can create, read and write, so agents and workflows take part in the same feed people use.

- **Latest** shows every Post across the Spaces you can see. **Topics** are extra feeds built from one or more tags.
- A **Space** is a collection of Posts with Viewers and Editors, controlled by Zo's permissions. Every workspace has a catch-all Space called Home.
- A Post belongs to one Space, carries tags, and can `@` people, agents and workspace resources.

## Status

Early. The web app runs with a built-in sample workspace so the screens can be worked on. It does not talk to a Zo workspace yet. Web comes first; native iOS and desktop apps follow once the web app works end to end.

The design and screens started as a copy of the Pronto feed. The plan, and what was learned from testing against a live workspace, is in [docs/plan](docs/plan/spec.md).

## Run it

Needs [Bun](https://bun.sh) 1.4 and Node 22 or later.

```sh
bun install
bun run dev
```

Open http://localhost:3000. It opens on the sample workspace at `/demo`.

Other commands: `bun run build`, `bun run typecheck`, `bun run format`.

## Layout

| Path | What it is |
| --- | --- |
| `apps/web` | The Next.js web app: the screens, and the sample workspace under `src/components/studio/demo` |
| `packages/contracts` | The actions and data shapes the app and a workspace server agree on |
| `packages/live`, `packages/coordination`, `packages/media-metadata` | Helpers the screens depend on |
| `docs/plan` | The plan and its tickets |

## License

MIT. See [LICENSE](LICENSE).
