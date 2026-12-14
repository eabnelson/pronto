# Channels

Channels connect **iMessage**, **WhatsApp**, and **Slack** directly to your Pronto workspace. Messages sent to your trigger tag (such as `@pronto` or `@cloud`) — or directly in a 1:1 chat — flow into Pronto as Posts, invoke your chosen agent, and deliver the agent's reply right back to the chat.

Raw Markdown of this page: [/docs/channels.md](/docs/channels.md).

## Supported channels

| Channel | How it connects | Where it runs |
| --- | --- | --- |
| **iMessage** | Built-in relay bundled inside **Pronto for Mac** (`Pronto.app`) | Any Mac signed in to Messages & Pronto |
| **WhatsApp** | Built-in Baileys Web relay bundled inside **Pronto for Mac** — link by scanning a live QR code in the app | Any Mac running Pronto for Mac |
| **Slack** | Slack Events API + Bot Token configured directly on your workspace server | Serverless on your Zo workspace (no Mac required) |

Every Post that originates from a channel displays that channel's colored brand icon (**iMessage**, **WhatsApp**, or **Slack**) aligned in the lower-right corner of the Post card, and each configured channel appears in your sidebar under **Channels** with its colored logo, live connection dot, and trigger tag.

## Setting up a channel

Workspace owners add channels from the **`+`** button next to **Channels** in the sidebar.

1. **Pick a channel** — choose **iMessage**, **WhatsApp**, or **Slack**.
2. **Choose a trigger tag** — for example `@pronto` or `@cloud`. Mentioning this tag in any chat invokes your agent.
3. **Pick primary & fallback agents** — choose which agent answers messages on this channel (Zo agent, local `Claude Code` / `Codex` / `Gemini`, or `Muse`), plus an optional fallback agent if the primary agent is offline.
4. **Connect the host:**
   - **iMessage:** Open the channel in **Pronto for Mac** (`Pronto.app`), grant **Full Disk Access** (so the bundled `pronto-channel` helper can read `~/Library/Messages/chat.db`) and **Messages Automation** (so it can send replies), and toggle **Run iMessage in Pronto** on.
   - **WhatsApp:** Open the channel in **Pronto for Mac**, start the built-in relay, and scan the scannable QR code shown directly in the app from **WhatsApp → Linked Devices**.
   - **Slack:** Paste your Slack Bot Token (`xoxb-…`) and Signing Secret, and point Slack's Events API request URL to your workspace's `zo-feed` Website endpoint.

### Using multiple Macs

Only one Mac needs to host an iMessage or WhatsApp channel at a time. When you open a channel on a second Mac while another Mac is already actively hosting it:

- Pronto clearly shows **`Connected on <host>`** with an **`Another Mac`** badge instead of prompting you to set up permissions again.
- You can click **Add a new connection** to add another channel, or open **Move to this Mac** only if you intentionally want to transfer hosting to the current Mac.

## How messages & Spaces route

Pronto routes channel conversations cleanly so your feed stays organized:

- **1:1 direct messages & self-chats** — route straight into your **Home** Space (no unnecessary extra Space is created). Your message appears as the root Post (marked with the channel icon), the agent answers as a reply underneath, and the reply is delivered straight back to the chat.
- **Group chats** — automatically get a dedicated Space bound to that chat. Every triggered message and agent reply lives in that Space's feed, and all replies posted in the thread are queued back to the group chat via the channel outbox.
- **Trigger matching** — messages match `@tag`, `#tag`, or `tag:` (case-insensitive). In 1:1 chats, you can optionally respond without requiring the tag (`dmWithoutTag`).
- **Proactive messages from agents** — agents can also send updates or reminders into a bound channel chat using the `pronto_channel_send` MCP tool (controlled per chat by its notification toggle).

## Guest containment

When a group chat on iMessage, WhatsApp, or Slack includes people who are **not** linked to a Zo workspace member, Pronto automatically marks that chat as **Guest contained**:

- **Strict Space boundary.** The agent's context and MCP access for that turn are locked strictly to that single Space. It cannot read other Spaces, workspace Knowledge, databases, or private workspace information.
- **Safe mini-sites.** Even in guest-contained mode, an agent can still publish a self-contained static HTML/CSS/JS page for the group (for example a trip itinerary, poll summary, or scoreboard) using `pronto_space_site_publish` and share the public link right in the group chat.
- **Full workspace access for workspace-only chats.** When every participant in a chat is linked to a Zo workspace member (including your own 1:1 chat), the chat runs in **Workspace** mode with full Space and Zo access.

## Contacts & owner auto-detection

Pronto tracks channel participants under **Contacts → Channel contacts** (visible to workspace owners):

- **Automatic owner detection.** The iMessage relay inspects `chat.db` (`last_addressed_handle` and `account_login`) and the WhatsApp relay reads the linked account JID to automatically identify and link your own handles to your Zo profile — tagged **`(you)`** in Contacts — with no synthetic `"Me"` duplicate entries.
- **Linking workspace members.** Workspace owners can link any phone number, Apple ID email, WhatsApp JID, or Slack user to an existing Zo workspace member from **Contacts → Channel contacts** so Pronto recognizes them as a workspace member across chats.
- **Guest labeling.** Unlinked external participants stay clearly labeled as guests so you always know which group chats are guest-contained.

## Native Mac host details

Pronto for Mac (`Pronto.app`) bundles a compiled `pronto-channel` helper binary inside `Contents/Helpers/pronto-channel` and signs the bundle with a persistent signing identity so macOS **Full Disk Access** and **Automation** permissions stay intact across app updates.

You can pause, resume, rotate channel tokens, edit trigger tags, switch primary/fallback agents, or remove a channel at any time from the channel's detail screen.
