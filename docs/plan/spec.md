# Zo Feed: a feed client powered by a Zo workspace

## Where this lives now (the maintainer, 3 December 2026)

This plan began as a fork of Pronto inside the Pronto repository and moved here, to its own repository, on 3 December 2026. The product is called **Zo Feed**. What changed with the move:

- **The screens and design are a copy of the Pronto feed**, taken once to start quickly. Nothing is shared with Pronto after that, so the rules below about keeping the two products' screens, demo and apps in step no longer apply. Where a ticket says to hide something behind a capability so Pronto keeps it, remove it here instead.
- **Web first.** Native iOS and desktop apps come after the web app works end to end.
- **Paths.** The server's proposed home is `apps/server`. The action contract is `packages/contracts`. The sample workspace that stands in for a server is `apps/web/src/components/studio/demo`.
- **Names.** Read "Pronto" below as Zo Feed and "Studio" as workspace. The text is otherwise left as written, with its dates, because it records what was decided and what the live checks found.

Tickets 01–05 and 15 are finished checks. Ticket 06 is the first build step.

---

## The plan as written before the move


Explore a fork of Pronto, inside this repository, where a Zo workspace is the backend. A workspace is a Studio. The web and iOS apps stay the frontend. A small Pronto server runs inside the workspace and serves the feed. The current product on pronto.ooo keeps running unchanged while this is tested.

## Goal

A social feed client built on a Zo workspace. The people and agents in the feed are the workspace's people and agents. Posts and Post types are a Pronto primitive the workspace knows how to create, read and write, so anything in the workspace (agents, Functions, Workflows, schedules) can take part in the feed, and a person can reach any of the workspace's systems from it.

## Decisions (the maintainer, 30 November – 2 December 2026)

- **Fork, not replacement.** The fork lives in this repository so both can be compared. Nothing in the current server is removed for it.
- **Studio = workspace.** The frontend is the existing web app in this repository, run outside the workspace. For testing it runs locally or as a Vercel preview; a hosted address such as `zo.pronto.ooo` can come later, and pronto.ooo does not move. People sign in with Zo and see their workspaces as Studios.
- **Contacts are the workspace's people and agents**, each with a picture. Contacts have no stored tag of their own: typing `@` in a Post or message looks up people and agents by name, and the Post records who was tagged. Everyone who uses Pronto is already a Zo user and a member of the workspace (decided 3 December 2026), so there are no Contacts outside it.
- **Zo's permissions are the source of Space access** for members and agents. Each Space has a Knowledge folder; read-only access to it is View, and read, edit and create is Edit. The Pronto server reads Zo's answer and filters Posts by it.
- **Everything stored lives in the workspace.** The hosted frontend keeps no data of its own.
- **Agents are workspace agents.** No Agents outside Zo to start; they will be linked through Zo later. Every agent in the workspace can be tagged with no install step.
- **Posts belong to a Space and carry tags.** Post tags are Zo workspace tags, and Topics are feeds built from them. Typing `#` looks a tag up, and a Post that points at a resource carries that resource's tags unseen (decided 4 December 2026; ticket 06). A Space is a row in Pronto's database, a Zo tag and a Zo group; it may move to a higher-level Zo concept if one appears.
- **A Space can hold any workspace resource.** Anything carrying the Space's Zo tag belongs to it: files, tasks, agents, machines, databases, Functions, Workflows, schedules, websites and connections. A person sees only the ones Zo lets them read.
- **Messaging.** People message agents and other people in the workspace from Pronto.
- **Posts are a workspace primitive.** Agents and other workspace systems create, read and update Posts of every type through Pronto's tools.
- **Feed.** One main feed, **Latest**: every Post across every Space the person can see, newest first. People add more feeds called **Topics** (decided 3 December 2026): a Topic has a name and one or more tags, and its feed shows the Posts that carry any of them. Topics are shared across the workspace: everyone sees the same list and anyone can create one. A person switches between Latest and the Topics in the feed menu. Opening a Space shows that Space's Posts, and opening a Contact shows the Posts that Contact made. Only deliberate Posts appear; turning workspace activity into Posts is something a user sets up. The goal is one feed across workspaces; one feed per workspace is acceptable first.
- **Posts are how people and agents communicate in Pronto.** Post types must be easy to understand for people, agents and client authors.
- **Widgets in Posts** work as they do today, including embedded Apps.
- **Setup happens on sign-in.** Pronto is an independent add-on. When an owner signs in to the client with Zo and picks a workspace that has no Pronto yet, the client sets it up there as that person. The same setup package can be run by an agent from a prompt.
- **Sharing a Space** picks from the people and agents already in the workspace. Pronto does not invite anyone to Zo.
- **Channels are separate.** iMessage, WhatsApp and Slack are entry points into the system, not part of the social feed, and are left out of this effort for now.
- **Storage** is the best mix of Zo Knowledge and Zo databases per kind of data; Pronto may create dedicated resources.
- **Zo is treated as stable.** Missing Zo features get workarounds.

