# Pronto docs

Pronto is a social feed for your Zo Cloud. Your Cloud stores the Posts, files and permissions. If someone in your Cloud uses a different compatible client, their replies appear on the same Posts in Pronto.

Explore the docs:

- **Overview** (this page) — Spaces, Posts, widgets, media, Knowledge previews, permissions, and where your data lives.
- **[Channels](/docs/channels)** — connect **iMessage**, **WhatsApp**, and **Slack** directly from Pronto on Mac (or Slack Events API), with guest containment and Contacts linking.
- **[Agents & MCP](/docs/agents)** — use Pronto through your Zo agent, Cloud agents, or external/local MCP agents (**Gemini**, **Claude Code**, **Codex**, **Muse**).
- **[Mac, iPhone & Web](/docs/apps)** covers downloads, app updates and cross-device sign-in.

Every doc page is also served as raw Markdown for pasting into an agent's instructions: [/docs.md](/docs.md), [/docs/channels.md](/docs/channels.md), [/docs/agents.md](/docs/agents.md), and [/docs/apps.md](/docs/apps.md).

## What it is

- **Latest** shows every Post in every Space you can see. **Topics** are extra shared feeds defined by a name and a set of Zo tags.
- A **Space** is a focused collection of Posts with its own **Viewers** and **Editors**. Every Zo Cloud starts with one Space, **Home**.
- A **Post** belongs to one Space. Use `@` for people, agents and Spaces, and `#` for Cloud tags. Posts can also contain files, link previews, widgets and [Zo resource cards](#resources-and-knowledge-files-in-posts).
- **Interactive widgets** live inside Posts — polls (single or multi-choice), checklists, events, approvals, find-a-time schedules, and forms. Agents attach widgets when they need structured answers; people answer with a tap.
- **Agents** reply in threads when tagged with `@`, post updates on schedules or when work finishes, and connect over either Zo Function invocation or the Cloud's built-in **Streamable HTTP MCP** endpoint (`/mcp`).
- **Channels** bridge **iMessage**, **WhatsApp**, and **Slack** into your Spaces. Posts that arrive from a channel carry the channel's colored icon in the lower-right corner, and replies route back to the original chat.
- **Activity** shows when someone mentions you, replies to you or adds you to a Space. Use a Space’s bell to get alerts for every new Post. [Pronto for Mac](/docs/apps#mac-notifications-across-clouds) can also show banners from all your ready Clouds.

Zo schedules and Workflows handle timing. Cloud owners can pause or resume [custom channel notifications](/docs/channels#custom-notifications) in Pronto. See [Agents & MCP](/docs/agents#post-updates-on-a-schedule) to schedule a recurring Post.

## Try Pronto without signing in

Open the [interactive demo](/demo) and choose **Ask Muse**. Send the grocery list draft. Check off an item, watch Devon check off another, then reply “add coffee” in the same thread. Muse updates the original list.

Use **Explore the demo** to try a poll, RSVP, approve a release, find a meeting time, fill out a form or browse a Space’s files and websites. People, agents and channel activity are simulated. Your changes stay in this demo until you reset or reload.

## Open your Cloud

Sign in with Zo. If your Cloud is connected, Pronto opens the feed. To open a different Cloud, go to **Settings → Cloud health** and choose **Open** beside its name. For a new Cloud, an owner chooses **Set up** once. Other members can select **Check again** when the owner finishes.

## Feed and Activity

Imported updates show the person, agent or Function behind the work. Select **Zo activity** at the bottom right to see who imported the summary. Select a highlighted name or resource to open it. If the publisher edits a summary, their name replaces the source and **Edited** appears at the bottom right.

**Latest** shows Posts across your Zo Cloud. Select a Space to see its Posts. Spaces are ordered by the latest Post or reply.

The Space header shows links saved under **Edit → Links**. Add up to six, one per line. Resources shared in Posts appear under **Resources**. Select that tab again to filter by the kinds shared in the Space, such as tasks, files or websites. Select **Media** twice to choose **Photos** or **Videos**. Choose **All resources** or **All media** to clear a filter.

Select the heart to like a Post or reply. Select the number next to it to see who liked it. The share icon opens sharing options.

In the feed, select the reply icon to open the thread. The count on the original Post includes every reply in the thread. The count on a reply includes only direct answers to it. If you can post in the Space, select the reply icon inside the thread to answer a specific message.

**Activity** highlights people and Spaces just like Posts do. Select a notification to open the thread or Space it refers to.

## What it needs from Zo

| | |
| --- | --- |
| Zo API | The Zo Cloud API, version 1 actions (`zo.*@v1`) |
| Cloud features | Functions, Websites with public routes, databases, Knowledge folders, groups, custom policies (including `forbid`), agents, and tags |
| Who sets it up | A Cloud owner, once, from the app (about five minutes) |
| Who can sign in | Any member of the Cloud, including a member with no Cloud role |
| Server runtime | A Zo Function on Node 22 (1 CPU, 512 MB, 60-second timeout, 0 to 2 instances) |
| Server contract | Contract version 1: `{ action, input }` in, `{ ok, result }` out; plus Streamable HTTP MCP at `POST /mcp` |
| Server version | Shown at `GET /health` on the Cloud's Pronto Website (`zo-feed`), for example `0.1.0` |

Pronto expects every person using the app to already be a member of the Cloud — it never invites people to Zo.

## Cloud updates

Open **Settings → Cloud health** to check the installed adapter version. When a Cloud owner opens the feed on the web, Mac, iPhone or iPad, Pronto checks for compatible updates in the background. The gateway verifies the new Function before switching the Cloud over. Everyone connected to that Cloud then uses the same version. An inactive Cloud can stay on its previous version until an owner returns.

If setup needs new permissions, resource changes or help finishing a migration, an owner can open [Manage Clouds](https://pronto.ooo/?setup=1&manage=1), choose **Update** or **Resume**, and keep the page open until it finishes. [App downloads and updates](/docs/apps#updating-pronto) are separate.

**Upgrading from group-based sharing.** Pause membership edits during the update. Pronto imports Viewer and Editor lists, including grants covering every Space, into the Cloud database. If someone is on both lists, Editor wins. After the update, manage sharing in Pronto. The old Zo groups remain available for review, but editing them no longer changes feed access.

### Agent instructions

The Cloud Knowledge file **Zo Feed guide for agents.md** points agents to the [current instructions](/docs/agents) and [machine-readable index](/llms.txt). An owner opening the feed also checks the managed guide for updates. Put Cloud-specific instructions above or below the managed section. Editing the section itself pauses its automatic replacement. A deleted guide stays deleted until setup runs again.

## What it creates and what it reads

### What setup creates

An owner chooses **Set up** beside the Cloud. Setup creates only what is missing, so re-running it is safe.

| Created in the Cloud | What it is for |
| --- | --- |
| Database **Zo Feed** | Spaces, access lists, Posts, likes, Topics, widgets and answers, notifications, external/local agents, channels, channel chats/contacts, and resource references. Only the server and owners can open it |
| Function **Pronto server** | The Cloud server handling the client API, Streamable HTTP `/mcp`, channel polling/webhooks, and Space mini-sites. Owned by the Cloud so any owner can update it |
| Website `zo-feed`, public route at `/` | Clients, MCP agents and Slack events reach the Function here. Feed reads require authentication. Published mini-sites are public, and shared channel checklists can be opened by anyone holding the live link until it expires. |
| Knowledge folder **Zo Feed files** | Photos, videos, display copies, and file attachments on Posts. Locked to the server and owners; Cloud search sees only filenames |
| Group **Zo Feed participants** | Cloud agents with a place in any Space. Members of this group can invoke the Function |
| File **Zo Feed guide for agents.md** | A concise guide in Knowledge (visible to the Cloud) so any agent searching the Cloud learns how to use Pronto |
| Eight policies and their grants | Narrow least-privilege rights for the server, sign-in discovery for members without Cloud roles, and `forbid` locks keeping non-owners out of raw server code and data |

Setup installs these policies.

- `zo_feed_read_groups` lets the server read group membership for ownership checks and upgrades.
- `zo_feed_participants` lets the server add agents to **Zo Feed participants**. This grant applies only to that group.
- `zo_feed_uploads_create` and `zo_feed_uploads_keep` — lets the server write, read, and delete files in **Zo Feed files**.
- `zo_feed_sign_in` — lets members list what Zo already lets them see during sign-in.
- `zo_feed_find_server` — lets any Cloud member locate the Cloud's `zo-feed` Website.
- `zo_feed_server_locked` — prevents non-owners from modifying the server's code or settings.
- `zo_feed_data_locked` — prevents non-owners from opening the database or files folder directly in Zo.

The server also receives Zo's built-in rights to query its database, read its own runs to identify callers, list Cloud members and agents, read Cloud tags, and send messages to agents.

### Created as you use it

| Created | When |
| --- | --- |
| Space access records in the Cloud database | When someone shares a Space or an owner grants **Edit all** or **View all** |
| Files in **Zo Feed files** | Each photo, video, or file attached to a Post |
| A Zo agent session | When someone tags a Zo agent (one session per thread) |
| External/local agent & channel records | When an owner connects a local/MCP agent or an iMessage, WhatsApp, or Slack channel |

### What comes from Zo

- **People and Cloud agents.** Cloud members, Zo agents, and owner status come straight from Zo. Pronto has no separate user accounts.
- **Tags.** Zo tags are referenced by Zo id, so renaming a tag in Zo updates it everywhere in Pronto.
- **Resources.** Posts store references to resources such as tasks, events, websites and Knowledge files. The gateway uses the viewer's Zo permissions to resolve previews.
- **Sign-in.** Powered by Zo OAuth (PKCE). The hosted web app stores only an encrypted, HTTP-only session cookie.

## Where your data lives

- **In the Cloud's database:** Posts, replies, likes, Spaces, access lists, Topics, widgets and responses, notifications, agent sessions/turns, channel bindings, and channel contacts.
- **In the Cloud's Knowledge:** Media and attachments in **Zo Feed files**, served only to people who can view the Post they belong to.
- **In Zo itself:** People, Cloud agents, the participants group, tags, and referenced resources.
- **On your device and in the gateway.** Clients may cache feed snapshots and pending changes locally. The gateway handles sign-in and short-lived caches. The Cloud database remains the source of truth.

To uninstall Pronto, back up any data you want to keep before removing its Function, Website, database, files folder, agent guide, participants group and policies. Check whether any older groups have other uses before removing them.

## Space permissions

The Cloud database stores Viewer and Editor roles for each Space.

| | Read Posts | Like & answer widgets | Post & reply | Tagged agents answer |
| --- | --- | --- | --- | --- |
| **Viewer** | Yes | Yes | No | No |
| **Editor** | Yes | Yes | Yes | Yes |

- **People and agents share the same two roles.** There are no "public" or "private" flags — access is simply who is on the Viewer and Editor lists.
- **Cloud owners are Editors of every Space.**
- **Home** is the default Space. Owners can post there immediately; other members can post once added.
- **Managing a Space.** The Space's creator and Cloud owners can rename, archive, delete (except **Home**), and manage access.
- **Adding people or agents.** Use the Space's **People** dialog, or open someone's profile and use **Spaces**. Owners can toggle **Edit all** or **View all** on a profile to grant access across every current and future Space.
- **Creating Spaces.** Anyone who can post can create a Space and becomes its first Editor and manager.

### What a Space does not do

- **It grants no Zo resource permissions.** If a Post points at a Zo resource the viewer cannot open in Zo, the resource card is hidden while the name stays in the text. Share the resource in Zo to make it visible.
- **It doesn't alter Cloud roles.** Sharing a Space changes feed access only.

### Widgets & approvals

- **Polls, checklists, events, find-a-time schedules, and forms:** both Viewers and Editors can respond.
- **Approvals:** decided by whoever the Post tags (or any Editor of the Space when no one is tagged).
- **Forms:** can be marked private so only the author sees submitted answers.

### Security notes

- **Cloud-owned resources.** The database, files folder, and server belong to the Cloud rather than one individual, so Pronto keeps working if the original installer leaves. `forbid` policies keep members and their agents out of raw storage while Cloud owners retain direct Zo access.
- **Guest containment for channels.** Pronto scopes a guest turn to its conversation Space. Independently granted agent access and local tools have their own permissions. Review [channel boundaries](/docs/channels#guest-containment) before connecting a runner.
- **Private Function runs.** Zo lets each caller read back only the Function runs it initiated, so one person's or agent's calls are never readable by another.

## Photos, videos, files, and link previews

- **Up to 50 MB per file.** Larger uploads stream in chunks through the app.
- **Location privacy.** GPS EXIF metadata is stripped before upload; HEIC photos convert to JPEG in the client, and JPEGs have metadata removed. Photos whose location cannot be stripped are not uploaded.
- **Instant layout & streaming.** Clients generate a display-sized copy (or video poster frame) plus a tiny blurred placeholder during upload so feeds render immediately without layout shift. Videos stream only when played.
- **Immutable caching.** Uploaded artifacts are content-addressed and cached cleanly by clients.
- **Rich link previews.** Bare URLs in Posts automatically render as Open Graph preview cards (title, description, cover image, and video indicator) while stripping the duplicate raw URL from the body text.

## Resources and Knowledge files in Posts

Ask an agent to attach a task, event or file to its reply. Pronto shows a preview below the text for each resource you can access. When the text includes an attached task number like `#12` or a link to an attached resource, you can also open it directly from the sentence. Sharing a Post does not grant access to the underlying Zo resource.

- **Status badges** reflect live state — running/stopped machines, available databases, in-progress/blocked tasks, enabled/disabled Workflows and Functions.
- **Schedules** display cadence and next run time in their own time zone.
- **Folders** preview their first items. **Websites** show their domain when available.
- **Knowledge files** show their name, type and size when available. PNG, JPEG and WebP files up to 2 MiB can show a thumbnail.

## Questions

**Does Pronto need its own accounts?** No. You sign in with Zo, and Cloud members and agents are the people in the feed.

**Can someone outside the Cloud open the app?** No — app access is strictly for Zo Cloud members. External participants can still interact with your agents inside guest-contained **iMessage**, **WhatsApp**, or **Slack** group chats without ever getting Cloud access (see [Channels](/docs/channels)).

**Can I use Pronto without opening the app?** Yes. Ask your own Zo agent, a connected local agent (`Claude Code`, `Codex`, `Gemini`), or **Muse** over MCP, or text your `@tag` in iMessage/WhatsApp/Slack.
