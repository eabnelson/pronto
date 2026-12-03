# Posts as a workspace primitive

Status: completed
Type: prototype
Blocked by: 02

Make Posts something the workspace itself can create, read and write, not only the Pronto apps. Zo has no custom resource types, so try the two routes it does have: a Post tools Function with a published contract (`zo.function.publish_contract`) that agents, Workflows and schedules call, and an MCP connection to the Pronto server attached to agents. Cover every Post type (text, link, photo, video, file, poll, checklist, event), replies, reactions, Spaces and tags.

Prove three cases in the test workspace: an agent that was never told about Pronto finds the tools and makes a Post in the right Space with tags; a schedule or Workflow makes a Post with no agent involved; an agent reads a thread and answers it. Record what an agent needs to discover the tools (a description, a guide file in Knowledge), which grants each caller needs, and how the caller's identity becomes the Post's author.

Answer: the tool surface and how it is installed, and whether Posts should also be mirrored into Knowledge so workspace search finds them.

## Answer

Prototype run on 2 December 2026 in the test workspace, as its owner, with Zo's guides and source read from the latest main. Callers were one test agent on the cheapest model, one Workflow, one service account called over HTTP with its own token, and the owner. Everything created was deleted afterwards.

**One Function is enough to make Posts something the workspace can create, read and write, and Zo tells that Function who is calling, so the author is never typed by the caller. But no agent found the Function on its own: Pronto has to point at it.** A schedule was not run; a Workflow was.

### What was built

- A protected database with Spaces, Posts (the stored body `{version: 1, parts: [...]}`, a Space, an author, a parent for replies), post tags and reactions, seeded with two Spaces and threads by made-up people.
- A protected Function, "Pronto Post tools", in Python with no dependencies. One input, `{operation, ...}`, with `guide`, `space.list`, `feed.read`, `thread.read`, `post.read`, `post.create`, `post.reply`, `post.update` and `post.react`. Apart from the owner who created it, it is the only identity granted on the database. It accepts the stored part kinds and three short forms (`poll`, `checklist`, `event` with plain strings for choices and items), fills in part ids, checks the body the way `postBodySchema` does, and stores the stored shape. `image`, `video` and `file` parts name a Knowledge file by id or path; the Function looks the file up and refuses a missing one or the wrong media type.
- Every Post type was created through it: text, link, poll, checklist, event and a file from Knowledge, alone and combined in one Post, plus the stored `native_widget` form. A photo and a video were not uploaded; the image path was only checked for refusing a file that is not an image.
- Replies, likes (on, on again, off), edits (the author's own Post with its revision; refused for someone else's Post and for a stale revision) and the feed by Space and by tag all ran.

### The three cases

| Case | Result |
| --- | --- |
| A. An agent that was never told about Pronto posts a poll in Design tagged branding | **Fails with grants alone, passes with one sentence of pointing.** See the next table. When it passed: three tool calls, an 18-second turn, a Post in Design holding a text part and a poll with three choices, tag `branding`, author the agent. |
| B. No agent | **Passes.** A Workflow with one step calling the Function posted a summary with a checklist, tagged `daily-summary`. Its author is the Workflow, by name. The run took 9 to 10 seconds end to end. Zo checked the step's input against the Function's contract and the Workflow's grant when the Workflow was published. |
| C. The agent reads the latest thread in Design and answers | **Passes** (with the same pointing sentence). Four calls: `guide`, `feed.read` with limit 1, `thread.read`, `post.reply`. The reply's parent is the thread's first Post and its author is the agent. 26-second turn. |

### What an agent needs to find the tools

The same request each time, in a new session: "Post a poll in the Design space asking which logo people prefer, tagged branding."

| # | What the agent had | Model | Result |
| --- | --- | --- | --- |
| 1 | Use of the Function, through a group | cheapest | Failed. It holds `zo--function--invoke` but cannot list or read Functions, so it cannot know this one exists. |
| 2 | Plus view of the Function | cheapest | Failed. It never looked at Functions. |
| 3 | Plus workspace search and a guide file in the Space's Knowledge folder | cheapest | Failed. It never searched the workspace. The owner's own search for the same sentence returned the guide file first and the Function second. |
| 4 | The same | a mid-tier model | Failed. It searched its tools for "post poll in space", found nothing and stopped. |
| 5 | One sentence in the message naming the Function and saying to call `guide` first | cheapest | **Passed**, and again in case C. The first attempt made the right call and was refused by a fault in the test Function's own Space check; after the fix it posted. |
| 6 | No sentence; the guide file attached to the agent as a context file | cheapest | **Passed.** Four calls, 19 seconds. |
| 7 | No sentence; an MCP connection with tools named `pronto_post_create` and so on | cheapest | **Passed** against a stub server. The agent picked the named tool at once. |