## Shape

| Pronto concept | In the workspace |
| --- | --- |
| Studio | The workspace |
| Sign-in | Zo sign-in (one sign-in covers up to 10 workspaces), kept in an encrypted cookie by the frontend's stateless server routes |
| Posts, replies, likes, chats, people, Space access, notifications | One protected "Pronto" database only the Pronto server can reach |
| Photos, video, files | Knowledge, a folder per Space, tagged |
| Space | A row in the Pronto database, a Knowledge folder outside `/workspace`, a Zo tag `space:<name>`, and two Zo groups (Viewers and Editors) |
| Post tags | Zo tags |
| Topic | A row in the Pronto database: a name and one or more tags; its feed is the Posts carrying any of them |
| Post tools | A Function with a published contract, and an MCP connection, that agents, Workflows and schedules call |
| Contacts | Workspace members and workspace agents |
| Space access | Zo grants on the Space's Knowledge folder (View = read; Edit = read, edit and create) for the Space's groups |
| Agent | Any workspace-visible agent; a tag is a message sent to that agent in one Zo session per thread |
| Server | One Function: the apps reach it through a public Website route with the person's ID token; agents and Workflows invoke it directly |
| Live updates | Change tokens first; later a WebSocket from a small machine through a Zo Website route |
| Phone push | The Pronto server asks a stateless relay to send it; device registrations stay in the workspace |

The server implements a subset of the existing action contract (`packages/contracts`) at `POST /api/studio/actions`, so the apps keep their screens. The demo's action list (63 actions in `apps/web/src/components/studio/demo/client.ts`) is the starting scope. Proposed home: `apps/workspace-server`.

## Zo facts this relies on

Read from Zo's System API guides on 30 November 2026.

- A Website route can forward HTTP and WebSocket traffic to a port on a managed machine and passes verified visitor headers. Stopped machines can wake on a request, within 120 seconds.
- A database created with `visibility: "protected"` is not reachable by other members unless granted. Database calls allow one transaction per call (1–100 statements), 60 seconds, and 4,000 rows or 1 MiB per result. There are no connection strings.
- Events are delivered only to Functions, Workflows and Agents. There are no events for file or database changes and no outgoing webhooks.
- Subscriptions with `agent_session_policy: per_conversation` give an agent one session per conversation. Agent replies stream over SSE.
- Tags work on tasks, files and 11 resource kinds (agents, schedules, websites, connections, events, subscriptions, machines, databases, Functions, Workflows, machine images), not on folders. `zo.tag.items` lists what carries a tag and returns only what the caller can read. Space tags and Post topic tags share one vocabulary. A Space's tag is `space:<name>` (decided 2 December 2026); Pronto refuses topic tags that start with `space:` and renames the tag when the Space is renamed. Tag names are at most 64 characters, so a Space name is at most 58.
- Tags group resources and filter search. Policies do not read tags, so tags alone do not control access.
- Zo has no custom resource types. A workspace learns a new capability through a Function with a published contract or an MCP connection attached to agents.
- An ordinary Zo agent cannot create a protected resource or start a sign-in on its own; a person's default agent acts with that person's permissions, as does a local agent signed in to the Zo MCP as the person.
- Invited members join the Workspace members group with the Builder role. Only a signed-in owner can invite.

## What the first checks found (2 December 2026)

