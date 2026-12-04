# Zo Feed

A feed-style client for a Zo workspace. The workspace is the backend: its people and agents are your contacts, and Posts are something the workspace itself can create, read and write, so agents and workflows take part in the same feed people use.

- **Latest** shows every Post across the Spaces you can see. **Topics** are extra feeds built from one or more tags.
- A **Space** is a collection of Posts with Viewers and Editors, controlled by Zo's permissions. Every workspace has a catch-all Space called Home.
- A Post belongs to one Space, carries tags, and can `@` people, agents and workspace resources.

## Status

Early. The web app signs in with Zo and reads and writes a workspace's feed through that workspace's own Zo Feed server: Latest, Topics, Spaces, Posts, replies, likes and search. Every Space is open to the whole workspace for now. Spaces with their own Viewers and Editors, agents posting from Zo, `@` resources, media and files come next. Web comes first; native iOS and desktop apps follow once the web app works end to end.

The design and screens started as a copy of the Pronto feed. The plan, and what was learned from testing against a live workspace, is in [docs/plan](docs/plan/spec.md).

## How it fits together

- **The workspace server** (`apps/server`) is one Zo Function and one Zo database in the workspace. It holds the Spaces, Posts, likes and Topics, and asks Zo who the workspace's people and agents are. Nothing about a feed is stored outside the workspace.
- **The web app** (`apps/web`) signs a person in with Zo and sends each action to their workspace's server, through a public Zo Website route, with the person's Zo ID token. The server checks the token's signature, issuer, audience and expiry itself. The app keeps the sign-in in an encrypted, HTTP-only cookie and stores nothing else.
- **Agents** call the same Function directly inside Zo; Zo's record of the run says who is calling.

## Run it

Needs [Bun](https://bun.sh) 1.4 and Node 22 or later.

```sh
bun install
bun run --cwd apps/web env   # once: writes apps/web/.env.local with a session secret
bun run dev
```

Open http://localhost:3000 and sign in with Zo. On Zo's page, pick the workspace and choose yourself under "acts as". The workspace needs the Zo Feed server installed (below).

Without a workspace:

- `ZO_FEED_LOCAL=1 bun run dev` runs the workspace server inside the app with a made-up workspace and an in-memory database. Nothing is kept between runs.
- `/demo` is the original sample workspace the screens were copied with.

Other commands: `bun run build`, `bun run typecheck`, `bun run format`, and `bun test` in `apps/server`.

## Install the server in a workspace

There is no installer yet; these are the steps, done once per workspace through Zo's API or MCP tools.

1. Create a protected database and a protected Function (Node 22). Publish the Function's contract: input `{ action, input }`, output `{ ok, result }`.
2. Grant the Function: execute and migrate on the database, read on itself (it reads its own run to learn who called), and view of the workspace's members, agents and groups.
3. Write `apps/server/deploy.local.json` (it stays out of git) with `workspaceId`, `workspaceName`, `databaseId`, `ownersGroupId` and `clientIds` (the sign-in client ids whose tokens the server accepts; `zo-feed-dev` for local development).
4. `bun run --cwd apps/server bundle`, then upload the archive as the Function's source, build, deploy with entrypoints `invoke → main.mjs:invoke` and `http → main.mjs:default`, and activate.
5. Create a public Website with the slug `zo-feed` and publish a route at `/` to the Function's `http` handler. A route points at one deployment, so point it at the new one after every deploy.
6. Let workspace members read that Website (`zo.website.get` and `zo.website.list` on it), so the app can find the server for anyone who signs in.

`GET /health` on the Website answers with the server's version. It names no workspace: add `?workspace=<id>` and `serves` says whether this is that workspace's server.

## Layout

| Path | What it is |
| --- | --- |
| `apps/web` | The Next.js web app: the screens, Zo sign-in, and the sample workspace under `src/components/studio/demo` |
| `apps/server` | The workspace server: a Zo Function and its database schema, with tests that run on an in-memory Postgres |
| `packages/contracts` | The actions and data shapes the app and a workspace server agree on |
| `packages/live`, `packages/coordination`, `packages/media-metadata` | Helpers the screens depend on |
| `docs/plan` | The plan and its tickets |

## License

MIT. See [LICENSE](LICENSE).