Why: a Zo agent does not see its tools up front. It searches them by keyword, and what it searches is Zo's action names. A Function is not a named tool; it is reached through the general `zo--function--invoke`, and neither the Function's name, its description nor its contract is in that search. Zo also has no instructions shared by every agent in a workspace; instructions are per agent.

So the least that works is a pointer the agent reads:

- **When Pronto tags an agent**, one sentence in the message (ticket 08 already writes a preamble). No change to the agent. This is the default.
- **When a person asks an agent outside Pronto**, the agent needs the guide in its standing context: one shared Knowledge file listed in each agent's `context_files`. That is one `zo.agent.update` per agent by someone who may manage it, and the call replaces the agent's whole configuration, so setup must read it first. Editing the file later updates every agent.

A new grant reached the agent's tools on its next turn, under a minute after it was made. The hour-long delay seen by the current installer did not occur.

### Who the author is

Zo gives a Function no caller in its arguments, but it gives it the id of its own run, and the run record names the caller. The Function reads its own run (`zo.function.get_run`) and takes the author from it. Seen for each kind of caller:

| Caller | `started_by` | `initiated_by` | `trigger` |
| --- | --- | --- | --- |
| A person signed in to Zo | the person | none | `direct` |
| An agent | the agent | the person whose message the agent was working on | `agent`, with the agent session id |
| A Workflow step | the Workflow | the person who started the run | `workflow_step` |
| A service account | the service account | the person who made its credential | `direct` |

- The Post stores `started_by` as its author and keeps the rest, so the feed can say "posted by the summary Workflow, started by Alex Rivera".
- The agent session id in the trigger corrects ticket 04, which said Zo does not tell a Function which session called it. When the Function is invoked directly by an agent it does, so the server can match a call to the thread that tagged the agent without asking the agent to pass a reference back.
- Names are a second lookup, cached in the Function: agents by listing (reading a single agent did not work with view rights), Workflows and service accounts by reading them, people from the member list. In the real server people's names come from Pronto's own Contacts.
- It costs time: reading the run record took 0.65 to 1.5 seconds on every write.

### Grants

What the Function itself held:

| Grant | For |
| --- | --- |
| `policy_zo_database_execute` on the database | all reads and writes |
| `policy_zo_functions_read` on itself | reading its own run to learn the caller. View was not enough: `permission_denied`. |
| `policy_zo_agents_view`, `policy_zo_workflows_view`, `policy_zo_identities_view`, `policy_zo_workspace_view` on the workspace | names of agents, Workflows, service accounts and people |
| `policy_zo_permissions_read` on each Space group | checking the caller is in the Space |
| `policy_zo_knowledge_read` on the Pronto folder | checking a file a Post points at |

What each caller needs:

| Caller | Needs |
| --- | --- |
| Agent | `policy_zo_functions_use` on the Function. That gives invoke and reading runs. Add `policy_zo_functions_view` if it should be able to read the Function's description; `policy_zo_functions_read` also hands out the source archive, so do not use it. |
| Workflow | The same use grant. A Workflow can be a group member, and the group's grant passed Zo's check at publish time. |
| Schedule | Nothing of its own. A schedule only publishes an event; a subscription then starts a Workflow as a service account, which needs read on the schedule and invoke on the Workflow. The Function cannot be the subscription's target directly, because a target's input contract must equal the event's. Not run. |
| Service account or the Pronto server | The same use grant. |
| A person, and so their default agent | The same use grant, since a default agent acts with its person's rights. Not tested beyond the owner. |

**"Every agent in the workspace can post" is one grant plus one membership each.** No built-in group holds all agents, so setup keeps a "Pronto participants" group with use and view of the Function and adds each agent and Workflow to it with `zo.group.add_member`. That does not edit the agent. A protected Function worked with a group grant.

Space access was checked inside the Function: for an agent, Workflow or service account it lists the Space's editors group and refuses a caller who is not in it (`not_in_space`). The agent, the Workflow and the service account were all members and all posted, once the Function itself was allowed to read the group; before that it refused everyone. A caller outside the group was not tried. The check costs 0.35 to 0.56 seconds and is cached for a minute. People were let through; the real server checks their Zo grants as ticket 05 describes.

### The contract, and what a caller sees on an error