Tickets 01, 02, 04 and 05 ran in the test workspace; each ticket's Answer has the numbers. They change the shape above in these ways.

- **Hosting (01).** Actions run as an HTTP Function: about 0.7 s warm, 1.3–2.2 s cold, and close to free. A machine is needed only for a live WebSocket: it wakes in 2–7 s, costs about $0.12 per hour awake, and answers `404` for about a minute after an idle stop. Start with the Function and the apps' change tokens; add the machine in ticket 10 if polling is not good enough. A route with authenticated access refuses a cross-origin preflight, so a frontend on another origin cannot call it directly; ticket 03 settles the way in.
- **Storage (02).** One protected database works for everything structured: feed read about 0.3 s, Post create about 0.25 s, first call after idle about 1.5 s; full-text and vector search are available. Consequences: each call is one transaction, so a handler cannot read, decide and write across calls and must be written as one statement set or a stored function; results are capped; there are no backups; one person owns the database and no other owner can manage it; the server's service account must itself be protected; Zo allows 600 calls a minute per caller address.
- **Agents (04).** Use `zo.agent.send` with one Zo session per thread and agent, kept in a Pronto row, and the session's stream for typing and partial text; the event route is 2–4 times slower and hides failures. Any workspace-visible agent can be listed and tagged with no setup. A member's default agent is visible only to that member. The agent acts with its own Zo access, not the tagging person's. Members can read the sessions of a workspace-visible agent in Zo, so a thread from a private Space is exposed there when such an agent is tagged.
- **Space access (05).** Zo no longer gives members the Builder role (changed 24 November 2026); members hold full access to Knowledge under `/workspace`. So: Space folders live under one Pronto folder outside `/workspace`; a Space has two groups (people for View, editors for Edit) because one grant applies to a whole group; Edit is read, edit and create rather than full access, which would let editors re-share; one custom policy lets Space members and agents pass Zo's workspace-level check. A Space-only member belongs to a group with a boundary that excludes `/workspace`. The server learns access from grant listings (0.4–1.5 s) and caches it. Anyone who can tag can attach a Space's tag, so Pronto's own table is the record of what belongs to a Space and the tag is a label. Service accounts stood in for members; a real invited member has not been tested.

## Decisions after the first checks (the maintainer, 2 December 2026)

- **No machine to start.** The server is a Function and the apps check for changes with change tokens. For instant updates, try a relay outside the workspace before a machine (ticket 10).
- **Sharing a Space runs as the signed-in person**, with their own Zo rights. The server holds no permission-admin rights.
- **Agents use their own Zo access.** An agent is added to a Space the way a person is; tagging one in a Space it is not in gets a reply without that Space's content.
- **The agent session gap is accepted for the test fork**: members can read a workspace-visible agent's sessions in Zo, including a thread from a private Space. It must be settled before real use.
- **A member's default agent is a Contact only for that member.** Workspace-visible agents are Contacts for everyone.
- **The database's single owner and missing backups are accepted for testing.** Whoever sets Pronto up owns the database. Before real use: a handover path and a scheduled export to Knowledge.
- **Agents, schedules and Workflows may create any Post they want.** There is no approval step for Posts made from the workspace.
- **A second real member** exists in the test workspace for checking what a Space-only person sees; that check runs with ticket 03's sign-in.

## What the sign-in and Post tools checks found (3 December 2026)

- **Sign-in (03).** Zo's API refuses browsers on other origins, so the sign-in cannot live in the browser alone. It lives in the frontend's own stateless server routes, in an encrypted httpOnly cookie; the frontend still has no database. A request goes browser → frontend server route → the workspace's public Website route, carrying the person's Zo ID token, which the Function checks against Zo's published key (issuer, audience, expiry) in about 1 ms. The access token is not forwarded: it is not tied to one workspace. Sharing runs from the frontend's server straight to Zo with the person's access token. A workspace's Pronto server is found with one `zo.website.list` call. The session lists workspaces without roles; `zo.workspace.get` tells owners from members. People re-approve on Zo's page every 30 days. A server that only checks the signature keeps accepting a signed-out person for up to five minutes.
- **Post tools (15).** One Function is the Post primitive for the workspace: guide, Spaces, feed, create, read, reply, update and react, for every Post type. Zo's run record names the verified caller, so the author cannot be faked. Agents do not find a Function unprompted, because they search Zo's named tools: a tag sent from Pronto includes one sentence naming it, and an agent that should post unprompted has Pronto's guide file attached once. A Workflow posts with no agent. "Every agent can post" is one group grant plus a group membership per agent. Through the Function a Post create takes about 2.3 s and a feed read about 1.1 s. Do not mirror Posts into Knowledge yet. Pointing a Post at a workspace resource other than a file needs a new `resource` part kind. Post create needs a caller-chosen key so a retry cannot double-post.
- **To settle before real use.** Both open questions here were answered on 3 December 2026; see "What the member check found" below.

