# Channels

Connect **iMessage**, **WhatsApp** or **Slack** to a Zo Cloud. Mention the channel's trigger tag (for example `@pronto`) to send a message to the selected agent. Its answer appears in the chat and in the same Pronto thread. Direct messages can also work without a tag if you enable that option.

Raw Markdown of this page: [/docs/channels.md](/docs/channels.md).

## Supported channels

| Channel | How it connects | Where it runs |
| --- | --- | --- |
| **iMessage** | Built-in relay bundled inside **Pronto for Mac** (`Pronto.app`) | Any Mac signed in to Messages & Pronto |
| **WhatsApp** | Built-in Baileys Web relay bundled inside **Pronto for Mac** — link by scanning a live QR code in the app | Any Mac running Pronto for Mac |
| **Slack** | Slack Events API + Bot Token configured directly on your Zo Cloud server | Serverless on your Zo Cloud (no Mac required) |

Every Post that originates from a channel displays that channel's colored brand icon (**iMessage**, **WhatsApp**, or **Slack**) aligned in the lower-right corner of the Post card, and each configured channel appears in your sidebar under **Channels** with its colored logo, live connection dot, and trigger tag.

## Setting up a channel

Cloud owners add channels from the **`+`** button next to **Channels** in the sidebar.

1. **Pick a channel** — choose **iMessage**, **WhatsApp**, or **Slack**.
2. **Choose a trigger tag** — for example `@pronto` or `@cloud`. Mentioning this tag in any chat invokes your agent.
3. **Pick primary & fallback agents** — choose a Zo agent, local runner or Muse. Codex and Claude with owner access use contained sessions for every channel message, including owner messages and fallbacks. Gemini owner runners decline channel requests.
4. **Connect the host:**
   - **iMessage:** Open the channel in **Pronto for Mac** (`Pronto.app`), grant **Full Disk Access** (so the bundled `pronto-channel` helper can read `~/Library/Messages/chat.db`) and **Messages Automation** (so it can send replies), and toggle **Run iMessage in Pronto** on.
   - **WhatsApp:** Open the channel in **Pronto for Mac**, start the built-in relay, and scan the scannable QR code shown directly in the app from **WhatsApp → Linked Devices**.
   - **Slack.** Enter the Slack Bot Token and Signing Secret in channel settings. Set Slack's Events API request URL to `/channels/slack/events?channel=<channel-id>` on the Cloud Website, replacing `<channel-id>` with the Pronto channel ID.

### Using multiple Macs

Only one Mac needs to host an iMessage or WhatsApp channel at a time. When you open a channel on a second Mac while another Mac is already actively hosting it:

- Pronto clearly shows **`Connected on <host>`** with an **`Another Mac`** badge instead of prompting you to set up permissions again.
- You can click **Add a new connection** to add another channel, or open **Move to this Mac** only if you intentionally want to transfer hosting to the current Mac.

## How messages & Spaces route

Pronto reuses the Space already linked to a conversation. For a new chat, the participants determine where the conversation goes.