Zo's contracts accept only part of JSON Schema: every object must be closed; `oneOf` only as a union of closed objects told apart by one required string constant; `anyOf` only for "or null"; no `format`; `$defs` with local `$ref`; and `{"x-zo-json-value": true}` for any JSON. The Post shape fits: parts are told apart by `kind` and widget definitions by `type`. A choice that is "a string or an object" does not fit, and a widget reference had to become one object with two optional fields.

There are two kinds of refusal, and they differ a lot:

- **Refused by Zo's contract check**: HTTP 422, `invalid_input`, "The input does not satisfy the action's input schema", and no path or reason. A poll with one choice and an unknown field both gave exactly this.
- **Refused by the Function**: a normal result, `{ok: false, error: {code, message, path, hint}}`, for example `bad_datetime` at `/parts/0/startsAt` with an example of a valid value, or `space_not_found` with the list of Spaces.

- **The Function crashed**: the caller sees only `status: failed` and `handler_failed`. The message is on the run record, for whoever may read runs.

So publish a loose contract (operation, a few typed top-level fields, parts as any JSON) and let the Function do the checking and explaining. A second deployment with such a contract was accepted by Zo, and an unknown part kind then came back as `unknown_part_kind` with the list of allowed kinds. Nothing exposes the contract to an agent anyway; the `guide` operation is what taught it the shape. The strict contract has one use: Zo checks a Workflow step against it at publish time.

Bundling the real zod schema was not tried. The prototype was Python with a hand-written check. A Node 22 Function could bundle `packages/contracts` and call `postBodySchema` directly, which keeps one source of truth; do that in ticket 06. Generating the published contract from zod would need `format` stripped and the refinements (unique ids, end after start, URL scheme, time zone) left to the handler.

### Timings

From a laptop outside Zo, as the service account, 10 runs each, Function and database warm, milliseconds.

| Operation | Round trip, median (range) | Inside the Function, median |
| --- | --- | --- |
| `feed.read`, one Space, 20 threads | 1,121 (917 to 1,745) | 332 |
| `thread.read` | 1,078 (905 to 1,259) | 323 |
| `space.list` | 1,072 (903 to 1,558) | 357 |
| `post.create`, text and one tag | 2,346 (1,916 to 3,699) | 1,411 |

- Calling a Function adds about 0.7 to 0.8 seconds to whatever it does.
- A create is the run-record read (0.65 to 1.5 s) plus one database call (0.26 to 0.4 s). The first create on a fresh instance also looks up the Space and its group, about 0.8 s more. The first call after a deploy took 3.9 to 4.8 seconds.
- An agent turn that posts took 18 to 26 seconds on the cheapest model and cost about $0.002. The one turn on the mid-tier model cost $0.02.
- One Workflow step ended `unknown` (`outcome_unreported`) with no Post written. It started while a new deployment was being activated and a timing loop was using both instances. A retry after that could post twice, so `post.create` needs a caller-chosen key.

### The MCP route

A stub MCP server (four tools, no storage) ran as an HTTP Function on a public Website route. `zo.connection.mcp.create` probed it and listed its tools; the agent got them after a use grant on the connection and `zo.agent.set_mcp_connections`.

| | Function | MCP connection |
| --- | --- | --- |
| Agent finds it unprompted | no | yes |
| Per agent | one group membership, no edit | a grant, plus `set_mcp_connections`, which replaces the agent's list and needs the right to manage the agent |
| Who called | verified by Zo | unknown. The server received only `accept`, `content-type`, `mcp-protocol-version`, `user-agent` and similar headers: no agent, person or session. Every agent on one connection looks the same. |
| Workflows and schedules | call it as a step | cannot call an MCP tool as a step |
| Server | none beyond the Function | a public endpoint that must check its own token |

Use the Function. An MCP connection cannot say who is posting unless each agent gets its own connection and token, which is per-agent setup again. If unprompted discovery ever matters more than this, the cheap middle is an MCP connection with one read-only tool that returns the guide and sends the agent to the Function. Not built.

### Mirroring Posts into Knowledge

One Markdown file per Post (front matter with the Post id, Space, author and tags, then the text) was written to the Space's folder by the Function.

- **It works for search.** Under a minute after it was written, `zo.kb.search` for "which logos are the finalists" returned the mirrored Post first, with its text as the snippet.
- **It is slow.** Writing the file took 2.7 to 3.9 seconds, against 0.3 to 0.4 for the database write. Done inside the request it triples a create.
- **It needs the gate.** With create and edit on the folder alone the Function got `permission_denied`, as ticket 05 found for people. It worked once it held a workspace-scope permit.
- It also means two copies to keep in step on edit and delete, and a file per Post in a folder people browse.