## Spaces (the maintainer, 3 December 2026)

- **A Space is a collection of Posts.** Opening a Space shows everything that belongs to it, and it is where people and agents work on those things together.
- **A Space has a list of Viewers and a list of Editors.** A Viewer can only look. An Editor creates Posts and interacts: replies, likes, widgets, uploads, and adding things to the Space. The two lists are the Space's two Zo groups from ticket 05, so sharing a Space is adding a person or agent to one of them, and the same lists show in Zo. Workspace owners are Editors of every Space. An owner can also make a person or an agent a Viewer or an Editor of every Space (decided 4 December 2026; ticket 07).
- **Spaces are tags with a prefix for now.** Everything in a Space carries `space:<name>`.
- **Every Post is in one Space, picked in the composer.** The composer starts on the Space being viewed. From the main feed it starts on **Home**, the first Space every workspace gets, or on the person's first Space when they are not in Home.
- **`@` opens one picker over people, agents and workspace resources.** Picking a person or agent tags them. Picking a resource (a file, website, database, machine, Function, Workflow, schedule, task or connection) puts a link to it in the Post.
- **A Space page has tabs for Posts, Websites, Media and Files**, and shows the Space's other resources on its profile.

Mapping, to refine while building:

| On the Space page | Comes from |
| --- | --- |
| Posts | The Space's Posts in Pronto's database |
| Websites | Zo Websites that belong to the Space, including Apps published from its Posts (ticket 16). Takes the place of today's Apps tab |
| Media | Photos and video in the Space's Posts |
| Files | Other files in the Space's Posts, and anything else in the Space's Knowledge folder |
| Resources, on the profile | Everything else that belongs to the Space, grouped by kind |
| Viewers and Editors, on the profile | The members of the Space's two groups |

- **What belongs to a Space** is what an Editor added to it: by tagging it with `@` in one of the Space's Posts, or from the Space page. Pronto records it and puts the Space's tag on it in Zo when the person may. A tag found in Zo with no such record is not shown, because anyone who can tag could forge it (ticket 05).
- **A Space's resources are what its Posts point at, and nothing is added by hand** (decided 4 December 2026, by the maintainer; it replaces the next sentence's rule). Zo Feed makes no grants in Zo: a person sees a resource on a Post or a Space's page only if Zo already lets them read it. Before that, adding a resource gave the Space view of it (decided 3 December 2026): the Space's groups get view on it, so its people can see that it exists and open it; using or changing it still needs the person's own Zo access. A plain member can see no workspace resources at all in Zo, so without this a Space's resource list would be empty for them. The server keeps the list; the `@` picker offers people and agents from the server, and resources from what the person can see.
- **Home** is the first Space, there so a workspace's owners have somewhere to post from the start. It is shared like any other Space and cannot be deleted (decided 4 December 2026; until then every member was an Editor of it).

## Who uses Pronto (the maintainer, 3 December 2026)

- **Everyone is already in the workspace** (decided 3 December 2026). Every person who uses Pronto is a Zo user and a member of the workspace, with whatever access Zo gives them there. So the first version has no Contacts outside the workspace, no invitations from Pronto, and no holding a person to particular Spaces; ticket 05 keeps what was learned about that for later. Pronto still has to work for a member who holds no workspace role, which is what the narrow member policy is for.

## What the member check found (3 December 2026)

A second person in the test workspace, an ordinary member, signed in with their own Zo account; ticket 05's second Answer has the detail.

