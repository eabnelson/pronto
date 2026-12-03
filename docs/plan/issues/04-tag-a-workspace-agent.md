# Tag a workspace agent

Status: completed
Type: prototype

Without the installer in `examples/zo-workspace`: list every agent in the test workspace, send one a tag as a Zo custom event with a `conversation_path` per thread, and get its reply as text the server could post into the thread. Compare with `zo.agent.send` directly. Use the reply stream so a typing indicator is possible.

Record: time from tag to first reply text, how the agent is given the thread's context, how it can read more of the Space (a Pronto MCP connection or tools Function), what grants the agent needs and whether they can be given without editing the agent, and how a failed or out-of-credit turn shows up.

Answer: the tag-to-reply flow, and what replaces Mention leases and waiting on a person (ADR 0085) in the fork.

## Answer

Prototype run on 2 December 2026 in the test workspace, as its owner, against a new agent on the cheapest model with a generic two-line prompt and no added grants. Both routes work with no install and no change to the agent. **Use `zo.agent.send` for tags; do not use a custom event.**

### Tag to reply, as recommended

1. The server keeps one row per thread and agent holding the Zo session id.
2. First tag in a thread: `zo.agent.send` with no `session_id`. The text is a short preamble (you were tagged in a Pronto thread, your reply text is posted as your answer), the Space name, the thread so far with each author's name, and who tagged. It returns `message_id` and `session_id` in 1.2–1.5 s. Store the session id.
3. Later tags in that thread: `zo.agent.send` with that `session_id`, `priority: "queue"`, and only the new replies. A tag in another thread gets its own session. Checked both ways: the agent answered a follow-up from the earlier turn's context, and in the other thread could not see the first thread.
4. Follow `GET /zo-system-api/v1/agent-sessions/<id>/stream` for the typing indicator and partial text. When the `turn` frame says `completed`, post the text of the `response` row as the agent's Post. On any other outcome post nothing and show the failure.

`queue` matters: the default, `steer`, joins a running turn before its next model request, so two tags could get one reply. With `queue`, two tags sent back to back produced two turns and two replies.

### Timings

Seconds from the call, measured from a laptop outside the workspace. Thread of four short Posts, replies of one or two sentences.

| Route | Run | Call returns | Turn starts | First reply text | Turn ended |
| --- | --- | --- | --- | --- | --- |
| Direct | new thread 1 | 1.5 | 2.2 | 5.5 | 5.7 |
| Direct | new thread 2 | 1.5 | 2.0 | 5.2 | 6.0 |
| Direct | new thread 3 | 1.2 | 1.7 | 4.0 | 5.3 |
| Direct | same thread 1 | 0.7 | 1.3 | 3.5 | 4.6 |
| Direct | same thread 2 | 0.5 | 1.1 | 3.3 | 4.4 |
| Direct | same thread 3 | 1.2 | 2.1 | 5.3 | 6.4 |
| Event | new conversation 1 | 0.8 | 4.8 | 7.1 | 8.4 |
| Event | new conversation 2 | 0.8 | 12.8 | 18.6 | 19.8 |
| Event | new conversation 3 | 0.8 | 7.9 | 10.0 | 11.4 |
| Event | same conversation 1 | 0.9 | 18.4 | 21.8 | 22.6 |
| Event | same conversation 2 | 0.9 | 12.9 | not seen (stream dropped) | 16.4 |

For the event rows "turn starts" is Zo's own timestamps (event accepted to the session's input row). The model takes the same 2–5 s on both routes. The event route adds 5–18 s of delivery wait before the turn starts.

Cost on the cheapest model: about $0.00035 for a first tag and $0.0001 for a later one. Every turn carries about 2,400 tokens of Zo's base instructions before any thread text. The whole check cost $0.0036.

### The event route, as built