Recommendation: do not mirror in the first version. Agents with the tools read the feed directly, and agents without them did not search the workspace either (rows 3 and 4). Add it later as a separate step after the Post is saved, never inside the request, and for first Posts of threads only. Its real gain would be that a file can carry Zo tags, which makes Post tags and `space:<name>` findable through `zo.tag.items`; that part was not tested.

### Pointing a Post at a workspace resource

- **Files are covered.** `image`, `video` and `file` parts already hold an id, and in the fork that id is the Knowledge file's. Zo decides who can open it.
- **Other resources need a new part kind.** The existing contract cannot carry it: a link part is strict and allows only `id`, `kind`, `title` and `url`. Proposed:

  ```json
  { "id": "p2", "kind": "resource", "resource": { "type": "task", "id": "<zo id>" }, "title": "Ship the logo" }
  ```

  with `type` one of file, task, agent, machine, database, function, workflow, schedule, website or connection. The server resolves the name and whether the reader may open it when the Post is read, and shows "something you can't open" otherwise. It is a contract change, so web and iOS both need a renderer.
- **Until then**, a link part to the resource's page in the Zo app works today with no contract change. Search results already carry that address for files; the address for other kinds was not checked.

### Recommended tool surface

One Function, one input object. Operations and their fields:

| Operation | Fields |
| --- | --- |
| `guide` | none. Returns the Spaces, every operation and one example of each Post type. |
| `space.list` | none |
| `feed.read` | `space?`, `tag?`, `limit?` (1 to 50), `before?` |
| `feed.search` | `query`, `space?` (not built; ticket 02 showed full-text search works) |
| `thread.read`, `post.read` | `post_id` |
| `post.create` | `space`, `text?`, `parts?`, `tags?`, `key?` (so a retry cannot post twice) |
| `post.reply` | `post_id`, `text?`, `parts?` |
| `post.update` | `post_id`, `text?`, `parts?`, `tags?`, `revision?`. Author only. |
| `post.react` | `post_id`, `active?` |
| `post.delete`, `widget.respond` (vote, RSVP, check) | not built |

Keep `space` as a name or an id, `text` as a shortcut for the first text part, and the short part forms; the cheapest model wrote a correct poll from the guide's example on the first try every time. Results always carry `ok`, and a refusal says what to do next.

### How setup installs it

As the signed-in owner, after the database exists:

1. Create the Function as protected, with a description that says what it is for and to call `guide` first.
2. Upload the source, publish the contract, build, deploy, activate. A build took about a minute and a deployment one to two.
3. Grant the Function what the table above lists.
4. Create the "Pronto participants" group, grant it use and view of the Function, and add the workspace's agents.
5. Write the guide file to Knowledge. Offer to attach it to agents; that step edits them.
6. Store the Function id in Pronto's settings so the server can put the pointing sentence in every tag.

A new version is a new source, build and deployment under the same Function id, so grants and pointers survive updates.

### What this changes elsewhere

- **Spec, Shape table**: "Post tools" is the Function. The MCP connection is not needed.
- **Ticket 04**: a Function invoked by an agent learns the agent's session id.
- **Ticket 06**: write the tools Function and the server from the same code, in Node, with `packages/contracts` bundled; loose published contract; a retry key on create.
- **Ticket 08**: the tag preamble names the Function and says to call `guide` first.
- **Ticket 17**: setup creates the group, adds agents to it, writes the guide file and offers to attach it.

### Not verified

- A schedule firing. Read from Zo's guides only.
- A person other than the owner, and anyone's default agent.
- Whether a caller with use of the Function can read the results of other callers' runs. Use includes reading and listing runs, and a run's result holds what was returned, so an agent in one Space might read a feed page returned to someone in another. Check this before real use; if it is so, results must not travel in the run record.
- A photo or video in a Post, voting in a poll, and deleting a Post.
- A caller outside a Space's group being refused by the Space check.
- The pointing sentence on models other than the cheapest. The failures were the same on a stronger one.
- More than one Function instance under load.

### Left in the test workspace

Zo cannot delete agent sessions: eleven sessions of the deleted test agent remain. Zo published a private connection definition for the stub MCP address when the connection was made, and there is no action to remove it. Everything else was removed and checked.

Cost: about $0.05. That is how far the balance fell during the run, in a workspace with other work going on. The agent's eleven turns were recorded at $0.04, half of it the one turn on the stronger model.