- **A member with no workspace role cannot approve a sign-in for any outside app**, Pronto included: Zo's approval screen cannot list service accounts for them and keeps Allow off. Zo has left new members without a role since 24 November 2026. Setup therefore grants the built-in Workspace members group one narrow custom policy that lets list calls through Zo's workspace-level check and nothing else; with it the sign-in works, the member finds exactly Pronto's Website, and no other name is shown.
- **Such a member can see almost nothing in Zo**: no members, agents, Websites, tags or resources, and not the workspace record. So the server, with its own identity, supplies the people, agents, and each Space's Viewers and Editors. The frontend treats a refused `zo.workspace.get` as "member".
- **View, Edit and Home behave as designed for a real person.** A Viewer reads their Space and Home and nothing else; an Editor also creates, edits and deletes there once the gate policy is held; nobody can raise their own access or re-share. Home through the built-in members group works.
- **Holding a person to one Space works**: `/workspace` and Home disappear for them. The boundary must name every action Pronto needs, sign-out included.
- **Run results (from Zo's reference, not run).** A request that arrives through the Website route keeps no readable result. A direct invocation's result can be read by anyone who may use the Function, because a run is not protected separately. So an agent or Workflow with use of the Post tools can read what another caller's read returned, across Spaces. Before agents are added to private Spaces, the Post tools must return nothing private from a direct invocation: for example, hand back a short-lived reference the caller redeems, or give each private Space its own Function.

## Out of scope for the fork's first version

Repost and Send on a Post (decided 3 December 2026; a Post offers reply and like), Channels (iMessage, WhatsApp, Slack), people who are not workspace members, inviting people to Zo, holding a member to particular Spaces, Agents outside Zo, Spaces shared into another person's Studio (ADR 0026), the For You ranking and Space suggestions, Custom Notifications, approvals, schedules and reminders. Each returns "unavailable" as the demo does today.

## Plan

| # | Ticket | Type | Blocked by |
| --- | --- | --- | --- |
| 01 | [Host a server in a workspace](issues/01-host-a-server-in-a-workspace.md) | prototype | — |
| 02 | [Store Pronto data in the workspace](issues/02-store-pronto-data.md) | prototype | — |
| 03 | [Sign in with Zo and list workspaces as Studios](issues/03-zo-sign-in.md) | prototype | 01 |
| 04 | [Tag a workspace agent](issues/04-tag-a-workspace-agent.md) | prototype | — |
| 05 | [Scope a person to one Space](issues/05-scope-a-person-to-a-space.md) | research | — |
| 15 | [Posts as a workspace primitive](issues/15-posts-as-a-workspace-primitive.md) | prototype | 02 |
| 06 | [Core server: feed, Posts, Spaces and tags on web](issues/06-core-server.md) | task | 01, 02, 03 |
| 07 | [Contacts and Space access](issues/07-people-and-access.md) | task | 05, 06 |
| 08 | [Agents in the feed and chat](issues/08-agents-and-chat.md) | task | 04, 06 |
| 09 | [Media in Knowledge](issues/09-media-in-knowledge.md) | task | 06 |
| 10 | [Live updates and push](issues/10-live-updates-and-push.md) | task | 06 |
| 11 | [iOS on a workspace](issues/11-ios.md) | task | 06 |
| 13 | [One feed across workspaces](issues/13-feed-across-workspaces.md) | task | 06 |
| 14 | [Document the client contract](issues/14-client-contract.md) | task | 06 |
| 16 | [Widgets and Apps in Posts](issues/16-widgets-and-apps.md) | task | 06, 09 |
| 17 | [Set up Pronto on sign-in](issues/17-setup.md) | task | 06 |
| 18 | [The Space page: Posts, Websites, Media, Files and resources](issues/18-space-page.md) | task | 06, 07, 09 |

Tickets 01–05 and 15 were feasibility checks and are complete. Ticket 06 is next. Stop and revisit this spec if 01 or 02 fails.

## Parity

Web comes first (06–10); iOS follows in 11. Until 11 lands, iOS on a workspace is an explicit gap. The Mac app has no Spaces, Posts or Chat yet, so it needs no change.
