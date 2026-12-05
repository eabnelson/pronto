# Zo Feed

A feed-style client for a Zo workspace. The workspace is the backend: its people and agents are your contacts, and Posts are something the workspace itself can create, read and write, so agents and workflows take part in the same feed people use.

- **Latest** shows every Post across the Spaces you can see. **Topics** are extra feeds, each made of a set of the workspace's tags.
- A **Space** is a collection of Posts with Viewers and Editors, controlled by Zo's permissions. Every workspace starts with one Space, Home.
- A Post belongs to one Space, carries the workspace's own Zo tags, and can `@` people, agents and workspace resources.

## Status

Early. The web app signs in with Zo and reads and writes a workspace's feed through that workspace's own Zo Feed server:

- Latest, Topics, Spaces, Posts, replies, likes and search.
- **Spaces with Viewers and Editors.** Every Space has both: two Zo groups the server makes and changes when you share the Space from the app. A Viewer reads and likes; an Editor also posts and replies. People and agents hold the same two roles, and no Space is called private or public. Workspace owners are Editors of every Space. Anyone else is added, from either side: a Space's People dialog lists its Editors and Viewers with a picker under each, and the Spaces dialog on a person's or agent's profile lists what they edit and what they view. That dialog also has two switches, Edit all Spaces and View all Spaces, which cover Spaces made later and which an owner sets. Home is simply the first Space, so owners have somewhere to post from the start.
- **Mentions.** Type `@` and a name to tag a person, agent or Space, or to point at something in Zo. The list opens under the text being typed and floats over the page, so the composer never changes size while you look someone up; people, agents and Spaces show first and what Zo holds is added under them. The Post shows the name, and keeps who was tagged whatever they are called later.
- **Workspace tags.** The feed has no tags of its own: a tag is one of the Zo workspace's tags, the same ones on its files, Websites, agents and tasks. Type `#` in a Post to look one up, and the Post shows the tag's name. A tag is kept by Zo's id, so a Post follows it through a change of name. A name with spaces or punctuation is written as one word (`#brand_refresh` for "Brand refresh"), and a `#word` that is no workspace tag stays plain text. A new tag is made in Zo, by tagging something with it.
- **Topics.** A Topic is a name and a set of workspace tags, chosen from the workspace's list. Its feed is every Post carrying any of them, in the Spaces you can see. Everyone shares the same Topics.
- **A resource brings its tags.** A Post that points at a Zo resource carries that resource's tags too, without showing them, so it turns up in the Topics made of them. They are the tags the resource had when the Post was made.
- **Agents.** Type `@` to look up an agent and tag it in a Post. Tagging is a request to do something: the agent is sent the thread with everything the Post and its Space hold (the Space's description, people and Zo resources, the resources and tags on each Post, its files) and told how to find more, and its answer is posted as a reply. An agent is asked only in a Space it is an Editor of, because only Editors can reply. Any agent Zo shows you can be found with `@`, but one that is a Viewer of the Space is marked "Viewer only" and one with no place there "Not in this Space", and tagging either asks it nothing: the composer says so before you post, and whoever manages the Space can make the agent an Editor right there. A Post that tags one anyway keeps a small warning saying why it was not asked, the same warning shown when an agent could not reply. An agent can also use the feed by itself through the server's Function, and do whatever a person in its place can: read, post, reply, like, attach files, make and share Spaces, and make Topics. The Function's `guide` action lists every action with an example. A person meets and tags the agents Zo shows them, and no others.
- **Zo resources.** A Post can point at anything the signed-in person can see in Zo: a Website, database, machine, machine image, Function, Workflow, schedule, connection, event, event subscription, task, file or folder. The picker shows the newest of each main kind, the newest tasks and the files changed last, or whatever a search by name finds. Zo's search has no folders, so the app lists the person's Knowledge folders two levels down and matches them by name. Under the Post, each one shows as a card: what kind of thing it is, its name, what Zo says it is for, and a line about it as it is now, such as a task's status or a machine's state. A Website with a public page also shows that page's picture.
- **A Space tracks what its Posts point at.** Every resource a Post in a Space points at is listed on the Space's page, for as long as such a Post is there. That is the only way onto the page: nothing is added to a Space by hand, and Zo Feed never changes who can see a resource in Zo. To let a Space's people open something, share it with them in Zo.
- **You see what Zo lets you see.** Each resource on a Post or a Space's page is asked for in Zo as the person reading. One they may not read is left off the Space's page, and on a Post its card is not shown: the name in the text stays, with nothing behind it. Being in a Space gives no access to what its Posts point at.
- **Links.** A link in a Post shows the page's title, a line about it and its picture. The app fetches the page for whoever is signed in, and only from a public address.
- **Photos, videos and files** in Posts, up to 50 MB each, stored in the workspace's Knowledge. The browser makes a display copy and a blurred placeholder of each photo, and a still frame of each video, so the feed never loads an original just to show it; videos load nothing until played.
- **Rich resource cards.** A resource's state shows as a colored label, a schedule says when it runs next, a folder lists its first items, and a Knowledge file shows what it holds (Markdown, HTML in a locked-down frame, a CSV's first rows, text, photos, videos, PDFs), read from Zo as the person looking.
- **Polls, lists, events, approvals, find-a-time and questions.** Agents make them: an agent adds one under a Post's text, on its own or because someone asked it to, and people answer with a tap. The composer doesn't make them. A poll takes one vote each, or several when it allows it, with names or totals only, and results always shown or only after voting. A list is ticked by everyone together or by each person privately, and can let anyone add items. An event takes Yes, Maybe or No. An approval is a yes-or-no request: whoever the Post tags decides, or any Editor of the Space when it tags no one, with an optional note, and whoever asked is told. Find a time lets people tick every time that works, then the asker picks one. Questions take short written answers, read by everyone or only by whoever asked. Viewers answer too, as they like Posts. Answers are stored in the Space beside its Posts, so the Space and its agents can refer back to them. Agents use them the same way: an agent posts one with `widgets` on `cloud.post.create` to ask people something, reads every answer by name with `cloud.widget.list`, answers with `cloud.widget.respond`, sees each widget's answers in the thread it is sent when tagged, and is sent the decision on an approval it asked for.
- **Notifications.** You are told when a Post tags you, when someone (a person or an agent) replies to your Post or in a thread you started, and when you are added to a Space. Each Space's page has a bell: set it to All new posts to hear about every new Post there, leave it on Tags and replies, or turn the Space off. They arrive as a notice in the corner and are kept under Activity, with a count of what is unread, and Settings has a switch for each kind. Only people are notified, and only about Spaces they can see; tagging an agent asks it to do something instead. Notifications are in the app only: nothing is sent to a phone or by email yet.
- **Live updates.** A change made in the app shows at once for everyone who has the app open; the app's regular checks catch everything else.
- **Setup from the app.** An owner's first sign-in offers to set Zo Feed up in the workspace: one button, about five minutes. Everyone else just signs in.