One custom event with `conversation_path: "/conversation"` and `filter_paths: ["/agent_id"]`, one subscription per agent (`handler_resource_type: "agent"`, `agent_session_policy: "per_conversation"`, a filter on `/data/agent_id`, Pronto's standing instructions in `agent_instructions`), then `zo.event.dispatch` with `conversation: "post:<id>"`. The same conversation value reached the same session and another value made a new one. It needed no grant on the agent while the event had workspace visibility.

Why not:

- Slower and uneven, as above.
- Dispatch returns only an occurrence id. To read the reply the server must find the session by polling `zo.subscription.get` (it keeps the latest 20 deliveries) or by subscribing a Function to `zo.events.agent.turn_ended@v1`.
- A failed turn still reads `admitted` on the delivery; the failure is only on the session.
- It needs one subscription per agent, and per Zo's docs an active subscription blocks `zo.agent.delete` until it is removed, so Pronto would stand in the way of someone deleting their own agent.
- The payload is JSON of at most 64 KiB: no images or files. `zo.agent.send` takes images and uploaded files.
- Nothing records who dispatched.

What it has that direct send lacks: an idempotency key (30 days), and standing instructions kept outside the message. Custom events remain the right tool for letting Functions and Workflows react to Posts (ticket 15), not for tagging.

### Listing agents as Contacts

`zo.agent.list` gave the owner five agents. Per agent it returns `display_name`, `description` (empty on three of five), `configuration.model`, `visibility` (`workspace` or `protected`), `agentCapabilities.promptCapabilities.image` (true on all five; `audio` false) and `access` (`read` or `view`; with `view` the configuration and capabilities are null).

- There is no "default agent" field. Join `zo.workspace.member.list`, which gives each member's `default_agent_id` and `default_agent_name`.
- A member's default agent is listed only to that member. The second member's default agent was not in the owner's list. Per Zo's docs nobody else can read or message it.
- Agents have no picture. Pronto must supply one.
- `zo.agent.get` returns `configuration_errors`, which names an agent whose turns will fail before a tag is sent.

### The reply stream

Send `Authorization`, `Zo-Workspace-Id` and `Accept: text/event-stream`. Every frame has an `id` of the form `<seq>@<entry>`.

| Frame | Data | Use |
| --- | --- | --- |
| comment `open`, comment `keepalive` | none | connection is alive |
| `row` | one history item: `seq`, `kind` (`input`, `response`, `tool_results`), `turn_id`, `updates` | `input` means the turn took the tag: typing on. `response` is the final text |
| `output` | `messageId`, `updates` batched about every 110 ms | append `agent_message_chunk` text for partial text |
| `turn` | `outcome`, `reason` | typing off; post or show failure |
| `discard`, `compaction` | from Zo's source, not seen | drop partial text; agent is summarising its history |

What a server needs:

- **Filter the updates.** `output` frames also carry `agent_thought_chunk` (the model's reasoning summary). Post only `agent_message_chunk`.
- **Reconnect.** On open the stream replays the session's recent rows. Reconnecting with `Last-Event-ID` replayed only what came after, including the `turn` frame. One idle stream was dropped after about 19 s (seen once, cause unknown).
- **Refresh the token.** System API bearer tokens last five minutes. A run that outlived its token got `401`.
- **A new session can't be followed before the send returns its id.** The stream opened 0.3–0.5 s after the send returned and the replayed rows covered the gap.
- The final `response` row arrives 0.7–1.0 s after the last text chunk.

Without the stream: poll `zo.message.get` until `delivery.outcome` is set, then read `zo.agent_session.history`. That showed the outcome up to 1.3 s after the `turn` frame.

### Who the sender is

- **Direct.** The message's `author` and the session's `started_by` are the caller, here `{type: "user", id}`. The model sees `<message id="…" author_type="user" author_id="…">`: an id, never a name (checked by asking the agent to quote it). If the server calls Zo with the tagging person's own sign-in, Zo attributes each tag to that person and checks that person's right to message the agent. The name still has to be in the text. If the server calls as one service identity, every tag reads as that identity and the person exists only in text the server wrote.
- **Event.** No author at all. The model sees `<event id type time subject subscription_id>` with the instructions and the payload, and is told the payload is from the event's source, not from its configurers. The session's `started_by` is the agent itself.

### Grants, and whether the agent is edited

| | Direct send | Event |
| --- | --- | --- |
| Agent | none | none with a workspace-visible event. A protected event needs a grant scoped to it (Zo's docs, not run) |
| Sender | `zo.agent.send` on the agent | create on the workspace for the event; `zo.subscription.create` on the workspace, the event and the agent; `zo.event.dispatch` on the event |
| Per-agent setup | none | one subscription |
| Agent edited | no | no (its revision did not change) |

A new agent holds three built-in grants (events subscribe, subscribe on itself, logs use) and replied on both routes with only those. Per Zo's docs, members can message a workspace-visible agent through the Builder role; a protected agent needs a grant to the sender; a default agent can be messaged only by its person.

So: **every workspace-visible agent can be listed and tagged with zero setup.** Protected agents need their owner to share them with whoever sends. Another member's default agent cannot be a Contact for anyone else.

### More context, and acting in Pronto

Not built here; ticket 15 does. From Zo's docs:

| Option | Per agent | Edits the agent |
| --- | --- | --- |
| Put it in the message | nothing. Text blocks hold 100,000 characters, 64 blocks a message | no |
| Tools Function | one grant of `policy_zo_functions_use` on the Function, or one `zo.group.add_member` into a group that holds that grant (groups can hold agents). The agent then has `zo--function--invoke` | no |
| MCP connection | a grant of use on the connection and `zo.agent.set_mcp_connections`, which replaces the agent's connection list and needs the right to manage the agent | yes, its connection list |

- The agent is told the Function exists in the tag's preamble, since direct send has no standing instructions.
- Zo does not tell a Function which session called it. The tag's text must carry a thread reference the agent passes back so the Function knows the thread and tagger.
- Zo's docs say a new grant shows in the agent's tools on its next turn. The current installer's notes saw up to an hour. Re-measure in ticket 15.
- A person's default agent acts with that person's permissions and takes no grants.

### Failures and long turns

Seen:

- **Failed turn** (instructions file the agent couldn't read). `zo.message.get`: `outcome: "failed"`, `outcome_reason: "instructions_unavailable"`, 3.9 s after sending. Stream: `row` input, then `turn` with the same outcome and reason, no response row. History: a `turn_ended` item. `zo.agent_session.get`: `last_turn_outcome` and `last_turn_reason`.
- **Cancel.** `zo.agent.cancel` returns `state: "cancelling"`. The running message and the one queued behind it both ended `cancelled` 3–5 s later. The stream showed a partial `response` row and then `turn` `cancelled`, and history keeps that partial row. So post only on `completed`. The cancelled turn was billed.
- **Refused at send**: `permission_denied`, `resource_not_found`, `invalid_input`, `payload_too_large`, or `conflict` (retry).
- **After `zo.agent.delete`** the agent's sessions return `permission_denied`. Pronto keeps reply text in its own database.

From Zo's reference, not triggered:

- **Out of credit.** The turn fails with `insufficient_credit` (also `billing_unprovisioned`, `billing_blocked`, `funding_unavailable`). Zo does not send the model request. `zo.events.billing.credit_exhausted@v1` is published.
- Other reasons: `model_timeout`, `model_error`, `model_refused`, `tool_call_limit`, `unsupported_model`, `context_too_large`, `agent_deleted`, `recovery_exhausted`, `handoff_limit`, `internal_error`.
- **Long turn.** `outcome` stays null and the stream keeps sending output and keepalives. A model request fails after 15 minutes, or 5 without output. A turn ends with `handoff_limit` after about 22 hours. Pronto needs its own deadline and `zo.agent.cancel` so a waiting tag always has an exit (ADR 0060).

### What replaces ADR 0085

| ADR 0085 | In the fork |
| --- | --- |
| Lease, epoch, holder, renewal | Nothing. One session per thread and agent, and Zo runs a session's turns one at a time, so no two runtimes compete for a tag |
| `open` | message recorded, `delivery.outcome` null, turn not started |
| `leased` | turn running: stream `row` input until `turn` |
| `answered` | outcome `completed`; the `response` row is the reply |
| `failed` | outcome `failed`, `cancelled` or `interrupted`, with `outcome_reason` |
| `waiting` | no state. A question is an ordinary reply. The session sits idle, holding no model or connection |
| Answer wakes the Mention | the server sends the answering Post into the same session as the next message |
| Who may answer | a Pronto rule about which thread Posts the server forwards: a reply to the agent's Post or a new tag, by anyone who can post in the thread. Zo has no part in it |
| Seven-day expiry | none needed. A session can be continued at any age and Zo compacts long histories |
| Unsend withdraws the Mention | `zo.agent.cancel` while the turn runs. Input a finished turn consumed can't be withdrawn |
| Retry returns the original result | not provided: `zo.agent.send` has no idempotency key. The server records the `message_id` with the tag and never resends a tag that has one |
| Typing indicator from a live lease | the stream, or `outcome` being null |
| Mention credential with the tagger's access | gone. See below |

The tag's state is read from Zo, not stored, apart from the session id and message id. Two things the server still owns: its own deadline for a turn, and a chain limit for agents answering agents, since Zo has none on direct send.

**Capability lost.** Today an Agent answering a Mention acts with the tagger's access. A workspace agent acts with its own Zo grants, whoever tagged it. It sees what the server put in the message, plus whatever its own grants reach. Only a person's default agent acts as that person.

### Open risks for tickets 05, 07 and 08

- **Thread text leaves the Space.** Per Zo's docs, members can read the sessions of a workspace-visible agent. A tag from a Space with limited access puts that thread into a session other members can open in Zo.
- **Sender identity is undecided.** The person's own sign-in gives real attribution and Zo's own permission check, but a person scoped to one Space (ticket 05) may lack the right to message agents. A service identity reaches every workspace-visible agent but attributes nothing.
- **Double send.** A send whose response is lost can't be retried safely.

### Not verified

- A sender other than the workspace owner (a Builder member, a member scoped to one Space, a service account). Testing one needs a second credential, which the rules for this check kept out of reach.
- Tagging a protected agent or a default agent. Existing agents were not messaged.
- A protected event, and a subscription blocking agent deletion.
- An out-of-credit turn, and a `steer` message merging into a running turn (needs a turn that calls tools).
- The tools Function and MCP connection options.
- Latency from a server inside the workspace.