- **Owner self-chat.** A chat with just yourself goes to your default Space, usually Home.
- **Agent access.** A local or external agent needs Editor access in the conversation Space to answer. If you chose individual Spaces during setup, grant access to a new chat’s Space before asking again. The same rule applies to fallback agents.
- **Direct messages with someone else and group chats.** Each conversation gets its own Space. Reply to a message to keep the discussion under one Post. Agents can also [continue a recent thread](/docs/agents#interactive-replies) for a related follow-up. A new topic can start a new Post.
- **Trigger matching** — messages match `@tag`, `#tag`, or `tag:` (case-insensitive). In 1:1 chats, you can optionally respond without requiring the tag (`dmWithoutTag`).
- **iMessage edits.** With Pronto for Mac 0.1.2017 or later running the relay, you can edit a recent message to add the trigger tag. Once a message has triggered the agent, editing it again won’t send a second request. Send a new message for a follow-up. Starting the relay won’t replay earlier edits.
- **Proactive messages from agents** — agents can also send updates or reminders into a bound channel chat using the `pronto_channel_send` MCP tool (controlled per chat by its notification toggle).

## When replies arrive

With an updated Cloud and Pronto for Mac 0.1.2015 or later, idle iMessage and WhatsApp relays check for outgoing messages on the hour. A reply can appear in the Pronto thread up to an hour before it reaches the chat, even when the relay appears online.

An idle local agent can also take up to an hour to pick up a request. On the same Mac, an updated relay and runner connected to the same Cloud can wake each other when a message triggers the agent or the agent finishes a reply. On separate machines, each step can wait until the next hour. Slack’s Events API connects directly to the Cloud and skips the Mac relay.

### If an agent couldn’t reply

Open the Post in Pronto and select **couldn’t reply**. If Zo rejected the request, Pronto can try the configured fallback agent once. If Zo didn’t confirm delivery, the first agent may already be working. Pronto skips the fallback in that case. Check for a reply before asking again.

An updated Cloud recognizes repeat deliveries of the same message ID in the same channel chat. Sending the same text again yourself creates a new message and can start the work twice.

## Custom notifications

Open a channel and look under **Custom notifications** for reminders and recaps set up by a Zo automation. Cloud owners can select **Active** to pause a notification or **Paused** to resume it. Pausing skips deliveries that use that notification’s ID. The Zo schedule keeps running, and other messages can still arrive.

## Shared checklists

Try `@pronto make a checkable grocery list with 2 limes and tofu` in a connected chat. Check off the limes, then reply `@pronto add oat milk`. The agent can update the same native checklist, keeping your checkmarks and the conversation together.

When the Cloud has a public Website address, a shared checklist in a channel reply also gets a mobile link. People in Pronto and people using the link see the same changes. **Anyone with the link can view and check items for 30 days** from link creation, even if someone forwards it. The link grants no other Space access. Keep sensitive details out of the list. Other widgets require Space access.

## Guest containment

If a direct or group chat includes a participant who isn't linked to a Zo Cloud member, Pronto treats the conversation as a guest chat.

- **Pronto access.** Pronto limits the guest turn's feed context and chat-bound MCP tools to the conversation Space. Review any local tools or credentials you give a runner separately. Those permissions apply independently.
- **Public mini-sites.** An agent can publish static HTML, CSS and JavaScript with `pronto_space_site_publish`. Only publish information intended for public access. A static page has no built-in shared state. Use a shared checklist for live checkmarks.
- **Cloud chats.** Linking a channel sender to an owner account does not give a channel message owner privileges. Use a direct Pronto post or reply to request Cloud administration.

## Contacts & owner auto-detection

Pronto tracks channel participants under **Contacts → Channel contacts** (visible to Cloud owners):

- **Automatic owner detection.** The iMessage relay inspects `chat.db` (`last_addressed_handle` and `account_login`) and the WhatsApp relay reads the linked account JID to automatically identify and link your own handles to your Zo profile — tagged **`(you)`** in Contacts — with no synthetic `"Me"` duplicate entries.
- **Linking Cloud members.** Cloud owners can link any phone number, Apple ID email, WhatsApp JID, or Slack user to an existing Zo Cloud member from **Contacts → Channel contacts** so Pronto recognizes them as a Cloud member across chats.
- **Guest labeling.** Unlinked external participants stay clearly labeled as guests so you always know which group chats are guest-contained.

## Native Mac host details

Pronto for Mac includes a signed helper at `Pronto.app/Contents/Helpers/pronto-channel`. If iMessage stops working after an update or reinstall, check **Full Disk Access** and **Automation** in macOS **System Settings → Privacy & Security**.

You can pause, resume, rotate channel tokens, edit trigger tags, switch primary/fallback agents, or remove a channel at any time from the channel's detail screen.