Not yet: notifications outside the app, and converting videos a browser can't play (an iPhone's HEVC on some browsers). Left out on purpose: reposts, Chats, hosted apps, schedules and notification rules of Zo Feed's own (a Zo schedule asks an agent to post instead), a For you feed, and guests or public links. Web comes first; native iOS and desktop apps follow once the web app works end to end.

**Docs.** The app serves its own docs at `/docs`: what Zo Feed needs from Zo, what it creates in a workspace and what it only reads, how Space permissions work, and a guide for agents at `/docs/agents` (raw Markdown at `/docs.md` and `/docs/agents.md`, for pasting into an agent's instructions). They are written in [`apps/web/content/docs`](apps/web/content/docs).

The design and screens started as a copy of the Pronto feed. The plan, and what was learned from testing against a live workspace, is in [docs/plan](docs/plan/spec.md).

## How it fits together

- **The workspace server** (`apps/server`) is one Zo Function and one Zo database in the workspace. It holds the Spaces, Posts, likes and Topics, and asks Zo who the workspace's people and agents are. Nothing about a feed is stored outside the workspace.
- **The web app** (`apps/web`) signs a person in with Zo and sends each action to their workspace's server, through a public Zo Website route, with the person's Zo ID token. It carries the workspace server inside it, and installs it in a workspace as the owner who asks. The server checks the token's signature, issuer, audience and expiry itself. The app keeps the sign-in in an encrypted, HTTP-only cookie and stores nothing else.
- **Agents** call the same Function directly inside Zo; Zo's record of the run says who is calling.
- **Files** live in one Knowledge folder that only the server and the workspace's owners can open in Zo. The app's server carries the bytes: uploads go through it to Zo's store, and a file is fetched through it for whoever may see the file's Post, so a private Space's files stay with its people.
- **What a person can see in Zo** is asked as that person, by the app: which resources they can pick, which of the resources on Posts and Spaces they are shown, and which agents they meet. The server stores a pointed-at resource's name, kind and address as the person who posted gave them, so someone who called the server's route without the app would read those for a resource Zo hides from them, though never the resource itself. It also reads the tags of a resource a Post points at, since Zo shows those only to someone who can see the resource. The server has its own identity in Zo and never holds a person's access, so the app sends it the agents Zo showed them and those tags. The workspace's list of tags is different: a tag's name is not private, so the server reads the list itself and offers everyone the same one. That makes the agent list as trustworthy as the app: someone who called the server's route without it could name an agent Zo hides from them, and tag it.

## Run it

Needs [Bun](https://bun.sh) 1.4 and Node 22 or later.

```sh
bun install
bun run --cwd apps/web env   # once: writes apps/web/.env.local with a session secret
bun run dev
```

Open http://localhost:3000 and sign in with Zo. On Zo's page, pick the workspace and choose yourself under "acts as". A workspace that has no Zo Feed server yet is set up by an owner from the app (below).

Without a workspace:

- `ZO_FEED_LOCAL=1 bun run dev` runs the workspace server inside the app with a made-up workspace and an in-memory database. You are its owner; one person and one agent are Editors of every Space and one person a Viewer. Nothing is kept between runs.
- `/demo` is the original sample workspace the screens were copied with.

Other commands: `bun run build`, `bun run typecheck`, `bun run format`, and `bun test` in `apps/server` and in `apps/web`.

## Set up a workspace

Sign in as an owner of the workspace. When the workspace has no Zo Feed server, the app says so and offers one button, **Set up Zo Feed in _workspace_**. It takes about five minutes and shows each step. After that, everyone in the workspace just signs in.

Setup runs in the app's own server, as the owner who signed in, and makes only what is missing:

- a database and a Function (the workspace server), with the Function's contract (`{ action, input }` in, `{ ok, result }` out);
- a Knowledge folder, "Zo Feed files", for the files of Posts, left out of workspace search except for file names;
- a group, "Zo Feed participants", that may use and view the Function: the server adds an agent to it when the agent is given a place in a Space;
- a public Website with the slug `zo-feed` and one route at `/` to the Function, which is how the app reaches the server;
- seven narrow policies and the grants that use them. The server may execute and migrate its database, read its own runs, view the workspace's members, agents and groups, read its tags, send to its agents, make and change the groups behind Spaces, and put files in its folder. Workspace members may find the Website, and may list what Zo already lets them see, which a member with no workspace role needs to sign in at all (Zo's approval page lists the service accounts a person may act as, and keeps Allow off when that list is refused). Members may also call the server. Nobody but an owner may change the server or open its database and files folder.

Then it sends the server the app carries, with the workspace's ids put in front, builds it, starts it, points the Website at it and waits for it to answer. The server makes its own tables the first time it starts.

Setup remembers nothing, so it is safe to run twice. Each step looks at what the workspace has: one that stopped half way is finished by pressing **Try again**, and one that finished changes nothing. The steps and the exact policies are in [`apps/web/src/server/setup-core.ts`](apps/web/src/server/setup-core.ts), with tests against a made-up Zo in `apps/web/test`.

A server takes sign-ins only from the apps it was told about. When an owner signs in to another copy of the app (the hosted one after a local one, say), the app offers **Update Zo Feed in _workspace_**: the same steps, which add this app to the ones the server takes and keep everything in it. Someone who is not an owner is told to ask one.

When an owner opens the app and it carries a newer server than the workspace runs, it runs the same steps in the background with nothing shown, and keeps everything in the workspace. A `SETUP_REVISION` in `setup-core.ts` makes setup-only changes count as newer too. If the update can't finish, the owner gets an update icon in the sidebar. Everything setup makes belongs to the workspace, not to one person, so the feed outlasts whoever set it up and any owner can update it and share it. Policies keep everyone else from changing the server or reading its data.

An earlier setup kept the database and files in protected resources that belonged to the person who set Zo Feed up. When that person next opens the app, setup lets the new server read and migrate the old database and read the old folder, and passes the old database's id as `movingFrom`. Before the Website moves to the new server, setup invokes it once. On that first start the server brings the old database up to its schema and copies every row into the workspace's database (`apps/server/src/move.ts`). The copy goes a table at a time, so a copy cut short carries on from there, and the server refuses to copy into a database that already holds a feed. Once the Website has moved, setup removes the old Function and calls the server's `POST /move` until it is done. That call first brings over rows the old server took while the Website was moving, then moves files into the new folder a batch at a time. Last, it removes the old folder, and the old database only if nothing was written to it after the copy began. Until that person has done this, other owners' updates stop with a message, because nobody else can see the old resources.

`GET /health` on the Website answers with the server's version, the sign-in clients it takes, and whether files are still being moved. It names no workspace: add `?workspace=<id>` and `serves` says whether this is that workspace's server.

### By hand

`apps/server/deploy.local.json` (it stays out of git) holds one workspace's `workspaceId`, `workspaceName`, `databaseId`, `ownersGroupId`, `uploadsFolderId`, `agentsGroupId` and `clientIds`. `bun run --cwd apps/server bundle` builds the archive for it; upload it as the Function's source, build, deploy with entrypoints `invoke → main.mjs:invoke` and `http → main.mjs:default`, activate, and point the Website's route at the new deployment (a route points at one deployment).

## Host it

The app runs on any Node host. On Vercel: a project whose root directory is `apps/web`, with the build command `bun run build` and one variable, `ZO_FEED_SESSION_SECRET` (32 or more random characters), which encrypts the sign-in cookie.

- A hosted app signs people in at one address: `ZO_FEED_ORIGIN` if set, otherwise the production address Vercel gives the project. Its sign-in client id is the address of `/oauth/client-metadata.json` there, a public document Zo reads to learn the app's name and where a sign-in may return. Nothing is registered with Zo.
- Zo fetches that document with no sign-in of its own, so a preview deployment behind Vercel's protection cannot sign anyone in. Starting a sign-in on any other address of the deployment sends the person to the one address.
- Changing the address changes the client id, so each workspace's owner is offered the update once.
- Limits on Vercel today: a file in a Post goes through the app's server, and Vercel takes at most 4.5 MB in one request, so a larger file goes up in 4 MiB pieces. Live updates reach the people served by the same server instance; the app's regular checks cover the rest.

## Native and canvas apps (in progress)

The Mac, iPhone and iPad apps, and the next web UI, are one set of screens written in Rust with [Rune](https://github.com/anomalyco/rune). Each platform's app is a thin shell around `crates/feed-ui`. The layout follows the window rather than the platform and matches the web app's: from 701 points wide the sidebar rail shows (it opens on hover, with recent Spaces and your agents) and from 1152 "Recently used" sits beside the feed; narrower, a top bar and tab bar do. The web app's current screens stay as the reference until the new ones match them, then they go.

The Mac app and the browser build read a real workspace through the same app server the web UI uses (`crates/feed-client`): the feed refreshes every 15 seconds, and likes and poll votes go straight to the workspace. Writing Posts, the Post menu and owner settings are still web-only. The iPhone and iPad app draws the sample feed until it has a sign-in.

- **Browser**: `scripts/build-canvas.sh` builds the canvas into `apps/web/public/app`, so the web app serves it at `/app`, signed in with the same cookie. `/app?sample` draws the sample.
- **Mac**: `ZO_FEED_URL` (or the same variable when building) names the web app it signs in to; without it, or with `ZO_FEED_SAMPLE=1`, it draws the sample. Sign-in follows RFC 8252: the app listens on a loopback port and opens `/api/auth/native` in the browser, which asks Zo for a separate approval for this app. Zo returns to the web app, which sends a short-lived code to the loopback; the app trades it, with its PKCE verifier, at `/api/auth/native/token` for its own sealed token. The app keeps it in the Keychain and sends it as a bearer token; a renewed one comes back in `x-zo-feed-token`. Signing out revokes the app's Zo refresh token.

Needs Rust (the version in `rust-toolchain.toml` installs itself through rustup).

```sh
cargo run -p zo-feed-mac                                  # the Mac app, on the sample
ZO_FEED_URL=http://127.0.0.1:3000 cargo run -p zo-feed-mac # against a local `ZO_FEED_LOCAL=1 bun run dev`
cargo run -p feed-client --example local_check -- http://127.0.0.1:3000 # the Mac app's sign-in, read and like, without a window
scripts/build-canvas.sh                                   # the browser build, served at /app
target/debug/zo-feed --snap feed.png --scene dark --settle # a screenshot, no window (scenes: --list-scenes)
cargo test --workspace
scripts/web-build.sh zo-feed-canvas --out target/web/canvas   # the web build (needs wasm-bindgen-cli 0.2.129)
scripts/ios-app apps/ios --target sim --bundle-id io.example.zofeed --display-name "Zo Feed"
scripts/check-rune-pin.sh                                 # Rune and its patches pinned at one revision
```

The sample feed in `crates/feed-model/fixtures` is written by `apps/server/scripts/sample-feed.ts`, which runs the real server in memory, and the icons in `crates/feed-ui/src/glyphs.rs` by `scripts/generate-glyphs.ts` from the web's icon map.

## Layout

| Path | What it is |
| --- | --- |
| `apps/web` | The Next.js web app: the screens, Zo sign-in, workspace setup, and the sample workspace under `src/components/studio/demo` |
| `apps/server` | The workspace server: a Zo Function and its database schema, with tests that run on an in-memory Postgres |
| `packages/contracts` | The actions and data shapes the app and a workspace server agree on |
| `packages/live`, `packages/coordination`, `packages/media-metadata` | Helpers the screens depend on |
| `docs/plan` | The plan and its tickets |
| `crates/feed-model` | The feed's data as a workspace server sends it, in Rust |
| `crates/feed-client` | Talks to the app server: requests, replies, the native sign-in, and fetching on each platform |
| `crates/feed-ui` | The Rune screens every native and canvas app runs |
| `apps/mac`, `apps/ios`, `apps/canvas` | The Mac, iPhone and iPad, and browser shells around `feed-ui` |

## License

MIT. See [LICENSE](LICENSE).
